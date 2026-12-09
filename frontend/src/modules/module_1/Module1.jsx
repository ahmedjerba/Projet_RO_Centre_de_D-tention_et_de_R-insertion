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
  WingBars,
  getJson,
  useRun,
} from '../../components/ui';
import './Module1.css';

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

function convertirStatut(apiStatus) {
  return STATUT_MAP[apiStatus] || apiStatus;
}

function fmt(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('fr-FR');
}

function formaterDeltas(deltas) {
  if (!deltas || Object.keys(deltas).length === 0) return '';
  return Object.entries(deltas)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([a, d]) => `${a} ${d > 0 ? `+${d}` : `−${Math.abs(d)}`}`)
    .join(', ');
}

function construireEtiquetteRun(resultat, scenarios) {
  const prm = resultat?.parametres || {};
  const scObj = scenarios.find((s) => s.cle === (prm.scenario_cle || resultat?.scenario_cle));
  const libSc = scObj ? scObj.libelle : resultat?.scenario || 'Scénario';
  const source = prm.source || resultat?.source_donnees || 'par défaut';
  const capPct = Math.round((prm.coef_capacite ?? 1) * 100);
  const deltasStr = formaterDeltas(prm.deltas);
  return `${libSc}, ${source}, capacité ${capPct} %${deltasStr ? `, variations ${deltasStr}` : ''}`;
}

function construireVerdict(resultat) {
  if (!resultat) return '';
  if (resultat.status === 'optimal') {
    const temps = fmt(resultat.temps_s);
    const nb = fmt(resultat.nb_residents);
    const hors = fmt(resultat.kpi?.nb_ecart_non_nul ?? 0);
    const obj = fmt(resultat.obj);
    return `Solution optimale trouvée en ${temps} s. ${nb} résidents sont logés, dont ${hors} hors du niveau de sécurité exact de leur profil (écart cumulé : ${obj}).`;
  }
  if (resultat.status === 'time_limit') {
    if (resultat.obj === null || resultat.obj === undefined) {
      return resultat.message || 'Limite de temps atteinte sans solution réalisable.';
    }
    const gapPct = fmt(Math.round((resultat.gap ?? 0) * 1000) / 10);
    return `Limite de temps atteinte. Meilleure solution connue : écart cumulé de ${fmt(resultat.obj)} (écart d'optimalité : ${gapPct} %).`;
  }
  if (resultat.status === 'infeasible') {
    return resultat.message || 'Aucune affectation réalisable avec les contraintes actuelles.';
  }
  return resultat.message || '';
}

function construirePlanUnites(occupation = [], uniteSelectionnee = null) {
  const ailesOrdre = ['A', 'B', 'C'];
  const parAile = { A: [], B: [], C: [] };
  occupation.forEach((u) => {
    const a = String(u.aile || '').toUpperCase();
    if (parAile[a]) parAile[a].push(u);
  });

  ailesOrdre.forEach((a) => {
    parAile[a].sort((u1, u2) =>
      String(u1.id_unite).localeCompare(String(u2.id_unite), 'fr', { numeric: true })
    );
  });

  const occX = [];
  const occY = [];
  const occColor = [];
  const occOpacity = [];
  const occText = [];
  const occCustom = [];

  const libreX = [];
  const libreY = [];
  const libreColor = [];
  const libreOpacity = [];
  const libreText = [];
  const libreCustom = [];

  const annotations = [];
  let maxX = 10;
  let yBase = 0;

  ailesOrdre.forEach((aile) => {
    const unites = parAile[aile];
    if (!unites.length) return;

    const couleur = AILE_COULEURS[aile] || '#20262E';
    let maxRangeesAile = 1;
    let xCursor = 1.5;

    annotations.push({
      x: 0.2,
      y: yBase + 0.5,
      text: `Aile ${aile}`,
      showarrow: false,
      xanchor: 'left',
      yanchor: 'middle',
      font: { size: 13, color: couleur, weight: 600 },
    });

    unites.forEach((u) => {
      const cap = Math.max(0, Number(u.capacite) || 0);
      const occ = Math.max(0, Math.min(cap, Number(u.occupation) || 0));
      const cols = Math.min(4, Math.max(1, cap));
      const rows = Math.max(1, Math.ceil(cap / 4));
      if (rows > maxRangeesAile) maxRangeesAile = rows;

      const estFiltree = uniteSelectionnee && String(u.id_unite) !== String(uniteSelectionnee);
      const opacite = estFiltree ? 0.35 : 1;
      const info = `Unité ${u.id_unite}, aile ${aile}, niveau de sécurité ${u.niveau_securite}, occupation ${occ}/${cap}`;

      for (let i = 0; i < cap; i += 1) {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const px = xCursor + col * 0.45;
        const py = yBase + row * 0.55;

        if (i < occ) {
          occX.push(px);
          occY.push(py);
          occColor.push(couleur);
          occOpacity.push(opacite);
          occText.push(info);
          occCustom.push(u.id_unite);
        } else {
          libreX.push(px);
          libreY.push(py);
          libreColor.push(couleur);
          libreOpacity.push(opacite);
          libreText.push(info);
          libreCustom.push(u.id_unite);
        }
      }

      annotations.push({
        x: xCursor + ((cols - 1) * 0.45) / 2,
        y: yBase + rows * 0.55 + 0.15,
        text: String(u.id_unite),
        showarrow: false,
        xanchor: 'center',
        yanchor: 'top',
        font: { size: 11, color: 'rgba(32, 38, 46, 0.72)' },
      });

      xCursor += cols * 0.45 + 0.8;
    });

    if (xCursor > maxX) maxX = xCursor;
    yBase += maxRangeesAile * 0.55 + 1.3;
  });

  let aileMax = null;
  let tauxMax = -1;
  ailesOrdre.forEach((a) => {
    const unites = parAile[a];
    const sumOcc = unites.reduce((acc, u) => acc + (Number(u.occupation) || 0), 0);
    const sumCap = unites.reduce((acc, u) => acc + (Number(u.capacite) || 0), 0);
    if (sumCap > 0) {
      const taux = Math.round((sumOcc / sumCap) * 100);
      if (taux > tauxMax) {
        tauxMax = taux;
        aileMax = a;
      }
    }
  });

  const titre = aileMax
    ? `L'aile ${aileMax} est la plus occupée : ${fmt(tauxMax)} % de ses places`
    : 'Occupation des unités par aile';

  const data = [
    {
      type: 'scatter',
      mode: 'markers',
      x: occX,
      y: occY,
      text: occText,
      customdata: occCustom,
      hoverinfo: 'text',
      marker: {
        symbol: 'square',
        size: 11,
        color: occColor,
        opacity: occOpacity,
        line: { width: 1, color: occColor },
      },
    },
    {
      type: 'scatter',
      mode: 'markers',
      x: libreX,
      y: libreY,
      text: libreText,
      customdata: libreCustom,
      hoverinfo: 'text',
      marker: {
        symbol: 'square',
        size: 11,
        color: 'rgba(251, 251, 250, 0)',
        opacity: libreOpacity,
        line: { width: 1.5, color: libreColor },
      },
    },
  ];

  const layout = {
    margin: { t: 8, r: 12, b: 12, l: 12 },
    xaxis: { visible: false, range: [0, maxX] },
    yaxis: { visible: false, range: [yBase + 0.2, -0.5] },
    annotations,
  };

  return { titre, data, layout, hauteur: Math.max(240, Math.round(yBase * 46)) };
}

