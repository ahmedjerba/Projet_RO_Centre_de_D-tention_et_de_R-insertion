"""
backend/module_3/solver.py
M3 : Nutrition & Restauration (programme linéaire - problème de mélange)

Lit    : data/input/aliments.csv, regimes.csv, residents_regime.csv, periodes.csv
         data/outputs/module_1/residents_affectes.csv   (POP_r, source prioritaire)
         data/outputs/module_6/stocks.csv               (stock par période)
         data/input/produits.csv                        (fallback : stock_initial)
Écrit  : data/outputs/module_3/                          (scénario "base")
         data/outputs/module_3/scenarios/<nom>/          (autres scénarios)

Le module ne fait aucun appel au code des autres modules : tous les échanges
se font par fichiers CSV / JSON.
"""

from __future__ import annotations

import copy
import json
import math
import re
from pathlib import Path

import numpy as np
import pandas as pd
import gurobipy as gp
from gurobipy import GRB

# ──────────────────────────────────────────────────────────────────────
# Chemins absolus : le solver fonctionne quel que soit le répertoire courant
# ──────────────────────────────────────────────────────────────────────
ROOT = Path(__file__).resolve().parents[2]
DATA_IN = ROOT / "data" / "input"
DATA_OUT = ROOT / "data" / "outputs" / "module_3"
AFFECTATIONS_M1 = ROOT / "data" / "outputs" / "module_1" / "residents_affectes.csv"
STOCKS_M6 = ROOT / "data" / "outputs" / "module_6" / "stocks.csv"

# ──────────────────────────────────────────────────────────────────────
# Paramètres du modèle (modifiables ici ou via le dictionnaire de scénario)
# ──────────────────────────────────────────────────────────────────────
REPAS_PAR_JOUR = 3        # nombre de repas servis par jour (matin / soir / nuit)
QMAX_DEFAUT = 0.4         # diversité : kg max d'un aliment par résident et par repas
TIME_LIMIT_DEFAUT = 60.0  # limite de résolution Gurobi (secondes)

COLONNES_ALIMENTS = ("id_aliment", "nom", "cout_par_kg")
COLONNES_REGIMES = ("id_regime", "nom")
COLONNES_PERIODES = ("id_periode",)
COLONNES_STOCKS_M6 = ("id_produit", "periode", "stock_disponible")


# ══════════════════════════════════════════════════════════════════════
# Utilitaires
# ══════════════════════════════════════════════════════════════════════
def _to_float(value, default=None):
    """Convertit une valeur (numpy, pandas, chaîne) en float, ou renvoie default."""
    if value is None:
        return default
    try:
        if pd.isna(value):
            return default
    except (TypeError, ValueError):
        pass
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _to_native(value):
    """Convertit récursivement les types numpy/pandas en types Python natifs."""
    if value is None:
        return None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value)
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, np.ndarray):
        return [_to_native(v) for v in value.tolist()]
    if isinstance(value, (list, tuple)):
        return [_to_native(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _to_native(v) for k, v in value.items()}
    if isinstance(value, (pd.Timestamp,)):
        return str(value)
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, (int, float, str, bool)):
        return value
    return str(value)


def _arrondi(value, ndigits=6):
    """Arrondi un float (ou renvoie None)."""
    if value is None:
        return None
    return round(float(value), ndigits)


def _exiger_colonnes(df, colonnes, fichier):
    """Lève une erreur explicite si une colonne obligatoire manque."""
    manquantes = [c for c in colonnes if c not in df.columns]
    if manquantes:
        raise ValueError(
            f"{fichier} : colonne(s) obligatoire(s) manquante(s) : "
            f"{', '.join(manquantes)}. Colonnes présentes : {', '.join(map(str, df.columns))}"
        )


def _lire_csv(chemin):
    """Lecture CSV robuste (BOM éventuel, identifiants conservés en texte)."""
    return pd.read_csv(chemin, encoding="utf-8-sig")


def _nom_dossier_scenario(nom):
    """Sécurise le nom de scénario utilisé comme nom de dossier."""
    nom = str(nom).strip()
    if nom in ("", ".", "..") or "/" in nom or "\\" in nom:
        raise ValueError(f"Nom de scénario invalide pour un dossier de sortie : {nom!r}")
    return nom


def _dossier_sortie(nom):
    """Dossier de sortie : racine pour "base", sous-dossier sinon."""
    if str(nom).strip() == "base":
        return DATA_OUT
    return DATA_OUT / "scenarios" / _nom_dossier_scenario(nom)


