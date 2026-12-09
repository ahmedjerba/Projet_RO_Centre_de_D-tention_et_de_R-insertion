# Frontend CDRS — Template partagé

Interface d’aide à la décision pour le Centre de Détention et Réinsertion Sociale (CDRS).

## Démarrage

```bash
cd frontend
npm install
npm start
```

Les appels `/api/...` sont proxifiés vers `http://localhost:5000` (Flask).

## Composants partagés (`src/components/`)

- **`AppShell`** : `groupes`, `moduleActif`, `onSelectModule`, `children`.
- **`ModulePage`** : `titre`, `typeModele`, `description`, `recoitDe`, `envoieA`, `entrees`, `sorties`, `panneau`, `onNavigate`, `children`.
- **`DataSourcePanel`** : `champs` (`[{ cle, libelle }]`), `endpointUpload`, `onImported(uploadId, data)`.
- **`ScenarioSelect`** : `options` (`[{ cle, libelle }]`), `value`, `onChange`, `libelle`, `children`.
- **`RunButton`** : `onClick`, `chargement`, `disabled`, `libelle`.
- **`Verdict`** : `statut` (`optimal` | `infaisable` | `limite_temps`), `texte`.
- **`SummaryList`** : `items` (`[{ label, valeur, unite }]`).
- **`StatusMark`** : `statut`.
- **`Figure`** : `titre`, `sousTitre`, `data`, `layout`, `source`, `hauteur`.
- **`DataTable`** : `colonnes` (`[{ cle, libelle, format, alignement }]`), `lignes`.
- **`AileTag`** : `aile` (`A` | `B` | `C`). Exporte aussi `AILE_COULEURS`.
- **`ExportButtons`** : `lignes`, `nomFichier`.
- **`ErrorSummary`** : `titre`, `message`, `action`.
- **`EmptyState`** : `message`.
- **`Tabs`** : `onglets` (`[{ cle, libelle }]`), `actif`, `onChange`.

## Exemple minimal de module

```jsx
import { useState } from 'react';
import {
  AILE_COULEURS,
  DataSourcePanel,
  DataTable,
  EmptyState,
  ErrorSummary,
  ExportButtons,
  Figure,
  ModulePage,
  RunButton,
  ScenarioSelect,
  SummaryList,
  Verdict,
} from '../components';
import { useRun } from '../lib/api';

const SCENARIOS = [
  { cle: 'base', libelle: 'Base' },
  { cle: 'charge_elevee', libelle: 'Charge élevée' },
];

export function Module1({ onNavigate }) {
  const [scenario, setScenario] = useState('base');
  const [uploadId, setUploadId] = useState(null);
  const { lancer, resultat, chargement, erreur } = useRun();

  const executer = () => {
    lancer('/api/module_1/run', { scenario, upload_id: uploadId });
  };

  const panneau = (
    <>
      <DataSourcePanel
        champs={[
          { cle: 'residents', libelle: 'Fichier résidents (CSV)' },
          { cle: 'cellules', libelle: 'Fichier cellules (CSV)' },
        ]}
        endpointUpload="/api/module_1/upload"
        onImported={(id) => setUploadId(id)}
      />
      <ScenarioSelect options={SCENARIOS} value={scenario} onChange={setScenario} />
      <RunButton onClick={executer} chargement={chargement} />
    </>
  );

  return (
    <ModulePage
      titre="M1 — Hébergement"
      typeModele="PLNE"
      description="Affecte chaque résident à une cellule."
      envoieA={[{ id: 2, libelle: 'M2 Agents' }]}
      entrees={['residents.csv', 'cellules.csv']}
      sorties={['residents_affectes.csv']}
      panneau={panneau}
      onNavigate={onNavigate}
    >
      <ErrorSummary message={erreur} />
      {!resultat ? (
        <EmptyState message="Choisissez un scénario puis lancez l'optimisation pour afficher l'affectation." />
      ) : (
        <>
          <Verdict statut={resultat.statut} texte={resultat.verdict} />
          <SummaryList items={resultat.indicateurs} />
          <Figure
            titre="Occupation par aile"
            sousTitre="Nombre de résidents affectés par aile"
            data={[
              {
                type: 'bar',
                x: ['A', 'B', 'C'],
                y: resultat.occupation_ailes,
                marker: { color: [AILE_COULEURS.A, AILE_COULEURS.B, AILE_COULEURS.C] },
              },
            ]}
            source={`Données : ${uploadId ? 'importées' : 'par défaut'}, scénario ${scenario}`}
          />
          <div className="cdrs-section">
            <ExportButtons lignes={resultat.lignes} nomFichier="residents_affectes" />
            <DataTable
              colonnes={[
                { cle: 'id', libelle: 'Résident' },
                { cle: 'aile', libelle: 'Aile', format: 'aile' },
                { cle: 'cout', libelle: 'Coût', alignement: 'droite' },
              ]}
              lignes={resultat.lignes}
            />
          </div>
        </>
      )}
    </ModulePage>
  );
}
```
