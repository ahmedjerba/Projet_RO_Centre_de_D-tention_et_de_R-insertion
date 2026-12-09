import { useEffect, useMemo, useRef, useState } from 'react'
import Plotly from 'plotly.js-dist-min'
import './Module8.css'

const SCENARIO_OPTIONS = [
  { id: 'base', label: 'Base (88 000 €)', facteur: 1.0, multRei: 1.0 },
  { id: 'budget_reduit', label: 'Scénario 1 : Budget -15 %', facteur: 0.85, multRei: 1.0 },
  { id: 'priorite_reinsertion', label: 'Scénario 2 : Priorité Réinsertion ×2', facteur: 1.0, multRei: 2.0 },
  { id: 'personnalise', label: 'Personnalisé', facteur: 1.0, multRei: 1.0 },
]

const FILE_INPUTS = [
  { key: 'budget', label: 'budget.csv (départements & priorités)' },
  { key: 'couts_modules', label: 'couts_modules.csv (coûts M2–M7)' },
  { key: 'contraintes_budget', label: 'contraintes_budget.csv (enveloppe & plafond)' },
  { key: 'data_file', label: 'Bundle JSON complet (optionnel)' },
]

const BOUND_LABELS = {
  min_requis: { text: 'Plancher min', cls: 'floor' },
  cout_modules: { text: 'Coût modules', cls: 'floor' },
  plafond_securite: { text: 'Plafond 45 %', cls: 'cap' },
  plafond_max: { text: 'Plafond max', cls: 'cap' },
  interieur: { text: 'Intérieur', cls: '' },
}