# ══════════════════════════════════════════════════════════════════════
# 1. Chargement et validation des données
# ══════════════════════════════════════════════════════════════════════
def load_data():
    """
    Charge toutes les entrées du module et renvoie un dictionnaire prêt pour
    apply_scenario() / build_model().

    Aucune donnée métier n'est codée en dur : nutriments et bornes sont
    détectés dynamiquement dans les CSV.
    """
    warnings = []

    # ── Aliments ──────────────────────────────────────────────────────
    chemin_aliments = DATA_IN / "aliments.csv"
    if not chemin_aliments.exists():
        raise FileNotFoundError(f"Fichier introuvable : {chemin_aliments}")

    aliments_df = _lire_csv(chemin_aliments)
    aliments_df.columns = [str(c).strip() for c in aliments_df.columns]
    _exiger_colonnes(aliments_df, COLONNES_ALIMENTS, "aliments.csv")

    aliments_df["id_aliment"] = aliments_df["id_aliment"].astype(str).str.strip()
    aliments_df = aliments_df[aliments_df["id_aliment"] != ""].copy()
    if aliments_df.empty:
        raise ValueError("aliments.csv : aucun aliment exploitable (fichier vide).")
    doublons = aliments_df["id_aliment"][aliments_df["id_aliment"].duplicated()]
    if not doublons.empty:
        raise ValueError(
            "aliments.csv : identifiants d'aliment en doublon : "
            + ", ".join(map(str, doublons.unique()))
        )

    couts = pd.to_numeric(aliments_df["cout_par_kg"], errors="coerce")
    if couts.isna().any():
        ids = aliments_df.loc[couts.isna(), "id_aliment"].astype(str).tolist()
        raise ValueError(
            "aliments.csv : coût_par_kg non numérique pour : " + ", ".join(ids)
        )
    if (couts < 0).any():
        ids = aliments_df.loc[couts < 0, "id_aliment"].astype(str).tolist()
        raise ValueError(
            "aliments.csv : coût_par_kg négatif pour : " + ", ".join(ids)
        )
    aliments_df = aliments_df.assign(cout_par_kg=couts)

    # Détection dynamique des colonnes "<nutriment>_par_kg"
    # (cout_par_kg est un paramètre économique, pas un nutriment)
    colonnes_nutriments = {}
    for colonne in aliments_df.columns:
        trouve = re.fullmatch(r"(.+)_par_kg", colonne)
        if trouve:
            nutriment = trouve.group(1).strip()
            if nutriment and nutriment.lower() not in ("cout", "coût", "prix", "price", "cost"):
                colonnes_nutriments[nutriment] = colonne
    if not colonnes_nutriments:
        raise ValueError(
            "aliments.csv : aucune colonne de nutriment au format <nutriment>_par_kg."
        )

    matrice = {}
    for nutriment, colonne in colonnes_nutriments.items():
        valeurs = pd.to_numeric(aliments_df[colonne], errors="coerce")
        if valeurs.isna().any():
            ids = aliments_df.loc[valeurs.isna(), "id_aliment"].astype(str).tolist()
            warnings.append(
                f"aliments.csv : valeur manquante pour {colonne} sur "
                f"{', '.join(ids)} ; valeur 0 utilisée."
            )
        valeurs = valeurs.fillna(0.0)
        if (valeurs < 0).any():
            ids = aliments_df.loc[valeurs < 0, "id_aliment"].astype(str).tolist()
            raise ValueError(
                f"aliments.csv : valeur négative pour {colonne} sur : "
                + ", ".join(ids)
            )
        matrice[nutriment] = {
            str(ident): float(val)
            for ident, val in zip(aliments_df["id_aliment"], valeurs)
        }

    aliments = []
    produit_vers_aliment = {}
    for _, ligne in aliments_df.iterrows():
        ident = str(ligne["id_aliment"]).strip()
        nom = str(ligne["nom"]).strip() if not pd.isna(ligne["nom"]) else ident
        produit = ident
        if "id_produit" in aliments_df.columns:
            valeur_produit = ligne["id_produit"]
            if not pd.isna(valeur_produit) and str(valeur_produit).strip():
                produit = str(valeur_produit).strip()
        vegetarien = 1
        if "vegetarien" in aliments_df.columns and not pd.isna(ligne["vegetarien"]):
            vegetarien = int(ligne["vegetarien"])
        portion_max = None
        if "portion_max_kg" in aliments_df.columns and not pd.isna(ligne["portion_max_kg"]):
            portion_max = float(ligne["portion_max_kg"])
        aliments.append(
            {
                "id_aliment": ident,
                "nom": nom,
                "cout_par_kg": float(ligne["cout_par_kg"]),
                "id_produit": produit,
                "vegetarien": vegetarien,
                "portion_max_kg": portion_max,
            }
        )
        if produit in produit_vers_aliment and produit_vers_aliment[produit] != ident:
            warnings.append(
                f"aliments.csv : id_produit {produit} partagé par plusieurs aliments ; "
                f"le stock sera rattaché à {produit_vers_aliment[produit]}."
            )
        produit_vers_aliment.setdefault(produit, ident)
        # Permet aussi de lire un fichier de stock indexé directement par id_aliment
        produit_vers_aliment.setdefault(ident, ident)

    ids_aliments = [a["id_aliment"] for a in aliments]

    # ── Régimes et bornes nutritionnelles ─────────────────────────────
    chemin_regimes = DATA_IN / "regimes.csv"
    if not chemin_regimes.exists():
        raise FileNotFoundError(f"Fichier introuvable : {chemin_regimes}")

    regimes_df = _lire_csv(chemin_regimes)
    regimes_df.columns = [str(c).strip() for c in regimes_df.columns]
    _exiger_colonnes(regimes_df, COLONNES_REGIMES, "regimes.csv")
    regimes_df["id_regime"] = regimes_df["id_regime"].astype(str).str.strip()
    regimes_df = regimes_df[regimes_df["id_regime"] != ""].copy()
    if regimes_df.empty:
        raise ValueError("regimes.csv : aucun régime exploitable (fichier vide).")
    doublons = regimes_df["id_regime"][regimes_df["id_regime"].duplicated()]
    if not doublons.empty:
        raise ValueError(
            "regimes.csv : identifiants de régime en doublon : "
            + ", ".join(map(str, doublons.unique()))
        )

    bornes = {}
    colonnes_bornes_vues = set()
    for _, ligne in regimes_df.iterrows():
        ident = str(ligne["id_regime"]).strip()
        bornes[ident] = {}
        for colonne in regimes_df.columns:
            trouve = re.fullmatch(r"(.+)_(min|max)", colonne)
            if not trouve:
                continue
            nutriment, sens = trouve.group(1).strip(), trouve.group(2)
            if nutriment not in matrice:
                if colonne not in colonnes_bornes_vues:
                    warnings.append(
                        f"regimes.csv : colonne {colonne} ignorée "
                        f"(nutriment '{nutriment}' absent de aliments.csv)."
                    )
                    colonnes_bornes_vues.add(colonne)
                continue
            valeur = _to_float(ligne[colonne])
            if valeur is None:
                continue
            if valeur < 0:
                raise ValueError(
                    f"regimes.csv : borne négative pour {ident}/{colonne} ({valeur})."
                )
            bornes[ident].setdefault(nutriment, {})[sens] = float(valeur)

    for ident, par_nutriment in bornes.items():
        for nutriment, bornes_n in par_nutriment.items():
            vmin = bornes_n.get("min")
            vmax = bornes_n.get("max")
            if vmin is not None and vmax is not None and vmin > vmax:
                raise ValueError(
                    f"regimes.csv : borne min > borne max pour {ident}/{nutriment} "
                    f"({vmin} > {vmax})."
                )
        if not par_nutriment:
            warnings.append(
                f"regimes.csv : aucun borne nutritionnelle exploitable pour le régime {ident}."
            )

    noms_regimes = {}
    for _, ligne in regimes_df.iterrows():
        ident = str(ligne["id_regime"]).strip()
        nom = str(ligne["nom"]).strip() if not pd.isna(ligne["nom"]) else ident
        noms_regimes[ident] = nom

    # ── Population par régime (POP_r) ────────────────────────────────
    population, source_population = _charger_population(warnings)

    ids_regimes = set(noms_regimes)
    inconnus = sorted({r for r in population if r not in ids_regimes})
    if inconnus:
        warnings.append(
            "Affectations : régime(s) inconnu(s) dans regimes.csv, ignoré(s) : "
            + ", ".join(inconnus)
        )
        for ident in inconnus:
            population.pop(ident, None)

    regimes = []
    for ident in noms_regimes:
        pop = int(population.get(ident, 0))
        if pop <= 0:
            warnings.append(
                f"regimes.csv : le régime {ident} ({noms_regimes[ident]}) n'a aucun "
                "résident affecté ; il est exclu du modèle."
            )
            continue
        regimes.append({"id_regime": ident, "nom": noms_regimes[ident], "pop": pop})

    if not regimes:
        raise ValueError(
            "Aucun régime actif : tous les régimes de regimes.csv ont une population "
            "nulle. Vérifiez residents_affectes.csv (M1) ou residents_regime.csv."
        )

    population_active = {r["id_regime"]: r["pop"] for r in regimes}

    # ── Périodes ──────────────────────────────────────────────────────
    chemin_periodes = DATA_IN / "periodes.csv"
    if not chemin_periodes.exists():
        raise FileNotFoundError(f"Fichier introuvable : {chemin_periodes}")

    periodes_df = _lire_csv(chemin_periodes)
    periodes_df.columns = [str(c).strip() for c in periodes_df.columns]
    _exiger_colonnes(periodes_df, COLONNES_PERIODES, "periodes.csv")
    periodes_df["id_periode"] = periodes_df["id_periode"].astype(str).str.strip()
    periodes_df = periodes_df[periodes_df["id_periode"] != ""].copy()
    if periodes_df.empty:
        raise ValueError("periodes.csv : aucune période exploitable (fichier vide).")
    if periodes_df["id_periode"].duplicated().any():
        doublons = periodes_df.loc[
            periodes_df["id_periode"].duplicated(), "id_periode"
        ].tolist()
        raise ValueError(
            "periodes.csv : identifiants de période en doublon : "
            + ", ".join(map(str, doublons))
        )
    periodes = periodes_df["id_periode"].tolist()
    if "num_jour" in periodes_df.columns:
        jours_demande = [int(j) for j in periodes_df["num_jour"].drop_duplicates().tolist()]
    else:
        jours_demande = list(range(1, max(1, int(math.ceil(len(periodes) / float(REPAS_PAR_JOUR)))) + 1))

    # Nombre de jours de l'horizon (sert au coût total)
    if {"semaine", "jour"}.issubset(periodes_df.columns):
        nb_jours = int(periodes_df[["semaine", "jour"]].drop_duplicates().shape[0])
    elif "jour" in periodes_df.columns:
        nb_jours = int(periodes_df["jour"].drop_duplicates().shape[0])
    else:
        nb_jours = max(1, int(math.ceil(len(periodes) / float(REPAS_PAR_JOUR))))
    nb_jours = max(1, nb_jours)

    # ── Stocks par aliment et par période ─────────────────────────────
    source_stock = str((scenario or {}).get("source_stock", "produits")).strip().lower() if "scenario" in locals() else "produits"
    stocks, source_stocks = _charger_stocks(
        aliments, ids_aliments, produit_vers_aliment, warnings, source_stock=source_stock
    )

    return {
        "aliments": aliments,
        "ids_aliments": ids_aliments,
        "nutriments": list(colonnes_nutriments.keys()),
        "matrice": matrice,
        "regimes": regimes,
        "population": population_active,
        "bornes": {r["id_regime"]: bornes[r["id_regime"]] for r in regimes},
        "periodes": periodes,
        "jours_demande": jours_demande,
        "nb_jours": nb_jours,
        "stocks": stocks,
        "source_stocks": source_stocks,
        "source_population": source_population,
        "warnings": warnings,
    }


