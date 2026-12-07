import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy & Policy | Riel Topup",
  description: "Privacy Policy, Terms of Service, and Refund Policy for Riel Topup.",
};

export default function PolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:py-14 text-slate-200">
      <div className="rounded-2xl border border-white/10 bg-[#0d1424]/90 p-6 sm:p-8 shadow-xl space-y-6">
        <div className="border-b border-white/10 pb-4">
          <h1 className="text-2xl font-bold text-white">Privacy &amp; Policy</h1>
          <p className="mt-1 text-sm text-slate-400">
            Last updated: 2026 · Riel Topup
          </p>
        </div>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-amber-300">1. Privacy Policy</h2>
          <p className="text-sm leading-relaxed text-slate-300">
            Riel Topup collects only the game Player ID, Server/Zone ID, username, or email address required to verify your account and deliver your digital top-up or gift card. We never sell or share your personal details with third parties outside order fulfillment.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-amber-300">2. Terms of Service</h2>
          <p className="text-sm leading-relaxed text-slate-300">
            Please double-check your Player ID, Zone ID, Roblox Username, or Email before completing KHQR payment. All digital deliveries are processed automatically once payment is confirmed.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-amber-300">3. Refund &amp; Support Policy</h2>
          <p className="text-sm leading-relaxed text-slate-300">
            Completed digital top-ups and gift cards cannot be reversed once delivered to the target account. If a paid order fails to deliver due to a system or supplier error, our 24/7 support team will resolve or refund it promptly.
          </p>
        </section>

        <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white hover:bg-white/10 transition-colors"
          >
            Back to Home
          </Link>
          <Link
            href="/orders"
            className="text-sm font-medium text-sky-400 hover:text-sky-300 transition-colors"
          >
            Track your order &rarr;
          </Link>
        </div>
      </div>
    </main>
  );
}
