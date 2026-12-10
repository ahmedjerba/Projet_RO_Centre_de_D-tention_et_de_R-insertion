"""
backend/module_6/solver.py
M6 : Approvisionnement et gestion des stocks alimentaires (PLM, Lot Sizing)

Problème : dimensionnement de lots multi-produits, multi-fournisseurs et
multi-périodes, avec délais de livraison, coûts fixes de commande, quantités
minimales de commande, stock de sécurité, capacité de stockage et budget.

Lit    : data/input/produits.csv, fournisseurs.csv, periodes.csv, budget.csv
         demande : data/outputs/module_3/demande_alimentaire.csv (sortie de M3)
                   sinon data/input/demande_prevue.csv (amorçage M3 <-> M6)
Écrit  : data/outputs/module_6/stocks.csv        (contrat d'interface -> M3)
         data/outputs/module_6/commandes.csv     (plan de commandes détaillé)
         data/outputs/module_6/cout_total.json   (contrat d'interface -> M8)

Modèle (voir README.md du module pour la version complète) :
  min  Σ c[p,s]·q[p,s,t] + Σ CF[s]·y[s,t] + Σ h[p]·I[p,t]
       + πR·Σ r[p,t] + πS·Σ e[p,t]
  s.c. I[p,t] = I[p,t-1] + Σ_s q[p,s,t-L_s] - D[p,t] + r[p,t]   (bilan)
       I[p,t] + e[p,t] >= SS[p,t]                                (sécurité)
       Qmin[p,s]·w[p,s,t] <= q[p,s,t] <= M[p,s,t]·w[p,s,t]       (lot mini)
       w[p,s,t] <= y[s,t]                                        (coût fixe)
       coût réel <= budget                                       (budget)
       0 <= I <= Smax, 0 <= r <= D, e >= 0, w, y binaires
"""
import io
import json
from pathlib import Path

import pandas as pd
import gurobipy as gp
from gurobipy import GRB

# Chemins absolus : fonctionne quel que soit le dossier d'où on lance app.py
ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_6"
DEMANDE_M3 = ROOT / "data" / "outputs" / "module_3" / "demande_alimentaire.csv"
DEPARTEMENT = "RES"   # Restauration (budget.csv / couts_modules.csv)

COLONNES = {
    "produits": ["id_produit", "nom", "categorie", "stock_initial",
                 "stock_min_securite", "stock_max", "cout_stockage"],
    "fournisseurs": ["id_fournisseur", "id_produit", "prix_unitaire",
                     "delai_livraison_jours", "quantite_min_commande",
                     "nom_fournisseur", "cout_fixe_commande"],
    "demande": ["id_produit", "periode", "quantite_demandee"],
}


class ErreurDonnees(ValueError):
    """Fichier d'entrée absent ou mal formé (renvoyé en HTTP 400 par l'API)."""


def _lire(source, nom):
    """source : chemin, contenu bytes (fichier importé) ou DataFrame."""
    if isinstance(source, pd.DataFrame):
        df = source.copy()
    elif isinstance(source, (bytes, bytearray)):
        df = pd.read_csv(io.BytesIO(source))
    else:
        if not Path(source).exists():
            raise ErreurDonnees(f"Fichier introuvable : {source}")
        df = pd.read_csv(source)
    df.columns = [c.strip() for c in df.columns]
    manquantes = [c for c in COLONNES.get(nom, []) if c not in df.columns]
    if manquantes:
        raise ErreurDonnees(f"{nom} : colonnes manquantes {manquantes}")
    return df