def _charger_population(warnings):
    """
    POP_r : utilise data/outputs/module_1/residents_affectes.csv en priorité,
    sinon data/input/residents_regime.csv.
    """
    if AFFECTATIONS_M1.exists():
        try:
            df = _lire_csv(AFFECTATIONS_M1)
            df.columns = [str(c).strip() for c in df.columns]
            if "id_regime" in df.columns:
                series = df["id_regime"].dropna().astype(str).str.strip()
                series = series[series != ""]
                if not series.empty:
                    return series.value_counts().to_dict(), str(AFFECTATIONS_M1)
                warnings.append(
                    f"{AFFECTATIONS_M1} : aucune affectation de régime ; "
                    "utilisation de residents_regime.csv."
                )
            else:
                warnings.append(
                    f"{AFFECTATIONS_M1} : colonne id_regime absente ; "
                    "utilisation de residents_regime.csv."
                )
        except Exception as exc:  # fichier illisible : on bascule sur le fallback
            warnings.append(
                f"Lecture impossible de {AFFECTATIONS_M1} ({exc}) ; "
                "utilisation de residents_regime.csv."
            )
    else:
        warnings.append(
            "residents_affectes.csv (M1) absent ; population calculée depuis "
            "data/input/residents_regime.csv."
        )

    chemin = DATA_IN / "residents_regime.csv"
    if not chemin.exists():
        raise FileNotFoundError(
            f"Fichier introuvable : {chemin} (fallback nécessaire pour POP_r)."
        )
    df = _lire_csv(chemin)
    df.columns = [str(c).strip() for c in df.columns]
    if "id_regime" not in df.columns:
        raise ValueError("residents_regime.csv : colonne obligatoire manquante : id_regime")
    series = df["id_regime"].dropna().astype(str).str.strip()
    series = series[series != ""]
    if series.empty:
        raise ValueError("residents_regime.csv : aucune affectation de régime exploitable.")
    return series.value_counts().to_dict(), str(chemin)


