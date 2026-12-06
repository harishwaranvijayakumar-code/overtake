# Overtake · [Try Overtake](https://overtake-h3ub.onrender.com)

[![Overtake CI](https://img.shields.io/github/actions/workflow/status/harishwaranvijayakumar-code/overtake/ci.yml?style=for-the-badge&label=Overtake%20CI)](https://github.com/harishwaranvijayakumar-code/overtake/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Proxy](https://img.shields.io/badge/Proxy-Hono-E36002?style=for-the-badge&logo=hono&logoColor=white)](https://hono.dev/)
[![Control Room](https://img.shields.io/badge/Control%20Room-Next.js%2015-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![State](https://img.shields.io/badge/State-Upstash%20Redis%20Lua-00E9A3?style=for-the-badge&logo=redis&logoColor=black)](https://upstash.com/)

**Overtake** is a speculative hedged request router designed to suppress `p95` and `p99` tail-latency spikes across replicated backend meshes. Grounded in Dean and Barroso's *The Tail at Scale* (*Communications of the ACM*, Vol. 56, No. 2, pp. 74–80, 2013), it tracks rolling response percentiles in real time, dispatches a hedged backup flight once a primary replica exceeds the dynamic percentile threshold, cancels the slower flight immediately via `AbortController`, and bounds cluster amplification using an atomic Upstash Redis Lua millitoken bucket.

> **Interactive Control Room:** Inspect live request-race waterfalls, wire-level abort telemetry, and replica GC-stall chaos injections at `https://overtake-h3ub.onrender.com/control-room`.

---

## 1. Problem Formulation: Fan-Out Amplification & Retry Storms

In distributed services, transient single-node disruptions—stop-the-world garbage collection pauses, noisy neighbors, background compaction, or brief packet loss—create heavy-tailed latency distributions. Under fan-out topologies where an upstream response depends on $N$ independent leaf calls each having tail-stall probability $p$, the probability that at least one sub-request hits the slow tail scales exponentially:

$$P(\text{tail}) = 1 - (1 - p)^N$$

Even a $1\%$ per-replica stall rate ($p = 0.01$) across $N = 100$ leaf calls degrades **$63.4\%$** of top-level requests. Naive parallel duplication eliminates single-node stalls at the cost of $2\times$ cluster load, whereas unbounded hedging during a correlated datacenter brownout triggers destructive retry storms.

Overtake resolves this trade-off at the reverse-proxy layer through three coupled mechanisms:
1. **Clamped Sliding-Window Percentile Triggers:** Dispatches a backup request only after the primary leg outlives the rolling `p95` latency window (`35 ms – 120 ms` bounds).
2. **Immediate Socket Cancellation (`AbortController`):** Aborts the losing leg the instant either replica resolves, reclaiming sockets and preventing downstream queue accumulation.
3. **Atomic Redis Lua Amplification Budgeting:** Enforces a strict cluster-wide hedge allowance (default `15%` extra load) via single-roundtrip integer millitoken accounting.

---

## 2. System Architecture & Core Primitives

```mermaid
flowchart TD
    Client["Incoming Client Requests (/api/*)"] --> Tracker["Sliding-Window Percentile Tracker<br/>(tracker.ts · W = 200 samples · 35–120 ms clamp)"]
    Tracker --> Hedger["Speculative Flight Racer<br/>(hedger.ts · AbortController)"]

    Hedger -->|"1. Primary Flight (t = 0)"| R1["replica-us-east<br/>(GC Stall 420 ms)"]
    Hedger -->|"2. Check Hedge Budget (t > tau)"| Budget["Atomic Redis Lua Millitoken Bucket<br/>(budget.ts · EVAL · 15% cap)"]

    Budget -->|"Credit >= 1000"| R2["replica-eu-west / ap-south<br/>(Fast 28 ms)"]
    Budget -->|"Budget Exhausted"| Wait["Await Primary Only<br/>(Brownout Protection)"]

    R2 -->|"200 OK Wins Race"| Cancel["Abort Primary Flight<br/>(AbortController.abort)"]
    R2 --> SSE["SSE Telemetry Stream<br/>GET /events"]
    R1 -.->|"Aborted / Slow"| Cancel
    SSE --> UI["Next.js 15 Race Control Room<br/>(/control-room)"]
```

### Core Primitives

1. **Dynamic Sliding-Window Percentile Tracker (`apps/proxy/src/tracker.ts`):** Maintains a bounded ring buffer of the most recent round-trip times (`maxSamples = 200`) to compute rolling `p50`, `p95`, and `p99` thresholds:

$$\tau_{\text{hedge}} = \min\Big(120\text{ ms},\ \max\big(35\text{ ms},\ P_{k}(W_{200})\big)\Big), \quad k \in \{90, 95, 99\}$$

   Clamping $\tau_{\text{hedge}}$ within `[35 ms, 120 ms]` prevents transient outlier storms from inflating the trigger ceiling and disabling hedging when it is needed most.

2. **Speculative Flight Racer (`apps/proxy/src/hedger.ts`):** Dispatches the primary flight immediately at $t = 0$ and arms a timer for $\tau_{\text{hedge}}$. If the primary has not settled when the timer fires and the Lua budget approves a hedge, a secondary flight is issued to a distinct replica (`us-east`, `eu-west`, or `ap-south`). Whichever leg resolves first wins; the losing flight's `AbortController` fires immediately.

3. **Atomic Redis Lua Amplification Cap (`apps/proxy/src/budget.ts`):** Models hedge credits as an integer millitoken bucket updated via atomic Lua `EVAL` scripts in **Upstash Redis** (falling back automatically to an in-memory bucket when Redis credentials are omitted). By capping hedged flights at `15%` of primary traffic, Overtake degrades gracefully to single-flight routing during correlated multi-replica brownouts.

4. **Live Race Control Room (`apps/web`):** Static Next.js 15 interface bundled and served directly by the Hono edge router. Subscribes to `GET /events` over Server-Sent Events (SSE) to render a 3-replica vector mesh, freeze-frame wire-race waterfalls, and interactive GC-stall chaos controls.

---

## 3. Verified Tail-Latency Benchmark

Executed via `npm run benchmark` (`experiments/run-benchmark.ts`) using **24 concurrent workers** over a **5-second** burst against a 3-replica mesh (`us-east`, `eu-west`, `ap-south`) subjected to **5% random 420 ms replica GC pauses**:

| Routing Strategy | Total Requests (5s) | Hedged Flights | Hedge Overtake Wins | Extra Replica Load | `p50` RTT | `p95` RTT | `p99` RTT |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Unhedged Baseline** | `2,182` | `0` | `0` | `0.0%` | `33 ms` | `447 ms` | `457 ms` |
| **Overtake Hedged** | **`3,124` (`+43%`)** | `166` | **`159` (`95.8%`)** | **`5.3%`** | **`33 ms`** | **`66 ms` (`-85%`)** | **`128 ms` (`-72%`)** |

### Empirical Takeaways
* **72% Reduction in `p99` Tail Latency:** Dropped `p99` round-trip latency from **457 ms** to **128 ms** and `p95` latency by **85%** (`447 ms` $\rightarrow$ `66 ms`) with zero degradation to median `p50` (`33 ms`).
* **95.8% Hedge Efficiency at 5.3% Amplification:** Emitted only `166` hedged backup flights across `3,124` primary requests, with `159` overtaking stalled primary replicas and lifting total 5-second throughput by **43%**.

---

## 4. HTTP API, Diagnostic Headers & Repository Layout

### Router Endpoints

| Method | Endpoint | Semantics |
| :--- | :--- | :--- |
| `ALL` | `/api/*` | Speculative hedged request router emitting diagnostic headers below. |
| `ALL` | `/unhedged/*` | Direct single-replica baseline route used for controlled A/B benchmarking. |
| `GET` | `/events` | Real-time Server-Sent Events (SSE) flight-race and percentile telemetry feed. |
| `POST` | `/admin/chaos` | Configures replica GC stall probability, stall duration, hedge percentile (`p90`/`p95`/`p99`), and budget cap. |
| `POST` | `/admin/traffic` | Starts or stops the built-in concurrent load generator (`0–200 req/s`). |
| `GET` | `/health` & `/ready` | Liveness probe and Upstash Redis storage readiness probe. |

### Edge Diagnostic Headers
Every `/api/*` response exposes per-request flight telemetry:

```http
X-Overtake-Outcome: PRIMARY_WIN | HEDGE_WIN | PRIMARY_ONLY
X-Overtake-Winner: replica-us-east | replica-eu-west | replica-ap-south
X-Overtake-Threshold-Ms: 42
```

### Repository Layout

```text
overtake/
├── apps/
│   ├── proxy/                  # Hono edge router, Lua budget, hedger engine & node:test suite
│   │   └── src/
│   │       ├── tracker.ts      # Bounded sliding-window percentile estimator
│   │       ├── hedger.ts       # Dual-flight racer with AbortController cancellation
│   │       └── budget.ts       # Atomic Upstash Redis Lua millitoken bucket
│   └── web/                    # Next.js 15 static Control Room & race waterfall visualizations
├── experiments/
│   ├── run-benchmark.ts        # 24-worker Unhedged vs. Overtake tail-latency benchmark harness
│   └── results.json            # Structured benchmark output artifact
├── .github/workflows/ci.yml    # Automated typecheck, unit/concurrency tests & production build
└── render.yaml                 # Single-service Render deployment blueprint
```

---

## 5. Local Development & Deployment

### Prerequisites
* Node.js `>= 22`
* Optional: Upstash Redis REST credentials in `apps/proxy/.env` (runs out-of-the-box with in-memory fallback when omitted)

### Local Verification & Startup

```bash
git clone [https://github.com/harishwaranvijayakumar-code/overtake.git](https://github.com/harishwaranvijayakumar-code/overtake.git)
cd overtake

# 1. Install workspace dependencies
npm install

# 2. Typecheck proxy and web workspaces
npm run typecheck

# 3. Execute unit and concurrency tests (LatencyTracker, Hedger, Lua Budget)
npm test

# 4. Run the 24-worker tail-latency benchmark
npm run benchmark

# 5. Build static Control Room bundle and start unified server on :4000
npm run build
npm start
```

Open `http://localhost:4000/` for the architecture overview or `http://localhost:4000/control-room` to trigger live replica GC storms. Deployments on Render use `render.yaml` to compile the Next.js static bundle and serve both the edge router and Control Room from a single Node.js instance.
