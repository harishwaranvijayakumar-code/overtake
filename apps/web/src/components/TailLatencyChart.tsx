"use client";

import { useState } from "react";

export interface LatencyHistoryPoint {
  timestamp: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  triggerThresholdMs: number;
  hedgingEnabled: boolean;
  gcStallActive: boolean;
}

interface TailLatencyChartProps {
  history: LatencyHistoryPoint[];
}

export function TailLatencyChart({ history }: TailLatencyChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 760;
  const height = 240;
  const padX = 44;
  const padY = 24;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  // Estimate unhedged p99 envelope (~445ms) whenever GC stalls are active
  const getUnhedgedBaseline = (pt: LatencyHistoryPoint): number =>
    pt.gcStallActive ? Math.max(pt.p99Ms, 445) : pt.p99Ms;

  const maxMs = Math.max(
    500,
    ...history.map((pt) =>
      Math.max(pt.p99Ms, pt.triggerThresholdMs, getUnhedgedBaseline(pt))
    )
  );

  function getCoords(
    selector: (pt: LatencyHistoryPoint) => number
  ): Array<{ x: number; y: number }> {
    if (history.length === 0) return [];
    if (history.length === 1) {
      const y = padY + innerH - (selector(history[0]) / maxMs) * innerH;
      return [
        { x: padX, y },
        { x: padX + innerW, y },
      ];
    }
    return history.map((pt, idx) => ({
      x: padX + (idx / (history.length - 1)) * innerW,
      y: padY + innerH - (selector(pt) / maxMs) * innerH,
    }));
  }

  const toPolyline = (coords: Array<{ x: number; y: number }>) =>
    coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

  const p99Coords = getCoords((d) => d.p99Ms);
  const p95Coords = getCoords((d) => d.p95Ms);
  const thresholdCoords = getCoords((d) => d.triggerThresholdMs);
  const baselineCoords = getCoords(getUnhedgedBaseline);

  const baselineBottomY = padY + innerH;
  const p99AreaPoints =
    p99Coords.length > 0
      ? `${p99Coords[0].x.toFixed(1)},${baselineBottomY} ${toPolyline(p99Coords)} ${p99Coords[p99Coords.length - 1].x.toFixed(1)},${baselineBottomY}`
      : "";

  const p95AreaPoints =
    p95Coords.length > 0
      ? `${p95Coords[0].x.toFixed(1)},${baselineBottomY} ${toPolyline(p95Coords)} ${p95Coords[p95Coords.length - 1].x.toFixed(1)},${baselineBottomY}`
      : "";

  const activePoint =
    hoverIdx !== null && history[hoverIdx] ? history[hoverIdx] : null;
  const activeX =
    hoverIdx !== null && p99Coords[hoverIdx] ? p99Coords[hoverIdx].x : null;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#111113] p-6 tabular-nums">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">
            Tail-Latency Compression Envelope (p99 vs. Unhedged Baseline)
          </h2>
          <p className="text-xs text-zinc-400">
            Hover across the timeline to inspect exact percentile compression and dynamic hedge thresholds
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <span className="h-0.5 w-3 border-t border-dashed border-zinc-400" />
            Unhedged p99
          </span>
          <span className="flex items-center gap-1.5 text-pink-400">
            <span className="h-2 w-2 rounded-full bg-pink-400" />
            Active p99
          </span>
          <span className="flex items-center gap-1.5 text-cyan-400">
            <span className="h-2 w-2 rounded-full bg-cyan-400" />
            p95 RTT
          </span>
          <span className="flex items-center gap-1.5 text-amber-400">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            Trigger
          </span>
        </div>
      </div>

      {/* Hover Crosshair Readout Bar */}
      <div className="mb-2 flex h-7 items-center justify-between rounded-xl border border-white/[0.06] bg-black/50 px-3 font-mono text-[11px]">
        {activePoint ? (
          <>
            <span className="text-zinc-400">
              {new Date(activePoint.timestamp).toLocaleTimeString()}
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <span className="text-pink-400">
                p99: <strong>{activePoint.p99Ms}ms</strong>
              </span>
              <span className="text-cyan-400">
                p95: <strong>{activePoint.p95Ms}ms</strong>
              </span>
              <span className="text-zinc-300">
                p50: <strong>{activePoint.p50Ms}ms</strong>
              </span>
              <span className="text-amber-400">
                Trigger: <strong>{activePoint.triggerThresholdMs}ms</strong>
              </span>
            </div>
          </>
        ) : (
          <span className="text-zinc-500">
            Move cursor over chart to inspect sample telemetry
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-60 w-full cursor-crosshair overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          if (history.length === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const clamped = Math.max(padX, Math.min(padX + innerW, relX));
          const ratio = (clamped - padX) / innerW;
          const idx = Math.min(
            history.length - 1,
            Math.max(0, Math.round(ratio * (history.length - 1)))
          );
          setHoverIdx(idx);
        }}
      >
        <defs>
          <linearGradient id="p99AreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F472B6" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#F472B6" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id="p95AreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((ratio) => {
          const y = padY + innerH * (1 - ratio);
          return (
            <g key={ratio}>
              <line
                x1={padX}
                y1={y}
                x2={padX + innerW}
                y2={y}
                stroke="rgba(255,255,255,0.07)"
                strokeDasharray="3 3"
              />
              <text
                x={0}
                y={y + 3}
                fill="#71717A"
                fontSize="10"
                fontFamily="monospace"
              >
                {Math.round(maxMs * ratio)}ms
              </text>
            </g>
          );
        })}

        {history.length > 0 && (
          <>
            {/* Gradient Area Fills */}
            <polygon fill="url(#p99AreaGrad)" points={p99AreaPoints} />
            <polygon fill="url(#p95AreaGrad)" points={p95AreaPoints} />

            {/* Ghosted Unhedged Baseline */}
            <polyline
              fill="none"
              stroke="rgba(161, 161, 170, 0.45)"
              strokeWidth="1.5"
              strokeDasharray="5 5"
              points={toPolyline(baselineCoords)}
            />

            {/* Trigger Threshold */}
            <polyline
              fill="none"
              stroke="#FBBF24"
              strokeWidth="1.75"
              strokeDasharray="3 3"
              points={toPolyline(thresholdCoords)}
            />

            {/* p95 & p99 Curves */}
            <polyline
              fill="none"
              stroke="#22D3EE"
              strokeWidth="2.25"
              points={toPolyline(p95Coords)}
            />
            <polyline
              fill="none"
              stroke="#F472B6"
              strokeWidth="2.5"
              points={toPolyline(p99Coords)}
            />

            {/* Interactive Hover Crosshair */}
            {activeX !== null && hoverIdx !== null && (
              <g>
                <line
                  x1={activeX}
                  y1={padY}
                  x2={activeX}
                  y2={baselineBottomY}
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="1"
                />
                {p99Coords[hoverIdx] && (
                  <circle
                    cx={p99Coords[hoverIdx].x}
                    cy={p99Coords[hoverIdx].y}
                    r="4"
                    fill="#F472B6"
                    stroke="#09090B"
                    strokeWidth="1.5"
                  />
                )}
                {p95Coords[hoverIdx] && (
                  <circle
                    cx={p95Coords[hoverIdx].x}
                    cy={p95Coords[hoverIdx].y}
                    r="4"
                    fill="#22D3EE"
                    stroke="#09090B"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            )}
          </>
        )}
      </svg>
    </div>
  );
}