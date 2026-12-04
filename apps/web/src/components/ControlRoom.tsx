"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Gauge,
  RotateCcw,
  Shield,
  Sliders,
  Zap,
} from "lucide-react";
import { ReplicaMesh } from "./ReplicaMesh";
import {
  TailLatencyChart,
  type LatencyHistoryPoint,
} from "./TailLatencyChart";
import {
  WaterfallRace,
  type FlightTelemetryEvent,
} from "./WaterfallRace";

interface TelemetryPayload {
  timestamp: number;
  instanceId: string;
  storage: "upstash-redis" | "memory-fallback";
  replicas: string[];
  latency: {
    sampleCount: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    triggerThresholdMs: number;
    targetPercentile: 90 | 95 | 99;
  };
  budget: {
    hedgeRatioPct: number;
    creditsRemaining: number;
  };
  chaos: {
    baseLatencyMs: number;
    gcStallProb: number;
    gcStallDurationMs: number;
    hedgingEnabled: boolean;
  };
  traffic: {
    rps: number;
    remainingSec: number;
  };
  flights: FlightTelemetryEvent[];
}

function getProxyUrl(): string {
  if (process.env.NEXT_PUBLIC_PROXY_URL) return process.env.NEXT_PUBLIC_PROXY_URL;
  if (typeof window !== "undefined" && window.location.port === "3000") {
    return "http://localhost:4000";
  }
  return "";
}

function sliderFillStyle(value: number, min: number, max: number, color: string) {
  const pct = ((value - min) / (max - min)) * 100;
  return {
    background: `linear-gradient(to right, ${color} 0%, ${color} ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`,
  };
}

