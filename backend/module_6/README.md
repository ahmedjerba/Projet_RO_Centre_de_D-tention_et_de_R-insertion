# Module 6 : Approvisionnement et stocks (PLM, Lot Sizing)

Planifie, sur une semaine (7 jours), **quoi commander, à quel fournisseur, quel jour et en
quelle quantité** pour couvrir la demande alimentaire du centre au moindre coût.

## Pourquoi un PLM ?
- Quantités commandées et niveaux de stock : variables **continues** (kg).
- Décision de passer une commande (coût fixe par commande et par fournisseur) et
  d'ouvrir une ligne produit (quantité minimale de commande) : variables **binaires**.

## Fichiers lus
| Fichier | Colonnes utilisées |
|---|---|
| `data/input/produits.csv` | `id_produit, nom, categorie, stock_initial, stock_min_securite, stock_max, cout_stockage` |
| `data/input/fournisseurs.csv` | `id_fournisseur, id_produit, prix_unitaire, delai_livraison_jours, quantite_min_commande, nom_fournisseur, cout_fixe_commande` |
| `data/outputs/module_3/demande_alimentaire.csv` (sortie de M3) **ou**, s'il n'existe pas encore, `data/input/demande_prevue.csv` (amorçage) | `id_produit, periode, quantite_demandee` |
| `data/input/periodes.csv` | `num_jour, jour` (libellés des jours) |
| `data/input/budget.csv` | `budget_alloue` du département `RES` (Restauration) |

Les trois premiers fichiers peuvent aussi être importés depuis l'interface (CSV).

## Fichiers écrits (`data/outputs/module_6/`)
| Fichier | Contenu | Consommé par |
|---|---|---|
| `stocks.csv` | `id_produit, periode, stock_disponible` : stock disponible pour la consommation du jour *t* (stock de la veille + livraisons du jour) | M3 |
| `cout_total.json` | `{"module": 6, "departement": "RES", "cout_total": …}` : coût réel (achat + fixes + stockage, **sans** les pénalités) | M8 |
| `commandes.csv` | plan de commandes détaillé | (rapport) |

Seul le scénario de base non modifié écrase ces fichiers. Les autres scénarios écrivent
dans `data/outputs/module_6/scenarios/<nom>/`, sans toucher aux fichiers lus par M3 et M8.

## Modèle mathématique

**Ensembles** : P produits, S fournisseurs, T = {1..7} jours, A ⊆ P×S offres (lignes de `fournisseurs.csv`).

**Paramètres** : D<sub>pt</sub> demande (× facteur de scénario) ; c<sub>ps</sub> prix ;
CF<sub>s</sub> coût fixe par commande ; L<sub>s</sub> délai de livraison ;
Qmin<sub>ps</sub> quantité minimale ; I0<sub>p</sub>, SS<sub>p</sub>, Smax<sub>p</sub> stock initial,
de sécurité et maximal ; h<sub>p</sub> coût de stockage (€/kg/jour) ; B budget Restauration ;
π<sub>R</sub>, π<sub>S</sub> pénalités de rupture et de manque de stock de sécurité.

**Variables**
- q<sub>pst</sub> ≥ 0 : quantité de p commandée à s le jour t (livrée en t + L<sub>s</sub>)
- w<sub>pst</sub> ∈ {0,1} : ligne de commande (p, s) ouverte le jour t
- y<sub>st</sub> ∈ {0,1} : une commande est passée au fournisseur s le jour t
- I<sub>pt</sub> ≥ 0 : stock en fin de jour
- r<sub>pt</sub> ≥ 0 : demande non servie (rupture) ; e<sub>pt</sub> ≥ 0 : manque sous le stock cible

**Objectif**

min Z = Σ c<sub>ps</sub>·q<sub>pst</sub> + Σ CF<sub>s</sub>·y<sub>st</sub> + Σ h<sub>p</sub>·I<sub>pt</sub> + π<sub>R</sub>·Σ r<sub>pt</sub> + π<sub>S</sub>·Σ e<sub>pt</sub>

