"""
backend/module_5/api.py
M5 : endpoints Flask

  GET  /api/module_5/scenarios              -> liste des scénarios disponibles
  GET  /api/module_5/parametres             -> bornes des paramètres
  GET  /api/module_5/data                   -> aperçu et diagnostic sans solveur
  GET  /api/module_5/run?scenario=base      -> lance un scénario
         paramètres optionnels :
           upload_id=<id>                   -> utilise les données importées
           t_max=<float>                    -> durée maximale de la ronde [5, 240]
           time_limit=<float>               -> durée limite du solveur [5, 300]
           importance_priorite=<float>      -> poids des priorités [0, 10]
           sec_raise=<json>                 -> minimum de rondes par allée (ex: {"A": 2})
           raise_<AILE>=<int>               -> alternative par allée pour scénario personnalisé
  GET  /api/module_5/compare                -> lance les scénarios prédéfinis et résume
  POST /api/module_5/upload                 -> import CSV / JSON / XLSX
         champs multipart : points_surveillance, distances (optionnels)
"""
import json
import re
import shutil
import uuid
from datetime import datetime
from pathlib import Path

import pandas as pd
from flask import Blueprint, jsonify, request

from .solver import solve

bp = Blueprint("module_5", __name__)

# Déduction des répertoires standards du projet (adaptable selon votre solver.py)
try:
    from .solver import ROOT, DATA_IN
except ImportError:
    ROOT = Path(__file__).resolve().parents[2]
    DATA_IN = ROOT / "data" / "input"

UPLOAD_ROOT = ROOT / "data" / "uploads" / "module_5"

DEFAUT_T_MAX = 60.0
DEFAUT_TIME_LIMIT = 60.0
DEFAUT_IMPORTANCE = 10.0

FICHIERS = {
    "points_surveillance": "points_surveillance.csv",
    "distances": "distances_internes.csv",
    "ailes": "ailes.csv",
    "ailes_priorite": "ailes_priorite.csv",
}

# Colonnes minimales attendues (ajustez si vos fichiers utilisent d'autres noms)
COLONNES_REQUISES = {
    "points_surveillance": {"id_point", "aile", "priorite"},
    "distances": {"id_point_origine", "id_point_destination", "temps_trajet_min"},
    "ailes": {"id_aile"},
    "ailes_priorite": {"id_aile", "nb_rondes_min_par_vacation"},
}

SCENARIOS = {
    "base": "Base (durée max 30 min)",
    "renfort_securite": "Renfort sécurité (+1 ronde par allée)",
    "ronde_rapide": "Ronde rapide (durée max 20 min)",
    "haute_priorite": "Focus priorités (importance ×2,5)",
    "personnalise": "Personnalisé (paramètres saisis)",
}

UPLOAD_ID_RE = re.compile(r"^[0-9a-f]{32}$")
RAISE_KEY_RE = re.compile(r"^raise_([A-Za-z0-9_-]+)$")


class ErreurRequete(Exception):
    pass


def _lister_ailes(data_in: Path):
    f_pts = data_in / FICHIERS["points_surveillance"]
    if not f_pts.exists():
        return ["A", "B", "C"]
    try:
        df = pd.read_csv(f_pts)
        if "aile" in df.columns:
            return sorted(df["aile"].dropna().astype(str).str.strip().unique().tolist())
    except Exception:
        pass
    return ["A", "B", "C"]


