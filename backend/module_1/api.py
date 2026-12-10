"""
backend/module_1/api.py
M1 : endpoints Flask

  GET  /api/module_1/scenarios              -> liste des scénarios disponibles
  GET  /api/module_1/parametres             -> bornes des paramètres
  GET  /api/module_1/data                   -> aperçu et diagnostic sans solveur
  GET  /api/module_1/run?scenario=base      -> lance un scénario
         paramètres optionnels :
           upload_id=<id>                   -> utilise les données importées
           coef_capacite=<float>            -> coefficient sur capacite_max [0.5, 1.5]
           time_limit=<float>               -> durée limite du solveur [5, 300]
           delta_A, delta_B, delta_C...     -> variations de niveau par aile [-4, 4]
           aile=C&delta=-1                  -> rétrocompatibilité scénario "personnalise"
  GET  /api/module_1/compare                -> lance les 3 scénarios et résume
  POST /api/module_1/upload                 -> import CSV / JSON / XLSX
         champs multipart : residents, unites, compatibilite (tous optionnels,
         un fichier absent est remplacé par la version de data/input/)
"""
import hashlib
import json
import math
import re
import shutil
import uuid
from datetime import datetime
from pathlib import Path

import pandas as pd
from flask import Blueprint, jsonify, request

from .solver import solve, ROOT, DATA_IN

bp = Blueprint("module_1", __name__)

UPLOAD_ROOT = ROOT / "data" / "uploads" / "module_1"
DATA_120 = ROOT / "data" / "input_120"
DEFAUT_TIME_LIMIT = 60

FICHIERS = {
    "residents": "residents.csv",
    "unites": "unites.csv",
    "compatibilite": "compatibilite.csv",
}
COLONNES_REQUISES = {
    "residents": {"id_resident", "profil_securitaire", "besoins_medicaux", "id_regime"},
    "unites": {"id_unite", "aile", "capacite_max", "niveau_securite", "equipement_medical"},
    "compatibilite": {"id_resident1", "id_resident2", "compatible"},
}
SCENARIOS = {
    "base": "Base (100 résidents)",
    "surpopulation": "Surpopulation +20 % (120 résidents)",
    "aile_c": "Aile C : niveau de sécurité -1",
    "personnalise": "Personnalisé (aile et delta saisis)",
}
UPLOAD_ID_RE = re.compile(r"^[0-9a-f]{32}$")
DELTA_KEY_RE = re.compile(r"^delta_([A-Z]+)$")
_LAST_RUN = {}


class ErreurRequete(Exception):
    pass