function fmtEur(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return `${Number(val).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
}

function fmtNum(val, digits = 2) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return Number(val).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function PlotlyGraph({ data, layout, className = 'm8-plot' }) {
  const ref = useRef(null)

  useEffect(() => {
    const node = ref.current
    if (!node || !data || data.length === 0) return
    Plotly.react(node, data, layout, { responsive: true, displaylogo: false })
    return () => {
      Plotly.purge(node)
    }
  }, [data, layout])

  return <div ref={ref} className={className} />
}

export function Module8() {
  const [config, setConfig] = useState(null)
  const [scenario, setScenario] = useState('base')
  const [facteur, setFacteur] = useState(1.0)
  const [multRei, setMultRei] = useState(1.0)
  const [budgetOverride, setBudgetOverride] = useState('')
  const [partMaxSec, setPartMaxSec] = useState('0.45')
  const [utiliserSorties, setUtiliserSorties] = useState(true)
  const [files, setFiles] = useState({})
  const [showModel, setShowModel] = useState(false)

  const [res, setRes] = useState(null)
  const [comparaison, setComparaison] = useState(null)
  const [tab, setTab] = useState('allocation')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/module_8/config?utiliser_sorties_modules=${utiliserSorties}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return
        if (!ok) {
          setError(d.message || 'Impossible de charger la configuration de M8.')
          return
        }
        setConfig(d)
        if (d.part_max_securite !== undefined) {
          setPartMaxSec(String(d.part_max_securite))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Backend Flask inaccessible (lancez `python app.py` dans backend/).')
        }
      })
    return () => {
      cancelled = true
    }
  }, [utiliserSorties])

  const hasUploadedFiles = Object.values(files).some(Boolean)

  function selectScenario(id) {
    setScenario(id)
    const found = SCENARIO_OPTIONS.find((s) => s.id === id)
    if (found && id !== 'personnalise') {
      setFacteur(found.facteur)
      setMultRei(found.multRei)
    }
  }

  function handleFileChange(key, file) {
    setFiles((prev) => ({ ...prev, [key]: file || null }))
  }

  function resetFiles() {
    setFiles({})
  }

  async function callApi(endpoint, overrides = {}) {
    const query = new URLSearchParams()
    const scen = overrides.scenario ?? scenario
    const fac = overrides.facteur ?? facteur
    const mult = overrides.multRei ?? multRei
    query.set('scenario', scen)
    query.set('facteur', String(fac))
    query.set('mult_priorite_rei', String(mult))
    query.set('utiliser_sorties_modules', String(utiliserSorties))
    query.set('export', String(overrides.export ?? true))
    if (budgetOverride !== '') query.set('budget_total_override', budgetOverride)
    if (partMaxSec !== '') query.set('part_max_securite', partMaxSec)

    const url = `/api/module_8/${endpoint}?${query.toString()}`
    let resp
    if (hasUploadedFiles) {
      const formData = new FormData()
      Object.entries(files).forEach(([k, f]) => {
        if (f) formData.append(k, f)
      })
      resp = await fetch(url, { method: 'POST', body: formData })
    } else {
      resp = await fetch(url)
    }

    const payload = await resp.json()
    if (!resp.ok) {
      throw new Error(payload.message || `Erreur API (${resp.status})`)
    }
    return payload
  }

  async function lancerOptimisation() {
    setLoading(true)
    setError(null)
    try {
      const data = await callApi('run', { export: !hasUploadedFiles })
      setRes(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function comparerScenarios() {
    setLoading(true)
    setError(null)
    try {
      const data = await callApi('compare', { export: false })
      setComparaison(data.comparaison || [])
      setTab('comparaison')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function exporterCsv() {
    if (!res?.resultats?.length) return
    const lines = ['id_departement,budget_alloue']
    for (const row of res.resultats) {
      lines.push(`${row.id_departement},${row.budget_alloue}`)
    }
    downloadBlob('budgets_alloues.csv', `${lines.join('\n')}\n`, 'text/csv;charset=utf-8;')
  }

  function exporterJson() {
    if (!res) return
    downloadBlob(
      `m8_${res.scenario?.nom || 'resultat'}.json`,
      JSON.stringify(res, null, 2),
      'application/json;charset=utf-8;'
    )
  }

  const hasSolution = res && (res.status === 'optimal' || (res.status === 'time_limit' && res.resultats?.length > 0))

  const barPlot = useMemo(() => {
    if (!hasSolution) return null
    const rows = res.resultats
    const labels = rows.map((r) => `${r.id_departement} (${r.nom})`)
    return {
      data: [
        {
          type: 'bar',
          name: 'Plancher effectif',
          x: labels,
          y: rows.map((r) => r.plancher_effectif),
          marker: { color: '#94a3b8' },
        },
        {
          type: 'bar',
          name: 'Budget alloué optimal',
          x: labels,
          y: rows.map((r) => r.budget_alloue),
          marker: { color: '#0f766e' },
        },
        {
          type: 'bar',
          name: 'Budget référence (CSV)',
          x: labels,
          y: rows.map((r) => r.budget_reference),
          marker: { color: '#3b82f6' },
        },
        {
          type: 'scatter',
          mode: 'markers+lines',
          name: 'Plafond effectif',
          x: labels,
          y: rows.map((r) => r.plafond_effectif),
          marker: { color: '#dc2626', size: 9, symbol: 'diamond' },
          line: { color: '#dc2626', dash: 'dot', width: 1.5 },
        },
      ],
      layout: {
        title: { text: 'Allocation optimale vs planchers et plafonds (€)', font: { size: 15 } },
        barmode: 'group',
        margin: { t: 45, r: 20, b: 65, l: 65 },
        yaxis: { title: 'Montant (€)' },
        legend: { orientation: 'h', y: -0.22 },
      },
    }
  }, [hasSolution, res])

  const piePlot = useMemo(() => {
    if (!hasSolution) return null
    const rows = res.resultats
    return {
      data: [
        {
          type: 'pie',
          labels: rows.map((r) => `${r.id_departement} · ${r.nom}`),
          values: rows.map((r) => r.budget_alloue),
          hole: 0.45,
          textinfo: 'label+percent',
          hovertemplate: '%{label}<br>%{value:,.2f} € (%{percent})<extra></extra>',
        },
      ],
      layout: {
        title: {
          text: `Répartition du budget (Sécurité : ${res.kpis?.part_securite_pct ?? 0} % / max ${res.kpis?.plafond_securite_pct ?? 45} %)`,
          font: { size: 15 },
        },
        margin: { t: 45, r: 15, b: 20, l: 15 },
        showlegend: false,
      },
    }
  }, [hasSolution, res])

  const comparePlot = useMemo(() => {
    if (!comparaison?.length) return null
    const valid = comparaison.filter((c) => c.resultat?.resultats?.length > 0)
    if (!valid.length) return null
    const depts = valid[0].resultat.resultats.map((r) => r.id_departement)
    const colors = ['#0f766e', '#d97706', '#2563eb']
    return {
      data: valid.map((item, idx) => {
        const mapByDept = Object.fromEntries(
          item.resultat.resultats.map((r) => [r.id_departement, r.budget_alloue])
        )
        return {
          type: 'bar',
          name: item.label,
          x: depts,
          y: depts.map((d) => mapByDept[d] ?? 0),
          marker: { color: colors[idx % colors.length] },
        }
      }),
      layout: {
        title: { text: 'Comparaison des allocations par scénario (€)', font: { size: 15 } },
        barmode: 'group',
        margin: { t: 45, r: 20, b: 50, l: 65 },
        yaxis: { title: 'Budget alloué (€)' },
        legend: { orientation: 'h', y: -0.2 },
      },
    }
  }, [comparaison])

  return (
    <div className="m8-page">
      <header className="m8-header">
        <div>
          <span className="m8-badge">Module 8 · PL (Programmation Linéaire)</span>
          <h1>Allocation budgétaire inter-départements</h1>
          <p className="m8-subtitle">
            Maximise le score d&apos;allocation pondéré par les priorités sous contraintes d&apos;enveloppe globale, de planchers, de coûts réels (M2–M7) et de plafond sécurité.
          </p>
        </div>
        <div className="m8-header-actions">
          <button type="button" className="m8-btn" onClick={() => setShowModel((v) => !v)}>
            {showModel ? 'Masquer le modèle' : 'Voir le modèle PL'}
          </button>
        </div>
      </header>

      {showModel && (
        <section className="m8-card">
          <h2>Formulation mathématique (PL)</h2>
          <div className="m8-model-grid">
            <div className="m8-model-box">
              <strong>Variable de décision</strong>
              b[d] ≥ 0 : budget alloué au département d ∈ &#123;SEC, RES, REI, TRA, MAI, ADM&#125;.
            </div>
            <div className="m8-model-box">
              <strong>Fonction objectif</strong>
              Maximiser Z = ∑ α[d] · b[d], pondérée par la priorité α[d] de chaque département.
            </div>
            <div className="m8-model-box">
              <strong>Contraintes de capacité &amp; bornes</strong>
              ∑ b[d] ≤ B_total ; b_min[d] ≤ b[d] ≤ b_max[d] ∀d.
            </div>
            <div className="m8-model-box">
              <strong>Couverture &amp; sécurité</strong>
              b[d] ≥ ∑ cout_reel(m) ∀d ; b[SEC] ≤ p_max_sec · B_total (45 % par défaut).
            </div>
          </div>
        </section>
      )}

      <section className="m8-controls-grid">
        <div className="m8-card">
          <h2>1. Scénario et paramètres</h2>
          <div className="m8-scenarios">
            {SCENARIO_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`m8-pill ${scenario === opt.id ? 'active' : ''}`}
                onClick={() => selectScenario(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="m8-form-grid">
            <div className="m8-field">
              <label htmlFor="m8-facteur">Facteur budget global</label>
              <input
                id="m8-facteur"
                type="number"
                step="0.05"
                min="0.1"
                max="3"
                value={facteur}
                onChange={(e) => {
                  setScenario('personnalise')
                  setFacteur(Number(e.target.value))
                }}
              />
            </div>

            <div className="m8-field">
              <label htmlFor="m8-mult-rei">Multiplicateur priorité REI</label>
              <input
                id="m8-mult-rei"
                type="number"
                step="0.5"
                min="0.5"
                max="10"
                value={multRei}
                onChange={(e) => {
                  setScenario('personnalise')
                  setMultRei(Number(e.target.value))
                }}
              />
            </div>

            <div className="m8-field">
              <label htmlFor="m8-part-sec">Part max Sécurité (0–1)</label>
              <input
                id="m8-part-sec"
                type="number"
                step="0.05"
                min="0.05"
                max="1"
                value={partMaxSec}
                onChange={(e) => setPartMaxSec(e.target.value)}
              />
            </div>

            <div className="m8-field">
              <label htmlFor="m8-budget-override">
                Budget de base (€) {config ? `(défaut ${config.budget_total.toLocaleString('fr-FR')})` : ''}
              </label>
              <input
                id="m8-budget-override"
                type="number"
                placeholder="Défaut CSV"
                value={budgetOverride}
                onChange={(e) => setBudgetOverride(e.target.value)}
              />
            </div>
          </div>

          <label className="m8-checkbox">
            <input
              type="checkbox"
              checked={utiliserSorties}
              onChange={(e) => setUtiliserSorties(e.target.checked)}
            />
            Lire automatiquement les fichiers <code>data/outputs/module_&#123;2..7&#125;/cout_total.json</code> s&apos;ils existent
          </label>

          <div className="m8-actions">
            <button
              type="button"
              className="m8-btn m8-btn-primary"
              onClick={lancerOptimisation}
              disabled={loading}
            >
              {loading ? 'Résolution Gurobi…' : "Lancer l'optimisation"}
            </button>
            <button
              type="button"
              className="m8-btn m8-btn-secondary"
              onClick={comparerScenarios}
              disabled={loading}
            >
              Comparer les 3 scénarios
            </button>
            {hasSolution && (
              <>
                <button type="button" className="m8-btn" onClick={exporterCsv}>
                  Exporter CSV (budgets_alloues.csv)
                </button>
                <button type="button" className="m8-btn" onClick={exporterJson}>
                  Exporter JSON
                </button>
              </>
            )}
          </div>
        </div>

        <div className="m8-card">
          <h2>2. Import CSV / JSON personnalisé</h2>
          <div className="m8-upload-list">
            {FILE_INPUTS.map((item) => (
              <div key={item.key} className="m8-upload-row">
                <label htmlFor={`m8-file-${item.key}`}>{item.label}</label>
                <input
                  id={`m8-file-${item.key}`}
                  type="file"
                  accept=".csv,.json"
                  onChange={(e) => handleFileChange(item.key, e.target.files?.[0])}
                />
              </div>
            ))}
          </div>
          <div className="m8-actions">
            <button
              type="button"
              className="m8-btn"
              onClick={resetFiles}
              disabled={!hasUploadedFiles}
            >
              Réinitialiser les fichiers importés
            </button>
            {hasUploadedFiles && (
              <span className="m8-tag json">Données personnalisées actives</span>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div className="m8-alert m8-alert-error">
          <strong>Erreur :</strong> {error}
        </div>
      )}

      {res && res.status === 'infeasible' && (
        <div className="m8-alert m8-alert-error">
          <strong>Modèle infaisable ({res.scenario?.label}) :</strong> {res.message}
          {res.diagnostics?.length > 0 && (
            <ul>
              {res.diagnostics.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
          {res.contraintes_en_conflit?.length > 0 && (
            <p>
              <strong>Contraintes IIS :</strong> {res.contraintes_en_conflit.join(', ')}
            </p>
          )}
        </div>
      )}

      {res && res.status === 'time_limit' && !hasSolution && (
        <div className="m8-alert m8-alert-warn">
          <strong>Limite de temps atteinte :</strong> {res.message}
        </div>
      )}

      {hasSolution && (
        <>
          <section className="m8-kpis">
            <div className="m8-kpi">
              <div className="m8-kpi-label">Score pondéré Z*</div>
              <div className="m8-kpi-val">{fmtNum(res.obj, 0)}</div>
              <div className="m8-kpi-sub">Statut : {res.status.toUpperCase()} ({res.kpis?.temps_s} s)</div>
            </div>
            <div className="m8-kpi">
              <div className="m8-kpi-label">Budget alloué</div>
              <div className="m8-kpi-val">{fmtEur(res.kpis?.budget_alloue_total)}</div>
              <div className="m8-kpi-sub">
                {fmtNum(res.kpis?.taux_utilisation_pct, 1)} % de {fmtEur(res.kpis?.budget_disponible)}
              </div>
            </div>
            <div className="m8-kpi">
              <div className="m8-kpi-label">Part Sécurité</div>
              <div className="m8-kpi-val">{fmtNum(res.kpis?.part_securite_pct, 1)} %</div>
              <div className="m8-kpi-sub">Plafond réglementaire : {fmtNum(res.kpis?.plafond_securite_pct, 0)} %</div>
            </div>
            <div className="m8-kpi">
              <div className="m8-kpi-label">Marge au-dessus planchers</div>
              <div className="m8-kpi-val">{fmtEur(res.kpis?.marge_totale_disponible)}</div>
              <div className="m8-kpi-sub">Coûts modules : {fmtEur(res.kpis?.somme_couts_modules)}</div>
            </div>
          </section>

          <section className="m8-charts-grid">
            <div className="m8-card">
              {barPlot && <PlotlyGraph data={barPlot.data} layout={barPlot.layout} />}
            </div>
            <div className="m8-card">
              {piePlot && <PlotlyGraph data={piePlot.data} layout={piePlot.layout} />}
            </div>
          </section>
        </>
      )}

      {(hasSolution || comparaison) && (
        <section className="m8-card">
          <div className="m8-tabs">
            {hasSolution && (
              <>
                <button
                  type="button"
                  className={`m8-tab ${tab === 'allocation' ? 'active' : ''}`}
                  onClick={() => setTab('allocation')}
                >
                  Allocation par département
                </button>
                <button
                  type="button"
                  className={`m8-tab ${tab === 'modules' ? 'active' : ''}`}
                  onClick={() => setTab('modules')}
                >
                  Coûts des modules (M2–M7)
                </button>
                <button
                  type="button"
                  className={`m8-tab ${tab === 'duales' ? 'active' : ''}`}
                  onClick={() => setTab('duales')}
                >
                  Contraintes actives &amp; prix duaux
                </button>
              </>
            )}
            {comparaison && (
              <button
                type="button"
                className={`m8-tab ${tab === 'comparaison' ? 'active' : ''}`}
                onClick={() => setTab('comparaison')}
              >
                Comparaison des scénarios
              </button>
            )}
          </div>

          {tab === 'allocation' && hasSolution && (
            <div className="m8-table-wrap">
              <table className="m8-table">
                <thead>
                  <tr>
                    <th>Département</th>
                    <th className="m8-num">Priorité α</th>
                    <th className="m8-num">Min requis</th>
                    <th className="m8-num">Coût modules</th>
                    <th className="m8-num">Plancher eff.</th>
                    <th className="m8-num">Plafond eff.</th>
                    <th className="m8-num">Budget alloué</th>
                    <th className="m8-num">Marge plancher</th>
                    <th className="m8-num">Part</th>
                    <th>État des bornes</th>
                  </tr>
                </thead>
                <tbody>
                  {res.resultats.map((r) => (
                    <tr key={r.id_departement}>
                      <td>
                        <strong>{r.id_departement}</strong> · {r.nom}
                      </td>
                      <td className="m8-num">{fmtNum(r.priorite, 1)}</td>
                      <td className="m8-num">{fmtEur(r.budget_min_requis)}</td>
                      <td className="m8-num">{fmtEur(r.cout_modules_reel)}</td>
                      <td className="m8-num">{fmtEur(r.plancher_effectif)}</td>
                      <td className="m8-num">{fmtEur(r.plafond_effectif)}</td>
                      <td className="m8-num">
                        <strong>{fmtEur(r.budget_alloue)}</strong>
                      </td>
                      <td className="m8-num">{fmtEur(r.marge_sur_plancher)}</td>
                      <td className="m8-num">{fmtNum(r.part_budget_pct, 1)} %</td>
                      <td>
                        {r.etat_bornes.map((tag) => {
                          const meta = BOUND_LABELS[tag] || { text: tag, cls: '' }
                          return (
                            <span key={tag} className={`m8-tag ${meta.cls}`}>
                              {meta.text}
                            </span>
                          )
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'modules' && hasSolution && (
            <div className="m8-table-wrap">
              <table className="m8-table">
                <thead>
                  <tr>
                    <th>Module</th>
                    <th>Département</th>
                    <th className="m8-num">Coût prévu</th>
                    <th className="m8-num">Coût réel retenu</th>
                    <th className="m8-num">Écart réel vs prévu</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {res.couts_modules.map((m) => (
                    <tr key={m.id_module}>
                      <td><strong>M{m.id_module}</strong></td>
                      <td>{m.id_departement}</td>
                      <td className="m8-num">{fmtEur(m.cout_prevu)}</td>
                      <td className="m8-num"><strong>{fmtEur(m.cout_reel)}</strong></td>
                      <td className="m8-num">{fmtEur(m.cout_reel - m.cout_prevu)}</td>
                      <td>
                        <span className={`m8-tag ${m.source === 'cout_total.json' ? 'json' : ''}`}>
                          {m.source}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'duales' && hasSolution && (
            <div className="m8-table-wrap">
              <table className="m8-table">
                <thead>
                  <tr>
                    <th>Contrainte</th>
                    <th className="m8-num">Marge (slack)</th>
                    <th className="m8-num">Prix dual (valeur marginale)</th>
                  </tr>
                </thead>
                <tbody>
                  {res.contraintes_actives.map((c) => (
                    <tr key={c.contrainte}>
                      <td><code>{c.contrainte}</code></td>
                      <td className="m8-num">{fmtEur(c.slack)}</td>
                      <td className="m8-num">{fmtNum(c.prix_dual, 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'comparaison' && comparaison && (
            <div>
              {comparePlot && <PlotlyGraph data={comparePlot.data} layout={comparePlot.layout} />}
              <div className="m8-table-wrap">
                <table className="m8-table">
                  <thead>
                    <tr>
                      <th>Scénario</th>
                      <th>Statut</th>
                      <th className="m8-num">Budget total</th>
                      <th className="m8-num">Score Z*</th>
                      <th className="m8-num">SEC</th>
                      <th className="m8-num">RES</th>
                      <th className="m8-num">REI</th>
                      <th className="m8-num">TRA</th>
                      <th className="m8-num">MAI</th>
                      <th className="m8-num">ADM</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparaison.map((item) => {
                      const r = item.resultat
                      const byDept = Object.fromEntries(
                        (r.resultats || []).map((row) => [row.id_departement, row.budget_alloue])
                      )
                      return (
                        <tr key={item.id}>
                          <td><strong>{item.label}</strong></td>
                          <td>{r.status}</td>
                          <td className="m8-num">{fmtEur(r.scenario?.budget_total)}</td>
                          <td className="m8-num">{fmtNum(r.obj, 0)}</td>
                          <td className="m8-num">{fmtEur(byDept.SEC)}</td>
                          <td className="m8-num">{fmtEur(byDept.RES)}</td>
                          <td className="m8-num">{fmtEur(byDept.REI)}</td>
                          <td className="m8-num">{fmtEur(byDept.TRA)}</td>
                          <td className="m8-num">{fmtEur(byDept.MAI)}</td>
                          <td className="m8-num">{fmtEur(byDept.ADM)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export default Module8
