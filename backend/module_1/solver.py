"""
backend/module_1/solver.py
M1 : Affectation résidents -> unités d'hébergement (PLNE)

Lit    : data/input/residents.csv, unites.csv, compatibilite.csv
Écrit  : data/outputs/module_1/residents_affectes.csv  (contrat d'interface)
         data/outputs/module_1/cout_total.json
"""
import json
from pathlib import Path

import pandas as pd
import gurobipy as gp
from gurobipy import GRB

# Chemins absolus : fonctionne quel que soit le dossier d'où on lance app.py
ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_1"


def solve(scenario=None):
    """
    scenario (dict, tout est optionnel) :
      nom                : étiquette du scénario ("base" par défaut)
      data_in            : dossier d'entrée alternatif (ex. données à 216 résidents)
      delta_niveau_aile  : {"C": -1} -> modifie niveau_securite des unités de l'aile
      time_limit         : limite de temps Gurobi en secondes (défaut 60)
    """
    scenario = scenario or {}
    nom = scenario.get("nom", "base")
    data_in = Path(scenario.get("data_in", DATA_IN))
    delta = scenario.get("delta_niveau_aile", {})
    time_limit = float(scenario.get("time_limit", 60))

    # ── 1. Lecture des données ─────────────────────────────────────
    res = pd.read_csv(data_in / "residents.csv")
    uni = pd.read_csv(data_in / "unites.csv")
    comp = pd.read_csv(data_in / "compatibilite.csv")

    # Scénario : modification du niveau de sécurité d'une aile (ex. aile C -1)
    for aile, d in delta.items():
        masque = uni["aile"] == aile
        uni.loc[masque, "niveau_securite"] = (
            uni.loc[masque, "niveau_securite"] + int(d)
        ).clip(1, 5)

    # ── 2. Ensembles et paramètres ─────────────────────────────────
    I = res["id_resident"].tolist()
    J = uni["id_unite"].tolist()
    NP = dict(zip(res["id_resident"], res["profil_securitaire"]))
    MED = dict(zip(res["id_resident"], res["besoins_medicaux"]))
    REGIME = dict(zip(res["id_resident"], res["id_regime"]))
    NS = dict(zip(uni["id_unite"], uni["niveau_securite"]))
    EM = dict(zip(uni["id_unite"], uni["equipement_medical"]))
    CAP = dict(zip(uni["id_unite"], uni["capacite_max"]))
    AILE = dict(zip(uni["id_unite"], uni["aile"]))

    # compatibilite.csv ne liste que les paires INCOMPATIBLES (compatible = 0)
    ensemble_I = set(I)
    incompat = [
        (a, b)
        for a, b, c in zip(comp["id_resident1"], comp["id_resident2"], comp["compatible"])
        if c == 0 and a in ensemble_I and b in ensemble_I
    ]

    # C3 (NP_i <= NS_j) et C4 (M_i <= EM_j) appliquées en ne créant que les
    # variables x[i,j] autorisées : équivalent mathématique, modèle plus petit.
    allowed = [
        (i, j) for i in I for j in J
        if NP[i] <= NS[j] and (MED[i] == 0 or EM[j] == 1)
    ]
    options = {i: [] for i in I}      # unités possibles pour chaque résident
    occupants = {j: [] for j in J}    # résidents possibles pour chaque unité
    for i, j in allowed:
        options[i].append(j)
        occupants[j].append(i)

    # Pré-diagnostic : un résident sans aucune unité possible => infaisable
    sans_option = [i for i in I if not options[i]]
    if sans_option:
        return {
            "status": "infeasible",
            "scenario": nom,
            "message": "Résidents sans unité compatible (sécurité/médical).",
            "residents_sans_unite": sans_option,
        }

    # ── 3. Modèle ──────────────────────────────────────────────────
    m = gp.Model("Module_1_Affectation")
    m.setParam("OutputFlag", 0)
    m.setParam("TimeLimit", time_limit)

    # ── 4. Variables : x[i,j] = 1 si le résident i est affecté à l'unité j
    x = m.addVars(allowed, vtype=GRB.BINARY, name="x")

    # ── 5. Objectif : minimiser l'écart profil / niveau de sécurité
    m.setObjective(
        gp.quicksum(abs(NP[i] - NS[j]) * x[i, j] for i, j in allowed),
        GRB.MINIMIZE,
    )

    # ── 6. Contraintes
    # C1 : un seul logement par résident
    m.addConstrs((x.sum(i, "*") == 1 for i in I), name="C1_unique")
    # C2 : capacité de chaque unité
    m.addConstrs((x.sum("*", j) <= CAP[j] for j in J), name="C2_capacite")
    # C5 : deux résidents incompatibles ne partagent jamais la même unité
    for k, (a, b) in enumerate(incompat):
        for j in J:
            if (a, j) in x and (b, j) in x:
                m.addConstr(x[a, j] + x[b, j] <= 1, name=f"C5_{k}_{j}")

    # ── 7. Résolution
    m.optimize()

    # ── 8. Statuts et export
    if m.Status == GRB.INFEASIBLE:
        m.computeIIS()
        conflits = [c.ConstrName for c in m.getConstrs() if c.IISConstr]
        return {
            "status": "infeasible",
            "scenario": nom,
            "message": "Modèle infaisable (capacité, sécurité, médical ou incompatibilités).",
            "contraintes_en_conflit": conflits[:50],
        }

    if m.SolCount == 0:  # limite de temps atteinte sans aucune solution
        return {"status": "time_limit", "scenario": nom, "obj": None,
                "message": "Aucune solution trouvée dans le temps imparti."}

    statut = "optimal" if m.Status == GRB.OPTIMAL else "time_limit"

    rows = []
    for i, j in allowed:
        if x[i, j].X > 0.5:
            rows.append({
                "id_resident": i,
                "id_unite": j,
                "aile": AILE[j],
                "profil_securitaire": int(NP[i]),
                "id_regime": REGIME[i],
            })
    df = pd.DataFrame(rows).sort_values("id_resident").reset_index(drop=True)

    # Le contrat d'interface (lu par M2, M3, M4, M5, M7) n'est écrasé que par
    # le scénario de base. Les autres scénarios vont dans un sous-dossier.
    sortie = DATA_OUT if nom == "base" else DATA_OUT / "scenarios" / nom
    sortie.mkdir(parents=True, exist_ok=True)
    df.to_csv(sortie / "residents_affectes.csv", index=False)
    with open(sortie / "cout_total.json", "w", encoding="utf-8") as f:
        json.dump({"module": 1, "departement": "Hebergement",
                   "cout_total": float(m.ObjVal)}, f, ensure_ascii=False)

    # Détails pour l'interface (tableau + graphiques Plotly)
    resultats = [
        {**r, "niveau_securite_unite": int(NS[r["id_unite"]]),
         "ecart": int(abs(r["profil_securitaire"] - NS[r["id_unite"]]))}
        for r in rows
    ]
    resultats.sort(key=lambda r: r["id_resident"])
    occ = df.groupby("id_unite").size().to_dict()
    occupation = [
        {"id_unite": j, "aile": AILE[j], "niveau_securite": int(NS[j]),
         "occupation": int(occ.get(j, 0)), "capacite": int(CAP[j])}
        for j in J
    ]

    return {
        "status": statut,
        "scenario": nom,
        "obj": float(m.ObjVal),
        "gap": float(m.MIPGap),
        "temps_s": round(m.Runtime, 2),
        "nb_residents": len(I),
        "capacite_totale": int(sum(CAP.values())),
        "resultats": resultats,
        "occupation": occupation,
    }


if __name__ == "__main__":
    out = solve()
    print({k: v for k, v in out.items() if k not in ("resultats", "occupation")})