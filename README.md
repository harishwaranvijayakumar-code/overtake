# Overtake

**Speculative Hedged Request Router for Tail-Latency Mitigation**

Inspired by Google's *The Tail at Scale* (Dean & Barroso), **Overtake** eliminates `p95`/`p99` tail-latency spikes caused by replica garbage-collection pauses, noisy neighbors, and transient network stalls. Instead of waiting passively on a stalled upstream replica, Overtake tracks rolling response percentiles in real time, dispatches a hedged backup flight to a secondary replica when a primary crosses `p95`, immediately aborts the slower flight via `AbortController`, and caps hedge amplification using an atomic Redis Lua token bucket.

---

## Verified Tail-Latency Benchmark

Executed across **24 concurrent workers** over a 5-second window against a 3-replica mesh (`us-east`, `eu-west`, `ap-south`) experiencing **5% random 420 ms replica GC pauses** (`npm run benchmark`):

| Routing Strategy | Total Requests (5s) | Hedged Flights | Hedge Overtake Wins | Extra Replica Load | `p50` RTT | `p95` RTT | `p99` RTT |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Unhedged Baseline** | 2,182 | 0 | 0 | 0.0% | 33 ms | 447 ms | 457 ms |
| **Overtake Hedged** | **3,124 (+43%)** | 166 | 159 (95.8%) | **5.3%** | **33 ms** | **66 ms (-85%)** | **128 ms (-72%)** |

* **72% reduction in `p99` tail latency** (`457 ms → 128 ms`) and **85% reduction in `p95` latency** (`447 ms → 66 ms`) while keeping median `p50` completely flat at `33 ms`.
* **5.3% amplification overhead**: Only `166` hedged backup requests were emitted across `3,124` primary requests, and **95.8% of them (`159`)** overtook a stalled primary replica.

---

## System Architecture

```text
                      ┌─────────────────────────────────────────┐
  Incoming Traffic ──▶│         Overtake Edge Router            │
                      │  (Hono · Rolling p95 · AbortController) │
                      └───────┬─────────────────────────┬───────┘
                              │                         │
                  1. Primary Flight             2. Hedged Backup (if t > p95
                              │                    & Lua budget credit > 0)
                              ▼                         ▼
                     ┌─────────────────┐       ┌─────────────────┐
                     │ replica-us-east │       │ replica-eu-west │
                     │  (GC Stall 420ms)│       │   (Fast 28ms)   │
                     └────────┬────────┘       └────────┬────────┘
                              │                         │
                        [ABORTED]              [200 OK WIN]
```

### Core Primitives
1. **Dynamic Sliding-Window Percentile Tracker (`apps/proxy/src/tracker.ts`)**: Maintains a bounded window of recent round-trip times (`maxSamples = 200`) to compute rolling `p50`, `p95`, and `p99` hedge triggers dynamically (`35 ms – 120 ms` clamp so outlier storms never poison the trigger threshold).
2. **Speculative Flight Racer (`apps/proxy/src/hedger.ts`)**: Races the primary replica against a secondary replica once the dynamic trigger elapses. Whichever leg resolves first wins; the losing flight's `AbortController` is signaled immediately to free sockets and prevent downstream queue buildup.
3. **Atomic Redis Lua Amplification Cap (`apps/proxy/src/budget.ts`)**: Implements an integer millitoken bucket via atomic `EVAL` scripts in **Upstash Redis** (with seamless in-memory fallback for zero-config local runs), strictly capping extra hedged traffic (default `15%`) to prevent retry storms during cluster-wide brownouts.
4. **Live Race Control Room (`apps/web`)**: Next.js 15 static UI served directly by the Hono edge router over Server-Sent Events (`/events`), featuring a 3-replica vector mesh, kinetic request-race waterfall with freeze-frame wire inspection, and interactive GC-stall chaos controls.

---

## Project Structure

```text
overtake/
├── apps/
│   ├── proxy/                  # Hono edge router, Lua budget, hedger engine & node:test suite
│   └── web/                    # Next.js 15 static Control Room & telemetry visualizations
├── experiments/
│   ├── run-benchmark.ts        # Controlled 24-worker Unhedged vs. Overtake benchmark harness
│   └── results.json            # Latest structured benchmark report
├── .github/workflows/ci.yml    # Automated typecheck, unit/concurrency tests & production build
└── render.yaml                 # Single-service Render deployment blueprint
```

---

## Quickstart

### Prerequisites
* Node.js `>= 22`
* Optional: Upstash Redis REST credentials (`apps/proxy/.env`)

### Local Development & Verification
```bash
# 1. Install workspace dependencies
npm install

# 2. Run TypeScript checks across proxy & web
npm run typecheck

# 3. Run unit & concurrency tests (LatencyTracker, Hedger, Lua Budget)
npm test

# 4. Run reproducible tail-latency benchmark
npm run benchmark

# 5. Build static UI and start unified router + Control Room on :4000
npm run build
npm start
```

Open **`http://localhost:4000/`** for the architecture overview or **`http://localhost:4000/control-room`** to trigger live replica GC storms.

---

## Router Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `ALL` | `/api/*` | Speculative hedged request router (`X-Overtake-Outcome`, `X-Overtake-Winner`, `X-Overtake-Threshold-Ms`) |
| `ALL` | `/unhedged/*` | Direct single-replica baseline endpoint used for A/B tail-latency benchmarking |
| `GET` | `/events` | Real-time Server-Sent Events (SSE) flight and percentile telemetry stream |
| `POST` | `/admin/chaos` | Adjust replica GC stall probability, stall duration, hedge percentile (`p90`/`p95`/`p99`), and budget cap |
| `POST` | `/admin/traffic` | Start or stop built-in concurrent load generator (`0–200 req/s`) |
| `GET` | `/health` & `/ready` | Liveness and Upstash Redis storage readiness probes |