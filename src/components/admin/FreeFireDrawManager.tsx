"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { FREE_FIRE_BOX_CONFIG, type FreeFireBoxType, type FreeFireRewardKey } from "@/lib/freeFireBoxConfig";

type RewardKey = FreeFireRewardKey;
interface ProductOption { key: RewardKey; productCode: string; name: string; price: number | null; image: string | null; isActive: boolean }
interface DrawReward { key: RewardKey; label: string; productCode: string; probability: number; inventoryLimit: number; awardedCount: number; isEnabled: boolean; image?: string | null }
interface DrawEntry { id: string; playerId: string; playerName: string | null; rewardLabel: string; probability: number; deliveryStatus: string; providerOrderId: string | null; providerStatus: string | null; deliveryError: string | null; createdAt: string }
interface DrawAdminData { campaign: { campaignId: string; isEnabled: boolean; paidBoxEnabled: boolean; maxEntries: number; entriesIssued: number; rewards: DrawReward[] }; products: ProductOption[]; entries: DrawEntry[] }

export function FreeFireDrawManager() {
  const [boxType, setBoxType] = useState<FreeFireBoxType>("standard");
  return <FreeFireDrawManagerContent key={boxType} boxType={boxType} onBoxTypeChange={setBoxType} />;
}

function FreeFireDrawManagerContent({ boxType, onBoxTypeChange }: { boxType: FreeFireBoxType; onBoxTypeChange: (value: FreeFireBoxType) => void }) {
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const [data, setData] = useState<DrawAdminData | null>(null);
  const [campaignId, setCampaignId] = useState("free-fire-launch");
  const [isEnabled, setIsEnabled] = useState(false);
  const [paidBoxEnabled, setPaidBoxEnabled] = useState(true);
  const [maxEntries, setMaxEntries] = useState("1000");
  const [rewards, setRewards] = useState<DrawReward[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reconciling, setReconciling] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/free-fire-draw?boxType=${boxType}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Unable to load campaign.");
      const result = json as DrawAdminData;
      setData(result);
      setCampaignId(result.campaign.campaignId);
      setIsEnabled(result.campaign.isEnabled);
      setPaidBoxEnabled(result.campaign.paidBoxEnabled !== false);
      setMaxEntries(String(result.campaign.maxEntries));
      setRewards(config.rewardKeys.map((key) => result.campaign.rewards.find((reward) => reward.key === key) || {
        key, label: key, productCode: "", probability: 0, inventoryLimit: 0, awardedCount: 0, isEnabled: true,
      }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load campaign.");
    } finally {
      setLoading(false);
    }
  }, [boxType, config]);

  useEffect(() => { void load(); }, [load]);

  const enabledProbability = useMemo(() => rewards.filter((reward) => reward.isEnabled).reduce((sum, reward) => sum + Number(reward.probability || 0), 0), [rewards]);

  const updateReward = (key: RewardKey, patch: Partial<DrawReward>) => {
    setRewards((current) => current.map((reward) => reward.key === key ? { ...reward, ...patch } : reward));
  };

  const save = async () => {
    if (Math.abs(enabledProbability - 100) > 0.001) {
      toast.error("Enabled reward probabilities must total exactly 100%.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/admin/free-fire-draw", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boxType, campaignId, isEnabled, paidBoxEnabled, maxEntries: Number(maxEntries), rewards }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Unable to save campaign.");
      toast.success("Free Fire draw settings saved.");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save campaign.");
    } finally {
      setSaving(false);
    }
  };

  const reconcile = async (entryId: string) => {
    setReconciling(entryId);
    try {
      const response = await fetch("/api/admin/free-fire-draw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Delivery status could not be reconciled.");
      toast.success(`Delivery status: ${json.deliveryStatus}`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Delivery reconciliation failed.");
      await load();
    } finally {
      setReconciling(null);
    }
  };

  if (loading && !data) return <div className="p-8 text-sm text-slate-400">Loading Free Fire Draw settings…</div>;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.15em] text-emerald-500">Promotions</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black text-slate-100"><Sparkles size={22} /> Free Fire Draws</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">Configure reward products, inventory and disclosed odds for the selected box.</p>
          <label className="mt-4 flex items-center gap-3 text-sm text-slate-300">Box<select value={boxType} disabled={saving || loading} onChange={event => onBoxTypeChange(event.target.value as FreeFireBoxType)} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-white"><option value="standard">Standard · $0.69</option><option value="vip">VIP · $1.99</option></select></label>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 px-3 text-xs font-bold text-slate-200 hover:bg-slate-800"><RefreshCw size={15} /> Refresh</button>
      </header>

      {!data ? <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Campaign settings could not be loaded.</div> : <>
        <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1.5 text-xs font-semibold text-slate-300">Campaign ID<input value={campaignId} onChange={(event) => setCampaignId(event.target.value)} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white" /></label>
          <label className="grid gap-1.5 text-xs font-semibold text-slate-300">Maximum entries<input type="number" min="1" max="100000" value={maxEntries} onChange={(event) => setMaxEntries(event.target.value)} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white" /></label>
          <div className="grid content-center gap-1.5 text-xs font-semibold text-slate-300">Entries issued<span className="text-xl font-black text-white">{data.campaign.entriesIssued.toLocaleString()} / {data.campaign.maxEntries.toLocaleString()}</span></div>
          <div className="grid gap-2 self-center">
            <label className="flex items-center gap-3 rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-sm font-bold text-slate-100"><input type="checkbox" checked={paidBoxEnabled} onChange={(event) => setPaidBoxEnabled(event.target.checked)} className="size-4 accent-emerald-500" /> ${config.price.toFixed(2)} Lucky Box enabled</label>
            {boxType === "standard" && <label className="flex items-center gap-3 rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-sm font-bold text-slate-100"><input type="checkbox" checked={isEnabled} onChange={(event) => setIsEnabled(event.target.checked)} className="size-4 accent-emerald-500" /> Free promotion enabled</label>}
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><h2 className="text-lg font-extrabold text-slate-100">Reward pool</h2><p className="mt-1 text-xs text-slate-400">Winning odds for enabled rewards must total 100%. Inventory limit 0 means unlimited.</p></div>
            <p className={`text-sm font-black ${Math.abs(enabledProbability - 100) < 0.001 ? "text-emerald-400" : "text-amber-300"}`}>Enabled odds: {enabledProbability.toFixed(2)}%</p>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {rewards.map((reward) => {
              const options = data.products.filter((product) => product.key === reward.key);
              const selected = options.find((product) => product.productCode === reward.productCode);
              return <article key={reward.key} className="grid gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 md:grid-cols-[minmax(0,1fr)_145px]">
                <div className="min-w-0 space-y-3">
                  <div className="flex items-center justify-between gap-2"><div><h3 className="font-extrabold text-slate-100">{reward.label}</h3><p className="mt-1 truncate text-[11px] text-slate-500">{selected?.name || "No matching live product"}{selected?.price ? ` · $${selected.price.toFixed(2)}` : ""}</p></div><label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-300"><input type="checkbox" checked={reward.isEnabled} onChange={(event) => updateReward(reward.key, { isEnabled: event.target.checked })} className="size-4 accent-emerald-500" />Enabled</label></div>
                  <label className="grid gap-1 text-[11px] font-semibold text-slate-400">Configured catalog product<select value={reward.productCode} onChange={(event) => updateReward(reward.key, { productCode: event.target.value })} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs text-slate-100"><option value="">Choose product</option>{options.map((product) => <option key={product.productCode} value={product.productCode}>{product.name} · {product.isActive ? "Available" : "Unavailable"}</option>)}</select></label>
                  <label className="grid gap-1 text-[11px] font-semibold text-slate-400">Reward artwork URL or /images path<input value={reward.image || ""} onChange={(event) => updateReward(reward.key, { image: event.target.value })} placeholder={selected?.image || "/images/packages/freefire-weekly-transparent.webp"} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs text-slate-100" /></label>
                </div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
                  <label className="grid gap-1 text-[11px] font-semibold text-slate-400">Probability %<input type="number" min="0" max="100" step="0.01" value={reward.probability} onChange={(event) => updateReward(reward.key, { probability: Number(event.target.value) })} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-white" /></label>
                  <label className="grid gap-1 text-[11px] font-semibold text-slate-400">Reward inventory<input type="number" min="0" max="1000000" step="1" value={reward.inventoryLimit} onChange={(event) => updateReward(reward.key, { inventoryLimit: Number(event.target.value) })} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-white" /><small className="text-[10px] text-slate-500">{reward.inventoryLimit === 0 ? "Unlimited" : `${Math.max(0, reward.inventoryLimit - reward.awardedCount)} left`}</small></label>
                </div>
              </article>;
            })}
          </div>
          <button type="button" onClick={() => void save()} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-extrabold text-white hover:bg-emerald-500 disabled:opacity-60"><Save size={16} />{saving ? "Saving…" : "Save draw settings"}</button>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-extrabold text-slate-100">Recent entries and delivery</h2><p className="mt-1 text-xs text-slate-400">Actual provider status; reconciliation reuses the same provider idempotency key.</p></div><a href="/admin/orders" className="text-xs font-bold text-sky-400 hover:underline">View paid orders</a></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="p-2">Player</th><th className="p-2">Reward / odds</th><th className="p-2">Delivery</th><th className="p-2">Provider reference</th><th className="p-2">Entered</th><th className="p-2">Action</th></tr></thead>
              <tbody>{data.entries.map((entry) => <tr key={entry.id} className="border-t border-slate-800 text-slate-300"><td className="p-2"><strong>{entry.playerId}</strong><small className="block text-slate-500">{entry.playerName || "Verified Player"}</small></td><td className="p-2">{entry.rewardLabel}<small className="block text-slate-500">{entry.probability.toFixed(2)}%</small></td><td className="p-2"><span className="font-bold capitalize">{entry.deliveryStatus.replace("_", " ")}</span>{entry.providerStatus && <small className="block text-slate-500">Provider: {entry.providerStatus}</small>}{entry.deliveryError && <small className="block max-w-52 text-amber-300">{entry.deliveryError}</small>}</td><td className="p-2 font-mono text-[10px]">{entry.providerOrderId || "Awaiting provider"}</td><td className="p-2">{new Date(entry.createdAt).toLocaleString()}</td><td className="p-2"><button type="button" onClick={() => void reconcile(entry.id)} disabled={reconciling === entry.id || entry.deliveryStatus === "delivered"} className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-40">{reconciling === entry.id ? "Checking…" : "Reconcile"}</button></td></tr>)}</tbody>
            </table>
            {!data.entries.length && <p className="p-6 text-center text-sm text-slate-500">No free draw entries yet.</p>}
          </div>
        </section>
      </>}
    </div>
  );
}
