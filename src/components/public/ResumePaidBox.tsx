"use client";

import { useEffect, useState } from "react";
import { Gift } from "lucide-react";
import { fetchDrawJson } from "./drawRequest";

type SavedBox = { orderNumber: string; category: string; remaining: number };

export function ResumePaidBox() {
  const [boxes, setBoxes] = useState<SavedBox[]>([]);

  useEffect(() => {
    let active = true;
    let running = false;
    let refreshAgain = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (!active || document.hidden) return;
      if (running) { refreshAgain = true; return; }
      running = true;
      clearTimeout(timer);
      let retry = false;
      const tokens = new Set<string>();
      for (const key of ["riel-free-fire-box-checkout", "riel-free-fire-vip-box-checkout", "riel-free-fire-lite-box-checkout"]) {
        try {
          const token = JSON.parse(localStorage.getItem(key) || "null")?.token;
          if (typeof token === "string" && /^[a-f0-9]{64}$/.test(token)) tokens.add(token);
        } catch { /* The HttpOnly cookie may still be available. */ }
      }
      const found = new Map<string, SavedBox>();
      const check = async (checkoutToken?: string) => {
        const { response, data } = await fetchDrawJson("/api/free-fire-draw/checkout/check", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ checkoutToken }), cache: "no-store",
        });
        const pending = response.ok && data.success && data.paymentStatus === "PENDING";
        if (pending || response.status >= 500) retry = true;
        if (response.ok && data.success && data.isPaid === true && data.remainingBoxes > 0 && data.orderNumber) {
          found.set(data.orderNumber, {
            orderNumber: data.orderNumber, category: data.boxType === "vip" || data.boxType === "lite" ? data.boxType : "free-fire",
            remaining: data.remainingBoxes,
          });
        }
      };
      const results = await Promise.allSettled([...tokens].map(check));
      if (results.some(result => result.status === "rejected")) retry = true;
      try {
        const { response, data } = await fetchDrawJson("/api/free-fire-draw/checkout?boxType=standard", { cache: "no-store" });
        if (response.status >= 500) retry = true;
        if (data.hasGuestRecovery) await check();
      } catch { retry = true; }
      running = false;
      if (!active) return;
      if (!retry || found.size) setBoxes([...found.values()]);
      if (refreshAgain) {
        refreshAgain = false;
        void refresh();
      } else if (retry && ++attempts < 30) timer = setTimeout(refresh, attempts < 4 ? 3000 : 10000);
    }
    const onReturn = () => { attempts = 0; void refresh(); };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) onReturn(); };
    void refresh();
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onReturn);
    window.addEventListener("free-fire-checkout-updated", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onReturn);
      window.removeEventListener("free-fire-checkout-updated", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);

  return boxes.map(box => (
    <a key={box.orderNumber} href={`/lucky-draw?category=${box.category}&resume=${encodeURIComponent(box.orderNumber)}`}
      className="my-3 flex items-center gap-3 rounded-2xl border border-amber-400/50 bg-slate-950 p-4 text-white shadow-lg" lang="km">
      <Gift aria-hidden="true" className="shrink-0 text-amber-300" />
      <div className="min-w-0 flex-1">
        <strong className="block text-sm">បានបង់ប្រាក់រួច · នៅសល់ {box.remaining} ប្រអប់</strong>
        <span className="break-all text-xs text-slate-300">{box.orderNumber}</span>
      </div>
      <span className="rounded-xl bg-amber-300 px-3 py-2 text-sm font-bold text-slate-950">បើកប្រអប់</span>
    </a>
  ));
}
