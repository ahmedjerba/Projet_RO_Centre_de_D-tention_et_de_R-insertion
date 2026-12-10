"""
backend/module_7/solver.py
M7 : Transport et escortes — VRPTW avec séparation sécuritaire (PLNE)

Lit    : data/input/vehicules.csv, destinations.csv, distances_externes.csv,
         transferts.csv, residents.csv
         (optionnel) data/outputs/module_1/residents_affectes.csv
Écrit  : data/outputs/module_7/tournees_transport.csv
         data/outputs/module_7/cout_total.json  (contrat d'interface M8)
         data/outputs/module_7/carte_tournees.html (carte Folium)
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path
from typing import Any

import folium
import gurobipy as gp
import pandas as pd
from gurobipy import GRB

ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_7"
M1_OUT = ROOT / "data" / "outputs" / "module_1" / "residents_affectes.csv"

DEPOT_ID = "D00"
DEPARTEMENT = "TRA"
FENETRE_DEFAUT_MIN = 60.0
SERVICE_DEFAUT_MIN = 5.0
SEUIL_HAUTE_SECURITE = 4
TIME_LIMIT_DEFAUT = 60.0

SCENARIO_PRESETS: dict[str, dict[str, Any]] = {
    "base": {
        "nom": "base",
        "label": "Scénario de base",
        "description": "Flotte disponible nominale et fenêtres de temps de 60 min.",
        "vehicule_panne": None,
        "reduction_fenetre_min": 0.0,
    },
    "panne_vehicule": {
        "nom": "panne_vehicule",
        "label": "Scénario 1 — Véhicule en panne",
        "description": "Un véhicule actif (V01 par défaut) est mis hors service.",
        "vehicule_panne": "V01",
        "reduction_fenetre_min": 0.0,
    },
    "fenetres_reduites": {
        "nom": "fenetres_reduites",
        "label": "Scénario 2 — Fenêtres de temps réduites (-30 min)",
        "description": "La largeur des fenêtres d'arrivée est réduite de 30 minutes.",
        "vehicule_panne": None,
        "reduction_fenetre_min": 30.0,
    },
}

PALETTE_VEHICULES = [
    "#1f77b4", "#d62728", "#2ca02c", "#9467bd",
    "#ff7f0e", "#17becf", "#8c564b", "#e377c2",
]


def _hhmm_to_min(val: str) -> float:
    parts = str(val).strip().split(":")
    return int(parts[0]) * 60.0 + int(parts[1])


def _min_to_hhmm(minutes: float) -> str:
    m = int(round(minutes))
    h, rem = divmod(max(0, m), 60)
    return f"{h:02d}:{rem:02d}"


def _floyd_warshall(
    dest_ids: list[str],
    dist_raw: dict[tuple[str, str], tuple[float, float]],
) -> tuple[dict[tuple[str, str], float], dict[tuple[str, str], float], dict[tuple[str, str], list[str]]]:
    """Calcule les plus courts chemins (distance et durée) pour garantir l'inégalité triangulaire."""
    dist: dict[tuple[str, str], float] = {}
    duree: dict[tuple[str, str], float] = {}
    nxt: dict[tuple[str, str], str | None] = {}

    for i in dest_ids:
        for j in dest_ids:
            if i == j:
                dist[i, j] = 0.0
                duree[i, j] = 0.0
                nxt[i, j] = j
            elif (i, j) in dist_raw:
                dist[i, j] = float(dist_raw[i, j][0])
                duree[i, j] = float(dist_raw[i, j][1])
                nxt[i, j] = j
            else:
                dist[i, j] = math.inf
                duree[i, j] = math.inf
                nxt[i, j] = None

    for k in dest_ids:
        for i in dest_ids:
            for j in dest_ids:
                if dist[i, k] + dist[k, j] < dist[i, j] - 1e-9:
                    dist[i, j] = dist[i, k] + dist[k, j]
                    duree[i, j] = duree[i, k] + duree[k, j]
                    nxt[i, j] = nxt[i, k]

    paths: dict[tuple[str, str], list[str]] = {}
    for i in dest_ids:
        for j in dest_ids:
            if nxt[i, j] is None:
                paths[i, j] = []
                continue
            cur = i
            path = [cur]
            while cur != j:
                cur = nxt[cur, j]  # type: ignore[assignment]
                if cur is None or len(path) > len(dest_ids) + 1:
                    path = []
                    break
                path.append(cur)
            paths[i, j] = path

    return dist, duree, paths


