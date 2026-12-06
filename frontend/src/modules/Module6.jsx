/**
 * Module 6 : Approvisionnement et stocks (PLM, Lot Sizing)
 * Appelle GET/POST /api/module_6/run : aucune optimisation côté frontend.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import Plotly from 'plotly.js-dist-min'
import './Module6.css'

const PRESETS = {
  base: { label: 'Base', desc: 'Données de référence', params: {} },
  prix_plus_20: {
    label: 'Prix fournisseur principal +20 %',
    desc: 'Hausse de 20 % des prix du fournisseur au plus large catalogue',
    params: { hausse_prix: 20, fournisseur_prix: 'principal' },
  },
  delai_plus_2: {
    label: 'Délai de livraison +2 jours',
    desc: 'Tous les fournisseurs livrent 2 jours plus tard',
    params: { delta_delai: 2, fournisseur_delai: 'tous' },
  },
  personnalise: { label: 'Personnalisé', desc: 'Vos propres paramètres', params: {} },
}

const DEFAUTS = {
  facteur: 1,
  hausse_prix: 0,
  fournisseur_prix: 'principal',
  delta_delai: 0,
  fournisseur_delai: 'tous',
  fournisseurs_exclus: [],
  facteur_budget: 1,
  penalite_rupture: 100,
  penalite_securite: 20,
  strict: false,
  source_demande: 'auto',
  time_limit: 60,
}

// Termes de la fonction objectif : même couleur dans la formule et les graphiques
const TERMES = [
  { cle: 'achat', label: "Coût d'achat", color: '#2563eb' },
  { cle: 'fixe', label: 'Coûts fixes de commande', color: '#f59e0b' },
  { cle: 'stockage', label: 'Coût de stockage', color: '#10b981' },
  { cle: 'penalite_rupture', label: 'Pénalité de rupture', color: '#dc2626' },
  { cle: 'penalite_securite', label: 'Pénalité stock de sécurité', color: '#8b5cf6' },
]
const PALETTE = ['#2563eb', '#f59e0b', '#10b981', '#dc2626', '#8b5cf6', '#0891b2', '#db2777']

const eur = (v) =>
  v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'
const num = (v, d = 1) => (v == null ? '—' : v.toLocaleString('fr-FR', { maximumFractionDigits: d }))

function Plot({ data, layout, height = 340 }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    Plotly.react(
      el,
      data,
      {
        height,
        margin: { l: 60, r: 20, t: 40, b: 50 },
        font: { family: 'system-ui, sans-serif', size: 12 },
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: 'rgba(0,0,0,0)',
        legend: { orientation: 'h', y: -0.2 },
        ...layout,
      },
      { responsive: true, displaylogo: false },
    )
  }, [data, layout, height])
  useEffect(() => {
    const el = ref.current
    return () => Plotly.purge(el)
  }, [])
  return <div ref={ref} className="m6-plot" />
}

function telecharger(nom, contenu, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = nom
  a.click()
  URL.revokeObjectURL(url)
}

function versCSV(lignes) {
  if (!lignes?.length) return ''
  const cols = Object.keys(lignes[0])
  const esc = (v) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return [cols.join(','), ...lignes.map((l) => cols.map((c) => esc(l[c])).join(','))].join('\n')
}

/* ───────────────────────── Fonction objectif ───────────────────────── */
function FonctionObjectif({ res, params }) {
  const obj = res?.objectif
  const total = obj?.total || 0
  const pr = res?.parametres?.penalite_rupture ?? params.penalite_rupture
  const ps = res?.parametres?.penalite_securite ?? params.penalite_securite
  const strict = res?.parametres?.strict ?? params.strict

  return (
    <section className="m6-card m6-objectif">
      <div className="m6-card-head">
        <h3>Fonction objectif (à minimiser)</h3>
        {obj && <span className="m6-obj-total">Z* = {eur(obj.total)}</span>}
      </div>

      <div className="m6-formule" aria-label="Fonction objectif">
        <span className="m6-min">min Z =</span>
        <span className="m6-terme" style={{ '--c': TERMES[0].color }}>
          Σ<sub>p,s,t</sub> c<sub>ps</sub>·q<sub>pst</sub>
        </span>
        <span className="m6-op">+</span>
        <span className="m6-terme" style={{ '--c': TERMES[1].color }}>
          Σ<sub>s,t</sub> CF<sub>s</sub>·y<sub>st</sub>
        </span>
        <span className="m6-op">+</span>
        <span className="m6-terme" style={{ '--c': TERMES[2].color }}>
          Σ<sub>p,t</sub> h<sub>p</sub>·I<sub>pt</sub>
        </span>
        <span className="m6-op">+</span>
        <span className={'m6-terme' + (strict ? ' m6-barre' : '')} style={{ '--c': TERMES[3].color }}>
          π<sub>R</sub>·Σ<sub>p,t</sub> r<sub>pt</sub>
        </span>
        <span className="m6-op">+</span>
        <span className={'m6-terme' + (strict ? ' m6-barre' : '')} style={{ '--c': TERMES[4].color }}>
          π<sub>S</sub>·Σ<sub>p,t</sub> e<sub>pt</sub>
        </span>
      </div>
      <p className="m6-legende-formule">
        avec π<sub>R</sub> = {num(pr)} €/kg non servi, π<sub>S</sub> = {num(ps)} €/kg sous le stock de
        sécurité{strict && ' (mode strict : r = e = 0 imposés, termes de pénalité supprimés)'}.
      </p>

      <div className="m6-termes">
        {TERMES.map((t) => {
          const v = obj?.[t.cle]
          const part = obj && total ? (100 * v) / total : 0
          return (
            <div key={t.cle} className="m6-terme-val" style={{ '--c': t.color }}>
              <span className="m6-terme-label">{t.label}</span>
              <strong>{eur(v)}</strong>
              <span className="m6-part">{obj ? `${num(part)} %` : ''}</span>
            </div>
          )
        })}
      </div>

      {obj && total > 0 && (
        <div className="m6-barre-obj" role="img" aria-label="Répartition de la fonction objectif">
          {TERMES.map((t) =>
            obj[t.cle] > 0 ? (
              <div
                key={t.cle}
                title={`${t.label} : ${eur(obj[t.cle])}`}
                style={{ width: `${(100 * obj[t.cle]) / total}%`, background: t.color }}
              />
            ) : null,
          )}
        </div>
      )}
      {obj && (
        <p className="m6-note">
          Coût réel (achat + fixes + stockage, sans pénalités) transmis à M8 :{' '}
          <strong>{eur(res.kpi.cout_total)}</strong>
        </p>
      )}

      <details className="m6-modele">
        <summary>Voir le modèle mathématique complet</summary>
        <div className="m6-modele-grid">
          <div>
            <h4>Ensembles</h4>
            <ul>
              <li>P : produits alimentaires ; S : fournisseurs ; T = {'{1..7}'} jours</li>
              <li>A ⊆ P×S : offres (couples produit-fournisseur de fournisseurs.csv)</li>
            </ul>
            <h4>Paramètres</h4>
            <ul>
              <li>D<sub>pt</sub> : demande (sortie de M3 ou demande prévue) × facteur</li>
              <li>c<sub>ps</sub> : prix unitaire ; CF<sub>s</sub> : coût fixe par commande</li>
              <li>L<sub>s</sub> : délai de livraison ; Qmin<sub>ps</sub> : quantité minimale</li>
              <li>I0<sub>p</sub>, SS<sub>p</sub>, Smax<sub>p</sub> : stock initial, de sécurité, maximal</li>
              <li>h<sub>p</sub> : coût de stockage (€/kg/jour) ; B : budget Restauration</li>
            </ul>
            <h4>Variables</h4>
            <ul>
              <li>q<sub>pst</sub> ≥ 0 : quantité commandée le jour t (continue)</li>
              <li>w<sub>pst</sub> ∈ {'{0,1}'} : ligne de commande ouverte</li>
              <li>y<sub>st</sub> ∈ {'{0,1}'} : commande passée au fournisseur s le jour t</li>
              <li>I<sub>pt</sub> ≥ 0 : stock en fin de jour ; r<sub>pt</sub>, e<sub>pt</sub> ≥ 0 : rupture, manque</li>
            </ul>
          </div>
          <div>
            <h4>Contraintes</h4>
            <ol className="m6-contraintes">
              <li>
                Bilan : I<sub>pt</sub> = I<sub>p,t−1</sub> + Σ<sub>s</sub> q<sub>p,s,t−L<sub>s</sub></sub> − D
                <sub>pt</sub> + r<sub>pt</sub>
              </li>
              <li>
                Sécurité : I<sub>pt</sub> + e<sub>pt</sub> ≥ SS<sub>p</sub> (t &lt; 7) ; I<sub>p7</sub> + e
                <sub>p7</sub> ≥ max(SS<sub>p</sub>, I0<sub>p</sub>)
              </li>
              <li>
                Lot minimal : q<sub>pst</sub> ≥ Qmin<sub>ps</sub>·w<sub>pst</sub>
              </li>
              <li>
                Activation : q<sub>pst</sub> ≤ M<sub>pst</sub>·w<sub>pst</sub>, M = Smax<sub>p</sub> + D
                <sub>p,t+L<sub>s</sub></sub>
              </li>
              <li>
                Coût fixe : w<sub>pst</sub> ≤ y<sub>st</sub>
              </li>
              <li>Budget : achat + fixes + stockage ≤ B</li>
              <li>
                Capacité : 0 ≤ I<sub>pt</sub> ≤ Smax<sub>p</sub> ; 0 ≤ r<sub>pt</sub> ≤ D<sub>pt</sub>
              </li>
              <li>
                Délais : q<sub>pst</sub> n'existe que si t + L<sub>s</sub> ≤ 7
              </li>
            </ol>
            <p className="m6-note">
              PLM : quantités et stocks continus, décisions de commande binaires (coûts fixes et lots
              minimaux).
            </p>
          </div>
        </div>
      </details>
    </section>
  )
}

