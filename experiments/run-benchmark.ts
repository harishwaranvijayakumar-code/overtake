import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BENCH_PORT = 4099;
const BASE_URL = `http://127.0.0.1:${BENCH_PORT}`;
const CONCURRENCY = 24;
const DURATION_MS = 5000;
const GC_STALL_PROB = 0.05; // 5% replica GC pauses -> 0.25% dual-stall (< p99)
const GC_STALL_DURATION_MS = 420;

interface PhaseMetrics {
  mode: string;
  totalRequests: number;
  hedgedRequests: number;
  hedgeWins: number;
  amplificationPct: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Math.round(sorted[idx]);
}

async function waitForServer(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for Overtake server at ${url}`);
}

async function runPhase(
  label: string,
  endpointPath: string
): Promise<PhaseMetrics> {
  const latencies: number[] = [];
  let hedgedRequests = 0;
  let hedgeWins = 0;
  const endTime = Date.now() + DURATION_MS;

  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (Date.now() < endTime) {
      const t0 = performance.now();
      const res = await fetch(`${BASE_URL}${endpointPath}`);
      await res.arrayBuffer();
      const rtt = performance.now() - t0;
      latencies.push(rtt);

      if (res.headers.get("X-Overtake-Hedged") === "true") {
        hedgedRequests += 1;
      }
      if (res.headers.get("X-Overtake-Outcome") === "HEDGE_WIN") {
        hedgeWins += 1;
      }
    }
  });

  await Promise.all(workers);

  const sorted = [...latencies].sort((a, b) => a - b);
  const totalRequests = sorted.length;

  return {
    mode: label,
    totalRequests,
    hedgedRequests,
    hedgeWins,
    amplificationPct:
      totalRequests > 0
        ? Number(((hedgedRequests / totalRequests) * 100).toFixed(1))
        : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
  };
}

async function configureChaos(): Promise<void> {
  await fetch(`${BASE_URL}/admin/reset`, { method: "POST" });
  await fetch(`${BASE_URL}/admin/chaos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      baseLatencyMs: 25,
      gcStallProb: GC_STALL_PROB,
      gcStallDurationMs: GC_STALL_DURATION_MS,
      hedgingEnabled: true,
      targetPercentile: 95,
      hedgeRatioPct: 15,
    }),
  });
}

async function main() {
  const proxyEntry = resolve("apps/proxy/src/index.ts");
  const serverProc = spawn(process.execPath, ["--import", "tsx", proxyEntry], {
    env: {
      ...process.env,
      PORT: String(BENCH_PORT),
      INSTANCE_ID: "overtake-bench",
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
    },
    stdio: "ignore",
  });

  try {
    await waitForServer(BASE_URL);
    await configureChaos();

    const stallPct = Math.round(GC_STALL_PROB * 100);
    console.log(
      `\nRunning Phase A: Unhedged Baseline (${CONCURRENCY} workers, 5s, ${stallPct}% GC stalls)...`
    );
    const baseline = await runPhase("Unhedged Baseline", "/unhedged/orders");

    await configureChaos();

    console.log(
      `Running Phase B: Overtake Speculative Hedging (${CONCURRENCY} workers, 5s, ${stallPct}% GC stalls)...\n`
    );
    const hedged = await runPhase("Overtake Hedged", "/api/orders");

    console.log(
      `=== TAIL-LATENCY BENCHMARK (${CONCURRENCY} Concurrent Workers · ${stallPct}% Replica GC Stalls @ ${GC_STALL_DURATION_MS}ms) ===\n`
    );
    console.table([baseline, hedged]);

    const p99DropPct = Math.round(
      ((baseline.p99Ms - hedged.p99Ms) / Math.max(1, baseline.p99Ms)) * 100
    );
    console.log(
      `Summary: p99 tail latency reduced by ${p99DropPct}% (${baseline.p99Ms}ms -> ${hedged.p99Ms}ms) with ${hedged.amplificationPct}% extra replica load.`
    );

    const outPath = resolve("experiments/results.json");
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          config: {
            concurrency: CONCURRENCY,
            durationMs: DURATION_MS,
            gcStallProb: GC_STALL_PROB,
            gcStallDurationMs: GC_STALL_DURATION_MS,
          },
          baseline,
          hedged,
          p99ReductionPct: p99DropPct,
        },
        null,
        2
      )
    );
    console.log(`Saved structured report to experiments/results.json\n`);
  } finally {
    serverProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});