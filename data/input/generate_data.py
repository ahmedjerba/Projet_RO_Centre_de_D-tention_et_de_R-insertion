#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
generate_data.py : générateur UNIQUE des données du projet RO
Centre de Détention et Réinsertion Sociale (CDRS)

Usage (depuis la racine du dépôt) :
    python data/input/generate_data.py                  # base : 100 résidents
    python data/input/generate_data.py --residents 120  # scénario M1 « +20 % »
    python data/input/generate_data.py --out /tmp/test  # écrire ailleurs

Principes
---------
* Aucune dépendance externe (bibliothèque standard uniquement).
* Reproductible : seed fixe. Chaque module a son propre sous-générateur
  (seed + étiquette), donc modifier un module ne change pas les autres.
* Population emboîtée : avec --residents 120, les 100 premiers résidents
  (et leurs incompatibilités) sont IDENTIQUES à la base ; seuls 20 s'ajoutent.
* Cohérence : residents.csv est généré en premier ; M3, M4 et M7 réutilisent
  les mêmes id_resident.
* Faisabilité par construction + validation (fonction valider_donnees()).
* TAILLE DES MODÈLES : les volumes sont dimensionnés pour que CHAQUE modèle Gurobi
  (8 modules, scénarios du guide inclus) reste sous la limite de la licence d'essai
  (pip install gurobipy : 2000 variables ET 2000 contraintes linéaires). La
  validation affiche le pire cas de chaque module et refuse toute configuration
  dépassant 1800 (marge de 10 %). Les hypothèses d'écriture des modèles sont
  décrites dans la section « TAILLE DES MODÈLES GUROBI » ci-dessous : en
  particulier, ne créer que les variables possibles (M1, M2, M6) au lieu de
  créer toutes les variables puis de les fixer à 0 (elles seraient comptées).
