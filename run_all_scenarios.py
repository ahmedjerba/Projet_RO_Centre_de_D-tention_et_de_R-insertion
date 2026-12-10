"""
run_all_scenarios.py : Exécute tous les modules (M1..M8) sur base + scénarios,
sans contaminer les sorties de base, et exporte data/outputs/rapport_resultats.json et .csv.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
for p in (str(ROOT), str(BACKEND)):
    if p not in sys.path:
        sys.path.insert(0, p)

from backend.module_1.solver import solve as s1
from backend.module_2.solver import solve as s2
from backend.module_3.solver import solve as s3
from backend.module_4.solver import solve as s4
from backend.module_5.solver import solve as s5
from backend.module_6.solver import solve as s6
from backend.module_7.solver import solve as s7
from backend.module_8.solver import solve as s8


def _row(module: str, scenario: str, res: dict, extra: dict | None = None) -> dict:
    taille = res.get("taille") or {}
    obj = res.get("objectif")
    if isinstance(obj, dict):
        obj = obj.get("total")
    if obj is None:
        obj = res.get("obj")
    if obj is None:
        obj = res.get("cout_total")

    cout_total = res.get("cout_total")
    if cout_total is None:
        cout_total = (res.get("kpi") or {}).get("cout_total")
    if cout_total is None:
        cout_total = (res.get("kpis") or {}).get("budget_utilise")
    if cout_total is None and module in ("M1", "M2"):
        cout_total = res.get("obj")

    row = {
        "module": module,
        "scenario": scenario,
        "statut": res.get("status"),
        "objectif": obj,
        "cout_total": cout_total,
        "mip_gap": res.get("mip_gap", res.get("gap", 0.0)),
        "temps_s": res.get("temps_s", (res.get("kpis") or {}).get("temps_s", res.get("temps_resolution_s"))),
        "NumVars": taille.get("NumVars", taille.get("variables", res.get("num_vars"))),
        "NumBinVars": taille.get("NumBinVars", taille.get("binaires")),
        "NumIntVars": taille.get("NumIntVars", 0),
        "NumConstrs": taille.get("NumConstrs", taille.get("contraintes", res.get("num_constrs"))),
    }
    if extra:
        row.update(extra)
    return row


def main() -> list[dict]:
    rows = []

    # M1
    for sc, arg in [
        ("base", {"nom": "base"}),
        ("surpopulation", {"nom": "surpopulation", "data_in": str(ROOT / "data" / "input_120")}),
        ("aile_c", {"nom": "aile_c", "delta_niveau_aile": {"C": -1}}),
    ]:
        r = s1(arg)
        occ = r.get("occupation") or []
        res_list = r.get("resultats") or []
        eff_by_u = {}
        res_aile = {}
        np4_aile = {}
        for row_r in res_list:
            u_id = row_r.get("id_unite")
            aile = row_r.get("aile")
            eff_by_u[u_id] = eff_by_u.get(u_id, 0) + 1
            res_aile[aile] = res_aile.get(aile, 0) + 1
            if int(row_r.get("profil_securitaire", 0)) >= 4:
                np4_aile[aile] = np4_aile.get(aile, 0) + 1
        occ_par_unite = [
            {
                "id_unite": u.get("id_unite"),
                "effectif": eff_by_u.get(u.get("id_unite"), u.get("occupants", 0)),
                "capacite": u.get("capacite_max", u.get("capacite")),
            }
            for u in occ
        ]
        unites_utilisees = sum(1 for u in occ_par_unite if u["effectif"] > 0)
        rows.append(_row("M1", sc, r, {
            "nb_residents": r.get("nb_residents"),
            "unites_utilisees": unites_utilisees,
            "residents_par_aile": res_aile,
            "np4_par_aile": np4_aile,
            "occupation_par_unite": occ_par_unite,
            "ecart_moyen": round(float(r.get("obj", 0.0)) / r["nb_residents"], 4) if r.get("nb_residents") else None,
        }))

    # M2
    for sc, arg in [
        ("base", {"nom": "base"}),
        ("effectif_reduit", {"nom": "effectif_reduit", "reduction_effectif": 0.15}),
        ("alerte_aile_b", {"nom": "alerte_aile_b", "facteur_aile": {"B": 2.0}}),
    ]:
        r = s2(arg)
        rows.append(_row("M2", sc, r, {
            "cout_fixe_total": r.get("cout_fixe_total"),
            "cout_horaire_total": r.get("cout_horaire_total"),
            "nb_equipes_activees": r.get("nb_equipes_activees"),
            "besoin_par_periode": r.get("besoin_par_periode"),
        }))

    # M3
    for sc, arg in [
        ("base", {"nom": "base", "source_stock": "produits"}),
        ("S1_prix_plus_30", {"nom": "S1", "facteur_prix": 1.3, "source_stock": "produits"}),
        ("S2_rupture_auto3", {"nom": "S2", "rupture": "auto3", "source_stock": "produits"}),
    ]:
        r = s3(arg)
        rows.append(_row("M3", sc, r, {
            "cout_journalier": r.get("cout_journalier"),
            "cout_semaine": r.get("cout_total"),
            "cout_par_regime": r.get("cout_par_regime"),
        }))

    # M4
    for sc, kw in [
        ("base", {"export": False}),
        ("budget_moins_15", {"facteur": 0.85, "export": False}),
        ("boost_capacite_50", {"boost_ateliers": ["AT01", "AT02"], "boost_factor": 1.5, "export": False}),
    ]:
        r = s4(**kw)
        kpis = r.get("kpis") or {}
        rows.append(_row("M4", sc, r, {
            "nb_inscriptions": kpis.get("nb_inscriptions"),
            "nb_residents_inscrits": kpis.get("nb_residents_inscrits"),
            "budget_disponible": kpis.get("budget_disponible"),
            "budget_utilise": kpis.get("budget_utilise"),
            "budget_sature": kpis.get("budget_sature"),
            "ateliers_boostes": kw.get("boost_ateliers", []),
        }))

    # M5
    for sc, arg in [
        ("base", {"nom": "base"}),
        ("alerte_aile_b", {"nom": "alerte_aile_b", "sec_raise": {"B": 3}}),
        ("alerte_aile_b_8", {"nom": "alerte_aile_b_8", "sec_raise": {"B": 6}}),
        ("alerte_aile_b_9", {"nom": "alerte_aile_b_9", "sec_raise": {"B": 7}}),
        ("ronde_rapide", {"nom": "ronde_rapide", "t_max": 40.0}),
        ("haute_priorite", {"nom": "haute_priorite", "importance_priorite": 2.5}),
    ]:
        r = s5(arg)
        rows.append(_row("M5", sc, r, {
            "duree_min": r.get("duree_min"),
            "nb_circuits": r.get("nb_circuits"),
            "nb_visites": len(r.get("visites") or []),
            "non_visites_par_aile": r.get("non_visites_par_aile"),
        }))

    # M6
    for sc, arg in [
        ("base", {"nom": "base"}),
        ("prix_plus_20", {"nom": "prix_plus_20", "hausse_prix": 0.2, "fournisseur_prix": "principal"}),
        ("delai_plus_2", {"nom": "delai_plus_2", "delta_delai": 2, "fournisseur_delai": "tous"}),
    ]:
        r = s6(arg)
        kpi = r.get("kpi") or {}
        rows.append(_row("M6", sc, r, {
            "taux_service": kpi.get("taux_service"),
            "rupture_totale": kpi.get("rupture_totale"),
            "nb_commandes": kpi.get("nb_commandes"),
        }))

    # M7
    for sc, arg in [
        ("base", {"nom": "base"}),
        ("panne_vehicule", {"nom": "panne_vehicule", "vehicule_panne": "V01"}),
        ("fenetres_reduites", {"nom": "fenetres_reduites", "reduction_fenetre_min": 30.0}),
    ]:
        r = s7(arg)
        rows.append(_row("M7", sc, r, {
            "distance_totale_km": r.get("distance_totale_km"),
            "nb_tournees": r.get("nb_tournees"),
            "nb_transferts": r.get("nb_transferts"),
        }))

    # M8
    for sc, kw in [
        ("base", {"scenario_id": "base"}),
        ("budget_reduit", {"scenario_id": "budget_reduit", "facteur": 0.85}),
        ("priorite_reinsertion", {"scenario_id": "priorite_reinsertion", "mult_priorite_rei": 2.0}),
    ]:
        r = s8(**kw)
        alloc = {x["id_departement"]: x["budget_alloue"] for x in (r.get("resultats") or [])}
        rows.append(_row("M8", sc, r, {
            "allocations": alloc,
            "contraintes_actives": r.get("contraintes_actives"),
            "couts_modules": r.get("couts_modules"),
        }))

    out_dir = ROOT / "data" / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "rapport_resultats.json").write_text(
        json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    pd.DataFrame(rows).to_csv(out_dir / "rapport_resultats.csv", index=False)
    return rows


if __name__ == "__main__":
    data = main()
    print(f"Exported {len(data)} scenario rows to data/outputs/rapport_resultats.json and .csv")