def _charger_stocks(aliments, ids_aliments, produit_vers_aliment, warnings, source_stock="produits"):
    """
    Stock_f par période.

    Priorité : data/outputs/module_6/stocks.csv.
    Fallback : data/input/produits.csv (stock_initial).
    Sinon    : aucune contrainte de stock (warning).

    Remarque : q[f,r] étant identique à chaque repas, la demande d'un aliment est
    la même à toutes les périodes. Satisfaire C4 pour tout t équivaut donc à la
    contrainte la plus restrictive, c'est-à-dire au stock minimal sur l'horizon.
    On conserve donc min_t Stock_ft par aliment.
    """
    stocks = {}
    produit_vers_aliment = dict(produit_vers_aliment)

    # Lecture éventuelle du fallback produits.csv (utile aussi pour les trous)
    stock_initial = {}
    chemin_produits = DATA_IN / "produits.csv"
    if chemin_produits.exists():
        try:
            produits_df = _lire_csv(chemin_produits)
            produits_df.columns = [str(c).strip() for c in produits_df.columns]
            if "id_produit" in produits_df.columns and "stock_initial" in produits_df.columns:
                produits_df["id_produit"] = produits_df["id_produit"].astype(str).str.strip()
                valeurs = pd.to_numeric(produits_df["stock_initial"], errors="coerce")
                for produit, valeur in zip(produits_df["id_produit"], valeurs):
                    if pd.isna(valeur):
                        continue
                    if float(valeur) < 0:
                        warnings.append(
                            f"produits.csv : stock_initial négatif pour {produit} ; "
                            "valeur ignorée."
                        )
                        continue
                    stock_initial[str(produit)] = float(valeur)
            else:
                warnings.append(
                    "produits.csv : colonnes id_produit / stock_initial absentes ; "
                    "fallback de stock indisponible."
                )
        except Exception as exc:
            warnings.append(f"Lecture impossible de {chemin_produits} ({exc}).")

    # 1) Source optionnelle : stocks du module 6 (uniquement si source_stock == "stocks_m6")
    if source_stock == "stocks_m6" and STOCKS_M6.exists():
        try:
            stocks_df = _lire_csv(STOCKS_M6)
            stocks_df.columns = [str(c).strip() for c in stocks_df.columns]
            manquantes = [c for c in COLONNES_STOCKS_M6 if c not in stocks_df.columns]
            if manquantes:
                warnings.append(
                    f"{STOCKS_M6} : colonne(s) manquante(s) "
                    f"({', '.join(manquantes)}) ; fallback sur produits.csv."
                )
            elif stocks_df.empty:
                warnings.append(
                    f"{STOCKS_M6} : fichier vide ; fallback sur produits.csv."
                )
            else:
                stocks_df["id_produit"] = (
                    stocks_df["id_produit"].astype(str).str.strip()
                )
                valeurs = pd.to_numeric(stocks_df["stock_disponible"], errors="coerce")
                if valeurs.isna().any():
                    lignes = stocks_df.loc[valeurs.isna()].head(10)
                    detail = ", ".join(
                        f"{r['id_produit']}/{r['periode']}" for _, r in lignes.iterrows()
                    )
                    raise ValueError(
                        f"{STOCKS_M6} : stock_disponible non numérique "
                        f"({detail}{'...' if len(stocks_df) > 10 else ''})."
                    )
                if (valeurs < 0).any():
                    raise ValueError(
                        f"{STOCKS_M6} : stock_disponible négatif pour au moins "
                        "un produit/période."
                    )
                stocks_df = stocks_df.assign(stock_disponible=valeurs)

                inconnus = sorted(
                    set(stocks_df["id_produit"]) - set(produit_vers_aliment)
                )
                if inconnus:
                    warnings.append(
                        f"{STOCKS_M6} : produit(s) sans aliment correspondant, "
                        f"ignoré(s) : {', '.join(inconnus)}."
                    )

                # min sur toutes les périodes renseignées = contrainte C4 la plus forte
                agregat = stocks_df.groupby("id_produit")["stock_disponible"].min()
                for produit, valeur in agregat.items():
                    aliment = produit_vers_aliment.get(str(produit))
                    if aliment is not None:
                        stocks[aliment] = float(valeur)

                sans_stock = [f for f in ids_aliments if f not in stocks]
                if sans_stock and stocks:
                    warnings.append(
                        f"{STOCKS_M6} : aucun stock renseigné pour "
                        f"{', '.join(sans_stock)} ; aucune contrainte C4 pour ces aliments."
                    )

                if stocks:
                    return stocks, str(STOCKS_M6)
                warnings.append(
                    f"{STOCKS_M6} : aucun produit rattachable aux aliments ; "
                    "fallback sur produits.csv."
                )
        except ValueError:
            raise
        except Exception as exc:
            warnings.append(
                f"Lecture impossible de {STOCKS_M6} ({exc}) ; fallback sur produits.csv."
            )

    # 2) Fallback : stock_initial de produits.csv, supposé disponible à chaque période
    if stock_initial:
        for aliment in ids_aliments:
            produit = None
            for a in aliments:
                if a["id_aliment"] == aliment:
                    produit = a["id_produit"]
                    break
            if produit is None:
                continue
            if produit in stock_initial:
                stocks[aliment] = float(stock_initial[produit])
            elif aliment in stock_initial:
                stocks[aliment] = float(stock_initial[aliment])
        if stocks:
            sans_stock = [f for f in ids_aliments if f not in stocks]
            if sans_stock:
                warnings.append(
                    "produits.csv : aucun stock_initial pour "
                    f"{', '.join(sans_stock)} ; aucune contrainte C4 pour ces aliments."
                )
            warnings.append(
                "Stocks : data/outputs/module_6/stocks.csv absent ; stock_initial de "
                "produits.csv utilisé et supposé disponible à chaque période."
            )
            return stocks, str(DATA_IN / "produits.csv")

    # 3) Aucune donnée de stock : pas de contrainte C4
    warnings.append(
        "Stocks : aucune donnée exploitable (M6/stocks.csv ou produits.csv) ; "
        "aucune contrainte de stock n'est appliquée."
    )
    return {}, None


