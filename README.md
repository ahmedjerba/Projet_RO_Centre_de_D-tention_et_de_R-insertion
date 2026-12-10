# Projet RO : Centre de Détention et Réinsertion Sociale (CDRS)

Suite logicielle d'aide à la décision pour la gestion d'un centre de détention, développée dans le cadre du cours de Recherche Opérationnelle.

**8 modules d'optimisation interconnectés** : Python + Gurobi (résolution) → API Flask (backend) → React + Plotly (interface).

> **Date limite de rendu : 12 décembre 2026 à 23h59**
> Groupe de 8 étudiants, 1 module par personne.

---

## 1. Les 8 modules

| Module | Sujet | Type | Problème RO | Responsable |
|--------|-------|------|-------------|-------------|
| M1 | Affectation résidents → unités | PLNE | Assignment Problem | P1 : _à compléter_ |
| M2 | Planning des agents de sécurité | PLM | Rostering avec coûts fixes | P2 : _à compléter_ |
| M3 | Nutrition et restauration | PL | Problème de mélange | P3 : _à compléter_ |
| M4 | Ateliers de réinsertion | PLNE | Sac à dos multidimensionnel | P4 : _à compléter_ |
| M5 | Rondes de sécurité | PLNE | Plus court chemin / circuit | P5 : _à compléter_ |
| M6 | Approvisionnement et stocks | PLM | Lot Sizing | P6 : _à compléter_ |
| M7 | Transport et escortes | PLNE | VRP avec fenêtres de temps | P7 : _à compléter_ |
| M8 | Allocation budgétaire | PL | Allocation de ressources | P8 : _à compléter_ |

Chaque personne est responsable de **son module de bout en bout** : modèle Gurobi, API Flask, interface React, données, scénarios, section du rapport.

---

## 2. Règle d'or

> Chaque module **lit** ses données dans `data/input/` et **écrit** ses résultats dans `data/outputs/module_X/`.
> **Aucun module n'appelle directement le code d'un autre.** Les modules communiquent uniquement par fichiers.

À ne pas faire : coder des données en dur, utiliser Tkinter ou une autre interface que React, appeler Gurobi depuis le frontend.

---

## 3. Structure du projet

```
projet-ro/
├── data/
│   ├── input/                  # CSV partagés (générés une seule fois)
│   │   └── generate_data.py    # script unique de génération (seed fixe)
│   └── outputs/
│       ├── module_1/           # résultats de M1 (CSV + cout_total.json)
│       └── ... module_8/
├── backend/
│   ├── app.py                  # point d'entrée Flask (découverte automatique, NE PAS modifier)
│   ├── requirements.txt
│   ├── module_1/
│   │   ├── __init__.py
│   │   ├── solver.py           # modèle Gurobi
│   │   └── api.py              # endpoint Flask : variable `bp` (Blueprint)
│   └── module_2/ ... module_8/
├── frontend/
│   ├── package.json
│   └── src/
│       ├── App.jsx             # coquille commune (découverte automatique, NE PAS modifier)
│       └── modules/
│           ├── module_1/           # TOUT le frontend de M1, et rien d'autre
│           │   ├── index.jsx       # export default du composant principal
│           │   ├── module.json     # { "titre", "type", "description" } (onglet du menu)
│           │   └── Module1.jsx, Module1.css, composants...
│           └── module_2/ ... module_8/
└── README.md
```

### Un dossier par module : personne ne modifie les fichiers des autres
- **Frontend** : `App.jsx` trouve tout seul les dossiers `src/modules/module_X/` (`import.meta.glob`).
  Pour ajouter son module, il suffit de créer son dossier avec `index.jsx` et `module.json`.
  Chaque module est chargé à l'ouverture de son onglet, et une erreur dans un module
  n'empêche pas les autres de s'afficher.
- **Backend** : `app.py` enregistre tout seul la variable `bp` de chaque `backend/module_X/api.py`.
  Un module vide ou en erreur est signalé dans la console (et dans `GET /api/health`)
  sans bloquer le serveur.
- **CSS** : préfixer ses classes par `mX-` (ex. `.m6-card`) pour ne pas modifier l'apparence des autres modules.
- **Dépendances npm** : `react` et `plotly.js-dist-min` sont déjà installés. Éviter d'ajouter
  des paquets (conflits dans `package-lock.json`) ; si c'est indispensable, le signaler au groupe.

Exemple minimal (`frontend/src/modules/module_2/index.jsx`) :
```jsx
export { default } from './Module2.jsx'
```