# ── Préparation et validation des paramètres ──────────────────────
def preparer(cle, args):
    if cle not in SCENARIOS:
        raise ErreurRequete(f"Scénario inconnu : {cle}")

    # coef_capacite
    coef_raw = args.get("coef_capacite")
    if coef_raw is None or coef_raw == "":
        coef_capacite = 1.0
    else:
        try:
            coef_capacite = float(coef_raw)
        except ValueError:
            raise ErreurRequete("coef_capacite doit être un nombre.")
        if coef_capacite < 0.5 or coef_capacite > 1.5:
            raise ErreurRequete("coef_capacite doit être compris entre 0.5 et 1.5.")

    # time_limit
    tl_raw = args.get("time_limit")
    if tl_raw is None or tl_raw == "":
        time_limit = float(DEFAUT_TIME_LIMIT)
    else:
        try:
            time_limit = float(tl_raw)
        except ValueError:
            raise ErreurRequete("time_limit doit être un nombre.")
        if time_limit < 5 or time_limit > 300:
            raise ErreurRequete("time_limit doit être compris entre 5 et 300 secondes.")

    # E1 : taux_max_aile
    taux_raw = args.get("taux_max_aile")
    if taux_raw is None or taux_raw == "":
        taux_max_aile = 1.0
    else:
        try:
            taux_max_aile = float(taux_raw)
        except ValueError:
            raise ErreurRequete("taux_max_aile doit être un nombre.")
        if taux_max_aile < 0.5 or taux_max_aile > 1.0:
            raise ErreurRequete("taux_max_aile doit être compris entre 0.5 et 1.0.")

    # E2 : max_profil5_par_unite
    p5_raw = args.get("max_profil5_par_unite")
    if p5_raw is None or p5_raw == "":
        max_profil5_par_unite = None
    else:
        try:
            max_profil5_par_unite = int(p5_raw)
        except ValueError:
            raise ErreurRequete("max_profil5_par_unite doit être un entier.")
        if max_profil5_par_unite < 1 or max_profil5_par_unite > 10:
            raise ErreurRequete("max_profil5_par_unite doit être compris entre 1 et 10.")

    # deltas de niveau par aile
    deltas = {}
    if cle == "aile_c":
        deltas = {"C": -1}
    elif cle == "personnalise":
        a_des_delta_x = False
        for k, v in args.items():
            m = DELTA_KEY_RE.match(k)
            if m:
                a_des_delta_x = True
                aile_lettre = m.group(1)
                if v == "" or v is None:
                    continue
                try:
                    val = int(v)
                except ValueError:
                    raise ErreurRequete(f"{k} doit être un entier.")
                if val < -4 or val > 4:
                    raise ErreurRequete(f"{k} doit être compris entre -4 et 4.")
                if val != 0:
                    deltas[aile_lettre] = val
        if not a_des_delta_x:
            aile = str(args.get("aile", "C")).upper()
            try:
                delta = int(args.get("delta", -1))
            except ValueError:
                raise ErreurRequete("delta doit être un entier.")
            if delta < -4 or delta > 4:
                raise ErreurRequete("delta doit être compris entre -4 et 4.")
            if delta != 0:
                deltas[aile] = delta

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
        if cle == "surpopulation":
            cle_hash = hashlib.sha1(f"{data_in}_surpopulation".encode("utf-8")).hexdigest()[:16]
            dossier_surpop = UPLOAD_ROOT / "_derived" / cle_hash
            dossier_surpop.mkdir(parents=True, exist_ok=True)
            df_res = pd.read_csv(data_in / "residents.csv")
            nb_extra = max(1, math.floor(len(df_res) * 0.20 + 0.5))
            extra = df_res.sample(n=nb_extra, replace=True, random_state=42).copy()
            orig_ids = extra["id_resident"].tolist()
            clone_ids = [f"SURPOP_{k + 1}" for k in range(nb_extra)]
            extra["id_resident"] = clone_ids
            pd.concat([df_res, extra], ignore_index=True).to_csv(
                dossier_surpop / "residents.csv", index=False
            )
            shutil.copy(data_in / "unites.csv", dossier_surpop / "unites.csv")
            df_comp = pd.read_csv(data_in / "compatibilite.csv")
            clones_by_orig = {}
            for o_id, c_id in zip(orig_ids, clone_ids):
                clones_by_orig.setdefault(o_id, []).append(c_id)
            extra_comp = []
            for _, row in df_comp[df_comp["compatible"] == 0].iterrows():
                a, b = row["id_resident1"], row["id_resident2"]
                for ca in clones_by_orig.get(a, []):
                    extra_comp.append({"id_resident1": ca, "id_resident2": b, "compatible": 0})
                for cb in clones_by_orig.get(b, []):
                    extra_comp.append({"id_resident1": a, "id_resident2": cb, "compatible": 0})
                for ca in clones_by_orig.get(a, []):
                    for cb in clones_by_orig.get(b, []):
                        extra_comp.append({"id_resident1": ca, "id_resident2": cb, "compatible": 0})
            if extra_comp:
                df_comp = pd.concat([df_comp, pd.DataFrame(extra_comp)], ignore_index=True)
            df_comp.to_csv(dossier_surpop / "compatibilite.csv", index=False)
            data_in = dossier_surpop
    elif cle == "surpopulation":
        if not DATA_120.exists():
            raise ErreurRequete(
                "Dossier data/input_120 introuvable. Lancer : "
                "python data/input/generate_data.py --residents 120 --out data/input_120"
            )
        data_in = DATA_120
        source = "par défaut"
    else:
        data_in = DATA_IN
        source = "par défaut"

    # Copie dérivée si coef_capacite != 1.0
    if coef_capacite != 1.0:
        cle_hash = hashlib.sha1(f"{data_in}_{coef_capacite}".encode("utf-8")).hexdigest()[:16]
        dossier_derive = UPLOAD_ROOT / "_derived" / cle_hash
        dossier_derive.mkdir(parents=True, exist_ok=True)
        df_unites = pd.read_csv(data_in / "unites.csv")
        df_unites["capacite_max"] = df_unites["capacite_max"].apply(
            lambda c: max(0, math.floor(float(c) * coef_capacite))
        )
        df_unites.to_csv(dossier_derive / "unites.csv", index=False)
        for nom_f in ("residents.csv", "compatibilite.csv"):
            shutil.copy(data_in / nom_f, dossier_derive / nom_f)
        data_in = dossier_derive

    # Protection du contrat d'interface
    if upload_id:
        nom = f"{cle}_import"
    elif (
        coef_capacite != 1.0
        or time_limit != float(DEFAUT_TIME_LIMIT)
        or taux_max_aile != 1.0
        or max_profil5_par_unite is not None
    ):
        nom = f"{cle}_param"
    else:
        nom = cle

    return {
        "data_in": data_in,
        "deltas": deltas,
        "coef_capacite": coef_capacite,
        "time_limit": time_limit,
        "taux_max_aile": taux_max_aile,
        "max_profil5_par_unite": max_profil5_par_unite,
        "nom": nom,
        "source": source,
    }


