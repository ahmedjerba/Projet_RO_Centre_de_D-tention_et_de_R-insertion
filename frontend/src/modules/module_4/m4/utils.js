export const DEFAULT_BOOST_IDS = ['AT04', 'AT09']

export const TYPE_COLORS = { formation: '#0f766e', travail: '#2563eb', sport: '#d97706' }

export const PRESETS = {
  base: { label: 'Base', facteur: 1.0, boostFactor: 1.0, useBoost: false },
  budget_moins_15: { label: 'Scénario 1 : Budget -15 %', facteur: 0.85, boostFactor: 1.0, useBoost: false },
  capacite_plus_50: { label: 'Scénario 2 : Capacité +50 % (2 ateliers)', facteur: 1.0, boostFactor: 1.5, useBoost: true },
  personnalise: { label: 'Personnalisé' },
}

export const fmtNum = (v, d = 0) =>
  v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d })

export const fmtEur = (v) => (v == null || Number.isNaN(Number(v)) ? '—' : `${fmtNum(v, 2)} €`)

export function downloadFile(filename, content, mimeType) {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function toCsv(rows) {
  if (!rows?.length) return ''
  const cols = Object.keys(rows[0])
  const esc = (v) => (v == null ? '' : /[",;\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
  return '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n')
}

export async function executeSolve({ params, files, doExport }) {
  const hasFiles = Object.values(files).some(Boolean)
  const fields = {
    facteur: String(params.facteur),
    export: doExport ? 'true' : 'false',
    max_ateliers: String(params.maxAteliers),
    bonus_interet: String(params.bonusInteret),
  }
  if (params.boostAteliers.length && params.boostFactor !== 1.0) {
    fields.boost_ateliers = params.boostAteliers.join(',')
    fields.boost_factor = String(params.boostFactor)
  }
  if (params.budgetOverride !== '' && params.budgetOverride != null) {
    fields.budget_override = String(params.budgetOverride)
  }

  let response
  if (hasFiles) {
    const fd = new FormData()
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v))
    Object.entries(files).forEach(([k, f]) => f && fd.append(k, f))
    response = await fetch('/api/module_4/run', { method: 'POST', body: fd })
  } else {
    response = await fetch(`/api/module_4/run?${new URLSearchParams(fields).toString()}`)
  }

  const json = await response.json().catch(() => null)
  if (!json) throw new Error(`Réponse serveur invalide (HTTP ${response.status}).`)
  if (!response.ok || json.status === 'error') throw new Error(json.message || `Erreur HTTP ${response.status}`)
  return json
}