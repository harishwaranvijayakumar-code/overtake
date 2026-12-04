import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { executeHedgedRequest, type ReplicaResponse } from "./hedger.js";

describe("Speculative Hedging Engine", () => {
  const replicas = ["replica-us-east", "replica-eu-west", "replica-ap-south"];

  it("completes via PRIMARY_WIN without firing a hedge when primary finishes before threshold", async () => {
    let budgetChecked = false;
    const calledReplicas: string[] = [];

    const result = await executeHedgedRequest({
      replicas,
      primaryIndex: 0,
      triggerThresholdMs: 80,
      hedgingEnabled: true,
      tryConsumeBudget: async () => {
        budgetChecked = true;
        return true;
      },
      executor: async (replicaId) => {
        calledReplicas.push(replicaId);
        await new Promise((r) => setTimeout(r, 15));
        return { status: 200, data: { ok: true }, replicaId, stalled: false };
      },
    });

    assert.equal(result.outcome, "PRIMARY_WIN");
    assert.equal(result.hedged, false);
    assert.equal(budgetChecked, false);
    assert.deepEqual(calledReplicas, ["replica-us-east"]);
  });

  it("fires a hedged backup on primary stall, overtakes it, and aborts the slow primary signal", async () => {
    let primaryAborted = false;

    const result = await executeHedgedRequest({
      replicas,
      primaryIndex: 0,
      triggerThresholdMs: 30,
      hedgingEnabled: true,
      tryConsumeBudget: async () => true,
      executor: (replicaId, signal) =>
        new Promise<ReplicaResponse>((resolve, reject) => {
          const isPrimary = replicaId === "replica-us-east";
          const delay = isPrimary ? 350 : 20;

          const timer = setTimeout(() => {
            resolve({
              status: 200,
              data: { replicaId },
              replicaId,
              stalled: isPrimary,
            });
          }, delay);

          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              if (isPrimary) primaryAborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true }
          );
        }),
    });

    assert.equal(result.outcome, "HEDGE_WIN");
    assert.equal(result.hedged, true);
    assert.equal(result.winnerReplica, "replica-eu-west");
    assert.equal(primaryAborted, true);
    assert.ok(result.totalLatencyMs < 150);
  });

  it("skips hedging and returns BUDGET_SKIPPED when amplification budget is exhausted", async () => {
    const calledReplicas: string[] = [];

    const result = await executeHedgedRequest({
      replicas,
      primaryIndex: 1,
      triggerThresholdMs: 20,
      hedgingEnabled: true,
      tryConsumeBudget: async () => false,
      executor: async (replicaId) => {
        calledReplicas.push(replicaId);
        await new Promise((r) => setTimeout(r, 45));
        return { status: 200, data: { ok: true }, replicaId, stalled: false };
      },
    });

    assert.equal(result.outcome, "BUDGET_SKIPPED");
    assert.equal(result.hedged, false);
    assert.equal(result.winnerReplica, "replica-eu-west");
    assert.deepEqual(calledReplicas, ["replica-eu-west"]);
  });
});