function construireRepartitionEcarts(resultat) {
  const rep = resultat?.kpi?.repartition_ecarts || {};
  const cles = Object.keys(rep).sort((a, b) => Number(a) - Number(b));
  const x = cles.map((c) => Number(c));
  const y = cles.map((c) => Number(rep[c]));

  const nbExact = Number(rep['0'] || 0);
  const nbTotal = Number(resultat?.nb_residents || 0);
  const titre =
    nbTotal > 0
      ? `${fmt(nbExact)} résidents sur ${fmt(nbTotal)} sont logés au niveau exact de leur profil`
      : 'Répartition des écarts de sécurité';

  const data = [
    {
      type: 'bar',
      x,
      y,
      marker: { color: '#20262E' },
      hovertemplate: 'Écart %{x} : %{y} résidents<extra></extra>',
    },
  ];

  const layout = {
    margin: { t: 16, r: 16, b: 48, l: 48 },
    xaxis: {
      title: { text: "Écart entre profil et niveau de l'unité", font: { size: 12 } },
      dtick: 1,
    },
    yaxis: {
      title: { text: 'Résidents', font: { size: 12 } },
    },
  };

  return { titre, data, layout };
}

function construireTitreComparaison(lignes = []) {
  const base = lignes.find((l) => l.scenario === 'base' && l.obj !== null && l.obj !== undefined);
  const aileC = lignes.find((l) => l.scenario === 'aile_c' && l.obj !== null && l.obj !== undefined);
  if (base && aileC) {
    return `Passer l'aile C au niveau -1 réduit l'écart cumulé de ${fmt(base.obj)} à ${fmt(aileC.obj)}`;
  }
  return 'Comparaison des écarts cumulés par scénario';
}

