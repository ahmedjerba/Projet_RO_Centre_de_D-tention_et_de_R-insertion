import gurobipy as gp
from gurobipy import GRB
import pandas as pd, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_FROM_MOD_1 = ROOT / "data" / "outputs" / "module_1"
DATA_OUT = ROOT / "data" / "outputs" / "module_5"

def solve(scenario=None):
    scenario = scenario or {}
    nom = scenario.get("nom", "base")
    sec_raise = scenario.get("alertes", {})
    t_max = scenario.get("t_max", 30)
    time_limit = scenario.get("time_limit", 60)
    M = scenario.get("importance_priorite",1)
    data_in = Path(DATA_IN)
    ailes = pd.read_csv(data_in / "ailes.csv")
    pts_surv = pd.read_csv(data_in / "points_surveillance.csv")
    dist_int = pd.read_csv(data_in / "distances_internes.csv")
    ailes_pr = pd.read_csv(data_in / "ailes_priorite.csv")
    data_in = Path(DATA_FROM_MOD_1)
    res_aff = pd.read_csv(data_in / "residents_affectes.csv")
    P = pts_surv["id_point"].tolist()
    L = ailes["id_aile"].tolist()
    POINTS_BY_AILE = (pts_surv.groupby("aile")["id_point"].apply(list).to_dict())
    DISTANCES = {
        (r["id_point_origine"], r["id_point_destination"]): r["temps_trajet_min"]
        for _, r in dist_int.iterrows()
    }
    arcs_aut = list(DISTANCES.keys())
    for l,x in sec_raise:
        NR[l]+=x
    PR = dict(zip(pts_surv["id_point"], pts_surv["priorite"]))
    NR = dict(zip(ailes_pr["id_aile"], ailes_pr["nb_rondes_min_par_vacation"]))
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
    if m.Status == GRB.OPTIMAL:
        arcs = [a for a in arcs_aut if u[a].X > 0.5]
        visites = [i for i in P if v[i].X > 0.5]
        resultat = {
            "module":5,
            "departement":"sécurité",
            "cout_total": m.ObjVal + M * sum(PR[i] for i in visites)
        }
        with open(DATA_OUT / "cout_total.json", "w", encoding="utf-8") as f:
            json.dump(resultat,f,ensure_ascii=False, indent=2)
        return {
            "arcs_aut": arcs_aut,
            "points": P,
            "points_by_aile":POINTS_BY_AILE,
            "priorites":PR,
            "distances":DISTANCES,
            "visites":visites,
            "arcs":arcs,
            "resultat": resultat.get("cout_total")
        }
if __name__ == "__main__":
    out = solve()