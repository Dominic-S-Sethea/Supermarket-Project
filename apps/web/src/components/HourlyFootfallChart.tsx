import { memo, useState, type KeyboardEvent } from "react";

export interface HourlyFootfallPoint {
  hour: number;
  shiftKey: string;
  walkIns: number;
  receipts: number;
  conversionPct: number;
  revenueCents: number;
  avgOpenLanes: number;
  avgDwellSec: number;
}

/**
 * Isolated hourly footfall funnel SVG chart so pointer-hover and keyboard-focus
 * state changes stay local instead of re-rendering ShiftDiagnosticsView.
 */
export const HourlyFootfallChart = memo(function HourlyFootfallChart({
  hourly,
}: {
  hourly: HourlyFootfallPoint[];
}) {
  const [hoverHour, setHoverHour] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  const chartW = 720;
  const chartH = 225;
  const padL = 48;
  const padR = 46;
  const padT = 20;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxTraffic = Math.max(10, ...hourly.map((h) => Math.max(h.walkIns, h.receipts)));
  const stepW = hourly.length > 0 ? plotW / hourly.length : plotW;
  const barW = Math.max(8, stepW * 0.34);

  const convPolyline = hourly
    .map((h, i) => {
      if (h.walkIns === 0) return null;
      const cx = padL + i * stepW + stepW / 2;
      const cy = padT + plotH - (Math.min(100, Math.max(0, h.conversionPct)) / 100) * plotH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .filter(Boolean)
    .join(" ");

  const morningCols = hourly.filter((h) => h.hour < 12).length;
  const activePoint = hoverHour !== null ? hourly.find((x) => x.hour === hoverHour) : null;
  const activeArrayIdx = hoverHour !== null ? Math.max(0, hourly.findIndex((x) => x.hour === hoverHour)) : 0;
  const scrubberPoint = hourly[activeArrayIdx] ?? null;

  const handleScrubberKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (hourly.length === 0) return;
    const lastIdx = hourly.length - 1;
    const cur = hoverHour !== null ? Math.max(0, hourly.findIndex((x) => x.hour === hoverHour)) : 0;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = hourly[Math.min(lastIdx, cur + 1)];
      if (next) setHoverHour(next.hour);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      const prev = hourly[Math.max(0, cur - 1)];
      if (prev) setHoverHour(prev.hour);
    } else if (e.key === "Home") {
      e.preventDefault();
      if (hourly[0]) setHoverHour(hourly[0].hour);
    } else if (e.key === "End") {
      e.preventDefault();
      if (hourly[lastIdx]) setHoverHour(hourly[lastIdx].hour);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Hourly Footfall Funnel (Walk-Ins vs. Receipts &amp; Conversion %)</h2>
          <p className="panel-desc">
            Shaded amber = Morning (08–11). Slate bars = door entries; Emerald bars = paid receipts; Line = conversion %.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {activePoint && (
            <div className="tag tag-green mono" role="status">
              {`${String(activePoint.hour).padStart(2, "0")}:00 — ${activePoint.walkIns} in → ${activePoint.receipts} paid (${activePoint.conversionPct}%)`}
            </div>
          )}
          {hourly.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={showTable}
              onClick={() => setShowTable((v) => !v)}
            >
              {showTable ? "Hide data table" : "Show data table"}
            </button>
          )}
        </div>
      </div>

      {hourly.length === 0 ? (
        <div style={{ color: "var(--ink-muted)", padding: "24px 0", textAlign: "center" }}>
          No hourly footfall telemetry recorded yet.
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${chartW} ${chartH}`} className="chart-svg" role="img" aria-label="Hourly footfall funnel">
            {morningCols > 0 && (
              <rect
                x={padL}
                y={padT}
                width={morningCols * stepW}
                height={plotH}
                fill="var(--chart-morning-band)"
              />
            )}
            {[0, 0.5, 1].map((t) => {
              const y = padT + plotH - t * plotH;
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={chartW - padR}
                    y2={y}
                    stroke="var(--chart-grid)"
                    strokeDasharray={t === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={padL - 6}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--chart-label)"
                    fontFamily="var(--font-mono)"
                  >
                    {Math.round(maxTraffic * t)}
                  </text>
                  <text
                    x={chartW - padR + 6}
                    y={y + 4}
                    textAnchor="start"
                    fontSize="10"
                    fill="var(--accent-primary-ink)"
                    fontFamily="var(--font-mono)"
                  >
                    {Math.round(t * 100)}%
                  </text>
                </g>
              );
            })}
            {hourly.map((h, i) => {
              const baseX = padL + i * stepW + stepW / 2;
              const hWalk = (h.walkIns / maxTraffic) * plotH;
              const hRcpt = (h.receipts / maxTraffic) * plotH;
              return (
                <g
                  key={h.hour}
                  onMouseEnter={() => setHoverHour(h.hour)}
                  onMouseLeave={() => setHoverHour((curr) => (curr === h.hour ? null : curr))}
                  onClick={() => setHoverHour((curr) => (curr === h.hour ? null : h.hour))}
                  style={{ cursor: "pointer" }}
                >
                  <rect
                    x={baseX - barW - 1}
                    y={padT + plotH - hWalk}
                    width={barW}
                    height={Math.max(1, hWalk)}
                    rx={2}
                    fill="var(--chart-bar-muted)"
                  />
                  <rect
                    x={baseX + 1}
                    y={padT + plotH - hRcpt}
                    width={barW}
                    height={Math.max(1, hRcpt)}
                    rx={2}
                    fill="var(--chart-bar-secondary)"
                  />
                  <text
                    x={baseX}
                    y={chartH - 8}
                    textAnchor="middle"
                    fontSize="10"
                    fill={h.hour < 12 ? "var(--accent-amber-ink)" : "var(--chart-label)"}
                    fontWeight={h.hour < 12 ? "700" : "400"}
                    fontFamily="var(--font-mono)"
                  >
                    {String(h.hour).padStart(2, "0")}
                  </text>
                </g>
              );
            })}
            {convPolyline && (
              <polyline
                fill="none"
                stroke="var(--chart-line-amber)"
                strokeWidth="2.4"
                points={convPolyline}
              />
            )}
          </svg>
          <div
            role="slider"
            tabIndex={0}
            className="chart-kbd-scrubber"
            aria-label="Inspect hourly footfall data points"
            aria-valuemin={1}
            aria-valuemax={hourly.length}
            aria-valuenow={activeArrayIdx + 1}
            aria-valuetext={
              scrubberPoint
                ? `${String(scrubberPoint.hour).padStart(2, "0")}:00 — ${scrubberPoint.walkIns} walk-ins, ${scrubberPoint.receipts} receipts, ${scrubberPoint.conversionPct}% conversion`
                : undefined
            }
            onFocus={() => {
              if (hoverHour === null && hourly[0]) {
                setHoverHour(hourly[0].hour);
              }
            }}
            onKeyDown={handleScrubberKeyDown}
          >
            <span className="mono">
              {activePoint
                ? `${String(activePoint.hour).padStart(2, "0")}:00 (${activeArrayIdx + 1}/${hourly.length}): ${activePoint.walkIns} walk-ins · ${activePoint.receipts} paid · ${activePoint.conversionPct}%`
                : `Keyboard chart inspector (Left/Right arrows across ${hourly.length} hours)`}
            </span>
          </div>
          {showTable && (
            <div className="table-wrap" style={{ marginTop: 12 }} role="region" aria-label="Hourly footfall funnel data table" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Hour</th>
                    <th className="text-right">Walk-Ins</th>
                    <th className="text-right">Paid Receipts</th>
                    <th className="text-right">Conversion</th>
                  </tr>
                </thead>
                <tbody>
                  {hourly.map((h) => (
                    <tr key={h.hour}>
                      <td className="mono">{`${String(h.hour).padStart(2, "0")}:00`}</td>
                      <td className="text-right mono">{h.walkIns.toLocaleString()}</td>
                      <td className="text-right mono">{h.receipts.toLocaleString()}</td>
                      <td className="text-right mono">{h.conversionPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
});
