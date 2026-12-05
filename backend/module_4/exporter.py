from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

import pandas as pd

from .data_loader import ModuleData
from .model import OptimizationOutcome

INSCRIPTIONS_COLUMNS = [
    "id_resident",
    "aile",
    "profil_securitaire",
    "niveau_etudes",
    "duree_peine_restante_mois",
    "interet_formation",
    "id_atelier",
    "nom_atelier",
    "type_atelier",
    "lieu",
    "duree_heures",
    "cout_par_session",
    "benefice_reinsertion",
    "score_pondere",
]


def build_results_payload(
    data: ModuleData,
    outcome: OptimizationOutcome,
    capacities: dict[str, int],
    budget_disponible: float,
    scenario_meta: dict[str, Any],
) -> dict[str, Any]:
    selected_sorted = sorted(outcome.selected_pairs, key=lambda p: (p[0], p[1]))

    resultats: list[dict[str, Any]] = []
    enrolled_by_atelier: dict[str, int] = Counter()
    enrolled_residents: set[str] = set()
    by_type: Counter[str] = Counter()
    by_aile: Counter[str] = Counter()

    cout_total = 0.0
    benefice_brut = 0.0
    heures_totales = 0

    for rid, aid in selected_sorted:
        res = data.residents[rid]
        at = data.ateliers[aid]
        score = data.scores[(rid, aid)]

        resultats.append(
            {
                "id_resident": rid,
                "aile": res.aile,
                "profil_securitaire": res.profil_securitaire,
                "niveau_etudes": res.niveau_etudes,
                "duree_peine_restante_mois": res.duree_peine_restante_mois,
                "interet_formation": res.interet_formation,
                "id_atelier": aid,
                "nom_atelier": at.nom,
                "type_atelier": at.type,
                "lieu": at.lieu,
                "duree_heures": at.duree_heures,
                "cout_par_session": round(at.cout_par_session, 2),
                "benefice_reinsertion": round(at.benefice_reinsertion, 2),
                "score_pondere": round(score, 4),
            }
        )

        enrolled_by_atelier[aid] += 1
        enrolled_residents.add(rid)
        by_type[at.type] += 1
        by_aile[res.aile] += 1
        cout_total += at.cout_par_session
        benefice_brut += at.benefice_reinsertion
        heures_totales += at.duree_heures

    ateliers_summary: list[dict[str, Any]] = []
    for aid in sorted(data.ateliers):
        at = data.ateliers[aid]
        cap = capacities[aid]
        inscrits = enrolled_by_atelier[aid]
        taux = round(100.0 * inscrits / cap, 2) if cap > 0 else 0.0
        ateliers_summary.append(
            {
                "id_atelier": aid,
                "nom": at.nom,
                "type": at.type,
                "lieu": at.lieu,
                "capacite_max": cap,
                "capacite_base": at.capacite_max,
                "inscrits": inscrits,
                "taux_occupation_pct": taux,
                "cout_par_session": round(at.cout_par_session, 2),
                "cout_total_atelier": round(inscrits * at.cout_par_session, 2),
                "benefice_total_atelier": round(inscrits * at.benefice_reinsertion, 2),
            }
        )

    nb_residents_total = len(data.residents)
    taux_budget = (
        round(100.0 * cout_total / budget_disponible, 2)
        if budget_disponible > 0
        else 0.0
    )
    taux_couverture = (
        round(100.0 * len(enrolled_residents) / nb_residents_total, 2)
        if nb_residents_total > 0
        else 0.0
    )

    payload: dict[str, Any] = {
        "status": outcome.status,
        "obj": round(outcome.obj_val, 4) if outcome.obj_val is not None else None,
        "resultats": resultats,
        "ateliers_summary": ateliers_summary,
        "kpis": {
            "cout_total": round(cout_total, 2),
            "budget_disponible": round(budget_disponible, 2),
            "budget_source": data.budget_source,
            "taux_utilisation_budget_pct": taux_budget,
            "benefice_total_brut": round(benefice_brut, 2),
            "nb_inscriptions": len(resultats),
            "nb_residents_inscrits": len(enrolled_residents),
            "nb_residents_total": nb_residents_total,
            "taux_couverture_residents_pct": taux_couverture,
            "heures_totales": heures_totales,
            "repartition_par_type": dict(sorted(by_type.items())),
            "inscriptions_par_aile": dict(sorted(by_aile.items())),
            "runtime_sec": round(outcome.runtime_sec, 4),
            "mip_gap": (
                round(outcome.mip_gap, 6) if outcome.mip_gap is not None else None
            ),
        },
        "scenario": scenario_meta,
    }

    if outcome.iis_constraints:
        payload["iis"] = outcome.iis_constraints
    if outcome.message:
        payload["message"] = outcome.message

    return payload


def export_outputs(payload: dict[str, Any], output_dir: Path) -> dict[str, str]:
    output_dir.mkdir(parents=True, exist_ok=True)

    inscriptions_path = output_dir / "inscriptions_ateliers.csv"
    occupation_path = output_dir / "occupation_ateliers.csv"
    cout_path = output_dir / "cout_total.json"

    df_inscriptions = pd.DataFrame(payload["resultats"], columns=INSCRIPTIONS_COLUMNS)
    df_inscriptions.to_csv(inscriptions_path, index=False, encoding="utf-8")

    df_occupation = pd.DataFrame(payload["ateliers_summary"])
    df_occupation.to_csv(occupation_path, index=False, encoding="utf-8")

    cout_doc = {
        "module": 4,
        "departement": "Reinsertion",
        "cout_total": payload["kpis"]["cout_total"],
    }
    cout_path.write_text(
        json.dumps(cout_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    return {
        "inscriptions_csv": str(inscriptions_path),
        "occupation_csv": str(occupation_path),
        "cout_total_json": str(cout_path),
    }
