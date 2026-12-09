"""
backend/module_8/api.py
Blueprint Flask du Module 8 « Allocation budgétaire » (PL).

Routes exposées (préfixe /api/module_8) :
    GET      /config     : données d'entrée chargées et paramètres par défaut
    GET      /scenarios  : presets de scénarios pour le sélecteur React
    GET|POST /run        : résout le modèle Gurobi (paramètres et/ou fichiers CSV/JSON)
    GET|POST /compare    : compare Base, Scénario 1 (-15 %) et Scénario 2 (Priorité REI × 2)
    POST     /upload     : import contrôlé d'un CSV d'entrée dans data/input/
    GET      /results    : relit les sorties du dernier calcul "base"
    GET      /health     : état des fichiers d'entrée et des interconnexions M2..M7
"""
from __future__ import annotations

import io
import json
import math
import os
import re
import shutil
from datetime import date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from flask import Blueprint, current_app, jsonify, request
from werkzeug.exceptions import HTTPException
from werkzeug.utils import secure_filename

from .solver import DATA_IN, DATA_OUT, OUTPUTS_ROOT, SCENARIO_PRESETS, load_inputs, solve

MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 Mo

bp = Blueprint("module_8", __name__, url_prefix="/api/module_8")


@bp.record_once
def _limiter_taille_upload(state) -> None:
    """Limite la taille des requêtes sans écraser une valeur déjà définie."""
    state.app.config.setdefault("MAX_CONTENT_LENGTH", MAX_UPLOAD_BYTES)


TYPES_IMPORT = {
    "budget": "budget.csv",
    "couts_modules": "couts_modules.csv",
    "contraintes_budget": "contraintes_budget.csv",
}

COLONNES_OBLIGATOIRES_IMPORT = {
    "budget.csv": ("id_departement", "nom", "budget_min_requis", "budget_max", "priorite"),
    "couts_modules.csv": ("id_module", "id_departement", "cout_reel"),
    "contraintes_budget.csv": ("type", "valeur"),
}

COLONNES_NUMERIQUES_IMPORT = {
    "budget.csv": ("budget_min_requis", "budget_max", "priorite"),
    "couts_modules.csv": ("id_module", "cout_reel"),
    "contraintes_budget.csv": ("valeur",),
}

_NOM_SCENARIO_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _json_safe(value: Any) -> Any:
    """Convertit récursivement une valeur en type JSON natif."""
    if value is None:
        return None
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    if isinstance(value, np.ndarray):
        return [_json_safe(v) for v in value.tolist()]
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        num = float(value)
        return num if math.isfinite(num) else None
    if isinstance(value, (datetime, date, pd.Timestamp)):
        return value.isoformat()
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, (int, str, bool)):
        return value
    return str(value)


def _erreur(message: str, code: int = 400, **details: Any):
    payload = {"status": "error", "message": str(message), **details}
    return jsonify(_json_safe(payload)), code


def _parse_float(value: Any, name: str, default: float | None = None) -> float | None:
    if value is None or str(value).strip() == "":
        return default
    try:
        num = float(str(value).strip().replace(",", "."))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Paramètre '{name}' invalide : {value!r}") from exc
    if not math.isfinite(num):
        raise ValueError(f"Paramètre '{name}' doit être un nombre fini.")
    return num


def _parse_bool(value: Any, default: bool = True) -> bool:
    if value is None or str(value).strip() == "":
        return default
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in {"1", "true", "oui", "yes"}:
        return True
    if text in {"0", "false", "non", "no"}:
        return False
    raise ValueError(f"Paramètre booléen invalide : {value!r}")


def _parse_nom(value: Any) -> str:
    nom = str(value if value is not None else "").strip() or "base"
    if not _NOM_SCENARIO_RE.fullmatch(nom):
        raise ValueError(
            "Nom de scénario invalide : 1 à 64 caractères parmi lettres, chiffres, '_' et '-'."
        )
    return nom


def _df_from_upload(file_storage, label: str) -> pd.DataFrame:
    filename = (file_storage.filename or "").lower()
    if filename.endswith(".json"):
        raw = json.load(file_storage.stream)
        if not isinstance(raw, list):
            raise ValueError(f"Le fichier JSON '{label}' doit contenir une liste d'objets.")
        return pd.DataFrame(raw)
    return pd.read_csv(file_storage.stream, encoding="utf-8-sig")


