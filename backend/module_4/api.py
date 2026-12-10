from __future__ import annotations

import json
import math
from typing import Any

import pandas as pd
from flask import Blueprint, jsonify, request
from werkzeug.datastructures import FileStorage

from .data_loader import load_module_data
from .solver import solve

bp = Blueprint("module_4", __name__, url_prefix="/api/module_4")

TABLE_KEYS = ("residents", "ateliers", "aile_atelier", "residents_affectes")


def _parse_bool(value: Any, default: bool = True) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in {"1", "true", "oui", "yes"}:
        return True
    if text in {"0", "false", "non", "no"}:
        return False
    raise ValueError(f"Booléen invalide: {value!r}")


def _parse_float(value: Any, name: str, default: float | None = None) -> float | None:
    if value is None or str(value).strip() == "":
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Paramètre '{name}' invalide: {value!r}") from exc
    if not math.isfinite(parsed):
        raise ValueError(f"Paramètre '{name}' doit être fini")
    return parsed


def _parse_int(value: Any, name: str, default: int) -> int:
    if value is None or str(value).strip() == "":
        return default
    try:
        return int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Paramètre entier '{name}' invalide: {value!r}") from exc


def _parse_boost_ateliers(raw_values: list[str] | Any) -> list[str]:
    if raw_values is None:
        return []
    if isinstance(raw_values, str):
        raw_values = [raw_values]
    ids: list[str] = []
    for item in raw_values:
        for part in str(item).split(","):
            cleaned = part.strip()
            if cleaned:
                ids.append(cleaned)
    return ids


def _df_from_upload(file_obj: FileStorage, field_name: str) -> pd.DataFrame:
    filename = (file_obj.filename or "").lower()
    if filename.endswith(".json"):
        payload = json.load(file_obj.stream)
        if isinstance(payload, dict) and field_name in payload:
            payload = payload[field_name]
        if not isinstance(payload, list):
            raise ValueError(
                f"Le fichier JSON '{field_name}' doit contenir une liste d'objets"
            )
        return pd.DataFrame(payload)

    return pd.read_csv(file_obj.stream)


def _df_from_json_value(value: Any, name: str) -> pd.DataFrame | None:
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError(f"Le champ '{name}' doit être une liste d'enregistrements")
    return pd.DataFrame(value)


def _extract_run_kwargs() -> dict[str, Any]:
    body: dict[str, Any] = {}
    if request.is_json:
        raw = request.get_json(silent=True)
        if not isinstance(raw, dict):
            raise ValueError("Le corps JSON doit être un objet")
        body = raw

    def get_param(key: str) -> Any:
        if key in request.args:
            return request.args.get(key)
        if key in request.form:
            return request.form.get(key)
        return body.get(key)

    facteur = _parse_float(get_param("facteur"), "facteur", default=1.0)
    boost_factor = _parse_float(get_param("boost_factor"), "boost_factor", default=1.0)
    budget_override = _parse_float(
        get_param("budget_override"), "budget_override", default=None
    )
    bonus_interet = _parse_float(
        get_param("bonus_interet"), "bonus_interet", default=0.2
    )
    max_ateliers = _parse_int(get_param("max_ateliers"), "max_ateliers", default=2)
    for param_nom, param_val in (
        ("facteur", facteur),
        ("boost_factor", boost_factor),
        ("max_ateliers", max_ateliers),
        ("budget_override", budget_override),
        ("bonus_interet", bonus_interet),
    ):
        if param_val is not None and param_val < 0:
            raise ValueError(f"Le paramètre '{param_nom}' ne peut pas être négatif ({param_val}).")

    scenario_nom = str(get_param("scenario") or get_param("nom") or "base").strip().lower()
    export_param = get_param("export")
    if export_param is None:
        export = scenario_nom == "base"
    else:
        export = _parse_bool(export_param, default=True) and scenario_nom == "base"

    if "boost_ateliers" in request.args:
        boost_raw: Any = request.args.getlist("boost_ateliers")
    elif "boost_ateliers" in request.form:
        boost_raw = request.form.getlist("boost_ateliers")
    else:
        boost_raw = body.get("boost_ateliers")
    boost_ateliers = _parse_boost_ateliers(boost_raw)

    tables: dict[str, pd.DataFrame | None] = {k: None for k in TABLE_KEYS}

    data_section = body.get("data") if isinstance(body.get("data"), dict) else body
    for key in TABLE_KEYS:
        if key in data_section:
            tables[key] = _df_from_json_value(data_section[key], key)

    if "data_file" in request.files and request.files["data_file"].filename:
        bundle = json.load(request.files["data_file"].stream)
        if not isinstance(bundle, dict):
            raise ValueError("Le fichier JSON global doit contenir un objet par table")
        for key in TABLE_KEYS:
            if key in bundle:
                tables[key] = _df_from_json_value(bundle[key], key)
        if budget_override is None and "budget_override" in bundle:
            budget_override = _parse_float(bundle["budget_override"], "budget_override")

    for key in TABLE_KEYS:
        if key in request.files and request.files[key].filename:
            tables[key] = _df_from_upload(request.files[key], key)

    return {
        "facteur": facteur,
        "boost_ateliers": boost_ateliers,
        "boost_factor": boost_factor,
        "max_ateliers_par_resident": max_ateliers,
        "bonus_interet": bonus_interet,
        "export": export,
        "residents_df": tables["residents"],
        "ateliers_df": tables["ateliers"],
        "aile_atelier_df": tables["aile_atelier"],
        "affectations_df": tables["residents_affectes"],
        "budget_override": budget_override,
    }


@bp.get("/config")
def get_config():
    try:
        data = load_module_data()
    except FileNotFoundError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 404
    except Exception as exc:
        return jsonify({"status": "error", "message": str(exc)}), 500

    ateliers = [
        {
            "id_atelier": at.id_atelier,
            "nom": at.nom,
            "capacite_max": at.capacite_max,
            "duree_heures": at.duree_heures,
            "cout_par_session": at.cout_par_session,
            "type": at.type,
            "benefice_reinsertion": at.benefice_reinsertion,
            "lieu": at.lieu,
            "niveau_etudes_min": at.niveau_etudes_min,
            "peine_restante_min_mois": at.peine_restante_min_mois,
        }
        for at in sorted(data.ateliers.values(), key=lambda item: item.id_atelier)
    ]

    return jsonify(
        {
            "module": 4,
            "budget_base": data.budget_base,
            "budget_source": data.budget_source,
            "nb_residents": len(data.residents),
            "ateliers": ateliers,
        }
    )


@bp.route("/run", methods=["GET", "POST"])
def run_module():
    try:
        kwargs = _extract_run_kwargs()
        result = solve(**kwargs)
        return jsonify(result), 200
    except FileNotFoundError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 404
    except (
        ValueError,
        KeyError,
        json.JSONDecodeError,
        pd.errors.EmptyDataError,
        pd.errors.ParserError,
    ) as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception as exc:
        return (
            jsonify(
                {"status": "error", "message": f"Erreur interne du solveur: {exc}"}
            ),
            500,
        )
