# Module 7 — Transport et escortes (PLNE — VRPTW)

Planifie les tournées des véhicules d'escorte depuis le dépôt (`D00`, CDRS) vers les destinations externes (tribunaux, hôpitaux, autres centres) au moindre coût kilométrique, sous contraintes de capacité, de fenêtres temporelles et de séparation sécuritaire.

Le modèle est résolu **jour par jour** (une instance VRPTW par date présente dans `transferts.csv`) : les transferts de jours différents étant indépendants, cette décomposition réduit fortement la taille du graphe et maintient le modèle sous la limite des 2 000 variables/contraintes de la licence d'essai Gurobi.

## Modèle mathématique (par date $d$)

**Ensembles**
- $K_d$ : transferts du jour $d$ (chaque transfert $k \in K_d$ associe un résident $r_k$ à une destination $dest(k)$).
- $N_d = \{0\} \cup K_d$ : nœuds du graphe, où $0$ est le dépôt `D00`.
- $V$ : véhicules disponibles (`disponible = 1` dans `vehicules.csv`).

> **Pourquoi des nœuds par transfert ($K_d$) plutôt que par destination ?**  
> Plusieurs transferts le même jour peuvent viser la même destination à des heures différentes (ex. `TR013`, `TR014`, `TR015` vers `D01`). Modéliser un nœud par transfert permet d'attacher une fenêtre temporelle propre à chaque transfert tout en gardant une distance/durée nulle entre deux nœuds partageant la même destination.  
> **Hypothèse d'inégalité triangulaire** : les distances/durées entre destinations dans `distances_externes.csv` sont supposées représenter les plus courts chemins routiers (sinon, un pré-traitement de Floyd-Warshall suffit à garantir l'inégalité triangulaire sans ajouter de nœuds intermédiaires dans le PLNE).

### Variables de décision
- $p_{ijv} \in \{0, 1\}$ ($\forall i \ne j \in N_d,\; v \in V$) : $1$ si le véhicule $v$ emprunte l'arc $(i, j)$. Modélise la topologie exacte des tournées et permet de sommer le coût kilométrique arc par arc.
- $a_{kv} \in \{0, 1\}$ ($\forall k \in K_d,\; v \in V$) : $1$ si le transfert $k$ est assuré par le véhicule $v$. Sépare l'affectation des résidents du routage, ce qui simplifie les contraintes de capacité et de séparation sécuritaire.
- $AR_{kv} \ge 0$ ($\forall k \in K_d,\; v \in V$) : heure d'arrivée (en minutes) du véhicule $v$ au transfert $k$. Variable continue indispensable pour propager les temps de trajet et vérifier les fenêtres horaires.
- $u_{kv} \in [0, |K_d|]$ ($\forall k \in K_d,\; v \in V$) : rang de visite (MTZ). Garantit l'élimination des sous-tours même lorsque deux transferts successifs ont la même destination ($\text{duree} = 0$).

### Fonction objectif
$$\min Z = \sum_{v \in V} \sum_{i \in N_d} \sum_{\substack{j \in N_d \\ j \ne i}} c_v \cdot d_{dest(i),\, dest(j)} \cdot p_{ijv}$$
où $c_v$ est `cout_km` du véhicule $v$ et $d_{ij}$ est `distance_km`.

### Contraintes et justifications
1. **Affectation unique** : $\sum_{v \in V} a_{kv} = 1 \quad \forall k \in K_d$ — chaque transfert est assuré par exactement un véhicule.
2. **Couplage et conservation du flot** :
   $$\sum_{i \ne k} p_{ikv} = \sum_{j \ne k} p_{kjv} = a_{kv} \quad \forall k \in K_d,\; v \in V$$
   $$\sum_{j \in K_d} p_{0jv} = \sum_{i \in K_d} p_{i0v} \le 1 \quad \forall v \in V$$
   Assure que chaque véhicule utilisé part du dépôt `D00`, dessert ses transferts en chaîne continue et revient au dépôt.
3. **Capacité des véhicules** : $\sum_{k \in K_d} a_{kv} \le CAP_v \quad \forall v \in V$ — tous les résidents partant du CDRS, la somme des affectations sur la tournée ne peut dépasser `capacite_personnes`.
4. **Propagation des temps et fenêtres temporelles** :
   $$AR_{jv} \ge AR_{iv} + \tau_{\text{service}} + \text{duree}_{dest(i),\, dest(j)} - M(1 - p_{ijv})$$
   $$e_k \cdot a_{kv} \le AR_{kv} \le l_k \cdot a_{kv}$$
   $l_k$ correspond à `heure_arrivee_requise` et $e_k = l_k - \Delta$ fixe la marge d'arrivée anticipée autorisée (réduite de 30 min dans le scénario 2).
5. **Séparation des résidents à haut risque** : $\sum_{k \in K_d : NP_{r_k} \ge 4} a_{kv} \le 1 \quad \forall v \in V$ (ou $a_{k_1 v} + a_{k_2 v} \le 1$ par paire) — empêche de transporter ensemble deux résidents de `profil_securitaire` élevé.
6. **Élimination des sous-tours (MTZ)** :
   $$u_{iv} - u_{jv} + |K_d| \cdot p_{ijv} \le |K_d| - 1 \quad \forall i \ne j \in K_d,\; v \in V$$

## Entrées, sorties et scénarios
- **Entrées (`data/input/`)** : `vehicules.csv`, `destinations.csv`, `distances_externes.csv`, `transferts.csv`, `residents.csv` (et `data/outputs/module_1/residents_affectes.csv` si disponible).
  - *Note* : M7 utilise uniquement `distances_externes.csv` (trajets routiers en `distance_km` / `duree_min` entre le dépôt `D00` et les sites externes `D01`–`D08`), à ne pas confondre avec `distances_internes.csv` utilisé par **M5** (trajets à pied en `distance_metres` / `temps_trajet_min` entre les points de surveillance `P01`, `P02`, … à l'intérieur du centre).
- **Sorties (`data/outputs/module_7/`)** : plan des tournées, `cout_total.json` (`{"module": 7, "departement": "SEC", "cout_total": ...}` pour M8).
- **Scénarios** : `base`, `panne_vehicule` (1 véhicule indisponible), `fenetres_reduites` (fenêtres de temps réduites de 30 min).
