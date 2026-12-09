# Module 8 — Allocation budgétaire (PL)

## Description
Le module M8 résout un programme linéaire (PL) qui répartit le budget global du Centre de Détention et de Réinsertion Sociale (CDRS) entre ses 6 départements (`SEC`, `RES`, `REI`, `TRA`, `MAI`, `ADM`) afin de maximiser le score d'allocation pondéré par les priorités départementales.

## Modèle mathématique (`solver.py`)
- **Variable de décision** : $b_d \ge 0$ (variable continue, budget alloué au département $d \in D$, en €).
- **Fonction objectif** : $\max Z = \sum_{d \in D} \alpha_d \cdot b_d$.
- **Contraintes** :
  1. `C1_budget_total` : $\sum_{d \in D} b_d \le B_{\text{total}}$
  2. `C2_min_{d}` : $b_d \ge b^{\min}_d \quad \forall d \in D$
  3. `C3_max_{d}` : $b_d \le b^{\max}_d \quad \forall d \in D$
  4. `C4_couts_{d}` : $b_d \ge \sum_{m \in M_d} c_m \quad \forall d \in D$
  5. `C5_plafond_securite` : $b_{\text{SEC}} \le p_{\max,\text{SEC}} \cdot B_{\text{total}}$ (45 % par défaut)
- **Statuts gérés** : `optimal` (avec `slack` et `prix_dual`), `infeasible` (`computeIIS()` + diagnostics), `time_limit` et `error`.

## Fichiers attendus en entrée
- `data/input/budget.csv` (`id_departement, nom, budget_min_requis, budget_max, priorite`, plus `budget_alloue` optionnel)
- `data/input/couts_modules.csv` (`id_module, id_departement, cout_reel`, plus `cout_prevu` optionnel)
- `data/input/contraintes_budget.csv` (`type, valeur` avec `budget_total` et `part_max_securite`)
- Optionnel (contrat d'interface, si `utiliser_sorties_modules=True`) : `data/outputs/module_{2..7}/cout_total.json`

## Fichiers produits en sortie
- Scénario `base` sans surcharge :
  - `data/outputs/module_8/budgets_alloues.csv` (`id_departement, budget_alloue` — consommé par M4)
  - `data/outputs/module_8/resume_allocation.json` (détails complets, KPIs, coûts des modules et contraintes actives)
- Autres scénarios ou exécutions personnalisées :
  - `data/outputs/module_8/scenarios/<nom>/budgets_alloues.csv`
  - `data/outputs/module_8/scenarios/<nom>/resume_allocation.json`

## Lancement
### En ligne de commande (`solver.py`)
```bash
cd backend
source venv/bin/activate
python -m module_8.solver
python -m module_8.solver --scenario budget_reduit
python -m module_8.solver --scenario priorite_reinsertion
python -m module_8.solver --facteur 0.9 --mult-rei 1.5 --no-export
```

Options CLI :
- `--scenario` : `base` (défaut), `budget_reduit` (`facteur=0.85`), `priorite_reinsertion` (`mult_priorite_rei=2.0`)
- `--facteur` : multiplicateur sur `budget_total` (> 0)
- `--mult-rei` : multiplicateur sur la priorité du département `REI` (> 0)
- `--no-export` : désactive l'écriture dans `data/outputs/module_8/`

### Via l'API Flask + Interface React
Terminal 1 (backend) :
```bash
cd backend
source venv/bin/activate
python app.py
```
Terminal 2 (frontend) :
```bash
cd frontend
npm run dev
```

## Blueprint Flask (`api.py`, préfixe `/api/module_8`)
- `GET /api/module_8/config` : configuration, données chargées et liste des scénarios (`utiliser_sorties_modules=true|false`)
- `GET /api/module_8/scenarios` : liste des scénarios prédéfinis (`base`, `budget_reduit`, `priorite_reinsertion`)
- `GET|POST /api/module_8/run` : exécute l'optimisation Gurobi ; accepte `scenario`/`nom`, `facteur`, `mult_priorite_rei`, `budget_total_override`, `part_max_securite`, `priorites_override`, `utiliser_sorties_modules`, `time_limit`, `export`, ainsi que les tables ou fichiers `budget`, `couts_modules`, `contraintes_budget`, `data_file`
- `GET|POST /api/module_8/compare` : compare `base`, `budget_reduit` (-15 %) et `priorite_reinsertion` (× 2) sans écraser les fichiers exportés
- `POST /api/module_8/upload` : import CSV contrôlé dans `data/input/` (`file` + `type` parmi `budget`, `couts_modules`, `contraintes_budget`)
- `GET /api/module_8/results` : relit `data/outputs/module_8/budgets_alloues.csv` et `resume_allocation.json`
- `GET /api/module_8/health` : vérifie les CSV requis et la présence des `cout_total.json` de M2 à M7
