export interface LatencySnapshot {
  sampleCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  triggerThresholdMs: number;
  targetPercentile: 90 | 95 | 99;
}

export class LatencyTracker {
  private readonly samples: number[] = [];
  private readonly maxSamples: number;
  private readonly minThresholdMs: number;
  private readonly maxThresholdMs: number;
  private targetPercentile: 90 | 95 | 99;

  constructor(options?: {
    maxSamples?: number;
    minThresholdMs?: number;
    maxThresholdMs?: number;
    targetPercentile?: 90 | 95 | 99;
  }) {
    this.maxSamples = options?.maxSamples ?? 200;
    this.minThresholdMs = options?.minThresholdMs ?? 35;
    this.maxThresholdMs = options?.maxThresholdMs ?? 120;
    this.targetPercentile = options?.targetPercentile ?? 95;
  }

  record(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return;
    this.samples.push(latencyMs);
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
  }

  setTargetPercentile(percentile: 90 | 95 | 99): void {
    this.targetPercentile = percentile;
  }

  getTargetPercentile(): 90 | 95 | 99 {
    return this.targetPercentile;
  }

  getPercentile(p: number): number {
    if (this.samples.length === 0) return 55;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
    );
    return Math.round(sorted[idx]);
  }

  getTriggerThresholdMs(): number {
    if (this.samples.length < 10) {
      return 60;
    }
    const raw = this.getPercentile(this.targetPercentile);
    return Math.max(this.minThresholdMs, Math.min(this.maxThresholdMs, raw));
  }

  reset(): void {
    this.samples.length = 0;
  }

  getSnapshot(): LatencySnapshot {
    return {
      sampleCount: this.samples.length,
      p50Ms: this.getPercentile(50),
      p95Ms: this.getPercentile(95),
      p99Ms: this.getPercentile(99),
      triggerThresholdMs: this.getTriggerThresholdMs(),
      targetPercentile: this.targetPercentile,
    };
  }
}