* Si vous modifiez CONFIG (nombre de résidents, d'agents, de transferts...),
  relancez le script : la validation signale tout dépassement.

Organisation : une fonction par module
    generer_m1 : residents, unites, compatibilite
    generer_m2 : agents, equipes, ailes, periodes
    generer_m3 : aliments, regimes, residents_regime
    generer_m4 : ateliers, aile_atelier
    generer_m5 : points_surveillance, distances_internes, ailes_priorite
    generer_m6 : produits, fournisseurs, demande_prevue (amorçage)
    generer_m7 : vehicules, destinations, distances_externes, transferts
    generer_m8 : budget, couts_modules, contraintes_budget

Conventions des fichiers
------------------------
* Encodage UTF-8, séparateur « , », en-tête sur la première ligne.
* compatibilite.csv ne liste que les paires INCOMPATIBLES (compatible = 0).
  Toute paire absente est compatible (COMP_ik = 1).
* Les listes multi-valeurs (agents.disponibilite) utilisent « ; » comme séparateur.
* Les quantités alimentaires sont en kg PAR RÉSIDENT ET PAR JOUR (M3).
* « periode » (M3/M6) = numéro de jour 1..7, voir periodes.csv (num_jour).
"""

import argparse
import csv
import math
import os
import random
import sys
from datetime import date, timedelta

# ════════════════════════════════════════════════════════════════════
# CONFIGURATION CENTRALE (modifier ici, rien n'est codé en dur ailleurs)
# ════════════════════════════════════════════════════════════════════
CONFIG = {
    "seed": 42,
    "n_residents": 100,            # base ; scénario +20 % = 120 (--residents 120)
    "n_reference": 100,            # dimensionnement physique du centre
    "marge_capacite": 1.10,        # capacité >= 1.10 x (1.2 x n_reference)
    "date_reference": date(2026, 12, 1),   # « aujourd'hui » des données
    "debut_semaine": date(2026, 12, 7),    # lundi de la semaine planifiée
    "nb_agents": 22,
    "nb_transferts": 20,
    "budget_total": 88000.0,       # budget hebdomadaire total (M8)
    "part_max_securite": 0.45,     # plafond réglementaire (M8, C4)
    # Rivalités entre factions (M1, C5)
    "nb_factions": 6,
    "proba_faction": 0.27,
    "nb_paires_factions_rivales": 3,
    "proba_conflit_individuel": 0.10,
    # Limite de la licence Gurobi d'essai (pip install gurobipy)
    "limite_gurobi": 2000,         # 2000 variables ET 2000 contraintes linéaires
    "seuil_securite": 1800,        # on exige <= 1800 (marge de 10 %) pour tout module
}

JOURS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]
VACATIONS = ["matin", "soir", "nuit"]
AILES = ["A", "B", "C"]

# ════════════════════════════════════════════════════════════════════
# OUTILS
# ════════════════════════════════════════════════════════════════════
FICHIERS_ECRITS = []


def rng_pour(cfg, etiquette):
    """Générateur aléatoire indépendant par étiquette (reproductible)."""
    return random.Random(f"{cfg['seed']}:{etiquette}")


def choix_pondere(rng, valeurs, poids):
    return rng.choices(valeurs, weights=poids, k=1)[0]


def ecrire_csv(out_dir, nom, colonnes, lignes):
    os.makedirs(out_dir, exist_ok=True)
    chemin = os.path.join(out_dir, nom)
    with open(chemin, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=colonnes, lineterminator="\n")
        w.writeheader()
        for ligne in lignes:
            w.writerow({c: ligne[c] for c in colonnes})
    FICHIERS_ECRITS.append((nom, len(lignes)))
    return lignes


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def hhmm(minutes):
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


# ════════════════════════════════════════════════════════════════════
# M1 : AFFECTATION RÉSIDENTS → UNITÉS (PLNE)
# ════════════════════════════════════════════════════════════════════
# Plan physique du centre : (niveau_securite, nombre d'unités) par aile.
# NB : l'aile B contient 2 unités de niveau 5 (quartier d'isolement) pour que le
# scénario M1 « niveau de sécurité de l'aile C réduit d'un cran » reste faisable.
PLAN_UNITES = {
    "A": [(1, 2), (2, 2), (3, 3)],     # aile ouverte       :  7 unités
    "B": [(3, 2), (4, 2), (5, 2)],     # aile intermédiaire :  6 unités
    "C": [(4, 2), (5, 4)],             # aile haute sécurité:  6 unités
}
NB_UNITES_MEDICALISEES = {"A": 2, "B": 2, "C": 2}


def _poids_profil(age):
    """Distribution du profil sécuritaire (1..5) selon l'âge."""
    if age < 25:
        return [6, 20, 34, 24, 16]
    if age > 55:
        return [22, 33, 32, 10, 3]
    return [9, 25, 36, 21, 9]


def _duree_peine(rng, profil):
    bornes = {1: (3, 18), 2: (6, 36), 3: (12, 72), 4: (36, 144), 5: (84, 240)}
    lo, hi = bornes[profil]
    return int(round(rng.triangular(lo, hi, lo + (hi - lo) * 0.3)))


def _ajouter_mois(d, mois):
    """d - mois (mois entiers), en bornant le jour à 28 pour rester valide."""
    total = d.year * 12 + (d.month - 1) - mois
    return date(total // 12, total % 12 + 1, min(d.day, 28))


def generer_residents(cfg):
    n = cfg["n_residents"]
    ref = cfg["date_reference"]
    lignes = []
    for i in range(1, n + 1):
        rng = rng_pour(cfg, f"resident:{i}")     # emboîtement garanti
        age = int(round(rng.triangular(18, 72, 30)))
        profil = choix_pondere(rng, [1, 2, 3, 4, 5], _poids_profil(age))

        p_med = 0.04 if age < 30 else 0.10 if age < 45 else 0.22 if age < 60 else 0.40
        medical = 1 if rng.random() < p_med else 0

        p_diab = 0.04 if age < 35 else 0.10 if age < 55 else 0.20
        if medical and rng.random() < 0.25:
            regime = "HYPER"
        elif rng.random() < p_diab:
            regime = "DIAB"
        elif rng.random() < 0.09:
            regime = "VEGE"
        else:
            regime = "STD"

        duree = _duree_peine(rng, profil)
        ecoule = max(1, int(duree * rng.uniform(0.02, 0.85)))
        restante = max(1, duree - ecoule)
        arrivee = _ajouter_mois(ref, ecoule) - timedelta(days=0)
        arrivee = arrivee.replace(day=rng.randint(1, 28))

        etudes = choix_pondere(rng, [0, 1, 2, 3, 4], [14, 26, 30, 22, 8])
        p_int = 0.30 + 0.08 * etudes + (0.10 if age < 35 else 0.0)
        interet = 1 if rng.random() < min(p_int, 0.85) else 0

        faction = 0
        if rng.random() < cfg["proba_faction"]:
            faction = rng.randint(1, cfg["nb_factions"])
        lignes.append({
            "id_resident": f"R{i:03d}",
            "age": age,
            "profil_securitaire": profil,
            "besoins_medicaux": medical,
            "date_arrivee": arrivee.isoformat(),
            "duree_peine_mois": duree,
            "id_regime": regime,
            "duree_peine_restante_mois": restante,
            "niveau_etudes": etudes,
            "interet_formation": interet,
            "_faction": faction,      # interne, non écrit
        })
    return lignes


def generer_unites(cfg):
    rng = rng_pour(cfg, "unites")
    unites = []
    for aile in AILES:
        for niveau, nb in PLAN_UNITES[aile]:
            for _ in range(nb):
                unites.append({
                    "aile": aile,
                    "niveau_securite": niveau,
                    "capacite_max": choix_pondere(rng, [5, 6, 7, 8], [1, 3, 3, 1]),
                    "equipement_medical": 0,
                })
    # Unités médicalisées : réparties par aile, avec des niveaux élevés couverts
    for aile in AILES:
        idx = [k for k, u in enumerate(unites) if u["aile"] == aile]
        choisies = set()
        if aile == "C":      # 2 unités de niveau 5 médicalisées au minimum
            n5 = [k for k in idx if unites[k]["niveau_securite"] == 5]
            choisies.update(rng.sample(n5, 2))
        if aile == "B":      # 1 unité de niveau 5 + 1 de niveau 4 (scénario « C réduit »)
            n5 = [k for k in idx if unites[k]["niveau_securite"] == 5]
            n4 = [k for k in idx if unites[k]["niveau_securite"] == 4]
            choisies.update(rng.sample(n5, 1))
            choisies.update(rng.sample(n4, 1))
        reste = [k for k in idx if k not in choisies]
        rng.shuffle(reste)
        while len(choisies) < NB_UNITES_MEDICALISEES[aile]:
            choisies.add(reste.pop())
        for k in choisies:
            unites[k]["equipement_medical"] = 1
    # Capacité totale >= marge x (1.2 x n_reference) pour absorber le scénario +20 %
    cible = math.ceil(cfg["marge_capacite"] * 1.2 * cfg["n_reference"])
    while sum(u["capacite_max"] for u in unites) < cible:
        k = rng.randrange(len(unites))
        if unites[k]["capacite_max"] < 8:
            unites[k]["capacite_max"] += 1
    unites.sort(key=lambda u: (u["aile"], u["niveau_securite"]))
    for k, u in enumerate(unites, start=1):
        u["id_unite"] = f"U{k:02d}"
    return unites


def generer_compatibilite(cfg, residents):
    """Paires incompatibles : factions rivales + conflits individuels."""
    rng = rng_pour(cfg, "rivalites")
    factions = list(range(1, cfg["nb_factions"] + 1))
    combos = [(a, b) for a in factions for b in factions if a < b]
    rivales = set(map(tuple, rng.sample(combos, cfg["nb_paires_factions_rivales"])))
    paires = set()
    for a in range(len(residents)):
        for b in range(a + 1, len(residents)):
            fa, fb = residents[a]["_faction"], residents[b]["_faction"]
            if fa and fb and (min(fa, fb), max(fa, fb)) in rivales:
                paires.add((residents[a]["id_resident"], residents[b]["id_resident"]))
    # Conflits individuels : chaque résident i peut avoir un conflit avec un j < i
    for i in range(2, len(residents) + 1):
        r = rng_pour(cfg, f"conflit:{i}")
        if r.random() < cfg["proba_conflit_individuel"]:
            j = r.randint(1, i - 1)
            paires.add((f"R{j:03d}", f"R{i:03d}"))
    return [{"id_resident1": a, "id_resident2": b, "compatible": 0}
            for a, b in sorted(paires)]


def generer_m1(cfg, out_dir):
    residents = generer_residents(cfg)
    unites = generer_unites(cfg)
    compat = generer_compatibilite(cfg, residents)
    ecrire_csv(out_dir, "residents.csv",
               ["id_resident", "age", "profil_securitaire", "besoins_medicaux",
                "date_arrivee", "duree_peine_mois", "id_regime",
                "duree_peine_restante_mois", "niveau_etudes", "interet_formation"],
               residents)
    ecrire_csv(out_dir, "unites.csv",
               ["id_unite", "aile", "capacite_max", "niveau_securite", "equipement_medical"],
               unites)
    ecrire_csv(out_dir, "compatibilite.csv",
               ["id_resident1", "id_resident2", "compatible"], compat)
    return {"residents": residents, "unites": unites, "compat": compat}


# ════════════════════════════════════════════════════════════════════
# M2 : PLANNING DES AGENTS (PLM)
# ════════════════════════════════════════════════════════════════════
GRADES = [  # nom, poids, cout_heure (min,max), competences possibles
    ("Surveillant", 60, (14.0, 18.0), [1, 2]),
    ("Brigadier", 25, (18.0, 22.0), [2, 3]),
    ("Chef de poste", 10, (22.0, 27.0), [3]),
    ("Major", 5, (27.0, 32.0), [3]),
]


def generer_m2(cfg, out_dir):
    rng = rng_pour(cfg, "m2")
    agents = []
    for k in range(1, cfg["nb_agents"] + 1):
        grade, _, (lo, hi), comps = choix_pondere(
            rng, GRADES, [g[1] for g in GRADES])
        nb_jours = choix_pondere(rng, [7, 6, 5], [10, 60, 30])
        # Jours de repos répartis par ROTATION : la disponibilité de chaque jour reste
        # équilibrée, donc le scénario « -15 % d'agents » reste faisable quels que
        # soient les agents retirés.
        debut = (3 * k) % 7
        repos = {(debut + 3 * m) % 7 + 1 for m in range(7 - nb_jours)}
        jours = [j for j in range(1, 8) if j not in repos]
        vac = choix_pondere(rng, ["matin;soir;nuit", "matin;soir", "soir;nuit"],
                            [85, 10, 5])
        agents.append({
            "id_agent": f"AG{k:02d}",
            "grade": grade,
            "cout_heure": round(rng.uniform(lo, hi), 2),
            "disponibilite": ";".join(map(str, jours)),
            "competence_securite": rng.choice(comps),
            "vacations_autorisees": vac,
        })
    ecrire_csv(out_dir, "agents.csv",
               ["id_agent", "grade", "cout_heure", "disponibilite",
                "competence_securite", "vacations_autorisees"], agents)

    equipes = []
    k = 1
    for vac, cfmin, cfmax, emax in [("matin", 120, 180, 8), ("soir", 140, 200, 8),
                                    ("nuit", 220, 300, 6)]:
        for _ in range(2):
            equipes.append({
                "id_equipe": f"E{k:02d}", "type_vacation": vac,
                "cout_fixe_lancement": int(round(rng.uniform(cfmin, cfmax), -1)),
                "effectif_min": 3, "effectif_max": emax,
            })
            k += 1
    ecrire_csv(out_dir, "equipes.csv",
               ["id_equipe", "type_vacation", "cout_fixe_lancement",
                "effectif_min", "effectif_max"], equipes)

    ailes = [
        {"id_aile": "A", "niveau_surveillance_requis": 2, "nb_agents_min_par_vacation": 2},
        {"id_aile": "B", "niveau_surveillance_requis": 3, "nb_agents_min_par_vacation": 2},
        {"id_aile": "C", "niveau_surveillance_requis": 5, "nb_agents_min_par_vacation": 3},
    ]
    ecrire_csv(out_dir, "ailes.csv",
               ["id_aile", "niveau_surveillance_requis", "nb_agents_min_par_vacation"], ailes)

    periodes = []
    for j, jour in enumerate(JOURS, start=1):
        for v, vac in enumerate(VACATIONS):
            periodes.append({
                "id_periode": f"T{(j - 1) * 3 + v + 1:02d}", "jour": jour,
                "vacation": vac, "num_jour": j, "semaine": 1, "mois": 12,
            })
    ecrire_csv(out_dir, "periodes.csv",
               ["id_periode", "jour", "vacation", "num_jour", "semaine", "mois"], periodes)
    return {"agents": agents, "equipes": equipes, "ailes": ailes, "periodes": periodes}


# ════════════════════════════════════════════════════════════════════
# M3 : NUTRITION ET RESTAURATION (PL)
# ════════════════════════════════════════════════════════════════════
# nom, catégorie, €/kg, kcal/kg, prot g/kg, gluc g/kg, lip g/kg, fer mg/kg,
# végétarien, portion_min kg/j, portion_max kg/j
ALIMENTS = [
    ("Riz blanc", "feculent", 1.60, 3600, 70, 790, 6, 8, 1, 0.0, 0.20),
    ("Pâtes alimentaires", "feculent", 1.40, 3600, 125, 720, 15, 12, 1, 0.0, 0.20),
    ("Pommes de terre", "feculent", 0.90, 770, 20, 170, 1, 8, 1, 0.0, 0.40),
    ("Pain", "feculent", 1.80, 2650, 85, 520, 10, 14, 1, 0.05, 0.25),
    ("Semoule", "feculent", 1.30, 3600, 125, 730, 10, 12, 1, 0.0, 0.15),
    ("Lentilles sèches", "legumineuse", 2.20, 3500, 240, 600, 15, 70, 1, 0.0, 0.12),
    ("Pois chiches secs", "legumineuse", 2.40, 3640, 200, 610, 60, 60, 1, 0.0, 0.12),
    ("Haricots blancs secs", "legumineuse", 2.30, 3400, 215, 600, 15, 65, 1, 0.0, 0.12),
    ("Poulet", "viande", 5.50, 1200, 200, 0, 40, 10, 0, 0.0, 0.20),
    ("Bœuf haché 5 %", "viande", 9.00, 1250, 210, 0, 50, 24, 0, 0.0, 0.12),
    ("Colin (poisson blanc)", "poisson", 7.50, 800, 180, 0, 8, 4, 0, 0.0, 0.15),
    ("Thon en conserve", "poisson", 8.50, 1100, 250, 0, 40, 10, 0, 0.0, 0.10),
    ("Œufs", "oeuf", 3.20, 1450, 125, 7, 100, 20, 1, 0.0, 0.12),
    ("Lait demi-écrémé", "laitier", 0.95, 460, 33, 48, 16, 0, 1, 0.0, 0.40),
    ("Yaourt nature", "laitier", 1.80, 450, 38, 60, 10, 0, 1, 0.0, 0.25),
    ("Fromage (emmental)", "laitier", 8.00, 3800, 280, 5, 290, 2, 1, 0.0, 0.04),
    ("Carottes", "legume_frais", 1.20, 360, 8, 70, 2, 3, 1, 0.0, 0.25),
    ("Haricots verts", "legume_frais", 2.10, 310, 18, 40, 2, 10, 1, 0.0, 0.25),
    ("Épinards", "legume_frais", 2.20, 230, 27, 36, 4, 27, 1, 0.0, 0.20),
    ("Tomates", "legume_frais", 2.00, 180, 9, 35, 2, 3, 1, 0.0, 0.25),
    ("Pommes", "fruit", 1.80, 520, 3, 140, 2, 1, 1, 0.0, 0.25),
    ("Bananes", "fruit", 1.60, 890, 10, 200, 3, 3, 1, 0.0, 0.20),
    ("Huile de colza", "epicerie", 3.20, 8800, 0, 0, 1000, 0, 1, 0.0, 0.03),
    ("Sucre", "epicerie", 1.10, 4000, 0, 1000, 0, 0, 1, 0.0, 0.03),
    ("Tofu nature", "proteine_vegetale", 6.00, 1200, 120, 20, 70, 25, 1, 0.0, 0.15),
]

# id, nom, kcal(min,max), prot(min,max), gluc(min,max), lip(min,max), fer_min
REGIMES = [
    ("STD", "standard", 2200, 2800, 70, 130, 250, 400, 55, 95, 11),
    ("DIAB", "diabetique", 1800, 2200, 70, 110, 180, 250, 50, 80, 11),
    ("VEGE", "vegetarien", 2200, 2800, 65, 130, 250, 400, 55, 95, 14),
    ("HYPER", "hyperproteine", 2400, 3000, 100, 150, 250, 420, 60, 100, 14),
]


def generer_m3(cfg, out_dir, residents):
    aliments = []
    for k, a in enumerate(ALIMENTS, start=1):
        (nom, cat, cout, kcal, prot, gluc, lip, fer, veg, pmin, pmax) = a
        aliments.append({
            "id_aliment": f"AL{k:02d}", "nom": nom, "categorie": cat,
            "cout_par_kg": cout, "calories_par_kg": kcal, "proteines_par_kg": prot,
            "glucides_par_kg": gluc, "lipides_par_kg": lip, "fer_par_kg": fer,
            "vegetarien": veg, "portion_min_kg": pmin, "portion_max_kg": pmax,
            "id_produit": f"PR{k:02d}",
        })
    ecrire_csv(out_dir, "aliments.csv",
               ["id_aliment", "nom", "categorie", "cout_par_kg", "calories_par_kg",
                "proteines_par_kg", "glucides_par_kg", "lipides_par_kg", "fer_par_kg",
                "vegetarien", "portion_min_kg", "portion_max_kg", "id_produit"], aliments)

    regimes = [{
        "id_regime": r[0], "nom": r[1], "calories_min": r[2], "calories_max": r[3],
        "proteines_min": r[4], "proteines_max": r[5], "glucides_min": r[6],
        "glucides_max": r[7], "lipides_min": r[8], "lipides_max": r[9], "fer_min": r[10],
    } for r in REGIMES]
    ecrire_csv(out_dir, "regimes.csv",
               ["id_regime", "nom", "calories_min", "calories_max", "proteines_min",
                "proteines_max", "glucides_min", "glucides_max", "lipides_min",
                "lipides_max", "fer_min"], regimes)

    rr = [{"id_resident": r["id_resident"], "id_regime": r["id_regime"]} for r in residents]
    ecrire_csv(out_dir, "residents_regime.csv", ["id_resident", "id_regime"], rr)
    return {"aliments": aliments, "regimes": regimes, "residents_regime": rr}


# ════════════════════════════════════════════════════════════════════
# M4 : ATELIERS DE RÉINSERTION (PLNE)
# ════════════════════════════════════════════════════════════════════
# nom, type, lieu, cap, durée h, coût/session, bénéfice, études min, peine restante min (mois)
ATELIERS = [
    ("Menuiserie", "travail", "interne", 14, 3, 119, 7, 0, 6),
    ("Cuisine collective (hôtellerie)", "formation", "interne", 16, 3, 98, 8, 0, 6),
    ("Alphabétisation et remise à niveau", "formation", "interne", 24, 2, 63, 6, 0, 3),
    ("Informatique et bureautique", "formation", "interne", 16, 2, 112, 8, 1, 6),
    ("Espaces verts (chantier extérieur)", "travail", "exterieur", 10, 4, 154, 9, 0, 12),
    ("Peinture et second œuvre (CAP)", "formation", "interne", 12, 3, 126, 8, 0, 9),
    ("Sport collectif", "sport", "interne", 28, 2, 42, 4, 0, 1),
    ("Musculation encadrée", "sport", "interne", 18, 2, 49, 3, 0, 1),
    ("Préparation à la sortie et insertion pro", "formation", "interne", 20, 2, 77, 9, 2, 3),
    ("Chantier d'insertion (recyclage)", "travail", "exterieur", 8, 4, 168, 10, 1, 18),
    ("Théâtre et expression", "formation", "interne", 15, 2, 56, 5, 0, 3),
]
INTERDITS_PAR_AILE = {
    "A": set(),
    "B": {"Chantier d'insertion (recyclage)"},
    "C": {"Menuiserie", "Espaces verts (chantier extérieur)",
          "Chantier d'insertion (recyclage)", "Peinture et second œuvre (CAP)"},
}


def generer_m4(cfg, out_dir):
    ateliers = []
    for k, a in enumerate(ATELIERS, start=1):
        ateliers.append({
            "id_atelier": f"AT{k:02d}", "nom": a[0], "capacite_max": a[3],
            "duree_heures": a[4], "cout_par_session": a[5], "type": a[1],
            "benefice_reinsertion": a[6], "lieu": a[2],
            "niveau_etudes_min": a[7], "peine_restante_min_mois": a[8],
        })
    ecrire_csv(out_dir, "ateliers.csv",
               ["id_atelier", "nom", "capacite_max", "duree_heures", "cout_par_session",
                "type", "benefice_reinsertion", "lieu", "niveau_etudes_min",
                "peine_restante_min_mois"], ateliers)
    aa = []
    for aile in AILES:
        for at in ateliers:
            aa.append({"id_aile": aile, "id_atelier": at["id_atelier"],
                       "autorise": 0 if at["nom"] in INTERDITS_PAR_AILE[aile] else 1})
    ecrire_csv(out_dir, "aile_atelier.csv", ["id_aile", "id_atelier", "autorise"], aa)
    return {"ateliers": ateliers, "aile_atelier": aa}


# ════════════════════════════════════════════════════════════════════
# M5 : RONDES DE SÉCURITÉ (PLNE)
# ════════════════════════════════════════════════════════════════════
# (nom, aile, type, priorité, est_passerelle)
POINTS = [
    ("Sas d'entrée", "A", "couloir", 1, False),
    ("Couloir principal A", "A", "couloir", 2, True),
    ("Couloir Nord A", "A", "couloir", 3, False),
    ("Couloir Sud A", "A", "couloir", 3, False),
    ("Cellules A1-A5", "A", "cellule", 3, False),
    ("Cellules A6-A10", "A", "cellule", 3, False),
    ("Cellules A11-A15", "A", "cellule", 3, False),
    ("Cour de promenade A", "A", "cour", 2, False),
    ("Salle commune A", "A", "couloir", 2, False),
    ("Couloir principal B", "B", "couloir", 2, True),
    ("Couloir Nord B", "B", "couloir", 3, False),
    ("Couloir Sud B", "B", "couloir", 3, False),
    ("Cellules B1-B5", "B", "cellule", 3, False),
    ("Cellules B6-B10", "B", "cellule", 3, False),
    ("Cellules B11-B15", "B", "cellule", 2, False),
    ("Infirmerie B", "B", "cellule", 1, False),
    ("Cour de promenade B", "B", "cour", 2, False),
    ("Accès ateliers B", "B", "couloir", 2, False),
    ("Couloir principal C", "C", "couloir", 1, True),
    ("Couloir Nord C", "C", "couloir", 2, False),
    ("Couloir Sud C", "C", "couloir", 2, False),
    ("Cellules C1-C5", "C", "cellule", 2, False),
    ("Cellules C6-C10", "C", "cellule", 2, False),
    ("Quartier d'isolement C", "C", "cellule", 1, False),
    ("Cour sécurisée C", "C", "cour", 1, False),
    ("Sas de sécurité C", "C", "couloir", 1, False),
]
ZONES_M5 = {"A": (0, 0, 60, 45), "B": (100, 0, 160, 45), "C": (50, 80, 110, 125)}
PASSERELLES_XY = {"A": (58, 30), "B": (102, 30), "C": (80, 78)}
VITESSE_M_MIN = 70.0
FACTEUR_COULOIR = 1.25


def generer_m5(cfg, out_dir):
    rng = rng_pour(cfg, "m5")
    points = []
    for k, (nom, aile, typ, prio, gw) in enumerate(POINTS, start=1):
        if gw:
            x, y = PASSERELLES_XY[aile]
        else:
            x0, y0, x1, y1 = ZONES_M5[aile]
            x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
        points.append({"id_point": f"P{k:02d}", "nom": nom, "aile": aile, "type": typ,
                       "priorite": prio, "_x": x, "_y": y, "_gw": gw})
    ecrire_csv(out_dir, "points_surveillance.csv",
               ["id_point", "nom", "aile", "type", "priorite"], points)

    def arc(a, b):
        d = math.hypot(a["_x"] - b["_x"], a["_y"] - b["_y"]) * FACTEUR_COULOIR
        d = max(3, int(round(d)))
        pause = 1.5 + (1.0 if b["type"] in ("cellule", "cour") else 0.0)
        return {"id_point_origine": a["id_point"], "id_point_destination": b["id_point"],
                "distance_metres": d, "temps_trajet_min": round(d / VITESSE_M_MIN + pause, 2)}

    arcs = []
    for a in points:
        for b in points:
            if a is b:
                continue
            meme_aile = a["aile"] == b["aile"]
            entre_passerelles = a["_gw"] and b["_gw"]
            if meme_aile or entre_passerelles:
                arcs.append(arc(a, b))
    ecrire_csv(out_dir, "distances_internes.csv",
               ["id_point_origine", "id_point_destination", "distance_metres",
                "temps_trajet_min"], arcs)

    ap = [{"id_aile": "A", "niveau_alerte": 1, "nb_rondes_min_par_vacation": 2},
          {"id_aile": "B", "niveau_alerte": 2, "nb_rondes_min_par_vacation": 2},
          {"id_aile": "C", "niveau_alerte": 3, "nb_rondes_min_par_vacation": 3}]
    ecrire_csv(out_dir, "ailes_priorite.csv",
               ["id_aile", "niveau_alerte", "nb_rondes_min_par_vacation"], ap)
    return {"points": points, "arcs": arcs, "ailes_priorite": ap}


# ════════════════════════════════════════════════════════════════════
# M6 : APPROVISIONNEMENT ET STOCKS (PLM)
# ════════════════════════════════════════════════════════════════════
COUT_STOCK_JOUR = {"feculent": 0.004, "legumineuse": 0.004, "viande": 0.030,
                   "poisson": 0.030, "oeuf": 0.015, "laitier": 0.015,
                   "legume_frais": 0.020, "fruit": 0.015, "epicerie": 0.004,
                   "proteine_vegetale": 0.020}
PERISSABLES = {"viande", "poisson", "oeuf", "laitier", "legume_frais", "fruit",
               "proteine_vegetale"}
SPECIALISTE = {"feculent": "F02", "legumineuse": "F06", "viande": "F04",
               "poisson": "F04", "oeuf": "F05", "laitier": "F05",
               "legume_frais": "F03", "fruit": "F03", "epicerie": "F06",
               "proteine_vegetale": "F06"}
FOURNISSEURS_INFO = {  # nom, délai (jours), coût fixe de commande (€)
    "F01": ("Grossiste Général du Sahel", 2, 60),
    "F02": ("Minoterie et Féculents Centre", 3, 45),
    "F03": ("Coopérative Maraîchère du Cap Bon", 1, 40),
    "F04": ("Boucherie-Poissonnerie Collective", 2, 55),
    "F05": ("Laiterie et Ovoproduits du Sahel", 2, 40),
    "F06": ("Épicerie Sèche Distribution", 4, 50),
}


def _arrondi5(x):
    return int(max(5, round(x / 5.0) * 5))


def generer_m6(cfg, out_dir, aliments):
    rng = rng_pour(cfg, "m6")
    n = cfg["n_residents"]
    produits, typiques = [], {}
    for a in aliments:
        pmax = a["portion_max_kg"]
        typ_jour = n * 0.45 * pmax            # consommation quotidienne typique (kg)
        typiques[a["id_produit"]] = typ_jour
        peris = a["categorie"] in PERISSABLES
        produits.append({
            "id_produit": a["id_produit"], "nom": a["nom"], "categorie": a["categorie"],
            "stock_initial": round(typ_jour * (2.0 if peris else 3.0), 1),
            "stock_min_securite": round(typ_jour * (0.8 if peris else 1.0), 1),
            "stock_max": round(typ_jour * (5.0 if peris else 12.0), 1),
            "cout_stockage": COUT_STOCK_JOUR[a["categorie"]],
            "cout_stockage_par_unite": COUT_STOCK_JOUR[a["categorie"]],
        })
    ecrire_csv(out_dir, "produits.csv",
               ["id_produit", "nom", "categorie", "stock_initial", "stock_min_securite",
                "stock_max", "cout_stockage", "cout_stockage_par_unite"], produits)

    fourn = []
    for a in aliments:
        pid, cat, base = a["id_produit"], a["categorie"], a["cout_par_kg"]
        typ = typiques[pid]
        lignes = [("F01", round(base * 1.10, 2), _arrondi5(typ * 1.0)),
                  (SPECIALISTE[cat], round(base * rng.uniform(0.89, 0.97), 2),
                   _arrondi5(typ * 2.5))]
        for fid, prix, qmin in lignes:
            nom, delai, cf = FOURNISSEURS_INFO[fid]
            fourn.append({
                "id_fournisseur": fid, "id_produit": pid, "prix_unitaire": prix,
                "delai_livraison_jours": delai, "quantite_min": qmin,
                "quantite_min_commande": qmin, "nom_fournisseur": nom,
                "cout_fixe_commande": cf,
            })
    fourn.sort(key=lambda r: (r["id_fournisseur"], r["id_produit"]))
    ecrire_csv(out_dir, "fournisseurs.csv",
               ["id_fournisseur", "id_produit", "prix_unitaire", "delai_livraison_jours",
                "quantite_min", "quantite_min_commande", "nom_fournisseur",
                "cout_fixe_commande"], fourn)

    # Amorçage : évite la dépendance circulaire M3 <-> M6 au premier lancement.
    demande = []
    for a in aliments:
        for j in range(1, 8):
            q = typiques[a["id_produit"]] * rng.uniform(0.90, 1.10)
            demande.append({"id_produit": a["id_produit"], "periode": j,
                            "quantite_demandee": round(q, 1)})
    ecrire_csv(out_dir, "demande_prevue.csv",
               ["id_produit", "periode", "quantite_demandee"], demande)
    return {"produits": produits, "fournisseurs": fourn, "demande": demande}


# ════════════════════════════════════════════════════════════════════
# M7 : TRANSPORT ET ESCORTES (PLNE, VRP)
# ════════════════════════════════════════════════════════════════════
DESTINATIONS = [
    ("D00", "CDRS (dépôt)", "depot", 35.7800, 10.5800),
    ("D01", "Tribunal de première instance de Sousse", "tribunal", 35.8256, 10.6084),
    ("D02", "Tribunal de première instance de Monastir", "tribunal", 35.7770, 10.8262),
    ("D03", "Tribunal de première instance de Mahdia", "tribunal", 35.5047, 11.0622),
    ("D04", "Hôpital universitaire de Sousse", "hopital", 35.8128, 10.5870),
    ("D05", "Hôpital régional de Monastir", "hopital", 35.7643, 10.8113),
    ("D06", "Hôpital universitaire de Sfax", "hopital", 34.7406, 10.7603),
    ("D07", "Établissement pénitentiaire de Nabeul", "autre_centre", 36.4513, 10.7357),
    ("D08", "Établissement pénitentiaire de Sfax", "autre_centre", 34.7398, 10.7600),
]
DEPART_MIN = 6 * 60 + 30     # départ le plus tôt : 06h30


def generer_m7(cfg, out_dir, residents):
    rng = rng_pour(cfg, "m7")
    vehicules = []
    modeles = [("minibus", 9, 1.05), ("minibus", 9, 1.10), ("fourgon", 6, 1.30),
               ("fourgon", 6, 1.35), ("fourgon", 6, 1.30), ("fourgon", 4, 1.40),
               ("fourgon", 4, 1.40)]
    for k, (typ, cap, cout) in enumerate(modeles, start=1):
        vehicules.append({
            "id_vehicule": f"V{k:02d}", "capacite_personnes": cap,
            "cout_km": round(cout + rng.uniform(-0.03, 0.03), 2),
            "disponible": 0 if k == 7 else 1,       # V07 en maintenance
            "type": typ,
        })
    ecrire_csv(out_dir, "vehicules.csv",
               ["id_vehicule", "capacite_personnes", "cout_km", "disponible", "type"],
               vehicules)

    dest = [{"id_destination": d[0], "nom": d[1], "type": d[2],
             "latitude": d[3], "longitude": d[4]} for d in DESTINATIONS]
    ecrire_csv(out_dir, "destinations.csv",
               ["id_destination", "nom", "type", "latitude", "longitude"], dest)

    dist, duree = [], {}
    for a in dest:
        for b in dest:
            if a is b:
                continue
            km = round(haversine_km(a["latitude"], a["longitude"],
                                    b["latitude"], b["longitude"]) * 1.30, 1)
            vit = 40.0 if km < 15 else 65.0
            mn = int(round(km / vit * 60 + 5))
            dist.append({"id_origine": a["id_destination"],
                         "id_destination": b["id_destination"],
                         "distance_km": km, "duree_min": mn})
            duree[(a["id_destination"], b["id_destination"])] = mn
    ecrire_csv(out_dir, "distances_externes.csv",
               ["id_origine", "id_destination", "distance_km", "duree_min"], dist)

    # Transferts : au plus 4 résidents à profil >= 4 (séparés par véhicule, C5)
    par_type = {"tribunal": [d for d in dest if d["type"] == "tribunal"],
                "hopital": [d for d in dest if d["type"] == "hopital"],
                "autre_centre": [d for d in dest if d["type"] == "autre_centre"]}
    plages = {"tribunal": (9 * 60, 14 * 60), "hopital": (8 * 60 + 30, 15 * 60 + 30),
              "autre_centre": (10 * 60, 16 * 60)}
    prios = {"tribunal": [1], "hopital": [1, 2], "autre_centre": [3]}
    nb = cfg["nb_transferts"]
    types = (["tribunal"] * round(nb * 0.40) + ["hopital"] * round(nb * 0.40))
    types += ["autre_centre"] * (nb - len(types))
    rng.shuffle(types)

    dispo_med = [r for r in residents if r["besoins_medicaux"] == 1]
    dispo_std = [r for r in residents if r["profil_securitaire"] <= 3]
    dispo_haut = [r for r in residents if r["profil_securitaire"] >= 4]
    deja, hauts = set(), 0
    transferts = []
    jours_semaine = [cfg["debut_semaine"] + timedelta(days=k) for k in range(5)]
    for t in types:
        if t == "hopital":
            pool = [r for r in dispo_med if r["id_resident"] not in deja
                    and (r["profil_securitaire"] <= 3 or hauts < 4)]
        else:
            pool = [r for r in dispo_std if r["id_resident"] not in deja]
            if hauts < 4 and rng.random() < 0.12:
                pool = [r for r in dispo_haut if r["id_resident"] not in deja] or pool
        if not pool:
            pool = [r for r in dispo_std if r["id_resident"] not in deja]
        r = rng.choice(pool)
        deja.add(r["id_resident"])
        if r["profil_securitaire"] >= 4:
            hauts += 1
        d = rng.choice(par_type[t])
        lo, hi = plages[t]
        lb = DEPART_MIN + duree[("D00", d["id_destination"])] + 60 + 30
        lo = max(lo, lb)
        hi = max(hi, lo + 30)
        h = int(round(rng.uniform(lo, hi) / 15.0) * 15)
        transferts.append({
            "date": rng.choice(jours_semaine).isoformat(),
            "id_resident": r["id_resident"], "id_destination": d["id_destination"],
            "heure_arrivee_requise": hhmm(h), "priorite": rng.choice(prios[t]),
        })
    transferts.sort(key=lambda x: (x["date"], x["heure_arrivee_requise"], x["id_resident"]))
    for k, tr in enumerate(transferts, start=1):
        tr["id_transfert"] = f"TR{k:03d}"
    ecrire_csv(out_dir, "transferts.csv",
               ["id_transfert", "id_resident", "id_destination", "date",
                "heure_arrivee_requise", "priorite"], transferts)
    return {"vehicules": vehicules, "destinations": dest, "distances": dist,
            "transferts": transferts, "duree": duree}


# ════════════════════════════════════════════════════════════════════
# M8 : ALLOCATION BUDGÉTAIRE (PL)
# ════════════════════════════════════════════════════════════════════
# id, nom, alloué, min requis, max autorisé, priorité (alpha_d)
DEPARTEMENTS = [
    ("SEC", "Sécurité", 33000, 28000, 40000, 5),
    ("RES", "Restauration", 9000, 6500, 13000, 4),
    ("REI", "Réinsertion", 14000, 12800, 20000, 3),
    ("TRA", "Transport", 3500, 2000, 6000, 3),
    ("MAI", "Maintenance", 7000, 4000, 10000, 2),
    ("ADM", "Administration", 9000, 6000, 13000, 1),
]
# module, département, coût réel hebdomadaire de référence (€)
# Calibrés sur la résolution réelle des modèles (base : 100 résidents, 22 agents) :
#   M2 ≈ 25 500 (≈ 34 700 si effectif de l'aile B doublé), M4 ≈ budget (14 000),
#   M6 ≈ 3 200, M7 ≈ 1 300 ; M3 et M5 : valeurs indicatives.
COUTS_REFERENCE = [(2, "SEC", 25500.0), (3, "RES", 2900.0), (4, "REI", 13000.0),
                   (5, "SEC", 1300.0), (6, "RES", 3200.0), (7, "TRA", 1300.0)]


def generer_m8(cfg, out_dir):
    rng = rng_pour(cfg, "m8")
    budget = [{"id_departement": d[0], "nom": d[1], "budget_alloue": d[2],
               "budget_min_requis": d[3], "budget_max": d[4], "priorite": d[5]}
              for d in DEPARTEMENTS]
    ecrire_csv(out_dir, "budget.csv",
               ["id_departement", "nom", "budget_alloue", "budget_min_requis",
                "budget_max", "priorite"], budget)
    couts = []
    for mod, dep, reel in COUTS_REFERENCE:
        couts.append({"id_module": mod, "id_departement": dep,
                      "cout_reel": reel,
                      "cout_prevu": round(reel * rng.uniform(0.95, 1.06), 2)})
    ecrire_csv(out_dir, "couts_modules.csv",
               ["id_module", "id_departement", "cout_reel", "cout_prevu"], couts)
    contraintes = [
        {"id_contrainte": "C01", "type": "budget_total", "valeur": cfg["budget_total"]},
        {"id_contrainte": "C02", "type": "part_max_securite",
         "valeur": cfg["part_max_securite"]},
    ]
    ecrire_csv(out_dir, "contraintes_budget.csv",
               ["id_contrainte", "type", "valeur"], contraintes)
    return {"budget": budget, "couts": couts, "contraintes": contraintes}



# ════════════════════════════════════════════════════════════════════
# TAILLE DES MODÈLES GUROBI (licence d'essai : 2000 variables / 2000 contraintes)
# ════════════════════════════════════════════════════════════════════
# La licence d'essai compte TOUTES les variables créées (même fixées à 0) et
# TOUTES les contraintes linéaires du modèle soumis. Les estimations ci-dessous
# supposent les conventions d'écriture suivantes (mathématiquement équivalentes
# au modèle du rapport, voir README des modules) :
#   M1 : C3 et C4 sont appliquées en NE CRÉANT PAS x[i,j] si NP_i > NS_j ou si
#        M_i = 1 et EM_j = 0 (aucune contrainte ajoutée). C5 : une contrainte par
#        paire incompatible et par unité commune aux deux résidents.
#   M2 : z[a,e,t] n'est créée que si l'équipe e correspond à la vacation de t et
#        si l'agent a est disponible/autorisé (C4 devient implicite). y[e,t] n'est
#        créée que pour la vacation de e. C3 reste écrite individuellement.
#   M3 : q[f,r,t] par jour ; portions min/max = bornes de variables (lb/ub).
#   M4 : C3 écrite explicitement (une contrainte par couple résident-atelier).
#   M5 : une ronde par vacation (3) dans un même modèle ; circuit où un point peut
#        être revisité (arcs binaires), connexité par flot depuis le point de départ.
#   M6 : q[p,s,t] créée uniquement pour les couples (p,s) de fournisseurs.csv.
#   M7 : modèle complet (tous les transferts, tous les véhicules, tous les noeuds)
#        avec MTZ + propagation du temps ; en pratique on peut aussi résoudre
#        jour par jour (modèle encore plus petit).
def _taille_m1(residents, unites, compat, decalage_c=0):
    """(variables, contraintes, résidents sans unité possible)."""
    niv = {u["id_unite"]: u["niveau_securite"] - (decalage_c if u["aile"] == "C" else 0)
           for u in unites}
    med = {u["id_unite"]: u["equipement_medical"] for u in unites}
    J = {}
    for r in residents:
        J[r["id_resident"]] = {j for j in niv if niv[j] >= r["profil_securitaire"]
                               and med[j] >= r["besoins_medicaux"]}
    nv = sum(len(v) for v in J.values())
    nc = len(residents) + len(unites)
    for p in compat:
        a, b = p["id_resident1"], p["id_resident2"]
        if a in J and b in J:
            nc += len(J[a] & J[b])
    return nv, nc, sum(1 for v in J.values() if not v)


def _taille_m2(d, nb_agents_retires=0):
    ag = d["m2"]["agents"][:len(d["m2"]["agents"]) - nb_agents_retires]
    per, eq, ailes = d["m2"]["periodes"], d["m2"]["equipes"], d["m2"]["ailes"]
    n_eq = {v: sum(1 for e in eq if e["type_vacation"] == v) for v in VACATIONS}
    Z = a_t = 0
    for a in ag:
        jours = set(a["disponibilite"].split(";"))
        vacs = set(a["vacations_autorisees"].split(";"))
        for p in per:
            if str(p["num_jour"]) in jours and p["vacation"] in vacs:
                Z += n_eq[p["vacation"]]
                a_t += 1
    Y = len(eq) * len(JOURS)
    T = len(per)
    nv = Z + Y
    nc = len(ailes) * T + a_t + Z + len(ag) * (T - 3) + 2 * Y
    return nv, nc


def _taille_m3(d, jours=7):
    F, R = len(d["m3"]["aliments"]), len(d["m3"]["regimes"])
    return F * R * jours, 9 * R * jours + F * jours


def _taille_m4(d, n_max):
    K = len(d["m4"]["ateliers"])
    ext = sum(1 for a in d["m4"]["ateliers"] if a["lieu"] == "exterieur")
    n_haut = math.ceil(0.35 * n_max)          # majorant des profils >= 4
    return n_max * K, K + n_max + n_max * K + 1 + n_haut * ext


def _taille_m5(d, vacations=3):
    P, A = len(d["m5"]["points"]), len(d["m5"]["arcs"])
    L = len(d["m5"]["ailes_priorite"])
    crit = sum(1 for p in d["m5"]["points"] if p["priorite"] == 1)
    nv = 2 * A + P                             # u, f (flot de connexité), v
    nc = 1 + 2 * P + crit + (P - 1) + 1 + L + A    # racine, C1, C2, C3, flot, C4, C5, f<=(P-1)u
    return vacations * nv, vacations * nc


def _taille_m6(d):
    P, S = len(d["m6"]["produits"]), len({f["id_fournisseur"] for f in d["m6"]["fournisseurs"]})
    T = len({x["periode"] for x in d["m6"]["demande"]})
    Q = len(d["m6"]["fournisseurs"]) * T
    return S * T + Q + P * T, P * T + 2 * P * T + 2 * Q


def _taille_m7(d):
    N = len(d["m7"]["destinations"])
    V = len(d["m7"]["vehicules"])            # majorant : véhicules en panne inclus
    R = len(d["m7"]["transferts"])
    nv = N * (N - 1) * V + 2 * R * V + 2 * N * V           # p, a, AR, t, u (MTZ)
    nc = R + V * (4 + N + 3 * R) + 2 * V * N * (N - 1)     # C1..C5, lien a-p, temps, MTZ
    return nv, nc


def _taille_m8(d):
    D = len(d["m8"]["budget"])
    return D, 1 + 3 * D + 1


def estimer_tailles(cfg, d):
    """Retourne une liste (module, scénario, variables, contraintes, remarque)."""
    lignes = []
    n_ref = cfg["n_reference"]
    n_max = max(cfg["n_residents"], math.ceil(1.2 * n_ref))
    cfg_max = dict(cfg, n_residents=n_max)
    res_max = generer_residents(cfg_max)           # population emboîtée
    compat_max = generer_compatibilite(cfg_max, res_max)
    uni = d["m1"]["unites"]
    for nom, res, comp in (("base", d["m1"]["residents"], d["m1"]["compat"]),
                           (f"+20 % ({n_max} rés.)", res_max, compat_max)):
        nv, nc, vides = _taille_m1(res, uni, comp)
        lignes.append(("M1", nom, nv, nc, ""))
        nv, nc, vides = _taille_m1(res, uni, comp, decalage_c=1)
        rq = f"{vides} résident(s) sans unité possible" if vides else ""
        lignes.append(("M1", f"{nom}, aile C -1 niveau", nv, nc, rq))
    nv, nc = _taille_m2(d)
    lignes.append(("M2", "base", nv, nc, ""))
    nv, nc = _taille_m2(d, math.ceil(0.15 * len(d["m2"]["agents"])))
    lignes.append(("M2", "-15 % d'agents (≤ base)", nv, nc, ""))
    nv, nc = _taille_m3(d)
    lignes.append(("M3", "base / hausse prix / rupture", nv, nc, ""))
    nv, nc = _taille_m4(d, n_max)
    lignes.append(("M4", f"tous scénarios ({n_max} rés.)", nv, nc, ""))
    nv, nc = _taille_m5(d)
    lignes.append(("M5", "base / alerte B / T_max 40", nv, nc, ""))
    nv, nc = _taille_m6(d)
    lignes.append(("M6", "base / prix +20 % / délai +2 j", nv, nc, ""))
    nv, nc = _taille_m7(d)
    lignes.append(("M7", "base / panne / fenêtres -30 min", nv, nc, ""))
    nv, nc = _taille_m8(d)
    lignes.append(("M8", "base / -15 % / priorité x2", nv, nc, ""))
    return lignes

# ════════════════════════════════════════════════════════════════════
# VALIDATION GLOBALE
# ════════════════════════════════════════════════════════════════════
def valider_donnees(cfg, d):
    erreurs, infos = [], []

    def exige(cond, msg):
        if not cond:
            erreurs.append(msg)

    res, uni = d["m1"]["residents"], d["m1"]["unites"]
    ids_res = [r["id_resident"] for r in res]
    ids_uni = [u["id_unite"] for u in uni]
    exige(len(set(ids_res)) == len(ids_res), "id_resident non uniques")
    exige(len(set(ids_uni)) == len(ids_uni), "id_unite non uniques")
    exige(all(1 <= r["profil_securitaire"] <= 5 for r in res), "profil hors 1..5")
    exige(all(r["besoins_medicaux"] in (0, 1) for r in res), "besoins_medicaux hors 0/1")
    exige(all(r["duree_peine_restante_mois"] >= 1 for r in res), "peine restante < 1")
    exige(all(r["date_arrivee"] <= cfg["date_reference"].isoformat() for r in res),
          "date_arrivee dans le futur")
    ids_set = set(ids_res)
    for p in d["m1"]["compat"]:
        exige(p["id_resident1"] in ids_set and p["id_resident2"] in ids_set,
              f"compatibilite : id inconnu {p}")

    # M1 : conditions nécessaires de faisabilité (base et scénario +20 %)
    facteur = 1.2 if len(res) <= cfg["n_reference"] else 1.0
    n_stress = math.ceil(len(res) * facteur)
    cap_tot = sum(u["capacite_max"] for u in uni)
    exige(cap_tot >= n_stress, f"capacité {cap_tot} < {n_stress} résidents (stress)")
    for k in range(1, 6):
        besoin = sum(1 for r in res if r["profil_securitaire"] >= k) * facteur
        cap = sum(u["capacite_max"] for u in uni if u["niveau_securite"] >= k)
        exige(cap >= besoin, f"niveau >= {k} : capacité {cap} < besoin {besoin:.0f}")
        bm = sum(1 for r in res if r["profil_securitaire"] >= k
                 and r["besoins_medicaux"]) * facteur
        cm = sum(u["capacite_max"] for u in uni
                 if u["niveau_securite"] >= k and u["equipement_medical"])
        exige(cm >= bm, f"médical + niveau >= {k} : capacité {cm} < besoin {bm:.0f}")
    nb_med = sum(r["besoins_medicaux"] for r in res) * facteur
    cap_med = sum(u["capacite_max"] for u in uni if u["equipement_medical"])
    exige(cap_med >= nb_med, "capacité médicalisée insuffisante")
    # Scénario M1 « niveau de sécurité de l'aile C réduit d'un cran » (population de base)
    niv_s = [(u["niveau_securite"] - (1 if u["aile"] == "C" else 0), u) for u in uni]
    for k in range(1, 6):
        besoin = sum(1 for r in res if r["profil_securitaire"] >= k)
        cap = sum(u["capacite_max"] for n_, u in niv_s if n_ >= k)
        exige(cap >= besoin, f"scénario C-1 : niveau >= {k} : capacité {cap} < besoin {besoin}")
        bm = sum(1 for r in res if r["profil_securitaire"] >= k and r["besoins_medicaux"])
        cm = sum(u["capacite_max"] for n_, u in niv_s if n_ >= k and u["equipement_medical"])
        exige(cm >= bm, f"scénario C-1 : médical + niveau >= {k} : capacité {cm} < besoin {bm}")
    infos.append(f"M1 : {len(res)} résidents, capacité {cap_tot} "
                 f"(taux {len(res) / cap_tot:.0%}), {len(d['m1']['compat'])} paires incompatibles")

    # M2 : couverture des périodes (base + scénarios « -15 % agents » / « aile B x2 »)
    ag = d["m2"]["agents"]
    base_need = sum(a["nb_agents_min_par_vacation"] for a in d["m2"]["ailes"])
    need_b2 = base_need + next(a["nb_agents_min_par_vacation"]
                               for a in d["m2"]["ailes"] if a["id_aile"] == "B")
    minimum = 10 ** 9
    for j in range(1, 8):
        for v in VACATIONS:
            n_dispo = sum(1 for a in ag
                          if str(j) in a["disponibilite"].split(";")
                          and v in a["vacations_autorisees"].split(";"))
            minimum = min(minimum, n_dispo)
    retires = math.ceil(0.15 * len(ag))
    # repos obligatoire (C5) : au plus 75 % de présence -> marge x1.5 exigée
    exige(minimum - retires >= 1.5 * base_need,
          f"M2 scénario -15 % : {minimum - retires} agents au pire < 1.5 x {base_need}")
    exige(minimum >= 1.5 * need_b2,
          f"M2 scénario aile B x2 : {minimum} agents au pire < 1.5 x {need_b2}")
    infos.append(f"M2 : {len(ag)} agents, besoin {base_need}/période ({need_b2} si aile B x2), "
                 f"disponibles au pire : {minimum} ({minimum - retires} après -15 %)")

    # M3 : références croisées
    ids_reg = {r["id_regime"] for r in d["m3"]["regimes"]}
    exige(all(r["id_regime"] in ids_reg for r in res), "id_regime inconnu dans residents")
    for rr in d["m3"]["residents_regime"]:
        exige(rr["id_resident"] in ids_set and rr["id_regime"] in ids_reg,
              "residents_regime incohérent")

    # M4
    ids_at = {a["id_atelier"] for a in d["m4"]["ateliers"]}
    exige(all(x["id_atelier"] in ids_at and x["id_aile"] in AILES
              for x in d["m4"]["aile_atelier"]), "aile_atelier incohérent")
    capa_at = sum(a["capacite_max"] for a in d["m4"]["ateliers"])
    cout_at = sum(a["capacite_max"] * a["cout_par_session"] for a in d["m4"]["ateliers"])
    infos.append(f"M4 : capacité ateliers {capa_at} places, coût plein {cout_at:,.0f} EUR "
                 f"(budget M8 REI = 14 000 EUR : contrainte active)".replace(",", " "))

    # M5 : connexité forte + points critiques atteignables
    pts = {p["id_point"]: p for p in d["m5"]["points"]}
    temps = {(a["id_point_origine"], a["id_point_destination"]): a["temps_trajet_min"]
             for a in d["m5"]["arcs"]}
    ids = list(pts)
    dist = {(i, j): (0 if i == j else temps.get((i, j), 1e9)) for i in ids for j in ids}
    for k in ids:
        for i in ids:
            for j in ids:
                if dist[(i, k)] + dist[(k, j)] < dist[(i, j)]:
                    dist[(i, j)] = dist[(i, k)] + dist[(k, j)]
    exige(all(dist[(i, j)] < 1e8 for i in ids for j in ids), "M5 : graphe non connexe")
    crit = [i for i in ids if pts[i]["priorite"] == 1]
    courant, restant, tot = crit[0], set(crit[1:]), 0.0
    while restant:
        nxt = min(restant, key=lambda j: dist[(courant, j)])
        tot += dist[(courant, nxt)]
        restant.remove(nxt)
        courant = nxt
    tot += dist[(courant, crit[0])]
    exige(tot <= 0.8 * 40, f"M5 : ronde critique {tot:.1f} min > 32 min (scénario 40 min)")
    infos.append(f"M5 : {len(ids)} points, {len(crit)} critiques, "
                 f"ronde critique ~{tot:.1f} min")

    # M6
    ids_pr = {p["id_produit"] for p in d["m6"]["produits"]}
    couverts = {f["id_produit"] for f in d["m6"]["fournisseurs"]}
    exige(ids_pr == couverts, "M6 : produit sans fournisseur")
    for p in d["m6"]["produits"]:
        exige(p["stock_min_securite"] <= p["stock_initial"] <= p["stock_max"],
              f"M6 : stocks incohérents {p['id_produit']}")
    infos.append(f"M6 : {len(ids_pr)} produits, {len(d['m6']['fournisseurs'])} lignes fournisseurs")

    # M7
    dest = {x["id_destination"]: x for x in d["m7"]["destinations"]}
    veh_dispo = [v for v in d["m7"]["vehicules"] if v["disponible"] == 1]
    exige(all(t["id_resident"] in ids_set and t["id_destination"] in dest
              for t in d["m7"]["transferts"]), "M7 : transfert incohérent")
    prof = {r["id_resident"]: r["profil_securitaire"] for r in res}
    hauts = sum(1 for t in d["m7"]["transferts"] if prof[t["id_resident"]] >= 4)
    exige(hauts <= len(veh_dispo) - 2,
          "M7 : trop de profils >= 4 pour les véhicules (scénario 1 véhicule en panne)")
    capv = sum(v["capacite_personnes"] for v in veh_dispo)
    exige(capv >= len(d["m7"]["transferts"]), "M7 : capacité véhicules insuffisante")
    for t in d["m7"]["transferts"]:
        h, m = map(int, t["heure_arrivee_requise"].split(":"))
        exige(h * 60 + m - 30 >= DEPART_MIN + d["m7"]["duree"][("D00", t["id_destination"])],
              f"M7 : fenêtre trop serrée {t['id_transfert']}")
    infos.append(f"M7 : {len(d['m7']['transferts'])} transferts, "
                 f"{len(veh_dispo)} véhicules disponibles ({capv} places), "
                 f"{hauts} résidents à profil >= 4")

    # M8
    tot_min = sum(b["budget_min_requis"] for b in d["m8"]["budget"])
    bt = cfg["budget_total"]
    exige(all(b["budget_min_requis"] <= b["budget_alloue"] <= b["budget_max"]
              for b in d["m8"]["budget"]), "M8 : min <= alloué <= max violé")
    sec = next(b for b in d["m8"]["budget"] if b["id_departement"] == "SEC")
    for facteur_b in (1.0, 0.85):
        exige(sec["budget_min_requis"] <= cfg["part_max_securite"] * bt * facteur_b,
              f"M8 : plancher sécurité > plafond réglementaire (budget x{facteur_b})")
        exige(tot_min <= bt * facteur_b, f"M8 : somme des minimums > budget x{facteur_b}")
    for b in d["m8"]["budget"]:
        couts = sum(c["cout_reel"] for c in d["m8"]["couts"]
                    if c["id_departement"] == b["id_departement"])
        exige(couts <= b["budget_max"], f"M8 : coûts {b['id_departement']} > budget max")
    infos.append(f"M8 : budget total {bt:,.0f} EUR, somme des minimums {tot_min:,.0f} EUR"
                 .replace(",", " "))

    # TAILLE DES MODÈLES : 2000 variables / 2000 contraintes (licence d'essai Gurobi)
    seuil, limite = cfg["seuil_securite"], cfg["limite_gurobi"]
    tailles = estimer_tailles(cfg, d)
    pire = {}
    for mod, scen, nv, nc, rq in tailles:
        exige(nv <= seuil, f"{mod} [{scen}] : {nv} variables > seuil {seuil} (limite {limite})")
        exige(nc <= seuil, f"{mod} [{scen}] : {nc} contraintes > seuil {seuil} (limite {limite})")
        p = pire.get(mod, (0, 0))
        pire[mod] = (max(p[0], nv), max(p[1], nc))
    infos.append("TAILLE DES MODÈLES (pire scénario de chaque module ; "
                 f"limite Gurobi = {limite}, seuil de sécurité = {seuil}) :")
    for mod, (nv, nc) in pire.items():
        infos.append(f"    {mod} : {nv:>5} variables ({nv / limite:>4.0%})   "
                     f"{nc:>5} contraintes ({nc / limite:>4.0%})")
    return erreurs, infos


# ════════════════════════════════════════════════════════════════════
# POINT D'ENTRÉE
# ════════════════════════════════════════════════════════════════════
def main():
    ap = argparse.ArgumentParser(description="Génère tous les CSV du projet RO (CDRS).")
    ap.add_argument("--residents", type=int, default=CONFIG["n_residents"],
                    help="nombre de résidents (100 = base, 120 = scénario +20 %%)")
    ap.add_argument("--seed", type=int, default=CONFIG["seed"])
    ap.add_argument("--out", default=os.path.dirname(os.path.abspath(__file__)),
                    help="dossier de sortie (défaut : dossier du script = data/input)")
    ap.add_argument("--no-validate", action="store_true")
    args = ap.parse_args()

    cfg = dict(CONFIG)
    cfg["n_residents"], cfg["seed"] = args.residents, args.seed

    # Ordre imposé : M1 d'abord (population de référence), puis les autres
    d = {}
    d["m1"] = generer_m1(cfg, args.out)
    d["m2"] = generer_m2(cfg, args.out)
    d["m3"] = generer_m3(cfg, args.out, d["m1"]["residents"])
    d["m4"] = generer_m4(cfg, args.out)
    d["m5"] = generer_m5(cfg, args.out)
    d["m6"] = generer_m6(cfg, args.out, d["m3"]["aliments"])
    d["m7"] = generer_m7(cfg, args.out, d["m1"]["residents"])
    d["m8"] = generer_m8(cfg, args.out)

    print(f"\n{len(FICHIERS_ECRITS)} fichiers écrits dans {args.out} "
          f"(seed={cfg['seed']}, résidents={cfg['n_residents']}) :")
    for nom, n in FICHIERS_ECRITS:
        print(f"  {nom:<28} {n:>5} lignes")

    if not args.no_validate:
        erreurs, infos = valider_donnees(cfg, d)
        print("\nValidation :")
        for i in infos:
            print("  OK  ", i)
        if erreurs:
            print("\nERREURS DE VALIDATION :")
            for e in erreurs:
                print("  X   ", e)
            sys.exit(1)
        print("\nToutes les vérifications sont passées.")


if __name__ == "__main__":
    main()