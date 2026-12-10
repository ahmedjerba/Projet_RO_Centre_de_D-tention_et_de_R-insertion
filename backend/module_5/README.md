# Module 5 — Tournées de surveillance internes (PLNE)

## Lancement
- Via l'API Flask : `python backend/app.py` → `GET /api/module_5/run`
- En ligne de commande : `python backend/module_5/solver.py`

## CSV attendus (`data/input/`)
- `points_surveillance.csv` (`id_point, nom, aile, type, priorite`)
- `distances_internes.csv` (`id_point_origine, id_point_destination, distance_metres, temps_trajet_min`)
- `ailes.csv` (`id_aile, niveau_surveillance_requis, nb_agents_min_par_vacation`)
- `ailes_priorite.csv` (`id_aile, niveau_alerte, nb_rondes_min_par_vacation`)
- `agents.csv` (`cout_heure`) et `periodes.csv` (calcul du coût en euros à l'export)
