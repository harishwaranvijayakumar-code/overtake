import Link from "next/link";
import { ArrowRight, GitFork, Scissors, ShieldCheck } from "lucide-react";
import { HeroFlightCard } from "@/components/HeroFlightCard";

export default function HomePage() {
  return (
    <div className="wind-tunnel-grid">
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        {/* Hero Section */}
        <section className="grid items-center gap-12 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 font-mono text-xs text-zinc-300">
              <span className="h-2 w-2 rounded-full bg-cyan-400" />
              <span>Inspired by Google&apos;s &ldquo;The Tail at Scale&rdquo;</span>
            </div>

            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl sm:leading-[1.08]">
              Built to{" "}
              <span className="spectrum-text">overtake tail latency.</span>
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
              Even when replicas are 99% healthy, a single garbage-collection pause or noisy neighbor stalls user-facing requests. Overtake tracks rolling p95 latency in real time, launches a speculative backup flight to a secondary replica when a primary stalls, and aborts the slower leg the instant the winner returns.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link
                href="/control-room"
                className="inline-flex items-center gap-2 rounded-2xl bg-white px-6 py-3.5 text-sm font-semibold text-black transition hover:bg-zinc-200"
              >
                <span>Launch Race Control Room</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#architecture"
                className="rounded-2xl border border-white/15 bg-[#111113] px-6 py-3.5 text-sm font-semibold text-zinc-200 transition hover:bg-zinc-900"
              >
                How Speculative Hedging Works
              </a>
            </div>
          </div>

          <div className="lg:col-span-5">
            <HeroFlightCard />
          </div>
        </section>

        {/* Three Pillars */}
        <section
          id="architecture"
          className="mt-24 grid gap-6 border-t border-white/[0.08] pt-16 md:grid-cols-3"
        >
          <div className="rounded-3xl border border-white/[0.08] bg-[#111113] p-7">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-400">
              <GitFork className="h-5 w-5" />
            </div>
            <h3 className="mt-5 text-lg font-bold text-white">
              Dynamic p95 Hedge Trigger
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
              Instead of hardcoded timeouts, Overtake maintains a sliding latency window and fires a secondary replica request only when the primary crosses rolling p95—sending redundant traffic on just 5% of requests.
            </p>
          </div>

          <div className="rounded-3xl border border-white/[0.08] bg-[#111113] p-7">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-400/10 text-violet-400">
              <Scissors className="h-5 w-5" />
            </div>
            <h3 className="mt-5 text-lg font-bold text-white">
              Immediate AbortController Cancellation
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
              Whichever replica resolves first wins the race. Overtake immediately signals an <code className="font-mono text-xs text-zinc-200">AbortController</code> on the slower leg to free sockets and prevent downstream queue buildup.
            </p>
          </div>

          <div className="rounded-3xl border border-white/[0.08] bg-[#111113] p-7">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pink-400/10 text-pink-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h3 className="mt-5 text-lg font-bold text-white">
              Atomic Redis Lua Amplification Cap
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
              During cluster-wide brownouts, unbounded hedging causes retry storms. An atomic millitoken bucket in Upstash Redis Lua strictly caps hedge overhead at 15% of primary volume.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}