import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AILE_COULEURS,
  DataSourcePanel,
  DataTable,
  Delta,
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
  SummaryList,
  Tabs,
  Verdict,
  getJson,
  useRun,
} from '../../components/ui';
import './Module5.css';

const STATUT_MAP = {
  optimal: 'optimal',
  infeasible: 'infaisable',
  time_limit: 'limite_temps',
};

const STATUT_LIBELLES = {
  optimal: 'Optimal',
  infeasible: 'Infaisable',
  time_limit: 'Limite de temps',
};

const GRAVITE_ORDRE = { bloquant: 0, attention: 1, info: 2 };
const GRAVITE_LIBELLES = { bloquant: 'Bloquant', attention: 'Attention', info: 'Information' };

const DEFAUT_T_MAX = 60;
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

function convertirStatut(apiStatus) {
  return STATUT_MAP[apiStatus] || apiStatus || 'optimal';
}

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

function formaterSecRaise(secRaise) {
  if (!secRaise || Object.keys(secRaise).length === 0) return '';
  return Object.entries(secRaise)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([a, val]) => `${a} ≥ ${val}`)
    .join(', ');
}

function construireEtiquetteRun(resultat, scenarios) {
  const prm = resultat?.parametres || {};
  const scObj = scenarios.find((s) => s.cle === (prm.scenario_cle || resultat?.scenario_cle));
  const libSc = scObj ? scObj.libelle : resultat?.scenario || 'Scénario';
  const source = prm.source || resultat?.source_donnees || 'par défaut';
  const tMax = fmt(prm.t_max ?? DEFAUT_T_MAX);
  const imp = fmt1(prm.importance_priorite ?? DEFAUT_IMPORTANCE);
  const raiseStr = formaterSecRaise(prm.sec_raise);
  return `${libSc}, ${source}, max ${tMax} min, priorité ×${imp}${raiseStr ? `, rondes ${raiseStr}` : ''}`;
}

function construireVerdict(resultat, stats) {
  if (!resultat) return '';
  const statut = resultat.status || 'optimal';
  if (statut === 'infeasible') {
    return resultat.message || 'Aucune tournée réalisable avec les contraintes de durée et de rondes actuelles.';
  }
  if (statut === 'time_limit' && (resultat.resultat === null || resultat.resultat === undefined)) {
    return resultat.message || 'Limite de temps atteinte sans solution réalisable.';
  }
  const duree = fmt1(resultat.resultat);
  const visites = fmt(stats?.nbVisites ?? resultat.kpi?.nb_visites ?? 0);
  const total = fmt(stats?.nbPoints ?? resultat.kpi?.nb_points ?? 0);
  const arcs = fmt(stats?.nbArcs ?? resultat.kpi?.nb_arcs ?? 0);
  const prefix = statut === 'time_limit' ? 'Limite de temps atteinte. Meilleure tournée : ' : 'Tournée calculée : ';
  return `${prefix}${visites} points sur ${total} surveillés via ${arcs} arcs en ${duree} min.`;
}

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
        positions[p] = {
          x: xCentre + decalage,
          y: -(yDebut + i),
          cote: decalage < 0 ? 'left' : 'right',
        };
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
        line: { width: 2, color: estVisite ? COULEUR_ARC_RETENU : couleurs },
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

function calculerComparaisonReference(ref, courant) {
  const refVisites = new Set((ref.visites || []).map(String));
  (ref.arcs || []).forEach(([a, b]) => {
    refVisites.add(String(a));
    refVisites.add(String(b));
  });

  const curVisites = new Set((courant.visites || []).map(String));
  (courant.arcs || []).forEach(([a, b]) => {
    curVisites.add(String(a));
    curVisites.add(String(b));
  });

  const tousPoints = new Set([
    ...(ref.points || []).map(String),
    ...(courant.points || []).map(String),
  ]);

  let ajoutes = 0;
  let retires = 0;
  const changements = [];

  tousPoints.forEach((p) => {
    const avant = refVisites.has(p);
    const apres = curVisites.has(p);
    if (avant !== apres) {
      if (apres) ajoutes += 1;
      else retires += 1;
      changements.push({
        point: p,
        priorite: Number(courant.priorites?.[p] ?? ref.priorites?.[p] ?? 0),
        avant: avant ? 'Visité' : 'Non visité',
        apres: apres ? 'Visité' : 'Non visité',
        mouvement: apres ? 'Ajouté à la ronde' : 'Retiré de la ronde',
      });
    }
  });

  const synthese = `${fmt(ajoutes)} point(s) ajouté(s) et ${fmt(retires)} point(s) retiré(s) par rapport à la référence. La durée totale passe de ${fmt1(ref.resultat)} min à ${fmt1(courant.resultat)} min.`;

  return {
    synthese,
    ajoutes,
    retires,
    changements,
  };
}

