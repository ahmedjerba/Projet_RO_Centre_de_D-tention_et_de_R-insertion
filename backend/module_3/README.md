# Module 3 — Planification nutritionnelle (PL)

## Lancement
- Via l'API Flask : `python backend/app.py` → `GET /api/module_3/run`
- En ligne de commande : `python backend/module_3/solver.py`

## CSV attendus (`data/input/` et sorties)
- `aliments.csv` (`id_aliment, nom, cout_par_kg, calories_par_kg, ..., vegetarien, portion_max_kg, id_produit`)
- `regimes.csv` (`id_regime, nom, calories_min, calories_max, ...`)
- `residents_regime.csv` (`id_resident, id_regime`) ou `data/outputs/module_1/residents_affectes.csv`
- `produits.csv` (`id_produit, stock_initial, ...`) ou `data/outputs/module_6/stocks.csv` (`source_stock="stocks_m6"`)
- `periodes.csv` (`id_periode, jour, vacation, num_jour, ...`)
