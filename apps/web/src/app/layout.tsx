import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Overtake — Speculative Hedged Request Router",
  description:
    "Tail-latency mitigation router inspired by Google's The Tail at Scale. Races primary and hedged replica requests with AbortController cancellation and Redis Lua budget caps.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#09090B] font-sans text-zinc-100 selection:bg-cyan-400/30 selection:text-cyan-100">
        <Navbar />
        <main>{children}</main>
      </body>
    </html>
  );
}