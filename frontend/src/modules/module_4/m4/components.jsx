import { useEffect, useRef, useState } from 'react'
import Plotly from 'plotly.js-dist-min'

export function PlotlyChart({ data, layout, height = 320, onBarClick }) {
  const ref = useRef(null)
  const clickRef = useRef(null)

  useEffect(() => {
    clickRef.current = onBarClick
  }, [onBarClick])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    Plotly.react(
      el,
      data,
      {
        height,
        margin: { l: 50, r: 16, t: 38, b: 64 },
        font: { family: "system-ui, 'Segoe UI', Roboto, sans-serif", size: 12, color: '#334155' },
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: 'rgba(0,0,0,0)',
        legend: { orientation: 'h', y: -0.25 },
        ...layout,
      },
      { responsive: true, displaylogo: false },
    )
    el.removeAllListeners?.('plotly_click')
    el.on('plotly_click', (e) => e?.points?.[0] && clickRef.current?.(e.points[0]))
  }, [data, layout, height])

  useEffect(() => () => ref.current && Plotly.purge(ref.current), [])
  return <div ref={ref} className="m4-plot" />
}

export function DataTable({ columns, rows, pageSize = 25, onRowClick, isActive }) {
  const [page, setPage] = useState(0)
  if (!rows?.length) return <p className="m4-note">Aucune donnée à afficher.</p>

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const slice = rows.slice(safePage * pageSize, (safePage + 1) * pageSize)

  return (
    <>
      <div className="m4-table-wrap">
        <table className="m4-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={c.num ? 'n' : ''}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((row, idx) => (
              <tr
                key={row._key || idx}
                className={`${onRowClick ? 'cliquable' : ''} ${isActive?.(row) ? 'actif' : ''}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={c.num ? 'n' : ''}>
                    {c.render ? c.render(row[c.key], row) : (row[c.key] ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalPages > 1 && (
        <div className="m4-pages">
          <span>Page {safePage + 1} / {totalPages} ({rows.length} lignes)</span>
          <div className="m4-row">
            <button type="button" className="m4-btn petit" disabled={safePage === 0} onClick={() => setPage((p) => p - 1)}>Précédent</button>
            <button type="button" className="m4-btn petit" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Suivant</button>
          </div>
        </div>
      )}
    </>
  )
}

export function ModelCard() {
  return (
    <details className="m4-card m4-modele">
      <summary>Modèle mathématique PLNE (Sac à dos multidimensionnel)</summary>
      <div className="m4-grid2">
        <div>
          <p><strong>Variable :</strong> w<sub>ik</sub> ∈ {'{0,1}'} (résident i inscrit à l&apos;atelier k pour (i,k) ∈ C).</p>
          <p className="m4-formule">max Z = Σ<sub>(i,k)∈C</sub> b<sub>ik</sub> · w<sub>ik</sub></p>
        </div>
        <ol>
          <li>Capacité : Σ<sub>i</sub> w<sub>ik</sub> ≤ Cap<sub>k</sub> ∀k</li>
          <li>Max 2 ateliers/résident : Σ<sub>k</sub> w<sub>ik</sub> ≤ 2 ∀i</li>
          <li>Compatibilité C : aile autorisée, études, peine restante, profil ≤ 3 si extérieur</li>
          <li>Budget global : Σ c<sub>k</sub>·w<sub>ik</sub> ≤ B</li>
        </ol>
      </div>
    </details>
  )
}