def load_inputs(data_in: Path | None = None) -> dict[str, Any]:
    base = Path(data_in) if data_in else DATA_IN
    vehicules = pd.read_csv(base / "vehicules.csv")
    destinations = pd.read_csv(base / "destinations.csv")
    distances = pd.read_csv(base / "distances_externes.csv")
    transferts = pd.read_csv(base / "transferts.csv")
    residents = pd.read_csv(base / "residents.csv")

    # Enrichissement optionnel depuis M1 (contrat d'interface)
    m1_used = False
    if M1_OUT.exists():
        try:
            m1_df = pd.read_csv(M1_OUT)
            if {"id_resident", "profil_securitaire"}.issubset(m1_df.columns):
                m1_map = m1_df.set_index("id_resident")["profil_securitaire"].to_dict()
                residents["profil_securitaire"] = residents.apply(
                    lambda r: m1_map.get(r["id_resident"], r["profil_securitaire"]),
                    axis=1,
                )
                m1_used = True
        except Exception:
            pass

    return {
        "vehicules": vehicules,
        "destinations": destinations,
        "distances": distances,
        "transferts": transferts,
        "residents": residents,
        "m1_used": m1_used,
    }


def _solve_day(
    date_str: str,
    transfers_day: list[dict[str, Any]],
    vehicles: list[dict[str, Any]],
    dist: dict[tuple[str, str], float],
    duree: dict[tuple[str, str], float],
    fenetre_min: float,
    service_min: float,
    seuil_sec: int,
    time_limit: float,
) -> dict[str, Any]:
    """Résout le VRPTW pour une journée donnée."""
    K = [t["id_transfert"] for t in transfers_day]
    t_map = {t["id_transfert"]: t for t in transfers_day}
    N = [DEPOT_ID] + K
    V = [v["id_vehicule"] for v in vehicles]
    v_map = {v["id_vehicule"]: v for v in vehicles}

    if not V:
        return {
            "date": date_str,
            "status": "infeasible",
            "obj": None,
            "routes": [],
            "assignments": [],
            "iis": ["aucun_vehicule_disponible"],
            "num_vars": 0,
            "num_constrs": 0,
            "runtime": 0.0,
        }

    def dest_of(node: str) -> str:
        return DEPOT_ID if node == DEPOT_ID else str(t_map[node]["id_destination"])

    m = gp.Model(f"M7_VRPTW_{date_str}")
    m.Params.OutputFlag = 0
    m.Params.TimeLimit = time_limit
    m.Params.DualReductions = 0

    arcs = [(i, j, v) for v in V for i in N for j in N if i != j]
    p = m.addVars(arcs, vtype=GRB.BINARY, name="p")
    a = m.addVars(K, V, vtype=GRB.BINARY, name="a")
    AR = m.addVars(K, V, lb=0.0, ub=1440.0, vtype=GRB.CONTINUOUS, name="AR")
    u = m.addVars(K, V, lb=0.0, ub=float(len(K)), vtype=GRB.CONTINUOUS, name="u")

    # Objectif : minimiser le coût kilométrique total
    m.setObjective(
        gp.quicksum(
            float(v_map[v]["cout_km"]) * dist[dest_of(i), dest_of(j)] * p[i, j, v]
            for i, j, v in arcs
        ),
        GRB.MINIMIZE,
    )

    # C1 : chaque transfert est affecté à exactement un véhicule
    m.addConstrs((a.sum(k, "*") == 1 for k in K), name="C1_affectation_unique")

    # C2 : couplage affectation / routage et conservation du flot
    for k in K:
        for v in V:
            m.addConstr(
                gp.quicksum(p[i, k, v] for i in N if i != k) == a[k, v],
                name=f"C2_in_{k}_{v}",
            )
            m.addConstr(
                gp.quicksum(p[k, j, v] for j in N if j != k) == a[k, v],
                name=f"C2_out_{k}_{v}",
            )
    for v in V:
        m.addConstr(
            gp.quicksum(p[DEPOT_ID, j, v] for j in K) <= 1,
            name=f"C2_depot_out_{v}",
        )
        m.addConstr(
            gp.quicksum(p[DEPOT_ID, j, v] for j in K)
            == gp.quicksum(p[i, DEPOT_ID, v] for i in K),
            name=f"C2_depot_bal_{v}",
        )

    # C3 : capacité des véhicules
    for v in V:
        m.addConstr(
            gp.quicksum(a[k, v] for k in K) <= int(v_map[v]["capacite_personnes"]),
            name=f"C3_capacite_{v}",
        )

    # C4 : propagation des temps et fenêtres temporelles (big-M par arc)
    l_k_map: dict[str, float] = {}
    for k in K:
        l_k = float(t_map[k]["heure_min"])
        l_k_map[k] = l_k
        e_k = max(0.0, l_k - fenetre_min)
        for v in V:
            m.addConstr(AR[k, v] >= e_k * a[k, v], name=f"C4_win_min_{k}_{v}")
            m.addConstr(AR[k, v] <= l_k * a[k, v], name=f"C4_win_max_{k}_{v}")
            # Départ du dépôt >= 0 : temps d'arrivée au premier arrêt >= duree(D00, dest(k))
            d0 = duree[DEPOT_ID, dest_of(k)]
            m.addConstr(
                AR[k, v] >= d0 * p[DEPOT_ID, k, v],
                name=f"C4_depot_time_{k}_{v}",
            )

    for i in K:
        for j in K:
            if i == j:
                continue
            dt = duree[dest_of(i), dest_of(j)]
            srv = service_min if dest_of(i) != dest_of(j) else 0.0
            m_ij = l_k_map[i] + srv + dt
            for v in V:
                m.addConstr(
                    AR[j, v] >= AR[i, v] + srv + dt - m_ij * (1 - p[i, j, v]),
                    name=f"C4_prop_{i}_{j}_{v}",
                )

    # C5 : séparation des résidents à haut profil sécuritaire
    high_sec = [k for k in K if int(t_map[k]["profil_securitaire"]) >= seuil_sec]
    if len(high_sec) > 1:
        for v in V:
            m.addConstr(
                gp.quicksum(a[k, v] for k in high_sec) <= 1,
                name=f"C5_securite_{v}",
            )

    # C6 : élimination des sous-tours (MTZ)
    n_k = float(len(K))
    for i in K:
        for j in K:
            if i == j:
                continue
            for v in V:
                m.addConstr(
                    u[i, v] - u[j, v] + n_k * p[i, j, v] <= n_k - 1.0,
                    name=f"C6_mtz_{i}_{j}_{v}",
                )

    m.update()
    num_vars = int(m.NumVars)
    num_constrs = int(m.NumConstrs)

    m.optimize()

    if m.Status == GRB.INFEASIBLE:
        m.computeIIS()
        iis = [c.ConstrName for c in m.getConstrs() if c.IISConstr]
        return {
            "date": date_str,
            "status": "infeasible",
            "obj": None,
            "routes": [],
            "assignments": [],
            "iis": iis[:30],
            "num_vars": num_vars,
            "num_constrs": num_constrs,
            "runtime": float(m.Runtime),
        }

    if m.SolCount == 0:
        return {
            "date": date_str,
            "status": "time_limit",
            "obj": None,
            "routes": [],
            "assignments": [],
            "iis": [],
            "num_vars": num_vars,
            "num_constrs": num_constrs,
            "runtime": float(m.Runtime),
        }

    status = "optimal" if m.Status == GRB.OPTIMAL else "time_limit"
    routes: list[dict[str, Any]] = []
    assignments: list[dict[str, Any]] = []

    for v in V:
        succ = {
            i: j
            for i in N
            for j in N
            if i != j and p[i, j, v].X > 0.5
        }
        if DEPOT_ID not in succ:
            continue
        seq_nodes = [DEPOT_ID]
        cur = succ[DEPOT_ID]
        while cur != DEPOT_ID and len(seq_nodes) <= len(N) + 1:
            seq_nodes.append(cur)
            cur = succ[cur]
        seq_nodes.append(DEPOT_ID)

        total_dist = 0.0
        total_dur = 0.0
        dest_seq = [dest_of(node) for node in seq_nodes]
        for idx in range(len(seq_nodes) - 1):
            d_from, d_to = dest_seq[idx], dest_seq[idx + 1]
            total_dist += dist[d_from, d_to]
            total_dur += duree[d_from, d_to]
        cost_v = total_dist * float(v_map[v]["cout_km"])

        stops = []
        for node in seq_nodes[1:-1]:
            tr = t_map[node]
            arr_min = float(AR[node, v].X)
            stops.append({
                "id_transfert": node,
                "id_resident": tr["id_resident"],
                "id_destination": tr["id_destination"],
                "destination_nom": tr["destination_nom"],
                "profil_securitaire": int(tr["profil_securitaire"]),
                "heure_requise": tr["heure_arrivee_requise"],
                "heure_arrivee": _min_to_hhmm(arr_min),
                "arrivee_min": round(arr_min, 1),
            })
            assignments.append({
                "date": date_str,
                "id_vehicule": v,
                "type_vehicule": v_map[v]["type"],
                "id_transfert": node,
                "id_resident": tr["id_resident"],
                "id_destination": tr["id_destination"],
                "destination_nom": tr["destination_nom"],
                "profil_securitaire": int(tr["profil_securitaire"]),
                "heure_requise": tr["heure_arrivee_requise"],
                "heure_arrivee": _min_to_hhmm(arr_min),
            })

        routes.append({
            "date": date_str,
            "id_vehicule": v,
            "type_vehicule": v_map[v]["type"],
            "capacite": int(v_map[v]["capacite_personnes"]),
            "nb_residents": len(stops),
            "cout_km": float(v_map[v]["cout_km"]),
            "distance_km": round(total_dist, 2),
            "duree_min": round(total_dur, 1),
            "cout": round(cost_v, 2),
            "sequence_noeuds": seq_nodes,
            "sequence_destinations": dest_seq,
            "stops": stops,
        })

    return {
        "date": date_str,
        "status": status,
        "obj": float(m.ObjVal),
        "routes": routes,
        "assignments": assignments,
        "iis": [],
        "num_vars": num_vars,
        "num_constrs": num_constrs,
        "runtime": float(m.Runtime),
    }