def _df_from_json_field(value: Any, label: str) -> pd.DataFrame | None:
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError(f"Le champ '{label}' doit être une liste d'enregistrements.")
    return pd.DataFrame(value)


def _extract_params() -> dict[str, Any]:
    body: dict[str, Any] = {}
    if request.is_json:
        raw = request.get_json(silent=True)
        if not isinstance(raw, dict):
            raise ValueError("Le corps JSON doit être un objet.")
        body = raw

    def get_param(key: str) -> Any:
        if key in request.args:
            return request.args.get(key)
        if key in request.form:
            return request.form.get(key)
        return body.get(key)

    scenario = _parse_nom(get_param("scenario") or get_param("nom"))
    preset = SCENARIO_PRESETS.get(scenario, {})

    facteur = _parse_float(
        get_param("facteur"),
        "facteur",
        default=preset.get("facteur", 1.0),
    )
    mult_priorite_rei = _parse_float(
        get_param("mult_priorite_rei"),
        "mult_priorite_rei",
        default=preset.get("mult_priorite_rei", 1.0),
    )
    budget_total_override = _parse_float(
        get_param("budget_total_override"),
        "budget_total_override",
        default=None,
    )
    part_max_securite = _parse_float(
        get_param("part_max_securite"),
        "part_max_securite",
        default=None,
    )
    time_limit = _parse_float(get_param("time_limit"), "time_limit", default=60.0)
    if time_limit is not None and time_limit <= 0:
        raise ValueError("time_limit doit être strictement positif.")
    export = _parse_bool(get_param("export"), default=True)
    utiliser_sorties = _parse_bool(get_param("utiliser_sorties_modules"), default=True)

    priorites_override = body.get("priorites_override")
    raw_prio = get_param("priorites_override")
    if isinstance(raw_prio, str) and raw_prio.strip():
        priorites_override = json.loads(raw_prio)
    if priorites_override is not None and not isinstance(priorites_override, dict):
        raise ValueError("priorites_override doit être un objet JSON {departement: priorite}.")

    tables: dict[str, pd.DataFrame | None] = {
        "budget": None,
        "couts_modules": None,
        "contraintes_budget": None,
    }
    data_section = body.get("data") if isinstance(body.get("data"), dict) else body
    for key in tables:
        if key in data_section:
            tables[key] = _df_from_json_field(data_section[key], key)

    if "data_file" in request.files and request.files["data_file"].filename:
        bundle = json.load(request.files["data_file"].stream)
        if not isinstance(bundle, dict):
            raise ValueError("Le bundle JSON doit être un objet contenant les tables.")
        for key in tables:
            if key in bundle:
                tables[key] = _df_from_json_field(bundle[key], key)

    for key in tables:
        if key in request.files and request.files[key].filename:
            tables[key] = _df_from_upload(request.files[key], key)

    return {
        "nom": scenario,
        "facteur": facteur,
        "mult_priorite_rei": mult_priorite_rei,
        "budget_total_override": budget_total_override,
        "part_max_securite": part_max_securite,
        "priorites_override": priorites_override,
        "time_limit": time_limit,
        "export": export,
        "utiliser_sorties_modules": utiliser_sorties,
        "budget_df": tables["budget"],
        "couts_df": tables["couts_modules"],
        "contraintes_df": tables["contraintes_budget"],
    }


@bp.get("/config")
def get_config():
    """Retourne les données d'entrée et paramètres initiaux de M8."""
    try:
        utiliser_sorties = _parse_bool(
            request.args.get("utiliser_sorties_modules"), default=True
        )
        data = load_inputs(utiliser_sorties_modules=utiliser_sorties)
        return jsonify(
            _json_safe(
                {
                    "module": 8,
                    "titre": "Allocation budgétaire",
                    "type": "PL",
                    "budget_total": data["contraintes_map"]["budget_total"],
                    "part_max_securite": data["contraintes_map"]["part_max_securite"],
                    "departements": data["budget_df"].to_dict(orient="records"),
                    "couts_modules": data["couts_df"].to_dict(orient="records"),
                    "scenarios": [
                        {"id": k, **v} for k, v in SCENARIO_PRESETS.items()
                    ],
                }
            )
        ), 200
    except FileNotFoundError as exc:
        return _erreur(str(exc), 404)
    except ValueError as exc:
        return _erreur(str(exc), 400)