**Contraintes**
1. Bilan : I<sub>pt</sub> = I<sub>p,t−1</sub> + Σ<sub>s</sub> q<sub>p,s,t−L<sub>s</sub></sub> − D<sub>pt</sub> + r<sub>pt</sub> (I<sub>p0</sub> = I0<sub>p</sub>)
2. Stock cible : I<sub>pt</sub> + e<sub>pt</sub> ≥ SS<sub>p</sub> pour t < 7 ; I<sub>p7</sub> + e<sub>p7</sub> ≥ max(SS<sub>p</sub>, I0<sub>p</sub>) (on reconstitue le stock initial en fin de semaine)
3. Lot minimal : q<sub>pst</sub> ≥ Qmin<sub>ps</sub>·w<sub>pst</sub>
4. Activation : q<sub>pst</sub> ≤ M<sub>pst</sub>·w<sub>pst</sub>, avec M<sub>pst</sub> = Smax<sub>p</sub> + D<sub>p,t+L<sub>s</sub></sub>
5. Coût fixe : w<sub>pst</sub> ≤ y<sub>st</sub>
6. Budget : Σ c·q + Σ CF·y + Σ h·I ≤ B
7. Bornes : 0 ≤ I<sub>pt</sub> ≤ Smax<sub>p</sub>, 0 ≤ r<sub>pt</sub> ≤ D<sub>pt</sub>
8. Délais : q<sub>pst</sub> n'est créée que si t + L<sub>s</sub> ≤ 7 (livraison dans l'horizon)

**Mode strict** : r = e = 0 imposés. Les ruptures et le stock de sécurité deviennent des
contraintes dures, ce qui peut rendre le modèle infaisable. L'IIS est alors renvoyé.

Taille (données de base) : 1 031 variables (267 binaires), 1 068 contraintes. Le maximum
possible est d'environ 1 270 variables et 1 400 contraintes, sous la limite de 2 000 de la
licence d'essai Gurobi.

## API
```
GET  /api/module_6/run?scenario=base&facteur=1.0
POST /api/module_6/run          (formulaire + fichiers CSV optionnels : demande, produits, fournisseurs)
GET  /api/module_6/scenarios    (liste des scénarios prédéfinis)
```
Paramètres : `scenario` (`base`, `prix_plus_20`, `delai_plus_2`), `facteur`, `hausse_prix` (0.2 = +20 %),
`fournisseur_prix` (`principal`, `tous` ou un id), `delta_delai`, `fournisseur_delai`,
`fournisseurs_exclus` (ex. `F01,F03`), `facteur_budget`, `penalite_rupture`, `penalite_securite`,
`strict`, `source_demande` (`auto`, `m3`, `prevue`), `time_limit`.

Réponse : `{status, obj, objectif: {achat, fixe, stockage, penalite_rupture, penalite_securite, total}, kpi, resultats (commandes), stocks, par_fournisseur, …}`.
Statuts : `optimal`, `infeasible` (avec IIS), `time_limit` ; HTTP 400 si les données sont invalides.

Le « fournisseur principal » est déduit des données : c'est celui qui couvre le plus de produits (F01).

## Lancement seul
```bash
cd backend
python -m module_6.solver      # résout le scénario de base et écrit les sorties
```

## Résultats de référence (demande prévue, 100 résidents)
| Scénario | Statut | Z* (€) | Achat | Fixes | Stockage | Pénalités | Coût réel | Service | Commandes |
|---|---|---|---|---|---|---|---|---|---|
| Base | optimal | 5 107,79 | 3 477,89 | 385,00 | 42,90 | 1 202,00 | 3 905,79 | 99,94 % | 8 |
| Prix F01 +20 % | optimal | 5 183,77 | 3 516,23 | 425,00 | 40,53 | 1 202,00 | 3 981,77 | 99,94 % | 9 |
| Délai +2 jours | optimal | 34 276,46 | 2 756,15 | 240,00 | 38,30 | 31 242,00 | 3 034,46 | 80,71 % | 5 |
| Mode strict | infeasible | — | — | — | — | — | — | — | — |

Lecture rapide :
- **Prix +20 %** : le coût réel n'augmente que de 2 %. Le volume acheté à F01 passe de
  186 à 119 kg et la différence va au spécialiste F05 (laitages, œufs), qui reçoit une
  commande de plus (+40 € de coûts fixes).
- **Délai +2 jours** : les premières livraisons arrivent trop tard pour les produits
  périssables (2 jours de stock initial), d'où 276 kg non servis. Le coût réel *baisse*
  parce qu'on achète moins : c'est la pénalité de rupture qui montre la dégradation.
- **Mode strict** : même au scénario de base, le bœuf haché (PR10) ne peut pas être couvert
  les jours 1 et 2 (stock initial trop faible, livraison la plus rapide à J3). L'IIS désigne
  `C1_bilan_PR10_1` et `C1_bilan_PR10_2`.

## Limites et perspectives
- Délais déterministes : on pourrait passer à un modèle stochastique ou robuste.
- Pas de durée de vie des produits périssables (contrainte de péremption à ajouter).
- Horizon fixe de 7 jours : un horizon glissant éviterait l'effet de fin de semaine.
- Les pénalités π<sub>R</sub> et π<sub>S</sub> sont des paramètres de gestion, réglables dans l'UI.
