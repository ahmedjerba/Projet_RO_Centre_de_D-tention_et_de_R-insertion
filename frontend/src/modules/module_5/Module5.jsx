import { useEffect, useId, useMemo, useState } from 'react';
import {
  AILE_COULEURS,
  DataTable,
  EmptyState,
  ErrorSummary,
  ExportButtons,
  Figure,
  ModulePage,
  RunButton,
  RunProgress,
  Section,
  StatStrip,
  Tabs,
  getJson,
} from '../../components/ui';
import './Module5.css';
 
const ENDPOINT = '/api/module_5/run';
 
const DEFAUT_T_MAX = 30;
const DEFAUT_TIME_LIMIT = 60;
const DEFAUT_IMPORTANCE = 1;
 
const PALETTE_AILES = [
  '#2F6F8F',
  '#B5651D',
  '#4C8C4A',
  '#8E5A9B',
  '#C2A100',
  '#B23A48',
  '#3D5A80',
  '#6B705C',
];
 
const COULEUR_ARC_RETENU = '#20262E';
const COULEUR_ARC_POSSIBLE = 'rgba(32, 38, 46, 0.18)';
 
const LARGEUR_COLONNE = 3.4;
const ECART_RANGEES = 2.6;
const MAX_AILES_PAR_RANGEE = 5;
 
function fmt(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('fr-FR');
}
 
function fmt1(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return (Math.round(Number(n) * 10) / 10).toLocaleString('fr-FR');
}
 
function couleurAile(aile, index) {
  return AILE_COULEURS?.[aile] || PALETTE_AILES[index % PALETTE_AILES.length];
}
 
function cleNonOrientee(a, b) {
  return [String(a), String(b)].sort().join('\u0000');
}
 
// Les clés du dictionnaire des distances viennent d'un tuple Python sérialisé :
// on essaie plusieurs formats courants, dans les deux sens.
function chercherDistance(distances, a, b) {
  if (!distances) return null;
  const formats = [
    (x, y) => `${x},${y}`,
    (x, y) => `${x}, ${y}`,
    (x, y) => `(${x}, ${y})`,
    (x, y) => `(${x},${y})`,
    (x, y) => `('${x}', '${y}')`,
    (x, y) => `(${x}, '${y}')`,
    (x, y) => `('${x}', ${y})`,
    (x, y) => JSON.stringify([x, y]),
    (x, y) => `${x}-${y}`,
    (x, y) => `${x}_${y}`,
    (x, y) => `${x}|${y}`,
    (x, y) => `${x}->${y}`,
    (x, y) => `${x} ${y}`,
  ];
  const sens = [
    [a, b],
    [b, a],
  ];
  for (const [x, y] of sens) {
    for (const f of formats) {
      const v = distances[f(x, y)];
      if (v !== undefined && v !== null) return Number(v);
    }
  }
  return null;
}
 
function normaliserArcs(liste) {
  if (!Array.isArray(liste)) return [];
  return liste
    .map((arc) => (Array.isArray(arc) ? [String(arc[0]), String(arc[1])] : null))
    .filter((arc) => arc && arc[0] !== arc[1]);
}
 
