import { useEffect, useRef, useState } from "react";
import Plotly from "plotly.js-dist-min";

function parseCsv(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const vals = line.split(",").map((v) => v.trim());
    const row = {};
    headers.forEach((h, idx) => {
      const raw = vals[idx] ?? "";
      const num = Number(raw);
      row[h] = raw !== "" && !Number.isNaN(num) && !raw.includes(";") ? num : raw;
    });
    return row;
  });
}

export default function Module2() {
  const [scenario, setScenario] = useState("base");
  const [facteur, setFacteur] = useState(1.0);
  const [importedAgents, setImportedAgents] = useState(null);
  const [importedFileName, setImportedFileName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState(null);
  const [filterPeriode, setFilterPeriode] = useState("ALL");

  const coverageChartRef = useRef(null);
  const agentsChartRef = useRef(null);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    try {
      const text = await file.text();
      let parsed;
      if (file.name.endsWith(".json")) {
        const json = JSON.parse(text);
        parsed = Array.isArray(json) ? json : json.agents || json.resultats || [];
      } else {
        parsed = parseCsv(text);
      }
      if (!parsed.length) {
        setError("Le fichier importé est vide ou invalide.");
        return;
      }
      setImportedAgents(parsed);
      setImportedFileName(file.name);
    } catch (err) {
      setError(`Erreur de lecture du fichier : ${err.message}`);
    }
  };

  const runOptimization = async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        scenario,
        facteur: String(facteur),
      });
      const url = `/api/module_2/run?${params.toString()}`;
      const options = importedAgents
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ agents: importedAgents }),
          }
        : { method: "GET" };

      const res = await fetch(url, options);
      const json = await res.json();
      if (!res.ok || json.status === "error") {
        throw new Error(json.message || `Erreur HTTP ${res.status}`);
      }
      setData(json);
      setFilterPeriode("ALL");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!data || !data.couverture_periodes || !coverageChartRef.current) return;
    const periods = data.couverture_periodes;
    Plotly.newPlot(
      coverageChartRef.current,
      [
        {
          x: periods.map((p) => `${p.id_periode} (${p.jour.slice(0, 3)} ${p.vacation})`),
          y: periods.map((p) => p.agents_affectes),
          type: "bar",
          name: "Agents affectés",
          marker: { color: "#2563eb" },
        },
        {
          x: periods.map((p) => `${p.id_periode} (${p.jour.slice(0, 3)} ${p.vacation})`),
          y: periods.map((p) => p.besoin_min),
          type: "scatter",
          mode: "lines+markers",
          name: "Besoin minimal",
          line: { color: "#dc2626", width: 2, dash: "dash" },
        },
      ],
      {
        title: "Couverture des besoins par période (T01 à T21)",
        xaxis: { tickangle: -40, automargin: true },
        yaxis: { title: "Nombre d'agents", rangemode: "tozero" },
        margin: { t: 45, l: 50, r: 20, b: 95 },
        legend: { orientation: "h", y: 1.12 },
      },
      { responsive: true }
    );
  }, [data]);

  useEffect(() => {
    if (!data || !data.charge_agents || !agentsChartRef.current) return;
    const agents = data.charge_agents;
    Plotly.newPlot(
      agentsChartRef.current,
      [
        {
          x: agents.map((a) => a.id_agent),
          y: agents.map((a) => a.heures_totales),
          type: "bar",
          name: "Heures planifiées",
          marker: { color: "#0d9488" },
        },
      ],
      {
        title: "Charge hebdomadaire par agent (heures)",
        xaxis: { title: "Agent" },
        yaxis: { title: "Heures (h)", rangemode: "tozero" },
        margin: { t: 45, l: 50, r: 20, b: 50 },
      },
      { responsive: true }
    );
  }, [data]);

  const exportCsv = () => {
    if (!data?.resultats?.length) return;
    const headers = Object.keys(data.resultats[0]);
    const csvRows = [
      headers.join(","),
      ...data.resultats.map((r) => headers.map((h) => r[h]).join(",")),
    ];
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `planning_m2_${data.scenario || "base"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `planning_m2_${data.scenario || "base"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredRows =
    data?.resultats?.filter(
      (r) => filterPeriode === "ALL" || r.id_periode === filterPeriode
    ) || [];

  const uniquePeriodes = Array.from(
    new Set((data?.resultats || []).map((r) => r.id_periode))
  );

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "1.5rem", fontFamily: "system-ui, sans-serif" }}>
      <header style={{ marginBottom: "1.5rem", borderBottom: "2px solid #e2e8f0", paddingBottom: "1rem" }}>
        <h1 style={{ margin: 0, fontSize: "1.75rem", color: "#0f172a" }}>
          Module 2 — Planning des agents de sécurité (PLM)
        </h1>
        <p style={{ margin: "0.4rem 0 0", color: "#475569" }}>
          Optimisation Gurobi de l&apos;activation des équipes et de l&apos;affectation des agents sous contraintes de couverture et de repos.
        </p>
      </header>

      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
          gap: "1rem",
          background: "#f8fafc",
          padding: "1rem",
          borderRadius: 8,
          border: "1px solid #cbd5e1",
          marginBottom: "1.5rem",
        }}
      >
        <div>
          <label htmlFor="scenario-select" style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
            Scénario
          </label>
          <select
            id="scenario-select"
            value={scenario}
            onChange={(e) => setScenario(e.target.value)}
            style={{ width: "100%", padding: "0.5rem", borderRadius: 6, border: "1px solid #94a3b8" }}
          >
            <option value="base">Scénario de base (22 agents)</option>
            <option value="effectif_reduit">Scénario 1 : Effectif réduit (-15 %)</option>
            <option value="alerte_aile_b">Scénario 2 : Alerte aile B (effectif min × 2)</option>
          </select>
        </div>

        <div>
          <label htmlFor="facteur-input" style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
            Facteur global des besoins
          </label>
          <input
            id="facteur-input"
            type="number"
            step="0.1"
            min="0.5"
            max="3.0"
            value={facteur}
            onChange={(e) => setFacteur(Number(e.target.value) || 1.0)}
            style={{ width: "100%", padding: "0.5rem", borderRadius: 6, border: "1px solid #94a3b8", boxSizing: "border-box" }}
          />
        </div>

        <div>
          <label htmlFor="file-import" style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
            Importer agents (CSV / JSON)
          </label>
          <input
            id="file-import"
            type="file"
            accept=".csv,.json"
            onChange={handleFileUpload}
            style={{ width: "100%" }}
          />
          {importedFileName && (
            <div style={{ fontSize: "0.8rem", color: "#0f766e", marginTop: 4 }}>
              Chargé : {importedFileName} ({importedAgents?.length} lignes){" "}
              <button
                type="button"
                onClick={() => {
                  setImportedAgents(null);
                  setImportedFileName("");
                }}
                style={{ marginLeft: 6, fontSize: "0.75rem", cursor: "pointer" }}
              >
                Réinitialiser
              </button>
            </div>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button
            type="button"
            onClick={runOptimization}
            disabled={loading}
            style={{
              width: "100%",
              padding: "0.65rem 1rem",
              background: loading ? "#94a3b8" : "#2563eb",
              color: "#fff",
              fontWeight: 600,
              border: "none",
              borderRadius: 6,
              cursor: loading ? "wait" : "pointer",
            }}
          >
            {loading ? "Optimisation en cours..." : "Lancer l'optimisation"}
          </button>
        </div>
      </section>

      {error && (
        <div style={{ padding: "0.85rem", background: "#fef2f2", border: "1px solid #ef4444", color: "#991b1b", borderRadius: 6, marginBottom: "1rem" }}>
          {error}
        </div>
      )}

      {data && data.status !== "optimal" && data.status !== "time_limit" && (
        <div style={{ padding: "1rem", background: "#fff7ed", border: "1px solid #f97316", color: "#9a3412", borderRadius: 6, marginBottom: "1rem" }}>
          <strong>Statut : {data.status}</strong> — {data.message}
        </div>
      )}

      {data && (data.status === "optimal" || data.status === "time_limit") && (
        <>
          <section
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
              gap: "0.75rem",
              marginBottom: "1.5rem",
            }}
          >
            <KpiCard label="Statut" value={data.status.toUpperCase()} />
            <KpiCard label="Coût total" value={`${data.obj?.toLocaleString("fr-FR")} €`} />
            <KpiCard label="Coût fixe équipes" value={`${data.cout_fixe_total?.toLocaleString("fr-FR")} €`} />
            <KpiCard label="Coût horaire agents" value={`${data.cout_horaire_total?.toLocaleString("fr-FR")} €`} />
            <KpiCard label="Équipes activées" value={data.nb_equipes_activees} />
            <KpiCard label="Temps Gurobi" value={`${data.temps_s} s`} />
          </section>

          <section style={{ display: "grid", gridTemplateColumns: "1fr", gap: "1.5rem", marginBottom: "1.5rem" }}>
            <div ref={coverageChartRef} style={{ width: "100%", height: 380, border: "1px solid #e2e8f0", borderRadius: 8 }} />
            <div ref={agentsChartRef} style={{ width: "100%", height: 340, border: "1px solid #e2e8f0", borderRadius: 8 }} />
          </section>

          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.75rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <h2 style={{ margin: 0, fontSize: "1.2rem" }}>
                  Planning détaillé ({filteredRows.length} affectations)
                </h2>
                <select
                  value={filterPeriode}
                  onChange={(e) => setFilterPeriode(e.target.value)}
                  style={{ padding: "0.35rem 0.5rem", borderRadius: 6, border: "1px solid #94a3b8" }}
                >
                  <option value="ALL">Toutes les périodes</option>
                  {uniquePeriodes.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button type="button" onClick={exportCsv} style={btnSecondaryStyle}>
                  Exporter CSV
                </button>
                <button type="button" onClick={exportJson} style={btnSecondaryStyle}>
                  Exporter JSON
                </button>
              </div>
            </div>

            <div style={{ maxHeight: 420, overflowY: "auto", border: "1px solid #cbd5e1", borderRadius: 8 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                <thead style={{ background: "#f1f5f9", position: "sticky", top: 0 }}>
                  <tr>
                    <th style={thStyle}>Période</th>
                    <th style={thStyle}>Jour</th>
                    <th style={thStyle}>Vacation</th>
                    <th style={thStyle}>Équipe</th>
                    <th style={thStyle}>Agent</th>
                    <th style={thStyle}>Grade</th>
                    <th style={thStyle}>Compétence</th>
                    <th style={thStyle}>Coût/h</th>
                    <th style={thStyle}>Coût vacation</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((r, i) => (
                    <tr key={`${r.id_periode}-${r.id_equipe}-${r.id_agent}-${i}`} style={{ borderTop: "1px solid #e2e8f0" }}>
                      <td style={tdStyle}>{r.id_periode}</td>
                      <td style={tdStyle}>{r.jour}</td>
                      <td style={tdStyle}>{r.vacation}</td>
                      <td style={tdStyle}>{r.id_equipe}</td>
                      <td style={tdStyle}>{r.id_agent}</td>
                      <td style={tdStyle}>{r.grade}</td>
                      <td style={tdStyle}>{r.competence_securite}</td>
                      <td style={tdStyle}>{r.cout_heure} €</td>
                      <td style={tdStyle}>{r.cout_vacation} €</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value }) {
  return (
    <div style={{ background: "#fff", border: "1px solid #cbd5e1", borderRadius: 8, padding: "0.75rem 1rem" }}>
      <div style={{ fontSize: "0.8rem", color: "#64748b", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#0f172a" }}>{value}</div>
    </div>
  );
}

const thStyle = { textAlign: "left", padding: "0.6rem 0.75rem", borderBottom: "1px solid #cbd5e1" };
const tdStyle = { padding: "0.5rem 0.75rem" };
const btnSecondaryStyle = {
  padding: "0.45rem 0.85rem",
  background: "#f1f5f9",
  border: "1px solid #94a3b8",
  borderRadius: 6,
  cursor: "pointer",
  fontWeight: 600,
};