def construire_scenario(cle, args):
    prep = preparer(cle, args)
    sc = {
        "nom": prep["nom"],
        "data_in": prep["data_in"],
        "time_limit": prep["time_limit"],
        "taux_max_aile": prep["taux_max_aile"],
        "max_profil5_par_unite": prep["max_profil5_par_unite"],
    }
    if prep["deltas"]:
        sc["delta_niveau_aile"] = prep["deltas"]
    return sc, prep


# ── KPI calculés côté API (le solver reste inchangé) ──────────────
def ajouter_kpi(out):
    res = out.get("resultats")
    if not res:
        return out
    cap = out.get("capacite_totale") or 1
    repartition = {}
    for r in res:
        repartition[str(r["ecart"])] = repartition.get(str(r["ecart"]), 0) + 1
    out["kpi"] = {
        "nb_ecart_non_nul": sum(1 for r in res if r["ecart"] > 0),
        "ecart_max": max(r["ecart"] for r in res),
        "taux_occupation": round(100 * len(res) / cap, 1),
        "repartition_ecarts": repartition,
    }
    return out


def construire_tensions(out):
    res = out.get("resultats") or []
    occ = out.get("occupation") or []
    unites_pleines = [
        {"id_unite": u["id_unite"], "aile": u["aile"], "occupation": u["occupation"], "capacite": u["capacite"]}
        for u in occ
        if u["capacite"] > 0 and u["occupation"] >= u["capacite"]
    ]
    ailes_map = {}
    for u in occ:
        a = u["aile"]
        ailes_map.setdefault(a, [0, 0])
        ailes_map[a][0] += u["occupation"]
        ailes_map[a][1] += u["capacite"]
    ailes_saturees = [
        {"aile": a, "occupation": v[0], "capacite": v[1], "taux": round(100 * v[0] / v[1], 1)}
        for a, v in sorted(ailes_map.items())
        if v[1] > 0 and (100 * v[0] / v[1]) > 90.0
    ]
    residents_ecart = [
        {
            "id_resident": r["id_resident"],
            "id_unite": r["id_unite"],
            "aile": r["aile"],
            "profil_securitaire": r["profil_securitaire"],
            "niveau_securite_unite": r["niveau_securite_unite"],
            "ecart": r["ecart"],
        }
        for r in res
        if r["ecart"] > 0
    ]
    return {
        "unites_pleines": unites_pleines,
        "ailes_saturees": ailes_saturees,
        "nb_ecarts_non_nuls": len(residents_ecart),
        "residents_ecart": residents_ecart,
    }


