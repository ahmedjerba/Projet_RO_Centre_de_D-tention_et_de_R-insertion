import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js-basic-dist-min';
import './ui.css';

const Plot = createPlotlyComponent(Plotly);

export const AILE_COULEURS = {
  A: '#3B6EA5',
  B: '#C98B2B',
  C: '#B5473A',
};

export const PLOT_COLORS = AILE_COULEURS;

export const PLOT_CONFIG = {
  displayModeBar: false,
  responsive: true,
};

export function createPlotLayout(overrides = {}) {
  const base = {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: {
      family: "'Public Sans', system-ui, sans-serif",
      size: 13,
      color: '#20262E',
    },
    margin: { t: 16, r: 16, b: 40, l: 48 },
    xaxis: {
      showgrid: false,
      zeroline: false,
      linecolor: 'rgba(32, 38, 46, 0.2)',
      linewidth: 1,
      tickfont: { size: 12, color: 'rgba(32, 38, 46, 0.72)' },
    },
    yaxis: {
      showgrid: true,
      gridcolor: 'rgba(32, 38, 46, 0.1)',
      gridwidth: 1,
      zeroline: false,
      linecolor: 'rgba(32, 38, 46, 0.2)',
      linewidth: 1,
      tickfont: { size: 12, color: 'rgba(32, 38, 46, 0.72)' },
    },
    showlegend: false,
    hoverlabel: {
      bgcolor: '#20262E',
      bordercolor: '#20262E',
      font: {
        family: "'Public Sans', system-ui, sans-serif",
        size: 12,
        color: '#FBFBFA',
      },
    },
  };

  return {
    ...base,
    ...overrides,
    xaxis: { ...base.xaxis, ...(overrides.xaxis || {}) },
    yaxis: { ...base.yaxis, ...(overrides.yaxis || {}) },
    margin: { ...base.margin, ...(overrides.margin || {}) },
    font: { ...base.font, ...(overrides.font || {}) },
  };
}

async function parseResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  let payload = null;

  if (contentType.includes('application/json')) {
    payload = await response.json();
  } else {
    const text = await response.text();
    payload = text ? { message: text } : null;
  }

  if (!response.ok || (payload && payload.status === 'error')) {
    const message =
      (payload && payload.message) ||
      `Erreur serveur (${response.status}). Vérifiez que le backend Flask est démarré.`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

export async function getJson(url, params) {
  let targetUrl = url;
  if (params && Object.keys(params).length > 0) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        search.append(key, String(value));
      }
    });
    const qs = search.toString();
    if (qs) {
      targetUrl += (url.includes('?') ? '&' : '?') + qs;
    }
  }

  const response = await fetch(targetUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  return parseResponse(response);
}

export async function postForm(url, formData) {
  const response = await fetch(url, {
    method: 'POST',
    body: formData,
  });

  return parseResponse(response);
}

