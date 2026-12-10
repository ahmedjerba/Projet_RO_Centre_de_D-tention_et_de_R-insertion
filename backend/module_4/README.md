# Module 4 : Ateliers de réinsertion (PLNE)

Planifie l'inscription optimale des résidents aux ateliers de réinsertion (travail,
formation, sport) afin de maximiser le bénéfice global de réinsertion sous contraintes de
capacité, d'éligibilité et de budget.

## Pourquoi un PLNE (Sac à dos multidimensionnel) ?
- Décision binaire discrète : inscrire ou non le résident *i* à l'atelier *k* (`w[i, k] ∈ {0, 1}`).
- Double contrainte de ressources : budget global de la filière Réinsertion (`REI`) et capacités
  individuelles de chaque atelier, combinées au plafond de 2 ateliers par résident.

## Fichiers lus
| Source | Colonnes utilisées |
|---|---|
| `data/input/ateliers.csv` | `id_atelier, nom, capacite_max, duree_heures, cout_par_session, type, benefice_reinsertion, lieu, niveau_etudes_min, peine_restante_min_mois` |
| `data/input/aile_atelier.csv` | `id_aile, id_atelier, autorise` |
| `data/input/residents.csv` | `id_resident, profil_securitaire, duree_peine_restante_mois, niveau_etudes, interet_formation` |
| `data/outputs/module_1/residents_affectes.csv` (M1) | `id_resident, aile, profil_securitaire` |
| `data/outputs/module_8/budgets_alloues.csv` (M8) **ou** fallback `data/input/budget.csv` | `id_departement` (`REI`), `budget_alloue` |

## Fichiers écrits (`data/outputs/module_4/`)
| Fichier | Contenu | Consommé par |
|---|---|---|
| `cout_total.json` | `{"module": 4, "departement": "Reinsertion", "cout_total": ...}` | M8 |
| `inscriptions_ateliers.csv` | Liste détaillée des inscriptions (`id_resident`, `id_atelier`, coûts, bénéfices) | (interface / rapport) |
| `occupation_ateliers.csv` | Synthèse par atelier (`inscrits`, `capacite_max`, taux d'occupation, coût) | (interface / rapport) |

## Modèle mathématique

**Ensembles** : *I* résidents affectés par M1 ; *K* ateliers ; *C ⊆ I × K* couples compatibles.
Un couple *(i, k)* appartient à *C* ssi :
1. L'atelier *k* est autorisé pour l'aile du résident *i* (`aile_atelier.csv`).
2. Si `lieu = "exterieur"`, `profil_securitaire ≤ 3` (profils 4 et 5 interdits hors enceinte).
3. `niveau_etudes ≥ niveau_etudes_min`.
4. `duree_peine_restante_mois ≥ peine_restante_min_mois`.

**Variable** : `w[i, k] ∈ {0, 1}` pour *(i, k) ∈ C*.

**Objectif** : `max Z = Σ_{(i,k)∈C} b_{ik} · w[i, k]`
avec `b_{ik} = benefice_reinsertion[k] · (1 + α)` si `type = "formation"` et `interet_formation = 1`
(défaut `α = 0.2`), sinon `benefice_reinsertion[k]`.

**Contraintes**
1. Capacité atelier : `Σ_{i:(i,k)∈C} w[i, k] ≤ capacite_max[k]` ∀ *k ∈ K*
2. Plafond par résident : `Σ_{k:(i,k)∈C} w[i, k] ≤ 2` ∀ *i ∈ I*
3. Compatibilité / sécurité : `w[i, k]` restreint à *C*
4. Budget global : `Σ_{(i,k)∈C} cout_par_session[k] · w[i, k] ≤ B`

*(Taille : ~690 variables binaires et ~112 contraintes sur 100 résidents, sous la limite de 2 000.)*

## Architecture & Lancement

```text
backend/module_4/
├── data_loader.py   # Chargement CSV, résolution budget M8/budget.csv, matrice de compatibilité C
├── model.py         # Modèle PLNE Gurobi + statuts OPTIMAL / INFEASIBLE (IIS) / TIME_LIMIT
├── exporter.py      # Calcul des KPI et export CSV/JSON vers data/outputs/module_4/
├── solver.py        # Point d'entrée solve() et CLI
└── api.py           # Blueprint Flask (/api/module_4/config et /api/module_4/run)
```

### Exécution CLI (depuis la racine)
```bash
source backend/venv/bin/activate
python backend/module_4/solver.py                                         # Base (écrit data/outputs/module_4/)
python backend/module_4/solver.py --facteur 0.85 --no-export              # Scénario 1 : budget -15 %
python backend/module_4/solver.py --boost AT04 AT09 --boost-factor 1.5 --no-export  # Scénario 2 : +50 %
```

### Interface complète (Backend + Frontend)
```bash
# Terminal 1
cd backend && source venv/bin/activate && python app.py

# Terminal 2
cd frontend && npm install && npm start
```
Endpoints exposés : `GET /api/module_4/config` et `GET/POST /api/module_4/run`.

## Résultats de référence (100 résidents, budget REI = 14 000 €)

| Scénario | Statut | Score Z* | Bénéfice brut | Coût engagé | Inscriptions (résidents) |
|---|---|---:|---:|---:|---:|
| Base (`facteur = 1.0`) | `optimal` | 1 241,2 | 1 104 | 14 000,00 € (100,0 %) | 172 (95 / 100) |
| Scénario 1 : Budget -15 % (`11 900 €`) | `optimal` | 1 117,2 | 980 (-11,2 %) | 11 893,00 € (99,94 %) | 154 (90 / 100) |
| Scénario 2 : Capacité +50 % (`AT04`, `AT09`) | `optimal` | 1 306,6 | 1 160 (+5,1 %) | 13 993,00 € (99,95 %) | 178 (97 / 100) |

- **Scénario 1** : avec 15 % de budget en moins, le bénéfice brut ne baisse que de 11,2 % car le solveur
  abandonne d'abord les ateliers coûteux à plus faible rendement bénéfice/euro (`AT01`, `AT05`, `AT10`).
- **Scénario 2** : augmenter de 50 % la capacité de `AT04` (16 → 24) et `AT09` (20 → 30) permet 6
  inscriptions supplémentaires et +5,1 % de bénéfice brut **sans dépasser le budget initial**.

## Limites et perspectives
- Absence de créneaux horaires explicites (deux ateliers compatibles pourraient se chevaucher).
- Horizon statique hebdomadaire sans suivi de progression individuelle sur la durée de peine.