@bp.get("/scenarios")
def list_scenarios():
    """Renvoie la liste des scénarios prédéfinis pour le sélecteur React."""
    return jsonify(
        {"scenarios": [{"id": k, **v} for k, v in SCENARIO_PRESETS.items()]}
    ), 200


@bp.route("/run", methods=["GET", "POST"])
def run_module():
    """Exécute le solveur M8 avec paramètres de scénario et/ou données importées."""
    try:
        params = _extract_params()
        result = solve(params)
        return jsonify(_json_safe(result)), 200
    except FileNotFoundError as exc:
        return _erreur(str(exc) or "Fichier d'entrée manquant.", 404)
    except (
        ValueError,
        KeyError,
        json.JSONDecodeError,
        pd.errors.EmptyDataError,
        pd.errors.ParserError,
    ) as exc:
        return _erreur(str(exc), 400)


@bp.route("/compare", methods=["GET", "POST"])
def compare_scenarios():
    """Compare Base, Scénario 1 (-15 %) et Scénario 2 (Priorité réinsertion × 2)."""
    try:
        base_params = _extract_params()
        runs = [
            (
                "base",
                SCENARIO_PRESETS["base"]["label"],
                {"nom": "base", "facteur": 1.0, "mult_priorite_rei": 1.0},
            ),
            (
                "budget_reduit",
                SCENARIO_PRESETS["budget_reduit"]["label"],
                {"nom": "budget_reduit", "facteur": 0.85, "mult_priorite_rei": 1.0},
            ),
            (
                "priorite_reinsertion",
                SCENARIO_PRESETS["priorite_reinsertion"]["label"],
                {"nom": "priorite_reinsertion", "facteur": 1.0, "mult_priorite_rei": 2.0},
            ),
        ]
        comparaison = []
        for scen_id, label, overrides in runs:
            cfg = {**base_params, **overrides, "export": False}
            comparaison.append(
                {
                    "id": scen_id,
                    "label": label,
                    "resultat": solve(cfg),
                }
            )
        return jsonify(_json_safe({"status": "ok", "comparaison": comparaison})), 200
    except FileNotFoundError as exc:
        return _erreur(str(exc) or "Fichier d'entrée manquant.", 404)
    except (
        ValueError,
        KeyError,
        json.JSONDecodeError,
        pd.errors.EmptyDataError,
        pd.errors.ParserError,
    ) as exc:
        return _erreur(str(exc), 400)


@bp.post("/upload")
def upload_csv():
    """Importe et valide un CSV d'entrée (budget, couts_modules, contraintes_budget)."""
    fichier = request.files.get("file")
    if fichier is None or not fichier.filename:
        return _erreur("Champ 'file' obligatoire : aucun fichier CSV reçu.", 400)

    raw_type = request.form.get("type")
    if raw_type is None or not str(raw_type).strip():
        return _erreur(
            "Champ 'type' obligatoire : budget, couts_modules ou contraintes_budget.",
            400,
        )
    type_import = str(raw_type).strip().lower().removesuffix(".csv")
    if type_import not in TYPES_IMPORT:
        return _erreur(
            f"Type de fichier non autorisé : {raw_type!r}. "
            "Valeurs acceptées : budget, couts_modules, contraintes_budget.",
            400,
        )

    nom_fichier = secure_filename(fichier.filename).lower()
    cible_nom = TYPES_IMPORT[type_import]
    if nom_fichier != cible_nom:
        return _erreur(
            f"Nom de fichier incohérent : {nom_fichier!r} (attendu : {cible_nom}).",
            400,
        )

    contenu = fichier.read()
    if not contenu:
        return _erreur("Le fichier CSV est vide.", 400)

    try:
        df = pd.read_csv(io.BytesIO(contenu), encoding="utf-8-sig")
    except UnicodeDecodeError:
        return _erreur("Encodage non pris en charge : UTF-8 requis.", 400)
    except pd.errors.EmptyDataError:
        return _erreur("Le fichier CSV ne contient aucune donnée.", 400)
    except Exception as exc:
        return _erreur(f"CSV illisible : {exc}", 400)

    df.columns = [str(c).strip() for c in df.columns]
    manquantes = [c for c in COLONNES_OBLIGATOIRES_IMPORT[cible_nom] if c not in df.columns]
    if manquantes:
        return _erreur(
            f"{cible_nom} : colonne(s) obligatoire(s) manquante(s) : {', '.join(manquantes)}.",
            400,
        )
    if df.empty:
        return _erreur(f"{cible_nom} : le fichier ne contient aucune ligne.", 400)

    non_numeriques = [
        c
        for c in COLONNES_NUMERIQUES_IMPORT.get(cible_nom, ())
        if pd.to_numeric(df[c], errors="coerce").isna().any()
    ]
    if non_numeriques:
        return _erreur(
            f"{cible_nom} : valeur(s) non numérique(s) dans : {', '.join(non_numeriques)}.",
            400,
        )

    DATA_IN.mkdir(parents=True, exist_ok=True)
    cible = DATA_IN / cible_nom
    sauvegarde = None
    if cible.exists():
        sauvegarde = cible.with_name(cible.name + ".bak")
        shutil.copy2(cible, sauvegarde)

    temporaire = cible.with_name(cible.name + ".tmp")
    try:
        temporaire.write_bytes(contenu)
        os.replace(temporaire, cible)
    except OSError as exc:
        temporaire.unlink(missing_ok=True)
        current_app.logger.exception("Échec d'écriture du CSV importé (M8)")
        return _erreur(f"Impossible d'enregistrer {cible_nom} : {exc}", 500)

    return jsonify(
        {
            "status": "ok",
            "message": f"{cible_nom} importé avec succès.",
            "fichier": cible_nom,
            "type": type_import,
            "nb_lignes": int(len(df)),
            "colonnes": list(df.columns),
            "sauvegarde": sauvegarde.name if sauvegarde else None,
        }
    ), 200


