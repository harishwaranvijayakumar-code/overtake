export type FlightOutcome =
  | "PRIMARY_WIN"
  | "HEDGE_WIN"
  | "PRIMARY_LATE_WIN"
  | "BUDGET_SKIPPED";

export interface ReplicaResponse<T = unknown> {
  status: number;
  data: T;
  replicaId: string;
  stalled: boolean;
}

export type ReplicaExecutor<T = unknown> = (
  replicaId: string,
  signal: AbortSignal
) => Promise<ReplicaResponse<T>>;

export interface HedgeFlightResult<T = unknown> {
  outcome: FlightOutcome;
  winnerReplica: string;
  primaryReplica: string;
  hedgeReplica: string | null;
  hedged: boolean;
  triggerThresholdMs: number;
  hedgeStartMs: number | null;
  primaryDurationMs: number;
  hedgeDurationMs: number | null;
  totalLatencyMs: number;
  savedMs: number;
  status: number;
  data: T;
}

export async function executeHedgedRequest<T = unknown>(options: {
  replicas: string[];
  primaryIndex: number;
  triggerThresholdMs: number;
  hedgingEnabled: boolean;
  tryConsumeBudget: () => Promise<boolean>;
  executor: ReplicaExecutor<T>;
}): Promise<HedgeFlightResult<T>> {
  const {
    replicas,
    primaryIndex,
    triggerThresholdMs,
    hedgingEnabled,
    tryConsumeBudget,
    executor,
  } = options;

  const primaryReplica = replicas[primaryIndex % replicas.length];
  const backupReplica = replicas[(primaryIndex + 1) % replicas.length];

  const t0 = performance.now();
  const primaryController = new AbortController();
  const hedgeController = new AbortController();

  let hedgeFired = false;
  let budgetSkipped = false;
  let hedgeStartMs: number | null = null;
  let hedgeDurationMs: number | null = null;
  let primaryDurationMs = 0;
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

  const primaryPromise = executor(primaryReplica, primaryController.signal).then(
    (res) => {
      primaryDurationMs = Math.max(1, Math.round(performance.now() - t0));
      return { leg: "PRIMARY" as const, res };
    }
  );

  // Prevent unhandled rejection when primary is aborted after hedge wins
  primaryPromise.catch(() => {});

  const hedgeRacePromise = new Promise<{
    leg: "HEDGE";
    res: ReplicaResponse<T>;
  }>((resolve, reject) => {
    if (!hedgingEnabled || replicas.length < 2) {
      return; // Remains pending; primaryPromise resolves first
    }

    hedgeTimer = setTimeout(async () => {
      const allowed = await tryConsumeBudget();
      if (!allowed) {
        budgetSkipped = true;
        return; // Budget exhausted; let primary finish naturally
      }

      hedgeFired = true;
      const hStart = performance.now();
      hedgeStartMs = Math.max(1, Math.round(hStart - t0));

      executor(backupReplica, hedgeController.signal)
        .then((res) => {
          hedgeDurationMs = Math.max(1, Math.round(performance.now() - hStart));
          resolve({ leg: "HEDGE", res });
        })
        .catch(reject);
    }, triggerThresholdMs);
  });

  hedgeRacePromise.catch(() => {});

  try {
    const winner = await Promise.race([primaryPromise, hedgeRacePromise]);
    if (hedgeTimer) clearTimeout(hedgeTimer);

    const totalLatencyMs = Math.max(1, Math.round(performance.now() - t0));

    if (winner.leg === "PRIMARY") {
      if (hedgeFired) {
        hedgeController.abort();
      }
      return {
        outcome: hedgeFired
          ? "PRIMARY_LATE_WIN"
          : budgetSkipped
            ? "BUDGET_SKIPPED"
            : "PRIMARY_WIN",
        winnerReplica: primaryReplica,
        primaryReplica,
        hedgeReplica: hedgeFired ? backupReplica : null,
        hedged: hedgeFired,
        triggerThresholdMs,
        hedgeStartMs,
        primaryDurationMs: totalLatencyMs,
        hedgeDurationMs: hedgeFired ? totalLatencyMs - (hedgeStartMs ?? 0) : null,
        totalLatencyMs,
        savedMs: 0,
        status: winner.res.status,
        data: winner.res.data,
      };
    }

    // Hedge leg finished first — abort the stalled primary flight
    primaryController.abort();
    const estimatedStallMs = Math.max(totalLatencyMs + 120, triggerThresholdMs * 3);

    return {
      outcome: "HEDGE_WIN",
      winnerReplica: backupReplica,
      primaryReplica,
      hedgeReplica: backupReplica,
      hedged: true,
      triggerThresholdMs,
      hedgeStartMs,
      primaryDurationMs: totalLatencyMs, // Aborted at winning timestamp
      hedgeDurationMs,
      totalLatencyMs,
      savedMs: Math.max(0, estimatedStallMs - totalLatencyMs),
      status: winner.res.status,
      data: winner.res.data,
    };
  } catch (err) {
    if (hedgeTimer) clearTimeout(hedgeTimer);
    primaryController.abort();
    hedgeController.abort();
    throw err;
  }
}