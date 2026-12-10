"""
backend/module_8/solver.py
M8 : Allocation budgétaire entre départements (PL)
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

import gurobipy as gp
import pandas as pd
from gurobipy import GRB

ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_8"
OUTPUTS_ROOT = ROOT / "data" / "outputs"

REQUIRED_BUDGET_COLS = {"id_departement", "nom", "budget_min_requis", "budget_max", "priorite"}
REQUIRED_COUTS_COLS = {"id_module", "id_departement", "cout_reel"}
REQUIRED_CONTRAINTES_COLS = {"type", "valeur"}
REQUIRED_CONTRAINTES = ("budget_total", "part_max_securite")
EPS = 1e-4

DEPT_ALIASES = {
    "SEC": "SEC", "SECURITE": "SEC", "SÉCURITÉ": "SEC",
    "RES": "RES", "RESTAURATION": "RES",
    "REI": "REI", "REINSERTION": "REI", "RÉINSERTION": "REI",
    "TRA": "TRA", "TRANSPORT": "TRA",
    "MAI": "MAI", "MAINTENANCE": "MAI",
    "ADM": "ADM", "ADMINISTRATION": "ADM",
}

SCENARIO_PRESETS = {
    "base": {
        "label": "Scénario de base",
        "facteur": 1.0,
        "mult_priorite_rei": 1.0,
    },
    "budget_reduit": {
        "label": "Scénario 1 : Budget global réduit de 15 %",
        "facteur": 0.85,
        "mult_priorite_rei": 1.0,
    },
    "priorite_reinsertion": {
        "label": "Scénario 2 : Priorité réinsertion multipliée par 2",
        "facteur": 1.0,
        "mult_priorite_rei": 2.0,
    },
}


def _normalize_dept(val: object) -> str:
    code = str(val).strip().upper()
    return DEPT_ALIASES.get(code, code)


def _require_columns(df: pd.DataFrame, required: set[str], label: str) -> None:
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Colonnes manquantes dans {label} : {', '.join(sorted(missing))}")


def _sanitize_tag(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "_", name.strip().lower()).strip("_") or "scenario"


def _read_table(df: pd.DataFrame | None, path: Path) -> pd.DataFrame:
    return df.copy() if df is not None else pd.read_csv(path)


def load_inputs(
    input_dir: Path | str | None = None,
    outputs_root: Path | str | None = None,
    *,
    budget_df: pd.DataFrame | None = None,
    couts_df: pd.DataFrame | None = None,
    contraintes_df: pd.DataFrame | None = None,
    utiliser_sorties_modules: bool = True,
) -> dict[str, Any]:
    """Charge et valide les CSV d'entrée et les cout_total.json de M2..M7."""
    in_dir = Path(input_dir) if input_dir is not None else DATA_IN
    out_root = Path(outputs_root) if outputs_root is not None else OUTPUTS_ROOT

    df_budget = _read_table(budget_df, in_dir / "budget.csv")
    df_couts = _read_table(couts_df, in_dir / "couts_modules.csv")
    df_contraintes = _read_table(contraintes_df, in_dir / "contraintes_budget.csv")

    _require_columns(df_budget, REQUIRED_BUDGET_COLS, "budget.csv")
    _require_columns(df_couts, REQUIRED_COUTS_COLS, "couts_modules.csv")
    _require_columns(df_contraintes, REQUIRED_CONTRAINTES_COLS, "contraintes_budget.csv")

    df_budget["id_departement"] = df_budget["id_departement"].map(_normalize_dept)
    if df_budget["id_departement"].duplicated().any():
        raise ValueError("budget.csv contient des id_departement en double.")

    for col in ("budget_min_requis", "budget_max", "priorite"):
        df_budget[col] = pd.to_numeric(df_budget[col], errors="raise").astype(float)
    if "budget_alloue" in df_budget.columns:
        df_budget["budget_alloue"] = (
            pd.to_numeric(df_budget["budget_alloue"], errors="coerce").fillna(0.0).astype(float)
        )
    else:
        df_budget["budget_alloue"] = 0.0

    df_couts["id_module"] = pd.to_numeric(df_couts["id_module"], errors="raise").astype(int)
    df_couts["id_departement"] = df_couts["id_departement"].map(_normalize_dept)
    # float obligatoire : évite l'écriture d'un float dans une colonne entière
    df_couts["cout_reel"] = pd.to_numeric(df_couts["cout_reel"], errors="raise").astype(float)
    if "cout_prevu" in df_couts.columns:
        df_couts["cout_prevu"] = pd.to_numeric(df_couts["cout_prevu"], errors="coerce").fillna(
            df_couts["cout_reel"]
        )
    else:
        df_couts["cout_prevu"] = df_couts["cout_reel"]
    df_couts["source"] = "couts_modules.csv"

    # Sorties cout_total.json de M2..M7 (contrat d'interface)
    if utiliser_sorties_modules and couts_df is None:
        extra_rows = []
        for mod_id in range(2, 8):
            try:
                payload = json.loads(
                    (out_root / f"module_{mod_id}" / "cout_total.json").read_text(encoding="utf-8")
                )
                cout_val = float(payload["cout_total"])
            except (OSError, ValueError, KeyError, TypeError):
                continue  # fichier absent, vide, illisible ou sans cout_total

            mask = df_couts["id_module"] == mod_id
            if mask.any():
                df_couts.loc[mask, "cout_reel"] = cout_val
                df_couts.loc[mask, "source"] = "cout_total.json"
            elif "departement" in payload:
                extra_rows.append(
                    {
                        "id_module": mod_id,
                        "id_departement": _normalize_dept(payload["departement"]),
                        "cout_reel": cout_val,
                        "cout_prevu": cout_val,
                        "source": "cout_total.json",
                    }
                )
        if extra_rows:
            df_couts = pd.concat([df_couts, pd.DataFrame(extra_rows)], ignore_index=True)

    contraintes_map = {
        str(t).strip().lower(): float(v)
        for t, v in zip(df_contraintes["type"], df_contraintes["valeur"])
    }
    for key in REQUIRED_CONTRAINTES:
        if key not in contraintes_map:
            raise ValueError(f"Contrainte '{key}' absente de contraintes_budget.csv")

    return {"budget_df": df_budget, "couts_df": df_couts, "contraintes_map": contraintes_map}


