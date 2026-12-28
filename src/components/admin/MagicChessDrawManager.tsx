"use client";

import { useCallback, useEffect, useState } from "react";
import { DrawEditor } from "./DrawEditor";
import type { Reward } from "./DrawEditor";
import { toast } from "sonner";
import { MAGIC_CHESS_BOX } from "@/lib/magicChessBoxConfig";
import { hasValidMagicChessOdds } from "@/lib/magicChessOdds";
interface Dashboard {
  campaign: { campaignId: string; paidBoxEnabled: boolean; maxEntries: number; entriesIssued: number };
  rewards: Reward[];
}

const endpoint = "/api/admin/magic-chess-draw";

export function MagicChessDrawManager() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [paidBoxEnabled, setPaidBoxEnabled] = useState(false);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [maxEntries, setMaxEntries] = useState("1000");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Unable to load the campaign.");
      const result = json as Dashboard;
      setData(result);
      setPaidBoxEnabled(result.campaign.paidBoxEnabled);
      setRewards(result.rewards);
      setMaxEntries(String(result.campaign.maxEntries));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load the campaign.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (paidBoxEnabled && !hasValidMagicChessOdds(rewards)) {
      toast.error("Active reward odds must total exactly 100% before enabling the box.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paidBoxEnabled, maxEntries: Number(maxEntries), rewards }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || "Unable to save campaign settings.");
      toast.success("Magic Chess: Go Go campaign settings saved.");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save campaign settings.");
    } finally { setSaving(false); }
  };

  if (loading && !data) return <p className="p-8 text-sm text-slate-400">Loading Magic Chess: Go Go campaign…</p>;

  const changed = data && (paidBoxEnabled !== data.campaign.paidBoxEnabled ||
    maxEntries !== String(data.campaign.maxEntries) ||
    rewards.some((reward, index) => reward !== data.rewards[index] && (
      reward.isActive !== data.rewards[index].isActive ||
      reward.probability !== data.rewards[index].probability ||
      reward.inventoryLimit !== data.rewards[index].inventoryLimit
    )));

  return <DrawEditor game="magic-chess" rewards={rewards} saved={data?.rewards ?? []}
    setRewards={setRewards} campaign={data?.campaign} maxEntries={maxEntries} setMaxEntries={setMaxEntries}
    paidBoxEnabled={paidBoxEnabled} setPaidBoxEnabled={setPaidBoxEnabled} price={MAGIC_CHESS_BOX.price}
    changed={Boolean(changed)} loading={loading} saving={saving} save={save} load={load} />;
}
