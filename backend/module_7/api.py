"""
backend/module_7/api.py
Blueprint Flask du Module 7 « Transport et escortes » (PLNE / VRPTW).

Routes exposées (préfixe /api/module_7) :
    GET      /scenarios  : presets de scénarios pour le sélecteur React
    GET      /config     : données d'entrée chargées (véhicules, destinations, transferts)
    GET|POST /run        : exécute le solveur Gurobi et retourne résultats + carte Folium
    GET      /compare    : compare base, panne_vehicule et fenetres_reduites
    POST     /upload     : import contrôlé d'un CSV d'entrée dans data/input/
    GET      /results    : relit les dernières sorties du scénario base
    GET      /map        : sert la carte Folium HTML générée
    GET      /health     : état des fichiers d'entrée et de l'interconnexion M1
"""
from __future__ import annotations

import json
import math
import re
import shutil
from pathlib import Path
from typing import Any

import pandas as pd
from flask import Blueprint, Response, jsonify, request
from werkzeug.utils import secure_filename

from .solver import (
    DATA_IN,
    DATA_OUT,
    M1_OUT,
    SCENARIO_PRESETS,
    load_inputs,
    solve,
)

bp = Blueprint("module_7", __name__, url_prefix="/api/module_7")

TYPES_IMPORT = {
    "vehicules": "vehicules.csv",
    "destinations": "destinations.csv",
    "distances_externes": "distances_externes.csv",
    "transferts": "transferts.csv",
    "residents": "residents.csv",
}

COLONNES_REQUISES = {
    "vehicules.csv": {"id_vehicule", "capacite_personnes", "cout_km", "disponible", "type"},
    "destinations.csv": {"id_destination", "nom", "type", "latitude", "longitude"},
    "distances_externes.csv": {"id_origine", "id_destination", "distance_km", "duree_min"},
    "transferts.csv": {"id_transfert", "id_resident", "id_destination", "date", "heure_arrivee_requise"},
    "residents.csv": {"id_resident", "profil_securitaire"},
}

_NOM_SCENARIO_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _erreur(message: str, code: int = 400, **details: Any):
    return jsonify({"status": "error", "message": str(message), **details}), code


def _parse_float(val: Any, name: str, default: float | None = None) -> float | None:
    if val is None or str(val).strip() == "":
        return default
    try:
        num = float(str(val).strip().replace(",", "."))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Paramètre '{name}' invalide : {val!r}") from exc
    if not math.isfinite(num):
        raise ValueError(f"Paramètre '{name}' doit être fini.")
    return num


def _parse_int(val: Any, name: str, default: int | None = None) -> int | None:
    if val is None or str(val).strip() == "":
        return default
    try:
        return int(float(str(val).strip()))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Paramètre '{name}' invalide : {val!r}") from exc


@bp.route("/scenarios", methods=["GET"])
def scenarios():
    return jsonify({"status": "ok", "scenarios": list(SCENARIO_PRESETS.values())})


@bp.route("/config", methods=["GET"])
def config():
    try:
        data = load_inputs()
    except Exception as exc:
        return _erreur(f"Impossible de charger les données d'entrée : {exc}", 500)

    return jsonify({
        "status": "ok",
        "vehicules": data["vehicules"].to_dict("records"),
        "destinations": data["destinations"].to_dict("records"),
        "nb_transferts": int(len(data["transferts"])),
        "dates": sorted(data["transferts"]["date"].astype(str).unique().tolist()),
        "m1_used": bool(data["m1_used"]),
        "scenarios": list(SCENARIO_PRESETS.values()),
    })


@bp.route("/run", methods=["GET", "POST"])
def run():
    params: dict[str, Any] = {}
    if request.method == "POST" and request.is_json:
        params.update(request.get_json(silent=True) or {})
    params.update(request.form.to_dict())
    params.update(request.args.to_dict())

    nom = str(params.get("scenario") or params.get("nom") or "base").strip()
    if not _NOM_SCENARIO_RE.match(nom):
        return _erreur("Nom de scénario invalide.")

    try:
        scenario_cfg: dict[str, Any] = {"nom": nom}
        if "vehicule_panne" in params:
            vp = str(params["vehicule_panne"]).strip()
            scenario_cfg["vehicule_panne"] = vp if vp and vp.lower() != "none" else None
        if "reduction_fenetre_min" in params:
            red = _parse_float(params["reduction_fenetre_min"], "reduction_fenetre_min", 0.0)
            if red is not None and (red < 0 or red > 120):
                return _erreur("reduction_fenetre_min doit être entre 0 et 120.")
            scenario_cfg["reduction_fenetre_min"] = red
        if "fenetre_min" in params:
            fen = _parse_float(params["fenetre_min"], "fenetre_min", 60.0)
            if fen is not None and (fen < 10 or fen > 240):
                return _erreur("fenetre_min doit être entre 10 et 240.")
            scenario_cfg["fenetre_min"] = fen
        if "service_min" in params:
            srv = _parse_float(params["service_min"], "service_min", 5.0)
            if srv is not None and (srv < 0 or srv > 60):
                return _erreur("service_min doit être entre 0 et 60.")
            scenario_cfg["service_min"] = srv
        if "seuil_haute_securite" in params:
            seuil = _parse_int(params["seuil_haute_securite"], "seuil_haute_securite", 4)
            if seuil is not None and (seuil < 1 or seuil > 5):
                return _erreur("seuil_haute_securite doit être entre 1 et 5.")
            scenario_cfg["seuil_haute_securite"] = seuil
        if "time_limit" in params:
            tl = _parse_float(params["time_limit"], "time_limit", 60.0)
            if tl is not None and (tl < 5 or tl > 300):
                return _erreur("time_limit doit être entre 5 et 300.")
            scenario_cfg["time_limit"] = tl
    except ValueError as exc:
        return _erreur(str(exc), 400)

    try:
        res = solve(scenario_cfg)
    except FileNotFoundError as exc:
        return _erreur(f"Fichier d'entrée manquant : {exc}", 400)
    except Exception as exc:
        return _erreur(f"Erreur interne lors de l'optimisation : {exc}", 500)

    return jsonify(res)