def executer(cle, args):
    sc, prep = construire_scenario(cle, args)
    out = solve(scenario=sc)
    out["scenario_cle"] = cle
    out["source_donnees"] = prep["source"]
    out["parametres"] = {
        "scenario_cle": cle,
        "deltas": prep["deltas"],
        "coef_capacite": prep["coef_capacite"],
        "time_limit": prep["time_limit"],
        "taux_max_aile": prep["taux_max_aile"],
        "max_profil5_par_unite": prep["max_profil5_par_unite"],
        "source": prep["source"],
    }
    out["contrat_ecrit"] = prep["nom"] == "base" and out.get("status") in ("optimal", "time_limit")
    if out["contrat_ecrit"]:
        out["heure_ecriture"] = datetime.now().strftime("%H:%M:%S")
    if out.get("resultats"):
        out["tensions"] = construire_tensions(out)
    ajouter_kpi(out)
    out.setdefault("status", "unknown")
    cache_key = (
        cle,
        str(prep["data_in"]),
        tuple(sorted(prep["deltas"].items())),
        prep["taux_max_aile"],
        prep["max_profil5_par_unite"],
        prep["time_limit"],
    )
    _LAST_RUN[cache_key] = out
    return out


# ── Endpoints ─────────────────────────────────────────────────────
@bp.route("/api/module_1/scenarios", methods=["GET"])
def scenarios():
    return jsonify([{"cle": k, "libelle": v} for k, v in SCENARIOS.items()])


@bp.route("/api/module_1/parametres", methods=["GET"])
def parametres():
    df_unites = pd.read_csv(DATA_IN / "unites.csv")
    ailes = sorted(df_unites["aile"].astype(str).str.strip().unique().tolist())
    return jsonify({
        "coef_capacite": {"min": 0.5, "max": 1.5, "defaut": 1.0, "pas": 0.05},
        "time_limit": {"min": 5, "max": 300, "defaut": DEFAUT_TIME_LIMIT, "pas": 5},
        "delta_niveau": {"min": -4, "max": 4, "defaut": 0},
        "taux_max_aile": {"min": 0.5, "max": 1.0, "defaut": 1.0, "pas": 0.05},
        "max_profil5_par_unite": {"min": 1, "max": 10, "defaut": None},
        "ailes": ailes,
    })