function construireGraphe(d) {
  const arcsPossibles = normaliserArcs(d.arcs_aut);
  const arcsRetenus = normaliserArcs(d.arcs);
  const points = (d.points || []).map(String);
  const priorites = d.priorites || {};
 
  const visites = new Set((d.visites || []).map(String));
  arcsRetenus.forEach(([a, b]) => {
    visites.add(a);
    visites.add(b);
  });
 
  // Groupes : une allée = un cluster, les points hors allée sont regroupés à part.
  const ailesCles = Object.keys(d.points_by_aile || {});
  const dejaClasses = new Set();
  const groupes = ailesCles.map((aile) => {
    const pts = (d.points_by_aile[aile] || []).map(String);
    pts.forEach((p) => dejaClasses.add(p));
    return { cle: aile, libelle: `Allée ${aile}`, points: pts };
  });
  const orphelins = points.filter((p) => !dejaClasses.has(p));
  if (orphelins.length > 0) {
    groupes.push({ cle: 'hors_aile', libelle: 'Hors allée', points: orphelins });
  }
 
  // Positions : une colonne par allée, grille de plusieurs rangées si besoin.
  const positions = {};
  const aileDuPoint = {};
  const shapes = [];
  const annotations = [];
  const nbCol = Math.max(1, Math.min(groupes.length, MAX_AILES_PAR_RANGEE));
  let yDebut = 0;
 
  for (let debut = 0; debut < groupes.length; debut += nbCol) {
    const rangee = groupes.slice(debut, debut + nbCol);
    const hauteur = Math.max(1, ...rangee.map((g) => g.points.length));
 
    rangee.forEach((groupe, col) => {
      const indexGlobal = debut + col;
      const couleur = couleurAile(groupe.cle, indexGlobal);
      const xCentre = col * LARGEUR_COLONNE;
 
      groupe.points.forEach((p, i) => {
        const decalage = i % 2 === 0 ? -0.35 : 0.35;
        positions[p] = { x: xCentre + decalage, y: -(yDebut + i), cote: decalage < 0 ? 'left' : 'right' };
        aileDuPoint[p] = groupe.libelle;
      });
 
      const haut = -yDebut + 0.7;
      const bas = -(yDebut + Math.max(groupe.points.length, 1) - 1) - 0.7;
      shapes.push({
        type: 'rect',
        xref: 'x',
        yref: 'y',
        x0: xCentre - 1.3,
        x1: xCentre + 1.3,
        y0: bas,
        y1: haut,
        fillcolor: couleur,
        opacity: 0.08,
        line: { width: 0 },
        layer: 'below',
      });
      annotations.push({
        x: xCentre,
        y: haut + 0.1,
        xref: 'x',
        yref: 'y',
        text: groupe.libelle,
        showarrow: false,
        xanchor: 'center',
        yanchor: 'bottom',
        font: { size: 13, color: couleur },
      });
    });
 
    yDebut += hauteur + ECART_RANGEES;
  }
 
  const hauteurTotale = yDebut;
 
  // Arcs possibles (dédoublonnés sans tenir compte du sens).
  const retenusNonOrientes = new Set(arcsRetenus.map(([a, b]) => cleNonOrientee(a, b)));
  const vusPossibles = new Set();
  const possiblesUniques = [];
  arcsPossibles.forEach(([a, b]) => {
    const cle = cleNonOrientee(a, b);
    if (!vusPossibles.has(cle) && positions[a] && positions[b]) {
      vusPossibles.add(cle);
      possiblesUniques.push([a, b]);
    }
  });
 
  const tracerLignes = (arcs) => {
    const x = [];
    const y = [];
    arcs.forEach(([a, b]) => {
      if (!positions[a] || !positions[b]) return;
      x.push(positions[a].x, positions[b].x, null);
      y.push(positions[a].y, positions[b].y, null);
    });
    return { x, y };
  };
 
  const lignesPossibles = tracerLignes(possiblesUniques);
  const arcsRetenusAffichables = arcsRetenus.filter(([a, b]) => positions[a] && positions[b]);
  const lignesRetenues = tracerLignes(arcsRetenusAffichables);
 
  // Points d'accroche invisibles au milieu des arcs pour afficher la durée au survol.
  const milieux = possiblesUniques.map(([a, b]) => {
    const duree = chercherDistance(d.distances, a, b);
    const retenu = retenusNonOrientes.has(cleNonOrientee(a, b));
    return {
      x: (positions[a].x + positions[b].x) / 2,
      y: (positions[a].y + positions[b].y) / 2,
      texte: `${a} – ${b}<br>${duree === null ? 'durée inconnue' : `${fmt1(duree)} min`}${
        retenu ? '<br>Arc retenu' : ''
      }`,
    };
  });
 
  // Flèches de sens sur les arcs retenus.
  arcsRetenusAffichables.forEach(([a, b]) => {
    annotations.push({
      x: positions[b].x,
      y: positions[b].y,
      ax: positions[a].x,
      ay: positions[a].y,
      xref: 'x',
      yref: 'y',
      axref: 'x',
      ayref: 'y',
      showarrow: true,
      arrowhead: 2,
      arrowsize: 1.1,
      arrowwidth: 0.5,
      arrowcolor: COULEUR_ARC_RETENU,
      standoff: 16,
      startstandoff: 0,
      text: '',
    });
  });
 
  // Taille des marqueurs proportionnelle à la priorité.
  const valeursPriorite = points.map((p) => Number(priorites[p]) || 0);
  const pMin = Math.min(...valeursPriorite, 0);
  const pMax = Math.max(...valeursPriorite, 1);
  const taille = (p) => 11 + (((Number(priorites[p]) || 0) - pMin) / (pMax - pMin || 1)) * 17;
 
  const construireTracePoints = (liste, estVisite) => {
    const pts = liste.filter((p) => positions[p]);
    const couleurs = pts.map((p) => {
      const indexAile = groupes.findIndex((g) => g.libelle === aileDuPoint[p]);
      return couleurAile(groupes[indexAile]?.cle, indexAile);
    });
    return {
      type: 'scatter',
      mode: 'markers+text',
      name: estVisite ? 'Point visité' : 'Point non visité',
      x: pts.map((p) => positions[p].x),
      y: pts.map((p) => positions[p].y),
      text: pts,
      textposition: pts.map((p) => (positions[p].cote === 'left' ? 'middle left' : 'middle right')),
      textfont: { size: 11, color: 'rgba(32, 38, 46, 0.85)' },
      hovertext: pts.map(
        (p) =>
          `Point ${p}<br>${aileDuPoint[p]}<br>Priorité ${fmt(priorites[p])}<br>${
            estVisite ? 'Visité' : 'Non visité'
          }`
      ),
      hoverinfo: 'text',
      marker: {
        symbol: 'circle',
        size: pts.map(taille),
        color: estVisite ? couleurs : 'rgba(251, 251, 250, 1)',
        line: { width: estVisite ? 2 : 2, color: estVisite ? COULEUR_ARC_RETENU : couleurs },
      },
    };
  };
 
  const data = [
    {
      type: 'scatter',
      mode: 'lines',
      name: 'Liaisons possibles',
      x: lignesPossibles.x,
      y: lignesPossibles.y,
      line: { width: 1, color: COULEUR_ARC_POSSIBLE },
      hoverinfo: 'skip',
    },
    {
      type: 'scatter',
      mode: 'markers',
      name: 'Durée des liaisons',
      showlegend: false,
      x: milieux.map((m) => m.x),
      y: milieux.map((m) => m.y),
      hovertext: milieux.map((m) => m.texte),
      hoverinfo: 'text',
      marker: { size: 12, opacity: 0 },
    },
    {
      type: 'scatter',
      mode: 'lines',
      name: 'Arcs retenus',
      x: lignesRetenues.x,
      y: lignesRetenues.y,
      line: { width: 3.5, color: COULEUR_ARC_RETENU },
      hoverinfo: 'skip',
    },
    construireTracePoints(
      points.filter((p) => !visites.has(p)),
      false
    ),
    construireTracePoints(
      points.filter((p) => visites.has(p)),
      true
    ),
  ];
 
  const layout = {
    margin: { t: 16, r: 16, b: 48, l: 16 },
    xaxis: { visible: false },
    yaxis: { visible: false },
    showlegend: true,
    legend: { orientation: 'h', y: -0.04 },
    hovermode: 'closest',
    shapes,
    annotations,
  };
 
  const hauteur = Math.min(1000, Math.max(440, Math.round(hauteurTotale * 38 + 140)));
 
  const lignesPoints = points.map((p) => ({
    point: p,
    aile: aileDuPoint[p] || '—',
    priorite: Number(priorites[p]) || 0,
    visite: visites.has(p) ? 'Oui' : 'Non',
  }));
 
  const lignesArcs = arcsRetenus.map(([a, b]) => ({
    de: a,
    vers: b,
    duree: chercherDistance(d.distances, a, b),
  }));
 
  const prioVisites = lignesPoints.filter((l) => l.visite === 'Oui').map((l) => l.priorite);
  const prioNon = lignesPoints.filter((l) => l.visite === 'Non').map((l) => l.priorite);
  const moyenne = (t) => (t.length ? t.reduce((s, v) => s + v, 0) / t.length : null);
 
  return {
    data,
    layout,
    hauteur,
    lignesPoints,
    lignesArcs,
    ailes: ailesCles,
    stats: {
      nbPoints: points.length,
      nbVisites: prioVisites.length,
      nbNonVisites: prioNon.length,
      nbArcs: arcsRetenus.length,
      prioriteMoyVisites: moyenne(prioVisites),
      prioriteMoyNon: moyenne(prioNon),
    },
  };
}
 