def preparer(cle, args):
    if cle not in SCENARIOS:
        raise ErreurRequete(f"Scénario inconnu : {cle}")

    # Dossier source
    upload_id = args.get("upload_id")
    if upload_id:
        if not UPLOAD_ID_RE.match(upload_id):
            raise ErreurRequete("upload_id invalide.")
        dossier = UPLOAD_ROOT / upload_id
        if not dossier.exists():
            raise ErreurRequete("Import introuvable, refaire l'upload.")
        data_in = dossier
        source = "importées"
    else:
        data_in = DATA_IN
        source = "par défaut"

    ailes = _lister_ailes(data_in)

    # Valeurs par défaut selon le scénario choisi
    def_t_max = DEFAUT_T_MAX
    def_importance = DEFAUT_IMPORTANCE
    def_sec_raise = {}

    if cle == "renfort_securite":
        def_sec_raise = {a: 1 for a in ailes}
    elif cle == "ronde_rapide":
        def_t_max = 20.0
    elif cle == "haute_priorite":
        def_importance = 2.5

    # Surcharges manuelles éventuelles via query params
    t_max_raw = args.get("t_max")
    if t_max_raw is None or t_max_raw == "":
        t_max = def_t_max
    else:
        try:
            t_max = float(t_max_raw)
        except ValueError:
            raise ErreurRequete("t_max doit être un nombre.")
        if t_max < 1 or t_max > 600:
            raise ErreurRequete("t_max doit être compris entre 1 et 600 minutes.")

    tl_raw = args.get("time_limit")
    if tl_raw is None or tl_raw == "":
        time_limit = DEFAUT_TIME_LIMIT
    else:
        try:
            time_limit = float(tl_raw)
        except ValueError:
            raise ErreurRequete("time_limit doit être un nombre.")
        if time_limit < 5 or time_limit > 300:
            raise ErreurRequete("time_limit doit être compris entre 5 et 300 secondes.")

    imp_raw = args.get("importance_priorite")
    if imp_raw is None or imp_raw == "":
        importance_priorite = def_importance
    else:
        try:
            importance_priorite = float(imp_raw)
        except ValueError:
            raise ErreurRequete("importance_priorite doit être un nombre.")
        if importance_priorite < 0 or importance_priorite > 50:
            raise ErreurRequete("importance_priorite doit être compris entre 0 et 50.")

    # sec_raise : JSON ou clés raise_<AILE>
    sec_raise = dict(def_sec_raise)
    sec_raw = args.get("sec_raise")
    if sec_raw:
        try:
            parsed = json.loads(sec_raw)
            if not isinstance(parsed, dict):
                raise ValueError()
            for k, v in parsed.items():
                if v != "" and v is not None:
                    val = int(v)
                    if val < 0:
                        raise ErreurRequete(f"sec_raise[{k}] doit être >= 0.")
                    sec_raise[str(k)] = val
        except ErreurRequete:
            raise
        except Exception:
            raise ErreurRequete("sec_raise doit être un objet JSON valide (ex: {\"A\": 1}).")

    for k, v in args.items():
        m = RAISE_KEY_RE.match(k)
        if m and v != "" and v is not None:
            try:
                val = int(v)
            except ValueError:
                raise ErreurRequete(f"{k} doit être un entier.")
            if val < 0:
                raise ErreurRequete(f"{k} doit être >= 0.")
            sec_raise[m.group(1)] = val

    # Protection du contrat d'interface
    est_modifie = (
        bool(upload_id)
        or t_max != DEFAUT_T_MAX
        or time_limit != DEFAUT_TIME_LIMIT
        or importance_priorite != DEFAUT_IMPORTANCE
        or bool(sec_raise)
    )
    if upload_id:
        nom = f"{cle}_import"
    elif cle == "base" and not est_modifie:
        nom = "base"
    else:
        nom = f"{cle}_param" if cle == "base" else cle

    return {
        "data_in": data_in,
        "nom": nom,
        "sec_raise": sec_raise,
        "t_max": t_max,
        "time_limit": time_limit,
        "importance_priorite": importance_priorite,
        "source": source,
    }