@bp.route("/api/module_1/data", methods=["GET"])
def data_apercu():
    cle = request.args.get("scenario", "base")
    try:
        prep = preparer(cle, request.args)
        data_in = prep["data_in"]
        df_res = pd.read_csv(data_in / "residents.csv")
        df_uni = pd.read_csv(data_in / "unites.csv")
        df_comp = pd.read_csv(data_in / "compatibilite.csv")
    except ErreurRequete as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        return jsonify({"status": "error", "message": f"Erreur de lecture : {e}"}), 500

    # Application en mémoire des deltas de niveau aux unités (borné 1..5)
    deltas = prep["deltas"]
    if deltas:
        def appliquer_delta(row):
            aile_u = str(row["aile"]).strip()
            d = deltas.get(aile_u, 0)
            return min(5, max(1, int(row["niveau_securite"]) + d))

        df_uni["niveau_securite"] = df_uni.apply(appliquer_delta, axis=1)

    ids_res = set(df_res["id_resident"].astype(str))
    incomp = df_comp[
        (df_comp["compatible"] == 0)
        & df_comp["id_resident1"].astype(str).isin(ids_res)
        & df_comp["id_resident2"].astype(str).isin(ids_res)
    ]

    resume = {
        "nb_residents": int(len(df_res)),
        "nb_unites": int(len(df_uni)),
        "capacite_totale": int(df_uni["capacite_max"].sum()),
        "nb_besoin_medical": int((df_res["besoins_medicaux"] == 1).sum()),
        "places_medicalisees": int(
            df_uni.loc[df_uni["equipement_medical"] == 1, "capacite_max"].sum()
        ),
        "nb_paires_incompatibles": int(len(incomp)),
    }

    par_niveau = []
    alertes = []

    for p in range(1, 6):
        res_p = int((df_res["profil_securitaire"] == p).sum())
        places_p = int(df_uni.loc[df_uni["niveau_securite"] == p, "capacite_max"].sum())
        res_cumul = int((df_res["profil_securitaire"] >= p).sum())
        places_cumul = int(df_uni.loc[df_uni["niveau_securite"] >= p, "capacite_max"].sum())
        marge = places_cumul - res_cumul
        par_niveau.append({
            "niveau": p,
            "residents": res_p,
            "places": places_p,
            "residents_cumul": res_cumul,
            "places_cumul": places_cumul,
            "marge": marge,
        })

        # Règle a) capacité cumulée par niveau
        if res_cumul > places_cumul:
            alertes.append({
                "gravite": "bloquant",
                "message": (
                    f"Niveau {p} ou plus : {res_cumul} résidents ont besoin d'une unité "
                    f"de ce niveau, mais il n'y a que {places_cumul} places. "
                    "Relevez le niveau de certaines unités ou ajoutez des places."
                ),
            })
        elif res_cumul > 0 and 0 <= marge <= max(2, math.ceil(0.05 * places_cumul)):
            # Règle d) peu de marge
            alertes.append({
                "gravite": "attention",
                "message": f"Niveau {p} ou plus : seulement {marge} place(s) de marge.",
            })

        # Règle b) médical par niveau
        res_med_cumul = int(
            ((df_res["besoins_medicaux"] == 1) & (df_res["profil_securitaire"] >= p)).sum()
        )
        places_med_cumul = int(
            df_uni.loc[
                (df_uni["equipement_medical"] == 1) & (df_uni["niveau_securite"] >= p),
                "capacite_max",
            ].sum()
        )
        if res_med_cumul > places_med_cumul:
            alertes.append({
                "gravite": "bloquant",
                "message": (
                    f"Niveau {p} ou plus (médical) : {res_med_cumul} résidents ont un besoin "
                    f"médical pour {places_med_cumul} places médicalisées disponibles."
                ),
            })

    # Règle c) résidents sans aucune unité possible
    unites_positives = df_uni[df_uni["capacite_max"] > 0]
    sans_unite = []
    for _, r in df_res.iterrows():
        prof = int(r["profil_securitaire"])
        med = int(r["besoins_medicaux"]) == 1
        compatibles = unites_positives[unites_positives["niveau_securite"] >= prof]
        if med:
            compatibles = compatibles[compatibles["equipement_medical"] == 1]
        if compatibles.empty:
            sans_unite.append(str(r["id_resident"]))
    if sans_unite:
        apercu_ids = ", ".join(sans_unite[:10])
        alertes.append({
            "gravite": "bloquant",
            "message": (
                f"{len(sans_unite)} résident(s) n'ont aucune unité compatible "
                f"({apercu_ids}). Ajustez le niveau ou l'équipement médical des unités."
            ),
        })

    # Règle e) incompatibilités
    if resume["nb_paires_incompatibles"] > 0:
        alertes.append({
            "gravite": "info",
            "message": (
                f"{resume['nb_paires_incompatibles']} paires de résidents sont incompatibles. "
                "Leur effet sur la faisabilité ne se vérifie qu'en lançant l'optimisation."
            ),
        })

    par_aile = []
    for aile_nom, groupe in df_uni.groupby("aile"):
        par_aile.append({
            "aile": str(aile_nom),
            "unites": int(len(groupe)),
            "places": int(groupe["capacite_max"].sum()),
            "niveau_min": int(groupe["niveau_securite"].min()),
            "niveau_max": int(groupe["niveau_securite"].max()),
        })
    par_aile.sort(key=lambda x: x["aile"])

    faisable_probable = not any(a["gravite"] == "bloquant" for a in alertes)

    return jsonify({
        "status": "ok",
        "source_donnees": prep["source"],
        "parametres": {
            "scenario_cle": cle,
            "deltas": prep["deltas"],
            "coef_capacite": prep["coef_capacite"],
            "time_limit": prep["time_limit"],
            "source": prep["source"],
        },
        "resume": resume,
        "par_niveau": par_niveau,
        "par_aile": par_aile,
        "diagnostic": {
            "faisable_probable": faisable_probable,
            "alertes": alertes,
        },
    })


