import gurobipy as gp
from gurobipy import GRB
import pandas as pd, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_5"

def solve(scenario=None):
    scenario = scenario or {}
    nom = scenario.get("nom", "base")
    sec_raise = scenario.get("sec_raise") or scenario.get("alertes") or {}
    t_max = float(scenario.get("t_max", 60.0))
    time_limit = float(scenario.get("time_limit", 60.0))
    M = float(scenario.get("importance_priorite", 1.0))
    nb_rondes_semaine = scenario.get("nb_rondes_semaine")
    data_in = Path(scenario.get("data_in", DATA_IN))
    ailes = pd.read_csv(data_in / "ailes.csv")
    pts_surv = pd.read_csv(data_in / "points_surveillance.csv")
    dist_int = pd.read_csv(data_in / "distances_internes.csv")
    ailes_pr = pd.read_csv(data_in / "ailes_priorite.csv")
    P = pts_surv["id_point"].tolist()
    L = ailes["id_aile"].tolist()
    POINTS_BY_AILE = (pts_surv.groupby("aile")["id_point"].apply(list).to_dict())
    DISTANCES = {
        (r["id_point_origine"], r["id_point_destination"]): r["temps_trajet_min"]
        for _, r in dist_int.iterrows()
    }
    arcs_aut = list(DISTANCES.keys())
    PR = dict(zip(pts_surv["id_point"], pts_surv["priorite"]))
    NR = dict(zip(ailes_pr["id_aile"], ailes_pr["nb_rondes_min_par_vacation"]))
    for l, x in sec_raise.items():
        if l in NR:
            NR[l] += int(x)
    T_MAX = t_max
    m = gp.Model("Module_5_Sécurité")
    m.setParam("OutputFlag", 0)
    m.setParam("TimeLimit",time_limit)
    u = m.addVars(arcs_aut, vtype=GRB.BINARY, name="u")
    v = m.addVars(P, vtype=GRB.BINARY, name="v")
    m.setObjective(
        gp.quicksum(DISTANCES[a] * u[a] for a in arcs_aut)
        - M * gp.quicksum(PR[i] * v[i] for i in P),
        GRB.MINIMIZE
    )
    m.addConstrs((u.sum(i,"*") - u.sum("*",i) == 0 for i in P), name="C1")
    m.addConstrs((v[i] <= u.sum("*",i) for _, i in arcs_aut), name="C2")
    m.addConstrs((v[i] == 1 for i in P if PR[i] == 1), name="C3")
    m.addConstr((gp.quicksum(DISTANCES[a] * u[a] for a in arcs_aut) <= T_MAX), name="C4")
    for l in NR:
        m.addConstr(
            gp.quicksum(v[i] for i in POINTS_BY_AILE[l]) >= NR[l],
            name=f"C5_{l}",
        )
    m.optimize()
    if m.Status == GRB.INFEASIBLE:
        return {"status": "infeasible", "scenario": nom, "message": "Modèle infaisable.", "temps_s": round(float(m.Runtime), 3)}
    if m.SolCount == 0:
        return {"status": "time_limit" if m.Status == GRB.TIME_LIMIT else "error", "scenario": nom, "message": f"Statut Gurobi: {m.Status}", "temps_s": round(float(m.Runtime), 3)}
    if m.SolCount > 0:
        arcs = [a for a in arcs_aut if u[a].X > 0.5]
        visites = [i for i in P if v[i].X > 0.5]
        duree_min = round(float(m.ObjVal + M * sum(PR[i] for i in visites)), 2)
        cout_heure_moy = 18.0
        if (data_in / "agents.csv").exists():
            df_ag = pd.read_csv(data_in / "agents.csv")
            if "cout_heure" in df_ag.columns and len(df_ag) > 0:
                cout_heure_moy = float(df_ag["cout_heure"].mean())
        nb_rondes = int(nb_rondes_semaine) if nb_rondes_semaine is not None else (
            int(len(pd.read_csv(data_in / "periodes.csv"))) if (data_in / "periodes.csv").exists() else 21
        )
        cout_euros = round((duree_min / 60.0) * cout_heure_moy * nb_rondes, 2)
        adj = {a[0]: a[1] for a in arcs}
        seen, nb_circuits = set(), 0
        for s_node in adj:
            if s_node not in seen:
                nb_circuits += 1
                cur = s_node
                while cur in adj and cur not in seen:
                    seen.add(cur)
                    cur = adj[cur]
        non_visites_par_aile = {
            aile: [p for p in pts if p not in visites]
            for aile, pts in POINTS_BY_AILE.items()
        }
        resultat = {
            "module": 5,
            "departement": "SEC",
            "cout_total": cout_euros,
            "duree_min": duree_min,
        }
        if nom == "base":
            DATA_OUT.mkdir(parents=True, exist_ok=True)
            with open(DATA_OUT / "cout_total.json", "w", encoding="utf-8") as f:
                json.dump(resultat, f, ensure_ascii=False, indent=2)
        return {
            "status": "optimal" if m.Status == GRB.OPTIMAL else "time_limit",
            "scenario": nom,
            "objectif": round(float(m.ObjVal), 4),
            "cout_total": cout_euros,
            "duree_min": duree_min,
            "nb_circuits": nb_circuits,
            "non_visites_par_aile": non_visites_par_aile,
            "mip_gap": float(m.MIPGap) if m.IsMIP else 0.0,
            "temps_s": round(float(m.Runtime), 3),
            "taille": {"NumVars": int(m.NumVars), "NumBinVars": int(m.NumBinVars), "NumIntVars": int(m.NumIntVars), "NumConstrs": int(m.NumConstrs)},
            "arcs_aut": arcs_aut,
            "points": P,
            "points_by_aile": POINTS_BY_AILE,
            "priorites": PR,
            "distances": DISTANCES,
            "visites": visites,
            "arcs": arcs,
            "resultat": cout_euros,
        }
if __name__ == "__main__":
    out = solve()