def _build_diagnostic_conflits(
    departements: list[str],
    b_min: dict[str, float],
    b_max: dict[str, float],
    cout_dept: dict[str, float],
    budget_total: float,
    part_max_sec: float,
) -> list[str]:
    messages = []
    planchers = {d: max(b_min[d], cout_dept[d]) for d in departements}
    somme_planchers = sum(planchers.values())
    if somme_planchers > budget_total + 1e-6:
        messages.append(
            f"Somme des planchers ({somme_planchers:,.2f} €) > budget total ({budget_total:,.2f} €)."
        )
    if "SEC" in planchers:
        plafond_sec = part_max_sec * budget_total
        if planchers["SEC"] > plafond_sec + 1e-6:
            messages.append(
                f"Plancher sécurité ({planchers['SEC']:,.2f} €) > plafond {part_max_sec:.0%} ({plafond_sec:,.2f} €)."
            )
    for d in departements:
        if planchers[d] > b_max[d] + 1e-6:
            messages.append(
                f"{d} : plancher requis ({planchers[d]:,.2f} €) > plafond autorisé ({b_max[d]:,.2f} €)."
            )
    return messages


def _unsolved(status: str, message: str, meta: dict, df_c: pd.DataFrame, **extra: Any) -> dict:
    return {
        "status": status,
        "obj": None,
        "scenario": meta,
        "message": message,
        "resultats": [],
        "couts_modules": df_c.to_dict(orient="records"),
        **extra,
    }


def _dual_info(label: str, constr: gp.Constr) -> dict[str, Any]:
    slack = round(float(constr.Slack), 2)
    prix_dual = round(float(constr.Pi), 4)
    return {
        "contrainte": label,
        "slack": 0.0 if abs(slack) < 1e-9 else slack,
        "prix_dual": 0.0 if abs(prix_dual) < 1e-9 else prix_dual,
    }


