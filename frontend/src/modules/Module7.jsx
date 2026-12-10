import { useEffect, useMemo, useState } from 'react';
import {
  DataSourcePanel,
  DataTable,
  EmptyState,
  ErrorSummary,
  ExportButtons,
  Figure,
  ModulePage,
  RunButton,
  RunProgress,
  ScenarioSelect,
  Section,
  StatStrip,
  Tabs,
  Verdict,
  getJson,
  useRun,
} from '../components/ui';

const SCENARIOS = [
  { cle: 'base', libelle: 'Base (flotte nominale, fenêtre 60 min)' },
  { cle: 'panne_vehicule', libelle: 'Scénario 1 — Véhicule en panne (V01)' },
  { cle: 'fenetres_reduites', libelle: 'Scénario 2 — Fenêtres réduites (-30 min)' },
  { cle: 'personnalise', libelle: 'Personnalisé' },
];

const ONGLETS = [
  { cle: 'carte', libelle: 'Carte Folium' },
  { cle: 'tournees', libelle: 'Tournées & Graphique' },
  { cle: 'transferts', libelle: 'Affectations des transferts' },
  { cle: 'comparaison', libelle: 'Comparaison scénarios' },
];

const CHAMPS_IMPORT = [
  { cle: 'transferts', libelle: 'transferts.csv', obligatoire: false },
  { cle: 'vehicules', libelle: 'vehicules.csv', obligatoire: false },
  { cle: 'destinations', libelle: 'destinations.csv', obligatoire: false },
  { cle: 'distances_externes', libelle: 'distances_externes.csv', obligatoire: false },
  { cle: 'residents', libelle: 'residents.csv', obligatoire: false },
];

const COLONNES_ROUTES = [
  { cle: 'date', libelle: 'Date' },
  { cle: 'id_vehicule', libelle: 'Véhicule' },
  { cle: 'type_vehicule', libelle: 'Type' },
  { cle: 'nb_residents', libelle: 'Résidents', alignement: 'droite' },
  { cle: 'capacite', libelle: 'Capacité', alignement: 'droite' },
  { cle: 'distance_km', libelle: 'Distance (km)', alignement: 'droite' },
  { cle: 'duree_min', libelle: 'Durée (min)', alignement: 'droite' },
  { cle: 'cout', libelle: 'Coût (€)', alignement: 'droite' },
  { cle: 'trajet', libelle: 'Séquence' },
];

const COLONNES_TRANSFERTS = [
  { cle: 'date', libelle: 'Date' },
  { cle: 'id_transfert', libelle: 'Transfert' },
  { cle: 'id_resident', libelle: 'Résident' },
  { cle: 'profil_securitaire', libelle: 'Profil séc.', alignement: 'droite' },
  { cle: 'id_vehicule', libelle: 'Véhicule' },
  { cle: 'destination_nom', libelle: 'Destination' },
  { cle: 'heure_arrivee', libelle: 'Arrivée' },
  { cle: 'heure_requise', libelle: 'Requise' },
];

const COLONNES_COMP = [
  { cle: 'label', libelle: 'Scénario' },
  { cle: 'status', libelle: 'Statut' },
  { cle: 'cout_total', libelle: 'Coût (€)', alignement: 'droite' },
  { cle: 'distance_totale_km', libelle: 'Distance (km)', alignement: 'droite' },
  { cle: 'nb_tournees', libelle: 'Tournées', alignement: 'droite' },
  { cle: 'fenetre_min', libelle: 'Fenêtre (min)', alignement: 'droite' },
  { cle: 'temps_s', libelle: 'Temps (s)', alignement: 'droite' },
];

