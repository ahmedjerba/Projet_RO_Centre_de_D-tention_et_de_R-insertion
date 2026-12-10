from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT_DIR = PROJECT_ROOT / "data" / "input"
DEFAULT_M1_AFFECTATIONS = (
    PROJECT_ROOT / "data" / "outputs" / "module_1" / "residents_affectes.csv"
)
DEFAULT_M8_BUDGETS = (
    PROJECT_ROOT / "data" / "outputs" / "module_8" / "budgets_alloues.csv"
)
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "data" / "outputs" / "module_4"


@dataclass(frozen=True)
class Resident:
    id_resident: str
    aile: str
    profil_securitaire: int
    niveau_etudes: int
    duree_peine_restante_mois: int
    interet_formation: int
    besoins_medicaux: int


@dataclass(frozen=True)
class Atelier:
    id_atelier: str
    nom: str
    capacite_max: int
    duree_heures: int
    cout_par_session: float
    type: str
    benefice_reinsertion: float
    lieu: str
    niveau_etudes_min: int
    peine_restante_min_mois: int


@dataclass
class ModuleData:
    residents: dict[str, Resident]
    ateliers: dict[str, Atelier]
    compatible_pairs: list[tuple[str, str]]
    scores: dict[tuple[str, str], float]
    budget_base: float
    budget_source: str


def _require_columns(df: pd.DataFrame, required: set[str], source_name: str) -> None:
    missing = required - set(df.columns)
    if missing:
        cols = ", ".join(sorted(missing))
        raise ValueError(f"Colonnes manquantes dans {source_name}: {cols}")


def _resolve_budget(
    input_dir: Path, m8_budgets_path: Path, periode: str = "courante"
) -> tuple[float, str]:
    if str(periode).strip().lower() == "suivante" and m8_budgets_path.exists() and m8_budgets_path.stat().st_size > 0:
        df_m8 = pd.read_csv(m8_budgets_path)
        if {"id_departement", "budget_alloue"}.issubset(df_m8.columns):
            dept = df_m8["id_departement"].astype(str).str.strip().str.upper()
            match = df_m8[dept.isin({"REI", "REINSERTION", "RÉINSERTION"})]
            if not match.empty:
                return float(match.iloc[0]["budget_alloue"]), "module_8"

    budget_path = input_dir / "budget.csv"
    if not budget_path.exists():
        raise FileNotFoundError(f"Fichier budget introuvable: {budget_path}")

    df_budget = pd.read_csv(budget_path)
    _require_columns(df_budget, {"id_departement", "budget_alloue"}, "budget.csv")

    dept = df_budget["id_departement"].astype(str).str.strip().str.upper()
    match = df_budget[dept == "REI"]
    if match.empty and "nom" in df_budget.columns:
        nom = df_budget["nom"].astype(str).str.strip().str.lower()
        match = df_budget[nom.str.contains("reinsertion|réinsertion", regex=True)]
    if match.empty:
        raise ValueError("Département Réinsertion (REI) introuvable dans budget.csv")

    return float(match.iloc[0]["budget_alloue"]), "budget.csv"


def _parse_autorise(value: object) -> bool:
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in {"1", "true", "oui", "yes"}:
        return True
    if text in {"0", "false", "non", "no"}:
        return False
    return int(float(text)) == 1


