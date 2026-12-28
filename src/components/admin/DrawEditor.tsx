import styles from "./MagicChessDrawManager.module.css";
import Image from "next/image";
import Link from "next/link";
import { RefreshCw, Save, Sparkles } from "lucide-react";
import { hasValidMagicChessOdds, magicChessBasisPoints, splitMagicChessOdds, MAGIC_CHESS_DEFAULT_ODDS } from "@/lib/magicChessOdds";

export interface Reward {
    rewardId: string; rewardName: string; productSku: string; productImage: string; probability: number;
    inventoryLimit: number; awardedCount: number; isActive: boolean;
    details?: React.ReactNode; productAvailable: boolean; catalogName: string | null;
}

const games = {
  "free-fire": { name: "Free Fire", href: "/admin/free-fire-draw?boxType=standard", publicCategory: "free-fire" },
  "free-fire-lite": { name: "Free Fire Lite", href: "/admin/free-fire-draw?boxType=lite", publicCategory: "lite" },
  "free-fire-vip": { name: "Free Fire VIP", href: "/admin/free-fire-draw?boxType=vip", publicCategory: "vip" },
  mlbb: { name: "Mobile Legends", href: "/admin/mlbb-draw", publicCategory: "mobile-legends" },
  "magic-chess": { name: "Magic Chess: Go Go", href: "/admin/magic-chess-draw", publicCategory: "magic-chess" },
} as const;

interface EditorProps {
  game: keyof typeof games;
  rewards: Reward[];
  saved: Reward[];
  setRewards: (next: Reward[]) => void;
  campaign: {campaignId: string; entriesIssued: number} | undefined;
  maxEntries: string;
  setMaxEntries: (value: string) => void;
  paidBoxEnabled: boolean;
  setPaidBoxEnabled: (value: boolean) => void;
  promotion?: {enabled: boolean; set: (value: boolean) => void};
  campaignInput?: React.ReactNode;
  selector?: React.ReactNode;
  price: number;
  changed: boolean;
  loading: boolean;
  saving: boolean;
  save: () => void;
  load: () => void;
}