@bp.route("/compare", methods=["GET"])
def compare():
    try:
        comparaison = []
        for nom in ("base", "panne_vehicule", "fenetres_reduites"):
            res = solve({"nom": nom, "export": False})
            comparaison.append({
                "scenario": nom,
                "label": SCENARIO_PRESETS[nom]["label"],
                "status": res.get("status"),
                "cout_total": res.get("cout_total"),
                "distance_totale_km": res.get("distance_totale_km"),
                "duree_totale_min": res.get("duree_totale_min"),
                "nb_tournees": res.get("nb_tournees"),
                "temps_s": res.get("temps_s"),
                "fenetre_min": res.get("fenetre_min"),
                "vehicule_panne": res.get("vehicule_panne"),
            })
        return jsonify({"status": "ok", "comparaison": comparaison})
    except Exception as exc:
        return _erreur(f"Erreur lors de la comparaison : {exc}", 500)


@bp.route("/upload", methods=["POST"])
def upload():
    fichiers_a_traiter: list[tuple[str, Any]] = []

    if "file" in request.files:
        type_raw = str(request.form.get("type", "")).strip().lower()
        if type_raw.endswith(".csv"):
            type_raw = type_raw[:-4]
        if type_raw not in TYPES_IMPORT:
            return _erreur(f"Type invalide : {type_raw!r}. Attendu : {', '.join(TYPES_IMPORT)}")
        fichiers_a_traiter.append((type_raw, request.files["file"]))
    else:
        for cle in TYPES_IMPORT:
            if cle in request.files and request.files[cle].filename:
                fichiers_a_traiter.append((cle, request.files[cle]))

    if not fichiers_a_traiter:
        return _erreur("Aucun fichier transmis.")

    importes = []
    for cle, file in fichiers_a_traiter:
        if not file.filename:
            return _erreur(f"Nom de fichier vide pour '{cle}'.")
        target_name = TYPES_IMPORT[cle]
        _ = secure_filename(file.filename)
        try:
            df = pd.read_csv(file)
        except Exception as exc:
            return _erreur(f"CSV illisible ({target_name}) : {exc}")

        req_cols = COLONNES_REQUISES[target_name]
        missing = sorted(req_cols - set(df.columns))
        if missing:
            return _erreur(f"Colonnes manquantes pour {target_name} : {', '.join(missing)}")

        dest_path = DATA_IN / target_name
        if dest_path.exists():
            shutil.copy2(dest_path, dest_path.with_suffix(".csv.bak"))
        df.to_csv(dest_path, index=False)
        importes.append({"fichier": target_name, "lignes": int(len(df)), "colonnes": list(df.columns)})

    return jsonify({"status": "ok", "importes": importes, **importes[0]})


@bp.route("/results", methods=["GET"])
def results():
    csv_path = DATA_OUT / "tournees_transport.csv"
    json_path = DATA_OUT / "cout_total.json"
    if not csv_path.exists() or not json_path.exists():
        return _erreur("Aucun résultat base enregistré pour M7.", 404)

    df = pd.read_csv(csv_path)
    with open(json_path, encoding="utf-8") as f:
        cout_data = json.load(f)

    return jsonify({
        "status": "ok",
        "cout_total": cout_data.get("cout_total"),
        "resultats": df.to_dict("records"),
    })


@bp.route("/map", methods=["GET"])
def get_map():
    scenario = str(request.args.get("scenario", "base")).strip()
    if not _NOM_SCENARIO_RE.match(scenario):
        return _erreur("Nom de scénario invalide.")

    html_path = (
        DATA_OUT / "carte_tournees.html"
        if scenario == "base"
        else DATA_OUT / "scenarios" / scenario / "carte_tournees.html"
    )
    if not html_path.exists():
        return _erreur("Carte non générée pour ce scénario.", 404)

    return Response(html_path.read_text(encoding="utf-8"), mimetype="text/html")


@bp.route("/health", methods=["GET"])
def health():
    inputs_ok = {
        fname: (DATA_IN / fname).exists()
        for fname in COLONNES_REQUISES
    }
    return jsonify({
        "status": "ok" if all(inputs_ok.values()) else "degraded",
        "inputs": inputs_ok,
        "m1_residents_affectes": M1_OUT.exists(),
    })