def _build_folium_map(
    destinations_df: pd.DataFrame,
    routes: list[dict[str, Any]],
    paths: dict[tuple[str, str], list[str]],
    out_html: Path,
) -> str:
    """Génère la carte Folium des destinations et des tournées avec légende et calques par date."""
    # Coordonnées légèrement espacées si deux sites sont quasi superposés (ex. D06/D08 à Sfax)
    coords = {
        row["id_destination"]: (float(row["latitude"]), float(row["longitude"]), row["nom"], row["type"])
        for _, row in destinations_df.iterrows()
    }
    if "D08" in coords and "D06" in coords:
        lat8, lon8, nom8, t8 = coords["D08"]
        if abs(lat8 - coords["D06"][0]) < 0.01 and abs(lon8 - coords["D06"][1]) < 0.01:
            coords["D08"] = (lat8 - 0.035, lon8 - 0.035, nom8, t8)

    depot_lat, depot_lon, _, _ = coords[DEPOT_ID]
    fmap = folium.Map(location=[depot_lat, depot_lon], zoom_start=8, tiles="OpenStreetMap")

    # Regrouper les arrêts par destination pour enrichir les popups
    stops_by_dest: dict[str, list[str]] = defaultdict(list)
    for r in routes:
        for s in r.get("stops", []):
            stops_by_dest[s["id_destination"]].append(
                f"{r['date']} · {r['id_vehicule']} · {s['id_transfert']} ({s['id_resident']}, {s['heure_arrivee']})"
            )

    all_latlons = []
    for did, (lat, lon, nom, dtype) in coords.items():
        all_latlons.append([lat, lon])
        if did == DEPOT_ID:
            icon_color, icon_name = "black", "home"
        elif dtype == "tribunal":
            icon_color, icon_name = "blue", "briefcase"
        elif dtype == "hopital":
            icon_color, icon_name = "red", "plus-sign"
        else:
            icon_color, icon_name = "purple", "lock"

        dest_stops = stops_by_dest.get(did, [])
        stops_html = (
            "<br>".join(dest_stops[:8]) + (f"<br><i>+{len(dest_stops) - 8} autres</i>" if len(dest_stops) > 8 else "")
            if dest_stops
            else "Dépôt central / aucun arrêt"
        )
        folium.Marker(
            location=[lat, lon],
            popup=folium.Popup(
                f"<b>{did} — {nom}</b><br><i>Type : {dtype}</i><hr style='margin:4px 0'>{stops_html}",
                max_width=300,
            ),
            tooltip=f"{did} : {nom} ({len(dest_stops)} arrêt(s))",
            icon=folium.Icon(color=icon_color, icon=icon_name, prefix="glyphicon"),
        ).add_to(fmap)

    veh_colors: dict[str, str] = {}
    date_groups: dict[str, folium.FeatureGroup] = {}
    for r in routes:
        d = r["date"]
        if d not in date_groups:
            date_groups[d] = folium.FeatureGroup(name=f"Tournées {d}", show=True)

    for idx, r in enumerate(routes):
        vid = r["id_vehicule"]
        if vid not in veh_colors:
            veh_colors[vid] = PALETTE_VEHICULES[len(veh_colors) % len(PALETTE_VEHICULES)]
        color = veh_colors[vid]

        dest_seq = r["sequence_destinations"]
        full_waypoints: list[str] = []
        for i in range(len(dest_seq) - 1):
            seg = paths.get((dest_seq[i], dest_seq[i + 1]), [dest_seq[i], dest_seq[i + 1]])
            if not full_waypoints:
                full_waypoints.extend(seg)
            else:
                full_waypoints.extend(seg[1:])

        # Léger décalage visuel par tournée pour éviter la superposition parfaite
        offset = ((idx % 5) - 2) * 0.004
        latlons = [
            [coords[d][0] + (0.0 if d == DEPOT_ID else offset), coords[d][1] + (0.0 if d == DEPOT_ID else offset)]
            for d in full_waypoints
            if d in coords
        ]
        if len(latlons) >= 2:
            stops_txt = " → ".join(
                f"{s['id_destination']} ({s['id_resident']} @ {s['heure_arrivee']})"
                for s in r.get("stops", [])
            )
            popup_html = (
                f"<b>{r['date']} — {vid} ({r['type_vehicule']})</b><br>"
                f"Trajet : {' → '.join(dest_seq)}<br>"
                f"Arrêts : {stops_txt}<br>"
                f"Distance : {r['distance_km']} km · Durée : {r['duree_min']} min · Coût : <b>{r['cout']} €</b>"
            )
            folium.PolyLine(
                locations=latlons,
                color=color,
                weight=4,
                opacity=0.85,
                popup=folium.Popup(popup_html, max_width=320),
                tooltip=f"{r['date']} | {vid} : {' → '.join(dest_seq)} ({r['distance_km']} km, {r['cout']} €)",
            ).add_to(date_groups[r["date"]])

    for fg in date_groups.values():
        fg.add_to(fmap)

    if len(date_groups) > 1:
        folium.LayerControl(collapsed=False).add_to(fmap)

    if all_latlons:
        fmap.fit_bounds(all_latlons, padding=(30, 30))

    legend_items = "".join(
        f"<div><span style='display:inline-block;width:12px;height:4px;background:{c};margin-right:6px;vertical-align:middle;'></span>{v}</div>"
        for v, c in sorted(veh_colors.items())
    )
    legend_html = (
        "<div style='position:fixed;bottom:16px;left:16px;z-index:9999;background:rgba(255,255,255,0.94);"
        "padding:10px 12px;border-radius:6px;border:1px solid #ccc;font-size:12px;line-height:1.4;'>"
        f"<b>Véhicules ({len(routes)} tournées)</b>{legend_items}</div>"
    )
    fmap.get_root().html.add_child(folium.Element(legend_html))

    out_html.parent.mkdir(parents=True, exist_ok=True)
    fmap.save(str(out_html))
    return fmap.get_root().render()