@bp.get("/results")
def get_results():
    """Relit les sorties du dernier calcul de base (budgets_alloues.csv + resume_allocation.json)."""
    csv_path = DATA_OUT / "budgets_alloues.csv"
    json_path = DATA_OUT / "resume_allocation.json"
    manquants = [p.name for p in (csv_path, json_path) if not p.exists()]
    if manquants:
        return _erreur(
            "Aucun résultat Module 8 disponible : lancez d'abord GET /api/module_8/run?scenario=base.",
            404,
            fichiers_manquants=manquants,
        )

    try:
        df_alloc = pd.read_csv(csv_path, encoding="utf-8-sig")
        resume = json.loads(json_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, pd.errors.ParserError) as exc:
        current_app.logger.exception("Résultats Module 8 illisibles")
        return _erreur(f"Résultats illisibles : {exc}", 500)

    return jsonify(
        _json_safe(
            {
                "status": "ok",
                "budgets_alloues": df_alloc.to_dict(orient="records"),
                "resume": resume,
            }
        )
    ), 200


@bp.get("/health")
def health():
    """Vérifie les CSV d'entrée requis et les cout_total.json optionnels (M2..M7)."""
    requis = {
        nom: (DATA_IN / nom).exists()
        for nom in ("budget.csv", "couts_modules.csv", "contraintes_budget.csv")
    }
    interconnexions = {
        f"module_{m}": (OUTPUTS_ROOT / f"module_{m}" / "cout_total.json").exists()
        for m in range(2, 8)
    }
    manquants = [nom for nom, present in requis.items() if not present]

    return jsonify(
        {
            "status": "degraded" if manquants else "ok",
            "module": 8,
            "departement": "Budget",
            "pret": not manquants,
            "fichiers_requis": requis,
            "interconnexions": interconnexions,
            "manquants": manquants,
            "message": (
                f"Fichier(s) d'entrée requis manquant(s) : {', '.join(manquants)}."
                if manquants
                else "Tous les fichiers d'entrée requis sont présents."
            ),
        }
    ), 200


@bp.errorhandler(Exception)
def _gerer_erreur_inattendue(exc: Exception):
    """Garantit une réponse JSON en cas d'exception non gérée dans le blueprint M8."""
    if isinstance(exc, HTTPException):
        return _erreur(exc.description or exc.name, exc.code or 500)
    current_app.logger.exception("Erreur non gérée dans le blueprint Module 8")
    return _erreur(
        f"Erreur interne dans le Module 8 : {exc}",
        500,
        detail=type(exc).__name__,
    )