# ══════════════════════════════════════════════════════════════════════
# 2. Application des scénarios (prix, ruptures, diversité)
# ══════════════════════════════════════════════════════════════════════
def apply_scenario(donnees, scenario):
    """
    Applique un scénario à une copie des données.

    scenario (dict) :
      - nom          : "base" | "S1" | "S2" | autre
      - facteur_prix : multiplie tous les coûts (défaut 1.0)
      - rupture      : liste d'id_aliment à stock 0 ; "auto3" est résolu dans solve()
      - qmax         : borne de diversité (kg / résident / repas)
      - time_limit   : limite Gurobi en secondes
    """
    donnees = copy.deepcopy(donnees)
    scenario = dict(scenario or {})

    nom = str(scenario.get("nom", "base") or "base").strip()
    facteur_prix = _to_float(scenario.get("facteur_prix"), 1.0)
    qmax = _to_float(scenario.get("qmax"), QMAX_DEFAUT)
    time_limit = _to_float(scenario.get("time_limit"), TIME_LIMIT_DEFAUT)

    if facteur_prix is None or facteur_prix <= 0:
        raise ValueError(f"facteur_prix invalide : {scenario.get('facteur_prix')!r} (doit être > 0).")
    if qmax is None or qmax <= 0:
        raise ValueError(f"qmax invalide : {scenario.get('qmax')!r} (doit être > 0).")
    if time_limit is None or time_limit <= 0:
        raise ValueError(f"time_limit invalide : {scenario.get('time_limit')!r} (doit être > 0).")

    rupture_brute = scenario.get("rupture")
    if rupture_brute is None:
        rupture_brute = []
    if isinstance(rupture_brute, str):
        if rupture_brute.strip().lower() == "auto3":
            raise ValueError(
                "La rupture 'auto3' doit être résolue par solve() avant apply_scenario()."
            )
        rupture_brute = [rupture_brute]
    if not isinstance(rupture_brute, (list, tuple, set)):
        raise ValueError(f"rupture invalide : {rupture_brute!r} (liste d'id_aliment attendue).")
    rupture = [str(x).strip() for x in rupture_brute if str(x).strip()]

    ids_aliments = set(donnees["ids_aliments"])
    inconnus = [f for f in rupture if f not in ids_aliments]
    if inconnus:
        donnees["warnings"].append(
            "Scénario : aliment(s) de rupture inconnu(s), ignoré(s) : "
            + ", ".join(sorted(set(inconnus)))
        )
    rupture = sorted({f for f in rupture if f in ids_aliments})

    # Prix effectif et aliments interdits (ub = 0 en plus du stock nul)
    interdits = set(rupture)
    for aliment in donnees["aliments"]:
        aliment["cout_effectif"] = float(aliment["cout_par_kg"]) * float(facteur_prix)
        aliment["utilisable"] = aliment["id_aliment"] not in interdits

    # Une rupture force le stock à 0 (et donc q = 0)
    for aliment in rupture:
        donnees["stocks"][aliment] = 0.0

    scenario_effectif = {
        "nom": nom,
        "facteur_prix": float(facteur_prix),
        "rupture": rupture,
        "qmax": float(qmax),
        "time_limit": float(time_limit),
    }
    donnees["scenario"] = scenario_effectif
    if rupture:
        donnees["warnings"].append(
            "Scénario : rupture de stock forcée pour : " + ", ".join(rupture)
        )
    return donnees


