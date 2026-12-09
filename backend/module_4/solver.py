from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any, Sequence

import pandas as pd

try:
    from .data_loader import DEFAULT_OUTPUT_DIR, load_module_data
    from .exporter import build_results_payload, export_outputs
    from .model import solve_plne
except ImportError:
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from module_4.data_loader import DEFAULT_OUTPUT_DIR, load_module_data
    from module_4.exporter import build_results_payload, export_outputs
    from module_4.model import solve_plne


def solve(
    facteur: float = 1.0,
    boost_ateliers: Sequence[str] | None = None,
    boost_factor: float = 1.0,
    max_ateliers_par_resident: int = 2,
    bonus_interet: float = 0.2,
    time_limit: float = 60.0,
    export: bool = True,
    input_dir: Path | str | None = None,
    output_dir: Path | str | None = None,
    residents_df: pd.DataFrame | None = None,
    ateliers_df: pd.DataFrame | None = None,
    aile_atelier_df: pd.DataFrame | None = None,
    affectations_df: pd.DataFrame | None = None,
    budget_override: float | None = None,
    verbose: bool = False,
) -> dict[str, Any]:
    """Point d'entrée principal du solveur M4 (Ateliers de réinsertion)."""
    data = load_module_data(
        input_dir=input_dir,
        bonus_interet=bonus_interet,
        residents_df=residents_df,
        ateliers_df=ateliers_df,
        aile_atelier_df=aile_atelier_df,
        affectations_df=affectations_df,
        budget_override=budget_override,
    )

    boosted = [aid.strip() for aid in (boost_ateliers or []) if aid.strip()]
    unknown = [aid for aid in boosted if aid not in data.ateliers]
    if unknown:
        valid = ", ".join(sorted(data.ateliers))
        raise ValueError(
            f"Atelier(s) inconnu(s) dans boost_ateliers: {unknown}. Valides: {valid}"
        )

    capacities = {
        aid: (
            int(round(at.capacite_max * boost_factor))
            if aid in boosted
            else at.capacite_max
        )
        for aid, at in data.ateliers.items()
    }
    budget_disponible = round(data.budget_base * float(facteur), 2)

    outcome = solve_plne(
        data=data,
        capacities=capacities,
        budget_disponible=budget_disponible,
        max_ateliers_par_resident=max_ateliers_par_resident,
        time_limit=time_limit,
        verbose=verbose,
    )

    scenario_meta = {
        "facteur_budget": float(facteur),
        "boost_ateliers": boosted,
        "boost_factor": float(boost_factor),
        "max_ateliers_par_resident": max_ateliers_par_resident,
        "bonus_interet": bonus_interet,
    }
    payload = build_results_payload(
        data=data,
        outcome=outcome,
        capacities=capacities,
        budget_disponible=budget_disponible,
        scenario_meta=scenario_meta,
    )

    has_solution = outcome.status == "optimal" or (
        outcome.status == "time_limit" and len(outcome.selected_pairs) > 0
    )
    if export and has_solution:
        out_dir = Path(output_dir) if output_dir is not None else DEFAULT_OUTPUT_DIR
        payload["exports"] = export_outputs(payload, out_dir)

    return payload


def _cli() -> None:
    parser = argparse.ArgumentParser(description="Solveur M4 - Ateliers de réinsertion")
    parser.add_argument(
        "--facteur", type=float, default=1.0, help="Multiplicateur du budget (ex: 0.85)"
    )
    parser.add_argument(
        "--boost",
        nargs="*",
        default=[],
        help="IDs des ateliers boostés (ex: AT04 AT09)",
    )
    parser.add_argument(
        "--boost-factor", type=float, default=1.0, help="Facteur de capacité (ex: 1.5)"
    )
    parser.add_argument(
        "--no-export",
        action="store_true",
        help="Ne pas écrire dans data/outputs/module_4/",
    )
    parser.add_argument(
        "--verbose", action="store_true", help="Afficher les logs Gurobi"
    )
    args = parser.parse_args()

    res = solve(
        facteur=args.facteur,
        boost_ateliers=args.boost,
        boost_factor=args.boost_factor,
        export=not args.no_export,
        verbose=args.verbose,
    )
    kpis = res["kpis"]
    print(f"Statut      : {res['status']}")
    print(f"Objectif    : {res['obj']} (bénéfice brut: {kpis['benefice_total_brut']})")
    print(
        f"Budget      : {kpis['cout_total']} / {kpis['budget_disponible']} € "
        f"({kpis['taux_utilisation_budget_pct']}%, source={kpis['budget_source']})"
    )
    print(
        f"Inscrits    : {kpis['nb_inscriptions']} inscriptions "
        f"({kpis['nb_residents_inscrits']}/{kpis['nb_residents_total']} résidents)"
    )


if __name__ == "__main__":
    _cli()
