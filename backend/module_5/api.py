from flask import Blueprint, jsonify, request
from .solver import solve

bp = Blueprint("module_5", __name__)


@bp.route("/api/module_5/run", method=["GET"])
def run():
    scenario = {
        "nom":request.args.get("nom","base"),
        "sec_raise":request.args.get("sec_raise",{}),
        "t_max":request.args.get("t_max",30),
        "time_limit":request.args.get("time_limit",60),
        "importance_priorite":request.args.get("importance_priorite",1)
    }
    return jsonify(solve(scenario=scenario))