export function ControlRoom() {
  const [connected, setConnected] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  const [history, setHistory] = useState<LatencyHistoryPoint[]>([]);
  const [flights, setFlights] = useState<FlightTelemetryEvent[]>([]);
  const [bufferedFlights, setBufferedFlights] = useState<FlightTelemetryEvent[]>(
    []
  );
  const [frozen, setFrozen] = useState(false);
  const frozenRef = useRef(false);

  const [rpsInput, setRpsInput] = useState(0);
  const [gcProbPct, setGcProbPct] = useState(12);
  const [hedgeRatioPct, setHedgeRatioPct] = useState(15);
  const [hedgingEnabled, setHedgingEnabled] = useState(true);
  const [percentile, setPercentile] = useState<90 | 95 | 99>(95);
  const seenIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    frozenRef.current = frozen;
  }, [frozen]);

  useEffect(() => {
    const source = new EventSource(`${getProxyUrl()}/events`);

    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);

    source.addEventListener("telemetry", (raw) => {
      setConnected(true);
      const data: TelemetryPayload = JSON.parse(raw.data);
      setTelemetry(data);

      setHistory((prev) => [
        ...prev.slice(-59),
        {
          timestamp: data.timestamp,
          p50Ms: data.latency.p50Ms,
          p95Ms: data.latency.p95Ms,
          p99Ms: data.latency.p99Ms,
          triggerThresholdMs: data.latency.triggerThresholdMs,
          hedgingEnabled: data.chaos.hedgingEnabled,
          gcStallActive: data.chaos.gcStallProb > 0.05,
        },
      ]);

      if (data.flights.length > 0) {
        const unseen = data.flights.filter((f) => !seenIds.current.has(f.id));
        if (unseen.length > 0) {
          unseen.forEach((f) => seenIds.current.add(f.id));
          if (seenIds.current.size > 500) {
            seenIds.current.clear();
          }
          const ordered = [...unseen].reverse();
          if (frozenRef.current) {
            setBufferedFlights((prev) => [...ordered, ...prev].slice(0, 60));
          } else {
            setFlights((prev) => [...ordered, ...prev].slice(0, 40));
          }
        }
      }
    });

    return () => source.close();
  }, []);

  function handleToggleFreeze() {
    if (frozen) {
      setFlights((prev) => [...bufferedFlights, ...prev].slice(0, 40));
      setBufferedFlights([]);
      setFrozen(false);
    } else {
      setFrozen(true);
    }
  }

  const flightSummary = useMemo(() => {
    let hedgeWins = 0;
    let totalSavedMs = 0;
    for (const f of flights) {
      if (f.outcome === "HEDGE_WIN") {
        hedgeWins += 1;
        totalSavedMs += f.savedMs;
      }
    }
    return { hedgeWins, totalSavedMs };
  }, [flights]);

  async function patchChaos(payload: Record<string, unknown>) {
    await fetch(`${getProxyUrl()}/admin/chaos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  async function updateTraffic(rps: number, durationSec = 45) {
    setRpsInput(rps);
    await fetch(`${getProxyUrl()}/admin/traffic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rps, durationSec }),
    });
  }

  async function runGcStormPreset() {
    setHedgingEnabled(true);
    setGcProbPct(25);
    setHedgeRatioPct(25);
    await patchChaos({
      hedgingEnabled: true,
      gcStallProb: 0.25,
      gcStallDurationMs: 440,
      hedgeRatioPct: 25,
    });
    await updateTraffic(60, 25);
  }

  async function runUnhedgedBaselinePreset() {
    setHedgingEnabled(false);
    setGcProbPct(25);
    await patchChaos({
      hedgingEnabled: false,
      gcStallProb: 0.25,
      gcStallDurationMs: 440,
    });
    await updateTraffic(60, 25);
  }

  async function resetAll() {
    setRpsInput(0);
    setGcProbPct(12);
    setHedgeRatioPct(15);
    setHedgingEnabled(true);
    setPercentile(95);
    setFrozen(false);
    setBufferedFlights([]);
    setFlights([]);
    setHistory([]);
    seenIds.current.clear();
    await fetch(`${getProxyUrl()}/admin/reset`, { method: "POST" });
  }

  const p50 = telemetry?.latency.p50Ms ?? 28;
  const p95 = telemetry?.latency.p95Ms ?? 42;
  const p99 = telemetry?.latency.p99Ms ?? 68;
  const thresholdMs = telemetry?.latency.triggerThresholdMs ?? 55;
  const credits = telemetry?.budget.creditsRemaining ?? 15.0;
  const replicas = telemetry?.replicas ?? [
    "replica-us-east",
    "replica-eu-west",
    "replica-ap-south",
  ];

  return (
    <div className="wind-tunnel-grid min-h-screen">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-10 tabular-nums sm:px-6 lg:px-8">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-cyan-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "animate-pulse bg-cyan-400" : "bg-rose-400"
                }`}
              />
              <span>
                {connected ? "Live SSE Flight Telemetry" : "Router Offline"}
              </span>
            </div>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
              Speculative Race Control Room.
            </h1>
            <p className="mt-1 text-sm text-zinc-400">
              Inject replica GC pauses and toggle hedged requests to watch p99 tail latency collapse in real time.
            </p>
          </div>

          <div className="flex items-center gap-2.5 font-mono text-xs">
            <span className="rounded-xl border border-white/10 bg-[#111113] px-3 py-1.5 text-zinc-300">
              {telemetry?.instanceId ?? "overtake-4000"}
            </span>
            <span className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-1.5 text-cyan-300">
              {telemetry?.storage ?? "connecting..."}
            </span>
          </div>
        </div>

        {/* Top KPI Cards */}
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#111113] p-5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Tail p99 Latency</span>
              <Zap className="h-4 w-4 text-pink-400" />
            </div>
            <div
              className={`mt-2.5 font-mono text-3xl font-bold ${
                p99 > 200 ? "text-rose-400" : "text-pink-400"
              }`}
            >
              {p99}{" "}
              <span className="text-xs font-normal text-zinc-500">ms</span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              p50: {p50} ms · p95: {p95} ms
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#111113] p-5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Hedge Trigger (p{percentile})</span>
              <Gauge className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2.5 font-mono text-3xl font-bold text-amber-400">
              {thresholdMs}{" "}
              <span className="text-xs font-normal text-zinc-500">ms</span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              Mode: {hedgingEnabled ? "HEDGING ACTIVE" : "UNHEDGED FIFO"}
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#111113] p-5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Hedged Overtakes</span>
              <Activity className="h-4 w-4 text-violet-400" />
            </div>
            <div className="mt-2.5 font-mono text-3xl font-bold text-violet-400">
              {flightSummary.hedgeWins}{" "}
              <span className="text-xs font-normal text-zinc-500">wins</span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              Est. tail saved: {(flightSummary.totalSavedMs / 1000).toFixed(2)}s
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#111113] p-5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Lua Hedge Budget</span>
              <Shield className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="mt-2.5 font-mono text-3xl font-bold text-cyan-400">
              {credits.toFixed(1)}{" "}
              <span className="text-xs font-normal text-zinc-500">credits</span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              Max overhead cap: {hedgeRatioPct}%
            </p>
          </div>
        </section>

        {/* Live 3-Replica Mesh Topology */}
        <ReplicaMesh
          replicas={replicas}
          flights={flights}
          activeRps={telemetry?.traffic.rps ?? rpsInput}
        />

        {/* Chaos & Hedging Controls */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111113] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-cyan-400" />
              <div>
                <h2 className="text-base font-semibold text-white">
                  Replica Faults &amp; Hedging Policy
                </h2>
                <p className="text-xs text-zinc-400">
                  Compare unhedged tail latency vs. speculative p95 racing
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => {
                  const next = !hedgingEnabled;
                  setHedgingEnabled(next);
                  void patchChaos({ hedgingEnabled: next });
                }}
                className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  hedgingEnabled
                    ? "bg-cyan-400 text-black hover:bg-cyan-300"
                    : "border border-rose-400/40 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                }`}
              >
                {hedgingEnabled ? "Hedging: ON" : "Hedging: OFF"}
              </button>

              <button
                onClick={runGcStormPreset}
                className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
              >
                GC Storm (25% Stalls)
              </button>

              <button
                onClick={runUnhedgedBaselinePreset}
                className="rounded-xl border border-violet-400/30 bg-violet-500/15 px-4 py-2 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25"
              >
                Unhedged Baseline
              </button>

              <button
                onClick={resetAll}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-6 md:grid-cols-4">
            <div>
              <div className="mb-2.5 flex justify-between text-xs">
                <span className="font-medium text-zinc-300">Traffic Rate</span>
                <span className="font-mono font-semibold text-cyan-400">
                  {rpsInput} req/s
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={150}
                step={10}
                value={rpsInput}
                style={sliderFillStyle(rpsInput, 0, 150, "#22D3EE")}
                onChange={(e) => void updateTraffic(Number(e.target.value))}
                className="detent-slider w-full"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-zinc-600">
                <span>0</span>
                <span>75</span>
                <span>150</span>
              </div>
            </div>

            <div>
              <div className="mb-2.5 flex justify-between text-xs">
                <span className="font-medium text-zinc-300">
                  Replica GC Stall Prob
                </span>
                <span className="font-mono font-semibold text-pink-400">
                  {gcProbPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={50}
                step={5}
                value={gcProbPct}
                style={sliderFillStyle(gcProbPct, 0, 50, "#F472B6")}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setGcProbPct(val);
                  void patchChaos({ gcStallProb: val / 100 });
                }}
                className="detent-slider w-full"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-zinc-600">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
              </div>
            </div>

            <div>
              <div className="mb-2.5 flex justify-between text-xs">
                <span className="font-medium text-zinc-300">
                  Hedge Amplification Cap
                </span>
                <span className="font-mono font-semibold text-violet-400">
                  {hedgeRatioPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={35}
                step={5}
                value={hedgeRatioPct}
                style={sliderFillStyle(hedgeRatioPct, 0, 35, "#A78BFA")}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setHedgeRatioPct(val);
                  void patchChaos({ hedgeRatioPct: val });
                }}
                className="detent-slider w-full"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-zinc-600">
                <span>0%</span>
                <span>15%</span>
                <span>35%</span>
              </div>
            </div>

            <div>
              <div className="mb-2.5 flex justify-between text-xs">
                <span className="font-medium text-zinc-300">
                  Trigger Percentile
                </span>
                <span className="font-mono font-semibold text-amber-400">
                  p{percentile}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {([90, 95, 99] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => {
                      setPercentile(p);
                      void patchChaos({ targetPercentile: p });
                    }}
                    className={`rounded-lg py-1.5 font-mono text-xs font-semibold transition ${
                      percentile === p
                        ? "bg-amber-400 text-black"
                        : "bg-zinc-900 text-zinc-400 hover:text-white"
                    }`}
                  >
                    p{p}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Main Photon-Trail Waterfall Race Visualization */}
        <WaterfallRace
          flights={flights}
          frozen={frozen}
          bufferedCount={bufferedFlights.length}
          onToggleFreeze={handleToggleFreeze}
        />

        {/* Tail Latency Compression Chart */}
        <TailLatencyChart history={history} />
      </div>
    </div>
  );
}