@bp.route("/api/module_1/run", methods=["GET"])
def run():
    cle = request.args.get("scenario", "base")
    try:
        return jsonify(executer(cle, request.args))
    except ErreurRequete as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:  # colonne manquante, fichier illisible, erreur Gurobi...
        return jsonify({"status": "error", "message": f"Erreur de résolution : {e}"}), 500


@bp.route("/api/module_1/compare", methods=["GET"])
def compare():
    """Lance base, surpopulation, aile_c, personnalise, renvoie un résumé comparatif."""
    lignes = []
    for cle in ("base", "surpopulation", "aile_c", "personnalise"):
        try:
            out = executer(cle, request.args)
            kpi = out.get("kpi", {})
            occ_ailes = {}
            for u in out.get("occupation") or []:
                a = u["aile"]
                occ_ailes.setdefault(a, [0, 0])
                occ_ailes[a][0] += u["occupation"]
                occ_ailes[a][1] += u["capacite"]
            lignes.append({
                "scenario": cle,
                "libelle": SCENARIOS[cle],
                "status": out["status"],
                "obj": out.get("obj"),
                "nb_residents": out.get("nb_residents"),
                "taux_occupation": kpi.get("taux_occupation"),
                "ecart_max": kpi.get("ecart_max"),
                "nb_ecart_non_nul": kpi.get("nb_ecart_non_nul"),
                "occupation_ailes": {
                    a: f"{v[0]}/{v[1]}" for a, v in sorted(occ_ailes.items())
                },
                "num_vars": out.get("num_vars"),
                "num_constrs": out.get("num_constrs"),
                "temps_s": out.get("temps_s"),
                "message": out.get("message"),
            })
        except Exception as e:
            lignes.append({"scenario": cle, "libelle": SCENARIOS[cle],
                           "status": "error", "message": str(e)})
    return jsonify(lignes)