def charger_donnees(scenario):
    """Charge les 3 jeux de données (fichiers importés prioritaires)."""
    data_in = Path(scenario.get("data_in", DATA_IN))
    fichiers = scenario.get("fichiers", {})   # {"demande": bytes, ...}

    produits = _lire(fichiers.get("produits", data_in / "produits.csv"), "produits")
    fourn = _lire(fichiers.get("fournisseurs", data_in / "fournisseurs.csv"), "fournisseurs")

    choix = scenario.get("source_demande", "auto")
    if "demande" in fichiers:
        demande, source = _lire(fichiers["demande"], "demande"), "fichier importé"
    elif choix in ("auto", "m3") and DEMANDE_M3.exists():
        demande, source = _lire(DEMANDE_M3, "demande"), "module_3/demande_alimentaire.csv"
    elif choix == "m3":
        raise ErreurDonnees("La sortie de M3 (demande_alimentaire.csv) n'existe pas encore.")
    else:
        demande, source = _lire(data_in / "demande_prevue.csv", "demande"), "input/demande_prevue.csv"

    # Libellés des jours (periodes.csv : num_jour -> jour), purement informatif
    jours = {}
    if (data_in / "periodes.csv").exists():
        per = pd.read_csv(data_in / "periodes.csv")
        jours = dict(zip(per["num_jour"].astype(int), per["jour"]))

    # Budget du département Restauration
    budget = None
    if (data_in / "budget.csv").exists():
        b = pd.read_csv(data_in / "budget.csv")
        ligne = b[b["id_departement"] == DEPARTEMENT]
        if not ligne.empty:
            budget = float(ligne["budget_alloue"].iloc[0])
    return produits, fourn, demande, source, jours, budget