function GraviteIcon({ gravite }) {
  if (gravite === 'bloquant') {
    return (
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path d="M4.8 4.8L9.2 9.2M9.2 4.8L4.8 9.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (gravite === 'attention') {
    return (
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M7 1.5L13 12H1L7 1.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M7 5.5V8.2M7 10.2V10.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M7 6.2V10M7 4.2V4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function Module5({ onNavigate }) {
  const tMaxId = useId();
  const tlId = useId();
  const impId = useId();

  const [bornes, setBornes] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [scenario, setScenario] = useState('base');
  const [tMax, setTMax] = useState(DEFAUT_T_MAX);
  const [timeLimit, setTimeLimit] = useState(DEFAUT_TIME_LIMIT);
  const [importance, setImportance] = useState(DEFAUT_IMPORTANCE);
  const [secRaise, setSecRaise] = useState({});
  const [uploadId, setUploadId] = useState(null);

  const [onglet, setOnglet] = useState('graphe');

  const [apercu, setApercu] = useState(null);
  const [apercuChargement, setApercuChargement] = useState(false);
  const [apercuErreur, setApercuErreur] = useState(null);

  const { lancer, resultat: donnees, chargement, erreur } = useRun();
  const runIdCounter = useRef(0);
  const [runIdCourant, setRunIdCourant] = useState(0);
  const [reference, setReference] = useState(null);

  const [compareData, setCompareData] = useState(null);
  const [compareChargement, setCompareChargement] = useState(false);
  const [compareErreur, setCompareErreur] = useState(null);

  useEffect(() => {
    let actif = true;
    Promise.all([
      getJson('/api/module_5/scenarios'),
      getJson('/api/module_5/parametres'),
    ])
      .then(([liste, prm]) => {
        if (!actif) return;
        if (Array.isArray(liste) && liste.length > 0) {
          setScenarios(liste);
          setScenario((prev) => (liste.some((s) => s.cle === prev) ? prev : liste[0].cle));
        }
        if (prm) {
          setBornes(prm);
          setTMax(prm.t_max?.defaut ?? DEFAUT_T_MAX);
          setTimeLimit(prm.time_limit?.defaut ?? DEFAUT_TIME_LIMIT);
          setImportance(prm.importance_priorite?.defaut ?? DEFAUT_IMPORTANCE);
        }
      })
      .catch(() => {});
    return () => {
      actif = false;
    };
  }, []);

  const defautTMax = bornes?.t_max?.defaut ?? DEFAUT_T_MAX;
  const defautTimeLimit = bornes?.time_limit?.defaut ?? DEFAUT_TIME_LIMIT;
  const defautImportance = bornes?.importance_priorite?.defaut ?? DEFAUT_IMPORTANCE;

  const changerScenario = (nouveauSc) => {
    setScenario(nouveauSc);
    const ailes = bornes?.ailes || ['A', 'B', 'C'];
    if (nouveauSc === 'base') {
      setTMax(defautTMax);
      setImportance(defautImportance);
      setSecRaise({});
    } else if (nouveauSc === 'renfort_securite') {
      setTMax(defautTMax);
      setImportance(defautImportance);
      setSecRaise(Object.fromEntries(ailes.map((a) => [a, 1])));
    } else if (nouveauSc === 'ronde_rapide') {
      setTMax(20);
      setImportance(defautImportance);
      setSecRaise({});
    } else if (nouveauSc === 'haute_priorite') {
      setTMax(defautTMax);
      setImportance(2.5);
      setSecRaise({});
    }
  };

  const construireParamsApi = (inclureScenario = true) => {
    const params = {};
    if (inclureScenario) params.scenario = scenario;
    if (uploadId) params.upload_id = uploadId;
    if (tMax !== defautTMax) params.t_max = tMax;
    if (timeLimit !== defautTimeLimit) params.time_limit = timeLimit;
    if (importance !== defautImportance) params.importance_priorite = importance;
    if (inclureScenario) {
      const raise = Object.fromEntries(
        Object.entries(secRaise).filter(([, v]) => v !== '' && v !== undefined && v !== null)
      );
      if (Object.keys(raise).length > 0) params.sec_raise = JSON.stringify(raise);
    }
    return params;
  };

  // Aperçu /data avec anti-rebond 400ms
  useEffect(() => {
    let annule = false;
    const timer = setTimeout(() => {
      setApercuChargement(true);
      setApercuErreur(null);
      getJson('/api/module_5/data', construireParamsApi(true))
        .then((data) => {
          if (!annule) {
            setApercu(data);
            setApercuChargement(false);
          }
        })
        .catch((err) => {
          if (!annule) {
            setApercuErreur(err instanceof Error ? err.message : String(err));
            setApercuChargement(false);
          }
        });
    }, 400);

    return () => {
      annule = true;
      clearTimeout(timer);
    };
  }, [scenario, uploadId, tMax, timeLimit, importance, secRaise]);

  const lancerOptimisation = async () => {
    const data = await lancer('/api/module_5/run', construireParamsApi(true));
    if (data) {
      runIdCounter.current += 1;
      setRunIdCourant(runIdCounter.current);
      setOnglet('graphe');
    }
  };

  // Chargement initial avec les paramètres par défaut
  useEffect(() => {
    lancerOptimisation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lancerComparaison = async () => {
    setCompareChargement(true);
    setCompareErreur(null);
    try {
      const data = await getJson('/api/module_5/compare', construireParamsApi(true));
      setCompareData(Array.isArray(data) ? data : []);
    } catch (err) {
      setCompareErreur(err instanceof Error ? err.message : String(err));
    } finally {
      setCompareChargement(false);
    }
  };

  const reinitialiserParametres = () => {
    setScenario('base');
    setTMax(defautTMax);
    setTimeLimit(defautTimeLimit);
    setImportance(defautImportance);
    setSecRaise({});
  };

  const alertesTriees = useMemo(() => {
    const liste = apercu?.diagnostic?.alertes || [];
    return [...liste].sort(
      (a, b) => (GRAVITE_ORDRE[a.gravite] ?? 9) - (GRAVITE_ORDRE[b.gravite] ?? 9)
    );
  }, [apercu]);

  const nbBloquants = useMemo(
    () => alertesTriees.filter((a) => a.gravite === 'bloquant').length,
    [alertesTriees]
  );

  const graphe = useMemo(() => (donnees ? construireGraphe(donnees) : null), [donnees]);

  const comparaisonRef = useMemo(() => {
    if (!reference || !donnees || reference.runId === runIdCourant) {
      return null;
    }
    return calculerComparaisonReference(reference.resultat, donnees);
  }, [reference, donnees, runIdCourant]);

  const baseCompare = useMemo(
    () => compareData?.find((l) => l.scenario === 'base' && l.status === 'optimal') || null,
    [compareData]
  );

  const ailesDisponibles = graphe?.ailes?.length
    ? graphe.ailes
    : bornes?.ailes || ['A', 'B', 'C'];

  const panneau = (
    <>
      <DataSourcePanel
        champs={[
          { cle: 'ailes', libelle: 'ailes' },
          { cle: 'ailes_priorite', libelle: 'aile - priorite' },
          { cle: 'points_surveillance', libelle: 'Points de surveillance' },
          { cle: 'distances', libelle: 'Distances entre points' },
        ]}
        endpointUpload="/api/module_5/upload"
        onImported={(id) => setUploadId(id || null)}
      />

      <ScenarioSelect options={scenarios} value={scenario} onChange={changerScenario}>
        <div className="m5-param-champ">
          <label htmlFor={tMaxId} className="m5-param-label">
            Durée totale maximale (min)
          </label>
          <input
            id={tMaxId}
            type="number"
            min={bornes?.t_max?.min ?? 1}
            max={bornes?.t_max?.max ?? 600}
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
            min={bornes?.importance_priorite?.min ?? 0}
            max={bornes?.importance_priorite?.max ?? 50}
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
            min={bornes?.time_limit?.min ?? 5}
            max={bornes?.time_limit?.max ?? 300}
            step={bornes?.time_limit?.pas ?? 5}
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
      </ScenarioSelect>

      <RunButton onClick={lancerOptimisation} chargement={chargement} />
    </>
  );

  const stats = graphe?.stats;
  const titreGraphe = stats
    ? `${fmt(stats.nbVisites)} points sur ${fmt(stats.nbPoints)} sont surveillés en ${fmt1(
        donnees.resultat
      )} minutes`
    : '';

  const libelleScenarioApercu =
    scenarios.find((s) => s.cle === apercu?.parametres?.scenario_cle)?.libelle || scenario;

  const estInfaisable = donnees?.status === 'infeasible';

  return (
    <ModulePage
      titre="M5 Rondes de surveillance"
      typeModele="PLNE"
      description="Choisit les liaisons à parcourir entre les points de surveillance de chaque allée afin de couvrir les points les plus prioritaires, tout en limitant la durée totale de la ronde."
      recoitDe={[{ id: 1, libelle: 'M1 Affectation des résidents' }]}
      envoieA={[]}
      entrees={['points_surveillance.csv', 'distances_internes.csv']}
      sorties={['rondes.json', 'cout_total.json']}
      ailesActives={ailesDisponibles}
      panneau={panneau}
      onNavigate={onNavigate}
    >
      <RunProgress actif={chargement || compareChargement} />

      <Tabs
        onglets={[
          {
            cle: 'donnees',
            libelle: 'Données',
            badge: nbBloquants > 0 ? nbBloquants : undefined,
          },
          { cle: 'graphe', libelle: 'Graphe & Résultats' },
          { cle: 'tables', libelle: 'Tables détaillées' },
          {
            cle: 'comparer',
            libelle: 'Comparer les scénarios',
            badge: compareData ? compareData.length : undefined,
          },
        ]}
        actif={onglet}
        onChange={setOnglet}
      />

      {onglet === 'donnees' ? (
        <>
          {apercuChargement ? (
            <p className="m5-note">Mise à jour de l&apos;aperçu...</p>
          ) : null}

          <ErrorSummary
            message={apercuErreur}
            action="Vérifiez que le backend tourne (python app.py dans backend/) et que les fichiers importés sont valides."
          />

          {apercu ? (
            <>
              <Section titre="Diagnostic">
                <div className="m5-diagnostic">
                  <p className="m5-diagnostic__synthese">
                    <GraviteIcon gravite={apercu.diagnostic.faisable_probable ? 'info' : 'bloquant'} />
                    <span>
                      {apercu.diagnostic.faisable_probable
                        ? 'Les données semblent réalisables.'
                        : `Ce scénario risque d'être infaisable : ${fmt(nbBloquants)} problème(s) bloquant(s).`}
                    </span>
                  </p>
                  {alertesTriees.length > 0 ? (
                    <ul className="m5-diagnostic__alertes">
                      {alertesTriees.map((al, idx) => (
                        <li key={`${al.gravite}-${idx}`} className="m5-diagnostic__alerte">
                          <span className="m5-diagnostic__gravite">
                            <GraviteIcon gravite={al.gravite} />
                            <span>{GRAVITE_LIBELLES[al.gravite] || al.gravite}</span>
                          </span>
                          <span>{al.message}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </Section>

              <StatStrip
                items={[
                  { label: 'Points de surveillance', valeur: apercu.resume.nb_points },
                  { label: 'Liaisons possibles', valeur: apercu.resume.nb_liaisons },
                  {
                    label: 'Durée moyenne d’arc',
                    valeur: fmt1(apercu.resume.duree_moy_arc),
                    unite: 'min',
                    detail: `min ${fmt1(apercu.resume.duree_min_arc)} / max ${fmt1(apercu.resume.duree_max_arc)}`,
                  },
                  { label: 'Priorité cumulée', valeur: fmt1(apercu.resume.priorite_totale) },
                ]}
              />

              {apercu.par_aile?.length > 0 ? (
                <Section titre="Répartition par allée">
                  <Figure
                    titre="Priorité cumulée et points par allée"
                    sousTitre={`Données : ${apercu.source_donnees}, scénario ${libelleScenarioApercu}.`}
                    data={[
                      {
                        type: 'bar',
                        x: apercu.par_aile.map((a) => `Allée ${a.aile}`),
                        y: apercu.par_aile.map((a) => a.priorite_totale),
                        marker: {
                          color: apercu.par_aile.map((a, idx) => couleurAile(a.aile, idx)),
                        },
                      },
                    ]}
                    layout={{
                      yaxis: { title: { text: 'Priorité cumulée', font: { size: 12 } } },
                      annotations: apercu.par_aile.map((a) => ({
                        x: `Allée ${a.aile}`,
                        y: a.priorite_totale,
                        text: `${a.points} pts`,
                        showarrow: false,
                        yshift: 12,
                        font: { size: 11, color: 'rgba(32, 38, 46, 0.72)' },
                      })),
                    }}
                  />

                  <DataTable
                    colonnes={[
                      { cle: 'aile', libelle: 'Allée' },
                      { cle: 'points', libelle: 'Nombre de points', alignement: 'droite', format: (v) => fmt(v) },
                      { cle: 'priorite_totale', libelle: 'Priorité cumulée', alignement: 'droite', format: (v) => fmt1(v) },
                      { cle: 'priorite_moy', libelle: 'Priorité moyenne', alignement: 'droite', format: (v) => fmt1(v) },
                      { cle: 'min_rondes', libelle: 'Minimum rondes imposé', alignement: 'droite', format: (v) => fmt(v) },
                    ]}
                    lignes={apercu.par_aile}
                  />
                </Section>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}

      {onglet === 'graphe' ? (
        <>
          <ErrorSummary
            message={erreur}
            action="Vérifiez que le backend tourne (python app.py dans backend/) et que les paramètres du scénario sont valides."
          />

          {!donnees && !erreur && !chargement ? (
            <EmptyState message="Lancez le calcul pour afficher les points de surveillance et les arcs retenus." />
          ) : null}

          {donnees ? (
            <>
              <Verdict
                statut={convertirStatut(donnees.status)}
                texte={construireVerdict(donnees, stats)}
              />

              <div className="m5-transmission" role="status">
                {donnees.contrat_ecrit
                  ? `rondes.json écrit (${donnees.heure_ecriture || ''}).`
                  : "Scénario de simulation : les fichiers du contrat n'ont pas été modifiés."}
              </div>

              {graphe ? (
                <div className="m5-ref-actions">
                  {!reference ? (
                    <button
                      type="button"
                      className="cdrs-btn cdrs-btn--secondary"
                      onClick={() =>
                        setReference({
                          runId: runIdCourant,
                          etiquette: construireEtiquetteRun(donnees, scenarios),
                          resultat: donnees,
                        })
                      }
                    >
                      Épingler comme référence
                    </button>
                  ) : reference.runId === runIdCourant ? (
                    <>
                      <span className="m5-ref-label">Ce résultat est la référence.</span>
                      <button
                        type="button"
                        className="cdrs-btn cdrs-btn--secondary"
                        onClick={() => setReference(null)}
                      >
                        Retirer la référence
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="m5-ref-label">Référence : {reference.etiquette}</span>
                      <button
                        type="button"
                        className="cdrs-btn cdrs-btn--secondary"
                        onClick={() =>
                          setReference({
                            runId: runIdCourant,
                            etiquette: construireEtiquetteRun(donnees, scenarios),
                            resultat: donnees,
                          })
                        }
                      >
                        Remplacer par ce résultat
                      </button>
                      <button
                        type="button"
                        className="cdrs-btn cdrs-btn--secondary"
                        onClick={() => setReference(null)}
                      >
                        Retirer la référence
                      </button>
                    </>
                  )}
                </div>
              ) : null}

              {!estInfaisable && graphe ? (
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

                  {comparaisonRef ? (
                    <Section
                      titre="Comparaison avec la référence"
                      actions={
                        <ExportButtons
                          lignes={comparaisonRef.changements}
                          nomFichier="module5_changements"
                        />
                      }
                    >
                      <p className="m5-ref-synthese">{comparaisonRef.synthese}</p>
                      <SummaryList
                        items={[
                          { label: 'Points ajoutés', valeur: fmt(comparaisonRef.ajoutes) },
                          { label: 'Points retirés', valeur: fmt(comparaisonRef.retires) },
                          {
                            label: 'Durée totale',
                            valeur: (
                              <>
                                {fmt1(reference.resultat.resultat)} min → {fmt1(donnees.resultat)} min{' '}
                                <Delta
                                  valeur={Math.round(((donnees.resultat ?? 0) - (reference.resultat.resultat ?? 0)) * 10) / 10}
                                  unite="min"
                                  sensFavorable="baisse"
                                />
                              </>
                            ),
                          },
                          {
                            label: 'Priorité couverte',
                            valeur: (
                              <>
                                {fmt1(reference.resultat.kpi?.priorite_couverte)} →{' '}
                                {fmt1(donnees.kpi?.priorite_couverte)}{' '}
                                <Delta
                                  valeur={
                                    Math.round(
                                      ((donnees.kpi?.priorite_couverte ?? 0) -
                                        (reference.resultat.kpi?.priorite_couverte ?? 0)) *
                                        10
                                    ) / 10
                                  }
                                  sensFavorable="hausse"
                                />
                              </>
                            ),
                          },
                        ]}
                      />

                      {comparaisonRef.changements.length > 0 ? (
                        <DataTable
                          colonnes={[
                            { cle: 'point', libelle: 'Point' },
                            { cle: 'priorite', libelle: 'Priorité', alignement: 'droite', format: (v) => fmt(v) },
                            { cle: 'avant', libelle: 'Référence' },
                            { cle: 'apres', libelle: 'Courant' },
                            { cle: 'mouvement', libelle: 'Mouvement' },
                          ]}
                          lignes={comparaisonRef.changements}
                        />
                      ) : null}
                    </Section>
                  ) : null}

                  <Section titre="Graphe des rondes">
                    <Figure
                      titre={titreGraphe}
                      sousTitre="Un groupe par allée. La taille d'un point reflète sa priorité. Point plein : visité. Point vide : non visité. Trait épais : arc retenu, trait fin : liaison possible."
                      data={graphe.data}
                      layout={graphe.layout}
                      hauteur={graphe.hauteur}
                      source={`Données : ${donnees.source_donnees || 'par défaut'}, scénario ${donnees.scenario || scenario}. Les positions sont calculées pour la lisibilité, elles ne reflètent pas le plan réel.`}
                    />
                  </Section>
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}

      {onglet === 'tables' ? (
        <>
          {!graphe ? (
            <EmptyState message="Lancez le calcul pour afficher les tableaux des points et des arcs." />
          ) : (
            <>
              <Section
                titre="Points de surveillance"
                actions={
                  <ExportButtons
                    lignes={graphe.lignesPoints}
                    nomFichier={`module5_points_${donnees.scenario_cle || scenario}`}
                  />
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
                actions={
                  <ExportButtons
                    lignes={graphe.lignesArcs}
                    nomFichier={`module5_arcs_${donnees.scenario_cle || scenario}`}
                  />
                }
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
          )}
        </>
      ) : null}

      {onglet === 'comparer' ? (
        <>
          <div className="m5-compare-actions">
            <button
              type="button"
              className="cdrs-btn cdrs-btn--secondary"
              onClick={lancerComparaison}
              disabled={compareChargement}
              aria-busy={compareChargement}
            >
              {compareChargement ? 'Comparaison en cours' : 'Comparer tous les scénarios'}
            </button>
          </div>

          <ErrorSummary
            message={compareErreur}
            action="Vérifiez que le backend tourne (python app.py dans backend/) et que les données des scénarios sont disponibles."
          />

          {!compareData && !compareErreur ? (
            <EmptyState message="Lancez la comparaison pour évaluer les scénarios de rondes côte à côte." />
          ) : null}

          {compareData ? (
            <>
              <Section
                titre="Synthèse des scénarios"
                actions={
                  <ExportButtons
                    lignes={compareData}
                    nomFichier="module5_comparaison_scenarios"
                  />
                }
              >
                <DataTable
                  colonnes={[
                    { cle: 'libelle', libelle: 'Scénario' },
                    {
                      cle: 'status',
                      libelle: 'Statut',
                      format: (v, ligne) =>
                        ligne?.message && (v === 'infeasible' || v === 'error')
                          ? ligne.message
                          : STATUT_LIBELLES[v] || v || '—',
                    },
                    {
                      cle: 'duree_totale',
                      libelle: 'Durée (min)',
                      alignement: 'droite',
                      format: (v) => fmt1(v),
                    },
                    {
                      cle: 't_max',
                      libelle: 'Max (min)',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'nb_visites',
                      libelle: 'Points visités',
                      alignement: 'droite',
                      format: (v, ligne) =>
                        v !== null && v !== undefined ? `${fmt(v)} / ${fmt(ligne.nb_points)}` : '—',
                    },
                    {
                      cle: 'taux_couverture',
                      libelle: 'Couverture (%)',
                      alignement: 'droite',
                      format: (v) => fmt1(v),
                    },
                    {
                      cle: 'delta_couverture',
                      libelle: 'Écart couverture',
                      alignement: 'droite',
                      format: (_, ligne) => {
                        if (
                          !baseCompare ||
                          ligne.scenario === 'base' ||
                          ligne.taux_couverture === null ||
                          ligne.taux_couverture === undefined
                        ) {
                          return '—';
                        }
                        const diff =
                          Math.round((ligne.taux_couverture - baseCompare.taux_couverture) * 10) / 10;
                        return <Delta valeur={diff} unite="%" sensFavorable="hausse" />;
                      },
                    },
                    {
                      cle: 'priorite_couverte',
                      libelle: 'Priorité couverte',
                      alignement: 'droite',
                      format: (v) => fmt1(v),
                    },
                    {
                      cle: 'taux_priorite',
                      libelle: 'Priorité (%)',
                      alignement: 'droite',
                      format: (v) => fmt1(v),
                    },
                    {
                      cle: 'nb_arcs',
                      libelle: 'Arcs',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                  ]}
                  lignes={compareData}
                />
              </Section>

              <Section titre="Comparaison visuelle">
                <Figure
                  titre="Taux de couverture et priorité couverte par scénario"
                  sousTitre="Comparaison en pourcentage des points visités et de la priorité totale couverte."
                  data={[
                    {
                      type: 'bar',
                      name: 'Points visités (%)',
                      x: compareData.map((l) => l.libelle),
                      y: compareData.map((l) => l.taux_couverture ?? 0),
                      marker: { color: '#20262E' },
                    },
                    {
                      type: 'bar',
                      name: 'Priorité couverte (%)',
                      x: compareData.map((l) => l.libelle),
                      y: compareData.map((l) => l.taux_priorite ?? 0),
                      marker: { color: 'rgba(32, 38, 46, 0.4)' },
                    },
                  ]}
                  layout={{
                    barmode: 'group',
                    showlegend: true,
                    legend: { orientation: 'h', y: -0.2 },
                    yaxis: { title: { text: 'Pourcentage (%)', font: { size: 12 } }, range: [0, 105] },
                  }}
                  source={`Données : ${uploadId ? 'importées' : 'par défaut'}, comparaison des scénarios.`}
                />
              </Section>
            </>
          ) : null}
        </>
      ) : null}
    </ModulePage>
  );
}