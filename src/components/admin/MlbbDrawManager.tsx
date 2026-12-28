"use client";

import { MLBB_BOX } from "@/lib/mlbbBoxConfig";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DrawEditor } from "./DrawEditor";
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
interface Dashboard {
  campaign: { campaignId: string; isEnabled: boolean; paidBoxEnabled: boolean; maxEntries: number; entriesIssued: number };
  rewards: Reward[];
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

  const save = async () => {
    if (paidBoxEnabled && !rewards.some(reward => reward.rewardId === "55-diamonds" && reward.isActive)) {
      toast.error("Activate 55 Diamonds before enabling the paid box.");
      return;
    }
    if (campaignEnabled && (rewards.filter(reward => reward.isActive).length < 2 || Math.abs(activeProbability - 100) > 0.001)) {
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

  if (loading && !data) return <div className="p-8 text-sm text-slate-400">Loading Mobile Legends campaign…</div>;

  return (
    <DrawEditor
      game="mlbb"
      campaign={data?.campaign}
      price={MLBB_BOX.price}
      rewards={rewards}
      saved={data?.rewards ?? []}
      setRewards={setRewards}
      promotion={{ enabled: campaignEnabled, set: setCampaignEnabled }}
      maxEntries={maxEntries}
      setMaxEntries={setMaxEntries}
      paidBoxEnabled={paidBoxEnabled}
      setPaidBoxEnabled={setPaidBoxEnabled}
      changed={Boolean(data && (campaignEnabled !== data.campaign.isEnabled || paidBoxEnabled !== data.campaign.paidBoxEnabled ||
        maxEntries !== String(data.campaign.maxEntries) || rewards.some(reward => {
          const original = data.rewards.find(item => item.rewardId === reward.rewardId);
          return original?.isActive !== reward.isActive || original.probability !== reward.probability || original.inventoryLimit !== reward.inventoryLimit;
        })))}
      loading={loading}
      saving={saving}
      save={save}
      load={load}
    />
  );
}
