# Module 1 — Affectation des résidents aux unités d'hébergement (PLNE)

## Lancement
- Via l'API Flask : `python backend/app.py` → `GET /api/module_1/run`
- En ligne de commande : `python backend/module_1/solver.py`

## CSV attendus (`data/input/`)
- `residents.csv` (`id_resident, age, profil_securitaire, besoins_medicaux, ...`)
- `unites.csv` (`id_unite, aile, capacite_max, niveau_securite, equipement_medical`)
- `compatibilite.csv` (`id_resident1, id_resident2, compatible`)
