import "dotenv/config";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  checkStorageHealth,
  getHedgeRatioPct,
  getStorageMode,
  recordPrimaryCredit,
  resetHedgeBudget,
  setHedgeRatioPct,
  tryConsumeHedgeBudget,
} from "./budget.js";
import { executeHedgedRequest, type FlightOutcome } from "./hedger.js";
import { LatencyTracker } from "./tracker.js";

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

const app = new Hono();
const port = Number(process.env.PORT ?? 4000);
const instanceId = process.env.INSTANCE_ID ?? `overtake-${port}`;

const REPLICAS = ["replica-us-east", "replica-eu-west", "replica-ap-south"];
let rrCursor = 0;
let latestCredits = 15.0;

app.use(
  "*",
  cors({
    origin: "*",
    exposeHeaders: [
      "X-Overtake-Outcome",
      "X-Overtake-Winner",
      "X-Overtake-Hedged",
      "X-Overtake-Threshold-Ms",
    ],
  })
);

const tracker = new LatencyTracker({
  maxSamples: 200,
  minThresholdMs: 35,
  maxThresholdMs: 120,
  targetPercentile: 95,
});

const chaosState = {
  baseLatencyMs: 28,
  gcStallProb: 0.12, // 12% of replica calls hit a JVM/Go GC pause
  gcStallDurationMs: 420,
  hedgingEnabled: true,
};

const trafficState = {
  rps: 0,
  expiresAt: 0,
};

const TRAFFIC_ROUTES = [
  "/api/orders",
  "/api/pricing",
  "/api/inventory",
  "/api/session",
];

const recentFlights: FlightTelemetryEvent[] = [];

function pushFlight(event: FlightTelemetryEvent): void {
  recentFlights.push(event);
  if (recentFlights.length > 100) {
    recentFlights.shift();
  }
}

function queryReplica(
  replicaId: string,
  path: string,
  signal: AbortSignal
): Promise<{
  status: number;
  data: Record<string, unknown>;
  replicaId: string;
  stalled: boolean;
}> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    const jitter = 0.85 + Math.random() * 0.3;
    const isStalled = Math.random() < chaosState.gcStallProb;
    const delayMs = Math.round(
      chaosState.baseLatencyMs * jitter +
        (isStalled ? chaosState.gcStallDurationMs : 0)
    );

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve({
        status: 200,
        replicaId,
        stalled: isStalled,
        data: {
          ok: true,
          replicaId,
          path,
          simulatedDelayMs: delayMs,
          gcStall: isStalled,
        },
      });
    }, delayMs);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const trafficInterval = setInterval(() => {
  if (trafficState.rps <= 0) return;
  if (Date.now() > trafficState.expiresAt) {
    trafficState.rps = 0;
    return;
  }

  const batchCount = Math.max(1, Math.round(trafficState.rps / 10));
  for (let i = 0; i < batchCount; i++) {
    const route =
      TRAFFIC_ROUTES[Math.floor(Math.random() * TRAFFIC_ROUTES.length)];
    void app.fetch(new Request(`http://localhost:${port}${route}`));
  }
}, 100);

// 1. Liveness check
app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "overtake-router",
    instanceId,
    storage: getStorageMode(),
    replicas: REPLICAS,
    latency: tracker.getSnapshot(),
    budget: {
      hedgeRatioPct: getHedgeRatioPct(),
      creditsRemaining: latestCredits,
    },
    chaos: chaosState,
    traffic: {
      rps: trafficState.rps,
      remainingSec:
        trafficState.rps > 0
          ? Math.max(0, Math.ceil((trafficState.expiresAt - Date.now()) / 1000))
          : 0,
    },
  });
});

// 2. Readiness check
app.get("/ready", async (c) => {
  const storage = await checkStorageHealth();
  if (!storage.ok) {
    return c.json(
      { status: "unavailable", service: "overtake-router", instanceId, storage },
      503
    );
  }
  return c.json({
    status: "ready",
    service: "overtake-router",
    instanceId,
    storage,
  });
});

// 3. Chaos & router config controls
app.post("/admin/chaos", async (c) => {
  const body = await c.req.json<{
    baseLatencyMs?: number;
    gcStallProb?: number;
    gcStallDurationMs?: number;
    hedgingEnabled?: boolean;
    targetPercentile?: 90 | 95 | 99;
    hedgeRatioPct?: number;
  }>();

  if (typeof body.baseLatencyMs === "number") {
    chaosState.baseLatencyMs = Math.max(5, Math.min(500, body.baseLatencyMs));
  }
  if (typeof body.gcStallProb === "number") {
    chaosState.gcStallProb = Math.max(0, Math.min(0.8, body.gcStallProb));
  }
  if (typeof body.gcStallDurationMs === "number") {
    chaosState.gcStallDurationMs = Math.max(
      100,
      Math.min(2000, body.gcStallDurationMs)
    );
  }
  if (typeof body.hedgingEnabled === "boolean") {
    chaosState.hedgingEnabled = body.hedgingEnabled;
  }
  if (
    body.targetPercentile === 90 ||
    body.targetPercentile === 95 ||
    body.targetPercentile === 99
  ) {
    tracker.setTargetPercentile(body.targetPercentile);
  }
  if (typeof body.hedgeRatioPct === "number") {
    setHedgeRatioPct(body.hedgeRatioPct);
  }

  return c.json({
    ok: true,
    chaos: chaosState,
    latency: tracker.getSnapshot(),
    hedgeRatioPct: getHedgeRatioPct(),
  });
});

