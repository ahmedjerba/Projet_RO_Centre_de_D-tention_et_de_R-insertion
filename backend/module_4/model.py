from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

import gurobipy as gp
from gurobipy import GRB

from .data_loader import ModuleData


@dataclass
class OptimizationOutcome:
    status: str  # "optimal" | "infeasible" | "time_limit" | "error"
    obj_val: float | None
    selected_pairs: list[tuple[str, str]] = field(default_factory=list)
    iis_constraints: list[str] = field(default_factory=list)
    mip_gap: float | None = None
    runtime_sec: float = 0.0
    message: str | None = None


def solve_plne(
    data: ModuleData,
    capacities: dict[str, int],
    budget_disponible: float,
    *,
    max_ateliers_par_resident: int = 2,
    time_limit: float = 60.0,
    verbose: bool = False,
) -> OptimizationOutcome:
    model = gp.Model("M4_Ateliers_Reinsertion")
    model.Params.OutputFlag = 1 if verbose else 0
    model.Params.TimeLimit = time_limit

    w = model.addVars(data.compatible_pairs, vtype=GRB.BINARY, name="w")

    model.setObjective(
        gp.quicksum(data.scores[pair] * w[pair] for pair in data.compatible_pairs),
        GRB.MAXIMIZE,
    )

    by_resident: dict[str, list[str]] = defaultdict(list)
    by_atelier: dict[str, list[str]] = defaultdict(list)
    for rid, aid in data.compatible_pairs:
        by_resident[rid].append(aid)
        by_atelier[aid].append(rid)

    for aid in data.ateliers:
        model.addConstr(
            gp.quicksum(w[rid, aid] for rid in by_atelier[aid]) <= capacities[aid],
            name=f"capacite_{aid}",
        )

    for rid in data.residents:
        model.addConstr(
            gp.quicksum(w[rid, aid] for aid in by_resident[rid])
            <= max_ateliers_par_resident,
            name=f"max_ateliers_{rid}",
        )

    model.addConstr(
        gp.quicksum(
            data.ateliers[aid].cout_par_session * w[rid, aid]
            for rid, aid in data.compatible_pairs
        )
        <= budget_disponible,
        name="budget_total",
    )

    model.optimize()

    if model.Status == GRB.INF_OR_UNBD:
        model.Params.DualReductions = 0
        model.optimize()

    runtime = float(model.Runtime)

    if model.Status == GRB.OPTIMAL:
        selected = [pair for pair in data.compatible_pairs if w[pair].X > 0.5]
        return OptimizationOutcome(
            status="optimal",
            obj_val=float(model.ObjVal),
            selected_pairs=selected,
            mip_gap=float(model.MIPGap),
            runtime_sec=runtime,
        )

    if model.Status == GRB.TIME_LIMIT:
        if model.SolCount > 0:
            selected = [pair for pair in data.compatible_pairs if w[pair].X > 0.5]
            return OptimizationOutcome(
                status="time_limit",
                obj_val=float(model.ObjVal),
                selected_pairs=selected,
                mip_gap=float(model.MIPGap),
                runtime_sec=runtime,
                message="Limite de temps atteinte ; meilleure solution réalisable retournée.",
            )
        return OptimizationOutcome(
            status="time_limit",
            obj_val=None,
            runtime_sec=runtime,
            message="Limite de temps atteinte sans solution réalisable.",
        )

    if model.Status == GRB.INFEASIBLE:
        model.computeIIS()
        iis = [c.ConstrName for c in model.getConstrs() if c.IISConstr]
        return OptimizationOutcome(
            status="infeasible",
            obj_val=None,
            iis_constraints=iis,
            runtime_sec=runtime,
            message="Modèle infaisable ; contraintes en conflit identifiées via IIS.",
        )

    return OptimizationOutcome(
        status="error",
        obj_val=None,
        runtime_sec=runtime,
        message=f"Statut Gurobi inattendu: {model.Status}",
    )
