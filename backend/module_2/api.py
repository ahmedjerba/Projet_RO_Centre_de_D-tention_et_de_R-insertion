"""
backend/module_2/api.py
Endpoint Flask pour le Module 2 (Planning des agents de sécurité).
"""
import pandas as pd
from flask import Blueprint, jsonify, request

from module_2.solver import solve

module_2_bp = Blueprint("module_2", __name__, url_prefix="/api/module_2")
bp = module_2_bp


def _build_scenario_from_args(args, payload=None):
    nom = args.get("scenario", "base")
    facteur = float(args.get("facteur", 1.0))
    time_limit = float(args.get("time_limit", 60.0))

    scenario = {
        "nom": nom,
        "facteur": facteur,
        "time_limit": time_limit,
    }

    if nom == "effectif_reduit":
        scenario["reduction_effectif"] = float(args.get("reduction", 0.15))
    elif nom == "alerte_aile_b":
        scenario["facteur_aile"] = {"B": float(args.get("mult_b", 2.0))}
    elif args.get("reduction"):
        scenario["reduction_effectif"] = float(args.get("reduction"))

    if payload:
        if payload.get("agents"):
            scenario["agents_df"] = pd.DataFrame(payload["agents"])
        if payload.get("equipes"):
            scenario["equipes_df"] = pd.DataFrame(payload["equipes"])
        if payload.get("ailes"):
            scenario["ailes_df"] = pd.DataFrame(payload["ailes"])
        if payload.get("periodes"):
            scenario["periodes_df"] = pd.DataFrame(payload["periodes"])

    return scenario


@module_2_bp.route("/run", methods=["GET", "POST"])
def run_module_2():
    """
    GET  /api/module_2/run?scenario=base&facteur=1.0
    POST /api/module_2/run (accepte des données CSV/JSON importées dans le corps JSON)
    """
    try:
        payload = request.get_json(silent=True) if request.method == "POST" else None
        scenario = _build_scenario_from_args(request.args, payload)
        resultat = solve(scenario)
        return jsonify(resultat), 200
    except Exception as exc:
        return jsonify({"status": "error", "message": str(exc)}), 500