---

## 4. Prérequis

- **Python 3.10+**
- **Node.js 18+** et npm
- **Git**
- **Licence académique Gurobi** (gratuite, à demander sur gurobi.com avec l'adresse mail universitaire, puis activer avec `grbgetkey`)

---

## 5. Installation et lancement

### Récupérer le projet
```bash
git clone https://github.com/<ORGANISATION_OU_PSEUDO>/projet-ro.git
cd projet-ro
```

### Générer les données (une seule fois)
```bash
python data/input/generate_data.py
```
Le script utilise un **seed fixe** : tout le monde obtient exactement les mêmes CSV. Ne générez jamais vos propres données.

### Backend (Flask)
```bash
cd backend
python -m venv venv
source venv/bin/activate        # Windows : venv\Scripts\activate
pip install -r requirements.txt
python app.py
```
L'API tourne sur **http://localhost:5000**.

### Frontend (React)
Dans un second terminal :
```bash
cd frontend
npm install
npm run dev
```
L'interface s'ouvre sur **http://localhost:5173**. Les appels `/api/...` sont redirigés vers Flask grâce au proxy défini dans `vite.config.js`.

> Le projet doit fonctionner avec `python app.py` et `npm run dev` **sans aucune modification manuelle**.

---

## 6. Contrat d'interface entre modules

C'est **le seul point de coordination** entre les 8 membres. Les noms de fichiers et de colonnes doivent être respectés **exactement**. Une erreur ici bloque les modules qui en dépendent.

| Émetteur | Fichier produit | Colonnes exactes | Consommé par |
|----------|-----------------|------------------|--------------|
| M1 | `data/outputs/module_1/residents_affectes.csv` | `id_resident, id_unite, aile, profil_securitaire, id_regime` | M2, M3, M4, M5, M7 |
| M3 | `data/outputs/module_3/demande_alimentaire.csv` | `id_produit, periode, quantite_demandee` | M6 |
| M6 | `data/outputs/module_6/stocks.csv` | `id_produit, periode, stock_disponible` | M3 |
| M2 à M7 | `data/outputs/module_X/cout_total.json` | `{"module": X, "departement": "...", "cout_total": 12345.67}` | M8 |
| M8 | `data/outputs/module_8/budgets_alloues.csv` | `id_departement, budget_alloue` | M4 |

**Flux de données simplifié**

```
            ┌──> M2 (agents) ──────────┐
            ├──> M3 (nutrition) ──> M6 │──> M8 (budget) ──> M4
   M1 ──────┼──> M4 (ateliers) ────────┤
 (affectation)├──> M5 (rondes)         │
            └──> M7 (transport) ───────┘
```

M1 est le module le plus en amont : **il doit être livré tôt et au bon format**.

---

## 7. Fichiers CSV partagés (`data/input/`)

| Fichier | Utilisé par |
|---------|-------------|
| `residents.csv`, `unites.csv`, `compatibilite.csv` | M1 (et residents.csv : M3, M4, M7) |
| `agents.csv`, `equipes.csv`, `ailes.csv`, `periodes.csv` | M2 (ailes : aussi M5, periodes : aussi M6) |
| `aliments.csv`, `regimes.csv`, `residents_regime.csv` | M3 |
| `ateliers.csv`, `aile_atelier.csv` | M4 |
| `points_surveillance.csv`, `distances_internes.csv`, `ailes_priorite.csv` | M5 |
| `fournisseurs.csv`, `produits.csv` | M6 |
| `vehicules.csv`, `destinations.csv`, `distances_externes.csv`, `transferts.csv` | M7 |
| `budget.csv`, `couts_modules.csv` | M8 |

Volumes indicatifs : 150 à 200 résidents, 40 à 50 unités (3 ailes), 30 à 40 agents, 20 à 30 aliments, 8 à 12 ateliers, 20 à 30 points de surveillance, 5 à 8 véhicules, 10 à 15 destinations.

---

## 8. Stack technique

| Composant | Technologie |
|-----------|-------------|
| Solveur | Python + `gurobipy` |
| Backend | Flask (1 endpoint `GET /api/module_X/run` par module) |
| Frontend | React (Vite) |
| Graphiques | Plotly (minimum 1 par module) |
| Cartes | Folium (M7 uniquement, en iframe) |
| Données | CSV / JSON |
| Versioning | Git, 1 branche par module |

### Convention API
Chaque module expose :
```
GET /api/module_X/run?facteur=1.0
```
et retourne un JSON de la forme :
```json
{ "status": "optimal", "obj": 123.4, "resultats": [ ... ] }
```
Statuts possibles : `optimal`, `infeasible`, `time_limit`.

---

## 9. Ce que doit contenir chaque module

### Code
- `solver.py` : modèle Gurobi complet (variables, objectif, toutes les contraintes)
- `api.py` : endpoint Flask, `bp = Blueprint(...)` (enregistré automatiquement)
- `frontend/src/modules/module_X/` : `index.jsx`, `module.json` et les composants React du module
- Données lues depuis `data/input/`, **jamais en dur**
- Résultats exportés dans `data/outputs/module_X/`
- Les 3 statuts Gurobi gérés : OPTIMAL, INFEASIBLE, TIME_LIMIT
- Un `README.md` par module (comment le lancer, quels CSV il attend)

### Interface React (obligatoire)
- Import de fichier CSV / JSON
- Bouton « Lancer l'optimisation »
- Tableau des résultats
- Au moins 1 graphique Plotly
- Sélecteur de scénario (minimum 2 options)
- Export des résultats (CSV ou JSON)
- Carte Folium en iframe (M7 uniquement)

### Rapport (votre section du PDF commun)
- Description du problème et justification du type (PL / PLNE / PLM)
- Modèle mathématique complet : ensembles, paramètres, variables, objectif, contraintes
- Capture d'écran de l'interface
- 2 scénarios avec tableau comparatif et analyse
- Limites et perspectives d'amélioration

---

## 10. Scénarios à tester (minimum 2 par module)

| Module | Scénario 1 | Scénario 2 |
|--------|-----------|-----------|
| M1 | Surpopulation +20 % (180 → 216 résidents) | Niveau de sécurité réduit pour toute l'aile C |
| M2 | Effectif réduit de 15 % (35 → 30 agents) | Alerte aile B : doubler l'effectif minimum |
| M3 | Hausse des prix des aliments +30 % | Rupture de stock sur 3 aliments clés |
| M4 | Budget ateliers -15 % | Capacité +50 % pour 2 ateliers |
| M5 | Alerte aile B : NR_l = 5 au lieu de 2 | Durée de ronde réduite : 60 → 40 min |
| M6 | Prix du fournisseur principal +20 % | Délai de livraison +2 jours |
| M7 | 1 véhicule en panne | Fenêtres de temps réduites de 30 min |
| M8 | Budget global -15 % | Priorité réinsertion multipliée par 2 |

---

## 11. Workflow Git

1. Chaque membre travaille sur **sa branche** :
   ```bash
   git checkout -b module-X
   ```
2. On ne modifie que **ses propres dossiers** :
   `backend/module_X/`, `frontend/src/modules/module_X/`, `data/outputs/module_X/`
3. Envoi du travail :
   ```bash
   git add .
   git commit -m "MX: description courte"
   git push -u origin module-X
   ```
4. Ouvrir une **Pull Request** vers `main`, relue par au moins un autre membre.
5. Avant de travailler, récupérer les mises à jour :
   ```bash
   git checkout main && git pull
   git checkout module-X && git merge main
   ```

**Fichiers partagés (ne pas modifier sans accord du groupe)** : `backend/app.py`, `frontend/src/App.jsx`, `frontend/src/App.css`, `frontend/src/index.css`, `frontend/package.json`, `backend/requirements.txt`, `data/input/generate_data.py`. Grâce à la découverte automatique, aucun module n'a besoin de les modifier.

**Ne jamais commiter** : `gurobi.lic`, `venv/`, `node_modules/`, `.env`.

---

## 12. Barème

| Critère | Poids |
|---------|-------|
| Modélisation et complexité | 30 % |
| Cohérence et interconnexion | 20 % |
| Interface et expérience utilisateur | 25 % |
| Scénarios et analyse | 25 % |

---

## 13. Checklist avant le rendu

- [ ] `solver.py` complet, 3 statuts gérés
- [ ] Données lues depuis `data/input/`, rien en dur
- [ ] Sorties dans `data/outputs/module_X/` avec les noms et colonnes exacts du contrat
- [ ] `cout_total.json` au bon format (M2 à M7)
- [ ] Endpoint `/api/module_X/run` fonctionnel (`bp` dans `api.py`, visible « ok » dans `/api/health`)
- [ ] Interface React complète (import, bouton, tableau, graphique Plotly, scénarios, export)
- [ ] 2 scénarios analysés dans le rapport
- [ ] README du module rédigé
- [ ] `python app.py` et `npm run dev` fonctionnent sans modification

---

_Projet RO, Centre de Détention et Réinsertion Sociale · Décembre 2026_

## Chaîne d'exécution canonique (passage unique déterministe)

Ordre canonique : `M1 → M3 → M6 → M2 → M5 → M7 → M4 → M8` (`python run_chain.py`).

- Tous les modules lisent leurs entrées de la période courante (`M3` lit `produits.csv:stock_initial` par défaut ; `M4` lit `budget.csv` par défaut).
- Les sorties de `M6` (`stocks.csv`) et de `M8` (`budgets_alloues.csv`) alimentent la période **suivante** (`source_stock="stocks_m6"` pour `M3`, `periode="suivante"` pour `M4`).

---

## Jeux de données générés (`data/input/`, `seed = 42`)

Les données d'entrée sont générées de manière reproductible par `python data/input/generate_data.py` :

| Fichier CSV | Lignes | Description |
|---|---:|---|
| `residents.csv` | 100 | Résidents (profil sécuritaire, besoins médicaux, régime, intérêts) |
| `unites.csv` | 19 | Unités d'hébergement (aile, capacité, niveau sécurité, médical) |
| `compatibilite.csv` | 80 | Paires de résidents incompatibles (`compatible = 0`) |
| `agents.csv` | 22 | Agents de sécurité (grade, coût horaire, disponibilités) |
| `equipes.csv` | 6 | Équipes par vacation (coût fixe, effectif min/max) |
| `ailes.csv` | 3 | Ailes (`A`, `B`, `C`) et besoins minimaux |
| `periodes.csv` | 21 | Horizon 7 jours × 3 vacations (`matin`, `soir`, `nuit`) |
| `aliments.csv` | 25 | Aliments (coût/kg, apports nutritionnels, `vegetarien`, `portion_max_kg`) |
| `regimes.csv` | 4 | Régimes (`STD`, `DIAB`, `VEGE`, `HYPER`) et bornes nutritionnelles |
| `residents_regime.csv` | 100 | Répartition des résidents par régime |
| `produits.csv` | 25 | Produits (stock initial, stock sécurité, stock max, coût stockage) |
| `fournisseurs.csv` | 50 | Offres fournisseurs (prix, délai livraison, Qmin, coût fixe) |
| `demande_prevue.csv` | 175 | Demande prévisionnelle (25 produits × 7 jours) |
| `points_surveillance.csv` | 26 | Points de surveillance internes (aile, priorité) |
| `distances_internes.csv` | 206 | Graphe interne (distances et temps de trajet en min) |
| `ailes_priorite.csv` | 3 | Nombre minimal de points visités par aile |
| `ateliers.csv` | 11 | Ateliers de réinsertion (capacité, coût, bénéfice, lieu, prérequis) |
| `aile_atelier.csv` | 33 | Matrice d'autorisation aile × atelier |
| `destinations.csv` | 9 | Destinations externes + dépôt `D00` |
| `distances_externes.csv` | 72 | Distances (km) et durées (min) entre destinations |
| `vehicules.csv` | 7 | Flotte de véhicules (capacité, coût/km, disponibilité) |
| `transferts.csv` | 20 | Demandes de transfert (résident, destination, date, heure) |
| `budget.csv` | 6 | Enveloppes budgétaires par département (`SEC`, `RES`, `REI`, `TRA`, `MAI`, `ADM`) |
| `contraintes_budget.csv` | 2 | `budget_total = 88000.0`, `part_max_securite = 0.45` |
| `couts_modules.csv` | 6 | Rattachement modules → départements et coûts de référence |

---

## Exécution et reproductibilité

### 1. Avec Docker (recommandé)
```bash
docker-compose up --build
```
- Backend Flask : `http://localhost:5000`
- Frontend React : `http://localhost:5173`

### 2. En local (sans Docker)
```bash
# Terminal 1 — Backend
pip install -r backend/requirements.txt
python backend/app.py

# Terminal 2 — Frontend
cd frontend
npm install
npm start
```

### 3. Reproduire tous les résultats du rapport
```bash
python run_chain.py          # Exécute M1 → M3 → M6 → M2 → M5 → M7 → M4 → M8
python run_all_scenarios.py  # Exporte data/outputs/rapport_resultats.json et .csv
```