// 4. Built-in traffic generator
app.post("/admin/traffic", async (c) => {
  const body = await c.req.json<{ rps?: number; durationSec?: number }>();
  if (typeof body.rps === "number") {
    trafficState.rps = Math.max(0, Math.min(200, Math.round(body.rps)));
    const durationSec = Math.max(5, Math.min(60, body.durationSec ?? 45));
    trafficState.expiresAt =
      trafficState.rps > 0 ? Date.now() + durationSec * 1000 : 0;
  }
  return c.json({
    ok: true,
    traffic: {
      rps: trafficState.rps,
      remainingSec:
        trafficState.rps > 0
          ? Math.max(0, Math.ceil((trafficState.expiresAt - Date.now()) / 1000))
          : 0,
    },
  });
});

// 5. Reset router state
app.post("/admin/reset", async (c) => {
  trafficState.rps = 0;
  trafficState.expiresAt = 0;
  chaosState.baseLatencyMs = 28;
  chaosState.gcStallProb = 0.12;
  chaosState.gcStallDurationMs = 420;
  chaosState.hedgingEnabled = true;
  tracker.setTargetPercentile(95);
  tracker.reset();
  setHedgeRatioPct(15);
  await resetHedgeBudget();
  latestCredits = 15.0;
  recentFlights.length = 0;
  return c.json({ ok: true, instanceId });
});

// 6. Direct unhedged replica endpoint (used by baseline benchmark)
app.all("/unhedged/*", async (c) => {
  const primaryIndex = rrCursor++;
  const replicaId = REPLICAS[primaryIndex % REPLICAS.length];
  const controller = new AbortController();
  const res = await queryReplica(
    replicaId,
    c.req.path.replace("/unhedged", ""),
    controller.signal
  );
  return c.json(res.data, res.status as ContentfulStatusCode);
});

// 7. Speculative Hedged Router endpoint
app.all("/api/*", async (c) => {
  const path = c.req.path;
  const primaryIndex = rrCursor++;
  const triggerThresholdMs = tracker.getTriggerThresholdMs();

  latestCredits = await recordPrimaryCredit();

  const flight = await executeHedgedRequest({
    replicas: REPLICAS,
    primaryIndex,
    triggerThresholdMs,
    hedgingEnabled: chaosState.hedgingEnabled,
    tryConsumeBudget: async () => {
      const result = await tryConsumeHedgeBudget();
      latestCredits = result.creditsRemaining;
      return result.allowed;
    },
    executor: (replicaId, signal) => queryReplica(replicaId, path, signal),
  });

  tracker.record(flight.totalLatencyMs);

  pushFlight({
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    instanceId,
    path,
    outcome: flight.outcome,
    primaryReplica: flight.primaryReplica,
    hedgeReplica: flight.hedgeReplica,
    winnerReplica: flight.winnerReplica,
    hedged: flight.hedged,
    triggerThresholdMs: flight.triggerThresholdMs,
    hedgeStartMs: flight.hedgeStartMs,
    primaryDurationMs: flight.primaryDurationMs,
    hedgeDurationMs: flight.hedgeDurationMs,
    totalLatencyMs: flight.totalLatencyMs,
    savedMs: flight.savedMs,
    creditsRemaining: latestCredits,
  });

  c.header("X-Overtake-Outcome", flight.outcome);
  c.header("X-Overtake-Winner", flight.winnerReplica);
  c.header("X-Overtake-Hedged", String(flight.hedged));
  c.header("X-Overtake-Threshold-Ms", String(flight.triggerThresholdMs));

  return c.json(
    {
      ...flight.data,
      overtake: {
        instanceId,
        outcome: flight.outcome,
        winnerReplica: flight.winnerReplica,
        primaryReplica: flight.primaryReplica,
        hedgeReplica: flight.hedgeReplica,
        triggerThresholdMs: flight.triggerThresholdMs,
        totalLatencyMs: flight.totalLatencyMs,
        savedMs: flight.savedMs,
      },
    },
    flight.status as ContentfulStatusCode
  );
});

// 8. Server-Sent Events telemetry stream
app.get("/events", (c) => {
  return streamSSE(c, async (stream) => {
    let lastSentTimestamp = 0;

    while (true) {
      const freshFlights = recentFlights.filter(
        (f) => f.timestamp > lastSentTimestamp
      );
      if (freshFlights.length > 0) {
        lastSentTimestamp = freshFlights[freshFlights.length - 1].timestamp;
      }

      await stream.writeSSE({
        event: "telemetry",
        data: JSON.stringify({
          timestamp: Date.now(),
          instanceId,
          storage: getStorageMode(),
          replicas: REPLICAS,
          latency: tracker.getSnapshot(),
          budget: {
            hedgeRatioPct: getHedgeRatioPct(),
            creditsRemaining: latestCredits,
          },
          chaos: chaosState,
          traffic: {
            rps: trafficState.rps,
            remainingSec:
              trafficState.rps > 0
                ? Math.max(
                    0,
                    Math.ceil((trafficState.expiresAt - Date.now()) / 1000)
                  )
                : 0,
          },
          flights: freshFlights.slice(-25),
        }),
      });

      await stream.sleep(250);
    }
  });
});

// 9. Serve compiled Next.js static UI when built
const webOutDir = relative(
  process.cwd(),
  fileURLToPath(new URL("../../web/out", import.meta.url))
);
app.use("/*", serveStatic({ root: webOutDir }));

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    `Overtake [${instanceId}] listening on http://localhost:${info.port} (${getStorageMode()})`
  );
});

process.on("SIGINT", () => {
  clearInterval(trafficInterval);
  server.close();
  process.exit(0);
});