export function Module7() {
  const [scenario, setScenario] = useState('base');
  const [vehiculePanne, setVehiculePanne] = useState('');
  const [reductionFenetre, setReductionFenetre] = useState(0);
  const [onglet, setOnglet] = useState('carte');
  const [vehiculesDispo, setVehiculesDispo] = useState([]);
  const [configInfo, setConfigInfo] = useState(null);
  const [compData, setCompData] = useState(null);
  const [compLoading, setCompLoading] = useState(false);
  const [compError, setCompError] = useState(null);

  const {
    lancer: executerRun,
    resultat: data,
    chargement: loading,
    erreur: error,
  } = useRun();

  useEffect(() => {
    getJson('/api/module_7/config')
      .then((res) => {
        setConfigInfo(res);
        if (res?.vehicules) {
          setVehiculesDispo(res.vehicules.filter((v) => Number(v.disponible) === 1));
        }
      })
      .catch(() => {});
    executerRun('/api/module_7/run', { scenario: 'base' });
  }, [executerRun]);

  const lancer = () => {
    const params = { scenario };
    if (scenario === 'personnalise') {
      if (vehiculePanne) params.vehicule_panne = vehiculePanne;
      params.reduction_fenetre_min = reductionFenetre;
    }
    executerRun('/api/module_7/run', params);
  };

  const lancerComparaison = async () => {
    setCompLoading(true);
    setCompError(null);
    try {
      const res = await getJson('/api/module_7/compare');
      setCompData(res.comparaison || []);
    } catch (err) {
      setCompError(err.message);
    } finally {
      setCompLoading(false);
    }
  };

  const routesFormatees = useMemo(() => {
    if (!data?.routes) return [];
    return data.routes.map((r) => ({
      ...r,
      trajet: (r.sequence_destinations || []).join(' → '),
    }));
  }, [data]);

  const statsVehicules = useMemo(() => {
    if (!data?.routes) return { noms: [], couts: [], distances: [] };
    const map = {};
    data.routes.forEach((r) => {
      if (!map[r.id_vehicule]) {
        map[r.id_vehicule] = { cout: 0, dist: 0 };
      }
      map[r.id_vehicule].cout += Number(r.cout || 0);
      map[r.id_vehicule].dist += Number(r.distance_km || 0);
    });
    const noms = Object.keys(map).sort();
    return {
      noms,
      couts: noms.map((n) => Number(map[n].cout.toFixed(2))),
      distances: noms.map((n) => Number(map[n].dist.toFixed(1))),
    };
  }, [data]);

  const kpis = data
    ? [
        { libelle: 'Coût total', valeur: data.cout_total != null ? `${data.cout_total} €` : '—' },
        { libelle: 'Distance totale', valeur: data.distance_totale_km != null ? `${data.distance_totale_km} km` : '—' },
        { libelle: 'Tournées', valeur: data.nb_tournees ?? '—' },
        { libelle: 'Transferts', valeur: data.nb_transferts ?? '—' },
        { libelle: 'Temps solveur', valeur: data.temps_s != null ? `${data.temps_s} s` : '—' },
      ]
    : [];

  return (
    <ModulePage
      titre="M7 — Transport et escortes"
      typeModele="PLNE (VRPTW)"
      description="Planifie les tournées des véhicules d'escorte depuis le CDRS vers les tribunaux, hôpitaux et autres établissements au moindre coût kilométrique, sous contraintes de capacité, fenêtres horaires et séparation sécuritaire."
      entrees={[
        'vehicules.csv',
        'destinations.csv',
        'distances_externes.csv',
        'transferts.csv',
        'residents.csv',
      ]}
      sorties={['tournees_transport.csv', 'cout_total.json', 'carte_tournees.html']}
    >
      <Section
        titre="Paramétrage & Exécution"
        description={
          configInfo
            ? `Données par défaut chargées depuis data/input/ (${configInfo.nb_transferts} transferts, ${vehiculesDispo.length} véhicules disponibles, ${configInfo.destinations?.length ?? 0} sites).`
            : "Données par défaut chargées depuis data/input/."
        }
        actions={<RunButton onClick={lancer} chargement={loading} />}
      >
        <ScenarioSelect options={SCENARIOS} value={scenario} onChange={setScenario}>
          {scenario === 'personnalise' && (
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '8px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.9rem' }}>
                Véhicule en panne
                <select
                  value={vehiculePanne}
                  onChange={(e) => setVehiculePanne(e.target.value)}
                  className="cdrs-scenario-select__select"
                >
                  <option value="">Aucun</option>
                  {vehiculesDispo.map((v) => (
                    <option key={v.id_vehicule} value={v.id_vehicule}>
                      {v.id_vehicule} ({v.type}, cap. {v.capacite_personnes})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.9rem' }}>
                Réduction fenêtre (min)
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={5}
                  value={reductionFenetre}
                  onChange={(e) => setReductionFenetre(Number(e.target.value))}
                  className="cdrs-scenario-select__select"
                />
              </label>
            </div>
          )}
        </ScenarioSelect>
        <details style={{ marginTop: '12px' }}>
          <summary style={{ cursor: 'pointer', fontSize: '0.9rem', fontWeight: 500 }}>
            Importer d&apos;autres fichiers CSV (optionnel — ceux de data/input/ sont utilisés par défaut)
          </summary>
          <div style={{ marginTop: '10px' }}>
            <DataSourcePanel
              champs={CHAMPS_IMPORT}
              endpointUpload="/api/module_7/upload"
              onImported={() => lancer()}
            />
          </div>
        </details>
        <RunProgress actif={loading} />
        {error && <ErrorSummary message={error} />}
      </Section>

      {!data && !loading && (
        <EmptyState message="Sélectionnez un scénario et cliquez sur « Lancer l'optimisation » pour calculer les tournées." />
      )}

      {data && (
        <Section
          titre="Résultats de l'optimisation"
          actions={
            <ExportButtons
              lignes={data.resultats || []}
              nomFichier={`m7_tournees_${data.scenario || 'base'}`}
            />
          }
        >
          <Verdict
            statut={data.status}
            texte={
              data.status === 'optimal'
                ? `Solution optimale trouvée (${data.num_vars} variables, ${data.num_constrs} contraintes).`
                : data.message || `Statut : ${data.status}`
            }
          />
          <StatStrip items={kpis} />

          {data.status === 'infeasible' && data.contraintes_en_conflit?.length > 0 && (
            <ErrorSummary
              titre="Contraintes en conflit (IIS)"
              message={data.contraintes_en_conflit.join(' | ')}
            />
          )}

          <Tabs onglets={ONGLETS} actif={onglet} onChange={setOnglet} />

          {onglet === 'carte' && (
            <div style={{ marginTop: '16px' }}>
              {data.map_html ? (
                <iframe
                  title="Carte Folium des tournées M7"
                  srcDoc={data.map_html}
                  style={{
                    width: '100%',
                    height: '520px',
                    border: '1px solid rgba(32, 38, 46, 0.15)',
                    borderRadius: '8px',
                  }}
                />
              ) : (
                <EmptyState message="Aucune carte générée pour ce scénario." />
              )}
            </div>
          )}

          {onglet === 'tournees' && (
            <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <Figure
                titre="Coût et distance par véhicule"
                sousTitre={`Scénario : ${data.scenario} — fenêtre ${data.fenetre_min} min`}
                data={[
                  {
                    type: 'bar',
                    name: 'Coût (€)',
                    x: statsVehicules.noms,
                    y: statsVehicules.couts,
                    marker: { color: '#3B6EA5' },
                  },
                  {
                    type: 'bar',
                    name: 'Distance (km)',
                    x: statsVehicules.noms,
                    y: statsVehicules.distances,
                    marker: { color: '#C98B2B' },
                  },
                ]}
                layout={{ barmode: 'group', showlegend: true }}
              />
              <DataTable colonnes={COLONNES_ROUTES} lignes={routesFormatees} />
            </div>
          )}

          {onglet === 'transferts' && (
            <div style={{ marginTop: '16px' }}>
              <DataTable colonnes={COLONNES_TRANSFERTS} lignes={data.resultats || []} />
            </div>
          )}

          {onglet === 'comparaison' && (
            <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <RunButton
                  onClick={lancerComparaison}
                  chargement={compLoading}
                  libelle="Comparer Base / Panne / Fenêtres -30 min"
                />
              </div>
              {compError && <ErrorSummary message={compError} />}
              {compData && (
                <>
                  <Figure
                    titre="Comparaison des coûts totaux par scénario"
                    data={[
                      {
                        type: 'bar',
                        x: compData.map((c) => c.label),
                        y: compData.map((c) => c.cout_total),
                        marker: { color: ['#3B6EA5', '#B5473A', '#C98B2B'] },
                      },
                    ]}
                    layout={{ yaxis: { title: 'Coût (€)' } }}
                  />
                  <DataTable colonnes={COLONNES_COMP} lignes={compData} />
                </>
              )}
            </div>
          )}
        </Section>
      )}
    </ModulePage>
  );
}
