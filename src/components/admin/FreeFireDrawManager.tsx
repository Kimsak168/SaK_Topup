"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DrawEditor } from "./DrawEditor";
import { toast } from "sonner";
import { FREE_FIRE_BOX_CONFIG, FREE_FIRE_BOX_REWARD_LABELS, type FreeFireBoxType, type FreeFireRewardKey } from "@/lib/freeFireBoxConfig";

type RewardKey = FreeFireRewardKey;
interface ProductOption { key: RewardKey; productCode: string; name: string; price: number | null; image: string | null; isActive: boolean }
interface DrawReward { key: RewardKey; label: string; productCode: string; probability: number; inventoryLimit: number; awardedCount: number; isEnabled: boolean; image?: string | null }
interface DrawAdminData { campaign: { campaignId: string; isEnabled: boolean; paidBoxEnabled: boolean; maxEntries: number; entriesIssued: number; rewards: DrawReward[] }; products: ProductOption[] }

export function FreeFireDrawManager({ boxType = "standard" }: { boxType?: FreeFireBoxType }) {
  return <FreeFireDrawManagerContent key={boxType} boxType={boxType} />;
}

function FreeFireDrawManagerContent({ boxType }: { boxType: FreeFireBoxType }) {
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const [data, setData] = useState<DrawAdminData | null>(null);
  const [campaignId, setCampaignId] = useState(boxType === "vip" ? "free-fire-vip-launch" : "free-fire-launch");
  const [isEnabled, setIsEnabled] = useState(false);
  const [paidBoxEnabled, setPaidBoxEnabled] = useState(true);
  const [maxEntries, setMaxEntries] = useState("1000");
  const [saved, setSaved] = useState<DrawReward[]>([]);
  const [rewards, setRewards] = useState<DrawReward[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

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
      const initial = config.rewardKeys.map((key) => {
        const existing = result.campaign.rewards.find((reward) => reward.key === key);
        if (existing) return existing;
        const matchedProduct = result.products.find((product) => product.key === key);
        return {
          key,
          label: FREE_FIRE_BOX_REWARD_LABELS[key] || key,
          productCode: matchedProduct?.productCode || "",
          probability: 0,
          inventoryLimit: 0,
          awardedCount: 0,
          isEnabled: false,
        };
      });
      setSaved(initial);
      setRewards(initial);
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

  if (loading && !data) return <div className="p-8 text-sm text-slate-400">Loading Lucky Draw settings…</div>;

  const changed = Boolean(data && (campaignId !== data.campaign.campaignId || isEnabled !== data.campaign.isEnabled ||
    paidBoxEnabled !== data.campaign.paidBoxEnabled || maxEntries !== String(data.campaign.maxEntries) ||
    JSON.stringify(rewards) !== JSON.stringify(saved)));
  const normalize = (reward: DrawReward) => {
    const selected = data?.products.find(product => product.key === reward.key && product.productCode === reward.productCode);
    const image = reward.image || selected?.image || "";
    return {
      rewardId: reward.key, rewardName: reward.label, productSku: reward.productCode,
      productImage: /^\/(?!\/)|^https:\/\//.test(image) ? image : "",
      productAvailable: Boolean(selected?.isActive), catalogName: selected?.name ?? null,
      probability: reward.probability, isActive: reward.isEnabled, inventoryLimit: reward.inventoryLimit, awardedCount: reward.awardedCount,
    };
  };

  return (
    <DrawEditor
      game={boxType === "vip" ? "free-fire-vip" : "free-fire"}
      campaign={data?.campaign}
      price={config.price}
      campaignInput={<label>Campaign ID<input value={campaignId} onChange={event => setCampaignId(event.target.value)} /></label>}
      promotion={boxType === "standard" ? { enabled: isEnabled, set: setIsEnabled } : undefined}
      maxEntries={maxEntries}
      setMaxEntries={setMaxEntries}
      paidBoxEnabled={paidBoxEnabled}
      setPaidBoxEnabled={setPaidBoxEnabled}
      changed={changed}
      loading={loading}
      saving={saving}
      save={save}
      load={load}
      saved={saved.map(normalize)}
      rewards={rewards.map(reward => {
        const options = data?.products.filter(product => product.key === reward.key) ?? [];
        const selected = options.find(product => product.productCode === reward.productCode);
        return {
          ...normalize(reward),
          details: (
            <details>
              <summary>Product &amp; artwork</summary>
              <label className="grid gap-1 text-[11px] font-semibold text-slate-400">
                Configured catalog product
                <select value={reward.productCode} onChange={(event) => updateReward(reward.key, { productCode: event.target.value })} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs text-slate-100">
                  <option value="">Choose product</option>
                  {options.map((product) => (
                    <option key={product.productCode} value={product.productCode}>
                      {product.name} · {product.isActive ? "Available" : "Unavailable"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-[11px] font-semibold text-slate-400">
                Reward artwork URL or /images path
                <input value={reward.image || ""} onChange={(event) => updateReward(reward.key, { image: event.target.value })} placeholder={selected?.image || "/images/packages/ff-weekly.webp"} className="h-10 rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs text-slate-100" />
              </label>
            </details>
          ),
        };
      })}
      setRewards={next => setRewards(rewards.map((reward, index) => ({
        ...reward,
        probability: next[index].probability,
        inventoryLimit: next[index].inventoryLimit,
        isEnabled: next[index].isActive,
      })))}
    />
  );
}
