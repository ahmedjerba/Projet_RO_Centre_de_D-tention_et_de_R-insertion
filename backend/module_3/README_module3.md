# Module 3 — Nutrition & Restauration (API Flask)

Blueprint Flask du module 3, adossé au solveur Gurobi `solver.py`
(problème de mélange : coût minimal sous contraintes nutritionnelles et de stock).

## Intégration dans `backend/app.py`

```python
from module_3.api import bp as bp3
app.register_blueprint(bp3)
```

Exemple d'application minimale, à lancer depuis `backend/` :

```python
from flask import Flask
from flask_cors import CORS
from module_3.api import bp as bp3

app = Flask(__name__)
CORS(app)
app.register_blueprint(bp3)

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
```

Le frontend React utilise `http://localhost:5000` (proxy Vite) ; le CORS est géré
par `flask_cors`. Toutes les routes sont sous le préfixe `/api/module_3`.

## Lancement

```bash
cd backend
pip install -r requirements.txt
python app.py
```

## Fichiers d'entrée attendus (`data/input/`)

| Fichier | Colonnes minimales | Rôle |
|---|---|---|
| `aliments.csv` | `id_aliment, nom, cout_par_kg` + `<nutriment>_par_kg` | aliments, coûts, apports |
| `regimes.csv` | `id_regime, nom` + `<nutriment>_min/max` | bornes nutritionnelles |
| `residents_regime.csv` | `id_resident, id_regime` | population par régime (fallback) |
| `periodes.csv` | `id_periode` (+ `jour`, `vacation`, `semaine`) | horizon (21 périodes = 7 j × 3 repas) |

Fichiers optionnels produits par les autres modules :

| Fichier | Module | Effet |
|---|---|---|
| `data/outputs/module_1/residents_affectes.csv` | M1 | population par régime prioritaire |
| `data/outputs/module_6/stocks.csv` | M6 | stock par produit et par période |

Si `module_6/stocks.csv` est absent, le solveur utilise `produits.csv`
(`stock_initial`) et ajoute un avertissement. Si aucun stock n'est disponible,
aucune contrainte de stock n'est appliquée (avertissement également).

## Endpoints

| Méthode | Route | Description |
|---|---|---|
| GET | `/api/module_3/run` | résout le modèle |
| GET | `/api/module_3/scenarios` | presets `base`, `S1`, `S2` |
| POST | `/api/module_3/upload` | importe un CSV d'entrée |
| GET | `/api/module_3/results` | relit les sorties du dernier calcul base |
| GET | `/api/module_3/health` | état des CSV et des interconnexions M1/M6 |

### `GET /api/module_3/run`

Query params :

- `facteur_prix` : float, défaut `1.0`, borné à `[0.1, 5.0]` ;
- `rupture` : vide, `auto3`, ou identifiants séparés par des virgules
  (ex. `AL01,AL05`) ;
- `nom` : `base` (défaut), `S1`, `S2`, etc. Les scénarios non-base sont écrits
  dans `data/outputs/module_3/scenarios/<nom>/`.

Codes : `200` pour optimal / infaisable / time limit (le champ `status` distingue),
`400` pour paramètre invalide ou fichier manquant, `500` pour erreur interne.

### `POST /api/module_3/upload`

Champs `multipart/form-data` :

- `file` : nom obligatoirement dans `aliments.csv`, `regimes.csv`,
  `residents_regime.csv` (contrôle `secure_filename` + whitelist) ;
- `type` : `aliments`, `regimes` ou `residents_regime` (ou le nom `.csv`).

Les colonnes obligatoires sont vérifiées avant écriture. Une copie
`<fichier>.bak` de l'ancienne version est créée. Exemple :

```bash
curl -F "file=@data/input/aliments.csv" -F "type=aliments" \
     http://localhost:5000/api/module_3/upload
```

### Sorties produites

`data/outputs/module_3/` : `demande_alimentaire.csv`, `cout_total.json`,
`plan_repas.csv`, `apports_nutritionnels.csv`.

## Tests rapides

```bash
# Scénario de base
curl "http://localhost:5000/api/module_3/run?nom=base"

# Scénario S2 : rupture automatique des 3 aliments les plus utilisés
curl "http://localhost:5000/api/module_3/run?nom=S2&rupture=auto3"

# État des fichiers d'entrée / interconnexions
curl "http://localhost:5000/api/module_3/health"
```
