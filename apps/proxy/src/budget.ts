import { Redis } from "@upstash/redis";

const BUDGET_KEY = "overtake:hedge_budget_millitokens";
const MAX_MILLITOKENS = 25_000; // 25.0 hedge credits burst capacity
const INITIAL_MILLITOKENS = 15_000; // 15.0 initial credits
const TTL_SECONDS = 60;

// Each primary request earns `creditPerPrimary` millitokens (e.g., 150 = 15% hedge budget)
const RECORD_PRIMARY_LUA = `
local current = tonumber(redis.call("GET", KEYS[1]) or ARGV[3])
local nextVal = math.min(tonumber(ARGV[2]), current + tonumber(ARGV[1]))
redis.call("SET", KEYS[1], nextVal, "EX", tonumber(ARGV[4]))
return nextVal
`;

// Consumes 1000 millitokens (1 full hedge credit) atomically if available
const CONSUME_HEDGE_LUA = `
local current = tonumber(redis.call("GET", KEYS[1]) or ARGV[3])
local cost = tonumber(ARGV[1])
if current < cost then
  return {0, current}
end
local nextVal = current - cost
redis.call("SET", KEYS[1], nextVal, "EX", tonumber(ARGV[2]))
return {1, nextVal}
`;

const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

const redis =
  redisUrl && redisToken
    ? new Redis({ url: redisUrl, token: redisToken })
    : null;

let memoryMillitokens = INITIAL_MILLITOKENS;
let hedgeRatioPct = 15; // 15% max amplification overhead

export function getStorageMode(): "upstash-redis" | "memory-fallback" {
  return redis ? "upstash-redis" : "memory-fallback";
}

export function setHedgeRatioPct(pct: number): void {
  hedgeRatioPct = Math.max(0, Math.min(50, Math.round(pct)));
}

export function getHedgeRatioPct(): number {
  return hedgeRatioPct;
}

export async function recordPrimaryCredit(): Promise<number> {
  const earnMillitokens = hedgeRatioPct * 10; // 15% -> 150 millitokens
  if (!redis) {
    memoryMillitokens = Math.min(
      MAX_MILLITOKENS,
      memoryMillitokens + earnMillitokens
    );
    return Number((memoryMillitokens / 1000).toFixed(2));
  }

  const nextVal = (await redis.eval(
    RECORD_PRIMARY_LUA,
    [BUDGET_KEY],
    [
      String(earnMillitokens),
      String(MAX_MILLITOKENS),
      String(INITIAL_MILLITOKENS),
      String(TTL_SECONDS),
    ]
  )) as number;

  return Number((Number(nextVal) / 1000).toFixed(2));
}

export async function tryConsumeHedgeBudget(): Promise<{
  allowed: boolean;
  creditsRemaining: number;
}> {
  if (hedgeRatioPct <= 0) {
    return { allowed: false, creditsRemaining: 0 };
  }

  if (!redis) {
    if (memoryMillitokens < 1000) {
      return {
        allowed: false,
        creditsRemaining: Number((memoryMillitokens / 1000).toFixed(2)),
      };
    }
    memoryMillitokens -= 1000;
    return {
      allowed: true,
      creditsRemaining: Number((memoryMillitokens / 1000).toFixed(2)),
    };
  }

  const [allowedRaw, remainingRaw] = (await redis.eval(
    CONSUME_HEDGE_LUA,
    [BUDGET_KEY],
    ["1000", String(TTL_SECONDS), String(INITIAL_MILLITOKENS)]
  )) as [number, number];

  return {
    allowed: Number(allowedRaw) === 1,
    creditsRemaining: Number((Number(remainingRaw) / 1000).toFixed(2)),
  };
}

export async function resetHedgeBudget(): Promise<void> {
  memoryMillitokens = INITIAL_MILLITOKENS;
  if (redis) {
    await redis.set(BUDGET_KEY, INITIAL_MILLITOKENS, { ex: TTL_SECONDS });
  }
}

export async function checkStorageHealth(): Promise<{
  ok: boolean;
  backend: "upstash-redis" | "memory-fallback";
  latencyMs: number;
}> {
  const start = performance.now();
  if (!redis) {
    return { ok: true, backend: "memory-fallback", latencyMs: 0 };
  }
  try {
    await redis.ping();
    return {
      ok: true,
      backend: "upstash-redis",
      latencyMs: Math.round(performance.now() - start),
    };
  } catch {
    return {
      ok: false,
      backend: "upstash-redis",
      latencyMs: Math.round(performance.now() - start),
    };
  }
}