@bp.route("/api/module_1/explain", methods=["GET"])
def explain():
    id_res = request.args.get("id_resident")
    if not id_res:
        return jsonify({"status": "error", "message": "Paramètre id_resident requis."}), 400
    cle = request.args.get("scenario", "base")
    try:
        prep = preparer(cle, request.args)
        cache_key = (
            cle,
            str(prep["data_in"]),
            tuple(sorted(prep["deltas"].items())),
            prep["taux_max_aile"],
            prep["max_profil5_par_unite"],
        )
        out = _LAST_RUN.get(cache_key) or executer(cle, request.args)
        data_in = prep["data_in"]
        df_res = pd.read_csv(data_in / "residents.csv")
        df_uni = pd.read_csv(data_in / "unites.csv")
        df_comp = pd.read_csv(data_in / "compatibilite.csv")
    except ErreurRequete as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        return jsonify({"status": "error", "message": f"Erreur : {e}"}), 500

    row_res = df_res[df_res["id_resident"].astype(str) == str(id_res)]
    if row_res.empty:
        return jsonify({"status": "error", "message": f"Résident {id_res} introuvable."}), 404
    r_info = row_res.iloc[0]
    np_val = int(r_info["profil_securitaire"])
    med_val = int(r_info["besoins_medicaux"])

    if prep["deltas"]:
        df_uni["niveau_securite"] = df_uni.apply(
            lambda u: min(5, max(1, int(u["niveau_securite"]) + prep["deltas"].get(str(u["aile"]).strip(), 0))),
            axis=1,
        )

    affectation = next(
        (x for x in (out.get("resultats") or []) if str(x["id_resident"]) == str(id_res)),
        None,
    )
    occ_map = {u["id_unite"]: u for u in (out.get("occupation") or [])}
    res_par_unite = {}
    for x in (out.get("resultats") or []):
        res_par_unite.setdefault(x["id_unite"], []).append(str(x["id_resident"]))

    incomp_avec = set()
    for _, c in df_comp[df_comp["compatible"] == 0].iterrows():
        r1, r2 = str(c["id_resident1"]), str(c["id_resident2"])
        if r1 == str(id_res):
            incomp_avec.add(r2)
        elif r2 == str(id_res):
            incomp_avec.add(r1)

    autorisees = []
    refusees = []
    for _, u in df_uni.iterrows():
        uid = u["id_unite"]
        ns = int(u["niveau_securite"])
        em = int(u["equipement_medical"])
        raisons = []
        if np_val > ns:
            raisons.append("profil trop élevé")
        if med_val == 1 and em == 0:
            raisons.append("équipement médical manquant")
        u_occ = occ_map.get(uid)
        if u_occ and u_occ["occupation"] >= u_occ["capacite"] and (not affectation or affectation["id_unite"] != uid):
            raisons.append("unité pleine")
        presents_incomp = [p for p in res_par_unite.get(uid, []) if p in incomp_avec]
        if presents_incomp:
            raisons.append(f"incompatibilité avec {', '.join(presents_incomp[:3])}")

        if not raisons:
            autorisees.append({"id_unite": uid, "aile": u["aile"], "niveau_securite": ns, "ecart": abs(np_val - ns)})
        else:
            refusees.append({"id_unite": uid, "aile": u["aile"], "niveau_securite": ns, "raisons": raisons})

    return jsonify({
        "status": "ok",
        "id_resident": id_res,
        "profil_securitaire": np_val,
        "besoins_medicaux": med_val,
        "unite_affectee": affectation["id_unite"] if affectation else None,
        "niveau_securite_unite": affectation["niveau_securite_unite"] if affectation else None,
        "ecart": affectation["ecart"] if affectation else None,
        "unites_autorisees": autorisees,
        "unites_refusees": refusees,
    })


def lire_table(fichier, cle):
    ext = Path(fichier.filename or "").suffix.lower()
    if ext == ".csv":
        return pd.read_csv(fichier)
    if ext == ".json":
        data = json.load(fichier)
        if isinstance(data, dict):  # {"residents": [...]} ou {"data": [...]}
            data = data.get(cle) or next(iter(data.values()))
        return pd.DataFrame(data)
    if ext in (".xlsx", ".xls"):
        return pd.read_excel(fichier)  # nécessite openpyxl
    raise ErreurRequete(f"Format non supporté pour {cle} : {ext or 'inconnu'} (CSV, JSON, XLSX).")


@bp.route("/api/module_1/upload", methods=["POST"])
def upload():
    fournis = [k for k in FICHIERS if k in request.files]
    if not fournis:
        return jsonify({"status": "error",
                        "message": "Aucun fichier reçu (champs : residents, unites, compatibilite)."}), 400

    upload_id = uuid.uuid4().hex
    dossier = UPLOAD_ROOT / upload_id
    dossier.mkdir(parents=True, exist_ok=True)
    try:
        # Base : copie des données par défaut, puis remplacement par les fichiers fournis
        for nom_fichier in FICHIERS.values():
            shutil.copy(DATA_IN / nom_fichier, dossier / nom_fichier)

        apercu = {}
        for cle in fournis:
            df = lire_table(request.files[cle], cle)
            manquantes = COLONNES_REQUISES[cle] - set(df.columns)
            if manquantes:
                raise ErreurRequete(
                    f"{cle} : colonnes manquantes {sorted(manquantes)}.")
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