# ══════════════════════════════════════════════════════════════════════
# 3. Construction et résolution du modèle
# ══════════════════════════════════════════════════════════════════════
def build_model(donnees):
    """
    Construit le PL de mélange.

    Variable q[f,r] : kg de l'aliment f par résident du régime r et par repas.
    Objectif       : min Σ_r POP_r · Σ_f C_f · q[f,r]   (coût par repas).
    """
    scenario = donnees["scenario"]
    aliments = donnees["aliments"]
    regimes = donnees["regimes"]
    nutriments = donnees["nutriments"]
    matrice = donnees["matrice"]
    bornes = donnees["bornes"]
    population = donnees["population"]
    stocks = donnees["stocks"]

    F = [a["id_aliment"] for a in aliments]
    R = [r["id_regime"] for r in regimes]
    cout = {a["id_aliment"]: float(a["cout_effectif"]) for a in aliments}
    utilisable = {a["id_aliment"]: bool(a["utilisable"]) for a in aliments}
    qmax = float(scenario.get("qmax", QMAX_DEFAUT))
    time_limit = float(scenario.get("time_limit", TIME_LIMIT_DEFAUT))

    modele = gp.Model("M3_Nutrition_Restauration")
    modele.Params.OutputFlag = 0
    modele.Params.TimeLimit = time_limit
    modele.Params.DualReductions = 0  # distingue INFEASIBLE de INF_OR_UNBD

    # C3 : q >= 0 et borne de diversité q[f,r] <= min(Qmax_f, portion_max_kg[f])
    # et q[f,r] = 0 si le régime r est végétarien et vegetarien[f] == 0
    vegetarien_map = {a["id_aliment"]: int(a.get("vegetarien", 1)) for a in aliments}
    portion_max_map = {a["id_aliment"]: a.get("portion_max_kg") for a in aliments}
    regimes_vege = {
        r for r in R
        if "veg" in str(r).lower() or "vég" in str(r).lower()
    }
    q = {}
    for f in F:
        borne_f = qmax
        if portion_max_map.get(f) is not None:
            borne_f = min(qmax, float(portion_max_map[f]))
        borne_sup = borne_f if utilisable[f] else 0.0
        for r in R:
            ub_fr = 0.0 if (r in regimes_vege and vegetarien_map.get(f, 1) == 0) else borne_sup
            q[f, r] = modele.addVar(
                lb=0.0,
                ub=ub_fr,
                name=f"q_{f}_{r}",
            )

    # Objectif : coût par repas, pondéré par la population de chaque régime
    modele.setObjective(
        gp.quicksum(
            float(population[r]) * cout[f] * q[f, r]
            for r in R
            for f in F
        ),
        GRB.MINIMIZE,
    )

    # C1 / C2 : bornes nutritionnelles journalières, ramenées au repas
    for r in R:
        for nutriment in nutriments:
            bornes_n = bornes.get(r, {}).get(nutriment, {})
            vmin = bornes_n.get("min")
            vmax = bornes_n.get("max")
            if vmin is not None:
                modele.addConstr(
                    gp.quicksum(matrice[nutriment][f] * q[f, r] for f in F)
                    >= float(vmin) / REPAS_PAR_JOUR,
                    name=f"C1_min_{r}_{nutriment}",
                )
            if vmax is not None:
                modele.addConstr(
                    gp.quicksum(matrice[nutriment][f] * q[f, r] for f in F)
                    <= float(vmax) / REPAS_PAR_JOUR,
                    name=f"C2_max_{r}_{nutriment}",
                )

    # C4 : stock par jour. REPAS_PAR_JOUR * Σ_r POP_r * q[f,r] <= Stock_f.
    for f in F:
        if f in stocks and stocks[f] is not None:
            modele.addConstr(
                REPAS_PAR_JOUR * gp.quicksum(float(population[r]) * q[f, r] for r in R)
                <= float(stocks[f]),
                name=f"C4_stock_{f}",
            )

    modele._q = q
    modele._F = F
    modele._R = R
    modele.update()
    return modele


# ══════════════════════════════════════════════════════════════════════
# 4. Extraction des résultats
# ══════════════════════════════════════════════════════════════════════
def _resultat_vide(status, scenario, warnings, iis=None, message=""):
    """Structure de retour uniforme lorsqu'aucune solution n'est exploitable."""
    return {
        "status": status,
        "obj": None,
        "cout_journalier": None,
        "cout_total": None,
        "scenario": _to_native(scenario),
        "plan_repas": [],
        "cout_par_regime": [],
        "demande_alimentaire": [],
        "apports": [],
        "stock_utilisation": [],
        "warnings": [_to_native(w) for w in warnings],
        "iis": [_to_native(c) for c in (iis or [])],
        "message": message,
    }


