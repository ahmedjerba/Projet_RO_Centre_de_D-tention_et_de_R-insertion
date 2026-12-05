# Kit UI CDRS (`ui.jsx` + `ui.css` + `App.jsx`)

## Installation
```bash
npm install react-plotly.js plotly.js-basic-dist-min @fontsource/public-sans @fontsource/newsreader
```

## Composants (`src/components/ui.jsx`)
- `AppShell` : `groupes`, `moduleActif`, `onSelectModule`, `children`
- `ModulePage` : `titre`, `typeModele`, `description`, `recoitDe`, `envoieA`, `entrees`, `sorties`, `ailesActives`, `panneau`, `onNavigate`, `children`
- `SiteMark` : `taille` (`'petit' | 'grand'`), `ailesActives` (`['A','B','C']`), `surFondSombre`
- `FlowStrip` : `courant`, `recoitDe`, `envoieA`, `onNavigate`
- `StatStrip` : `items` (`[{ label, valeur, unite?, detail?, animer? }]`)
- `WingBars` : `ailes` (`[{ aile, occupe, capacite }]`), `titre`
- `Delta` : `valeur` (`number`), `unite`, `sensFavorable` (`'baisse' | 'hausse'`)
- `Section` : `titre`, `description`, `actions`, `id`, `children`
- `RunProgress` : `actif` (`boolean`)
- `DataSourcePanel` : `champs`, `endpointUpload`, `onImported`
- `ScenarioSelect` : `options`, `value`, `onChange`, `libelle`, `children`
- `RunButton` : `onClick`, `chargement`, `disabled`, `libelle`
- `Verdict` : `statut`, `texte`
- `SummaryList` : `items` (`[{ label, valeur, unite }]`)
- `StatusMark` : `statut` (`'optimal' | 'infaisable' | 'limite_temps'`)
- `Figure` : `titre`, `sousTitre`, `data`, `layout`, `source`, `hauteur`, `onClick`, `actions`
- `DataTable` : `colonnes` (`[{ cle, libelle, format, max, alignement }]`), `lignes`, `onLigneClick`, `ligneActive`
- `AileTag` : `aile` (`'A' | 'B' | 'C'`), constante `AILE_COULEURS`
- `ExportButtons` : `lignes`, `nomFichier`
- `ErrorSummary` : `titre`, `message`, `action`
- `EmptyState` : `message`
- `Tabs` : `onglets` (`[{ cle, libelle, badge? }]`), `actif`, `onChange`

## Helpers API (`src/components/ui.jsx`)
- `getJson(url, params)` : `Promise<object>` — requête GET relative, lève `Error(message)` si HTTP ≠ 2xx ou `status === 'error'`.
- `postForm(url, formData)` : `Promise<object>` — requête POST `multipart/form-data` avec la même gestion d'erreur.
- `useRun()` : `{ lancer(url, params), resultat, chargement, erreur, reinitialiser }`.

## Règles de design
1. Couleurs d'aile (`AILE_COULEURS` : A bleu acier, B ocre, C brique) réservées exclusivement aux ailes.
2. Aucune carte blanche, aucune ombre portée, aucun dégradé ; séparer les sections par `48px` et un filet `1px`.
3. Phrase de résultat (`Verdict`) en tête des résultats : statut, temps de résolution et 1 à 2 faits clés.
4. Titres de figures (`Figure`) formulés comme la conclusion en une phrase (ex. « L'aile B est occupée à 94 % »).
5. Indiquer systématiquement la source sous chaque figure (`Données : …, scénario …`).
6. Ton direct, phrases courtes, verbes à l'actif, casse normale (pas de libellés en MAJUSCULES).
7. Statuts toujours exprimés par pictogramme et mot (`StatusMark`), jamais par la couleur seule.
8. Chiffres tabulaires (`tabular-nums`) et alignement à droite dans les tableaux et listes d'indicateurs.

## Exemple minimal de module (`src/modules/Module1.jsx`)
```jsx
import { useState } from 'react';
import {
  AILE_COULEURS, AileTag, DataSourcePanel, DataTable, EmptyState,
  ErrorSummary, ExportButtons, Figure, ModulePage, RunButton,
  ScenarioSelect, StatusMark, SummaryList, Tabs, Verdict, useRun,
} from '../components/ui';

export function Module1({ onNavigate }) {
  const [scenario, setScenario] = useState('base');
  const [uploadId, setUploadId] = useState(null);
  const [onglet, setOnglet] = useState('resultats');
  const { lancer, resultat, chargement, erreur } = useRun();

  const panneau = (
    <>
      <DataSourcePanel
        champs={[{ cle: 'residents', libelle: 'Résidents (CSV)' }]}
        endpointUpload="/api/module_1/upload"
        onImported={(id) => setUploadId(id)}
      />
      <ScenarioSelect
        options={[{ cle: 'base', libelle: 'Base' }, { cle: 'pic', libelle: 'Pic' }]}
        value={scenario}
        onChange={setScenario}
      />
      <RunButton onClick={() => lancer('/api/module_1/run', { scenario, upload_id: uploadId })} chargement={chargement} />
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
        <EmptyState message="Choisissez un scénario puis lancez l'optimisation." />
      ) : (
        <>
          <Verdict statut={resultat.statut} texte={resultat.verdict} />
          <Tabs onglets={[{ cle: 'resultats', libelle: 'Résultats' }, { cle: 'details', libelle: 'Détails' }]} actif={onglet} onChange={setOnglet} />
          {onglet === 'resultats' ? (
            <>
              <SummaryList items={[{ label: 'Statut', valeur: <StatusMark statut={resultat.statut} /> }, { label: 'Aile critique', valeur: <AileTag aile="B" /> }]} />
              <Figure
                titre="L'aile B concentre la majorité des affectations"
                sousTitre="Nombre de résidents par aile"
                data={[{ type: 'bar', x: ['A', 'B', 'C'], y: resultat.occupation, marker: { color: [AILE_COULEURS.A, AILE_COULEURS.B, AILE_COULEURS.C] } }]}
                source={`Données : ${uploadId ? 'importées' : 'par défaut'}, scénario ${scenario}`}
              />
            </>
          ) : (
            <div className="cdrs-section">
              <ExportButtons lignes={resultat.lignes} nomFichier="residents_affectes" />
              <DataTable colonnes={[{ cle: 'id', libelle: 'Résident' }, { cle: 'aile', libelle: 'Aile', format: 'aile' }]} lignes={resultat.lignes} />
            </div>
          )}
        </>
      )}
    </ModulePage>
  );
}
```