def formater_sortie_solveur(res, cle, prep):
    """Normalise le retour du solveur et ajoute les KPI utiles au front."""
    if "distances" in res and isinstance(res["distances"], dict):
        res["distances"] = {
            f"{k[0]},{k[1]}" if isinstance(k, tuple) else str(k): v
            for k, v in res["distances"].items()
        }
    if "arcs_aut" in res:
        res["arcs_aut"] = [list(a) for a in res["arcs_aut"]]
    if "arcs" in res:
        res["arcs"] = [list(a) for a in res["arcs"]]

    points = [str(p) for p in (res.get("points") or [])]
    arcs = res.get("arcs") or []
    priorites = res.get("priorites") or {}
    visites = {str(v) for v in (res.get("visites") or [])}
    for a, b in arcs:
        visites.add(str(a))
        visites.add(str(b))

    prio_visites = [float(priorites.get(p, 0)) for p in points if p in visites]
    prio_totale = sum(float(priorites.get(p, 0)) for p in points)
    prio_couverte = sum(prio_visites)

    res.setdefault("status", "optimal")
    res["scenario_cle"] = cle
    res["scenario"] = SCENARIOS[cle]
    res["source_donnees"] = prep["source"]
    res["parametres"] = {
        "scenario_cle": cle,
        "t_max": prep["t_max"],
        "time_limit": prep["time_limit"],
        "importance_priorite": prep["importance_priorite"],
        "sec_raise": prep["sec_raise"],
        "source": prep["source"],
    }
    res["contrat_ecrit"] = prep["nom"] == "base" and res.get("status") in ("optimal", "time_limit")
    if res["contrat_ecrit"]:
        res["heure_ecriture"] = datetime.now().strftime("%H:%M:%S")

    res["kpi"] = {
        "nb_points": len(points),
        "nb_visites": len(visites),
        "nb_arcs": len(arcs),
        "taux_couverture": round(100 * len(visites) / len(points), 1) if points else 0.0,
        "priorite_couverte": round(prio_couverte, 1),
        "priorite_totale": round(prio_totale, 1),
        "taux_priorite": round(100 * prio_couverte / prio_totale, 1) if prio_totale > 0 else 0.0,
        "priorite_moy_visites": round(prio_couverte / len(visites), 2) if visites else 0.0,
    }
    return res


def executer(cle, args):
    prep = preparer(cle, args)
    scenario_payload = {
        "nom": prep["nom"],
        "sec_raise": prep["sec_raise"],
        "t_max": prep["t_max"],
        "time_limit": prep["time_limit"],
        "importance_priorite": prep["importance_priorite"],
        "data_in": prep["data_in"],
    }
    res = solve(scenario=scenario_payload)
    return formater_sortie_solveur(res, cle, prep)


# ── Endpoints ─────────────────────────────────────────────────────
@bp.route("/api/module_5/scenarios", methods=["GET"])
def scenarios():
    return jsonify([{"cle": k, "libelle": v} for k, v in SCENARIOS.items()])


@bp.route("/api/module_5/parametres", methods=["GET"])
def parametres():
    return jsonify({
        "t_max": {"min": 5, "max": 240, "defaut": DEFAUT_T_MAX, "pas": 5},
        "time_limit": {"min": 5, "max": 300, "defaut": DEFAUT_TIME_LIMIT, "pas": 5},
        "importance_priorite": {"min": 0, "max": 10, "defaut": DEFAUT_IMPORTANCE, "pas": 0.1},
        "ailes": _lister_ailes(DATA_IN),
    })


