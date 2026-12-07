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
  { cle: 'achat', label: "Coût d'achat", color: '#2563eb', aide: 'prix × quantité commandée, pour chaque produit, fournisseur et jour' },
  { cle: 'fixe', label: 'Coûts fixes de commande', color: '#f59e0b', aide: 'coût fixe payé à chaque commande passée à un fournisseur' },
  { cle: 'stockage', label: 'Coût de stockage', color: '#10b981', aide: 'coût de garde du stock restant chaque soir' },
  { cle: 'penalite_rupture', label: 'Pénalité de rupture', color: '#dc2626', aide: 'π_R par kg de demande non servie' },
  { cle: 'penalite_securite', label: 'Pénalité stock de sécurité', color: '#8b5cf6', aide: 'π_S par kg manquant sous le stock cible' },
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
        <span className="m6-terme" style={{ '--c': TERMES[0].color }} title={TERMES[0].aide}>
          Σ<sub>p,s,t</sub> c<sub>ps</sub>·q<sub>pst</sub>
        </span>
        <span className="m6-op">+</span>
        <span className="m6-terme" style={{ '--c': TERMES[1].color }} title={TERMES[1].aide}>
          Σ<sub>s,t</sub> CF<sub>s</sub>·y<sub>st</sub>
        </span>
        <span className="m6-op">+</span>
        <span className="m6-terme" style={{ '--c': TERMES[2].color }} title={TERMES[2].aide}>
          Σ<sub>p,t</sub> h<sub>p</sub>·I<sub>pt</sub>
        </span>
        <span className="m6-op">+</span>
        <span className={'m6-terme' + (strict ? ' m6-barre' : '')} style={{ '--c': TERMES[3].color }} title={TERMES[3].aide}>
          π<sub>R</sub>·Σ<sub>p,t</sub> r<sub>pt</sub>
        </span>
        <span className="m6-op">+</span>
        <span className={'m6-terme' + (strict ? ' m6-barre' : '')} style={{ '--c': TERMES[4].color }} title={TERMES[4].aide}>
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
              <span className="m6-aide">{t.aide}</span>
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

    </section>
  )
}

/* ───────────────────────── Modèle mathématique expliqué ───────────────────────── */
const ENSEMBLES = [
  [<>P</>, 'Produits alimentaires (riz, lait, poulet…)', 'produits.csv · id_produit'],
  [<>S</>, 'Fournisseurs', 'fournisseurs.csv · id_fournisseur'],
  [<>T = {'{1..7}'}</>, 'Jours de la semaine planifiée', 'demande · periode'],
  [<>A ⊆ P×S</>, 'Offres : couples (produit, fournisseur) réellement proposés. On ne peut pas acheter un produit à un fournisseur qui ne le vend pas.', 'fournisseurs.csv (une ligne = une offre)'],
]
const PARAMETRES = [
  [<>D<sub>pt</sub></>, 'Demande : kg du produit p consommés le jour t, multipliés par le facteur de demande du scénario', 'sortie M3 demande_alimentaire.csv, sinon demande_prevue.csv'],
  [<>c<sub>ps</sub></>, "Prix d'achat d'un kg de p chez s (× hausse de prix du scénario)", 'fournisseurs.csv · prix_unitaire'],
  [<>CF<sub>s</sub></>, "Coût fixe d'une commande chez s (livraison, administratif), payé une fois par commande, quel que soit le nombre de produits", 'fournisseurs.csv · cout_fixe_commande'],
  [<>L<sub>s</sub></>, 'Délai de livraison : commandé le jour t, livré le jour t + L (+ délai du scénario)', 'fournisseurs.csv · delai_livraison_jours'],
  [<>Qmin<sub>ps</sub></>, 'Quantité minimale acceptée par s pour le produit p', 'fournisseurs.csv · quantite_min_commande'],
  [<>I0<sub>p</sub></>, 'Stock présent au début de la semaine', 'produits.csv · stock_initial'],
  [<>SS<sub>p</sub></>, 'Stock de sécurité : seuil minimal souhaité chaque soir', 'produits.csv · stock_min_securite'],
  [<>Smax<sub>p</sub></>, 'Capacité de stockage maximale du produit (chambre froide, réserve)', 'produits.csv · stock_max'],
  [<>h<sub>p</sub></>, "Coût de stockage d'un kg pendant une nuit", 'produits.csv · cout_stockage'],
  [<>B</>, 'Budget du département Restauration (× facteur budget)', 'budget.csv · RES · budget_alloue'],
  [<>π<sub>R</sub>, π<sub>S</sub></>, "Pénalités (€/kg) d'une rupture et d'un manque sous le stock cible. Ce sont des choix de gestion, réglables dans « Paramètres avancés ».", "saisis dans l'interface"],
]