def load_module_data(
    input_dir: Path | str | None = None,
    m1_affectations_path: Path | str | None = None,
    m8_budgets_path: Path | str | None = None,
    *,
    bonus_interet: float = 0.2,
    max_sec_exterieur: int = 3,
    residents_df: pd.DataFrame | None = None,
    ateliers_df: pd.DataFrame | None = None,
    aile_atelier_df: pd.DataFrame | None = None,
    affectations_df: pd.DataFrame | None = None,
    budget_override: float | None = None,
    periode: str = "courante",
) -> ModuleData:
    in_dir = Path(input_dir) if input_dir is not None else DEFAULT_INPUT_DIR
    m1_path = (
        Path(m1_affectations_path)
        if m1_affectations_path is not None
        else DEFAULT_M1_AFFECTATIONS
    )
    m8_path = (
        Path(m8_budgets_path) if m8_budgets_path is not None else DEFAULT_M8_BUDGETS
    )

    df_res = (
        residents_df.copy()
        if residents_df is not None
        else pd.read_csv(in_dir / "residents.csv")
    )
    df_at = (
        ateliers_df.copy()
        if ateliers_df is not None
        else pd.read_csv(in_dir / "ateliers.csv")
    )
    df_aa = (
        aile_atelier_df.copy()
        if aile_atelier_df is not None
        else pd.read_csv(in_dir / "aile_atelier.csv")
    )
    df_aff = (
        affectations_df.copy() if affectations_df is not None else pd.read_csv(m1_path)
    )

    _require_columns(
        df_res,
        {
            "id_resident",
            "profil_securitaire",
            "duree_peine_restante_mois",
            "niveau_etudes",
            "interet_formation",
        },
        "residents.csv",
    )
    _require_columns(df_aff, {"id_resident", "aile"}, "residents_affectes.csv")
    _require_columns(
        df_at,
        {
            "id_atelier",
            "nom",
            "capacite_max",
            "duree_heures",
            "cout_par_session",
            "type",
            "benefice_reinsertion",
            "lieu",
            "niveau_etudes_min",
            "peine_restante_min_mois",
        },
        "ateliers.csv",
    )
    _require_columns(df_aa, {"id_aile", "id_atelier", "autorise"}, "aile_atelier.csv")

    df_res["id_resident"] = df_res["id_resident"].astype(str).str.strip()
    df_aff["id_resident"] = df_aff["id_resident"].astype(str).str.strip()
    df_aff["aile"] = df_aff["aile"].astype(str).str.strip()

    # On garde l'aile (et le profil sécuritaire s'il a été ajusté par un scénario M1) issus de M1
    aff_cols = ["id_resident", "aile"]
    if "profil_securitaire" in df_aff.columns:
        aff_cols.append("profil_securitaire")

    merged = df_res.merge(
        df_aff[aff_cols], on="id_resident", how="inner", suffixes=("_res", "_m1")
    )
    if merged.empty:
        raise ValueError(
            "Aucun résident commun entre residents.csv et residents_affectes.csv"
        )

    residents: dict[str, Resident] = {}
    for _, row in merged.iterrows():
        if "profil_securitaire_m1" in merged.columns and pd.notna(
            row["profil_securitaire_m1"]
        ):
            profil = int(row["profil_securitaire_m1"])
        elif "profil_securitaire_res" in merged.columns:
            profil = int(row["profil_securitaire_res"])
        else:
            profil = int(row["profil_securitaire"])

        rid = str(row["id_resident"])
        residents[rid] = Resident(
            id_resident=rid,
            aile=str(row["aile"]),
            profil_securitaire=profil,
            niveau_etudes=int(row["niveau_etudes"]),
            duree_peine_restante_mois=int(row["duree_peine_restante_mois"]),
            interet_formation=int(row["interet_formation"]),
            besoins_medicaux=(
                int(row["besoins_medicaux"])
                if "besoins_medicaux" in merged.columns
                else 0
            ),
        )

    ateliers: dict[str, Atelier] = {}
    for _, row in df_at.iterrows():
        aid = str(row["id_atelier"]).strip()
        ateliers[aid] = Atelier(
            id_atelier=aid,
            nom=str(row["nom"]).strip(),
            capacite_max=int(row["capacite_max"]),
            duree_heures=int(row["duree_heures"]),
            cout_par_session=float(row["cout_par_session"]),
            type=str(row["type"]).strip().lower(),
            benefice_reinsertion=float(row["benefice_reinsertion"]),
            lieu=str(row["lieu"]).strip().lower(),
            niveau_etudes_min=int(row["niveau_etudes_min"]),
            peine_restante_min_mois=int(row["peine_restante_min_mois"]),
        )

    wing_allowed: dict[tuple[str, str], bool] = {
        (str(row["id_aile"]).strip(), str(row["id_atelier"]).strip()): _parse_autorise(
            row["autorise"]
        )
        for _, row in df_aa.iterrows()
    }

    compatible_pairs: list[tuple[str, str]] = []
    scores: dict[tuple[str, str], float] = {}

    for rid, res in residents.items():
        for aid, at in ateliers.items():
            if not wing_allowed.get((res.aile, aid), False):
                continue
            if at.lieu == "exterieur" and res.profil_securitaire > max_sec_exterieur:
                continue
            if res.niveau_etudes < at.niveau_etudes_min:
                continue
            if res.duree_peine_restante_mois < at.peine_restante_min_mois:
                continue

            pair = (rid, aid)
            compatible_pairs.append(pair)

            score = at.benefice_reinsertion
            if (
                at.type == "formation"
                and res.interet_formation == 1
                and bonus_interet > 0
            ):
                score *= 1.0 + bonus_interet
            scores[pair] = round(score, 6)

    if budget_override is not None:
        budget_base, budget_source = float(budget_override), "override"
    else:
        budget_base, budget_source = _resolve_budget(in_dir, m8_path, periode=periode)

    return ModuleData(
        residents=residents,
        ateliers=ateliers,
        compatible_pairs=compatible_pairs,
        scores=scores,
        budget_base=budget_base,
        budget_source=budget_source,
    )
