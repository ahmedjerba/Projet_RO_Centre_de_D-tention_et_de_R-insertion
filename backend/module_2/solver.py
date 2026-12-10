"""
backend/module_2/solver.py
M2 : Planning des agents de sécurité (PLM)

Lit    : data/input/agents.csv, equipes.csv, ailes.csv, periodes.csv
         data/outputs/module_1/residents_affectes.csv (optionnel, contexte ailes)
Écrit  : data/outputs/module_2/planning_agents.csv
         data/outputs/module_2/equipes_actives.csv
         data/outputs/module_2/cout_total.json  (contrat d'interface pour M8)
"""
import json
import math
from pathlib import Path

import pandas as pd
import gurobipy as gp
from gurobipy import GRB

ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_2"
M1_OUT = ROOT / "data" / "outputs" / "module_1" / "residents_affectes.csv"


def solve(scenario=None):
    """
    scenario (dict, tout est optionnel) :
      nom                : étiquette du scénario ("base" par défaut)
      data_in            : dossier d'entrée alternatif
      agents_df          : DataFrame alternatif (ex. import CSV/JSON depuis l'UI)
      equipes_df         : DataFrame alternatif
      ailes_df           : DataFrame alternatif
      periodes_df        : DataFrame alternatif
      reduction_effectif : fraction d'agents retirés (ex. 0.15 pour -15 %)
      facteur_aile       : {"B": 2.0} -> multiplie nb_agents_min_par_vacation de l'aile
      facteur            : multiplicateur global sur les besoins minimaux (défaut 1.0)
      duree_vacation     : heures par vacation (défaut 8.0)
      time_limit         : limite de temps Gurobi en secondes (défaut 60)
    """
    scenario = scenario or {}
    nom = scenario.get("nom", "base")
    data_in = Path(scenario.get("data_in", DATA_IN))
    reduction = float(scenario.get("reduction_effectif", 0.0))
    facteur_aile = scenario.get("facteur_aile", {})
    facteur_global = float(scenario.get("facteur", 1.0))
    duree_vacation = float(scenario.get("duree_vacation", 8.0))
    time_limit = float(scenario.get("time_limit", 60))

    # ── 1. Lecture des données ─────────────────────────────────────
    agents = (
        scenario["agents_df"].copy()
        if "agents_df" in scenario and scenario["agents_df"] is not None
        else pd.read_csv(data_in / "agents.csv")
    )
    equipes = (
        scenario["equipes_df"].copy()
        if "equipes_df" in scenario and scenario["equipes_df"] is not None
        else pd.read_csv(data_in / "equipes.csv")
    )
    ailes = (
        scenario["ailes_df"].copy()
        if "ailes_df" in scenario and scenario["ailes_df"] is not None
        else pd.read_csv(data_in / "ailes.csv")
    )
    periodes = (
        scenario["periodes_df"].copy()
        if "periodes_df" in scenario and scenario["periodes_df"] is not None
        else pd.read_csv(data_in / "periodes.csv")
    )

    # Lecture optionnelle du contrat M1 pour contextualiser la charge par aile
    residents_par_aile = {}
    if M1_OUT.exists():
        res_m1 = pd.read_csv(M1_OUT)
        residents_par_aile = res_m1.groupby("aile").size().to_dict()

    # Scénario 1 : réduction d'effectif (ex. -15 % -> 22 -> 18 agents)
    if reduction > 0:
        nb_retires = math.ceil(reduction * len(agents))
        if nb_retires >= len(agents):
            return {
                "status": "infeasible",
                "scenario": nom,
                "message": "Réduction d'effectif trop élevée : plus aucun agent disponible.",
            }
        agents = agents.iloc[: len(agents) - nb_retires].reset_index(drop=True)

    # Scénario 2 : alerte aile (ex. aile B x2) ou facteur global
    if facteur_global != 1.0:
        ailes["nb_agents_min_par_vacation"] = (
            ailes["nb_agents_min_par_vacation"] * facteur_global
        ).apply(lambda v: max(1, int(math.ceil(v))))
    for aile_id, mult in facteur_aile.items():
        masque = ailes["id_aile"] == aile_id
        ailes.loc[masque, "nb_agents_min_par_vacation"] = (
            ailes.loc[masque, "nb_agents_min_par_vacation"] * float(mult)
        ).apply(lambda v: max(1, int(math.ceil(v))))

    # Tri chronologique des périodes (T01..T21)
    ordre_vac = {"matin": 0, "soir": 1, "nuit": 2}
    periodes["_ord_vac"] = periodes["vacation"].map(ordre_vac).fillna(0)
    periodes = periodes.sort_values(["num_jour", "_ord_vac"]).reset_index(drop=True)

    # ── 2. Ensembles et paramètres ─────────────────────────────────
    A = agents["id_agent"].tolist()
    E = equipes["id_equipe"].tolist()
    T = periodes["id_periode"].tolist()
    L = ailes["id_aile"].tolist()

    GRADE = dict(zip(agents["id_agent"], agents["grade"]))
    COUT_H = dict(zip(agents["id_agent"], agents["cout_heure"].astype(float)))
    COMP = dict(zip(agents["id_agent"], agents["competence_securite"].astype(int)))
    DISPO = {
        row["id_agent"]: set(str(row["disponibilite"]).split(";"))
        for _, row in agents.iterrows()
    }
    VACS_AG = {
        row["id_agent"]: set(str(row["vacations_autorisees"]).split(";"))
        for _, row in agents.iterrows()
    }

    EQ_VAC = dict(zip(equipes["id_equipe"], equipes["type_vacation"]))
    CF = dict(zip(equipes["id_equipe"], equipes["cout_fixe_lancement"].astype(float)))
    EFF_MIN = dict(zip(equipes["id_equipe"], equipes["effectif_min"].astype(int)))
    EFF_MAX = dict(zip(equipes["id_equipe"], equipes["effectif_max"].astype(int)))

    PER_JOUR = dict(zip(periodes["id_periode"], periodes["num_jour"].astype(str)))
    PER_JOUR_NOM = dict(zip(periodes["id_periode"], periodes["jour"]))
    PER_VAC = dict(zip(periodes["id_periode"], periodes["vacation"]))

    BESOIN_AILE = dict(
        zip(ailes["id_aile"], ailes["nb_agents_min_par_vacation"].astype(int))
    )
    besoin_total = sum(BESOIN_AILE[l] for l in L)

    # C4 implicite : ne créer y[e,t] et z[a,e,t] que pour les couples valides
    Y_keys = [(e, t) for e in E for t in T if EQ_VAC[e] == PER_VAC[t]]
    Z_keys = [
        (a, e, t)
        for a in A
        for (e, t) in Y_keys
        if PER_JOUR[t] in DISPO[a] and PER_VAC[t] in VACS_AG[a]
    ]

    # Pré-diagnostic rapide : capacité maximale par période
    for t in T:
        dispo_t = sum(1 for a in A if PER_JOUR[t] in DISPO[a] and PER_VAC[t] in VACS_AG[a])
        cap_eq_t = sum(EFF_MAX[e] for e, tt in Y_keys if tt == t)
        if dispo_t < besoin_total or cap_eq_t < besoin_total:
            return {
                "status": "infeasible",
                "scenario": nom,
                "message": (
                    f"Période {t} ({PER_JOUR_NOM[t]} {PER_VAC[t]}) : besoin={besoin_total}, "
                    f"agents disponibles={dispo_t}, capacité équipes={cap_eq_t}."
                ),
            }

    # ── 3. Modèle ──────────────────────────────────────────────────
    m = gp.Model("Module_2_Planning_Agents")
    m.setParam("OutputFlag", 0)
    m.setParam("TimeLimit", time_limit)

    # ── 4. Variables de décision ───────────────────────────────────
    y = m.addVars(Y_keys, vtype=GRB.BINARY, name="y")
    z = m.addVars(Z_keys, vtype=GRB.BINARY, name="z")

    # ── 5. Objectif : coûts fixes d'équipes + coûts horaires agents ──
    cout_fixe_expr = gp.quicksum(CF[e] * y[e, t] for e, t in Y_keys)
    cout_horaire_expr = gp.quicksum(
        duree_vacation * COUT_H[a] * z[a, e, t] for a, e, t in Z_keys
    )
    m.setObjective(cout_fixe_expr + cout_horaire_expr, GRB.MINIMIZE)

    # ── 6. Contraintes ─────────────────────────────────────────────
    # Indexations rapides pour éviter des boucles quadratiques
    z_by_t = {t: [] for t in T}
    z_by_at = {}
    z_by_et = {et: [] for et in Y_keys}
    for a, e, t in Z_keys:
        z_by_t[t].append((a, e, t))
        z_by_at.setdefault((a, t), []).append((a, e, t))
        z_by_et[(e, t)].append((a, e, t))

    # C1 : Couverture des besoins minimaux en agents à chaque période
    for t in T:
        m.addConstr(
            gp.quicksum(z[k] for k in z_by_t[t]) >= besoin_total,
            name=f"C1_couverture_{t}",
        )

    # C2 : Un agent ne peut pas être affecté à plus d'une équipe par période
    for (a, t), keys in z_by_at.items():
        m.addConstr(
            gp.quicksum(z[k] for k in keys) <= 1,
            name=f"C2_unicite_{a}_{t}",
        )

    # C3 : Un agent ne peut être affecté qu'à une équipe active
    for a, e, t in Z_keys:
        m.addConstr(z[a, e, t] <= y[e, t], name=f"C3_actif_{a}_{e}_{t}")

    # C5 : Règle de repos sur 4 périodes consécutives (au plus 3 vacations sur 4)
    for a in A:
        for idx in range(len(T) - 3):
            fenetre = T[idx : idx + 4]
            vars_fenetre = [
                z[k] for tau in fenetre for k in z_by_at.get((a, tau), [])
            ]
            if len(vars_fenetre) > 3:
                m.addConstr(
                    gp.quicksum(vars_fenetre) <= 3,
                    name=f"C5_repos_{a}_{T[idx]}",
                )

    # C6 : Effectif minimal et maximal des équipes actives
    for e, t in Y_keys:
        affectes = z_by_et[(e, t)]
        m.addConstr(
            gp.quicksum(z[k] for k in affectes) >= EFF_MIN[e] * y[e, t],
            name=f"C6_min_{e}_{t}",
        )
        m.addConstr(
            gp.quicksum(z[k] for k in affectes) <= EFF_MAX[e] * y[e, t],
            name=f"C6_max_{e}_{t}",
        )

    # ── 7. Résolution ──────────────────────────────────────────────
    m.optimize()

    # ── 8. Statuts et export ───────────────────────────────────────
    if m.Status == GRB.INFEASIBLE:
        m.computeIIS()
        conflits = [c.ConstrName for c in m.getConstrs() if c.IISConstr]
        return {
            "status": "infeasible",
            "scenario": nom,
            "message": "Modèle infaisable (effectifs insuffisants, disponibilités ou règle de repos).",
            "contraintes_en_conflit": conflits[:50],
        }

    if m.SolCount == 0:
        return {
            "status": "time_limit",
            "scenario": nom,
            "obj": None,
            "message": "Aucune solution trouvée dans le temps imparti.",
        }

    statut = "optimal" if m.Status == GRB.OPTIMAL else "time_limit"

    rows_planning = []
    for a, e, t in Z_keys:
        if z[a, e, t].X > 0.5:
            cout_vac = round(duree_vacation * COUT_H[a], 2)
            rows_planning.append(
                {
                    "id_periode": t,
                    "jour": PER_JOUR_NOM[t],
                    "vacation": PER_VAC[t],
                    "id_equipe": e,
                    "id_agent": a,
                    "grade": GRADE[a],
                    "competence_securite": int(COMP[a]),
                    "cout_heure": float(COUT_H[a]),
                    "cout_vacation": cout_vac,
                }
            )

    rows_equipes = []
    for e, t in Y_keys:
        active = int(y[e, t].X > 0.5)
        nb_ag = sum(1 for k in z_by_et[(e, t)] if z[k].X > 0.5)
        rows_equipes.append(
            {
                "id_periode": t,
                "jour": PER_JOUR_NOM[t],
                "vacation": PER_VAC[t],
                "id_equipe": e,
                "active": active,
                "nb_agents": nb_ag,
                "cout_fixe": float(CF[e]) if active else 0.0,
            }
        )

    df_plan = pd.DataFrame(rows_planning)
    if not df_plan.empty:
        df_plan = df_plan.sort_values(["id_periode", "id_equipe", "id_agent"]).reset_index(drop=True)
    df_eq = pd.DataFrame(rows_equipes).sort_values(["id_periode", "id_equipe"]).reset_index(drop=True)

    sortie = DATA_OUT if nom == "base" else DATA_OUT / "scenarios" / nom
    sortie.mkdir(parents=True, exist_ok=True)
    df_plan.to_csv(sortie / "planning_agents.csv", index=False)
    df_eq.to_csv(sortie / "equipes_actives.csv", index=False)
    with open(sortie / "cout_total.json", "w", encoding="utf-8") as f:
        json.dump(
            {
                "module": 2,
                "departement": "Securite",
                "cout_total": round(float(m.ObjVal), 2),
            },
            f,
            ensure_ascii=False,
        )

    cout_fixe_total = round(sum(r["cout_fixe"] for r in rows_equipes), 2)
    cout_horaire_total = round(sum(r["cout_vacation"] for r in rows_planning), 2)

    # Synthèse par agent et par période pour l'interface React / Plotly
    vacations_par_agent = df_plan.groupby("id_agent").size().to_dict() if not df_plan.empty else {}
    charge_agents = [
        {
            "id_agent": a,
            "grade": GRADE[a],
            "cout_heure": float(COUT_H[a]),
            "nb_vacations": int(vacations_par_agent.get(a, 0)),
            "heures_totales": float(vacations_par_agent.get(a, 0) * duree_vacation),
            "cout_total_agent": round(vacations_par_agent.get(a, 0) * duree_vacation * COUT_H[a], 2),
        }
        for a in A
    ]

    agents_par_periode = df_plan.groupby("id_periode").size().to_dict() if not df_plan.empty else {}
    couverture_periodes = [
        {
            "id_periode": t,
            "jour": PER_JOUR_NOM[t],
            "vacation": PER_VAC[t],
            "agents_affectes": int(agents_par_periode.get(t, 0)),
            "besoin_min": int(besoin_total),
        }
        for t in T
    ]

    return {
        "status": statut,
        "scenario": nom,
        "obj": round(float(m.ObjVal), 2),
        "cout_fixe_total": cout_fixe_total,
        "cout_horaire_total": cout_horaire_total,
        "gap": float(m.MIPGap),
        "temps_s": round(m.Runtime, 3),
        "nb_agents_disponibles": len(A),
        "nb_equipes_activees": int(sum(r["active"] for r in rows_equipes)),
        "nb_affectations": len(rows_planning),
        "besoin_par_periode": int(besoin_total),
        "besoin_par_aile": {l: int(BESOIN_AILE[l]) for l in L},
        "residents_par_aile": {str(k): int(v) for k, v in residents_par_aile.items()},
        "resultats": rows_planning,
        "equipes": rows_equipes,
        "charge_agents": charge_agents,
        "couverture_periodes": couverture_periodes,
    }


if __name__ == "__main__":
    out = solve()
    resume = {
        k: v
        for k, v in out.items()
        if k not in ("resultats", "equipes", "charge_agents", "couverture_periodes")
    }
    print(resume)