function ModeleMathematique({ res, strict }) {
  const [onglet, setOnglet] = useState('variables')
  const st = res?.structure
  const V = (k) => st?.variables?.[k]
  const C = (k) => st?.contraintes?.[k]
  const nV = (k, txt) => (V(k) ? txt(V(k)) : null)
  const nC = (k, txt) => (C(k) ? txt(C(k)) : null)
  const absent = strict ? 'Supprimée en mode strict (r = e = 0).' : null

  const variables = [
    {
      sym: <>q<sub>pst</sub></>,
      type: 'Continue ≥ 0 (kg)',
      sens: <>Quantité du produit p commandée au fournisseur s le jour t. Elle est livrée et utilisable le jour t + L<sub>s</sub>.</>,
      sol: nV('q', (v) => `${v.non_nulles} quantités commandées sur ${v.nombre} possibles`),
    },
    {
      sym: <>w<sub>pst</sub></>,
      type: 'Binaire {0, 1}',
      sens: <>Vaut 1 si le produit p est commandé chez s le jour t. Elle sert à imposer la quantité minimale : on commande 0, ou au moins Qmin<sub>ps</sub>.</>,
      sol: nV('w', (v) => `${v.non_nulles} lignes produit ouvertes`),
    },
    {
      sym: <>y<sub>st</sub></>,
      type: 'Binaire {0, 1}',
      sens: <>Vaut 1 si une commande est passée au fournisseur s le jour t. Elle déclenche le coût fixe CF<sub>s</sub>, partagé par tous les produits de cette commande.</>,
      sol: nV('y', (v) => `${v.non_nulles} commandes passées sur ${v.nombre} (fournisseur, jour) possibles`),
    },
    {
      sym: <>I<sub>pt</sub></>,
      type: <>Continue, 0 ≤ I ≤ Smax<sub>p</sub> (kg)</>,
      sens: 'Stock du produit p le soir du jour t, après les livraisons et la consommation du jour.',
      sol: nV('I', (v) => `${v.non_nulles} stocks non vides sur ${v.nombre} · ${v.a_borne_sup} à capacité maximale`),
    },
    {
      sym: <>r<sub>pt</sub></>,
      type: <>Continue, 0 ≤ r ≤ D<sub>pt</sub> (kg)</>,
      sens: <>Rupture : partie de la demande non servie, faute de stock. Chaque kg coûte π<sub>R</sub>.</>,
      sol: absent || nV('r', (v) => `${v.non_nulles} couples (produit, jour) en rupture · ${v.a_borne_sup} sans aucune quantité servie`),
    },
    {
      sym: <>e<sub>pt</sub></>,
      type: 'Continue ≥ 0 (kg)',
      sens: <>Manque : quantité qui manque pour atteindre le stock cible le soir du jour t (stock de sécurité, ou stock initial le dernier jour). Chaque kg coûte π<sub>S</sub>.</>,
      sol: absent || nV('e', (v) => `${v.non_nulles} couples (produit, jour) sous la cible`),
    },
  ]

  const contraintes = [
    {
      nom: 'C1 · Bilan de stock',
      f: <>I<sub>pt</sub> = I<sub>p,t−1</sub> + Σ<sub>s</sub> q<sub>p,s,t−L<sub>s</sub></sub> − D<sub>pt</sub> + r<sub>pt</sub></>,
      sens: <>Le stock du soir est égal au stock de la veille, plus ce qui est livré ce jour-là (commandé L<sub>s</sub> jours plus tôt), moins la consommation. La rupture r compte la demande non servie, qui n&apos;est donc pas retirée du stock. Au jour 1, I<sub>p0</sub> = I0<sub>p</sub>.</>,
      sol: nC('C1_bilan', (c) => `${c.nombre} égalités (une par produit et par jour)`),
    },
    {
      nom: 'C2 · Stock de sécurité',
      f: <>I<sub>pt</sub> + e<sub>pt</sub> ≥ SS<sub>p</sub> (t &lt; 7) ; I<sub>p7</sub> + e<sub>p7</sub> ≥ max(SS<sub>p</sub>, I0<sub>p</sub>)</>,
      sens: <>Chaque soir, le stock doit rester au-dessus du seuil de sécurité. Le dernier jour, on doit retrouver au moins le stock initial, pour ne pas vider la réserve aux dépens de la semaine suivante. Si c&apos;est impossible, l&apos;écart e est payé{strict ? ' (en mode strict, il est interdit)' : ''}.</>,
      sol: nC('C2_securite', (c) => `${c.serrees} / ${c.nombre} exactement au niveau de la cible`),
    },
    {
      nom: 'C3 · Quantité minimale',
      f: <>q<sub>pst</sub> ≥ Qmin<sub>ps</sub> · w<sub>pst</sub></>,
      sens: 'Si on commande un produit chez un fournisseur (w = 1), il faut en prendre au moins la quantité minimale imposée par ce fournisseur.',
      sol: nC('C3_qmin', (c) => `${c.serrees} commandes exactement à la quantité minimale`),
    },
    {
      nom: 'C4 · Activation (big-M)',
      f: <>q<sub>pst</sub> ≤ M<sub>pst</sub> · w<sub>pst</sub>, M = Smax<sub>p</sub> + D<sub>p,t+L<sub>s</sub></sub></>,
      sens: <>On ne peut commander que si la ligne est ouverte (w = 1). Si w = 0, alors q = 0. M est la plus grande quantité utile, celle qui tient dans le stock plus la consommation du jour de livraison. Une valeur de M serrée accélère la résolution.</>,
      sol: nC('C4_activation', (c) => `${c.serrees} commandes au plafond M`),
    },
    {
      nom: 'C5 · Coût fixe de commande',
      f: <>w<sub>pst</sub> ≤ y<sub>st</sub></>,
      sens: <>Un produit ne peut être commandé chez s le jour t que si une commande est passée à s ce jour-là. Le coût fixe CF<sub>s</sub> est donc payé une seule fois par commande, d&apos;où l&apos;intérêt de regrouper les produits d&apos;un même fournisseur.</>,
      sol: V('y') && C('C5_commande') ? `${C('C5_commande').serrees} lignes regroupées dans ${V('y').non_nulles} commandes` : null,
    },
    {
      nom: 'C6 · Budget',
      f: <>Σ c<sub>ps</sub> q<sub>pst</sub> + Σ CF<sub>s</sub> y<sub>st</sub> + Σ h<sub>p</sub> I<sub>pt</sub> ≤ B</>,
      sens: "Le coût réel de l'approvisionnement (sans les pénalités) ne peut pas dépasser le budget du département Restauration.",
      sol: res?.kpi?.budget ? `${eur(res.kpi.cout_total)} / ${eur(res.kpi.budget)} (${C('C6_budget')?.serrees ? 'budget saturé' : 'marge disponible'})` : null,
    },
    {
      nom: 'C7 · Capacités (bornes)',
      f: <>0 ≤ I<sub>pt</sub> ≤ Smax<sub>p</sub> ; 0 ≤ r<sub>pt</sub> ≤ D<sub>pt</sub></>,
      sens: "Le stock ne peut ni être négatif ni dépasser la capacité de stockage. On ne peut pas déclarer en rupture plus que la demande du jour. Ces contraintes sont écrites comme bornes des variables, sans ligne de contrainte en plus.",
      sol: nV('I', (v) => `${v.a_borne_sup} stocks à capacité maximale`),
    },
    {
      nom: 'C8 · Délais de livraison',
      f: <>q<sub>pst</sub> existe seulement si (p, s) ∈ A et t + L<sub>s</sub> ≤ 7</>,
      sens: "On ne crée une variable de commande que si l'offre existe et que la livraison arrive avant la fin de la semaine. Avec des délais plus longs, il y a moins de commandes possibles et donc plus de risque de rupture en début de semaine.",
      sol: st && V('q') ? `${V('q').nombre} variables créées sur ${st.q_potentielles} (offres × jours)` : null,
    },
  ]

  return (
    <section className="m6-card m6-modele">
      <div className="m6-card-head">
        <h3>Modèle mathématique expliqué</h3>
        <div className="m6-onglets">
          {[
            ['donnees', 'Ensembles et paramètres'],
            ['variables', `Variables (${variables.length})`],
            ['contraintes', `Contraintes (${contraintes.length})`],
          ].map(([k, l]) => (
            <button key={k} className={onglet === k ? 'actif' : ''} onClick={() => setOnglet(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <p className="m6-note m6-intro-modele">
        PLM : les quantités et les stocks sont continus, les décisions de commander sont binaires (coûts fixes et
        quantités minimales). {res ? 'La dernière colonne décrit la solution affichée.' : 'Lancez une optimisation pour voir ce que donne chaque élément dans la solution.'}
      </p>

      <div className="m6-table-wrap m6-modele-table">
        {onglet === 'donnees' && (
          <table className="m6-table">
            <thead>
              <tr>
                <th>Symbole</th>
                <th>Signification</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              <tr className="m6-groupe">
                <td colSpan={3}>Ensembles</td>
              </tr>
              {ENSEMBLES.map(([sym, sens, src], i) => (
                <tr key={'e' + i}>
                  <td className="m6-sym">{sym}</td>
                  <td>{sens}</td>
                  <td className="m6-src">{src}</td>
                </tr>
              ))}
              <tr className="m6-groupe">
                <td colSpan={3}>Paramètres (données)</td>
              </tr>
              {PARAMETRES.map(([sym, sens, src], i) => (
                <tr key={'p' + i}>
                  <td className="m6-sym">{sym}</td>
                  <td>{sens}</td>
                  <td className="m6-src">{src}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {onglet === 'variables' && (
          <table className="m6-table">
            <thead>
              <tr>
                <th>Variable</th>
                <th>Type</th>
                <th>Signification</th>
                <th>Dans la solution</th>
              </tr>
            </thead>
            <tbody>
              {variables.map((v, i) => (
                <tr key={i}>
                  <td className="m6-sym">{v.sym}</td>
                  <td className="m6-type">{v.type}</td>
                  <td>{v.sens}</td>
                  <td className="m6-sol">{v.sol ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {onglet === 'contraintes' && (
          <table className="m6-table">
            <thead>
              <tr>
                <th>Contrainte</th>
                <th>Formule</th>
                <th>Signification</th>
                <th>Dans la solution</th>
              </tr>
            </thead>
            <tbody>
              {contraintes.map((c, i) => (
                <tr key={i}>
                  <td className="m6-nom-c">{c.nom}</td>
                  <td className="m6-sym m6-formule-c">{c.f}</td>
                  <td>{c.sens}</td>
                  <td className="m6-sol">{c.sol ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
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
          <ModeleMathematique res={ok ? res : null} strict={ok ? res.parametres.strict : params.strict} />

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