export function DrawEditor({ game, rewards, saved, setRewards, campaign, maxEntries, setMaxEntries,
  paidBoxEnabled, setPaidBoxEnabled, promotion, campaignInput, selector, price, changed,
  loading, saving, save, load }: EditorProps) {
  const active = rewards.filter(reward => reward.isActive);
  const invalidChance = rewards.some(reward => magicChessBasisPoints(reward.probability) === null);
  const points = active.reduce((sum, reward) => sum + Math.round(reward.probability * 100), 0);
  const remaining = 10_000 - points;
  const summary = invalidChance
    ? "Enter chances from 0 to 100 with up to two decimal places."
    : "Active odds: " + (points / 100).toFixed(2) + "% / 100%" +
      (remaining ? " | " + (Math.abs(remaining) / 100).toFixed(2) + (remaining > 0 ? "% left to assign" : "% over total") : "");
  const busy = loading || saving;

  const updateReward = (id: string, patch: Partial<Reward>) =>
    setRewards(rewards.map(item => item.rewardId === id ? {...item, ...patch} : item));
  const requireTotal = game.startsWith("free-fire") || (game === "mlbb" ? promotion?.enabled : paidBoxEnabled);
  const confirmLeave = () => !changed || window.confirm("Discard unsaved changes?");
  const valid = hasValidMagicChessOdds(rewards);
  return <div className={styles.editor}>
    <nav className={styles.actions} aria-label="Lucky Draw games">
      {Object.entries(games).map(([key, info]) => <Link key={key} href={info.href}
        aria-current={key === game ? "page" : undefined} onNavigate={event => {
          if (busy || !confirmLeave()) event.preventDefault();
        }}>{info.name}</Link>)}
    </nav>
    <div className={styles.line}>
      <div>
        <small className={styles.kicker}><Sparkles size={15} /> Lucky Draw</small>
        <h1>{games[game].name}</h1>{selector}
      </div>
      <div className={styles.actions}>
        <Link href={"/lucky-draw?category=" + games[game].publicCategory} target="_blank" rel="noopener noreferrer">View draw ↗</Link>
        <button disabled={busy} onClick={() => {
          if (!changed || window.confirm("Discard unsaved changes and refresh?")) void load();
        }}><RefreshCw size={14} /> Refresh</button>
      </div>
    </div>
    {!campaign ? <p role="alert">Campaign settings could not be loaded. Try refreshing.</p> : <>
      <fieldset disabled={busy} className={styles.settings}>
        {campaignInput ?? <div><small>Campaign</small><strong>{campaign.campaignId}</strong></div>}
        <div><small>Issued or reserved</small>
          <strong>{campaign.entriesIssued.toLocaleString()} / {Number(maxEntries).toLocaleString()}</strong>
          <progress value={campaign.entriesIssued} max={Math.max(1, Number(maxEntries))} aria-label="Entries used" />
        </div>
        <label>Entry limit<input type="number" min="1" max="100000" value={maxEntries} onChange={event => setMaxEntries(event.target.value)} /></label>
        <div className="grid gap-2"><label className={styles.toggle}>
          <input type="checkbox" role="switch" checked={paidBoxEnabled} onChange={event => setPaidBoxEnabled(event.target.checked)} />
          <span>${price.toFixed(2)} Lucky Box<small>{paidBoxEnabled ? "Enabled" : "Paused"}</small></span>
        </label>
        {promotion && <label className={styles.toggle}>
          <input type="checkbox" role="switch" checked={promotion.enabled} onChange={event => promotion.set(event.target.checked)} />
          Free promotion
        </label>}</div>
      </fieldset>
      <fieldset disabled={busy} className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.line}>
            <h2>{game === "mlbb" ? "Free promotion odds" : "Prize odds"} <small>{active.length} of {rewards.length} active</small></h2>
            <div className={styles.actions}>
              {game === "magic-chess" && <button onClick={() => setRewards(rewards.map(reward => ({
                ...reward, probability: MAGIC_CHESS_DEFAULT_ODDS[reward.rewardId] ?? 0,
                isActive: (MAGIC_CHESS_DEFAULT_ODDS[reward.rewardId] ?? 0) > 0,
              })))}>Default odds</button>}
              <button disabled={!active.length} onClick={() => setRewards(splitMagicChessOdds(rewards))}>Split equally</button>
              <button onClick={() => setRewards(rewards.map(reward => {
                const original = saved.find(item => item.rewardId === reward.rewardId);
                return original ? {...reward, probability: original.probability, isActive: original.isActive} : reward;
              }))}>Restore saved odds</button>
            </div>
          </div>
          {game === "mlbb" && <p>Paid boxes guarantee 55 Diamonds. Keep that prize active. Free promotions need two or more active prizes with positive odds.</p>}
          {(game.startsWith("free-fire")) && <p>Keep all prizes active for paid boxes. Use 0% to exclude a prize from winning.</p>}
          <p>Active chances must total 100%. Set stock to 0 for unlimited supply. Sales pause if a winning prize runs out.</p>
        </div>
        <div className={styles.columns} aria-hidden="true">
          <span>Prize</span><span>Win chance</span><span>Stock limit</span><span>Inventory</span><span>Active</span>
        </div>
        {rewards.map(reward => {
          const balancedChance = (Math.round(reward.probability * 100) + remaining) / 100;
          const stock = Math.max(0, reward.inventoryLimit - reward.awardedCount);
          const available = reward.productAvailable && (!reward.inventoryLimit || stock > 0);
          return <div className={styles.row} key={reward.rewardId}>
            <div className={styles.prize} title={reward.productSku}>
              {reward.productImage && <Image unoptimized src={reward.productImage} alt="" width={44} height={44} />}
              <div><strong>{reward.rewardName}</strong>
                <small data-ok={available}>{available ? "Available" : reward.productAvailable ? "Out of stock" : "Unavailable"}</small>{reward.details}
              </div>
            </div>
            <div className={styles.chance}><span>Win chance</span>
              <div className={styles.percent}>
                <input aria-label={reward.rewardName + " chance (%)"} type="number" min="0" max="100" step="0.01" value={reward.probability}
                  onChange={event => {
                    const nextProb = Number(event.target.value);
                    updateReward(reward.rewardId, nextProb > 0 && !reward.isActive ? { probability: nextProb, isActive: true } : { probability: nextProb });
                  }} />
                <b>%</b>
              </div>
              <progress aria-label={reward.rewardName + " share"} max="100" value={reward.isActive ? reward.probability : 0} />
              {reward.isActive && !invalidChance && remaining !== 0 && balancedChance >= 0 &&
                <button className={styles.balance} type="button" onClick={() => updateReward(reward.rewardId, { probability: balancedChance })}>
                  Balance to {balancedChance.toFixed(2)}%
                </button>}
            </div>
            <label><span>Stock limit</span>
              <input aria-label={reward.rewardName + " stock limit"} type="number" min="0" max="1000000" step="1" value={reward.inventoryLimit}
                onChange={event => updateReward(reward.rewardId, { inventoryLimit: Number(event.target.value) })} />
            </label>
            <div className={styles.stock}>{reward.inventoryLimit ? stock + " left" : "Unlimited"}<small>{reward.awardedCount} awarded or reserved</small></div>
            <input type="checkbox" role="switch" aria-label={reward.rewardName + " active"} checked={reward.isActive}
              onChange={event => updateReward(reward.rewardId, { isActive: event.target.checked })} />
          </div>;
        })}
      </fieldset>
      <div className={styles.dock}>
        <div role="status" data-ok={valid}>{summary}<small>{changed ? "Unsaved changes" : "Saved settings"}</small></div>
        <button onClick={() => void save()} disabled={busy || !changed || invalidChance || (requireTotal && !valid)}>
          <Save size={16} />{saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </>}
  </div>;
}