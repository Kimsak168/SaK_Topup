"use client";

import { useEffect, useState } from "react";
import { Gift } from "lucide-react";
import { fetchDrawJson } from "./drawRequest";

type PendingBox = { orderNumber: string; category: string; remaining: number };

export function ResumePaidBox() {
  const [boxes, setBoxes] = useState<PendingBox[]>([]);

  useEffect(() => {
    let active = true;
    let sequence = 0;
    async function refresh() {
      const current = ++sequence;
      const tokens = new Set<string>();
      for (const key of ["riel-free-fire-box-checkout", "riel-free-fire-vip-box-checkout", "riel-free-fire-lite-box-checkout"]) {
        try {
          const token = JSON.parse(localStorage.getItem(key) || "null")?.token;
          if (typeof token === "string" && /^[a-f0-9]{64}$/.test(token)) tokens.add(token);
        } catch { /* The HttpOnly cookie may still be available. */ }
      }
      const found = new Map<string, PendingBox>();
      const check = async (checkoutToken?: string) => {
        const { response, data } = await fetchDrawJson("/api/free-fire-draw/checkout/check", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ checkoutToken }), cache: "no-store",
        });
        if (response.ok && data.success && data.isPaid && data.remainingBoxes > 0 && data.orderNumber) {
          found.set(data.orderNumber, {
            orderNumber: data.orderNumber, category: data.boxType === "vip" || data.boxType === "lite" ? data.boxType : "free-fire",
            remaining: data.remainingBoxes,
          });
        }
      };
      await Promise.allSettled([...tokens].map(check));
      if (!found.size) {
        try {
          const { data } = await fetchDrawJson("/api/free-fire-draw/checkout?boxType=standard", { cache: "no-store" });
          if (data.hasGuestRecovery) await check();
        } catch { /* Leave the regular catalogue available. */ }
      }
      if (active && sequence === current) setBoxes([...found.values()]);
    }
    const onReturn = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    void refresh();
    window.addEventListener("pageshow", onReturn);
    return () => { active = false; window.removeEventListener("pageshow", onReturn); };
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