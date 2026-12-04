"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  GitFork,
  Pause,
  Play,
  Scissors,
} from "lucide-react";

export type FlightOutcome =
  | "PRIMARY_WIN"
  | "HEDGE_WIN"
  | "PRIMARY_LATE_WIN"
  | "BUDGET_SKIPPED";

export interface FlightTelemetryEvent {
  id: string;
  timestamp: number;
  instanceId: string;
  path: string;
  outcome: FlightOutcome;
  primaryReplica: string;
  hedgeReplica: string | null;
  winnerReplica: string;
  hedged: boolean;
  triggerThresholdMs: number;
  hedgeStartMs: number | null;
  primaryDurationMs: number;
  hedgeDurationMs: number | null;
  totalLatencyMs: number;
  savedMs: number;
  creditsRemaining: number;
}

interface WaterfallRaceProps {
  flights: FlightTelemetryEvent[];
  frozen: boolean;
  bufferedCount: number;
  onToggleFreeze: () => void;
  maxScaleMs?: number;
}

export function WaterfallRace({
  flights,
  frozen,
  bufferedCount,
  onToggleFreeze,
  maxScaleMs = 500,
}: WaterfallRaceProps) {
  const [selectedFlightId, setSelectedFlightId] = useState<string | null>(null);

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#111113] p-6 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <GitFork className="h-4 w-4 text-cyan-400" />
            <h2 className="text-base font-semibold text-white">
              Live Request-Race Waterfall
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            Click any flight row to inspect wire headers &amp; leg timings · Dashed amber line marks dynamic p95 trigger
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="hidden items-center gap-3 font-mono text-[11px] sm:flex">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400" />
              Primary
            </span>
            <span className="flex items-center gap-1.5 text-zinc-300">
              <span className="h-2.5 w-2.5 rounded-sm bg-violet-400" />
              Hedged backup
            </span>
            <span className="flex items-center gap-1.5 text-zinc-300">
              <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/80" />
              Aborted stall
            </span>
          </div>

          <button
            onClick={onToggleFreeze}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold transition ${
              frozen
                ? "border-amber-400/50 bg-amber-400/15 text-amber-200 hover:bg-amber-400/25"
                : "border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
            }`}
          >
            {frozen ? (
              <>
                <Play className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                <span>
                  Resume Live
                  {bufferedCount > 0 ? ` (+${bufferedCount})` : ""}
                </span>
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5 text-cyan-400" />
                <span>Freeze Feed</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Timeline Axis Header */}
      <div className="mt-4 flex items-center justify-between border-b border-white/[0.06] pb-2 font-mono text-[10px] text-zinc-500">
        <span className="w-44 shrink-0">REQUEST &amp; OUTCOME</span>
        <div className="flex flex-1 justify-between px-2">
          <span>0ms</span>
          <span>{Math.round(maxScaleMs * 0.25)}ms</span>
          <span>{Math.round(maxScaleMs * 0.5)}ms</span>
          <span>{Math.round(maxScaleMs * 0.75)}ms</span>
          <span>{maxScaleMs}ms+</span>
        </div>
        <span className="w-28 shrink-0 text-right">FINAL RTT</span>
      </div>

      <div className="mt-3 max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
        {flights.length === 0 ? (
          <div className="flex h-52 flex-col items-center justify-center text-center text-zinc-500">
            <p className="text-sm font-medium text-zinc-400">
              No flights recorded yet.
            </p>
            <p className="mt-1 text-xs">
              Click{" "}
              <strong className="text-zinc-200">GC Storm (25% Stalls)</strong>{" "}
              above to watch hedged backups overtake stalled replicas live.
            </p>
          </div>
        ) : (
          flights.map((flight) => {
            const triggerPct = Math.min(
              96,
              Math.max(2, (flight.triggerThresholdMs / maxScaleMs) * 100)
            );
            const primaryWidthPct = Math.min(
              100,
              Math.max(2, (flight.primaryDurationMs / maxScaleMs) * 100)
            );
            const hedgeStartPct =
              flight.hedgeStartMs !== null
                ? Math.min(96, (flight.hedgeStartMs / maxScaleMs) * 100)
                : 0;
            const hedgeWidthPct =
              flight.hedgeDurationMs !== null
                ? Math.min(
                    100 - hedgeStartPct,
                    Math.max(2, (flight.hedgeDurationMs / maxScaleMs) * 100)
                  )
                : 0;

            const isHedgeWin = flight.outcome === "HEDGE_WIN";
            const isBudgetSkipped = flight.outcome === "BUDGET_SKIPPED";
            const isExpanded = selectedFlightId === flight.id;

            return (
              <div
                key={flight.id}
                className={`rounded-xl border transition ${
                  isHedgeWin
                    ? "border-violet-500/35 bg-violet-950/20"
                    : "border-white/[0.06] bg-black/50"
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setSelectedFlightId(isExpanded ? null : flight.id)
                  }
                  className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                >
                  {/* Left Metadata */}
                  <div className="w-44 shrink-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          isHedgeWin
                            ? "bg-violet-500/25 text-violet-200"
                            : isBudgetSkipped
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-cyan-500/15 text-cyan-300"
                        }`}
                      >
                        {isHedgeWin
                          ? "OVERTAKE"
                          : isBudgetSkipped
                            ? "CAP SKIP"
                            : "PRIMARY"}
                      </span>
                      <span className="truncate font-mono text-xs text-zinc-200">
                        {flight.path}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-zinc-500">
                      {flight.primaryReplica.replace("replica-", "")}
                      {flight.hedgeReplica
                        ? ` ⇄ ${flight.hedgeReplica.replace("replica-", "")}`
                        : ""}
                    </p>
                  </div>

                  {/* Center Dual-Track Kinetic Photon Race Timeline */}
                  <div className="relative flex-1 space-y-1.5 px-2">
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 z-10 w-px border-l border-dashed border-amber-400/80"
                      style={{ left: `${triggerPct}%` }}
                    />

                    {/* Track 1: Primary Replica */}
                    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
                      <div
                        className={`relative h-full rounded-full ${
                          isHedgeWin
                            ? "bg-rose-500/80"
                            : flight.totalLatencyMs > 200
                              ? "bg-amber-400"
                              : "bg-cyan-400"
                        }`}
                        style={{ width: `${primaryWidthPct}%` }}
                      >
                        {isHedgeWin && (
                          <span className="absolute top-0 right-0 bottom-0 w-1 bg-white shadow-[0_0_8px_#fff]" />
                        )}
                      </div>
                    </div>

                    {/* Track 2: Hedged Secondary Replica with Leading Photon Tip */}
                    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/[0.03]">
                      {flight.hedged && flight.hedgeStartMs !== null ? (
                        <div
                          className={`relative h-full rounded-full ${
                            isHedgeWin
                              ? "bg-gradient-to-r from-cyan-400 via-violet-400 to-pink-400 shadow-[0_0_12px_rgba(167,139,250,0.65)]"
                              : "bg-zinc-600"
                          }`}
                          style={{
                            marginLeft: `${hedgeStartPct}%`,
                            width: `${hedgeWidthPct}%`,
                          }}
                        >
                          {isHedgeWin && (
                            <span className="absolute top-0 right-0 bottom-0 w-1.5 rounded-full bg-white shadow-[0_0_10px_#f472b6]" />
                          )}
                        </div>
                      ) : (
                        <span className="block px-1.5 font-mono text-[9px] leading-none text-zinc-600">
                          {isBudgetSkipped
                            ? "hedge budget cap reached"
                            : "completed before p95 trigger"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Duration & Expand Icon */}
                  <div className="flex w-28 shrink-0 items-center justify-end gap-2 font-mono">
                    <div className="text-right">
                      <p
                        className={`text-xs font-bold ${
                          isHedgeWin
                            ? "text-violet-300"
                            : flight.totalLatencyMs > 200
                              ? "text-rose-400"
                              : "text-zinc-200"
                        }`}
                      >
                        {flight.totalLatencyMs} ms
                      </p>
                      {isHedgeWin ? (
                        <p className="inline-flex items-center gap-0.5 text-[10px] text-cyan-400">
                          <Scissors className="h-2.5 w-2.5" />
                          <span>-{flight.savedMs}ms</span>
                        </p>
                      ) : (
                        <p className="text-[10px] text-zinc-500">
                          p95: {flight.triggerThresholdMs}ms
                        </p>
                      )}
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-zinc-600" />
                    )}
                  </div>
                </button>

                {/* Click-to-Inspect Wire-Level Diagnostic Drawer */}
                {isExpanded && (
                  <div className="grid gap-3 border-t border-white/[0.08] bg-zinc-950/90 px-4 py-3 font-mono text-[11px] sm:grid-cols-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Response Headers
                      </p>
                      <p className="mt-1 text-zinc-300">
                        X-Overtake-Outcome:{" "}
                        <span className="text-cyan-300">{flight.outcome}</span>
                      </p>
                      <p className="text-zinc-300">
                        X-Overtake-Winner:{" "}
                        <span className="text-violet-300">
                          {flight.winnerReplica}
                        </span>
                      </p>
                      <p className="text-zinc-300">
                        X-Overtake-Threshold-Ms:{" "}
                        <span className="text-amber-300">
                          {flight.triggerThresholdMs}
                        </span>
                      </p>
                    </div>

                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Flight Leg Execution
                      </p>
                      <p className="mt-1 text-zinc-300">
                        Primary ({flight.primaryReplica.replace("replica-", "")}):{" "}
                        <span
                          className={
                            isHedgeWin ? "text-rose-400" : "text-zinc-200"
                          }
                        >
                          {flight.primaryDurationMs}ms
                          {isHedgeWin ? " (AbortController signaled)" : ""}
                        </span>
                      </p>
                      <p className="text-zinc-300">
                        Hedge Leg:{" "}
                        <span className="text-zinc-200">
                          {flight.hedged && flight.hedgeReplica
                            ? `${flight.hedgeReplica.replace("replica-", "")} fired @ +${flight.hedgeStartMs}ms (${flight.hedgeDurationMs}ms RTT)`
                            : "Not triggered"}
                        </span>
                      </p>
                    </div>

                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Lua Amplification State
                      </p>
                      <p className="mt-1 text-zinc-300">
                        Credits Remaining:{" "}
                        <span className="text-cyan-300">
                          {flight.creditsRemaining.toFixed(2)}
                        </span>
                      </p>
                      <p className="text-zinc-300">
                        Router Instance:{" "}
                        <span className="text-zinc-400">{flight.instanceId}</span>
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}