def solve(scenario: dict[str, Any] | None = None) -> dict[str, Any]:
    """Point d'entrée principal du solveur M7."""
    scenario = dict(scenario or {})
    nom = str(scenario.get("nom", "base"))
    preset = SCENARIO_PRESETS.get(nom, {})

    vehicule_panne = scenario.get("vehicule_panne", preset.get("vehicule_panne"))
    reduction_fenetre = float(scenario.get("reduction_fenetre_min", preset.get("reduction_fenetre_min", 0.0)))
    fenetre_min = max(10.0, float(scenario.get("fenetre_min", FENETRE_DEFAUT_MIN)) - reduction_fenetre)
    service_min = float(scenario.get("service_min", SERVICE_DEFAUT_MIN))
    seuil_sec = int(scenario.get("seuil_haute_securite", SEUIL_HAUTE_SECURITE))
    time_limit = float(scenario.get("time_limit", TIME_LIMIT_DEFAUT))
    export = bool(scenario.get("export", True))
    data_in = Path(scenario["data_in"]) if scenario.get("data_in") else DATA_IN

    data = load_inputs(data_in)
    veh_df = data["vehicules"].copy()
    dest_df = data["destinations"].copy()
    dist_df = data["distances"].copy()
    tr_df = data["transferts"].copy()
    res_df = data["residents"].copy()

    if vehicule_panne:
        veh_df.loc[veh_df["id_vehicule"] == vehicule_panne, "disponible"] = 0

    active_vehicles = veh_df[veh_df["disponible"] == 1].to_dict("records")

    dest_ids = dest_df["id_destination"].tolist()
    dest_names = dict(zip(dest_df["id_destination"], dest_df["nom"]))
    dist_raw = {
        (row["id_origine"], row["id_destination"]): (row["distance_km"], row["duree_min"])
        for _, row in dist_df.iterrows()
    }
    dist, duree, paths = _floyd_warshall(dest_ids, dist_raw)

    res_sec = dict(zip(res_df["id_resident"], res_df["profil_securitaire"]))

    tr_df["heure_min"] = tr_df["heure_arrivee_requise"].apply(_hhmm_to_min)
    tr_df["profil_securitaire"] = tr_df["id_resident"].map(lambda r: int(res_sec.get(r, 1)))
    tr_df["destination_nom"] = tr_df["id_destination"].map(lambda d: str(dest_names.get(d, d)))

    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in tr_df.sort_values(["date", "heure_min", "id_transfert"]).to_dict("records"):
        by_day[str(row["date"])].append(row)

    day_results = []
    all_routes: list[dict[str, Any]] = []
    all_assignments: list[dict[str, Any]] = []
    total_vars = 0
    total_constrs = 0
    total_runtime = 0.0
    infeasible_days = []
    time_limit_days = []

    for date_str in sorted(by_day.keys()):
        res_day = _solve_day(
            date_str=date_str,
            transfers_day=by_day[date_str],
            vehicles=active_vehicles,
            dist=dist,
            duree=duree,
            fenetre_min=fenetre_min,
            service_min=service_min,
            seuil_sec=seuil_sec,
            time_limit=time_limit,
        )
        day_results.append(res_day)
        total_vars += res_day["num_vars"]
        total_constrs += res_day["num_constrs"]
        total_runtime += res_day["runtime"]
        if res_day["status"] == "infeasible":
            infeasible_days.append(res_day)
        elif res_day["status"] == "time_limit":
            time_limit_days.append(res_day)
        all_routes.extend(res_day["routes"])
        all_assignments.extend(res_day["assignments"])

    if infeasible_days:
        iis_list = [f"{d['date']}: {c}" for d in infeasible_days for c in d["iis"]]
        return {
            "status": "infeasible",
            "scenario": nom,
            "obj": None,
            "message": f"Modèle infaisable pour {len(infeasible_days)} journée(s).",
            "contraintes_en_conflit": iis_list[:50],
            "num_vars": total_vars,
            "num_constrs": total_constrs,
            "temps_s": round(total_runtime, 3),
            "fenetre_min": fenetre_min,
            "vehicule_panne": vehicule_panne,
            "m1_used": data["m1_used"],
        }

    overall_status = "time_limit" if time_limit_days else "optimal"
    total_cost = round(sum(r["cout"] for r in all_routes), 2)
    total_dist = round(sum(r["distance_km"] for r in all_routes), 2)
    total_dur = round(sum(r["duree_min"] for r in all_routes), 1)

    sortie = DATA_OUT if (nom == "base" and not vehicule_panne and reduction_fenetre == 0.0) else DATA_OUT / "scenarios" / nom
    map_html = ""
    if export:
        sortie.mkdir(parents=True, exist_ok=True)
        pd.DataFrame(all_assignments).to_csv(sortie / "tournees_transport.csv", index=False)
        with open(sortie / "cout_total.json", "w", encoding="utf-8") as f:
            json.dump(
                {"module": 7, "departement": DEPARTEMENT, "cout_total": total_cost},
                f,
                ensure_ascii=False,
                indent=2,
            )
        map_html = _build_folium_map(dest_df, all_routes, paths, sortie / "carte_tournees.html")

    return {
        "status": overall_status,
        "scenario": nom,
        "obj": total_cost,
        "cout_total": total_cost,
        "distance_totale_km": total_dist,
        "duree_totale_min": total_dur,
        "nb_transferts": len(tr_df),
        "nb_tournees": len(all_routes),
        "nb_vehicules_disponibles": len(active_vehicles),
        "fenetre_min": fenetre_min,
        "vehicule_panne": vehicule_panne,
        "temps_s": round(total_runtime, 3),
        "num_vars": total_vars,
        "num_constrs": total_constrs,
        "m1_used": data["m1_used"],
        "routes": all_routes,
        "resultats": all_assignments,
        "map_html": map_html,
    }


if __name__ == "__main__":
    for sc in ("base", "panne_vehicule", "fenetres_reduites"):
        out = solve({"nom": sc})
        print(
            sc,
            "->",
            {k: out.get(k) for k in ("status", "cout_total", "distance_totale_km", "nb_tournees", "temps_s", "num_vars", "num_constrs")},
        )
