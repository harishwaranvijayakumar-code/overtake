"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "lucide-react";

export function Navbar() {
  const pathname = usePathname();
  const isControlRoom = pathname?.startsWith("/control-room");

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#09090B]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white font-mono text-xs font-extrabold tracking-tighter text-black">
            OT
          </span>
          <span className="text-base font-bold tracking-tight text-white">
            Overtake
          </span>
          <span className="hidden rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] text-zinc-400 sm:inline-block">
            p99 hedged router
          </span>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/"
            className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
              !isControlRoom
                ? "bg-white/10 text-white"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Architecture
          </Link>
          <Link
            href="/control-room"
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
              isControlRoom
                ? "bg-cyan-400 text-black"
                : "bg-white text-black hover:bg-zinc-200"
            }`}
          >
            <span>Control Room</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </nav>
      </div>
    </header>
  );
}