export function Module5({ onNavigate }) {
  const tMaxId = useId();
  const tlId = useId();
  const impId = useId();
  const nomId = useId();
 
  const [nom, setNom] = useState('base');
  const [tMax, setTMax] = useState(DEFAUT_T_MAX);
  const [timeLimit, setTimeLimit] = useState(DEFAUT_TIME_LIMIT);
  const [importance, setImportance] = useState(DEFAUT_IMPORTANCE);
  const [secRaise, setSecRaise] = useState({});
 
  const [onglet, setOnglet] = useState('graphe');
  const [donnees, setDonnees] = useState(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState(null);
 
  const construireParamsApi = () => {
    const params = {};
    if (nom && nom !== 'base') params.nom = nom;
    if (tMax !== DEFAUT_T_MAX) params.t_max = tMax;
    if (timeLimit !== DEFAUT_TIME_LIMIT) params.time_limit = timeLimit;
    if (importance !== DEFAUT_IMPORTANCE) params.importance_priorite = importance;
    const raise = Object.fromEntries(
      Object.entries(secRaise).filter(([, v]) => v !== '' && v !== undefined)
    );
    if (Object.keys(raise).length > 0) params.sec_raise = JSON.stringify(raise);
    return params;
  };
 
  const lancer = async () => {
    setChargement(true);
    setErreur(null);
    try {
      const data = await getJson(ENDPOINT, construireParamsApi());
      setDonnees(data);
    } catch (err) {
      setErreur(err instanceof Error ? err.message : String(err));
    } finally {
      setChargement(false);
    }
  };
 
  // Chargement initial avec les paramètres par défaut.
  useEffect(() => {
    lancer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
 
  const graphe = useMemo(() => (donnees ? construireGraphe(donnees) : null), [donnees]);
 
  const reinitialiserParametres = () => {
    setNom('base');
    setTMax(DEFAUT_T_MAX);
    setTimeLimit(DEFAUT_TIME_LIMIT);
    setImportance(DEFAUT_IMPORTANCE);
    setSecRaise({});
  };
 
  const ailesDisponibles = graphe?.ailes || [];
 
  const panneau = (
    <>
      <div className="m5-param-champ">
        <label htmlFor={nomId} className="m5-param-label">
          Nom du scénario
        </label>
        <input
          id={nomId}
          type="text"
          className="m5-param-input"
          value={nom}
          onChange={(e) => setNom(e.target.value)}
        />
      </div>
 
      <div className="m5-param-champ">
        <label htmlFor={tMaxId} className="m5-param-label">
          Durée totale maximale (min)
        </label>
        <input
          id={tMaxId}
          type="number"
          min={1}
          step={1}
          className="m5-param-input tabular-nums"
          value={tMax}
          onChange={(e) => setTMax(Number(e.target.value))}
        />
      </div>
 
      <div className="m5-param-champ">
        <label htmlFor={impId} className="m5-param-label">
          Importance de la priorité
        </label>
        <input
          id={impId}
          type="number"
          min={0}
          step={0.1}
          className="m5-param-input tabular-nums"
          value={importance}
          onChange={(e) => setImportance(Number(e.target.value))}
        />
      </div>
 
      <div className="m5-param-champ">
        <div className="m5-range-header">
          <label htmlFor={tlId} className="m5-param-label">
            Durée limite du solveur
          </label>
          <output htmlFor={tlId} className="m5-range-output tabular-nums">
            {timeLimit} s
          </output>
        </div>
        <input
          id={tlId}
          type="range"
          min={5}
          max={300}
          step={5}
          className="m5-range-input"
          value={timeLimit}
          onChange={(e) => setTimeLimit(Number(e.target.value))}
        />
      </div>
 
      {ailesDisponibles.map((aile) => (
        <div key={aile} className="m5-param-champ">
          <label htmlFor={`m5-raise-${aile}`} className="m5-param-label">
            Minimum de rondes, allée {aile}
          </label>
          <input
            id={`m5-raise-${aile}`}
            type="number"
            min={0}
            step={1}
            placeholder="Valeur par défaut"
            className="m5-param-input tabular-nums"
            value={secRaise[aile] ?? ''}
            onChange={(e) =>
              setSecRaise((prev) => ({
                ...prev,
                [aile]: e.target.value === '' ? '' : Number(e.target.value),
              }))
            }
          />
        </div>
      ))}
 
      <button
        type="button"
        className="cdrs-btn cdrs-btn--secondary m5-reset-params"
        onClick={reinitialiserParametres}
      >
        Réinitialiser les paramètres
      </button>
      <RunButton onClick={lancer} chargement={chargement}/>
    </>
  );
 
  const stats = graphe?.stats;
  const titreGraphe = stats
    ? `${fmt(stats.nbVisites)} points sur ${fmt(stats.nbPoints)} sont surveillés en ${fmt1(
        donnees.resultat
      )} minutes`
    : '';
 
  return (
    <ModulePage
      titre="M5 Rondes de surveillance"
      typeModele="PLNE"
      description="Choisit les liaisons à parcourir entre les points de surveillance de chaque allée afin de couvrir les points les plus prioritaires, tout en limitant la durée totale de la ronde."
      recoitDe={[{ id: 1, libelle: 'M1 Affectation des résidents' }]}
      envoieA={[]}
      entrees={['points_surveillance', 'distances']}
      sorties={['rondes.json', 'cout_total.json']}
      ailesActives={ailesDisponibles.length > 0 ? ailesDisponibles : ['A', 'B', 'C']}
      panneau={panneau}
      onNavigate={onNavigate}
    >
      <RunProgress actif={chargement} />
 
      <Tabs
        onglets={[
          { cle: 'graphe', libelle: 'Graphe' },
          { cle: 'donnees', libelle: 'Données' },
        ]}
        actif={onglet}
        onChange={setOnglet}
      />
 
      <ErrorSummary
        message={erreur}
        action="Vérifiez que le backend tourne (python app.py dans backend/) et que les paramètres du scénario sont valides."
      />
 
      {!donnees && !erreur && !chargement ? (
        <EmptyState message="Lancez le calcul pour afficher les points de surveillance et les arcs retenus." />
      ) : null}
 
      {graphe ? (
        <>
          {onglet === 'graphe' ? (
            <>
              <StatStrip
                items={[
                  { label: 'Durée totale', valeur: donnees.resultat, unite: 'min', animer: true },
                  {
                    label: 'Points visités',
                    valeur: stats.nbVisites,
                    detail: `sur ${fmt(stats.nbPoints)} points`,
                  },
                  { label: 'Arcs retenus', valeur: stats.nbArcs },
                  {
                    label: 'Priorité moyenne visitée',
                    valeur: fmt1(stats.prioriteMoyVisites),
                    detail: `non visités : ${fmt1(stats.prioriteMoyNon)}`,
                  },
                ]}
              />
 
              <Section titre="Graphe des rondes">
                <Figure
                  titre={titreGraphe}
                  sousTitre="Un groupe par allée. La taille d'un point reflète sa priorité. Point plein : visité. Point vide : non visité. Trait épais : arc retenu, trait fin : liaison possible."
                  data={graphe.data}
                  layout={graphe.layout}
                  hauteur={graphe.hauteur}
                  source={`Données : API, scénario ${nom || 'base'}. Les positions sont calculées pour la lisibilité, elles ne reflètent pas le plan réel.`}
                />
              </Section>
            </>
          ) : null}
 
          {onglet === 'donnees' ? (
            <>
              <Section
                titre="Points de surveillance"
                actions={
                  <ExportButtons lignes={graphe.lignesPoints} nomFichier="module5_points" />
                }
              >
                <DataTable
                  colonnes={[
                    { cle: 'point', libelle: 'Point' },
                    { cle: 'aile', libelle: 'Allée' },
                    {
                      cle: 'priorite',
                      libelle: 'Priorité',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    { cle: 'visite', libelle: 'Visité' },
                  ]}
                  lignes={graphe.lignesPoints}
                />
              </Section>
 
              <Section
                titre="Arcs retenus"
                actions={<ExportButtons lignes={graphe.lignesArcs} nomFichier="module5_arcs" />}
              >
                <DataTable
                  colonnes={[
                    { cle: 'de', libelle: 'De' },
                    { cle: 'vers', libelle: 'Vers' },
                    {
                      cle: 'duree',
                      libelle: 'Durée (min)',
                      alignement: 'droite',
                      format: (v) => fmt1(v),
                    },
                  ]}
                  lignes={graphe.lignesArcs}
                />
              </Section>
            </>
          ) : null}
        </>
      ) : null}
    </ModulePage>
  );
}
 