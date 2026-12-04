import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  recordPrimaryCredit,
  resetHedgeBudget,
  setHedgeRatioPct,
  tryConsumeHedgeBudget,
} from "./budget.js";

describe("Atomic Hedge Amplification Budget", () => {
  beforeEach(async () => {
    setHedgeRatioPct(15);
    await resetHedgeBudget();
  });

  it("enforces initial credit ceiling and blocks excess hedge attempts", async () => {
    let allowedCount = 0;

    // Initial budget is 15.0 credits; 25 concurrent attempts should allow at most 15
    const results = await Promise.all(
      Array.from({ length: 25 }, () => tryConsumeHedgeBudget())
    );

    for (const r of results) {
      if (r.allowed) allowedCount += 1;
    }

    assert.equal(allowedCount, 15);
  });

  it("replenishes hedge credits proportionally as primary requests arrive", async () => {
    // Drain all 15 initial credits
    for (let i = 0; i < 15; i++) {
      await tryConsumeHedgeBudget();
    }
    const emptyCheck = await tryConsumeHedgeBudget();
    assert.equal(emptyCheck.allowed, false);

    // At 20% hedge ratio, 5 primary requests earn 5 * 0.20 = 1.0 full hedge credit
    setHedgeRatioPct(20);
    for (let i = 0; i < 5; i++) {
      await recordPrimaryCredit();
    }

    const replenished = await tryConsumeHedgeBudget();
    assert.equal(replenished.allowed, true);
  });
});