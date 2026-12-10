"""
backend/module_6/api.py
Endpoint Flask du module 6 (Approvisionnement et stocks).

  GET  /api/module_6/run?scenario=base&facteur=1.0&...
  POST /api/module_6/run   (mêmes paramètres en champs de formulaire,
                            + fichiers CSV optionnels : demande, produits, fournisseurs)
"""
from flask import Blueprint, jsonify, request
import gurobipy as gp

from .solver import solve, ErreurDonnees

bp = Blueprint("module_6", __name__, url_prefix="/api/module_6")

# Scénarios prédéfinis (README §10) : valeurs par défaut, surchargeables par les paramètres
PRESETS = {
    "base": {},
    "prix_plus_20": {"hausse_prix": 0.20, "fournisseur_prix": "principal"},
    "delai_plus_2": {"delta_delai": 2, "fournisseur_delai": "tous"},
}
NUMERIQUES = {"facteur": float, "hausse_prix": float, "delta_delai": int,
              "facteur_budget": float, "penalite_rupture": float,
              "penalite_securite": float, "time_limit": float}
TEXTES = ("fournisseur_prix", "fournisseur_delai", "source_demande")
DEFAUTS = {"facteur": 1.0, "hausse_prix": 0.0, "delta_delai": 0, "facteur_budget": 1.0,
           "penalite_rupture": 100.0, "penalite_securite": 20.0}


def _construire_scenario(args, files):
    preset = args.get("scenario", "base")
    if preset not in PRESETS:
        raise ErreurDonnees(f"Scénario inconnu : {preset}")
    sc = dict(PRESETS[preset])
    for cle, typ in NUMERIQUES.items():
        if args.get(cle) not in (None, ""):
            try:
                sc[cle] = typ(args[cle])
            except ValueError:
                raise ErreurDonnees(f"Paramètre {cle} invalide : {args[cle]}")
    for cle in TEXTES:
        if args.get(cle):
            sc[cle] = args[cle]
    if args.get("fournisseurs_exclus"):
        sc["fournisseurs_exclus"] = [f.strip() for f in args["fournisseurs_exclus"].split(",")
                                     if f.strip()]
    sc["strict"] = str(args.get("strict", "false")).lower() in ("1", "true", "oui")

    sc["fichiers"] = {k: files[k].read() for k in ("demande", "produits", "fournisseurs")
                      if k in files and files[k].filename}

    # Seul le scénario de base non modifié écrit les fichiers du contrat
    # d'interface (lus par M3 et M8) ; toute variante va dans scenarios/<nom>/.
    modifie = (sc["strict"] or sc["fichiers"] or sc.get("fournisseurs_exclus")
               or any(cle in sc and sc[cle] != v for cle, v in DEFAUTS.items()))
    sc["nom"] = preset if preset != "base" else ("personnalise" if modifie else "base")
    return sc


@bp.route("/run", methods=["GET", "POST"])
def run():
    args = request.form if request.method == "POST" else request.args
    try:
        scenario = _construire_scenario(args, request.files)
        return jsonify(solve(scenario))
    except ErreurDonnees as e:
        return jsonify({"status": "erreur", "message": str(e)}), 400
    except gp.GurobiError as e:
        return jsonify({"status": "erreur", "message": f"Gurobi : {e}"}), 500


@bp.route("/scenarios", methods=["GET"])
def scenarios():
    return jsonify(PRESETS)