@bp.route("/api/module_5/data", methods=["GET"])
def data_apercu():
    cle = request.args.get("scenario", "base")
    try:
        prep = preparer(cle, request.args)
        data_in = prep["data_in"]
        df_pts = pd.read_csv(data_in / FICHIERS["points_surveillance"])
        df_dist = pd.read_csv(data_in / FICHIERS["distances"])
    except ErreurRequete as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        return jsonify({"status": "error", "message": f"Erreur de lecture : {e}"}), 500

    # Normalisation souple des colonnes
    col_id = next((c for c in ("id_point", "point", "id") if c in df_pts.columns), df_pts.columns[0])
    col_aile = next((c for c in ("aile", "allee") if c in df_pts.columns), None)
    col_prio = next((c for c in ("priorite", "priority") if c in df_pts.columns), None)
    col_d = next((c for c in ("distance", "duree", "temps") if c in df_dist.columns), df_dist.columns[-1])

    nb_points = int(len(df_pts))
    nb_liaisons = int(len(df_dist))
    duree_min = float(df_dist[col_d].min()) if nb_liaisons > 0 else 0.0
    duree_moy = float(df_dist[col_d].mean()) if nb_liaisons > 0 else 0.0
    duree_max = float(df_dist[col_d].max()) if nb_liaisons > 0 else 0.0
    prio_totale = float(df_pts[col_prio].sum()) if col_prio else 0.0

    alertes = []
    if nb_liaisons == 0:
        alertes.append({
            "gravite": "bloquant",
            "message": "Aucune liaison définie dans le fichier des distances.",
        })
    elif prep["t_max"] < duree_min:
        alertes.append({
            "gravite": "bloquant",
            "message": (
                f"La durée maximale ({prep['t_max']} min) est inférieure à la liaison "
                f"la plus courte ({round(duree_min, 1)} min). Aucun déplacement n'est possible."
            ),
        })
    elif prep["t_max"] < duree_moy * 2:
        alertes.append({
            "gravite": "attention",
            "message": (
                f"Budget temps serré ({prep['t_max']} min) par rapport à la durée moyenne "
                f"d'une liaison ({round(duree_moy, 1)} min)."
            ),
        })

    if prep["sec_raise"]:
        total_min_rondes = sum(prep["sec_raise"].values())
        if total_min_rondes * duree_min > prep["t_max"]:
            alertes.append({
                "gravite": "bloquant",
                "message": (
                    f"Les minimums de rondes imposés ({total_min_rondes} passages) risquent de "
                    f"dépasser le budget temps de {prep['t_max']} min."
                ),
            })
        else:
            alertes.append({
                "gravite": "info",
                "message": f"Contraintes actives sur {len(prep['sec_raise'])} allée(s) : {prep['sec_raise']}.",
            })

    par_aile = []
    if col_aile:
        for aile_nom, groupe in df_pts.groupby(col_aile):
            a_str = str(aile_nom).strip()
            par_aile.append({
                "aile": a_str,
                "points": int(len(groupe)),
                "priorite_totale": round(float(groupe[col_prio].sum()), 1) if col_prio else 0,
                "priorite_moy": round(float(groupe[col_prio].mean()), 2) if col_prio else 0,
                "min_rondes": prep["sec_raise"].get(a_str, 0),
            })
        par_aile.sort(key=lambda x: x["aile"])

    points_details = []
    for _, row in df_pts.iterrows():
        points_details.append({
            "point": str(row[col_id]),
            "aile": str(row[col_aile]).strip() if col_aile else "—",
            "priorite": float(row[col_prio]) if col_prio else 0,
        })

    faisable_probable = not any(a["gravite"] == "bloquant" for a in alertes)

    return jsonify({
        "status": "ok",
        "source_donnees": prep["source"],
        "parametres": {
            "scenario_cle": cle,
            "t_max": prep["t_max"],
            "time_limit": prep["time_limit"],
            "importance_priorite": prep["importance_priorite"],
            "sec_raise": prep["sec_raise"],
            "source": prep["source"],
        },
        "resume": {
            "nb_points": nb_points,
            "nb_liaisons": nb_liaisons,
            "duree_moy_arc": round(duree_moy, 1),
            "duree_min_arc": round(duree_min, 1),
            "duree_max_arc": round(duree_max, 1),
            "priorite_totale": round(prio_totale, 1),
        },
        "par_aile": par_aile,
        "points_details": points_details,
        "diagnostic": {
            "faisable_probable": faisable_probable,
            "alertes": alertes,
        },
    })