export function useRun() {
  const [resultat, setResultat] = useState(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState(null);

  const lancer = useCallback(async (url, params) => {
    setChargement(true);
    setErreur(null);
    try {
      const data = await getJson(url, params);
      setResultat(data);
      return data;
    } catch (err) {
      setErreur(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setChargement(false);
    }
  }, []);

  const reinitialiser = useCallback(() => {
    setResultat(null);
    setErreur(null);
  }, []);

  return { lancer, resultat, chargement, erreur, reinitialiser };
}

/*
 * SiteMark : petit plan SVG schématique des trois ailes A, B et C autour d'une cour.
 * Props : taille ('petit' | 'grand'), ailesActives (Array<'A' | 'B' | 'C'>), surFondSombre (boolean).
 */
export function SiteMark({ taille = 'petit', ailesActives = ['A', 'B', 'C'], surFondSombre = false }) {
  const actives = new Set(ailesActives.map((a) => String(a).toUpperCase()));
  const contourInactif = surFondSombre ? 'rgba(251, 251, 250, 0.35)' : 'rgba(32, 38, 46, 0.28)';

  const styleAile = (lettre) =>
    actives.has(lettre)
      ? { fill: AILE_COULEURS[lettre], stroke: AILE_COULEURS[lettre], strokeWidth: 1.5 }
      : { fill: 'none', stroke: contourInactif, strokeWidth: 1.5 };

  return (
    <svg
      viewBox="0 0 90 60"
      className={`cdrs-site-mark cdrs-site-mark--${taille === 'grand' ? 'grand' : 'petit'}`}
      aria-hidden="true"
    >
      <rect x="6" y="8" width="18" height="44" rx="1" {...styleAile('A')} />
      <rect x="24" y="8" width="42" height="16" rx="1" {...styleAile('B')} />
      <rect x="66" y="8" width="18" height="44" rx="1" {...styleAile('C')} />
    </svg>
  );
}

/*
 * FlowStrip : schéma horizontal des dépendances amont et aval d'un module.
 * Props : courant (string), recoitDe (Array<{ id?, libelle }>), envoieA (Array<{ id?, libelle }>), onNavigate ((id: number) => void).
 */
export function FlowStrip({ courant, recoitDe = [], envoieA = [], onNavigate }) {
  if (!recoitDe.length && !envoieA.length) return null;

  const renderNoeuds = (liste) => (
    <div className={`cdrs-flow-strip__groupe ${liste.length > 4 ? 'cdrs-flow-strip__groupe--empile' : ''}`}>
      {liste.map((item, idx) =>
        item.id && onNavigate ? (
          <a
            key={item.id || idx}
            href={`#/module-${item.id}`}
            className="cdrs-flow-strip__lien"
            onClick={(e) => {
              e.preventDefault();
              onNavigate(item.id);
            }}
          >
            {item.libelle || `M${item.id}`}
          </a>
        ) : (
          <span key={item.libelle || idx} className="cdrs-flow-strip__lien">
            {item.libelle || item}
          </span>
        )
      )}
    </div>
  );

  return (
    <>
      <p className="visually-hidden">
        {recoitDe.length > 0 ? `Reçoit de ${recoitDe.map((m) => m.libelle || m).join(', ')}. ` : ''}
        {envoieA.length > 0 ? `Envoie à ${envoieA.map((m) => m.libelle || m).join(', ')}.` : ''}
      </p>
      <div className="cdrs-flow-strip" aria-hidden="true">
        {recoitDe.length > 0 ? (
          <>
            {renderNoeuds(recoitDe)}
            <span className="cdrs-flow-strip__trait" />
          </>
        ) : null}
        <span className="cdrs-flow-strip__courant">{courant}</span>
        {envoieA.length > 0 ? (
          <>
            <span className="cdrs-flow-strip__trait" />
            {renderNoeuds(envoieA)}
          </>
        ) : null}
      </div>
    </>
  );
}

function useCountUp(cible, activer) {
  const estNombre = typeof cible === 'number' && Number.isFinite(cible);
  const [valeur, setValeur] = useState(cible);
  const prevRef = useRef(cible);

  useEffect(() => {
    if (!activer || !estNombre) {
      setValeur(cible);
      prevRef.current = cible;
      return undefined;
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion || prevRef.current === cible) {
      setValeur(cible);
      prevRef.current = cible;
      return undefined;
    }

    prevRef.current = cible;
    const duree = 700;
    const debut = performance.now();
    const decimales = Number.isInteger(cible) ? 0 : 1;
    let rafId = null;

    const step = (now) => {
      const p = Math.min(1, (now - debut) / duree);
      const ease = 1 - Math.pow(1 - p, 3);
      const v = cible * ease;
      setValeur(decimales === 0 ? Math.round(v) : Number(v.toFixed(decimales)));
      if (p < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setValeur(cible);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [cible, activer, estNombre]);

  return valeur;
}

function StatStripItem({ item }) {
  const v = useCountUp(item.valeur, Boolean(item.animer));
  const affichage =
    typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('fr-FR') : v;

  return (
    <div className="cdrs-stat-strip__item">
      <div className="cdrs-stat-strip__valeur-ligne">
        <span className="cdrs-stat-strip__valeur tabular-nums">{affichage}</span>
        {item.unite ? <span className="cdrs-stat-strip__unite">{item.unite}</span> : null}
      </div>
      <div className="cdrs-stat-strip__label">{item.label}</div>
      {item.detail ? <div className="cdrs-stat-strip__detail">{item.detail}</div> : null}
    </div>
  );
}

/*
 * StatStrip : bandeau de 3 à 5 chiffres clés en grand format serif avec animation optionnelle.
 * Props : items (Array<{ label: string, valeur: number | string, unite?: string, detail?: string, animer?: boolean }>).
 */
export function StatStrip({ items = [] }) {
  if (!items.length) return null;

  return (
    <div className="cdrs-stat-strip">
      {items.map((item, idx) => (
        <StatStripItem key={item.label || idx} item={item} />
      ))}
    </div>
  );
}

/*
 * WingBars : jauges d'occupation horizontales par aile avec pourcentage.
 * Props : ailes (Array<{ aile: 'A' | 'B' | 'C', occupe: number, capacite: number }>), titre (string).
 */
export function WingBars({ ailes = [], titre }) {
  if (!ailes.length) return null;

  return (
    <div className="cdrs-wing-bars">
      {titre ? <p className="cdrs-wing-bars__titre">{titre}</p> : null}
      {ailes.map((item) => {
        const lettre = String(item.aile || '').toUpperCase();
        const occ = Number(item.occupe) || 0;
        const cap = Number(item.capacite) || 0;
        const pct = cap > 0 ? Math.min(100, Math.round((occ / cap) * 100)) : 0;
        const couleur = AILE_COULEURS[lettre] || '#20262E';
        const texte = `${occ.toLocaleString('fr-FR')} sur ${cap.toLocaleString('fr-FR')} places, ${pct} %`;

        return (
          <div key={lettre} className="cdrs-wing-bars__row">
            <AileTag aile={lettre} />
            <div
              className="cdrs-wing-bars__piste"
              role="img"
              aria-label={`Aile ${lettre} : ${texte}`}
            >
              <div
                className="cdrs-wing-bars__remplissage"
                style={{ width: `${pct}%`, backgroundColor: couleur }}
              />
            </div>
            <span className="cdrs-wing-bars__texte tabular-nums">{texte}</span>
          </div>
        );
      })}
    </div>
  );
}

/*
 * Delta : affiche une variation signée avec flèche SVG et sens favorable/défavorable.
 * Props : valeur (number), unite (string), sensFavorable ('baisse' | 'hausse').
 */
export function Delta({ valeur, unite = '', sensFavorable = 'baisse' }) {
  if (valeur === null || valeur === undefined || Number.isNaN(Number(valeur))) {
    return <span>—</span>;
  }
  const n = Number(valeur);
  const estPositif = n > 0;
  const estNegatif = n < 0;
  const favorable =
    n === 0 || (sensFavorable === 'baisse' ? estNegatif : estPositif);

  const signe = estPositif ? '+' : estNegatif ? '−' : '';
  const absStr = Math.abs(n).toLocaleString('fr-FR');

  return (
    <span className={`cdrs-delta tabular-nums ${favorable ? '' : 'cdrs-delta--defavorable'}`}>
      {n !== 0 ? (
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          {estPositif ? (
            <path d="M5 8V2M5 2L2 5M5 2L8 5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M5 2V8M5 8L2 5M5 8L8 5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          )}
        </svg>
      ) : null}
      <span>
        {signe}
        {absStr}
        {unite ? ` ${unite}` : ''}
      </span>
    </span>
  );
}

/*
 * Section : bloc structurant de page avec filet encre 2px, titre, description et actions.
 * Props : titre (string), description (string), actions (ReactNode), id (string), children (ReactNode).
 */
export function Section({ titre, description, actions, id, children }) {
  return (
    <section id={id} className="cdrs-section">
      {(titre || description || actions) && (
        <div className="cdrs-section__header">
          <div className="cdrs-section__titles">
            {titre ? <h2 className="cdrs-section-title">{titre}</h2> : null}
            {description ? <p className="cdrs-section__desc">{description}</p> : null}
          </div>
          {actions ? <div className="cdrs-section__actions">{actions}</div> : null}
        </div>
      )}
      {children}
    </section>
  );
}

/*
 * RunProgress : barre fine indéterminée en haut de la zone centrale pendant un calcul.
 * Props : actif (boolean).
 */
export function RunProgress({ actif = false }) {
  if (!actif) return null;

  return (
    <div className="cdrs-run-progress" role="status" aria-live="polite">
      <div className="cdrs-run-progress__barre" />
      <span className="visually-hidden">Le solveur cherche la meilleure affectation</span>
    </div>
  );
}

/*
 * AileTag : affiche le carré coloré et la lettre d'une aile (A, B ou C).
 * Props : aile (string).
 */
export function AileTag({ aile }) {
  const lettre = String(aile || '').trim().toUpperCase();
  const couleur = AILE_COULEURS[lettre] || 'rgba(32, 38, 46, 0.35)';

  return (
    <span className="cdrs-aile-tag">
      <span
        className="cdrs-aile-tag__carre"
        style={{ backgroundColor: couleur }}
        aria-hidden="true"
      />
      <span>{lettre || '—'}</span>
    </span>
  );
}

const STATUTS = {
  optimal: {
    libelle: 'Optimal',
    symbole: (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path d="M4.2 7.2L6.1 9.1L9.8 5.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  infaisable: {
    libelle: 'Infaisable',
    symbole: (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path d="M4.8 4.8L9.2 9.2M9.2 4.8L4.8 9.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  },
  limite_temps: {
    libelle: 'Limite de temps',
    symbole: (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path d="M7 4V7.3L9.2 8.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
};

/*
 * StatusMark : pictogramme et libellé pour le statut du solveur.
 * Props : statut ('optimal' | 'infaisable' | 'limite_temps' | string).
 */
export function StatusMark({ statut }) {
  const cle = String(statut || '').toLowerCase();
  const config = STATUTS[cle] || {
    libelle: statut || 'Inconnu',
    symbole: (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    ),
  };

  return (
    <span className={`cdrs-status-mark cdrs-status-mark--${cle || 'inconnu'}`}>
      <span className="cdrs-status-mark__icone">{config.symbole}</span>
      <span className="cdrs-status-mark__texte">{config.libelle}</span>
    </span>
  );
}

/*
 * RunButton : bouton principal de lancement avec état de chargement.
 * Props : onClick (() => void), chargement (boolean), disabled (boolean), libelle (string).
 */
export function RunButton({ onClick, chargement = false, disabled = false, libelle = "Lancer l'optimisation" }) {
  return (
    <button
      type="button"
      className="cdrs-btn cdrs-btn--primary cdrs-run-button"
      onClick={onClick}
      disabled={chargement || disabled}
      aria-busy={chargement}
    >
      {chargement ? 'Calcul en cours' : libelle}
    </button>
  );
}

/*
 * Verdict : phrase de résultat en tête des résultats avec filet gauche 4px et statut du solveur.
 * Props : statut (string), texte (string).
 */
export function Verdict({ statut, texte }) {
  if (!texte) return null;

  return (
    <section key={texte} className="cdrs-verdict" aria-live="polite">
      {statut ? (
        <div className="cdrs-verdict__statut">
          <StatusMark statut={statut} />
        </div>
      ) : null}
      <p className="cdrs-verdict__texte">{texte}</p>
    </section>
  );
}

/*
 * SummaryList : liste de définition des indicateurs clés.
 * Props : items (Array<{ label: string, valeur: string | number, unite?: string }>).
 */
export function SummaryList({ items = [] }) {
  if (!items.length) return null;

  return (
    <dl className="cdrs-summary-list">
      {items.map((item, index) => (
        <div key={item.label || index} className="cdrs-summary-list__row">
          <dt className="cdrs-summary-list__label">{item.label}</dt>
          <dd className="cdrs-summary-list__value tabular-nums">
            {item.valeur}
            {item.unite ? <span className="cdrs-summary-list__unite"> {item.unite}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/*
 * ErrorSummary : bandeau d'erreur clair en haut de la zone centrale.
 * Props : titre (string), message (string), action (string).
 */
export function ErrorSummary({ titre = 'Un problème est survenu', message, action }) {
  if (!message) return null;

  return (
    <div className="cdrs-error-summary" role="alert">
      <h2 className="cdrs-error-summary__titre">{titre}</h2>
      <p className="cdrs-error-summary__message">{message}</p>
      {action ? <p className="cdrs-error-summary__action">{action}</p> : null}
    </div>
  );
}

/*
 * EmptyState : message d'attente invitant à lancer l'optimisation.
 * Props : message (string).
 */
export function EmptyState({ message }) {
  if (!message) return null;

  return (
    <div className="cdrs-empty-state">
      <p className="cdrs-empty-state__message">{message}</p>
    </div>
  );
}

/*
 * Tabs : onglets accessibles avec filet actif 2px et badge numérique optionnel.
 * Props : onglets (Array<{ cle: string, libelle: string, badge?: string | number }>), actif (string), onChange ((cle: string) => void).
 */
export function Tabs({ onglets = [], actif, onChange }) {
  const baseId = useId();
  if (!onglets.length) return null;

  return (
    <div className="cdrs-tabs" role="tablist" aria-label="Vues des résultats">
      {onglets.map((onglet) => {
        const estActif = onglet.cle === actif;
        return (
          <button
            key={onglet.cle}
            id={`${baseId}-tab-${onglet.cle}`}
            type="button"
            role="tab"
            aria-selected={estActif}
            className={`cdrs-tabs__item ${estActif ? 'cdrs-tabs__item--actif' : ''}`}
            onClick={() => onChange(onglet.cle)}
          >
            <span>{onglet.libelle}</span>
            {onglet.badge !== undefined && onglet.badge !== null ? (
              <span className="cdrs-tabs__badge tabular-nums">{onglet.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function echapperCsv(valeur) {
  if (valeur === null || valeur === undefined) return '';
  const str = String(valeur);
  if (/[",;\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function telechargerBlob(contenu, typeMime, nomComplet) {
  const blob = new Blob([contenu], { type: typeMime });
  const url = URL.createObjectURL(blob);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nomComplet;
  document.body.appendChild(lien);
  lien.click();
  document.body.removeChild(lien);
  URL.revokeObjectURL(url);
}

/*
 * ExportButtons : boutons d'export CSV et JSON générés côté client.
 * Props : lignes (Array<object>), nomFichier (string).
 */
export function ExportButtons({ lignes = [], nomFichier = 'export' }) {
  const desactive = !lignes || lignes.length === 0;

  const exporterCsv = () => {
    if (desactive) return;
    const cles = Object.keys(lignes[0]);
    const entete = cles.map(echapperCsv).join(';');
    const corps = lignes.map((ligne) => cles.map((c) => echapperCsv(ligne[c])).join(';'));
    const csv = '\uFEFF' + [entete, ...corps].join('\r\n');
    telechargerBlob(csv, 'text/csv;charset=utf-8;', `${nomFichier}.csv`);
  };

  const exporterJson = () => {
    if (desactive) return;
    const json = JSON.stringify(lignes, null, 2);
    telechargerBlob(json, 'application/json;charset=utf-8;', `${nomFichier}.json`);
  };

  return (
    <div className="cdrs-export-buttons">
      <button
        type="button"
        className="cdrs-btn cdrs-btn--secondary"
        onClick={exporterCsv}
        disabled={desactive}
      >
        Exporter en CSV
      </button>
      <button
        type="button"
        className="cdrs-btn cdrs-btn--secondary"
        onClick={exporterJson}
        disabled={desactive}
      >
        Exporter en JSON
      </button>
    </div>
  );
}

/*
 * ScenarioSelect : sélecteur de scénario avec slot optionnel pour paramètres manuels.
 * Props : options (Array<{ cle: string, libelle: string }>), value (string), onChange ((cle: string) => void), libelle (string), children (ReactNode).
 */
export function ScenarioSelect({
  options = [],
  value,
  onChange,
  libelle = 'Scénario',
  children,
}) {
  const selectId = useId();

  return (
    <div className="cdrs-scenario-select">
      <h2 className="cdrs-scenario-select__titre">Scénario</h2>
      <div className="cdrs-scenario-select__champ">
        <label htmlFor={selectId} className="cdrs-scenario-select__label">
          {libelle}
        </label>
        <select
          id={selectId}
          className="cdrs-scenario-select__select"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((opt) => (
            <option key={opt.cle} value={opt.cle}>
              {opt.libelle}
            </option>
          ))}
        </select>
      </div>
      {children ? <div className="cdrs-scenario-select__slot">{children}</div> : null}
    </div>
  );
}

/*
 * Figure : graphique Plotly encadré par un titre-conclusion, des actions optionnelles, un sous-titre et une source.
 * Props : titre (string), sousTitre (string), data (Array<object>), layout (object), source (string), hauteur (number), onClick ((ev) => void), actions (ReactNode).
 */
export function Figure({
  titre,
  sousTitre,
  data = [],
  layout = {},
  source,
  hauteur = 320,
  onClick,
  actions,
}) {
  const layoutFinal = createPlotLayout({
    height: hauteur,
    ...layout,
  });

  return (
    <figure className="cdrs-figure">
      {(titre || sousTitre || actions) && (
        <div className="cdrs-figure__header">
          <div>
            {titre ? <figcaption className="cdrs-figure__titre">{titre}</figcaption> : null}
            {sousTitre ? <p className="cdrs-figure__sous-titre">{sousTitre}</p> : null}
          </div>
          {actions ? <div className="cdrs-figure__actions">{actions}</div> : null}
        </div>
      )}
      <div className="cdrs-figure__graphe">
        <Plot
          data={data}
          layout={layoutFinal}
          config={PLOT_CONFIG}
          onClick={onClick}
          useResizeHandler
          style={{ width: '100%', height: `${hauteur}px` }}
        />
      </div>
      {source ? <p className="cdrs-figure__source">{source}</p> : null}
    </figure>
  );
}

const TAILLE_PAGE = 25;

function formaterCellule(valeur, col, ligne) {
  if (col.format === 'aile') {
    return <AileTag aile={valeur} />;
  }
  if (col.format === 'barre') {
    const num = Number(valeur) || 0;
    const max = Number(col.max) || 100;
    const pct = max > 0 ? Math.min(100, Math.max(0, (num / max) * 100)) : 0;
    return (
      <span className="cdrs-data-table__barre-cell">
        <span className="cdrs-data-table__barre-piste" aria-hidden="true">
          <span className="cdrs-data-table__barre-fill" style={{ width: `${pct}%` }} />
        </span>
        <span>{num.toLocaleString('fr-FR')}</span>
      </span>
    );
  }
  if (typeof col.format === 'function') {
    return col.format(valeur, ligne);
  }
  if (valeur === null || valeur === undefined || valeur === '') {
    return '—';
  }
  return String(valeur);
}

function classeCellule(valeur, col) {
  if (col.format !== 'ecart') return '';
  const n = Math.min(3, Math.max(0, Math.abs(Number(valeur) || 0)));
  return `cdrs-data-table__ecart-${n}`;
}

/*
 * DataTable : tableau générique avec tri, pagination (25 lignes), formats spéciaux ('aile', 'ecart', 'barre') et sélection de ligne.
 * Props : colonnes (Array<{ cle, libelle, format?, max?, alignement? }>), lignes (Array<object>), onLigneClick ((ligne) => void), ligneActive ((ligne) => boolean).
 */
export function DataTable({ colonnes = [], lignes = [], onLigneClick, ligneActive }) {
  const [triCle, setTriCle] = useState(null);
  const [triOrdre, setTriOrdre] = useState('asc');
  const [page, setPage] = useState(0);

  const lignesTriees = useMemo(() => {
    if (!triCle) return lignes;
    const copie = [...lignes];
    copie.sort((a, b) => {
      const va = a[triCle];
      const vb = b[triCle];
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      const na = Number(va);
      const nb = Number(vb);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) {
        return triOrdre === 'asc' ? na - nb : nb - na;
      }
      const comp = String(va).localeCompare(String(vb), 'fr', { numeric: true });
      return triOrdre === 'asc' ? comp : -comp;
    });
    return copie;
  }, [lignes, triCle, triOrdre]);

  const totalPages = Math.max(1, Math.ceil(lignesTriees.length / TAILLE_PAGE));
  const pageCourante = Math.min(page, totalPages - 1);
  const debut = pageCourante * TAILLE_PAGE;
  const lignesPage = lignesTriees.slice(debut, debut + TAILLE_PAGE);

  const basculerTri = (cle) => {
    setPage(0);
    if (triCle === cle) {
      setTriOrdre((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setTriCle(cle);
      setTriOrdre('asc');
    }
  };

  if (!lignes.length) {
    return null;
  }

  return (
    <div className="cdrs-data-table-wrap">
      <div className="cdrs-data-table-scroll">
        <table className="cdrs-data-table">
          <thead>
            <tr>
              {colonnes.map((col) => {
                const estTrie = triCle === col.cle;
                const align = col.alignement === 'droite' ? 'droite' : 'gauche';
                return (
                  <th
                    key={col.cle}
                    className={`cdrs-data-table__th cdrs-data-table__th--${align}`}
                    aria-sort={
                      estTrie ? (triOrdre === 'asc' ? 'ascending' : 'descending') : 'none'
                    }
                  >
                    <button
                      type="button"
                      className="cdrs-data-table__sort-btn"
                      onClick={() => basculerTri(col.cle)}
                    >
                      <span>{col.libelle}</span>
                      {estTrie ? (
                        <span className="cdrs-data-table__sort-ind" aria-hidden="true">
                          {triOrdre === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {lignesPage.map((ligne, idx) => {
              const estActive = ligneActive ? ligneActive(ligne) : false;
              const estCliquable = typeof onLigneClick === 'function';
              return (
                <tr
                  key={ligne.id || ligne.id_resident || debut + idx}
                  className={`cdrs-data-table__tr ${estCliquable ? 'cdrs-data-table__tr--cliquable' : ''
                    } ${estActive ? 'cdrs-data-table__tr--active' : ''}`}
                  onClick={estCliquable ? () => onLigneClick(ligne) : undefined}
                  onKeyDown={
                    estCliquable
                      ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onLigneClick(ligne);
                        }
                      }
                      : undefined
                  }
                  tabIndex={estCliquable ? 0 : undefined}
                  role={estCliquable ? 'button' : undefined}
                >
                  {colonnes.map((col) => {
                    const align = col.alignement === 'droite' ? 'droite' : 'gauche';
                    return (
                      <td
                        key={col.cle}
                        className={`cdrs-data-table__td cdrs-data-table__td--${align} ${align === 'droite' ? 'tabular-nums' : ''
                          } ${classeCellule(ligne[col.cle], col)}`}
                      >
                        {formaterCellule(ligne[col.cle], col, ligne)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="cdrs-data-table__pagination">
          <span className="cdrs-data-table__page-info tabular-nums">
            Lignes {debut + 1} à {Math.min(debut + TAILLE_PAGE, lignesTriees.length)} sur{' '}
            {lignesTriees.length}
          </span>
          <div className="cdrs-data-table__page-actions">
            <button
              type="button"
              className="cdrs-btn cdrs-btn--secondary"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={pageCourante === 0}
            >
              Précédent
            </button>
            <button
              type="button"
              className="cdrs-btn cdrs-btn--secondary"
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={pageCourante >= totalPages - 1}
            >
              Suivant
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/*
 * DataSourcePanel : bloc d'import CSV/JSON/XLSX par glisser-déposer ou sélection.
 * Props : champs (Array<{ cle: string, libelle: string }>), endpointUpload (string), onImported ((uploadId: string | null, data: object | null) => void).
 */
export function DataSourcePanel({
  champs = [],
  endpointUpload,
  onImported,
}) {
  const baseId = useId();
  const [fichiers, setFichiers] = useState({});
  const [erreursChamps, setErreursChamps] = useState({});
  const [erreurGlobale, setErreurGlobale] = useState(null);
  const [chargement, setChargement] = useState(false);
  const [sourceActive, setSourceActive] = useState(null);

  const selectionnerFichier = (cle, file) => {
    if (!file) return;
    setFichiers((prev) => ({ ...prev, [cle]: file }));
    setErreursChamps((prev) => ({ ...prev, [cle]: null }));
    setErreurGlobale(null);
  };

  const gererDrop = (cle, e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      selectionnerFichier(cle, file);
    }
  };

  const envoyer = async (e) => {
    e.preventDefault();
    if (!endpointUpload) return;

    const clesSelectionnees = Object.keys(fichiers).filter((k) => fichiers[k]);
    if (clesSelectionnees.length === 0) {
      setErreurGlobale('Sélectionnez au moins un fichier avant d’importer.');
      return;
    }

    const formData = new FormData();
    clesSelectionnees.forEach((cle) => {
      formData.append(cle, fichiers[cle]);
    });

    setChargement(true);
    setErreurGlobale(null);
    setErreursChamps({});

    try {
      const data = await postForm(endpointUpload, formData);
      const noms = clesSelectionnees.map((c) => fichiers[c].name).join(', ');
      setSourceActive(noms);
      if (onImported) {
        onImported(data.upload_id || data.uploadId || null, data);
      }
    } catch (err) {
      const payload = err.payload || {};
      if (payload.field && payload.message) {
        setErreursChamps({ [payload.field]: payload.message });
      } else if (payload.errors && typeof payload.errors === 'object') {
        setErreursChamps(payload.errors);
      } else {
        setErreurGlobale(err.message || 'Impossible d’importer les fichiers.');
      }
    } finally {
      setChargement(false);
    }
  };

  const revenirParDefaut = () => {
    setFichiers({});
    setErreursChamps({});
    setErreurGlobale(null);
    setSourceActive(null);
    if (onImported) {
      onImported(null, null);
    }
  };

  return (
    <div className="cdrs-data-source">
      <h2 className="cdrs-data-source__titre">Données</h2>
      <p className="cdrs-data-source__etat">
        {sourceActive
          ? `Données importées : ${sourceActive}`
          : 'Données par défaut'}
      </p>
      {sourceActive ? (
        <button
          type="button"
          className="cdrs-data-source__reset"
          onClick={revenirParDefaut}
        >
          Revenir aux données par défaut
        </button>
      ) : null}

      <form onSubmit={envoyer} className="cdrs-data-source__form">
        {champs.map((champ) => {
          const inputId = `${baseId}-${champ.cle}`;
          const fichier = fichiers[champ.cle];
          const erreurChamp = erreursChamps[champ.cle];

          return (
            <div key={champ.cle} className="cdrs-data-source__champ">
              <label htmlFor={inputId} className="cdrs-data-source__label">
                {champ.libelle}
              </label>
              <div
                className="cdrs-data-source__dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => gererDrop(champ.cle, e)}
              >
                <input
                  id={inputId}
                  type="file"
                  accept=".csv,.json,.xlsx"
                  className="cdrs-data-source__input"
                  onChange={(e) => selectionnerFichier(champ.cle, e.target.files?.[0])}
                />
                <span className="cdrs-data-source__fichier">
                  {fichier ? fichier.name : 'Glisser un fichier ou parcourir'}
                </span>
              </div>
              {erreurChamp ? (
                <p className="cdrs-data-source__erreur" role="alert">
                  {erreurChamp}
                </p>
              ) : null}
            </div>
          );
        })}

        {erreurGlobale ? (
          <p className="cdrs-data-source__erreur" role="alert">
            {erreurGlobale}
          </p>
        ) : null}

        {champs.length > 0 ? (
          <button
            type="submit"
            className="cdrs-btn cdrs-btn--secondary cdrs-data-source__submit"
            disabled={chargement}
          >
            {chargement ? 'Import en cours' : 'Importer les données'}
          </button>
        ) : null}
      </form>
    </div>
  );
}

/*
 * ModulePage : gabarit central d'un module avec en-tête, SiteMark en filigrane, FlowStrip et panneau latéral.
 * Props : titre (string), typeModele (string), description (string), recoitDe (Array), envoieA (Array), entrees (Array<string>), sorties (Array<string>), ailesActives (Array<'A'|'B'|'C'>), panneau (ReactNode), onNavigate ((id: number) => void), children (ReactNode).
 */
export function ModulePage({
  titre,
  typeModele,
  description,
  recoitDe = [],
  envoieA = [],
  entrees = [],
  sorties = [],
  ailesActives = ['A', 'B', 'C'],
  panneau,
  onNavigate,
  children,
}) {
  const [panneauOuvert, setPanneauOuvert] = useState(false);

  return (
    <div className="cdrs-module-layout">
      <div className="cdrs-module-centre">
        <header className="cdrs-module-header">
          <div className="cdrs-module-header__main">
            <div className="cdrs-module-header__top">
              <h1 className="cdrs-module-header__titre">{titre}</h1>
              {typeModele ? (
                <span className="cdrs-module-header__modele">{typeModele}</span>
              ) : null}
            </div>
            {description ? (
              <p className="cdrs-module-header__description">{description}</p>
            ) : null}
            <FlowStrip
              courant={titre}
              recoitDe={recoitDe}
              envoieA={envoieA}
              onNavigate={onNavigate}
            />
            {(entrees.length > 0 || sorties.length > 0) && (
              <p className="cdrs-module-header__fichiers">
                {entrees.length > 0 ? <>Lit : {entrees.join(', ')}. </> : null}
                {sorties.length > 0 ? <>Produit : {sorties.join(', ')}.</> : null}
              </p>
            )}
          </div>
          <div className="cdrs-module-header__filigrane">
            <SiteMark taille="grand" ailesActives={ailesActives} />
          </div>
        </header>

        {panneau ? (
          <div className="cdrs-module-panneau-mobile">
            <button
              type="button"
              className="cdrs-btn cdrs-btn--secondary cdrs-module-panneau-mobile__toggle"
              aria-expanded={panneauOuvert}
              onClick={() => setPanneauOuvert((o) => !o)}
            >
              {panneauOuvert ? 'Masquer les paramètres' : 'Paramètres et lancement'}
            </button>
            {panneauOuvert ? (
              <div className="cdrs-module-panneau-mobile__contenu">{panneau}</div>
            ) : null}
          </div>
        ) : null}

        <div className="cdrs-module-contenu">{children}</div>
      </div>

      {panneau ? (
        <aside className="cdrs-module-panneau" aria-label="Paramètres du module">
          {panneau}
        </aside>
      ) : null}
    </div>
  );
}

/*
 * AppShell : coquille à trois zones (navigation gauche sombre avec SiteMark, contenu central, repli mobile).
 * Props : groupes (Array<{ titre: string, modules: Array<object> }>), moduleActif (number | null), onSelectModule ((id: number | null) => void), children (ReactNode).
 */
export function AppShell({
  groupes = [],
  moduleActif,
  onSelectModule,
  children,
}) {
  const [navOuverte, setNavOuverte] = useState(false);

  const selectionner = (id) => {
    setNavOuverte(false);
    onSelectModule(id);
  };

  return (
    <div className="cdrs-shell">
      <header className="cdrs-shell__mobile-bar">
        <button
          type="button"
          className="cdrs-shell__brand-btn"
          onClick={() => selectionner(null)}
        >
          <SiteMark taille="petit" surFondSombre />
          <span>CDRS — Aide à la décision</span>
        </button>
        <button
          type="button"
          className="cdrs-btn cdrs-btn--secondary cdrs-shell__menu-btn"
          aria-expanded={navOuverte}
          onClick={() => setNavOuverte((o) => !o)}
        >
          {navOuverte ? 'Fermer' : 'Modules'}
        </button>
      </header>

      <nav
        className={`cdrs-shell__nav ${navOuverte ? 'cdrs-shell__nav--ouverte' : ''}`}
        aria-label="Navigation des modules"
      >
        <div className="cdrs-shell__nav-header">
          <button
            type="button"
            className={`cdrs-shell__brand-btn ${moduleActif === null ? 'cdrs-shell__brand-btn--actif' : ''}`}
            onClick={() => selectionner(null)}
          >
            <SiteMark taille="petit" surFondSombre />
            <span>CDRS — Aide à la décision</span>
          </button>
        </div>

        <div className="cdrs-shell__nav-groupes">
          {groupes.map((groupe) => (
            <div key={groupe.titre} className="cdrs-shell__groupe">
              <p className="cdrs-shell__groupe-titre">{groupe.titre}</p>
              <ul className="cdrs-shell__liste">
                {groupe.modules.map((mod) => {
                  const estActif = moduleActif === mod.id;
                  return (
                    <li key={mod.id}>
                      <a
                        href={`#/module-${mod.id}`}
                        className={`cdrs-shell__lien ${estActif ? 'cdrs-shell__lien--actif' : ''}`}
                        aria-current={estActif ? 'page' : undefined}
                        onClick={(e) => {
                          e.preventDefault();
                          selectionner(mod.id);
                        }}
                      >
                        <span className="cdrs-shell__lien-nom">
                          M{mod.id} {mod.nomCourt}
                        </span>
                        <span className="cdrs-shell__lien-modele">{mod.typeModele}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      <main className="cdrs-shell__main">{children}</main>
    </div>
  );
}
