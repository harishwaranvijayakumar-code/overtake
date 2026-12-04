"use client";

import { useEffect, useRef, useState } from "react";
import { Play, RotateCcw, ShieldCheck, Zap } from "lucide-react";

function getProxyUrl(): string {
  if (process.env.NEXT_PUBLIC_PROXY_URL) return process.env.NEXT_PUBLIC_PROXY_URL;
  if (typeof window !== "undefined" && window.location.port === "3000") {
    return "http://localhost:4000";
  }
  return "";
}

interface TelemetrySummary {
  connected: boolean;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  thresholdMs: number;
  creditsRemaining: number;
  storage: string;
}

export function HeroFlightCard() {
  const [stats, setStats] = useState<TelemetrySummary>({
    connected: false,
    p50Ms: 28,
    p95Ms: 42,
    p99Ms: 68,
    thresholdMs: 55,
    creditsRemaining: 15.0,
    storage: "memory-fallback",
  });

  // Interactive client-side flight race simulator (0 -> 100 timeline progress)
  const [simProgress, setSimProgress] = useState<number>(100);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const source = new EventSource(`${getProxyUrl()}/events`);
    source.onopen = () => setStats((prev) => ({ ...prev, connected: true }));
    source.onerror = () => setStats((prev) => ({ ...prev, connected: false }));

    source.addEventListener("telemetry", (raw) => {
      const data = JSON.parse(raw.data);
      setStats({
        connected: true,
        p50Ms: data.latency?.p50Ms ?? 28,
        p95Ms: data.latency?.p95Ms ?? 42,
        p99Ms: data.latency?.p99Ms ?? 68,
        thresholdMs: data.latency?.triggerThresholdMs ?? 55,
        creditsRemaining: data.budget?.creditsRemaining ?? 15.0,
        storage: data.storage ?? "memory-fallback",
      });
    });

    return () => {
      source.close();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  function runMiniSimulation() {
    if (isSimulating) return;
    setIsSimulating(true);
    setSimProgress(0);
    const start = performance.now();
    const duration = 1400; // 1.4s smooth slow-motion replay of an 86ms race

    const step = (now: number) => {
      const pct = Math.min(100, ((now - start) / duration) * 100);
      setSimProgress(pct);
      if (pct < 100) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        setIsSimulating(false);
      }
    };

    rafRef.current = requestAnimationFrame(step);
  }

  // Trigger sits at 52% of the mini-card timeline; race finishes at 86%
  const triggerMarkPct = 52;
  const finishMarkPct = 86;
  const primaryWidth = Math.min(finishMarkPct, simProgress * 0.86);
  const hedgeStarted = simProgress >= triggerMarkPct;
  const hedgeFinished = simProgress >= 100;
  const hedgeWidth = hedgeStarted
    ? Math.min(
        finishMarkPct - triggerMarkPct,
        ((simProgress - triggerMarkPct) / (100 - triggerMarkPct)) *
          (finishMarkPct - triggerMarkPct)
      )
    : 0;

  return (
    <div className="relative mx-auto w-full max-w-md py-6 tabular-nums lg:mx-0">
      <div className="pointer-events-none absolute -inset-4 rounded-full bg-gradient-to-tr from-cyan-500/20 via-violet-500/20 to-pink-500/20 blur-3xl" />

      {/* Top floating badge */}
      <div className="absolute -top-1 right-0 z-20 rounded-2xl border border-white/15 bg-zinc-900/90 px-4 py-3 shadow-2xl backdrop-blur-xl sm:-right-4">
        <p className="text-[11px] font-medium text-zinc-400">
          Dynamic Hedge Trigger
        </p>
        <div className="mt-1 flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              stats.connected ? "animate-pulse bg-cyan-400" : "bg-violet-400"
            }`}
          />
          <span className="font-mono text-xs font-semibold text-white">
            p95 threshold: {stats.thresholdMs} ms
          </span>
        </div>
      </div>

      {/* High-contrast light editorial card */}
      <div className="relative z-10 -rotate-2 rounded-3xl border border-black/10 bg-[#F8F8F6] p-6 text-zinc-950 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.9)] transition-transform duration-300 hover:rotate-0 sm:p-7">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-950 font-mono text-sm font-bold text-cyan-300">
              OT
            </div>
            <div>
              <h3 className="text-base font-bold tracking-tight text-zinc-950">
                Speculative Flight Race
              </h3>
              <p className="text-xs text-zinc-500">
                GET /api/orders · 3-Replica Mesh
              </p>
            </div>
          </div>

          <button
            onClick={runMiniSimulation}
            disabled={isSimulating}
            className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-3 py-1.5 font-mono text-[11px] font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-60"
          >
            {isSimulating ? (
              <>
                <RotateCcw className="h-3 w-3 animate-spin text-cyan-400" />
                <span>RACING</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3 fill-cyan-400 text-cyan-400" />
                <span>Simulate Stall</span>
              </>
            )}
          </button>
        </div>

        {/* Interactive Dual-Track Race Box */}
        <div className="mt-6 space-y-4 rounded-2xl border border-zinc-200/90 bg-white p-4 shadow-inner">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-500">
            <span>0 ms</span>
            <span className="font-semibold text-amber-600">
              p95 trigger ({stats.thresholdMs}ms)
            </span>
            <span>100 ms</span>
          </div>

          {/* Track 1: Primary Stalled */}
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-mono font-semibold text-zinc-800">
                1. replica-us-east (Primary)
              </span>
              <span
                className={`font-mono text-[11px] font-semibold ${
                  hedgeFinished
                    ? "text-rose-600"
                    : hedgeStarted
                      ? "text-amber-600"
                      : "text-cyan-700"
                }`}
              >
                {hedgeFinished
                  ? "GC STALL · ABORTED"
                  : hedgeStarted
                    ? "STALLING (>p95)"
                    : "IN FLIGHT"}
              </span>
            </div>
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-100">
              <div
                className={`h-full rounded-full transition-colors ${
                  hedgeStarted ? "bg-rose-400" : "bg-cyan-500"
                }`}
                style={{ width: `${primaryWidth}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-amber-500"
                style={{ left: `${triggerMarkPct}%` }}
              />
            </div>
          </div>

          {/* Track 2: Hedged Backup Overtake */}
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-mono font-semibold text-zinc-900">
                2. replica-eu-west (Hedged)
              </span>
              <span className="font-mono text-[11px] font-bold text-cyan-700">
                {hedgeFinished
                  ? "200 OK · 86 ms (-362ms)"
                  : hedgeStarted
                    ? "OVERTAKING..."
                    : "STANDBY"}
              </span>
            </div>
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-100">
              {hedgeStarted && (
                <div
                  className="absolute top-0 bottom-0 rounded-full bg-gradient-to-r from-cyan-500 via-violet-600 to-pink-500 shadow-[0_0_8px_rgba(139,92,246,0.6)]"
                  style={{
                    left: `${triggerMarkPct}%`,
                    width: `${hedgeWidth}%`,
                  }}
                />
              )}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-amber-500"
                style={{ left: `${triggerMarkPct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-zinc-200/80 pt-4">
          <div className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-600">
            <Zap className="h-3.5 w-3.5 text-cyan-600" />
            <span>
              p50 {stats.p50Ms}ms · p99 {stats.p99Ms}ms
            </span>
          </div>
          <span className="rounded-full bg-cyan-500/15 px-3 py-1 font-mono text-[11px] font-semibold text-cyan-800">
            {stats.storage}
          </span>
        </div>
      </div>

      {/* Bottom floating badge */}
      <div className="absolute -bottom-2 left-0 z-20 rounded-2xl border border-white/15 bg-zinc-900/95 px-4 py-3 shadow-2xl backdrop-blur-xl sm:-left-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-violet-400" />
          <div>
            <p className="text-[11px] text-zinc-400">Lua Amplification Cap</p>
            <p className="font-mono text-xs font-semibold text-white">
              {stats.creditsRemaining.toFixed(1)} hedge credits ready
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}