def solve(scenario=None):
    """
    scenario (dict, tout est optionnel) :
      nom                 : étiquette du scénario ("base" par défaut)
      facteur             : multiplicateur de la demande (convention API, défaut 1.0)
      hausse_prix         : hausse relative des prix, ex. 0.20 pour +20 %
      fournisseur_prix    : "principal" (fournisseur au plus grand catalogue),
                            "tous" ou un id_fournisseur (défaut "principal")
      delta_delai         : jours de délai supplémentaires (ex. 2)
      fournisseur_delai   : "tous" ou un id_fournisseur (défaut "tous")
      fournisseurs_exclus : liste d'id_fournisseur en panne
      facteur_budget      : multiplicateur du budget Restauration (défaut 1.0)
      penalite_rupture    : coût d'une rupture, €/kg non servi (défaut 100)
      penalite_securite   : coût d'un manque sous le stock de sécurité, €/kg (défaut 20)
      strict              : True -> ruptures et stock de sécurité deviennent
                            des contraintes dures (le modèle peut être infaisable)
      source_demande      : "auto" | "m3" | "prevue"
      fichiers            : {"produits"|"fournisseurs"|"demande": bytes} importés
      time_limit          : limite de temps Gurobi en secondes (défaut 60)
    """
    scenario = scenario or {}
    nom = scenario.get("nom", "base")
    facteur = float(scenario.get("facteur", 1.0))
    hausse = float(scenario.get("hausse_prix", 0.0))
    cible_prix = scenario.get("fournisseur_prix", "principal")
    delta_delai = int(scenario.get("delta_delai", 0))
    cible_delai = scenario.get("fournisseur_delai", "tous")
    exclus = set(scenario.get("fournisseurs_exclus", []) or [])
    facteur_budget = float(scenario.get("facteur_budget", 1.0))
    pen_r = float(scenario.get("penalite_rupture", 100.0))
    pen_s = float(scenario.get("penalite_securite", 20.0))
    strict = bool(scenario.get("strict", False))
    time_limit = float(scenario.get("time_limit", 60))

    # ── 1. Lecture des données ─────────────────────────────────────
    produits, fourn, demande, source_demande, jours, budget = charger_donnees(scenario)

    # Fournisseur « principal » : celui qui couvre le plus de produits (déduit des données)
    principal = fourn.groupby("id_fournisseur")["id_produit"].nunique().idxmax()

    # ── 2. Application du scénario ─────────────────────────────────
    fourn = fourn[~fourn["id_fournisseur"].isin(exclus)].copy()
    if hausse:
        cible = principal if cible_prix == "principal" else cible_prix
        masque = (fourn["id_fournisseur"] == cible) if cible != "tous" else slice(None)
        fourn.loc[masque, "prix_unitaire"] = fourn.loc[masque, "prix_unitaire"] * (1 + hausse)
    if delta_delai:
        masque = (fourn["id_fournisseur"] == cible_delai) if cible_delai != "tous" else slice(None)
        fourn.loc[masque, "delai_livraison_jours"] = (
            fourn.loc[masque, "delai_livraison_jours"] + delta_delai).clip(lower=0)
    if budget is not None:
        budget *= facteur_budget

    # ── 3. Ensembles et paramètres ─────────────────────────────────
    per_path = Path(scenario.get("data_in", DATA_IN)) / "periodes.csv"
    per_map = {}
    if per_path.exists():
        _per = pd.read_csv(per_path)
        per_map = dict(zip(_per["id_periode"].astype(str).str.strip(), _per["num_jour"].astype(int)))
    demande = demande.copy()
    demande["periode"] = demande["periode"].apply(
        lambda v: per_map[str(v).strip()] if str(v).strip() in per_map else int(v)
    )

    P = produits["id_produit"].tolist()
    T = sorted(int(t) for t in demande["periode"].unique())
    t0, tN = T[0], T[-1]
    S = sorted(fourn["id_fournisseur"].unique().tolist())

    NOM = dict(zip(produits["id_produit"], produits["nom"]))
    CAT = dict(zip(produits["id_produit"], produits["categorie"]))
    I0 = dict(zip(produits["id_produit"], produits["stock_initial"].astype(float)))
    SS = dict(zip(produits["id_produit"], produits["stock_min_securite"].astype(float)))
    SMAX = dict(zip(produits["id_produit"], produits["stock_max"].astype(float)))
    H = dict(zip(produits["id_produit"], produits["cout_stockage"].astype(float)))

    D = {(p, t): 0.0 for p in P for t in T}
    for p, t, q in zip(demande["id_produit"], demande["periode"], demande["quantite_demandee"]):
        if p in NOM:
            D[p, int(t)] += float(q) * facteur

    C, L, QMIN, NOMF = {}, {}, {}, {}
    cf_vals = {}
    for r in fourn.itertuples(index=False):
        C[r.id_produit, r.id_fournisseur] = float(r.prix_unitaire)
        L[r.id_fournisseur, r.id_produit] = int(r.delai_livraison_jours)
        QMIN[r.id_produit, r.id_fournisseur] = float(r.quantite_min_commande)
        NOMF[r.id_fournisseur] = r.nom_fournisseur
        cf_vals.setdefault(r.id_fournisseur, []).append(float(r.cout_fixe_commande))
    CF = {}
    warnings = []
    for s_id, vals in cf_vals.items():
        distinct = sorted(set(vals))
        CF[s_id] = sum(vals) / len(vals)
        if len(distinct) > 1:
            warnings.append(
                f"fournisseurs.csv : plusieurs cout_fixe_commande pour {s_id} ({distinct}) ; "
                f"moyenne utilisée ({CF[s_id]:.2f})."
            )
    offres = list(C.keys())                       # couples (p, s) autorisés

    # Stock cible : sécurité chaque jour ; en fin d'horizon on reconstitue au
    # moins le stock initial (politique cyclique, évite de « vider » le stock).
    CIBLE = {(p, t): (max(SS[p], I0[p]) if t == tN else SS[p]) for p in P for t in T}

    # Pré-diagnostics simples
    erreurs = [f"{p} : stock initial {I0[p]} > stock max {SMAX[p]}" for p in P if I0[p] > SMAX[p]]
    erreurs += [f"{p} : stock de sécurité {SS[p]} > stock max {SMAX[p]}" for p in P if SS[p] > SMAX[p]]
    if erreurs:
        return {"status": "infeasible", "scenario": nom,
                "message": "Données de stock incohérentes.", "contraintes_en_conflit": erreurs}

    # Une commande passée en t est livrée en t + L ; on ne crée q[p,s,t] que si
    # la livraison tombe dans l'horizon (variables utiles uniquement).
    Q = [(p, s, t) for (p, s) in offres for t in T if t + L[s, p] <= tN]
    BIGM = {(p, s, t): SMAX[p] + D[p, t + L[s, p]] for (p, s, t) in Q}
    arrivees = {(p, t): [] for p in P for t in T}
    for (p, s, t) in Q:
        arrivees[p, t + L[s, p]].append((p, s, t))
    YST = sorted({(s, t) for (_, s, t) in Q})

    # ── 4. Modèle ──────────────────────────────────────────────────
    m = gp.Model("Module_6_LotSizing")
    m.setParam("OutputFlag", 0)
    m.setParam("TimeLimit", time_limit)
    m.setParam("MIPGap", 1e-4)

    # ── 5. Variables
    q = m.addVars(Q, lb=0.0, name="q")                          # quantité commandée (kg)
    w = m.addVars(Q, vtype=GRB.BINARY, name="w")                # ligne de commande ouverte
    y = m.addVars(YST, vtype=GRB.BINARY, name="y")              # commande passée à s le jour t
    I = m.addVars(P, T, lb=0.0, ub={(p, t): SMAX[p] for p in P for t in T}, name="I")
    if strict:
        r = {k: 0.0 for k in D}
        e = {k: 0.0 for k in D}
    else:
        r = m.addVars(P, T, lb=0.0, ub=D, name="r")             # demande non servie
        e = m.addVars(P, T, lb=0.0, name="e")                   # manque / stock cible

    # ── 6. Objectif
    cout_achat = gp.quicksum(C[p, s] * q[p, s, t] for (p, s, t) in Q)
    cout_fixe = gp.quicksum(CF[s] * y[s, t] for (s, t) in YST)
    cout_stock = gp.quicksum(H[p] * I[p, t] for p in P for t in T)
    pen_rupt = gp.quicksum(pen_r * r[k] for k in D)
    pen_secu = gp.quicksum(pen_s * e[k] for k in D)
    m.setObjective(cout_achat + cout_fixe + cout_stock + pen_rupt + pen_secu, GRB.MINIMIZE)

    # ── 7. Contraintes
    # C1 : bilan de stock (conservation des flux)
    for p in P:
        for idx, t in enumerate(T):
            prec = I0[p] if idx == 0 else I[p, T[idx - 1]]
            m.addConstr(
                I[p, t] == prec + gp.quicksum(q[k] for k in arrivees[p, t]) - D[p, t] + r[p, t],
                name=f"C1_bilan_{p}_{t}")
    # C2 : stock de sécurité (et stock final >= stock initial au dernier jour)
    m.addConstrs((I[p, t] + e[p, t] >= CIBLE[p, t] for p in P for t in T), name="C2_securite")
    # C3 / C4 : quantité minimale de commande et activation (big-M serré)
    m.addConstrs((q[k] >= QMIN[k[0], k[1]] * w[k] for k in Q), name="C3_qmin")
    m.addConstrs((q[k] <= BIGM[k] * w[k] for k in Q), name="C4_activation")
    # C5 : une ligne ne peut être commandée que si une commande est passée (coût fixe)
    m.addConstrs((w[p, s, t] <= y[s, t] for (p, s, t) in Q), name="C5_commande")
    # C6 : budget du département Restauration (coûts réels)
    if budget is not None:
        m.addConstr(cout_achat + cout_fixe + cout_stock <= budget, name="C6_budget")
    # C7 (bornes) : 0 <= I <= Smax ; 0 <= r <= D

    # ── 8. Résolution
    m.optimize()
    taille = {"variables": m.NumVars, "contraintes": m.NumConstrs,
              "binaires": m.NumBinVars}

    if m.Status in (GRB.INFEASIBLE, GRB.INF_OR_UNBD):
        conflits = []
        try:
            m.computeIIS()
            conflits = [c.ConstrName for c in m.getConstrs() if c.IISConstr]
            conflits += [f"borne {v.VarName}" for v in m.getVars() if v.IISUB]
        except gp.GurobiError:
            pass
        return {
            "status": "infeasible", "scenario": nom, "obj": None, "taille": taille,
            "message": ("La demande ou le stock de sécurité ne peuvent "
                        "pas être respectés avec ces délais, capacités et budget."
                        + (" Désactivez le mode strict pour autoriser des ruptures pénalisées."
                           if strict else "")),
            "contraintes_en_conflit": conflits[:50],
        }

    if m.SolCount == 0:
        return {"status": "time_limit", "scenario": nom, "obj": None, "taille": taille,
                "message": "Aucune solution trouvée dans le temps imparti."}

    statut = "optimal" if m.Status == GRB.OPTIMAL else "time_limit"
    val = lambda x: x.X if hasattr(x, "X") else float(x)  # noqa: E731

    # Structure du modèle résolu, par famille (affichée dans l'UI à côté de chaque
    # variable et contrainte) : nombre, nombre non nulles / serrées, bornes atteintes.
    structure = {"variables": {}, "contraintes": {},
                 "q_potentielles": len(offres) * len(T)}
    for v in m.getVars():
        d = structure["variables"].setdefault(
            v.VarName.split("[")[0], {"nombre": 0, "non_nulles": 0, "a_borne_sup": 0})
        d["nombre"] += 1
        d["non_nulles"] += abs(v.X) > 1e-6
        if v.VType == GRB.CONTINUOUS and v.UB < GRB.INFINITY and v.UB > 0:
            d["a_borne_sup"] += v.X >= v.UB - 1e-6
    for c in m.getConstrs():
        famille = "_".join(c.ConstrName.split("[")[0].split("_")[:2])
        d = structure["contraintes"].setdefault(famille, {"nombre": 0, "serrees": 0})
        d["nombre"] += 1
        # serrée « utile » : on ignore les cas triviaux 0 >= 0 (aucune commande)
        if abs(c.Slack) < 1e-6:
            ligne = m.getRow(c)
            d["serrees"] += abs(c.RHS) > 1e-6 or any(
                abs(ligne.getVar(k).X) > 1e-6 for k in range(ligne.size()))
    for groupe in structure.values():
        if isinstance(groupe, dict):
            for d in groupe.values():
                for k in d:
                    d[k] = int(d[k])

    # ── 9. Extraction des résultats
    commandes = []
    for (p, s, t) in Q:
        if w[p, s, t].X > 0.5 and q[p, s, t].X > 1e-6:
            qt = q[p, s, t].X
            commandes.append({
                "id_fournisseur": s, "nom_fournisseur": NOMF[s], "id_produit": p,
                "nom_produit": NOM[p], "periode_commande": t,
                "periode_livraison": t + L[s, p], "quantite": round(qt, 2),
                "prix_unitaire": round(C[p, s], 4), "cout_achat": round(C[p, s] * qt, 2),
            })
    commandes.sort(key=lambda c: (c["periode_commande"], c["id_fournisseur"], c["id_produit"]))

    stocks = []
    for p in P:
        for idx, t in enumerate(T):
            debut = I0[p] if idx == 0 else I[p, T[idx - 1]].X
            arr = sum(q[k].X for k in arrivees[p, t])
            stocks.append({
                "id_produit": p, "nom": NOM[p], "categorie": CAT[p], "periode": t,
                "jour": jours.get(t, f"J{t}"),
                "stock_debut": round(debut, 2), "arrivees": round(arr, 2),
                "stock_disponible": round(debut + arr, 2),
                "demande": round(D[p, t], 2), "rupture": round(val(r[p, t]), 2),
                "stock_fin": round(I[p, t].X, 2), "manque_securite": round(val(e[p, t]), 2),
                "stock_securite": SS[p], "stock_max": SMAX[p],
            })

    v_achat, v_fixe, v_stock = cout_achat.getValue(), cout_fixe.getValue(), cout_stock.getValue()
    v_pr = pen_rupt.getValue() if not strict else 0.0
    v_ps = pen_secu.getValue() if not strict else 0.0
    cout_reel = v_achat + v_fixe + v_stock
    tot_d = sum(D.values())
    tot_r = sum(val(r[k]) for k in D)

    par_fournisseur = []
    for s in S:
        lignes = [c for c in commandes if c["id_fournisseur"] == s]
        nb_cmd = sum(1 for (s2, t) in YST if s2 == s and y[s2, t].X > 0.5)
        par_fournisseur.append({
            "id_fournisseur": s, "nom_fournisseur": NOMF[s], "nb_commandes": nb_cmd,
            "quantite": round(sum(c["quantite"] for c in lignes), 2),
            "cout_achat": round(sum(c["cout_achat"] for c in lignes), 2),
            "cout_fixe": round(nb_cmd * CF[s], 2),
        })

    # ── 10. Export (contrat d'interface uniquement pour le scénario de base)
    sortie = DATA_OUT if nom == "base" else DATA_OUT / "scenarios" / nom
    sortie.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(stocks)[["id_produit", "periode", "stock_disponible"]].to_csv(
        sortie / "stocks.csv", index=False)
    pd.DataFrame(commandes, columns=[
        "id_fournisseur", "nom_fournisseur", "id_produit", "nom_produit", "periode_commande",
        "periode_livraison", "quantite", "prix_unitaire", "cout_achat"]).to_csv(
        sortie / "commandes.csv", index=False)
    with open(sortie / "cout_total.json", "w", encoding="utf-8") as f:
        json.dump({"module": 6, "departement": DEPARTEMENT,
                   "cout_total": round(cout_reel, 2)}, f, ensure_ascii=False)

    return {
        "status": statut,
        "scenario": nom,
        "obj": round(m.ObjVal, 2),
        "gap": float(m.MIPGap),
        "temps_s": round(m.Runtime, 2),
        "taille": taille,
        "structure": structure,
        "source_demande": source_demande,
        "fournisseur_principal": principal,
        "objectif": {   # décomposition de la fonction objectif (affichée dans l'UI)
            "achat": round(v_achat, 2), "fixe": round(v_fixe, 2),
            "stockage": round(v_stock, 2), "penalite_rupture": round(v_pr, 2),
            "penalite_securite": round(v_ps, 2), "total": round(m.ObjVal, 2),
        },
        "parametres": {"penalite_rupture": pen_r, "penalite_securite": pen_s,
                       "strict": strict, "facteur": facteur, "hausse_prix": hausse,
                       "delta_delai": delta_delai, "fournisseurs_exclus": sorted(exclus)},
        "kpi": {
            "cout_total": round(cout_reel, 2),
            "budget": round(budget, 2) if budget is not None else None,
            "nb_commandes": int(sum(y[k].X > 0.5 for k in YST)),
            "nb_lignes": len(commandes),
            "quantite_commandee": round(sum(c["quantite"] for c in commandes), 1),
            "demande_totale": round(tot_d, 1),
            "rupture_totale": round(tot_r, 2),
            "taux_service": round(100 * (1 - tot_r / tot_d), 2) if tot_d else 100.0,
            "jours_sous_securite": int(sum(1 for k in D if val(e[k]) > 1e-6)),
        },
        "resultats": commandes,
        "stocks": stocks,
        "par_fournisseur": par_fournisseur,
        "fournisseurs": [{"id_fournisseur": s, "nom_fournisseur": NOMF[s]} for s in S],
        "warnings": warnings,
    }


if __name__ == "__main__":
    out = solve()
    print({k: v for k, v in out.items() if k not in ("resultats", "stocks", "par_fournisseur")})