def extract_results(modele, donnees):
    """Transforme la solution Gurobi en dictionnaire JSON-sérialisable."""
    warnings = list(donnees["warnings"])
    scenario = donnees["scenario"]

    # ── Statuts ───────────────────────────────────────────────────────
    if modele.Status in (GRB.INFEASIBLE, GRB.INF_OR_UNBD):
        iis = []
        try:
            modele.computeIIS()
            iis = [c.ConstrName for c in modele.getConstrs() if c.IISConstr]
        except Exception as exc:
            warnings.append(f"computeIIS indisponible : {exc}")
        if any(str(c).startswith("C4_stock") for c in iis):
            message = "Rupture de stock incompatible avec les besoins nutritionnels."
        else:
            message = (
                "Modèle infaisable : les bornes nutritionnelles ne peuvent pas être "
                "satisfaites avec les aliments et stocks disponibles."
            )
        warnings.append(message)
        return _resultat_vide("infeasible", scenario, warnings, iis=iis[:100], message=message)

    if modele.SolCount == 0:
        message = "Aucune solution trouvée dans le délai imparti (time limit)."
        warnings.append(message)
        return _resultat_vide("time_limit", scenario, warnings, message=message)

    statut = "optimal" if modele.Status == GRB.OPTIMAL else "time_limit"
    if statut == "time_limit":
        warnings.append(
            f"Limite de temps ({modele.Params.TimeLimit:.0f} s) atteinte : "
            "meilleure solution disponible renvoyée."
        )
    if modele.Status not in (GRB.OPTIMAL, GRB.TIME_LIMIT):
        warnings.append(f"Statut Gurobi particulier : {modele.Status}.")

    q = modele._q
    F = modele._F
    R = modele._R
    aliments = donnees["aliments"]
    par_aliment = {a["id_aliment"]: a for a in aliments}
    regimes = donnees["regimes"]
    par_regime = {r["id_regime"]: r for r in regimes}
    population = donnees["population"]
    matrice = donnees["matrice"]
    nutriments = donnees["nutriments"]
    bornes = donnees["bornes"]

    valeur = {}
    for f in F:
        for r in R:
            v = float(q[f, r].X)
            valeur[f, r] = max(0.0, v)

    # ── Plan de repas et coût par régime ─────────────────────────────
    plan_repas = []
    cout_par_regime = []
    for r in R:
        cout_regime = 0.0
        for f in F:
            quantite = valeur[f, r]
            cout_aliment = par_aliment[f]["cout_effectif"] * quantite
            cout_regime += float(population[r]) * cout_aliment
            if quantite > 1e-9:
                plan_repas.append(
                    {
                        "id_regime": r,
                        "id_aliment": f,
                        "nom": par_aliment[f]["nom"],
                        "quantite_kg_par_repas": _arrondi(quantite),
                        "cout_par_repas": _arrondi(cout_aliment),
                    }
                )
        cout_par_regime.append(
            {
                "id_regime": r,
                "nom": par_regime[r]["nom"],
                "pop": int(population[r]),
                "cout": _arrondi(cout_regime),
            }
        )

    # ── Demande alimentaire par jour (contrat M3 -> M6 : periode 1..7, kg/jour) ──
    # q étant par repas, la consommation journalière vaut usage * REPAS_PAR_JOUR.
    demande_alimentaire = []
    usage_par_aliment = {}
    jours_demande = donnees.get("jours_demande") or list(
        range(1, int(donnees["nb_jours"]) + 1)
    )
    for a in aliments:
        f = a["id_aliment"]
        usage = sum(float(population[r]) * valeur[f, r] for r in R)
        usage_par_aliment[f] = usage
        usage_jour = usage * REPAS_PAR_JOUR
        for jour in jours_demande:
            demande_alimentaire.append(
                {
                    "id_produit": a["id_produit"],
                    "periode": int(jour),
                    "quantite_demandee": _arrondi(usage_jour),
                }
            )

    # ── Apports nutritionnels journaliers et conformité ───────────────
    apports = []
    for r in R:
        for nutriment in nutriments:
            apport = (
                sum(matrice[nutriment][f] * valeur[f, r] for f in F)
                * REPAS_PAR_JOUR
            )
            bornes_n = bornes.get(r, {}).get(nutriment, {})
            vmin = bornes_n.get("min")
            vmax = bornes_n.get("max")
            apports.append(
                {
                    "id_regime": r,
                    "nutriment": nutriment,
                    "apport": _arrondi(apport),
                    "borne_min": _arrondi(vmin),
                    "borne_max": _arrondi(vmax),
                }
            )
            if vmin is not None and apport < float(vmin) - 1e-6 * max(1.0, abs(float(vmin))):
                warnings.append(
                    f"Conformité : {r}/{nutriment} = {apport:.4f} < borne min {vmin}."
                )
            if vmax is not None and apport > float(vmax) + 1e-6 * max(1.0, abs(float(vmax))):
                warnings.append(
                    f"Conformité : {r}/{nutriment} = {apport:.4f} > borne max {vmax}."
                )

    # ── Utilisation des stocks (par période) ─────────────────────────
    stock_utilisation = []
    for a in aliments:
        f = a["id_aliment"]
        stock = donnees["stocks"].get(f)
        stock_utilisation.append(
            {
                "id_aliment": f,
                "utilise": _arrondi(usage_par_aliment[f]),
                "stock": _arrondi(stock) if stock is not None else None,
            }
        )

    obj = float(modele.ObjVal)
    cout_journalier = obj * REPAS_PAR_JOUR
    cout_total = cout_journalier * int(donnees["nb_jours"])

    return _to_native(
        {
            "status": statut,
            "obj": _arrondi(obj),
            "cout_journalier": _arrondi(cout_journalier),
            "cout_total": _arrondi(cout_total),
            "scenario": scenario,
            "plan_repas": plan_repas,
            "cout_par_regime": cout_par_regime,
            "demande_alimentaire": demande_alimentaire,
            "apports": apports,
            "stock_utilisation": stock_utilisation,
            "warnings": warnings,
            "iis": [],
        }
    )


# ══════════════════════════════════════════════════════════════════════
# 5. Export des fichiers de sortie
# ══════════════════════════════════════════════════════════════════════
def export_results(resultat, donnees):
    """Écrit les 4 fichiers de sortie (base ou scénario)."""
    dossier = _dossier_sortie(donnees["scenario"]["nom"])
    dossier.mkdir(parents=True, exist_ok=True)

    # 1) Demande alimentaire par période
    pd.DataFrame(
        resultat["demande_alimentaire"],
        columns=["id_produit", "periode", "quantite_demandee"],
    ).to_csv(
        dossier / "demande_alimentaire.csv",
        index=False,
        encoding="utf-8",
        float_format="%.6f",
    )

    # 2) Coût total sur l'horizon (format exact attendu par l'agrégateur)
    with open(dossier / "cout_total.json", "w", encoding="utf-8") as fichier:
        json.dump(
            {
                "module": 3,
                "departement": "RES",
                "cout_total": _arrondi(resultat["cout_total"]),
            },
            fichier,
            ensure_ascii=False,
        )

    # 3) Plan de repas
    pd.DataFrame(
        resultat["plan_repas"],
        columns=[
            "id_regime",
            "id_aliment",
            "nom",
            "quantite_kg_par_repas",
            "cout_par_repas",
        ],
    ).to_csv(
        dossier / "plan_repas.csv",
        index=False,
        encoding="utf-8",
        float_format="%.6f",
    )

    # 4) Apports nutritionnels et bornes (vérification de conformité)
    pd.DataFrame(
        resultat["apports"],
        columns=["id_regime", "nutriment", "apport", "borne_min", "borne_max"],
    ).to_csv(
        dossier / "apports_nutritionnels.csv",
        index=False,
        encoding="utf-8",
        float_format="%.6f",
    )


