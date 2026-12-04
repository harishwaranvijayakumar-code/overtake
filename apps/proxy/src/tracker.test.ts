import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LatencyTracker } from "./tracker.js";

describe("LatencyTracker", () => {
  it("returns default 60ms threshold until at least 10 samples are recorded", () => {
    const tracker = new LatencyTracker();
    for (let i = 0; i < 9; i++) {
      tracker.record(25);
    }
    assert.equal(tracker.getTriggerThresholdMs(), 60);

    tracker.record(25);
    assert.equal(tracker.getTriggerThresholdMs(), 35);
  });

  it("clamps trigger threshold at 120ms so GC stall bursts do not poison hedging", () => {
    const tracker = new LatencyTracker({ maxSamples: 50 });
    for (let i = 0; i < 50; i++) {
      tracker.record(440);
    }
    assert.equal(tracker.getTriggerThresholdMs(), 120);
  });

  it("computes accurate p50, p95, and p99 percentiles from sliding window", () => {
    const tracker = new LatencyTracker({ maxSamples: 100, maxThresholdMs: 450 });
    for (let i = 1; i <= 100; i++) {
      tracker.record(i * 4);
    }

    const snap = tracker.getSnapshot();
    assert.equal(snap.p50Ms, 200);
    assert.equal(snap.p95Ms, 380);
    assert.equal(snap.p99Ms, 396);
    assert.equal(snap.triggerThresholdMs, 380);
  });

  it("updates trigger threshold when target percentile switches between p90, p95, and p99", () => {
    const tracker = new LatencyTracker({ maxSamples: 100, maxThresholdMs: 450 });
    for (let i = 1; i <= 100; i++) {
      tracker.record(i * 3);
    }

    tracker.setTargetPercentile(90);
    assert.equal(tracker.getTriggerThresholdMs(), 270);

    tracker.setTargetPercentile(99);
    assert.equal(tracker.getTriggerThresholdMs(), 297);
  });
});