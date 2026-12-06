"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { RefreshCw, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";

interface Reward {
  rewardId: string;
  rewardName: string;
  productSku: string;
  productImage: string;
  probability: number;
  inventoryLimit: number;
  awardedCount: number;
  isActive: boolean;
  productAvailable: boolean;
  catalogName: string | null;
}
interface Entry {
  id: string;
  userId: string;
  zoneId: string;
  playerName: string;
  rewardName: string;
  probability: number;
  deliveryStatus: string;
  providerOrderId?: string;
  providerStatus?: string;
  deliveryError?: string;
  deliveryAttempts: { reference: string; providerOrderId?: string; providerStatus: string; status: string; error?: string; attemptedAt: string }[];
  createdAt: string;
}
interface Dashboard {
  campaign: { campaignId: string; isEnabled: boolean; paidBoxEnabled: boolean; maxEntries: number; entriesIssued: number };
  rewards: Reward[];
  entries: Entry[];
}

const ORDER = ["weekly-diamond-pass", "55-diamonds", "343-diamonds", "2987-diamonds"];

export function MlbbDrawManager() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [campaignEnabled, setCampaignEnabled] = useState(false);
  const [paidBoxEnabled, setPaidBoxEnabled] = useState(false);
  const [maxEntries, setMaxEntries] = useState("1000");
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [workingEntry, setWorkingEntry] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/mlbb-draw", { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Unable to load the Mobile Legends campaign.");
      const result = json as Dashboard;
      setData(result);
      setCampaignEnabled(result.campaign.isEnabled);
      setPaidBoxEnabled(result.campaign.paidBoxEnabled === true);
      setMaxEntries(String(result.campaign.maxEntries));
      setRewards(ORDER.map((rewardId) => result.rewards.find((reward) => reward.rewardId === rewardId)).filter((reward): reward is Reward => Boolean(reward)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load the campaign.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const activeProbability = useMemo(() => rewards.filter((reward) => reward.isActive).reduce((sum, reward) => sum + Number(reward.probability || 0), 0), [rewards]);
  const updateReward = (rewardId: string, patch: Partial<Reward>) => setRewards((current) => current.map((reward) => reward.rewardId === rewardId ? { ...reward, ...patch } : reward));

  const save = async () => {
    if ((campaignEnabled || paidBoxEnabled) && (rewards.filter((reward) => reward.isActive).length < (paidBoxEnabled ? 4 : 2) || Math.abs(activeProbability - 100) > 0.001)) {
      toast.error("At least two active rewards must have probabilities totaling exactly 100% before enabling.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/admin/mlbb-draw", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isEnabled: campaignEnabled, paidBoxEnabled, maxEntries: Number(maxEntries), rewards }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Unable to save campaign settings.");
      toast.success("Mobile Legends campaign settings saved.");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save campaign settings.");
    } finally {
      setSaving(false);
    }
  };

  const deliveryAction = async (entry: Entry, retry = false) => {
    setWorkingEntry(entry.id);
    try {
      const response = await fetch("/api/admin/mlbb-draw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId: entry.id, retryFailed: retry }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Delivery status could not be updated.");
      toast.success(retry ? "Safe delivery retry submitted." : "Provider status: " + json.deliveryStatus);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Delivery action failed.");
    } finally {
      await load();
      setWorkingEntry(null);
    }
  };

  if (loading && !data) return <div className="p-8 text-sm text-slate-400">Loading Mobile Legends campaign…</div>;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.15em] text-sky-400">Promotions</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black text-slate-100"><Sparkles size={22} /> Mobile Legends Lucky Draw</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">Independent free promotional campaign. No paid entries are implemented. Configure odds and inventory before opening entries.</p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 px-3 text-xs font-bold text-slate-200 hover:bg-slate-800"><RefreshCw size={15} /> Refresh</button>
      </header>

      {!data ? <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Campaign settings could not be loaded.</div> : <>
        <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="grid content-center gap-1.5 text-xs font-semibold text-slate-300">Campaign ID<span className="font-mono text-sm text-white">{data.campaign.campaignId}</span></div>
          <label className="grid gap-1.5 text-xs font-semibold text-slate-300">Maximum free entries<input type="number" min="1" max="100000" value={maxEntries} onChange={(event) => setMaxEntries(event.target.value)} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white" /></label>
          <div className="grid content-center gap-1.5 text-xs font-semibold text-slate-300">Entries issued<span className="text-xl font-black text-white">{data.campaign.entriesIssued.toLocaleString()} / {data.campaign.maxEntries.toLocaleString()}</span></div>
          <div className="grid gap-2"><label className="flex items-center gap-3 self-center rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-sm font-bold text-slate-100"><input type="checkbox" checked={paidBoxEnabled} onChange={event => setPaidBoxEnabled(event.target.checked)} className="size-4 accent-sky-500" /> $1.29 Lucky Box enabled</label><label className="flex items-center gap-3 self-center rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-sm font-bold text-slate-100"><input type="checkbox" checked={campaignEnabled} onChange={(event) => setCampaignEnabled(event.target.checked)} className="size-4 accent-sky-500" /> Free promotion enabled</label></div>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><h2 className="text-lg font-extrabold text-slate-100">Isolated MLBB reward pool</h2><p className="mt-1 text-xs text-slate-400">Only active rewards participate. Active probabilities must total exactly 100%. Inventory limit 0 means unlimited.</p></div>
            <p className={"text-sm font-black " + (Math.abs(activeProbability - 100) < 0.001 ? "text-emerald-400" : "text-amber-300")}>Active odds: {activeProbability.toFixed(2)}%</p>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {rewards.map((reward) => (
              <article key={reward.rewardId} className="grid gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 md:grid-cols-[minmax(0,1fr)_145px]">
                <div className="min-w-0 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0"><h3 className="font-extrabold text-slate-100">{reward.rewardName}</h3><p className="mt-1 truncate font-mono text-[10px] text-slate-500">{reward.productSku}</p><p className="text-[10px] text-slate-500">{reward.catalogName || "Product not found"} · {reward.productAvailable ? "Available" : "Unavailable"}</p></div>
                    <label className="inline-flex shrink-0 items-center gap-2 text-xs font-semibold text-slate-300"><input type="checkbox" checked={reward.isActive} onChange={(event) => updateReward(reward.rewardId, { isActive: event.target.checked })} className="size-4 accent-sky-500" />Active</label>
                  </div>
                  <div className="flex items-center gap-3"><Image src={reward.productImage} alt="" width={56} height={56} className="size-14 rounded-lg border border-slate-700 bg-slate-950 object-contain p-1" /><span className="text-[10px] text-slate-500">Artwork: {reward.productImage}</span></div>
                </div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
                  <label className="grid gap-1 text-[11px] font-semibold text-slate-400">Probability %<input type="number" min="0" max="100" step="0.01" value={reward.probability} onChange={(event) => updateReward(reward.rewardId, { probability: Number(event.target.value) })} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-white" /></label>
                  <label className="grid gap-1 text-[11px] font-semibold text-slate-400">Reward inventory<input type="number" min={reward.awardedCount} max="1000000" step="1" value={reward.inventoryLimit} onChange={(event) => updateReward(reward.rewardId, { inventoryLimit: Number(event.target.value) })} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-white" /><small className="text-[10px] text-slate-500">{reward.inventoryLimit === 0 ? "Unlimited" : (Math.max(0, reward.inventoryLimit - reward.awardedCount) + " remaining")}</small></label>
                </div>
              </article>
            ))}
          </div>
          <button type="button" onClick={() => void save()} disabled={saving || !data} className="inline-flex h-11 items-center gap-2 rounded-xl bg-sky-600 px-5 text-sm font-extrabold text-white hover:bg-sky-500 disabled:opacity-60"><Save size={16} />{saving ? "Saving…" : "Save campaign"}</button>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div><h2 className="text-lg font-extrabold text-slate-100">Draw and delivery history</h2><p className="mt-1 text-xs text-slate-400">Provider-confirmed statuses and idempotent references. Retry is available only after a confirmed failure.</p></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="p-2">Player / Zone</th><th className="p-2">Reward / odds</th><th className="p-2">Delivery</th><th className="p-2">Delivery attempts</th><th className="p-2">Entered</th><th className="p-2">Action</th></tr></thead>
              <tbody>
                {data.entries.map((entry) => <tr key={entry.id} className="border-t border-slate-800 text-slate-300">
                  <td className="p-2"><strong>{entry.userId}</strong><small className="block text-slate-500">Zone {entry.zoneId} · {entry.playerName}</small></td>
                  <td className="p-2">{entry.rewardName}<small className="block text-slate-500">{entry.probability.toFixed(2)}%</small></td>
                  <td className="p-2"><strong className="capitalize">{entry.deliveryStatus.replace("_", " ")}</strong><small className="block text-slate-500">{entry.providerStatus || "Awaiting provider"}</small>{entry.deliveryError && <small className="block max-w-56 text-amber-300">{entry.deliveryError}</small>}</td>
                  <td className="p-2">{entry.deliveryAttempts?.map((attempt, index) => <small key={attempt.reference + "-" + index} className="block font-mono text-[9px] text-slate-500">{attempt.providerOrderId || attempt.reference} · {attempt.status}{attempt.error ? " · " + attempt.error : ""}</small>)}</td>
                  <td className="p-2">{new Date(entry.createdAt).toLocaleString()}</td>
                  <td className="p-2"><div className="flex gap-2"><button type="button" onClick={() => void deliveryAction(entry)} disabled={workingEntry === entry.id || entry.deliveryStatus === "delivered"} className="rounded-lg border border-slate-700 px-2 py-1.5 font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-40">{workingEntry === entry.id ? "Checking…" : "Reconcile"}</button>{entry.deliveryStatus === "failed" && <button type="button" onClick={() => void deliveryAction(entry, true)} disabled={workingEntry === entry.id} className="rounded-lg border border-amber-500/40 px-2 py-1.5 font-bold text-amber-200 hover:bg-amber-500/10 disabled:opacity-40">Safe retry</button>}</div></td>
                </tr>)}
              </tbody>
            </table>
            {!data.entries.length && <p className="p-6 text-center text-sm text-slate-500">No Mobile Legends draw entries yet.</p>}
          </div>
        </section>
      </>}
    </div>
  );
}