/* ───────────────────────── Composant principal ───────────────────────── */
export default function Module6() {
  const [preset, setPreset] = useState('base')
  const [params, setParams] = useState(DEFAUTS)
  const [fichiers, setFichiers] = useState({})
  const [res, setRes] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [chargement, setChargement] = useState(false)
  const [comparaison, setComparaison] = useState(null)
  const [produit, setProduit] = useState('')
  const [onglet, setOnglet] = useState('commandes')
  const [filtre, setFiltre] = useState('')

  const fournisseurs = res?.fournisseurs ?? []

  function choisirPreset(nom) {
    setPreset(nom)
    if (nom !== 'personnalise') setParams((p) => ({ ...DEFAUTS, ...communs(p), ...PRESETS[nom].params }))
  }
  // Paramètres conservés d'un scénario à l'autre (données, pénalités, solveur)
  const communs = (p) => ({
    penalite_rupture: p.penalite_rupture,
    penalite_securite: p.penalite_securite,
    source_demande: p.source_demande,
    time_limit: p.time_limit,
  })
  function maj(cle, val) {
    setParams((p) => ({ ...p, [cle]: val }))
    if (!['penalite_rupture', 'penalite_securite', 'source_demande', 'time_limit'].includes(cle))
      setPreset('personnalise')
  }

  async function appeler(nomPreset, p) {
    const fd = new FormData()
    fd.append('scenario', nomPreset === 'personnalise' ? 'base' : nomPreset)
    fd.append('facteur', p.facteur)
    fd.append('hausse_prix', p.hausse_prix / 100)
    fd.append('fournisseur_prix', p.fournisseur_prix)
    fd.append('delta_delai', p.delta_delai)
    fd.append('fournisseur_delai', p.fournisseur_delai)
    fd.append('fournisseurs_exclus', p.fournisseurs_exclus.join(','))
    fd.append('facteur_budget', p.facteur_budget)
    fd.append('penalite_rupture', p.penalite_rupture)
    fd.append('penalite_securite', p.penalite_securite)
    fd.append('strict', p.strict)
    fd.append('source_demande', p.source_demande)
    fd.append('time_limit', p.time_limit)
    Object.entries(fichiers).forEach(([k, f]) => f && fd.append(k, f))
    const r = await fetch('/api/module_6/run', { method: 'POST', body: fd })
    let json
    try {
      json = await r.json()
    } catch {
      throw new Error(`Réponse invalide du serveur (HTTP ${r.status}). Le backend Flask est-il lancé ?`)
    }
    if (!r.ok) throw new Error(json.message || `HTTP ${r.status}`)
    return json
  }

  async function lancer() {
    setChargement(true)
    setErreur(null)
    try {
      const json = await appeler(preset, params)
      setRes(json)
      if (json.stocks?.length && !json.stocks.some((s) => s.id_produit === produit)) {
        // produit le plus en tension par défaut
        const pire = [...json.stocks].sort((a, b) => b.rupture + b.manque_securite - a.rupture - a.manque_securite)[0]
        setProduit(pire.id_produit)
      }
    } catch (e) {
      setErreur(e.message)
    } finally {
      setChargement(false)
    }
  }

  async function comparer() {
    setChargement(true)
    setErreur(null)
    try {
      const liste = ['base', 'prix_plus_20', 'delai_plus_2']
      if (preset === 'personnalise') liste.push('personnalise')
      const sorties = []
      for (const nom of liste) {
        const p = nom === 'personnalise' ? params : { ...DEFAUTS, ...communs(params), ...PRESETS[nom].params }
        sorties.push({ nom, label: PRESETS[nom].label, res: await appeler(nom, p) })
      }
      setComparaison(sorties)
    } catch (e) {
      setErreur(e.message)
    } finally {
      setChargement(false)
    }
  }

  const ok = res && (res.status === 'optimal' || (res.status === 'time_limit' && res.obj != null))
  const produits = useMemo(() => {
    if (!res?.stocks) return []
    const vus = new Map()
    res.stocks.forEach((s) => vus.set(s.id_produit, s.nom))
    return [...vus.entries()]
  }, [res])

  /* ── Données des graphiques ── */
  const graphStock = useMemo(() => {
    if (!ok) return null
    const lignes = res.stocks.filter((s) => s.id_produit === produit)
    if (!lignes.length) return null
    const x = lignes.map((s) => `${s.jour} (J${s.periode})`)
    return {
      data: [
        { x, y: lignes.map((s) => s.arrivees), type: 'bar', name: 'Livraisons', marker: { color: '#93c5fd' } },
        { x, y: lignes.map((s) => s.rupture), type: 'bar', name: 'Rupture', marker: { color: '#dc2626' } },
        { x, y: lignes.map((s) => s.stock_fin), type: 'scatter', mode: 'lines+markers', name: 'Stock fin de jour', line: { color: '#1d4ed8', width: 3 } },
        { x, y: lignes.map((s) => s.demande), type: 'scatter', mode: 'lines', name: 'Demande', line: { color: '#475569', dash: 'dash' } },
        { x, y: lignes.map((s) => s.stock_securite), type: 'scatter', mode: 'lines', name: 'Stock de sécurité', line: { color: '#8b5cf6', dash: 'dot' } },
        { x, y: lignes.map((s) => s.stock_max), type: 'scatter', mode: 'lines', name: 'Stock max', line: { color: '#94a3b8', dash: 'dot' } },
      ],
      layout: { title: { text: `Évolution du stock : ${lignes[0].nom}` }, yaxis: { title: { text: 'kg' } }, barmode: 'group' },
    }
  }, [ok, res, produit])

  const graphFournisseurs = useMemo(() => {
    if (!ok) return null
    const f = res.par_fournisseur.filter((x) => x.cout_achat > 0 || x.cout_fixe > 0)
    const x = f.map((v) => v.id_fournisseur)
    const text = f.map((v) => v.nom_fournisseur)
    const hovertemplate = '%{x} · %{text}<br>%{y:.2f} €<extra></extra>'
    return {
      data: [
        { x, text, hovertemplate, textposition: 'none', y: f.map((v) => v.cout_achat), type: 'bar', name: "Coût d'achat", marker: { color: TERMES[0].color } },
        { x, text, hovertemplate, textposition: 'none', y: f.map((v) => v.cout_fixe), type: 'bar', name: 'Coûts fixes', marker: { color: TERMES[1].color } },
      ],
      layout: { title: { text: 'Dépenses par fournisseur' }, barmode: 'stack', yaxis: { title: { text: '€' } } },
    }
  }, [ok, res])

  const graphCalendrier = useMemo(() => {
    if (!ok) return null
    const jours = [...new Set(res.stocks.map((s) => s.periode))].sort((a, b) => a - b)
    const fs = [...new Set(res.resultats.map((c) => c.id_fournisseur))].sort()
    return {
      data: fs.map((f, i) => ({
        x: jours.map((j) => `J${j}`),
        y: jours.map((j) =>
          res.resultats.filter((c) => c.id_fournisseur === f && c.periode_commande === j).reduce((a, c) => a + c.cout_achat, 0),
        ),
        type: 'bar',
        name: f,
        marker: { color: PALETTE[i % PALETTE.length] },
      })),
      layout: { title: { text: 'Valeur des commandes par jour' }, barmode: 'stack', yaxis: { title: { text: '€' } } },
    }
  }, [ok, res])

  const graphCouverture = useMemo(() => {
    if (!ok) return null
    const jours = [...new Set(res.stocks.map((s) => s.periode))].sort((a, b) => a - b)
    const z = produits.map(([id]) =>
      jours.map((j) => {
        const s = res.stocks.find((x) => x.id_produit === id && x.periode === j)
        return s.stock_securite ? +(s.stock_fin / s.stock_securite).toFixed(2) : null
      }),
    )
    return {
      data: [
        {
          z,
          x: jours.map((j) => `J${j}`),
          y: produits.map(([, n]) => n),
          type: 'heatmap',
          zmin: 0,
          zmax: 3,
          colorscale: [
            [0, '#dc2626'],
            [0.33, '#fde68a'],
            [0.34, '#bbf7d0'],
            [1, '#15803d'],
          ],
          colorbar: { title: { text: 'stock / SS' } },
          hovertemplate: '%{y}<br>%{x} : %{z}× le stock de sécurité<extra></extra>',
        },
      ],
      layout: { title: { text: 'Couverture : stock fin de jour / stock de sécurité' }, margin: { l: 160, r: 20, t: 40, b: 40 } },
    }
  }, [ok, res, produits])

  const graphComparaison = useMemo(() => {
    if (!comparaison) return null
    const ok2 = comparaison.filter((c) => c.res.objectif)
    return {
      data: TERMES.map((t) => ({
        x: ok2.map((c) => c.label),
        y: ok2.map((c) => c.res.objectif[t.cle]),
        type: 'bar',
        name: t.label,
        marker: { color: t.color },
      })),
      layout: { title: { text: 'Composition de la fonction objectif par scénario' }, barmode: 'stack', yaxis: { title: { text: '€' } } },
    }
  }, [comparaison])

  const lignesTable = useMemo(() => {
    if (!ok) return []
    const src = onglet === 'commandes' ? res.resultats : res.stocks
    const f = filtre.trim().toLowerCase()
    return f ? src.filter((l) => Object.values(l).some((v) => String(v).toLowerCase().includes(f))) : src
  }, [ok, res, onglet, filtre])

  return (
    <div className="m6">
      <header className="m6-header">
        <div>
          <h2>Module 6 : Approvisionnement et stocks</h2>
          <p>
            Dimensionnement de lots multi-produits, multi-fournisseurs sur 7 jours, avec délais de livraison, coûts fixes,
            lots minimaux, stock de sécurité et budget.
          </p>
        </div>
        <span className="m6-badge">PLM · Lot Sizing</span>
      </header>

      <div className="m6-layout">
        {/* ── Panneau de contrôle ── */}
        <aside className="m6-panneau">
          <section className="m6-card">
            <h3>1. Données</h3>
            <label className="m6-champ">
              Source de la demande
              <select value={params.source_demande} onChange={(e) => maj('source_demande', e.target.value)}>
                <option value="auto">Auto (sortie M3 si disponible)</option>
                <option value="m3">Sortie de M3 uniquement</option>
                <option value="prevue">Demande prévue (amorçage)</option>
              </select>
            </label>
            {[
              ['demande', 'Demande (CSV)', 'id_produit, periode, quantite_demandee'],
              ['produits', 'Produits (CSV)', 'stocks initiaux, sécurité, max, coût'],
              ['fournisseurs', 'Fournisseurs (CSV)', 'prix, délais, lots mini, coûts fixes'],
            ].map(([k, label, aide]) => (
              <label key={k} className="m6-fichier">
                <span>
                  {label} <small>{aide}</small>
                </span>
                <input type="file" accept=".csv" onChange={(e) => setFichiers((f) => ({ ...f, [k]: e.target.files[0] }))} />
              </label>
            ))}
            <p className="m6-note">Sans fichier importé, les CSV de data/input/ sont utilisés.</p>
          </section>

          <section className="m6-card">
            <h3>2. Scénario</h3>
            <div className="m6-presets">
              {Object.entries(PRESETS).map(([k, v]) => (
                <button key={k} className={'m6-preset' + (preset === k ? ' actif' : '')} onClick={() => choisirPreset(k)} title={v.desc}>
                  {v.label}
                </button>
              ))}
            </div>
            <div className="m6-grille">
              <label className="m6-champ">
                Facteur de demande
                <input type="number" step="0.05" min="0" value={params.facteur} onChange={(e) => maj('facteur', +e.target.value)} />
              </label>
              <label className="m6-champ">
                Facteur budget
                <input type="number" step="0.05" min="0" value={params.facteur_budget} onChange={(e) => maj('facteur_budget', +e.target.value)} />
              </label>
              <label className="m6-champ">
                Hausse des prix (%)
                <input type="number" step="5" value={params.hausse_prix} onChange={(e) => maj('hausse_prix', +e.target.value)} />
              </label>
              <label className="m6-champ">
                … appliquée à
                <select value={params.fournisseur_prix} onChange={(e) => maj('fournisseur_prix', e.target.value)}>
                  <option value="principal">Fournisseur principal</option>
                  <option value="tous">Tous</option>
                  {fournisseurs.map((f) => (
                    <option key={f.id_fournisseur} value={f.id_fournisseur}>
                      {f.id_fournisseur}
                    </option>
                  ))}
                </select>
              </label>
              <label className="m6-champ">
                Délai supplémentaire (j)
                <input type="number" step="1" value={params.delta_delai} onChange={(e) => maj('delta_delai', +e.target.value)} />
              </label>
              <label className="m6-champ">
                … appliqué à
                <select value={params.fournisseur_delai} onChange={(e) => maj('fournisseur_delai', e.target.value)}>
                  <option value="tous">Tous</option>
                  {fournisseurs.map((f) => (
                    <option key={f.id_fournisseur} value={f.id_fournisseur}>
                      {f.id_fournisseur}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {fournisseurs.length > 0 && (
              <fieldset className="m6-pannes">
                <legend>Fournisseurs en panne</legend>
                {fournisseurs.map((f) => (
                  <label key={f.id_fournisseur} title={f.nom_fournisseur}>
                    <input
                      type="checkbox"
                      checked={params.fournisseurs_exclus.includes(f.id_fournisseur)}
                      onChange={(e) =>
                        maj(
                          'fournisseurs_exclus',
                          e.target.checked
                            ? [...params.fournisseurs_exclus, f.id_fournisseur]
                            : params.fournisseurs_exclus.filter((x) => x !== f.id_fournisseur),
                        )
                      }
                    />
                    {f.id_fournisseur}
                  </label>
                ))}
              </fieldset>
            )}
            <details className="m6-avance">
              <summary>Paramètres avancés</summary>
              <div className="m6-grille">
                <label className="m6-champ">
                  π<sub>R</sub> rupture (€/kg)
                  <input type="number" min="0" value={params.penalite_rupture} onChange={(e) => maj('penalite_rupture', +e.target.value)} />
                </label>
                <label className="m6-champ">
                  π<sub>S</sub> sécurité (€/kg)
                  <input type="number" min="0" value={params.penalite_securite} onChange={(e) => maj('penalite_securite', +e.target.value)} />
                </label>
                <label className="m6-champ">
                  Temps limite (s)
                  <input type="number" min="1" value={params.time_limit} onChange={(e) => maj('time_limit', +e.target.value)} />
                </label>
              </div>
              <label className="m6-check">
                <input type="checkbox" checked={params.strict} onChange={(e) => maj('strict', e.target.checked)} />
                Mode strict : aucune rupture, stock de sécurité obligatoire
              </label>
            </details>
          </section>

          <div className="m6-actions">
            <button className="m6-btn primaire" onClick={lancer} disabled={chargement}>
              {chargement ? 'Optimisation…' : "▶ Lancer l'optimisation"}
            </button>
            <button className="m6-btn" onClick={comparer} disabled={chargement}>
              Comparer les scénarios
            </button>
          </div>
        </aside>

        {/* ── Résultats ── */}
        <main className="m6-resultats">
          <FonctionObjectif res={ok ? res : null} params={params} />

          {erreur && <div className="m6-alerte erreur">Erreur : {erreur}</div>}
          {res && res.status === 'infeasible' && (
            <div className="m6-alerte erreur">
              <strong>Modèle infaisable.</strong> {res.message}
              {res.contraintes_en_conflit?.length > 0 && (
                <>
                  <div>Contraintes en conflit (IIS) :</div>
                  <code className="m6-iis">{res.contraintes_en_conflit.join(', ')}</code>
                </>
              )}
            </div>
          )}
          {res && res.status === 'time_limit' && (
            <div className="m6-alerte attention">
              Limite de temps atteinte{res.obj != null ? ` : meilleure solution trouvée (gap ${num(100 * res.gap, 2)} %).` : ' sans solution.'}
            </div>
          )}

          {ok && (
            <>
              <div className="m6-statut">
                <span className={'m6-pastille ' + res.status}>{res.status}</span>
                Scénario <strong>{res.scenario}</strong> · demande : {res.source_demande} · {res.taille.variables} variables (
                {res.taille.binaires} binaires), {res.taille.contraintes} contraintes · {res.temps_s} s · gap {num(100 * res.gap, 3)} %
              </div>

              <div className="m6-kpis">
                <div className="m6-kpi">
                  <span>Coût réel</span>
                  <strong>{eur(res.kpi.cout_total)}</strong>
                  <small>{res.kpi.budget ? `${num((100 * res.kpi.cout_total) / res.kpi.budget)} % du budget` : ''}</small>
                </div>
                <div className="m6-kpi">
                  <span>Taux de service</span>
                  <strong className={res.kpi.taux_service < 99 ? 'mauvais' : 'bon'}>{num(res.kpi.taux_service, 2)} %</strong>
                  <small>{num(res.kpi.rupture_totale, 1)} kg non servis</small>
                </div>
                <div className="m6-kpi">
                  <span>Commandes passées</span>
                  <strong>{res.kpi.nb_commandes}</strong>
                  <small>{res.kpi.nb_lignes} lignes produit</small>
                </div>
                <div className="m6-kpi">
                  <span>Quantité commandée</span>
                  <strong>{num(res.kpi.quantite_commandee, 0)} kg</strong>
                  <small>demande : {num(res.kpi.demande_totale, 0)} kg</small>
                </div>
                <div className="m6-kpi">
                  <span>Jours sous sécurité</span>
                  <strong className={res.kpi.jours_sous_securite > 0 ? 'mauvais' : 'bon'}>{res.kpi.jours_sous_securite}</strong>
                  <small>couples produit × jour</small>
                </div>
              </div>

              <section className="m6-card">
                <div className="m6-card-head">
                  <h3>Stock par produit</h3>
                  <select value={produit} onChange={(e) => setProduit(e.target.value)}>
                    {produits.map(([id, n]) => (
                      <option key={id} value={id}>
                        {id} · {n}
                      </option>
                    ))}
                  </select>
                </div>
                {graphStock && <Plot {...graphStock} />}
              </section>

              <div className="m6-deux">
                <section className="m6-card">{graphFournisseurs && <Plot {...graphFournisseurs} />}</section>
                <section className="m6-card">{graphCalendrier && <Plot {...graphCalendrier} />}</section>
              </div>
              <section className="m6-card">{graphCouverture && <Plot {...graphCouverture} height={560} />}</section>

              <section className="m6-card">
                <div className="m6-card-head">
                  <div className="m6-onglets">
                    <button className={onglet === 'commandes' ? 'actif' : ''} onClick={() => setOnglet('commandes')}>
                      Plan de commandes ({res.resultats.length})
                    </button>
                    <button className={onglet === 'stocks' ? 'actif' : ''} onClick={() => setOnglet('stocks')}>
                      Stocks journaliers ({res.stocks.length})
                    </button>
                  </div>
                  <div className="m6-exports">
                    <input placeholder="Filtrer…" value={filtre} onChange={(e) => setFiltre(e.target.value)} />
                    <button className="m6-btn petit" onClick={() => telecharger(`m6_${res.scenario}_commandes.csv`, versCSV(res.resultats), 'text/csv')}>
                      CSV commandes
                    </button>
                    <button className="m6-btn petit" onClick={() => telecharger(`m6_${res.scenario}_stocks.csv`, versCSV(res.stocks), 'text/csv')}>
                      CSV stocks
                    </button>
                    <button
                      className="m6-btn petit"
                      onClick={() => telecharger(`m6_${res.scenario}.json`, JSON.stringify(res, null, 2), 'application/json')}
                    >
                      JSON
                    </button>
                  </div>
                </div>
                <div className="m6-table-wrap">
                  {onglet === 'commandes' ? (
                    <table className="m6-table">
                      <thead>
                        <tr>
                          <th>Commande</th>
                          <th>Livraison</th>
                          <th>Fournisseur</th>
                          <th>Produit</th>
                          <th className="n">Quantité (kg)</th>
                          <th className="n">Prix (€/kg)</th>
                          <th className="n">Coût (€)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lignesTable.map((c, i) => (
                          <tr key={i}>
                            <td>J{c.periode_commande}</td>
                            <td>J{c.periode_livraison}</td>
                            <td title={c.nom_fournisseur}>{c.id_fournisseur}</td>
                            <td>
                              {c.id_produit} · {c.nom_produit}
                            </td>
                            <td className="n">{num(c.quantite, 2)}</td>
                            <td className="n">{num(c.prix_unitaire, 3)}</td>
                            <td className="n">{num(c.cout_achat, 2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="m6-table">
                      <thead>
                        <tr>
                          <th>Produit</th>
                          <th>Jour</th>
                          <th className="n">Début</th>
                          <th className="n">Livré</th>
                          <th className="n">Disponible</th>
                          <th className="n">Demande</th>
                          <th className="n">Rupture</th>
                          <th className="n">Fin</th>
                          <th className="n">Sécurité</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lignesTable.map((s, i) => (
                          <tr key={i} className={s.rupture > 0 ? 'rupture' : s.manque_securite > 0 ? 'sous-ss' : ''}>
                            <td>
                              {s.id_produit} · {s.nom}
                            </td>
                            <td>{s.jour}</td>
                            <td className="n">{num(s.stock_debut, 2)}</td>
                            <td className="n">{num(s.arrivees, 2)}</td>
                            <td className="n">{num(s.stock_disponible, 2)}</td>
                            <td className="n">{num(s.demande, 2)}</td>
                            <td className="n">{num(s.rupture, 2)}</td>
                            <td className="n">{num(s.stock_fin, 2)}</td>
                            <td className="n">{num(s.stock_securite, 2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            </>
          )}

          {comparaison && (
            <section className="m6-card">
              <div className="m6-card-head">
                <h3>Comparaison des scénarios</h3>
                <button
                  className="m6-btn petit"
                  onClick={() =>
                    telecharger(
                      'm6_comparaison.csv',
                      versCSV(
                        comparaison.map((c) => ({
                          scenario: c.label,
                          statut: c.res.status,
                          objectif: c.res.obj,
                          ...(c.res.objectif || {}),
                          ...(c.res.kpi || {}),
                        })),
                      ),
                      'text/csv',
                    )
                  }
                >
                  Export CSV
                </button>
              </div>
              <div className="m6-table-wrap">
                <table className="m6-table">
                  <thead>
                    <tr>
                      <th>Scénario</th>
                      <th>Statut</th>
                      <th className="n">Z*</th>
                      <th className="n">Achat</th>
                      <th className="n">Fixes</th>
                      <th className="n">Stockage</th>
                      <th className="n">Pénalités</th>
                      <th className="n">Coût réel</th>
                      <th className="n">Service</th>
                      <th className="n">Commandes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparaison.map((c) => {
                      const o = c.res.objectif
                      return (
                        <tr key={c.nom}>
                          <td>{c.label}</td>
                          <td>
                            <span className={'m6-pastille ' + c.res.status}>{c.res.status}</span>
                          </td>
                          <td className="n">{eur(c.res.obj)}</td>
                          <td className="n">{eur(o?.achat)}</td>
                          <td className="n">{eur(o?.fixe)}</td>
                          <td className="n">{eur(o?.stockage)}</td>
                          <td className="n">{o ? eur(o.penalite_rupture + o.penalite_securite) : '—'}</td>
                          <td className="n">{eur(c.res.kpi?.cout_total)}</td>
                          <td className="n">{c.res.kpi ? `${num(c.res.kpi.taux_service, 2)} %` : '—'}</td>
                          <td className="n">{c.res.kpi?.nb_commandes ?? '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {graphComparaison && <Plot {...graphComparaison} />}
            </section>
          )}

          {!res && !erreur && (
            <div className="m6-vide">Choisissez un scénario puis lancez l'optimisation pour afficher le plan d'approvisionnement.</div>
          )}
        </main>
      </div>
    </div>
  )
}
