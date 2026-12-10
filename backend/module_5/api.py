from flask import Blueprint, jsonify, request
import json
from .solver import solve

bp = Blueprint("module_5", __name__)


@bp.route("/api/module_5/run", methods=["GET"])
def run():
    scenario = {
        "nom": request.args.get("nom", "base"),
        "sec_raise": json.loads(request.args.get("sec_raise", "{}")),
        "t_max": float(request.args.get("t_max", 30)),
        "time_limit": float(request.args.get("time_limit", 60)),
        "importance_priorite": float(request.args.get("importance_priorite", 1)),
    }
    res = solve(scenario=scenario)

    res["distances"] = {f"{a},{b}": d for (a, b), d in res["distances"].items()}
    res["arcs_aut"] = [list(a) for a in res["arcs_aut"]]
    res["arcs"] = [list(a) for a in res["arcs"]]
    return jsonify(res)



