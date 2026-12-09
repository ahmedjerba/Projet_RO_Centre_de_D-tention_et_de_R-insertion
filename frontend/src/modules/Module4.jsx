import { useEffect, useMemo, useState } from 'react'
import { DataTable, ModelCard, PlotlyChart } from './m4/components.jsx'
import { DEFAULT_BOOST_IDS, PRESETS, TYPE_COLORS, downloadFile, executeSolve, fmtEur, fmtNum, toCsv } from './m4/utils.js'
import './Module4.css'

const FILE_FIELDS = [
  ['ateliers', 'Ateliers (CSV/JSON)'],
  ['residents', 'Résidents (CSV/JSON)'],
  ['aile_atelier', 'Aile × Atelier (CSV/JSON)'],
  ['residents_affectes', 'Affectations M1 (CSV/JSON)'],
]

export function Module4() {
  const [config, setConfig] = useState(null)
  const [preset, setPreset] = useState('base')
  const [facteur, setFacteur] = useState(1.0)
  const [boostAteliers, setBoostAteliers] = useState(DEFAULT_BOOST_IDS)
  const [boostFactor, setBoostFactor] = useState(1.0)
  const [maxAteliers, setMaxAteliers] = useState(2)
  const [bonusInteret, setBonusInteret] = useState(0.2)
  const [budgetOverride, setBudgetOverride] = useState('')
  const [files, setFiles] = useState({})

  const [res, setRes] = useState(null)
  const [comparaison, setComparaison] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('ateliers')
  const [query, setQuery] = useState('')
  const [atelierFilter, setAtelierFilter] = useState(null)

  useEffect(() => {
    let off = false
    fetch('/api/module_4/config')
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (off) return
        if (!ok) return setError(d.message || 'Erreur configuration M4.')
        setConfig(d)
        const ids = (d.ateliers || []).map((a) => a.id_atelier)
        const defs = DEFAULT_BOOST_IDS.filter((id) => ids.includes(id))
        setBoostAteliers(defs.length >= 2 ? defs : ids.slice(0, 2))
      })
      .catch(() => !off && setError('Backend Flask inaccessible (`python app.py` dans backend/).'))
    return () => { off = true }
  }, [])

  const hasFiles = Object.values(files).some(Boolean)

  function pickPreset(key) {
    setPreset(key)
    if (key === 'personnalise') return
    setFacteur(PRESETS[key].facteur)
    setBoostFactor(PRESETS[key].boostFactor)
  }

  function toggleBoost(id) {
    setPreset('personnalise')
    setBoostAteliers((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
    if (boostFactor === 1.0) setBoostFactor(1.5)
  }

  async function lancer() {
    setLoading(true)
    setError(null)
    setAtelierFilter(null)
    try {
      const useBoost = preset === 'capacite_plus_50' || preset === 'personnalise'
      const data = await executeSolve({
        params: {
          facteur,
          boostAteliers: useBoost ? boostAteliers : [],
          boostFactor: useBoost ? boostFactor : 1.0,
          maxAteliers,
          bonusInteret,
          budgetOverride,
        },
        files,
        doExport: preset === 'base' && !hasFiles && budgetOverride === '',
      })
      setRes(data)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function comparer() {
    setLoading(true)
    setError(null)
    try {
      const boost2 = boostAteliers.length >= 2 ? boostAteliers.slice(0, 2) : DEFAULT_BOOST_IDS
      const runs = [
        { key: 'base', label: PRESETS.base.label, p: { facteur: 1.0, boostAteliers: [], boostFactor: 1.0 } },
        { key: 's1', label: PRESETS.budget_moins_15.label, p: { facteur: 0.85, boostAteliers: [], boostFactor: 1.0 } },
        { key: 's2', label: `Capacité +50 % (${boost2.join(', ')})`, p: { facteur: 1.0, boostAteliers: boost2, boostFactor: 1.5 } },
      ]
      if (preset === 'personnalise') {
        runs.push({ key: 'custom', label: 'Personnalisé', p: { facteur, boostAteliers, boostFactor } })
      }
      const out = []
      for (const r of runs) {
        out.push({ ...r, res: await executeSolve({ params: { ...r.p, maxAteliers, bonusInteret, budgetOverride }, files, doExport: false }) })
      }
      setComparaison(out)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  const ok = res && (res.status === 'optimal' || (res.status === 'time_limit' && res.resultats?.length > 0))
  const kpiCards = useMemo(() => {
    if (!ok) return []
    const k = res.kpis
    return [
      { label: 'Coût engagé', val: fmtEur(k.cout_total), sub: `${fmtNum(k.taux_utilisation_budget_pct, 1)} % de ${fmtEur(k.budget_disponible)}` },
      { label: 'Bénéfice brut', val: fmtNum(k.benefice_total_brut), sub: `score pondéré Z* = ${fmtNum(res.obj, 1)}` },
      { label: 'Inscriptions', val: fmtNum(k.nb_inscriptions), sub: `${k.nb_residents_inscrits}/${k.nb_residents_total} résidents (${fmtNum(k.taux_couverture_residents_pct)} %)` },
      { label: 'Volume horaire', val: `${fmtNum(k.heures_totales)} h`, sub: `${k.repartition_par_type?.formation ?? 0} form. · ${k.repartition_par_type?.travail ?? 0} trav. · ${k.repartition_par_type?.sport ?? 0} sport` },
      { label: 'Répartition ailes', val: `A:${k.inscriptions_par_aile?.A ?? 0} B:${k.inscriptions_par_aile?.B ?? 0} C:${k.inscriptions_par_aile?.C ?? 0}`, sub: 'extérieurs interdits si profil ≥ 4' },
    ]
  }, [ok, res])

  const chartAteliers = useMemo(() => {
    if (!ok) return null
    const s = res.ateliers_summary || []
    return {
      data: [
        {
          type: 'bar',
          name: 'Inscrits',
          x: s.map((a) => a.id_atelier),
          y: s.map((a) => a.inscrits),
          customdata: s.map((a) => a.id_atelier),
          text: s.map((a) => `${a.id_atelier} · ${a.nom} (${a.inscrits}/${a.capacite_max})`),
          hovertemplate: '%{text}<extra></extra>',
          textposition: 'none',
          marker: { color: s.map((a) => `${TYPE_COLORS[a.type] || '#334155'}${atelierFilter && atelierFilter !== a.id_atelier ? '55' : ''}`) },
        },
        {
          type: 'bar',
          name: 'Places libres',
          x: s.map((a) => a.id_atelier),
          y: s.map((a) => Math.max(0, a.capacite_max - a.inscrits)),
          customdata: s.map((a) => a.id_atelier),
          marker: { color: '#e2e8f0' },
        },
      ],
      layout: { title: { text: 'Occupation des ateliers (cliquer pour filtrer)' }, barmode: 'stack', yaxis: { title: { text: 'Places' } } },
    }
  }, [ok, res, atelierFilter])

  const chartAiles = useMemo(() => {
    if (!ok) return null
    const ailes = ['A', 'B', 'C']
    const counts = { A: { formation: 0, travail: 0, sport: 0 }, B: { formation: 0, travail: 0, sport: 0 }, C: { formation: 0, travail: 0, sport: 0 } }
    ;(res.resultats || []).forEach((r) => counts[r.aile]?.[r.type_atelier] !== undefined && (counts[r.aile][r.type_atelier] += 1))
    return {
      data: ['formation', 'travail', 'sport'].map((t) => ({
        type: 'bar', name: t, x: ailes.map((a) => `Aile ${a}`), y: ailes.map((a) => counts[a][t]), marker: { color: TYPE_COLORS[t] },
      })),
      layout: { title: { text: 'Inscriptions par aile et type' }, barmode: 'group', yaxis: { title: { text: 'Inscriptions' } } },
    }
  }, [ok, res])

  const filteredAteliers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (res?.ateliers_summary || []).filter((a) => !q || `${a.id_atelier} ${a.nom} ${a.type} ${a.lieu}`.toLowerCase().includes(q))
  }, [res, query])

  const filteredInscriptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (res?.resultats || []).filter((r) => {
      if (atelierFilter && r.id_atelier !== atelierFilter) return false
      return !q || `${r.id_resident} ${r.id_atelier} ${r.nom_atelier} ${r.aile} ${r.type_atelier}`.toLowerCase().includes(q)
    })
  }, [res, atelierFilter, query])

  const baseComp = comparaison?.find((c) => c.key === 'base')?.res?.kpis
  const effectiveBudget = (budgetOverride !== '' ? Number(budgetOverride) : config?.budget_base) * facteur

  return (
    <div className="m4">
      <header className="m4-head">
        <div>
          <h2>Module 4 : Ateliers de réinsertion</h2>
          <p>Inscription optimale aux ateliers maximisant le bénéfice de réinsertion sous contraintes de capacité, compatibilité et budget.</p>
        </div>
        <span className="m4-badge">PLNE · Sac à dos multidimensionnel</span>
      </header>

      <div className="m4-layout">
        <aside className="m4-side">
          <section className="m4-card">
            <h3>1. Données</h3>
            {FILE_FIELDS.map(([k, label]) => (
              <label key={k} className="m4-champ">
                <span>{label}</span>
                <input type="file" accept=".csv,.json" onChange={(e) => setFiles((p) => ({ ...p, [k]: e.target.files?.[0] || null }))} />
              </label>
            ))}
            {hasFiles ? (
              <button type="button" className="m4-btn petit" onClick={() => setFiles({})}>Revenir aux CSV par défaut</button>
            ) : (
              <p className="m4-note">Défaut : {config ? `${config.nb_residents} résidents · ${fmtEur(config.budget_base)} (${config.budget_source})` : 'chargement…'}</p>
            )}
          </section>

          <section className="m4-card">
            <h3>2. Scénario</h3>
            <div className="m4-presets">
              {Object.entries(PRESETS).map(([k, v]) => (
                <button key={k} type="button" className={`m4-preset ${preset === k ? 'actif' : ''}`} onClick={() => pickPreset(k)}>
                  {v.label}
                </button>
              ))}
            </div>
            <div className="m4-grid2">
              <label className="m4-champ">
                Facteur budget
                <input type="number" step="0.05" min="0" value={facteur} onChange={(e) => { setFacteur(Number(e.target.value)); setPreset('personnalise') }} />
              </label>
              <label className="m4-champ">
                Facteur capacité
                <input type="number" step="0.1" min="0.1" value={boostFactor} onChange={(e) => { setBoostFactor(Number(e.target.value)); setPreset('personnalise') }} />
              </label>
            </div>
            {Number.isFinite(effectiveBudget) && <p className="m4-note">Budget effectif : <strong>{fmtEur(effectiveBudget)}</strong></p>}

            {(preset === 'capacite_plus_50' || preset === 'personnalise') && config?.ateliers && (
              <fieldset className="m4-pick">
                <legend>Ateliers boostés ({boostAteliers.length})</legend>
                {config.ateliers.map((a) => (
                  <label key={a.id_atelier}>
                    <input type="checkbox" checked={boostAteliers.includes(a.id_atelier)} onChange={() => toggleBoost(a.id_atelier)} />
                    <span><b>{a.id_atelier}</b> {a.nom} ({a.capacite_max})</span>
                  </label>
                ))}
              </fieldset>
            )}

            <details>
              <summary>Paramètres avancés</summary>
              <div className="m4-grid2">
                <label className="m4-champ">Max/résident<input type="number" min="0" max="10" value={maxAteliers} onChange={(e) => { setMaxAteliers(Number(e.target.value)); setPreset('personnalise') }} /></label>
                <label className="m4-champ">Bonus formation<input type="number" step="0.05" min="0" value={bonusInteret} onChange={(e) => { setBonusInteret(Number(e.target.value)); setPreset('personnalise') }} /></label>
              </div>
              <label className="m4-champ">Budget forcé (€)<input type="number" min="0" step="500" placeholder="Auto" value={budgetOverride} onChange={(e) => { setBudgetOverride(e.target.value); setPreset('personnalise') }} /></label>
            </details>
          </section>

          <button type="button" className="m4-btn pri" onClick={lancer} disabled={loading}>{loading ? 'Calcul…' : "▶ Lancer l'optimisation"}</button>
          <button type="button" className="m4-btn" onClick={comparer} disabled={loading}>Comparer les scénarios</button>
        </aside>

        <main className="m4-main">
          <ModelCard />
          {error && <div className="m4-alert">Erreur : {error}</div>}
          {res?.status === 'infeasible' && (
            <div className="m4-alert">
              <strong>Infaisable :</strong> {res.message} {res.iis?.length > 0 && <code>IIS : {res.iis.join(', ')}</code>}
            </div>
          )}
          {res?.status === 'time_limit' && <div className="m4-alert warn">{res.message}</div>}

          {ok && (
            <>
              <div className="m4-statut">
                <span className={`m4-pill ${res.status}`}>{res.status}</span>
                <span>Z* = <strong>{fmtNum(res.obj, 2)}</strong> · {fmtNum(res.kpis.runtime_sec, 3)} s · source : {res.kpis.budget_source}</span>
              </div>

              <div className="m4-kpis">
                {kpiCards.map((c) => (
                  <div key={c.label} className="m4-kpi"><span>{c.label}</span><strong>{c.val}</strong><small>{c.sub}</small></div>
                ))}
              </div>

              <div className="m4-grid2">
                <section className="m4-card">
                  <PlotlyChart {...chartAteliers} onBarClick={(p) => { setAtelierFilter((cur) => (cur === p.customdata ? null : p.customdata)); setTab('inscriptions') }} />
                </section>
                <section className="m4-card"><PlotlyChart {...chartAiles} /></section>
              </div>

              <section className="m4-card">
                <div className="m4-between">
                  <div className="m4-row">
                    <button type="button" className={`m4-btn petit tab ${tab === 'ateliers' ? 'actif' : ''}`} onClick={() => setTab('ateliers')}>
                      Synthèse ateliers ({filteredAteliers.length})
                    </button>
                    <button type="button" className={`m4-btn petit tab ${tab === 'inscriptions' ? 'actif' : ''}`} onClick={() => setTab('inscriptions')}>
                      Inscriptions ({filteredInscriptions.length})
                    </button>
                  </div>
                  <div className="m4-row m4-exports">
                    <input placeholder="Filtrer…" value={query} onChange={(e) => setQuery(e.target.value)} />
                    <button type="button" className="m4-btn petit" onClick={() => downloadFile('m4_inscriptions.csv', toCsv(res.resultats), 'text/csv;charset=utf-8;')}>CSV inscriptions</button>
                    <button type="button" className="m4-btn petit" onClick={() => downloadFile('m4_ateliers.csv', toCsv(res.ateliers_summary), 'text/csv;charset=utf-8;')}>CSV ateliers</button>
                    <button type="button" className="m4-btn petit" onClick={() => downloadFile('m4_resultats.json', JSON.stringify(res, null, 2), 'application/json')}>JSON</button>
                  </div>
                </div>

                {atelierFilter && tab === 'inscriptions' && (
                  <div className="m4-chip">Atelier {atelierFilter} <button type="button" onClick={() => setAtelierFilter(null)}>×</button></div>
                )}

                {tab === 'ateliers' ? (
                  <DataTable
                    rows={filteredAteliers.map((a) => ({ ...a, _key: a.id_atelier }))}
                    onRowClick={(a) => { setAtelierFilter(a.id_atelier); setTab('inscriptions') }}
                    isActive={(a) => atelierFilter === a.id_atelier}
                    columns={[
                      { key: 'id_atelier', label: 'ID' },
                      { key: 'nom', label: 'Atelier' },
                      { key: 'type', label: 'Type' },
                      { key: 'lieu', label: 'Lieu' },
                      { key: 'inscrits', label: 'Inscrits', num: true },
                      { key: 'capacite_max', label: 'Capacité', num: true },
                      { key: 'taux_occupation_pct', label: 'Taux', num: true, render: (v) => `${fmtNum(v, 1)} %` },
                      { key: 'cout_total_atelier', label: 'Coût', num: true, render: fmtEur },
                      { key: 'benefice_total_atelier', label: 'Bénéfice', num: true },
                    ]}
                  />
                ) : (
                  <DataTable
                    rows={filteredInscriptions.map((r) => ({ ...r, _key: `${r.id_resident}-${r.id_atelier}` }))}
                    columns={[
                      { key: 'id_resident', label: 'Résident' },
                      { key: 'aile', label: 'Aile' },
                      { key: 'profil_securitaire', label: 'Profil', num: true },
                      { key: 'niveau_etudes', label: 'Études', num: true },
                      { key: 'duree_peine_restante_mois', label: 'Peine (m)', num: true },
                      { key: 'id_atelier', label: 'Atelier', render: (v, r) => `${v} · ${r.nom_atelier}` },
                      { key: 'type_atelier', label: 'Type' },
                      { key: 'cout_par_session', label: 'Coût', num: true, render: fmtEur },
                      { key: 'benefice_reinsertion', label: 'Bénéfice', num: true },
                    ]}
                  />
                )}
              </section>
            </>
          )}

          {comparaison && (
            <section className="m4-card">
              <div className="m4-between">
                <h3>Comparaison des scénarios</h3>
                <button type="button" className="m4-btn petit" onClick={() => downloadFile('m4_comparaison.csv', toCsv(comparaison.map((c) => ({ scenario: c.label, status: c.res.status, obj: c.res.obj, ...c.res.kpis }))), 'text/csv;charset=utf-8;')}>
                  CSV comparaison
                </button>
              </div>
              <DataTable
                rows={comparaison.map((c) => ({
                  _key: c.key,
                  label: c.label,
                  status: c.res.status,
                  benefice: c.res.kpis?.benefice_total_brut,
                  delta: baseComp && c.key !== 'base' && c.res.kpis ? c.res.kpis.benefice_total_brut - baseComp.benefice_total_brut : null,
                  obj: c.res.obj,
                  cout: c.res.kpis ? `${fmtEur(c.res.kpis.cout_total)} / ${fmtEur(c.res.kpis.budget_disponible)}` : '—',
                  inscrits: c.res.kpis ? `${c.res.kpis.nb_inscriptions} (${c.res.kpis.nb_residents_inscrits}/${c.res.kpis.nb_residents_total})` : '—',
                }))}
                columns={[
                  { key: 'label', label: 'Scénario' },
                  { key: 'status', label: 'Statut', render: (v) => <span className={`m4-pill ${v}`}>{v}</span> },
                  { key: 'benefice', label: 'Bénéfice brut', num: true, render: (v) => fmtNum(v) },
                  { key: 'delta', label: 'Δ vs Base', num: true, render: (v) => (v == null ? '—' : <span className={v >= 0 ? 'm4-pos' : 'm4-neg'}>{v > 0 ? `+${fmtNum(v)}` : fmtNum(v)}</span>) },
                  { key: 'obj', label: 'Score Z*', num: true, render: (v) => fmtNum(v, 1) },
                  { key: 'cout', label: 'Coût / Budget', num: true },
                  { key: 'inscrits', label: 'Inscriptions (résidents)', num: true },
                ]}
              />
              <PlotlyChart
                height={290}
                data={[
                  { type: 'bar', name: 'Bénéfice brut', x: comparaison.map((c) => c.label), y: comparaison.map((c) => c.res.kpis?.benefice_total_brut ?? 0), marker: { color: '#0f766e' } },
                  { type: 'bar', name: 'Inscriptions', x: comparaison.map((c) => c.label), y: comparaison.map((c) => c.res.kpis?.nb_inscriptions ?? 0), marker: { color: '#2563eb' } },
                ]}
                layout={{ title: { text: 'Comparaison des scénarios' }, barmode: 'group' }}
              />
            </section>
          )}

          {!res && !comparaison && !error && (
            <div className="m4-vide">Choisissez un scénario puis cliquez sur « Lancer l&apos;optimisation » ou « Comparer les scénarios ».</div>
          )}
        </main>
      </div>
    </div>
  )
}

export default Module4