def solve(scenario: dict[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
    """
    Résout le problème d'allocation budgétaire M8 (PL) avec Gurobi.

    Paramètres acceptés dans `scenario` (ou en kwargs) :
      nom / scenario          : "base", "budget_reduit", "priorite_reinsertion", ou personnalisé
      facteur                 : multiplicateur sur budget_total (défaut 1.0)
      mult_priorite_rei       : multiplicateur sur la priorité REI (défaut 1.0)
      budget_total_override   : surcharge du budget total avant facteur
      part_max_securite       : surcharge du plafond sécurité
      priorites_override      : dict {id_departement: priorite}
      utiliser_sorties_modules: lire module_{2..7}/cout_total.json (défaut True)
      time_limit              : limite Gurobi en secondes (défaut 60.0)
      export                  : écrire dans data/outputs/module_8/ (défaut True)
      output_dir / input_dir / outputs_root / budget_df / couts_df / contraintes_df
    """
    params = {**(scenario or {}), **kwargs}

    nom = str(params.get("nom") or params.get("scenario") or "base").strip()
    preset = SCENARIO_PRESETS.get(nom, {})

    facteur = float(params.get("facteur", preset.get("facteur", 1.0)))
    mult_rei = float(params.get("mult_priorite_rei", preset.get("mult_priorite_rei", 1.0)))
    if facteur <= 0:
        raise ValueError("Le facteur budgétaire doit être strictement positif.")
    if mult_rei <= 0:
        raise ValueError("Le multiplicateur de priorité doit être strictement positif.")

    priorites_override = params.get("priorites_override") or {}

    # ── 1. Données ───────────────────────────────────────────────────
    data = load_inputs(
        input_dir=params.get("input_dir"),
        outputs_root=params.get("outputs_root"),
        budget_df=params.get("budget_df"),
        couts_df=params.get("couts_df"),
        contraintes_df=params.get("contraintes_df"),
        utiliser_sorties_modules=bool(params.get("utiliser_sorties_modules", True)),
    )
    df_b, df_c, cmap = data["budget_df"], data["couts_df"], data["contraintes_map"]

    # ── 2. Ensembles et paramètres ───────────────────────────────────
    D = df_b["id_departement"].tolist()
    noms = dict(zip(D, df_b["nom"]))
    b_ref = dict(zip(D, df_b["budget_alloue"]))
    b_min = dict(zip(D, df_b["budget_min_requis"]))
    b_max = dict(zip(D, df_b["budget_max"]))
    alpha = dict(zip(D, df_b["priorite"]))

    if "REI" in alpha:
        alpha["REI"] = round(alpha["REI"] * mult_rei, 4)
    for dep, val in priorites_override.items():
        dep = _normalize_dept(dep)
        if dep in alpha:
            alpha[dep] = float(val)

    cout_dept = dict.fromkeys(D, 0.0)
    cout_prevu_dept = dict.fromkeys(D, 0.0)
    modules_par_dept: dict[str, list[int]] = {d: [] for d in D}
    for dep, mod, reel, prevu in zip(
        df_c["id_departement"], df_c["id_module"], df_c["cout_reel"], df_c["cout_prevu"]
    ):
        if dep in cout_dept:
            cout_dept[dep] += float(reel)
            cout_prevu_dept[dep] += float(prevu)
            modules_par_dept[dep].append(int(mod))

    override = params.get("budget_total_override")
    budget_base = float(cmap["budget_total"] if override is None else override)
    budget_total = round(budget_base * facteur, 2)

    override = params.get("part_max_securite")
    part_max_sec = float(cmap["part_max_securite"] if override is None else override)
    if not 0.0 < part_max_sec <= 1.0:
        raise ValueError("part_max_securite doit être dans l'intervalle (0, 1].")
    plafond_sec = round(part_max_sec * budget_total, 2)

    # ── 3. Modèle : max Σ alpha[d]·b[d], b[d] >= 0 (continues) ───────
    model = gp.Model("Module_8_Allocation_Budgetaire")
    model.Params.OutputFlag = 0
    model.Params.TimeLimit = float(params.get("time_limit", 60.0))
    # Sans cela Gurobi peut renvoyer INF_OR_UNBD pour un modèle infaisable
    model.Params.DualReductions = 0

    b = model.addVars(D, lb=0.0, vtype=GRB.CONTINUOUS, name="b")
    model.setObjective(
        gp.quicksum(
            alpha[d] * (b[d] - b_min[d]) / (b_max[d] - b_min[d])
            for d in D
            if b_max[d] > b_min[d]
        ),
        GRB.MAXIMIZE,
    )

    # C1 : budget total
    c_total = model.addConstr(b.sum() <= budget_total, name="C1_budget_total")

    # C2/C3/C5 : minimum requis, maximum, couverture des coûts des modules
    c_bornes = {
        d: [
            (f"C2_min_{d}", model.addConstr(b[d] >= b_min[d], name=f"C2_min_{d}")),
            (f"C3_max_{d}", model.addConstr(b[d] <= b_max[d], name=f"C3_max_{d}")),
            (f"C5_couts_{d}", model.addConstr(b[d] >= cout_dept[d], name=f"C5_couts_{d}")),
        ]
        for d in D
    }

    # C4 : plafond réglementaire sur la sécurité
    c_sec = None
    if "SEC" in b:
        c_sec = model.addConstr(
            b["SEC"] <= part_max_sec * budget_total, name="C4_plafond_securite"
        )

    # ── 4. Résolution ────────────────────────────────────────────────
    model.optimize()

    meta = {
        "nom": nom,
        "label": preset.get("label", f"Personnalisé ({nom})"),
        "facteur": facteur,
        "mult_priorite_rei": mult_rei,
        "budget_base": budget_base,
        "budget_total": budget_total,
        "part_max_securite": part_max_sec,
        "plafond_securite": plafond_sec,
        "nb_variables": model.NumVars,
        "nb_contraintes": model.NumConstrs,
    }

    if model.Status == GRB.INFEASIBLE:
        model.computeIIS()
        return _unsolved(
            "infeasible",
            "Modèle infaisable : les planchers ou coûts dépassent le budget ou un plafond.",
            meta,
            df_c,
            contraintes_en_conflit=[c.ConstrName for c in model.getConstrs() if c.IISConstr],
            diagnostics=_build_diagnostic_conflits(
                D, b_min, b_max, cout_dept, budget_total, part_max_sec
            ),
        )

    if model.SolCount == 0:
        if model.Status == GRB.TIME_LIMIT:
            return _unsolved(
                "time_limit", "Limite de temps atteinte sans solution réalisable.", meta, df_c
            )
        return _unsolved("error", f"Statut Gurobi inattendu : {model.Status}.", meta, df_c)

    is_optimal = model.Status == GRB.OPTIMAL

    # ── 5. Résultats par département ─────────────────────────────────
    resultats = []
    for d in D:
        alloue = round(float(b[d].X), 2)
        plancher = round(max(b_min[d], cout_dept[d]), 2)
        plafond = round(min(b_max[d], plafond_sec) if d == "SEC" else b_max[d], 2)

        etats = []
        if abs(alloue - b_min[d]) <= EPS:
            etats.append("min_requis")
        if abs(alloue - cout_dept[d]) <= EPS:
            etats.append("cout_modules")
        if d == "SEC" and abs(alloue - plafond_sec) <= EPS:
            etats.append("plafond_securite")
        if abs(alloue - b_max[d]) <= EPS:
            etats.append("plafond_max")

        resultats.append(
            {
                "id_departement": d,
                "nom": noms[d],
                "priorite": alpha[d],
                "budget_reference": round(b_ref[d], 2),
                "budget_min_requis": round(b_min[d], 2),
                "cout_modules_reel": round(cout_dept[d], 2),
                "cout_modules_prevu": round(cout_prevu_dept[d], 2),
                "plancher_effectif": plancher,
                "budget_max": round(b_max[d], 2),
                "plafond_effectif": plafond,
                "budget_alloue": alloue,
                "marge_sur_cout": round(alloue - cout_dept[d], 2),
                "marge_sur_plancher": round(alloue - plancher, 2),
                "ecart_vs_reference": round(alloue - b_ref[d], 2),
                "part_budget_pct": round(100.0 * alloue / budget_total, 2) if budget_total else 0.0,
                "modules_rattaches": modules_par_dept[d],
                "etat_bornes": etats or ["interieur"],
            }
        )

    somme_allouee = round(sum(r["budget_alloue"] for r in resultats), 2)
    somme_planchers = sum(r["plancher_effectif"] for r in resultats)
    part_sec_reelle = next(
        (r["part_budget_pct"] for r in resultats if r["id_departement"] == "SEC"), 0.0
    )

    # Contraintes actives et prix duals (disponibles seulement à l'optimum)
    contraintes_info = []
    if is_optimal:
        contraintes_info.append(_dual_info("C1_budget_total", c_total))
        if c_sec is not None:
            contraintes_info.append(_dual_info("C5_plafond_securite", c_sec))
        for d in D:
            for label, constr in c_bornes[d]:
                if abs(float(constr.Slack)) <= EPS or abs(float(constr.Pi)) > 1e-6:
                    contraintes_info.append(_dual_info(label, constr))

    obj = round(float(model.ObjVal), 2)
    payload: dict[str, Any] = {
        "status": "optimal" if is_optimal else "time_limit",
        "obj": obj,
        "scenario": meta,
        "kpis": {
            "score_allocation": obj,
            "budget_disponible": budget_total,
            "budget_alloue_total": somme_allouee,
            "budget_non_alloue": round(budget_total - somme_allouee, 2),
            "taux_utilisation_pct": (
                round(100.0 * somme_allouee / budget_total, 2) if budget_total else 0.0
            ),
            "somme_couts_modules": round(sum(cout_dept.values()), 2),
            "somme_planchers": round(somme_planchers, 2),
            "marge_totale_disponible": round(budget_total - somme_planchers, 2),
            "part_securite_pct": part_sec_reelle,
            "plafond_securite_pct": round(100.0 * part_max_sec, 2),
            "temps_s": round(float(model.Runtime), 4),
        },
        "resultats": resultats,
        "couts_modules": df_c.to_dict(orient="records"),
        "contraintes_actives": contraintes_info,
    }

    # ── 6. Export ────────────────────────────────────────────────────
    if params.get("export", True):
        custom_keys = (
            "budget_df", "couts_df", "contraintes_df",
            "budget_total_override", "part_max_securite",
        )
        is_clean_base = (
            nom == "base"
            and facteur == 1.0
            and mult_rei == 1.0
            and not priorites_override
            and all(params.get(k) is None for k in custom_keys)
        )
        if params.get("output_dir"):
            out_dir = Path(params["output_dir"])
        elif is_clean_base:
            out_dir = DATA_OUT
        else:
            out_dir = DATA_OUT / "scenarios" / _sanitize_tag(nom)
        out_dir.mkdir(parents=True, exist_ok=True)

        csv_path = out_dir / "budgets_alloues.csv"
        json_path = out_dir / "resume_allocation.json"
        pd.DataFrame(
            [{"id_departement": r["id_departement"], "budget_alloue": r["budget_alloue"]}
             for r in resultats]
        ).to_csv(csv_path, index=False)
        json_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        payload["exports"] = {
            "budgets_alloues_csv": str(csv_path.relative_to(ROOT)),
            "resume_allocation_json": str(json_path.relative_to(ROOT)),
        }

    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Solveur M8 - Allocation budgétaire (PL)")
    parser.add_argument("--scenario", default="base", help="base, budget_reduit, priorite_reinsertion")
    parser.add_argument("--facteur", type=float, help="Multiplicateur sur le budget global")
    parser.add_argument("--mult-rei", type=float, help="Multiplicateur sur la priorité réinsertion")
    parser.add_argument("--no-export", action="store_true", help="Ne pas écrire dans data/outputs/module_8")
    args = parser.parse_args()

    cfg: dict[str, Any] = {"nom": args.scenario, "export": not args.no_export}
    if args.facteur is not None:
        cfg["facteur"] = args.facteur
    if args.mult_rei is not None:
        cfg["mult_priorite_rei"] = args.mult_rei

    res = solve(cfg)
    print(json.dumps({k: v for k, v in res.items() if k != "couts_modules"}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()