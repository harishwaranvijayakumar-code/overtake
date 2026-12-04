"use client";

import { useMemo } from "react";
import { Radio, Server } from "lucide-react";
import type { FlightTelemetryEvent } from "./WaterfallRace";

interface ReplicaMeshProps {
  replicas: string[];
  flights: FlightTelemetryEvent[];
  activeRps: number;
}

interface ReplicaMetrics {
  id: string;
  shortName: string;
  regionLabel: string;
  wins: number;
  hedgeWins: number;
  stallsAborted: number;
  avgRttMs: number;
  status: "HEALTHY" | "GC_STALL" | "OVERTAKING";
}

const REGION_META: Record<string, { short: string; label: string }> = {
  "replica-us-east": { short: "us-east-1", label: "N. Virginia" },
  "replica-eu-west": { short: "eu-west-1", label: "Ireland" },
  "replica-ap-south": { short: "ap-south-1", label: "Mumbai" },
};

export function ReplicaMesh({
  replicas,
  flights,
  activeRps,
}: ReplicaMeshProps) {
  const latestHedgeWin = useMemo(
    () => flights.find((f) => f.outcome === "HEDGE_WIN") ?? null,
    [flights]
  );

  const replicaStats: ReplicaMetrics[] = useMemo(() => {
    const recentSlice = flights.slice(0, 24);

    return replicas.map((id) => {
      let wins = 0;
      let hedgeWins = 0;
      let stallsAborted = 0;
      let rttSum = 0;
      let rttCount = 0;

      for (const f of recentSlice) {
        if (f.winnerReplica === id) {
          wins += 1;
          rttSum += f.totalLatencyMs;
          rttCount += 1;
          if (f.outcome === "HEDGE_WIN") {
            hedgeWins += 1;
          }
        }
        if (f.outcome === "HEDGE_WIN" && f.primaryReplica === id) {
          stallsAborted += 1;
        }
      }

      const veryRecent = flights.slice(0, 4);
      const recentlyStalled = veryRecent.some(
        (f) => f.outcome === "HEDGE_WIN" && f.primaryReplica === id
      );
      const recentlyOvertaking = veryRecent.some(
        (f) => f.outcome === "HEDGE_WIN" && f.winnerReplica === id
      );

      const meta = REGION_META[id] ?? { short: id, label: "Replica" };

      return {
        id,
        shortName: meta.short,
        regionLabel: meta.label,
        wins,
        hedgeWins,
        stallsAborted,
        avgRttMs: rttCount > 0 ? Math.round(rttSum / rttCount) : 28,
        status: recentlyStalled
          ? "GC_STALL"
          : recentlyOvertaking
            ? "OVERTAKING"
            : "HEALTHY",
      };
    });
  }, [replicas, flights]);

  const isTrafficFlowing = activeRps > 0 || flights.length > 0;

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#111113] p-6 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-cyan-400" />
          <div>
            <h2 className="text-base font-semibold text-white">
              Live 3-Replica Mesh Topology
            </h2>
            <p className="text-xs text-zinc-400">
              Real-time primary routing paths (cyan) and speculative hedge overtakes (violet-pink)
            </p>
          </div>
        </div>

        {latestHedgeWin ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/35 bg-violet-500/15 px-3 py-1 font-mono text-[11px] text-violet-200">
            <span className="h-1.5 w-1.5 animate-ping rounded-full bg-violet-400" />
            <span>
              Last Overtake:{" "}
              <strong>
                {latestHedgeWin.primaryReplica.replace("replica-", "")}
              </strong>{" "}
              →{" "}
              <strong className="text-cyan-300">
                {latestHedgeWin.winnerReplica.replace("replica-", "")}
              </strong>{" "}
              (-{latestHedgeWin.savedMs}ms)
            </span>
          </div>
        ) : (
          <span className="font-mono text-[11px] text-zinc-500">
            All replicas nominal
          </span>
        )}
      </div>

      {/* Animated Vector Arcs Connecting Router Hub -> 3 Replicas */}
      <div className="mt-5">
        <div className="mx-auto flex max-w-xs items-center justify-center gap-2 rounded-xl border border-white/15 bg-zinc-950 px-4 py-2 font-mono text-xs shadow-lg">
          <span className="flex h-5 w-5 items-center justify-center rounded bg-white text-[10px] font-extrabold text-black">
            OT
          </span>
          <span className="font-semibold text-white">Overtake Edge Router</span>
          <span className="text-[11px] text-cyan-400">
            {activeRps > 0 ? `${activeRps} req/s` : "IDLE"}
          </span>
        </div>

        {/* SVG Cubic Bezier Vector Mesh */}
        <svg
          viewBox="0 0 900 74"
          className="h-14 w-full overflow-visible"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="overtakeArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22D3EE" />
              <stop offset="50%" stopColor="#A78BF8" />
              <stop offset="100%" stopColor="#F472B6" />
            </linearGradient>
          </defs>

          {[150, 450, 750].map((targetX, idx) => {
            const node = replicaStats[idx];
            const isOvertaking = node?.status === "OVERTAKING";
            const isStalled = node?.status === "GC_STALL";
            const d = `M 450 2 C 450 38, ${targetX} 34, ${targetX} 72`;

            return (
              <g key={targetX}>
                {/* Base Track */}
                <path
                  d={d}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="2"
                />
                {/* Animated Flow Overlay */}
                {isTrafficFlowing && (
                  <path
                    d={d}
                    fill="none"
                    stroke={
                      isOvertaking
                        ? "url(#overtakeArcGrad)"
                        : isStalled
                          ? "#FB7185"
                          : "#22D3EE"
                    }
                    strokeWidth={isOvertaking ? "3" : "2"}
                    strokeDasharray="6 6"
                    className="animate-flow-dash"
                  />
                )}
              </g>
            );
          })}
        </svg>

        {/* 3 Replica Node Cards */}
        <div className="grid gap-3 md:grid-cols-3">
          {replicaStats.map((rep) => {
            const isStall = rep.status === "GC_STALL";
            const isOvertake = rep.status === "OVERTAKING";

            return (
              <div
                key={rep.id}
                className={`rounded-xl border p-4 transition-all duration-300 ${
                  isStall
                    ? "border-rose-500/45 bg-rose-950/20 shadow-[0_0_24px_-8px_rgba(244,63,94,0.5)]"
                    : isOvertake
                      ? "border-violet-400/50 bg-violet-950/25 shadow-[0_0_24px_-8px_rgba(167,139,250,0.5)]"
                      : "border-white/[0.08] bg-black/50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Server
                      className={`h-4 w-4 ${
                        isStall
                          ? "text-rose-400"
                          : isOvertake
                            ? "text-violet-300"
                            : "text-cyan-400"
                      }`}
                    />
                    <div>
                      <p className="font-mono text-xs font-bold text-white">
                        {rep.shortName}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {rep.regionLabel}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                      isStall
                        ? "bg-rose-500/20 text-rose-300"
                        : isOvertake
                          ? "bg-violet-500/25 text-violet-200"
                          : "bg-cyan-500/15 text-cyan-300"
                    }`}
                  >
                    {isStall
                      ? "GC STALL"
                      : isOvertake
                        ? "HEDGE WIN"
                        : "NOMINAL"}
                  </span>
                </div>

                <div className="mt-3.5 flex items-center justify-between border-t border-white/[0.06] pt-2.5 font-mono text-[11px]">
                  <span className="text-zinc-400">
                    RTT: <strong className="text-zinc-200">{rep.avgRttMs}ms</strong>
                  </span>
                  <span className="text-zinc-400">
                    Wins: <strong className="text-cyan-300">{rep.wins}</strong>
                    {rep.hedgeWins > 0 && (
                      <span className="text-violet-300">
                        {" "}
                        (+{rep.hedgeWins} hedge)
                      </span>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}