@bp.route("/api/module_5/run", methods=["GET"])
def run():
    cle = request.args.get("scenario", "base")
    try:
        return jsonify(executer(cle, request.args))
    except ErreurRequete as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        return jsonify({"status": "error", "message": f"Erreur de résolution : {e}"}), 500


@bp.route("/api/module_5/compare", methods=["GET"])
def compare():
    """Lance les scénarios prédéfinis de M5 et renvoie un résumé comparatif."""
    lignes = []
    # On retire les surcharges spécifiques de scénario pour comparer chaque preset équitablement
    base_args = {
        k: v for k, v in request.args.items()
        if k in ("upload_id", "time_limit")
    }
    for cle in ("base", "renfort_securite", "ronde_rapide", "haute_priorite", "personnalise"):
        args_sc = request.args if cle == "personnalise" else base_args
        try:
            out = executer(cle, args_sc)
            kpi = out.get("kpi", {})
            lignes.append({
                "scenario": cle,
                "libelle": SCENARIOS[cle],
                "status": out.get("status", "optimal"),
                "duree_totale": out.get("resultat"),
                "t_max": out.get("parametres", {}).get("t_max"),
                "nb_visites": kpi.get("nb_visites"),
                "nb_points": kpi.get("nb_points"),
                "taux_couverture": kpi.get("taux_couverture"),
                "nb_arcs": kpi.get("nb_arcs"),
                "priorite_couverte": kpi.get("priorite_couverte"),
                "taux_priorite": kpi.get("taux_priorite"),
                "priorite_moy_visites": kpi.get("priorite_moy_visites"),
                "temps_s": out.get("temps_s"),
                "message": out.get("message"),
            })
        except Exception as e:
            lignes.append({
                "scenario": cle,
                "libelle": SCENARIOS[cle],
                "status": "error",
                "message": str(e),
            })
    return jsonify(lignes)


def lire_table(fichier, cle):
    ext = Path(fichier.filename or "").suffix.lower()
    if ext == ".csv":
        return pd.read_csv(fichier)
    if ext == ".json":
        data = json.load(fichier)
        if isinstance(data, dict):
            data = data.get(cle) or next(iter(data.values()))
        return pd.DataFrame(data)
    if ext in (".xlsx", ".xls"):
        return pd.read_excel(fichier)
    raise ErreurRequete(f"Format non supporté pour {cle} : {ext or 'inconnu'} (CSV, JSON, XLSX).")


@bp.route("/api/module_5/upload", methods=["POST"])
def upload():
    fournis = [k for k in FICHIERS if k in request.files]
    if not fournis:
        return jsonify({
            "status": "error",
            "message": "Aucun fichier reçu (champs : points_surveillance, distances).",
        }), 400

    upload_id = uuid.uuid4().hex
    dossier = UPLOAD_ROOT / upload_id
    dossier.mkdir(parents=True, exist_ok=True)
    try:
        for nom_fichier in FICHIERS.values():
            src = DATA_IN / nom_fichier
            if src.exists():
                shutil.copy(src, dossier / nom_fichier)

        apercu = {}
        for cle in fournis:
            df = lire_table(request.files[cle], cle)
            manquantes = COLONNES_REQUISES[cle] - set(df.columns)
            if manquantes:
                raise ErreurRequete(f"{cle} : colonnes manquantes {sorted(manquantes)}.")
            if df.empty:
                raise ErreurRequete(f"{cle} : fichier vide.")
            df.to_csv(dossier / FICHIERS[cle], index=False)
            apercu[cle] = {"lignes": int(len(df))}
    except ErreurRequete as e:
        shutil.rmtree(dossier, ignore_errors=True)
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        shutil.rmtree(dossier, ignore_errors=True)
        return jsonify({"status": "error", "message": f"Fichier illisible : {e}"}), 400

    return jsonify({
        "status": "ok",
        "upload_id": upload_id,
        "importes": apercu,
        "par_defaut": [k for k in FICHIERS if k not in fournis],
    })