# ══════════════════════════════════════════════════════════════════════
# 6. Orchestration
# ══════════════════════════════════════════════════════════════════════
def _resoudre(donnees, scenario, export):
    """Applique le scénario, construit et résout le modèle, extrait/exporte."""
    donnees_scenario = apply_scenario(donnees, scenario)
    modele = build_model(donnees_scenario)
    modele.optimize()
    resultat = extract_results(modele, donnees_scenario)
    if export and resultat["status"] in ("optimal", "time_limit") and resultat["plan_repas"]:
        export_results(resultat, donnees_scenario)
    return resultat


def solve(scenario=None):
    """
    Point d'entrée appelé par l'API Flask.

    scenario (dict, optionnel) :
      nom          : "base" (défaut) | "S1" | "S2" | autre
      facteur_prix : 1.0 par défaut ; S1 = 1.3 (+30 %)
      rupture      : liste d'id_aliment ou "auto3" (3 aliments les plus utilisés
                     dans la solution de base)
      qmax         : borne de diversité (défaut 0.4 kg)
      time_limit   : limite Gurobi (défaut 60 s)

    Retourne un dictionnaire JSON-sérialisable.
    """
    scenario = dict(scenario or {})

    # Nom par défaut : évite d'écraser les sorties "base" avec un scénario modifié
    if not str(scenario.get("nom", "") or "").strip():
        rupture_init = scenario.get("rupture")
        prix_init = _to_float(scenario.get("facteur_prix"), 1.0)
        if rupture_init:
            scenario["nom"] = "S2"
        elif prix_init is not None and abs(prix_init - 1.0) > 1e-12:
            scenario["nom"] = "S1"
        else:
            scenario["nom"] = "base"

    # Rupture automatique : résoudre d'abord la base pour identifier les 3 aliments
    rupture = scenario.get("rupture")
    if isinstance(rupture, str) and rupture.strip().lower() == "auto3":
        donnees_base = load_data()
        base = _resoudre(donnees_base, {"nom": "base"}, export=False)
        if base["status"] not in ("optimal", "time_limit") or not base["plan_repas"]:
            message = (
                "Impossible de déterminer 'auto3' : le scénario de base n'a pas "
                "fourni de solution exploitable."
            )
            avertissements = list(base.get("warnings", [])) + [message]
            scenario_aff = {
                "nom": scenario.get("nom", "S2"),
                "facteur_prix": _to_float(scenario.get("facteur_prix"), 1.0),
                "rupture": "auto3",
                "qmax": _to_float(scenario.get("qmax"), QMAX_DEFAUT),
            }
            return _resultat_vide(
                base["status"], scenario_aff, avertissements,
                iis=base.get("iis", []), message=message,
            )

        utilises = [
            s
            for s in base["stock_utilisation"]
            if _to_float(s.get("utilise"), 0.0) and float(s["utilise"]) > 1e-9
        ]
        utilises.sort(key=lambda s: float(s["utilise"]), reverse=True)
        top3 = [s["id_aliment"] for s in utilises[:3]]
        if not top3:
            message = "Impossible de déterminer 'auto3' : aucun aliment utilisé en base."
            return _resultat_vide(
                "infeasible", {"nom": scenario.get("nom", "S2")},
                list(base.get("warnings", [])) + [message], message=message,
            )
        scenario["rupture"] = top3

    donnees = load_data()
    resultat = _resoudre(donnees, scenario, export=True)

    # Traçabilité de la rupture automatique dans les avertissements
    if isinstance(rupture, str) and rupture.strip().lower() == "auto3":
        resultat["warnings"].insert(
            0,
            "Rupture automatique : 3 aliments les plus utilisés en base = "
            + ", ".join(resultat["scenario"].get("rupture", []))
        )
    return resultat


# ══════════════════════════════════════════════════════════════════════
# Compatibilité avec l'ancien point d'entrée (backend/app.py)
# ══════════════════════════════════════════════════════════════════════
def print_csv():
    """Affiche residents.csv (utilitaire de test historique)."""
    chemin = DATA_IN / "residents.csv"
    print(pd.read_csv(chemin, encoding="utf-8-sig").to_string(index=False))


# ══════════════════════════════════════════════════════════════════════
# Test manuel
# ══════════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    resultat = solve({"nom": "base"})
    print("=" * 68)
    print("MODULE 3 - NUTRITION & RESTAURATION")
    print("=" * 68)
    print(f"Statut               : {resultat['status']}")
    print(f"Scénario             : {resultat['scenario']}")
    if resultat["obj"] is not None:
        print(f"Coût par repas       : {resultat['obj']:.2f}")
        print(f"Coût journalier      : {resultat['cout_journalier']:.2f}")
        print(f"Coût total (horizon) : {resultat['cout_total']:.2f}")
        print(f"Lignes plan de repas : {len(resultat['plan_repas'])}")
        print(f"Demandes (périodes)  : {len(resultat['demande_alimentaire'])}")
        print("\nCoût par régime :")
        for ligne in resultat["cout_par_regime"]:
            print(
                f"  {ligne['id_regime']:<6} {ligne['nom']:<14} "
                f"pop={ligne['pop']:>3}  coût/repas={ligne['cout']:.2f}"
            )
    if resultat["warnings"]:
        print("\nAvertissements :")
        for avertissement in resultat["warnings"]:
            print(f"  - {avertissement}")
    if resultat["iis"]:
        print("\nContraintes de l'IIS :")
        for contrainte in resultat["iis"]:
            print(f"  - {contrainte}")
    print("=" * 68)
