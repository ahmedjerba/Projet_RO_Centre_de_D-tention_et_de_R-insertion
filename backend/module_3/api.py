"""
backend/module_3/api.py
Blueprint Flask du Module 3 « Nutrition & Restauration ».

Routes exposées (préfixe /api/module_3) :
    GET  /run        : résout le modèle (scénario paramétrable)
    GET  /scenarios  : presets pour le sélecteur du frontend
    POST /upload     : import contrôlé d'un CSV d'entrée
    GET  /results    : relit les sorties du dernier calcul "base"
    GET  /health     : état des fichiers d'entrée et des interconnexions M1/M6

Toutes les réponses sont du JSON (aucune page d'erreur HTML).
"""

from __future__ import annotations

import io
import json
import math
import os
import shutil
from datetime import date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from flask import Blueprint, current_app, jsonify, request
from werkzeug.exceptions import HTTPException
from werkzeug.utils import secure_filename

from .solver import solve

# ──────────────────────────────────────────────────────────────────────
# Chemins absolus (indépendants du répertoire courant)
# ──────────────────────────────────────────────────────────────────────
ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_3"
RESIDENTS_M1 = ROOT / "data" / "outputs" / "module_1" / "residents_affectes.csv"
STOCKS_M6 = ROOT / "data" / "outputs" / "module_6" / "stocks.csv"

# Blueprint : l'application enregistre simplement `bp` avec register_blueprint.
bp = Blueprint("module_3", __name__, url_prefix="/api/module_3")

# Presets proposés au frontend (libellés affichés dans le sélecteur)
PRESETS = [
    {
        "nom": "base",
        "label": "Base",
        "facteur_prix": 1.0,
        "rupture": "",
    },
    {
        "nom": "S1",
        "label": "S1 — prix +30 %",
        "facteur_prix": 1.3,
        "rupture": "",
    },
    {
        "nom": "S2",
        "label": "S2 — rupture de 3 aliments clés",
        "facteur_prix": 1.0,
        "rupture": "auto3",
    },
]

# Fichiers importables par l'interface et colonnes minimales associées
COLONNES_OBLIGATOIRES_IMPORT = {
    "aliments.csv": (
        "id_aliment",
        "nom",
        "cout_par_kg",
        "calories_par_kg",
        "proteines_par_kg",
    ),
    "regimes.csv": ("id_regime", "nom"),
    "residents_regime.csv": ("id_resident", "id_regime"),
}
FICHIERS_IMPORTABLES = set(COLONNES_OBLIGATOIRES_IMPORT)

# Correspondance entre le champ "type" du formulaire et le fichier cible
TYPES_IMPORT = {
    "aliments": "aliments.csv",
    "regimes": "regimes.csv",
    "residents_regime": "residents_regime.csv",
}


# ══════════════════════════════════════════════════════════════════════
# Utilitaires
# ══════════════════════════════════════════════════════════════════════
def _json_safe(value: Any) -> Any:
    """
    Convertit récursivement une valeur en type JSON natif.

    Gère notamment les scalaires numpy, les NaN/NaT pandas et les tableaux.
    """
    if value is None:
        return None
    if isinstance(value, dict):
        return {str(cle): _json_safe(val) for cle, val in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(val) for val in value]
    if isinstance(value, np.ndarray):
        return [_json_safe(val) for val in value.tolist()]
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        nombre = float(value)
        return nombre if math.isfinite(nombre) else None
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
    """Réponse d'erreur JSON homogène."""
    payload = {"status": "error", "message": str(message)}
    payload.update(details)
    return jsonify(_json_safe(payload)), code


