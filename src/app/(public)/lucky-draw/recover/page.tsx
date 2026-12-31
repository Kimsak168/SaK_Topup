"use client";

import { useState, type FormEvent } from "react";
import { FreeFireDraw } from "@/components/public/FreeFireDraw";
import { fetchDrawJson } from "@/components/public/drawRequest";

export default function RecoverBoxPage() {
  const [playerId, setPlayerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ order: string; token: string; boxType: "standard" | "vip" | "lite" } | null>(null);

  async function recover(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const order = new URLSearchParams(location.search).get("order");
      const secret = location.hash.slice(1);
      if (!order || !/^[a-f0-9]{64}$/.test(secret)) throw new Error("Ask the store for a new recovery link.");
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret + ":" + playerId.trim()));
      const token = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
      const { response, data } = await fetchDrawJson("/api/free-fire-draw/checkout/check", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkoutToken: token, orderNumber: order }),
      });
      if (response.status >= 500) throw new Error("Could not check the payment. Please try again.");
      if (!response.ok || !data.isPaid || data.orderNumber !== order) throw new Error("Check your Free Fire ID or ask the store for a new link.");
      setReceipt({ order, token, boxType: data.boxType || "standard" });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Please try again.");
    } finally { setBusy(false); }
  }

  if (receipt) return <FreeFireDraw paidCheckout resumeOrder={receipt.order} recoveryToken={receipt.token} boxType={receipt.boxType} />;
  return <main className="mx-auto max-w-md p-6">
    <h1 className="mb-4 text-xl font-bold">Recover your paid Free Fire box</h1>
    <form onSubmit={recover} className="grid gap-3">
      <label htmlFor="player-id">Free Fire player ID</label>
      <input className="rounded border p-2" id="player-id" inputMode="numeric" pattern="[0-9]{6,20}" required value={playerId} onChange={e => setPlayerId(e.target.value)} />
      <button className="rounded bg-amber-400 p-2 font-bold text-black" disabled={busy}>{busy ? "Checking…" : "View my box"}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </main>;
}
