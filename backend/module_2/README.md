# Module 2 — Planning des agents de sécurité (PLM)

## Objectif
Planifier l'activation des équipes et l'affectation hebdomadaire des agents de sécurité sur les 21 périodes (7 jours × 3 vacations : matin, soir, nuit) afin de minimiser le coût total (coûts fixes de lancement des équipes + coûts horaires des agents sur 8 h par vacation).

## Fichiers d'entrée attendus (`data/input/`)
- `agents.csv` : `id_agent, grade, cout_heure, disponibilite, competence_securite, vacations_autorisees`
- `equipes.csv` : `id_equipe, type_vacation, cout_fixe_lancement, effectif_min, effectif_max`
- `ailes.csv` : `id_aile, niveau_surveillance_requis, nb_agents_min_par_vacation`
- `periodes.csv` : `id_periode, jour, vacation, num_jour, semaine, mois`
- *(Optionnel)* `data/outputs/module_1/residents_affectes.csv` pour le contexte par aile.

## Fichiers de sortie (`data/outputs/module_2/`)
- `planning_agents.csv` : affectations détaillées `(id_periode, jour, vacation, id_equipe, id_agent, grade, competence_securite, cout_heure, cout_vacation)`
- `equipes_actives.csv` : état d'activation et effectif de chaque équipe par période
- `cout_total.json` : `{"module": 2, "departement": "Securite", "cout_total": ...}` (contrat d'interface pour M8)

## Lancement
### Solveur seul
```bash
python backend/module_2/solver.py
```

### API Flask
```bash
cd backend
python app.py
# Endpoint : GET http://localhost:5000/api/module_2/run?scenario=base
```

### Interface React
```bash
cd frontend
npm run dev
```