def _parse_facteur_prix(valeur_brute: Any) -> float:
    """Valide et convertit le query param facteur_prix (borné à [0.1, 5])."""
    if valeur_brute is None or str(valeur_brute).strip() == "":
        return 1.0
    try:
        facteur = float(str(valeur_brute).strip().replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError(
            f"facteur_prix invalide : {valeur_brute!r} (un nombre est attendu)."
        )
    if not math.isfinite(facteur) or facteur <= 0 or not (0.1 <= facteur <= 5.0):
        raise ValueError(
            "facteur_prix doit être un nombre fini compris entre 0.1 et 5.0."
        )
    return facteur


def _parse_nom(valeur_brute: Any) -> str:
    """Valide le nom de scénario (sert aussi de nom de dossier de sortie)."""
    nom = str(valeur_brute if valeur_brute is not None else "").strip() or "base"
    if len(nom) > 64:
        raise ValueError("nom de scénario trop long (64 caractères maximum).")
    if nom in (".", "..") or "/" in nom or "\\" in nom or "\x00" in nom:
        raise ValueError(
            "nom de scénario invalide : les séparateurs de chemin sont interdits."
        )
    return nom


def _parse_rupture(valeur_brute: Any):
    """Transforme le query param rupture en liste d'id_aliment ou "auto3"."""
    if valeur_brute is None:
        return []
    brut = str(valeur_brute).strip()
    if not brut:
        return []
    if brut.lower() == "auto3":
        return "auto3"
    identifiants = [morceau.strip() for morceau in brut.split(",") if morceau.strip()]
    if any(identifiant.lower() == "auto3" for identifiant in identifiants):
        raise ValueError(
            "rupture='auto3' doit être utilisé seul (pas de mélange avec des "
            "identifiants d'aliments)."
        )
    # Dédoublonnage en conservant l'ordre fourni
    return list(dict.fromkeys(identifiants))


def _normaliser_type_import(valeur_brute: Any):
    """Convertit le champ 'type' (aliments, regimes, residents_regime) en cible."""
    if valeur_brute is None or not str(valeur_brute).strip():
        raise ValueError(
            "Champ 'type' obligatoire : valeurs acceptées = aliments, regimes, "
            "residents_regime (ou les noms de fichiers .csv correspondants)."
        )
    valeur = str(valeur_brute).strip().lower()
    if valeur.endswith(".csv"):
        valeur = valeur[:-4]
    if valeur not in TYPES_IMPORT:
        raise ValueError(
            f"Type de fichier non autorisé : {valeur_brute!r}. "
            "Valeurs acceptées : aliments, regimes, residents_regime."
        )
    return valeur


# ══════════════════════════════════════════════════════════════════════
# 1. Résolution du modèle
# ══════════════════════════════════════════════════════════════════════
@bp.get("/run")
def run_module():
    """
    Résout le Module 3 avec un scénario optionnel.

    Query params :
        facteur_prix : float, défaut 1.0, borné à [0.1, 5.0]
        rupture      : "", "auto3" ou identifiants séparés par des virgules
        nom          : "base" (défaut), "S1", "S2", ...

    Codes HTTP :
        200 : solution optimale, infaisable (statut explicite) ou time limit
        400 : paramètre invalide ou fichier d'entrée manquant
        500 : erreur interne inattendue
    """
    try:
        facteur_prix = _parse_facteur_prix(request.args.get("facteur_prix"))
        rupture = _parse_rupture(request.args.get("rupture"))
        nom = _parse_nom(request.args.get("nom"))

        scenario = {
            "nom": nom,
            "facteur_prix": facteur_prix,
            "rupture": rupture,
        }
        resultat = solve(scenario)
        # Un modèle infaisable reste un résultat métier : HTTP 200 avec
        # resultat["status"] == "infeasible" pour que le frontend l'affiche.
        return jsonify(_json_safe(resultat)), 200

    except FileNotFoundError as exc:
        # Donnée d'entrée absente : message explicite, sans stacktrace.
        message = str(exc) or "Fichier d'entrée manquant."
        return _erreur(message, 400)
    except ValueError as exc:
        return _erreur(str(exc), 400)
    except Exception as exc:  # erreur inattendue : 500 JSON générique
        current_app.logger.exception("Erreur inattendue dans GET /module_3/run")
        return _erreur(
            "Erreur interne lors de la résolution du Module 3. "
            "Consultez les logs du serveur pour plus de détails.",
            500,
            detail=type(exc).__name__,
        )


# ══════════════════════════════════════════════════════════════════════
# 2. Presets de scénarios
# ══════════════════════════════════════════════════════════════════════
@bp.get("/scenarios")
def list_scenarios():
    """Renvoie les scénarios prédéfinis utilisés par le sélecteur React."""
    return jsonify(_json_safe(PRESETS)), 200


# ══════════════════════════════════════════════════════════════════════
# 3. Import d'un CSV d'entrée
# ══════════════════════════════════════════════════════════════════════
@bp.post("/upload")
def upload_csv():
    """
    Importe un CSV d'entrée (multipart/form-data).

    Champs :
        file : fichier CSV (nom obligatoirement dans la whitelist)
        type : aliments | regimes | residents_regime

    Sécurité :
        - secure_filename() neutralise les tentatives de path traversal ;
        - whitelist stricte des noms : aliments.csv, regimes.csv,
          residents_regime.csv ;
        - contrôle des colonnes obligatoires avant toute écriture ;
        - copie de sauvegarde <fichier>.bak de l'ancienne version.

    Réponse 200 : {"status":"ok", "nb_lignes": N, ...}
    """
    fichier = request.files.get("file")
    if fichier is None or not fichier.filename:
        return _erreur(
            "Champ 'file' obligatoire : aucun fichier CSV reçu.",
            400,
        )

    try:
        type_import = _normaliser_type_import(request.form.get("type"))
    except ValueError as exc:
        return _erreur(str(exc), 400)

    # secure_filename supprime les chemins relatifs (../../) et caractères spéciaux
    nom_fichier = secure_filename(fichier.filename).lower()
    if not nom_fichier:
        return _erreur("Nom de fichier invalide ou vide après sécurisation.", 400)
    if nom_fichier not in FICHIERS_IMPORTABLES:
        return _erreur(
            f"Nom de fichier non autorisé : {nom_fichier!r}. "
            f"Noms acceptés : {', '.join(sorted(FICHIERS_IMPORTABLES))}.",
            400,
        )

    cible_nom = TYPES_IMPORT[type_import]
    if nom_fichier != cible_nom:
        return _erreur(
            f"Incohérence : le fichier {nom_fichier!r} ne correspond pas au "
            f"type {type_import!r} (attendu : {cible_nom}).",
            400,
        )

    contenu = fichier.read()
    if not contenu:
        return _erreur("Le fichier CSV est vide.", 400)

    # Lecture en mémoire, uniquement pour valider les colonnes
    try:
        df = pd.read_csv(io.BytesIO(contenu), encoding="utf-8-sig")
    except UnicodeDecodeError:
        return _erreur(
            "Encodage non pris en charge : le fichier doit être encodé en UTF-8.",
            400,
        )
    except pd.errors.EmptyDataError:
        return _erreur("Le fichier CSV ne contient aucune donnée.", 400)
    except pd.errors.ParserError as exc:
        return _erreur(f"CSV illisible : {exc}", 400)
    except Exception as exc:
        return _erreur(f"Impossible de lire le CSV : {exc}", 400)

    df.columns = [str(colonne).strip() for colonne in df.columns]
    colonnes_requises = COLONNES_OBLIGATOIRES_IMPORT[cible_nom]
    manquantes = [col for col in colonnes_requises if col not in df.columns]
    if manquantes:
        return _erreur(
            f"{cible_nom} : colonne(s) obligatoire(s) manquante(s) : "
            f"{', '.join(manquantes)}. Colonnes présentes : "
            f"{', '.join(map(str, df.columns))}.",
            400,
        )
    if df.empty:
        return _erreur(
            f"{cible_nom} : le fichier ne contient aucune ligne de données.",
            400,
        )

    # Écriture validée : sauvegarde de l'ancienne version puis remplacement atomique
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
        if temporaire.exists():
            temporaire.unlink(missing_ok=True)
        current_app.logger.exception("Échec d'écriture du CSV importé")
        return _erreur(
            f"Impossible d'enregistrer {cible_nom} : {exc}", 500
        )

    return (
        jsonify(
            _json_safe(
                {
                    "status": "ok",
                    "message": f"{cible_nom} importé avec succès.",
                    "fichier": cible_nom,
                    "type": type_import,
                    "nb_lignes": int(len(df)),
                    "colonnes": list(df.columns),
                    "sauvegarde": sauvegarde.name if sauvegarde else None,
                }
            )
        ),
        200,
    )


# ══════════════════════════════════════════════════════════════════════
# 4. Lecture des résultats du dernier calcul "base"
# ══════════════════════════════════════════════════════════════════════
@bp.get("/results")
def get_results():
    """
    Relit les sorties du scénario de base :
        plan_repas.csv, demande_alimentaire.csv, cout_total.json

    Renvoie 404 si aucun résultat complet n'a encore été calculé.
    """
    chemins = {
        "plan_repas.csv": DATA_OUT / "plan_repas.csv",
        "demande_alimentaire.csv": DATA_OUT / "demande_alimentaire.csv",
        "cout_total.json": DATA_OUT / "cout_total.json",
    }
    manquants = [nom for nom, chemin in chemins.items() if not chemin.exists()]
    if manquants:
        return _erreur(
            "Aucun résultat Module 3 disponible : lancez d'abord le calcul de "
            "base (GET /api/module_3/run?nom=base).",
            404,
            fichiers_manquants=manquants,
        )

    try:
        plan = pd.read_csv(chemins["plan_repas.csv"], encoding="utf-8-sig")
        demande = pd.read_csv(
            chemins["demande_alimentaire.csv"], encoding="utf-8-sig"
        )
        with open(chemins["cout_total.json"], "r", encoding="utf-8") as fichier:
            cout_total = json.load(fichier)
    except (OSError, ValueError, pd.errors.ParserError) as exc:
        current_app.logger.exception("Résultats Module 3 illisibles")
        return _erreur(f"Résultats illisibles : {exc}", 500)
    except Exception as exc:
        current_app.logger.exception("Erreur de lecture des résultats Module 3")
        return _erreur(
            "Erreur interne lors de la lecture des résultats du Module 3.", 500,
            detail=type(exc).__name__,
        )

    return (
        jsonify(
            _json_safe(
                {
                    "status": "ok",
                    "cout_total": cout_total,
                    "plan_repas": plan.to_dict(orient="records"),
                    "demande_alimentaire": demande.to_dict(orient="records"),
                    "nb_lignes_plan": int(len(plan)),
                    "nb_lignes_demande": int(len(demande)),
                }
            )
        ),
        200,
    )


# ══════════════════════════════════════════════════════════════════════
# 5. État de santé / interconnexions
# ══════════════════════════════════════════════════════════════════════
@bp.get("/health")
def health():
    """
    Vérifie la présence des CSV d'entrée requis et des fichiers optionnels
    fournis par les autres modules (M1 : affectations, M6 : stocks).

    Renvoie toujours HTTP 200 avec :
        status = "ok"       si tous les fichiers requis sont présents
        status = "degraded" sinon
    """
    requis = {
        "aliments.csv": DATA_IN / "aliments.csv",
        "regimes.csv": DATA_IN / "regimes.csv",
        "residents_regime.csv": DATA_IN / "residents_regime.csv",
        "periodes.csv": DATA_IN / "periodes.csv",
    }
    optionnels = {
        "module_1/residents_affectes.csv": RESIDENTS_M1,
        "module_6/stocks.csv": STOCKS_M6,
    }

    etat_requis = {nom: chemin.exists() for nom, chemin in requis.items()}
    etat_optionnels = {nom: chemin.exists() for nom, chemin in optionnels.items()}
    manquants = [nom for nom, present in etat_requis.items() if not present]

    if manquants:
        message = (
            "Fichier(s) d'entrée requis manquant(s) : " + ", ".join(manquants) + "."
        )
    else:
        message = "Tous les fichiers d'entrée requis sont présents."

    return (
        jsonify(
            _json_safe(
                {
                    "status": "degraded" if manquants else "ok",
                    "module": 3,
                    "departement": "Restauration",
                    "pret": not manquants,
                    "fichiers_requis": etat_requis,
                    "fichiers_optionnels": etat_optionnels,
                    "interconnexions": {
                        "module_1": bool(
                            etat_optionnels["module_1/residents_affectes.csv"]
                        ),
                        "module_6": bool(etat_optionnels["module_6/stocks.csv"]),
                    },
                    "manquants": manquants,
                    "message": message,
                }
            )
        ),
        200,
    )


# ══════════════════════════════════════════════════════════════════════
# Gestion d'erreurs JSON au niveau du blueprint
# ══════════════════════════════════════════════════════════════════════
# app_errorhandler (et non errorhandler) est nécessaire pour intercepter les
# 404/405 de routage, qui surviennent avant l'identification du blueprint.
@bp.app_errorhandler(HTTPException)
def _gerer_erreur_http(exc: HTTPException):
    """Transforme les erreurs HTTP Flask en JSON (jamais de HTML)."""
    return _erreur(exc.description or exc.name, exc.code or 500)


@bp.errorhandler(Exception)
def _gerer_erreur_inattendue(exc: Exception):
    """Filet de sécurité : toute exception non gérée devient un JSON 500."""
    current_app.logger.exception("Erreur non gérée dans le blueprint Module 3")
    return _erreur(
        "Erreur interne inattendue dans le Module 3. "
        "Consultez les logs du serveur pour plus de détails.",
        500,
        detail=type(exc).__name__,
    )