function calculerComparaisonReference(ref, courant) {
  const refMap = new Map((ref.resultats || []).map((r) => [String(r.id_resident), r]));
  const curMap = new Map((courant.resultats || []).map((r) => [String(r.id_resident), r]));

  const tousIds = new Set([...refMap.keys(), ...curMap.keys()]);
  let comparables = 0;
  let changentUnite = 0;
  let changentAile = 0;
  let nouveaux = 0;
  let absents = 0;
  const changements = [];

  tousIds.forEach((id) => {
    const avant = refMap.get(id);
    const apres = curMap.get(id);
    if (avant && apres) {
      comparables += 1;
      const memeUnite = String(avant.id_unite) === String(apres.id_unite);
      const memeAile = String(avant.aile) === String(apres.aile);
      if (!memeUnite) {
        changentUnite += 1;
        if (!memeAile) changentAile += 1;
        changements.push({
          id_resident: id,
          unite_avant: avant.id_unite,
          aile_avant: avant.aile,
          unite_apres: apres.id_unite,
          aile_apres: apres.aile,
          ecart_avant: avant.ecart,
          ecart_apres: apres.ecart,
          mouvement: memeAile ? 'Autre unité' : 'Autre aile',
        });
      }
    } else if (!avant && apres) {
      nouveaux += 1;
      changements.push({
        id_resident: id,
        unite_avant: '—',
        aile_avant: '',
        unite_apres: apres.id_unite,
        aile_apres: apres.aile,
        ecart_avant: null,
        ecart_apres: apres.ecart,
        mouvement: 'Nouveau résident',
      });
    } else if (avant && !apres) {
      absents += 1;
      changements.push({
        id_resident: id,
        unite_avant: avant.id_unite,
        aile_avant: avant.aile,
        unite_apres: '—',
        aile_apres: '',
        ecart_avant: avant.ecart,
        ecart_apres: null,
        mouvement: 'Absent du nouveau résultat',
      });
    }
  });

  const synthese = `${fmt(changentUnite)} résidents sur ${fmt(comparables)} changent d'unité, dont ${fmt(changentAile)} changent d'aile. L'écart cumulé passe de ${fmt(ref.obj)} à ${fmt(courant.obj)}.`;

  const ailes = ['A', 'B', 'C'];
  const occRef = {};
  const occCur = {};
  ailes.forEach((a) => {
    occRef[a] = (ref.occupation || [])
      .filter((u) => String(u.aile).toUpperCase() === a)
      .reduce((acc, u) => acc + (Number(u.occupation) || 0), 0);
    occCur[a] = (courant.occupation || [])
      .filter((u) => String(u.aile).toUpperCase() === a)
      .reduce((acc, u) => acc + (Number(u.occupation) || 0), 0);
  });

  let aileDiffMax = null;
  let diffMax = 0;
  ailes.forEach((a) => {
    const d = occCur[a] - occRef[a];
    if (Math.abs(d) > Math.abs(diffMax)) {
      diffMax = d;
      aileDiffMax = a;
    }
  });

  const titreOcc =
    aileDiffMax && diffMax !== 0
      ? `L'aile ${aileDiffMax} accueille ${fmt(Math.abs(diffMax))} résidents de ${diffMax > 0 ? 'plus' : 'moins'} qu'en référence`
      : "L'occupation par aile ne change pas";

  return {
    synthese,
    comparables,
    changentUnite,
    changentAile,
    nouveaux,
    absents,
    changements,
    occRef,
    occCur,
    titreOcc,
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

export function Module1({ onNavigate }) {
  const capId = useId();
  const tlId = useId();
  const tauxAileId = useId();
  const maxP5Id = useId();

  const [bornes, setBornes] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [scenario, setScenario] = useState('base');
  const [deltas, setDeltas] = useState({});
  const [capacitePct, setCapacitePct] = useState(100);
  const [timeLimit, setTimeLimit] = useState(60);
  const [tauxMaxAilePct, setTauxMaxAilePct] = useState(100);
  const [maxProfil5, setMaxProfil5] = useState('');
  const [uploadId, setUploadId] = useState(null);
  const [onglet, setOnglet] = useState('donnees');
  const [uniteSelectionnee, setUniteSelectionnee] = useState(null);
  const [explainData, setExplainData] = useState(null);
  const [explainChargement, setExplainChargement] = useState(false);

  const [apercu, setApercu] = useState(null);
  const [apercuChargement, setApercuChargement] = useState(false);
  const [apercuErreur, setApercuErreur] = useState(null);

  const { lancer, resultat, chargement, erreur } = useRun();
  const runIdCounter = useRef(0);
  const [runIdCourant, setRunIdCourant] = useState(0);
  const [reference, setReference] = useState(null);

  const [compareData, setCompareData] = useState(null);
  const [compareChargement, setCompareChargement] = useState(false);
  const [compareErreur, setCompareErreur] = useState(null);

  useEffect(() => {
    let actif = true;
    Promise.all([
      getJson('/api/module_1/scenarios'),
      getJson('/api/module_1/parametres'),
    ])
      .then(([liste, prm]) => {
        if (!actif) return;
        if (Array.isArray(liste) && liste.length > 0) {
          setScenarios(liste);
          setScenario((prev) => (liste.some((s) => s.cle === prev) ? prev : liste[0].cle));
        }
        if (prm) {
          setBornes(prm);
          setCapacitePct(Math.round((prm.coef_capacite?.defaut ?? 1) * 100));
          setTimeLimit(prm.time_limit?.defaut ?? 60);
        }
      })
      .catch(() => { });
    return () => {
      actif = false;
    };
  }, []);

  const defautCapPct = Math.round((bornes?.coef_capacite?.defaut ?? 1) * 100);
  const defautTimeLimit = bornes?.time_limit?.defaut ?? 60;
  const defautTauxAilePct = Math.round((bornes?.taux_max_aile?.defaut ?? 1) * 100);
  const defautDelta = bornes?.delta_niveau?.defaut ?? 0;

  const construireParamsApi = (inclureScenario = true) => {
    const params = {};
    if (inclureScenario) params.scenario = scenario;
    if (uploadId) params.upload_id = uploadId;
    if (capacitePct !== defautCapPct) params.coef_capacite = capacitePct / 100;
    if (timeLimit !== defautTimeLimit) params.time_limit = timeLimit;
    if (tauxMaxAilePct !== defautTauxAilePct) params.taux_max_aile = tauxMaxAilePct / 100;
    if (maxProfil5 !== '') params.max_profil5_par_unite = Number(maxProfil5);
    if (inclureScenario && scenario === 'personnalise') {
      Object.entries(deltas).forEach(([aile, val]) => {
        if (val !== defautDelta && val !== undefined && val !== '') {
          params[`delta_${aile}`] = val;
        }
      });
    }
    return params;
  };

  // Aperçu /data avec anti-rebond 400ms
  useEffect(() => {
    let annule = false;
    const timer = setTimeout(() => {
      setApercuChargement(true);
      setApercuErreur(null);
      getJson('/api/module_1/data', construireParamsApi(true))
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
  }, [scenario, uploadId, capacitePct, timeLimit, tauxMaxAilePct, maxProfil5, deltas]);

  const lancerOptimisation = async () => {
    setUniteSelectionnee(null);
    setExplainData(null);
    const data = await lancer('/api/module_1/run', construireParamsApi(true));
    if (data) {
      runIdCounter.current += 1;
      setRunIdCourant(runIdCounter.current);
      setOnglet('resultats');
    }
  };

  const chargerExplication = async (idResident) => {
    setExplainChargement(true);
    try {
      const data = await getJson('/api/module_1/explain', {
        ...construireParamsApi(true),
        id_resident: idResident,
      });
      setExplainData(data);
    } catch {
      setExplainData(null);
    } finally {
      setExplainChargement(false);
    }
  };

  const lancerComparaison = async () => {
    setCompareChargement(true);
    setCompareErreur(null);
    try {
      const data = await getJson('/api/module_1/compare', construireParamsApi(false));
      setCompareData(Array.isArray(data) ? data : []);
    } catch (err) {
      setCompareErreur(err instanceof Error ? err.message : String(err));
    } finally {
      setCompareChargement(false);
    }
  };

  const reinitialiserParametres = () => {
    setCapacitePct(defautCapPct);
    setTimeLimit(defautTimeLimit);
    setTauxMaxAilePct(defautTauxAilePct);
    setMaxProfil5('');
    setDeltas({});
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

  const occupationAiles = useMemo(() => {
    if (!resultat?.occupation) return [];
    return ['A', 'B', 'C'].map((lettre) => {
      const unites = resultat.occupation.filter(
        (u) => String(u.aile || '').toUpperCase() === lettre
      );
      return {
        aile: lettre,
        occupe: unites.reduce((acc, u) => acc + (Number(u.occupation) || 0), 0),
        capacite: unites.reduce((acc, u) => acc + (Number(u.capacite) || 0), 0),
      };
    });
  }, [resultat]);

  const planUnites = useMemo(
    () =>
      resultat?.occupation
        ? construirePlanUnites(resultat.occupation, uniteSelectionnee)
        : null,
    [resultat, uniteSelectionnee]
  );

  const repartitionEcarts = useMemo(
    () => (resultat?.kpi?.repartition_ecarts ? construireRepartitionEcarts(resultat) : null),
    [resultat]
  );

  const lignesFiltrees = useMemo(() => {
    const toutes = resultat?.resultats || [];
    if (!uniteSelectionnee) return toutes;
    return toutes.filter((r) => String(r.id_unite) === String(uniteSelectionnee));
  }, [resultat, uniteSelectionnee]);

  const comparaisonRef = useMemo(() => {
    if (
      !reference ||
      !resultat?.resultats ||
      reference.runId === runIdCourant
    ) {
      return null;
    }
    return calculerComparaisonReference(reference.resultat, resultat);
  }, [reference, resultat, runIdCourant]);

  const baseCompare = useMemo(
    () => compareData?.find((l) => l.scenario === 'base' && l.status === 'optimal') || null,
    [compareData]
  );

  const ailesDisponibles = bornes?.ailes || ['A', 'B', 'C'];
  const capMin = Math.round((bornes?.coef_capacite?.min ?? 0.5) * 100);
  const capMax = Math.round((bornes?.coef_capacite?.max ?? 1.5) * 100);
  const tlMin = bornes?.time_limit?.min ?? 5;
  const tlMax = bornes?.time_limit?.max ?? 300;
  const tlPas = bornes?.time_limit?.pas ?? 5;
  const dMin = bornes?.delta_niveau?.min ?? -4;
  const dMax = bornes?.delta_niveau?.max ?? 4;

  const panneau = (
    <>
      <DataSourcePanel
        champs={[
          { cle: 'residents', libelle: 'Résidents' },
          { cle: 'unites', libelle: 'Unités' },
          { cle: 'compatibilite', libelle: 'Incompatibilités' },
        ]}
        endpointUpload="/api/module_1/upload"
        onImported={(id) => setUploadId(id || null)}
      />
      <ScenarioSelect options={scenarios} value={scenario} onChange={setScenario}>
        {scenario === 'personnalise'
          ? ailesDisponibles.map((aileNom) => (
            <div key={aileNom} className="m1-param-champ">
              <label htmlFor={`m1-delta-${aileNom}`} className="m1-param-label">
                Variation du niveau de l&apos;aile {aileNom}
              </label>
              <input
                id={`m1-delta-${aileNom}`}
                type="number"
                min={dMin}
                max={dMax}
                step={1}
                className="m1-param-input tabular-nums"
                value={deltas[aileNom] ?? defautDelta}
                onChange={(e) =>
                  setDeltas((prev) => ({ ...prev, [aileNom]: Number(e.target.value) }))
                }
              />
            </div>
          ))
          : null}

        <div className="m1-param-champ">
          <div className="m1-range-header">
            <label htmlFor={capId} className="m1-param-label">
              Capacité des unités
            </label>
            <output htmlFor={capId} className="m1-range-output tabular-nums">
              {capacitePct} %
            </output>
          </div>
          <input
            id={capId}
            type="range"
            min={capMin}
            max={capMax}
            step={5}
            className="m1-range-input"
            value={capacitePct}
            onChange={(e) => setCapacitePct(Number(e.target.value))}
          />
        </div>

        <div className="m1-param-champ">
          <div className="m1-range-header">
            <label htmlFor={tlId} className="m1-param-label">
              Durée limite du solveur
            </label>
            <output htmlFor={tlId} className="m1-range-output tabular-nums">
              {timeLimit} s
            </output>
          </div>
          <input
            id={tlId}
            type="range"
            min={tlMin}
            max={tlMax}
            step={tlPas}
            className="m1-range-input"
            value={timeLimit}
            onChange={(e) => setTimeLimit(Number(e.target.value))}
          />
        </div>

        <div className="m1-param-champ">
          <div className="m1-range-header">
            <label htmlFor={tauxAileId} className="m1-param-label">
              Taux max par aile (E1)
            </label>
            <output htmlFor={tauxAileId} className="m1-range-output tabular-nums">
              {tauxMaxAilePct} %
            </output>
          </div>
          <input
            id={tauxAileId}
            type="range"
            min={Math.round((bornes?.taux_max_aile?.min ?? 0.5) * 100)}
            max={100}
            step={5}
            className="m1-range-input"
            value={tauxMaxAilePct}
            onChange={(e) => setTauxMaxAilePct(Number(e.target.value))}
          />
        </div>

        <div className="m1-param-champ">
          <label htmlFor={maxP5Id} className="m1-param-label">
            Max profil 5 par unité (E2)
          </label>
          <input
            id={maxP5Id}
            type="number"
            min={bornes?.max_profil5_par_unite?.min ?? 1}
            max={bornes?.max_profil5_par_unite?.max ?? 10}
            placeholder="Désactivé"
            className="m1-param-input tabular-nums"
            value={maxProfil5}
            onChange={(e) => setMaxProfil5(e.target.value)}
          />
        </div>

        <button
          type="button"
          className="cdrs-btn cdrs-btn--secondary m1-reset-params"
          onClick={reinitialiserParametres}
        >
          Réinitialiser les paramètres
        </button>
      </ScenarioSelect>
      <RunButton onClick={lancerOptimisation} chargement={chargement} />
    </>
  );

  const estInfaisable = resultat?.status === 'infeasible';
  const estSansSolution =
    resultat?.status === 'time_limit' &&
    (resultat.obj === null || resultat.obj === undefined);

  const libelleScenarioApercu =
    scenarios.find((s) => s.cle === apercu?.parametres?.scenario_cle)?.libelle || scenario;

  return (
    <ModulePage
      titre="M1 Affectation des résidents"
      typeModele="PLNE"
      description="Affecte chaque résident à une unité en minimisant l'écart entre son profil sécuritaire et le niveau de sécurité de l'unité, sous contraintes de capacité, de besoin médical et d'incompatibilités entre résidents."
      recoitDe={[]}
      envoieA={[
        { id: 2, libelle: 'M2 Agents' },
        { id: 3, libelle: 'M3 Nutrition' },
        { id: 4, libelle: 'M4 Ateliers' },
        { id: 5, libelle: 'M5 Rondes' },
        { id: 7, libelle: 'M7 Transport' },
      ]}
      entrees={['residents.csv', 'unites.csv', 'compatibilite.csv']}
      sorties={['residents_affectes.csv', 'cout_total.json']}
      ailesActives={['A', 'B', 'C']}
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
          { cle: 'resultats', libelle: 'Résultats' },
          {
            cle: 'comparer',
            libelle: 'Comparer les scénarios',
            badge: compareData ? compareData.length : undefined,
          },
          { cle: 'modele', libelle: 'Modèle mathématique' },
        ]}
        actif={onglet}
        onChange={setOnglet}
      />

      {onglet === 'donnees' ? (
        <>
          {apercuChargement ? (
            <p className="m1-note">Mise à jour de l&apos;aperçu...</p>
          ) : null}

          <ErrorSummary
            message={apercuErreur}
            action="Vérifiez que le backend tourne (python app.py dans backend/) et que les fichiers importés sont valides."
          />

          {apercu ? (
            <>
              <Section titre="Diagnostic">
                <div className="m1-diagnostic">
                  <p className="m1-diagnostic__synthese">
                    <GraviteIcon gravite={apercu.diagnostic.faisable_probable ? 'info' : 'bloquant'} />
                    <span>
                      {apercu.diagnostic.faisable_probable
                        ? 'Les données semblent réalisables.'
                        : `Ce scénario sera infaisable : ${fmt(nbBloquants)} problème(s) bloquant(s).`}
                    </span>
                  </p>
                  {alertesTriees.length > 0 ? (
                    <ul className="m1-diagnostic__alertes">
                      {alertesTriees.map((al, idx) => (
                        <li key={`${al.gravite}-${idx}`} className="m1-diagnostic__alerte">
                          <span className="m1-diagnostic__gravite">
                            <GraviteIcon gravite={al.gravite} />
                            <span>{GRAVITE_LIBELLES[al.gravite] || al.gravite}</span>
                          </span>
                          <span>{al.message}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="m1-diagnostic__note">
                    Ces contrôles portent sur les capacités et les niveaux. Les incompatibilités ne se vérifient qu&apos;au lancement de l&apos;optimisation.
                  </p>
                </div>
              </Section>

              <StatStrip
                items={[
                  { label: 'Résidents', valeur: apercu.resume.nb_residents },
                  { label: 'Unités', valeur: apercu.resume.nb_unites },
                  { label: 'Places au total', valeur: apercu.resume.capacite_totale },
                  {
                    label: 'Besoins médicaux',
                    valeur: apercu.resume.nb_besoin_medical,
                    detail: `places médicalisées : ${fmt(apercu.resume.places_medicalisees)}`,
                  },
                ]}
              />

              <Section titre="Profils contre places">
                {(() => {
                  const niveaux = apercu.par_niveau || [];
                  const bloquants = niveaux.filter((n) => n.marge < 0);
                  let titreFig = '';
                  if (bloquants.length > 0) {
                    const plusHaut = bloquants[bloquants.length - 1];
                    titreFig = `Le niveau ${plusHaut.niveau} manque de places : ${fmt(plusHaut.residents_cumul)} résidents pour ${fmt(plusHaut.places_cumul)} places`;
                  } else {
                    const avecMarge = niveaux.filter((n) => n.residents_cumul > 0);
                    const minMarge = avecMarge.reduce(
                      (min, cur) => (cur.marge < min.marge ? cur : min),
                      avecMarge[0] || { niveau: 1, marge: 0 }
                    );
                    titreFig = `Chaque niveau a assez de places ; la marge la plus faible est au niveau ${minMarge.niveau} (${fmt(minMarge.marge)} places)`;
                  }
                  return (
                    <Figure
                      titre={titreFig}
                      sousTitre="Un résident de profil N ne peut être logé que dans une unité de niveau N ou plus."
                      data={[
                        {
                          type: 'bar',
                          name: 'Résidents de profil au moins N',
                          x: niveaux.map((n) => `Niveau ${n.niveau}`),
                          y: niveaux.map((n) => n.residents_cumul),
                          marker: { color: '#20262E' },
                        },
                        {
                          type: 'bar',
                          name: 'Places de niveau au moins N',
                          x: niveaux.map((n) => `Niveau ${n.niveau}`),
                          y: niveaux.map((n) => n.places_cumul),
                          marker: { color: 'rgba(32, 38, 46, 0.35)' },
                        },
                      ]}
                      layout={{
                        barmode: 'group',
                        showlegend: true,
                        legend: { orientation: 'h', y: -0.2 },
                        yaxis: { title: { text: 'Effectif / Places', font: { size: 12 } } },
                      }}
                      source={`Données : ${apercu.source_donnees}, scénario ${libelleScenarioApercu}.`}
                    />
                  );
                })()}
              </Section>

              <Section titre="Répartition par aile">
                {(() => {
                  const parAile = apercu.par_aile || [];
                  const totalPlaces = parAile.reduce((acc, a) => acc + a.places, 0) || 1;
                  const maxAile = parAile.reduce(
                    (max, cur) => (cur.places > max.places ? cur : max),
                    parAile[0] || { aile: 'A', places: 0 }
                  );
                  const pctMax = Math.round((maxAile.places / totalPlaces) * 100);
                  return (
                    <Figure
                      titre={`L'aile ${maxAile.aile} concentre ${fmt(pctMax)} % des places`}
                      sousTitre="Capacité totale et plage de niveaux de sécurité par aile."
                      data={[
                        {
                          type: 'bar',
                          x: parAile.map((a) => `Aile ${a.aile}`),
                          y: parAile.map((a) => a.places),
                          marker: {
                            color: parAile.map((a) => AILE_COULEURS[a.aile] || '#20262E'),
                          },
                        },
                      ]}
                      layout={{
                        yaxis: { title: { text: 'Places', font: { size: 12 } } },
                        annotations: parAile.map((a) => ({
                          x: `Aile ${a.aile}`,
                          y: a.places,
                          text: `niveaux ${a.niveau_min} à ${a.niveau_max}`,
                          showarrow: false,
                          yshift: 12,
                          font: { size: 11, color: 'rgba(32, 38, 46, 0.72)' },
                        })),
                      }}
                      source={`Données : ${apercu.source_donnees}, scénario ${libelleScenarioApercu}.`}
                    />
                  );
                })()}
              </Section>

              <Section titre="Détail par niveau">
                <DataTable
                  colonnes={[
                    { cle: 'niveau', libelle: 'Niveau', alignement: 'droite', format: (v) => fmt(v) },
                    { cle: 'residents', libelle: 'Résidents de ce profil', alignement: 'droite', format: (v) => fmt(v) },
                    { cle: 'places', libelle: 'Places de ce niveau', alignement: 'droite', format: (v) => fmt(v) },
                    { cle: 'residents_cumul', libelle: 'Résidents cumulés', alignement: 'droite', format: (v) => fmt(v) },
                    { cle: 'places_cumul', libelle: 'Places cumulées', alignement: 'droite', format: (v) => fmt(v) },
                    { cle: 'marge', libelle: 'Marge', alignement: 'droite', format: (v) => fmt(v) },
                  ]}
                  lignes={apercu.par_niveau || []}
                />
              </Section>
            </>
          ) : null}
        </>
      ) : null}

      {onglet === 'resultats' ? (
        <>
          <ErrorSummary
            message={erreur}
            action="Vérifiez que le backend tourne (python app.py dans backend/) et que les fichiers importés contiennent les colonnes attendues."
          />

          {!resultat && !erreur ? (
            <EmptyState message="Choisissez un scénario puis lancez l'optimisation pour afficher l'affectation." />
          ) : null}

          {resultat ? (
            <>
              <Verdict
                statut={convertirStatut(resultat.status)}
                texte={construireVerdict(resultat)}
              />

              <div className="m1-transmission" role="status">
                {resultat.contrat_ecrit
                  ? `residents_affectes.csv écrit, M2, M3, M4, M5 et M7 peuvent être lancés (${resultat.heure_ecriture || ''}).`
                  : "Scénario de simulation : les fichiers du contrat n'ont pas été modifiés."}
              </div>

              {resultat.resultats ? (
                <div className="m1-ref-actions">
                  {!reference ? (
                    <button
                      type="button"
                      className="cdrs-btn cdrs-btn--secondary"
                      onClick={() =>
                        setReference({
                          runId: runIdCourant,
                          etiquette: construireEtiquetteRun(resultat, scenarios),
                          resultat,
                        })
                      }
                    >
                      Épingler comme référence
                    </button>
                  ) : reference.runId === runIdCourant ? (
                    <>
                      <span className="m1-ref-label">Ce résultat est la référence.</span>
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
                      <span className="m1-ref-label">Référence : {reference.etiquette}</span>
                      <button
                        type="button"
                        className="cdrs-btn cdrs-btn--secondary"
                        onClick={() =>
                          setReference({
                            runId: runIdCourant,
                            etiquette: construireEtiquetteRun(resultat, scenarios),
                            resultat,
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

              {estInfaisable ? (
                <div className="m1-infaisable">
                  <p className="m1-infaisable__aide">
                    Pour rendre le problème réalisable, réduisez la variation de niveau de sécurité demandée ou augmentez la capacité des unités compatibles.
                  </p>
                  {Array.isArray(resultat.residents_sans_unite) &&
                    resultat.residents_sans_unite.length > 0 ? (
                    <>
                      <p className="m1-infaisable__titre">Résidents sans unité compatible</p>
                      <ul className="m1-infaisable__liste tabular-nums">
                        {resultat.residents_sans_unite.map((id) => (
                          <li key={id}>{id}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {Array.isArray(resultat.contraintes_en_conflit) &&
                    resultat.contraintes_en_conflit.length > 0 ? (
                    <>
                      <p className="m1-infaisable__titre">Premières contraintes en conflit</p>
                      <ul className="m1-infaisable__liste">
                        {resultat.contraintes_en_conflit.slice(0, 10).map((c, idx) => (
                          <li key={`${c}-${idx}`}>{c}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
              ) : null}

              {!estInfaisable && !estSansSolution ? (
                <>
                  <StatStrip
                    items={[
                      { label: 'Écart cumulé', valeur: resultat.obj, animer: true },
                      { label: 'Résidents logés', valeur: resultat.nb_residents, animer: true },
                      {
                        label: "Taux d'occupation",
                        valeur: resultat.kpi?.taux_occupation,
                        unite: '%',
                        animer: true,
                      },
                      {
                        label: 'Temps de résolution',
                        valeur: resultat.temps_s,
                        unite: 's',
                        animer: true,
                      },
                    ]}
                  />

                  {comparaisonRef ? (
                    <Section
                      titre="Comparaison avec la référence"
                      actions={
                        <ExportButtons
                          lignes={comparaisonRef.changements}
                          nomFichier="module1_changements"
                        />
                      }
                    >
                      <p className="m1-ref-synthese">{comparaisonRef.synthese}</p>
                      <SummaryList
                        items={[
                          { label: 'Résidents comparables', valeur: fmt(comparaisonRef.comparables) },
                          { label: "Changent d'unité", valeur: fmt(comparaisonRef.changentUnite) },
                          { label: "Changent d'aile", valeur: fmt(comparaisonRef.changentAile) },
                          { label: 'Nouveaux résidents', valeur: fmt(comparaisonRef.nouveaux) },
                          { label: 'Absents du nouveau résultat', valeur: fmt(comparaisonRef.absents) },
                          {
                            label: 'Écart cumulé',
                            valeur: (
                              <>
                                {fmt(reference.resultat.obj)} → {fmt(resultat.obj)}{' '}
                                <Delta
                                  valeur={resultat.obj - reference.resultat.obj}
                                  sensFavorable="baisse"
                                />
                              </>
                            ),
                          },
                          {
                            label: 'Résidents hors niveau exact',
                            valeur: (
                              <>
                                {fmt(reference.resultat.kpi?.nb_ecart_non_nul)} →{' '}
                                {fmt(resultat.kpi?.nb_ecart_non_nul)}{' '}
                                <Delta
                                  valeur={
                                    (resultat.kpi?.nb_ecart_non_nul ?? 0) -
                                    (reference.resultat.kpi?.nb_ecart_non_nul ?? 0)
                                  }
                                  sensFavorable="baisse"
                                />
                              </>
                            ),
                          },
                          {
                            label: "Taux d'occupation",
                            valeur: (() => {
                              const d =
                                Math.round(
                                  ((resultat.kpi?.taux_occupation ?? 0) -
                                    (reference.resultat.kpi?.taux_occupation ?? 0)) *
                                  10
                                ) / 10;
                              return `${d >= 0 ? '+' : '−'}${Math.abs(d).toLocaleString('fr-FR')} points`;
                            })(),
                          },
                          {
                            label: 'Temps de résolution',
                            valeur: `${fmt(reference.resultat.temps_s)} s → ${fmt(resultat.temps_s)} s`,
                          },
                        ]}
                      />

                      <Figure
                        titre={comparaisonRef.titreOcc}
                        sousTitre="Comparaison du nombre de résidents logés par aile."
                        data={[
                          {
                            type: 'bar',
                            name: 'Référence',
                            x: ['A', 'B', 'C'].map((a) => `Aile ${a}`),
                            y: ['A', 'B', 'C'].map((a) => comparaisonRef.occRef[a]),
                            marker: { color: 'rgba(32, 38, 46, 0.35)' },
                          },
                          {
                            type: 'bar',
                            name: 'Résultat courant',
                            x: ['A', 'B', 'C'].map((a) => `Aile ${a}`),
                            y: ['A', 'B', 'C'].map((a) => comparaisonRef.occCur[a]),
                            marker: {
                              color: ['A', 'B', 'C'].map((a) => AILE_COULEURS[a]),
                            },
                          },
                        ]}
                        layout={{
                          barmode: 'group',
                          showlegend: true,
                          legend: { orientation: 'h', y: -0.2 },
                          yaxis: { title: { text: 'Résidents', font: { size: 12 } } },
                        }}
                        source={`Référence : ${reference.etiquette}.`}
                      />

                      <DataTable
                        colonnes={[
                          { cle: 'id_resident', libelle: 'Résident' },
                          { cle: 'unite_avant', libelle: 'Unité avant' },
                          { cle: 'aile_avant', libelle: 'Aile avant', format: 'aile' },
                          { cle: 'unite_apres', libelle: 'Unité après' },
                          { cle: 'aile_apres', libelle: 'Aile après', format: 'aile' },
                          {
                            cle: 'ecart_avant',
                            libelle: 'Écart avant',
                            alignement: 'droite',
                            format: (v) => fmt(v),
                          },
                          {
                            cle: 'ecart_apres',
                            libelle: 'Écart après',
                            alignement: 'droite',
                            format: (v) => fmt(v),
                          },
                          { cle: 'mouvement', libelle: 'Mouvement' },
                        ]}
                        lignes={comparaisonRef.changements}
                      />
                      <p className="m1-note">
                        Plusieurs affectations peuvent être optimales : un déplacement n&apos;est pas toujours causé par le changement de paramètres.
                      </p>
                    </Section>
                  ) : null}

                  <Section titre="Occupation par aile">
                    <WingBars ailes={occupationAiles} />
                  </Section>

                  {resultat.tensions ? (
                    <Section titre="Points de tension">
                      <div className="m1-tensions-grid">
                        <div className="m1-tensions-bloc">
                          <p className="m1-tensions-bloc__titre">Unités pleines (100 %)</p>
                          <p className="m1-note">
                            {resultat.tensions.unites_pleines.length > 0
                              ? resultat.tensions.unites_pleines
                                .map((u) => `${u.id_unite} (${u.aile})`)
                                .join(', ')
                              : 'Aucune unité pleine.'}
                          </p>
                        </div>
                        <div className="m1-tensions-bloc">
                          <p className="m1-tensions-bloc__titre">Ailes au-dessus de 90 %</p>
                          <p className="m1-note">
                            {resultat.tensions.ailes_saturees.length > 0
                              ? resultat.tensions.ailes_saturees
                                .map((a) => `Aile ${a.aile} (${fmt(a.taux)} %)`)
                                .join(', ')
                              : 'Aucune aile au-dessus de 90 %.'}
                          </p>
                        </div>
                        <div className="m1-tensions-bloc">
                          <p className="m1-tensions-bloc__titre">Résidents avec écart &gt; 0</p>
                          <p className="m1-note">
                            {fmt(resultat.tensions.nb_ecarts_non_nuls)} résident(s) :{' '}
                            {resultat.tensions.residents_ecart
                              .slice(0, 8)
                              .map((r) => `${r.id_resident} (NP ${r.profil_securitaire} → NS ${r.niveau_securite_unite})`)
                              .join(', ')}
                            {resultat.tensions.residents_ecart.length > 8 ? '…' : ''}
                          </p>
                        </div>
                      </div>
                    </Section>
                  ) : null}

                  {planUnites ? (
                    <Section titre="Plan des unités">
                      <div className="m1-plan-scroll">
                        <div className="m1-plan-inner">
                          <Figure
                            titre={planUnites.titre}
                            sousTitre="Un carré par place. Plein : occupée. Vide : libre. Cliquez sur une unité pour filtrer le tableau."
                            data={planUnites.data}
                            layout={planUnites.layout}
                            hauteur={planUnites.hauteur}
                            onClick={(ev) => {
                              const id = ev?.points?.[0]?.customdata;
                              if (id) {
                                setUniteSelectionnee((prev) =>
                                  String(prev) === String(id) ? null : id
                                );
                              }
                            }}
                            source={`Données : ${resultat.source_donnees || 'par défaut'}, scénario ${resultat.scenario}.`}
                          />
                        </div>
                      </div>
                    </Section>
                  ) : null}

                  {repartitionEcarts ? (
                    <Section titre="Répartition des écarts">
                      <Figure
                        titre={repartitionEcarts.titre}
                        sousTitre="Nombre de résidents selon l'écart absolu entre leur profil et le niveau de leur unité."
                        data={repartitionEcarts.data}
                        layout={repartitionEcarts.layout}
                        source={`Données : ${resultat.source_donnees || 'par défaut'}, scénario ${resultat.scenario}.`}
                      />
                    </Section>
                  ) : null}

                  <Section
                    titre="Affectations"
                    actions={
                      <ExportButtons
                        lignes={lignesFiltrees}
                        nomFichier={`module1_affectations_${resultat.scenario_cle || scenario}`}
                      />
                    }
                  >
                    {uniteSelectionnee ? (
                      <div className="m1-filtre-puce">
                        <span>Unité {uniteSelectionnee} sélectionnée</span>
                        <button
                          type="button"
                          className="m1-filtre-puce__reset"
                          onClick={() => setUniteSelectionnee(null)}
                        >
                          Effacer le filtre
                        </button>
                      </div>
                    ) : null}
                    <DataTable
                      colonnes={[
                        { cle: 'id_resident', libelle: 'Résident' },
                        { cle: 'id_unite', libelle: 'Unité' },
                        { cle: 'aile', libelle: 'Aile', format: 'aile' },
                        { cle: 'profil_securitaire', libelle: 'Profil', alignement: 'droite' },
                        {
                          cle: 'niveau_securite_unite',
                          libelle: "Niveau de l'unité",
                          alignement: 'droite',
                        },
                        { cle: 'ecart', libelle: 'Écart', format: 'ecart', alignement: 'droite' },
                        { cle: 'id_regime', libelle: 'Régime' },
                      ]}
                      lignes={lignesFiltrees}
                      onLigneClick={(ligne) => {
                        setUniteSelectionnee((prev) =>
                          String(prev) === String(ligne.id_unite) ? null : ligne.id_unite
                        );
                        chargerExplication(ligne.id_resident);
                      }}
                      ligneActive={(ligne) =>
                        Boolean(uniteSelectionnee) &&
                        String(ligne.id_unite) === String(uniteSelectionnee)
                      }
                    />
                    {explainChargement ? (
                      <p className="m1-note">Chargement de l&apos;explication…</p>
                    ) : null}
                    {explainData ? (
                      <div className="m1-explain">
                        <div className="m1-explain__header">
                          <p className="m1-explain__titre">
                            Explication : {explainData.id_resident} (profil {explainData.profil_securitaire}, médical {explainData.besoins_medicaux ? 'oui' : 'non'}) → {explainData.unite_affectee || '—'} (NS {explainData.niveau_securite_unite ?? '—'}, écart {fmt(explainData.ecart)})
                          </p>
                          <button
                            type="button"
                            className="m1-filtre-puce__reset"
                            onClick={() => setExplainData(null)}
                          >
                            Fermer
                          </button>
                        </div>
                        <div className="m1-explain__grid">
                          <div>
                            <strong>Unités autorisées ({explainData.unites_autorisees.length})</strong>
                            <ul className="m1-explain__liste">
                              {explainData.unites_autorisees.slice(0, 8).map((u) => (
                                <li key={u.id_unite}>
                                  {u.id_unite} (aile {u.aile}, NS {u.niveau_securite}, écart {u.ecart})
                                </li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <strong>Unités refusées ({explainData.unites_refusees.length})</strong>
                            <ul className="m1-explain__liste">
                              {explainData.unites_refusees.slice(0, 8).map((u) => (
                                <li key={u.id_unite}>
                                  {u.id_unite} : {u.raisons.join(', ')}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </Section>

                  <details className="m1-details">
                    <summary className="m1-details__summary">Détails du calcul</summary>
                    <SummaryList
                      items={[
                        { label: 'Scénario', valeur: resultat.scenario || '—' },
                        { label: 'Source des données', valeur: resultat.source_donnees || 'par défaut' },
                        {
                          label: 'Capacité des unités',
                          valeur: fmt(Math.round((resultat.parametres?.coef_capacite ?? 1) * 100)),
                          unite: '%',
                        },
                        {
                          label: 'Variations de niveau',
                          valeur: formaterDeltas(resultat.parametres?.deltas) || 'Aucune',
                        },
                        {
                          label: 'Durée limite',
                          valeur: fmt(resultat.parametres?.time_limit ?? defautTimeLimit),
                          unite: 's',
                        },
                        { label: 'Écart cumulé (objectif)', valeur: fmt(resultat.obj) },
                        { label: 'Résidents logés', valeur: fmt(resultat.nb_residents) },
                        { label: 'Capacité totale', valeur: fmt(resultat.capacite_totale) },
                        {
                          label: "Taux d'occupation",
                          valeur: fmt(resultat.kpi?.taux_occupation),
                          unite: '%',
                        },
                        {
                          label: 'Résidents hors niveau exact',
                          valeur: fmt(resultat.kpi?.nb_ecart_non_nul),
                        },
                        { label: 'Écart maximum', valeur: fmt(resultat.kpi?.ecart_max) },
                        {
                          label: "Écart d'optimalité",
                          valeur: fmt(Math.round((resultat.gap ?? 0) * 1000) / 10),
                          unite: '%',
                        },
                        { label: 'Temps de résolution', valeur: fmt(resultat.temps_s), unite: 's' },
                      ]}
                    />
                  </details>
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}

      {onglet === 'comparer' ? (
        <>
          <div className="m1-compare-actions">
            <button
              type="button"
              className="cdrs-btn cdrs-btn--secondary"
              onClick={lancerComparaison}
              disabled={compareChargement}
              aria-busy={compareChargement}
            >
              {compareChargement ? 'Comparaison en cours' : 'Comparer les trois scénarios'}
            </button>
          </div>

          <ErrorSummary
            message={compareErreur}
            action="Vérifiez que le backend tourne (python app.py dans backend/) et que les données des scénarios sont disponibles."
          />

          {!compareData && !compareErreur ? (
            <EmptyState message="Lancez la comparaison pour évaluer les scénarios Base, Surpopulation et Aile C côte à côte." />
          ) : null}

          {compareData ? (
            <>
              <Section
                titre="Synthèse des scénarios"
                actions={
                  <ExportButtons
                    lignes={compareData}
                    nomFichier="module1_comparaison_scenarios"
                  />
                }
              >
                <p className="m1-compare-params">
                  Capacité des unités : {fmt(capacitePct)} %. Durée limite : {fmt(timeLimit)} s.
                </p>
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
                      cle: 'obj',
                      libelle: 'Écart cumulé',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'delta_obj',
                      libelle: "Variation de l'écart",
                      alignement: 'droite',
                      format: (_, ligne) => {
                        if (
                          !baseCompare ||
                          ligne.scenario === 'base' ||
                          ligne.obj === null ||
                          ligne.obj === undefined
                        ) {
                          return '—';
                        }
                        return <Delta valeur={ligne.obj - baseCompare.obj} sensFavorable="baisse" />;
                      },
                    },
                    {
                      cle: 'nb_residents',
                      libelle: 'Résidents',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'taux_occupation',
                      libelle: "Taux d'occupation (%)",
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'delta_occ',
                      libelle: "Variation de l'occupation",
                      alignement: 'droite',
                      format: (_, ligne) => {
                        if (
                          !baseCompare ||
                          ligne.scenario === 'base' ||
                          ligne.taux_occupation === null ||
                          ligne.taux_occupation === undefined
                        ) {
                          return '—';
                        }
                        const diff =
                          Math.round((ligne.taux_occupation - baseCompare.taux_occupation) * 10) /
                          10;
                        return <Delta valeur={diff} unite="%" sensFavorable="hausse" />;
                      },
                    },
                    {
                      cle: 'ecart_max',
                      libelle: 'Écart max',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'nb_ecart_non_nul',
                      libelle: 'Résidents hors niveau',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'occupation_ailes',
                      libelle: 'Occupation par aile',
                      format: (v) =>
                        v ? Object.entries(v).map(([a, val]) => `${a}:${val}`).join(' ') : '—',
                    },
                    {
                      cle: 'num_vars',
                      libelle: 'Variables',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'num_constrs',
                      libelle: 'Contraintes',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                    {
                      cle: 'temps_s',
                      libelle: 'Temps (s)',
                      alignement: 'droite',
                      format: (v) => fmt(v),
                    },
                  ]}
                  lignes={compareData}
                />
              </Section>

              <Section titre="Comparaison visuelle">
                <Figure
                  titre={construireTitreComparaison(compareData)}
                  sousTitre="Écart cumulé total par scénario."
                  data={[
                    {
                      type: 'bar',
                      x: compareData.map((l) => l.libelle),
                      y: compareData.map((l) => (l.obj !== null && l.obj !== undefined ? l.obj : 0)),
                      marker: { color: '#20262E' },
                    },
                  ]}
                  layout={{
                    yaxis: { title: { text: 'Écart cumulé', font: { size: 12 } } },
                  }}
                  source={`Données : ${uploadId ? 'importées' : 'par défaut'}, comparaison des scénarios.`}
                />
              </Section>
            </>
          ) : null}
        </>
      ) : null}

      {onglet === 'modele' ? (
        <>
          <Section
            titre="Formulation PLNE — Affectation des résidents"
            sousTitre="Modèle linéaire en nombres entiers résolu par Gurobi (backend/module_1/solver.py)."
          >
            <div className="cdrs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1.25rem' }}>
              <div>
                <h4 style={{ margin: '0 0 0.5rem' }}>Ensembles et paramètres</h4>
                <ul style={{ margin: 0, paddingLeft: '1.25rem', lineHeight: 1.7 }}>
                  <li><code>I</code> : ensemble des résidents ; <code>J</code> : ensemble des unités d’hébergement ; <code>A</code> : ensemble des ailes.</li>
                  <li><code>NPᵢ ∈ {'{1..5}'}</code> : profil sécuritaire du résident <code>i</code> ; <code>Mᵢ ∈ {'{0,1}'}</code> : besoin médical.</li>
                  <li><code>NSⱼ ∈ {'{1..5}'}</code> : niveau de sécurité de l’unité <code>j</code> ; <code>EMⱼ ∈ {'{0,1}'}</code> : équipement médical ; <code>CAPⱼ</code> : capacité maximale.</li>
                  <li><code>Incompat</code> : paires de résidents <code>(a, b)</code> ne pouvant pas cohabiter.</li>
                </ul>
              </div>

              <div>
                <h4 style={{ margin: '0 0 0.5rem' }}>Variable de décision</h4>
                <p style={{ margin: 0 }}>
                  <code>xᵢ,ⱼ ∈ {'{0, 1}'}</code> vaut <code>1</code> si le résident <code>i ∈ I</code> est affecté à l’unité <code>j ∈ J</code> (créée uniquement si <code>NPᵢ ≤ NSⱼ</code> et <code>Mᵢ ≤ EMⱼ</code>).
                </p>
              </div>

              <div>
                <h4 style={{ margin: '0 0 0.5rem' }}>Fonction objectif</h4>
                <p style={{ margin: 0 }}>
                  Minimiser la somme des écarts entre le profil sécuritaire des résidents et le niveau de sécurité de leur unité :
                </p>
                <pre style={{ margin: '0.5rem 0 0', padding: '0.75rem', background: 'var(--bg-subtle, #f6f8fa)', borderRadius: '6px', overflowX: 'auto' }}>
                  min  Σ_(i,j) |NPᵢ - NSⱼ| · xᵢ,ⱼ
                </pre>
              </div>

              <div>
                <h4 style={{ margin: '0 0 0.5rem' }}>Contraintes</h4>
                <ul style={{ margin: 0, paddingLeft: '1.25rem', lineHeight: 1.7 }}>
                  <li><strong>C1 (Affectation unique)</strong> : <code>Σⱼ xᵢ,ⱼ = 1</code> pour tout <code>i ∈ I</code>.</li>
                  <li><strong>C2 (Capacité)</strong> : <code>Σᵢ xᵢ,ⱼ ≤ CAPⱼ</code> pour tout <code>j ∈ J</code>.</li>
                  <li><strong>C3 (Sécurité)</strong> : <code>NPᵢ ≤ NSⱼ</code> pour toute affectation autorisée <code>xᵢ,ⱼ</code>.</li>
                  <li><strong>C4 (Médical)</strong> : <code>Mᵢ ≤ EMⱼ</code> pour toute affectation autorisée <code>xᵢ,ⱼ</code>.</li>
                  <li><strong>C5 (Incompatibilités)</strong> : <code>xₐ,ⱼ + x_b,ⱼ ≤ 1</code> pour toute paire <code>(a, b) ∈ Incompat</code> et toute unité <code>j ∈ J</code>.</li>
                  <li><strong>E1 (Taux max par aile, optionnel)</strong> : <code>Σ_(i, j∈Jₐ) xᵢ,ⱼ ≤ τ_max · Σ_(j∈Jₐ) CAPⱼ</code> pour chaque aile <code>a ∈ A</code>.</li>
                  <li><strong>E2 (Plafond profil 5, optionnel)</strong> : <code>Σ_(i: NPᵢ=5) xᵢ,ⱼ ≤ K₅</code> pour chaque unité <code>j ∈ J</code>.</li>
                </ul>
              </div>
            </div>
          </Section>
        </>
      ) : null}
    </ModulePage>
  );
}
