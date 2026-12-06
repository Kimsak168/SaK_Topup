"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDrawResultDialog } from "./useDrawResultDialog";
import { LuckyDrawPaymentNotice } from "./LuckyDrawPaymentNotice";
import { LuckyDrawHelp, LuckyDrawIntro, LuckyDrawProgress, LuckyDrawReceiptTools } from "./LuckyDrawGuide";
import { fetchDrawJson } from "./drawRequest";
import { Check, CheckCircle2, LoaderCircle, ShieldCheck, Sparkles, Trophy, X } from "lucide-react";
import styles from "./FreeFireDraw.module.css";

interface Reward {
  rewardId: string;
  rewardName: string;
  productImage: string;
  probability: number | null;
  inventoryRemaining: number | null;
  isActive: boolean;
  available: boolean;
}
interface DrawEntry {
  id: string;
  campaignId: string;
  userId: string;
  zoneId: string;
  playerName: string;
  rewardId: string;
  rewardName: string;
  probability: number;
  deliveryStatus: string;
  providerStatus?: string | null;
  deliveryNotice?: string | null;
  simulated?: boolean;
}
interface Campaign {
  isOpen: boolean;
  campaignStatus: string;
  oddsConfigured: boolean;
  entriesRemaining: number;
  notice: string | null;
  rewards: Reward[];
}

const SESSION_KEY = "riel-mlbb-draw-entry";
const MLBB_PASS_ARTWORK = "/images/lucky-draw/mlbb-diamond-pass.png";
const REWARD_DEFAULTS: Reward[] = [
  { rewardId: "weekly-diamond-pass", rewardName: "Weekly Diamond Pass", productImage: "/images/packages/mlbb-diamond-pass.webp", probability: null, inventoryRemaining: null, isActive: true, available: true },
  { rewardId: "55-diamonds", rewardName: "55 Diamonds", productImage: "/images/mlbb-diamond.webp", probability: null, inventoryRemaining: null, isActive: true, available: true },
  { rewardId: "343-diamonds", rewardName: "343 Diamonds", productImage: "/images/mlbb-diamond.webp", probability: null, inventoryRemaining: null, isActive: true, available: true },
  { rewardId: "2987-diamonds", rewardName: "2987 Diamonds", productImage: "/images/mlbb-diamond.webp", probability: null, inventoryRemaining: null, isActive: true, available: true },
];

function deliveryLabel(status?: string) {
  if (status === "simulated") return "Simulated delivery · no prize sent";
  if (status === "delivered") return "Delivered";
  if (status === "processing" || status === "selected") return "Delivery processing";
  if (status === "failed") return "Delivery failed · admin review";
  if (status === "manual_review") return "Delivery under review";
  return "Delivery status pending";
}

function createSandboxEntry(rewards: Reward[], account: { userId: string; zoneId: string; playerName: string }, useConfiguredOdds: boolean): DrawEntry {
  const randomValues = crypto.getRandomValues(new Uint32Array(2));
  const activeRewards = rewards.filter((reward) => reward.isActive);
  const basisPoints = activeRewards.map((reward) => Math.round((reward.probability || 0) * 100));
  const useWeights = useConfiguredOdds && activeRewards.length > 1 && basisPoints.reduce((sum, value) => sum + value, 0) === 10_000;
  let selected: Reward;
  if (useWeights) {
    let roll = randomValues[0] % 10_000;
    let index = 0;
    while (index < activeRewards.length - 1 && roll >= basisPoints[index]) {
      roll -= basisPoints[index];
      index += 1;
    }
    selected = activeRewards[index];
  } else {
    selected = rewards[randomValues[0] % rewards.length];
  }
  const reference = Array.from(randomValues, (value) => value.toString(36)).join("").toUpperCase();
  return {
    id: "SIM-" + reference,
    campaignId: "sandbox-preview",
    userId: account.userId,
    zoneId: account.zoneId,
    playerName: account.playerName,
    rewardId: selected.rewardId,
    rewardName: selected.rewardName,
    probability: selected.probability || 0,
    deliveryStatus: "simulated",
    providerStatus: "sandbox_payment_and_delivery",
    deliveryNotice: "Sandbox only. No payment was processed and no provider order or prize delivery occurred.",
    simulated: true,
  };
}

export function MlbbDraw({ modalMode = false, sandboxPreview = false }: { modalMode?: boolean; sandboxPreview?: boolean }) {
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [campaignLoading, setCampaignLoading] = useState(!sandboxPreview);
  const [campaignError, setCampaignError] = useState(false);
  const [userId, setUserId] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [verifiedAccount, setVerifiedAccount] = useState<{ userId: string; zoneId: string; playerName: string } | null>(null);
  const [verificationMessage, setVerificationMessage] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [entering, setEntering] = useState(false);
  const [highlightedReward, setHighlightedReward] = useState<string | null>(null);
  const [entry, setEntry] = useState<DrawEntry | null>(null);
  const [showResult, setShowResult] = useState(false);
  const closeResult = useCallback(() => setShowResult(false), []);
  const resultRef = useDrawResultDialog(showResult, closeResult);
  const animationRef = useRef(false);
  const userInputId = modalMode ? "mlbb-modal-user-id" : "mlbb-user-id";
  const zoneInputId = modalMode ? "mlbb-modal-zone-id" : "mlbb-zone-id";
  const statusId = modalMode ? "mlbb-modal-verification-status" : "mlbb-verification-status";
  const headingId = modalMode ? "mlbb-modal-draw-title" : "mlbb-draw-title";
  const rewardCards = REWARD_DEFAULTS.map((fallback) => campaign?.rewards.find((item) => item.rewardId === fallback.rewardId) || fallback);

  useEffect(() => () => { animationRef.current = false; }, []);

  const loadCampaign = useCallback(async () => {
    setCampaignLoading(true);
    setCampaignError(false);
    try {
      const { response, data } = await fetchDrawJson("/api/mlbb-draw", { cache: "no-store" });
      if (!response.ok || !data.success) throw new Error(data.error || "Unable to load the Mobile Legends draw.");
      setCampaign({
        isOpen: data.isOpen,
        campaignStatus: data.campaignStatus || (data.isOpen ? "Open" : "Disabled"),
        oddsConfigured: data.oddsConfigured,
        entriesRemaining: data.entriesRemaining,
        notice: data.notice || null,
        rewards: data.rewards || [],
      });
    } catch {
      setCampaignError(true);
      setCampaign({ isOpen: false, campaignStatus: "Status unavailable", oddsConfigured: false, entriesRemaining: 0, notice: "The Mobile Legends draw is temporarily unavailable.", rewards: [] });
    } finally {
      setCampaignLoading(false);
    }
  }, []);

  const restoreEntry = useCallback(async () => {
    try {
      const saved = sessionStorage.getItem(SESSION_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as { entryId?: string; userId?: string; zoneId?: string };
      if (!parsed.entryId || !parsed.userId || !parsed.zoneId) return;
      setUserId(parsed.userId);
      setZoneId(parsed.zoneId);
      const { response, data } = await fetchDrawJson("/api/mlbb-draw", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      if (response.ok && data.success) {
        setEntry(data.entry);
        setVerifiedAccount({ userId: data.entry.userId, zoneId: data.entry.zoneId, playerName: data.entry.playerName });
        setHighlightedReward(data.entry.rewardId);
      }
    } catch {
      // The entry and selected reward remain recorded server-side.
    }
  }, []);

  useEffect(() => {
    if (!sandboxPreview) {
      void loadCampaign();
      void restoreEntry();
    }
  }, [loadCampaign, restoreEntry, sandboxPreview]);

  useEffect(() => {
    if (!entry || !["selected", "processing"].includes(entry.deliveryStatus)) return;
    const timer = window.setInterval(async () => {
      try {
        const { response, data } = await fetchDrawJson("/api/mlbb-draw", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entryId: entry.id, userId: entry.userId, zoneId: entry.zoneId }),
        });
        if (response.ok && data.success) setEntry(data.entry);
      } catch {
        // Keep the most recent provider-confirmed state visible until polling recovers.
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [entry]);

  const verifyAccount = async () => {
    const cleanUserId = userId.trim();
    const cleanZoneId = zoneId.trim();
    if (!/^\d{6,20}$/.test(cleanUserId) || !/^\d{4,5}$/.test(cleanZoneId)) {
      setVerifiedAccount(null);
      setVerificationMessage("Enter a valid User ID and 4–5 digit Zone ID.");
      return;
    }
    setVerifying(true);
    setVerifiedAccount(null);
    setVerificationMessage("");
    try {
      const { response, data } = await fetchDrawJson("/api/player/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier: "vngzz2",
          code: "mlbb",
          productId: "MLBB_Diamond_Pass",
          userId: cleanUserId,
          serverId: cleanZoneId,
        }),
      });
      if (!response.ok || !data.success) throw new Error(data.message || "Unable to verify this Mobile Legends account.");
      const playerName = data.playerName || data.username || "Verified Player";
      setUserId(cleanUserId);
      setZoneId(cleanZoneId);
      setVerifiedAccount({ userId: cleanUserId, zoneId: cleanZoneId, playerName });
      setVerificationMessage("Account verified: " + playerName);
    } catch (error) {
      setVerificationMessage(error instanceof Error ? error.message : "Account verification is unavailable.");
    } finally {
      setVerifying(false);
    }
  };

  const animateToReward = async (rewardId: string) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setHighlightedReward(rewardId);
      setShowResult(true);
      return;
    }
    const target = rewardCards.findIndex((reward) => reward.rewardId === rewardId);
    if (target < 0) {
      setShowResult(true);
      return;
    }
    animationRef.current = true;
    let current = rewardCards.length - 1;
    const steps = 20 + ((target - current + rewardCards.length) % rewardCards.length);
    for (let step = 0; step < steps; step += 1) {
      if (!animationRef.current) break;
      current = (current + 1) % rewardCards.length;
      setHighlightedReward(rewardCards[current].rewardId);
      const progress = (step + 1) / steps;
      await new Promise((resolve) => window.setTimeout(resolve, 48 + Math.pow(progress, 3) * 440));
    }
    if (animationRef.current) {
      setHighlightedReward(rewardId);
      setShowResult(true);
    }
    animationRef.current = false;
  };

  const enterDraw = async () => {
    if (!verifiedAccount || verifiedAccount.userId !== userId.trim() || verifiedAccount.zoneId !== zoneId.trim() || entering || entry || (!sandboxPreview && !campaign?.isOpen)) return;
    setEntering(true);
    try {
      if (sandboxPreview) {
        const simulatedEntry = createSandboxEntry(rewardCards, verifiedAccount, Boolean(campaign?.oddsConfigured));
        setEntry(simulatedEntry);
        await animateToReward(simulatedEntry.rewardId);
        return;
      }
      const { response, data } = await fetchDrawJson("/api/mlbb-draw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: verifiedAccount.userId, zoneId: verifiedAccount.zoneId }),
      });
      if (!response.ok || !data.success || !data.entry) throw new Error(data.error || "Could not enter the Mobile Legends draw.");
      setEntry(data.entry);
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ entryId: data.entry.id, userId: data.entry.userId, zoneId: data.entry.zoneId })); }
      catch { /* The server receipt remains valid when browser storage is unavailable. */ }
      await animateToReward(data.entry.rewardId);
      await loadCampaign();
    } catch (error) {
      setVerificationMessage(error instanceof Error ? error.message : "The Mobile Legends draw is temporarily unavailable.");
    } finally {
      setEntering(false);
    }
  };

  const clearAccountVerification = () => {
    setVerifiedAccount(null);
    setVerificationMessage("");
  };
  const resetPreview = () => {
    setShowResult(false);
    setEntry(null);
    setHighlightedReward(null);
  };
  const refreshDelivery = async () => {
    if (!entry) return;
    const { response, data } = await fetchDrawJson("/api/mlbb-draw", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entryId: entry.id, userId: entry.userId, zoneId: entry.zoneId }),
    });
    if (!response.ok || !data.success || !data.entry) throw new Error("Unable to check delivery.");
    setEntry(data.entry);
  };
  const Container = modalMode ? "div" : "main";
  const Heading = modalMode ? "h2" : "h1";

  return (
    <Container className={styles.page + (modalMode ? " " + styles.modalPage + " " + styles.compactPage : "")}>
      <div className={styles.shell}>
        {!modalMode && <><LuckyDrawIntro category="mobile-legends" /><LuckyDrawProgress verified={Boolean(verifiedAccount)} completed={Boolean(entry)} /></>}
        {campaignError && !entry && <div className={styles.campaignAlert} role="alert"><p>Draw details could not be loaded. Check your connection and try again.</p><button type="button" disabled={campaignLoading} onClick={() => { void loadCampaign(); }}>{campaignLoading ? "Checking…" : "Try again"}</button></div>}
        <section className={styles.rewardSection} aria-labelledby={headingId}>
          <div className={styles.sectionHeading}>
            <div>
              <span className={styles.step}>{sandboxPreview ? "EXPLORE THE REWARDS" : "FREE PROMOTIONAL DRAW"}</span>
              <Heading id={headingId}>{modalMode ? "Mobile Legends rewards" : "Mobile Legends Lucky Draw"}</Heading>
            </div>
            <span className={styles.freePill}><CheckCircle2 size={15} /> {sandboxPreview ? "Sandbox preview" : "No purchase required"}</span>
          </div>
          <div className={styles.rewardGrid}>
            {rewardCards.map((reward) => (
              <article
                key={reward.rewardId}
                data-reward={reward.rewardId}
                data-available={sandboxPreview || reward.available}
                className={styles.rewardCard + " " + (highlightedReward === reward.rewardId ? styles.highlighted : "") + " " + (!entering && entry?.rewardId === reward.rewardId ? styles.winner : "")}
              >
                <div className={styles.rewardArt}>
                <Image src={reward.rewardId === "weekly-diamond-pass" ? MLBB_PASS_ARTWORK : reward.productImage} alt={reward.rewardName + " artwork"} fill loading={modalMode ? "eager" : "lazy"} sizes="(max-width: 640px) 44vw, 440px" className={styles.rewardArtwork} />
                  {!entering && entry?.rewardId === reward.rewardId && <span className={styles.winnerCheck}><Check size={17} /></span>}
                </div>
                <div className={styles.rewardInfo}>
                  <h2>{reward.rewardName}</h2>
                  <span className={styles.probability}>
                    {sandboxPreview ? "Preview reward" : campaignLoading ? "Loading odds…" : typeof reward.probability === "number" && (campaign?.oddsConfigured || reward.probability > 0) ? reward.probability.toFixed(2) + "%" : "Odds not configured"}
                    {!sandboxPreview && typeof reward.probability === "number" && (campaign?.oddsConfigured || reward.probability > 0) && <small>{campaign?.oddsConfigured ? " winning chance" : " configured"}</small>}
                  </span>
                  {!sandboxPreview && reward.inventoryRemaining !== null && <small className={styles.inventory}>{reward.inventoryRemaining} remaining</small>}
                  {!sandboxPreview && !reward.available && <small className={styles.unavailable}>Currently unavailable</small>}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.entrySection} aria-label="Verify your Mobile Legends account">
          <div className={styles.entryForm}>
            <label htmlFor={userInputId}>{modalMode ? "User ID & Zone ID" : "Mobile Legends User ID"}</label>
            <div className={styles.inputRow}>
              <input
                id={userInputId}
                inputMode="numeric"
                autoComplete="off"
                maxLength={20}
                value={userId}
                disabled={verifying || entering || Boolean(entry)}
                onChange={(event) => { setUserId(event.target.value.replace(/\D/g, "").slice(0, 20)); clearAccountVerification(); }}
                placeholder="User ID"
                aria-label="Mobile Legends User ID"
                aria-describedby={statusId}
                onKeyDown={(event) => { if (event.key === "Enter" && !verifying) { event.preventDefault(); void verifyAccount(); } }}
              />
              <input
                id={zoneInputId}
                inputMode="numeric"
                autoComplete="off"
                maxLength={5}
                value={zoneId}
                disabled={verifying || entering || Boolean(entry)}
                onChange={(event) => { setZoneId(event.target.value.replace(/\D/g, "").slice(0, 5)); clearAccountVerification(); }}
                placeholder="Zone ID"
                aria-label="Mobile Legends Zone ID"
                aria-describedby={statusId}
                onKeyDown={(event) => { if (event.key === "Enter" && !verifying) { event.preventDefault(); void verifyAccount(); } }}
              />
              <button type="button" onClick={verifyAccount} disabled={verifying || entering || Boolean(entry)} className={styles.verifyButton}>
                {verifying ? <LoaderCircle className={styles.spinIcon} size={17} /> : <ShieldCheck size={17} />}
                {verifying ? "Verifying" : modalMode ? "Verify" : "Verify Account"}
              </button>
            </div>
            <p id={statusId} className={styles.verifyStatus + " " + (verifiedAccount ? styles.verifySuccess : verificationMessage ? styles.verifyError : "")} aria-live="polite">
              {verifiedAccount ? <CheckCircle2 size={15} /> : null}
              {verificationMessage || (verifiedAccount ? "Verified nickname: " + verifiedAccount.playerName : "Verify both IDs before entering.")}
            </p>
            {modalMode && <LuckyDrawPaymentNotice />}
            {sandboxPreview && <p className={styles.closedNotice} role="status">Demo only · no charge or prize delivery. Live winning odds may differ.</p>}
            <div className={styles.entryActions}>
              <button type="button" onClick={enterDraw} disabled={(!sandboxPreview && !campaign?.isOpen) || !verifiedAccount || verifiedAccount.userId !== userId.trim() || verifiedAccount.zoneId !== zoneId.trim() || entering || Boolean(entry)} className={styles.enterButton}>
                {entering ? <LoaderCircle className={styles.spinIcon} size={18} /> : <Sparkles size={18} />}
                {entering ? (sandboxPreview ? "Opening…" : "Drawing your reward…") : (sandboxPreview ? "បើកប្រអប់" : "Draw Now")}
              </button>
              <span className={styles.noCost}>{sandboxPreview ? <>Preview total <strong>$1.29</strong></> : <strong>FREE · No purchase</strong>}</span>
            </div>
            {!sandboxPreview && !campaign?.isOpen && <p className={styles.closedNotice} role="status">{campaignLoading ? "Checking draw availability…" : campaign?.notice || "The free campaign is not currently open."}</p>}
            {!sandboxPreview && campaign?.isOpen && <p className={styles.limitNotice}>{campaign.entriesRemaining.toLocaleString()} free entries remaining.</p>}
          </div>
        </section>

        {entry && !showResult && !entering && <button type="button" className={styles.entryReceipt} onClick={() => setShowResult(true)}><Trophy size={18} /><span><strong>{entry.rewardName}</strong> · {deliveryLabel(entry.deliveryStatus)}</span></button>}
        {!modalMode && <LuckyDrawHelp game="mobile-legends" />}
        {!modalMode && <Link href="/" className={styles.backLink}>Back to Riel Topup</Link>}
      </div>

      {showResult && entry && createPortal((
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeResult(); }}>
          <section ref={resultRef} data-draw-result="true" className={styles.resultModal + (modalMode ? " " + styles.blackGoldResult : "")} role="dialog" aria-modal="true" aria-labelledby="mlbb-result-title">
            <button type="button" className={styles.closeButton} aria-label="Close result" onClick={() => setShowResult(false)}><X size={19} /></button>
            <Image className={styles.resultArtwork} src={entry.rewardId === "weekly-diamond-pass" ? MLBB_PASS_ARTWORK : rewardCards.find((reward) => reward.rewardId === entry.rewardId)?.productImage || "/images/mlbb-diamond.webp"} alt={entry.rewardName + " reward artwork"} width={160} height={112} />
            <span className={styles.resultIcon}><Trophy size={30} /></span>
            <p className={styles.resultEyebrow}>{entry.simulated ? "MOBILE LEGENDS · SANDBOX SIMULATION" : "MOBILE LEGENDS FREE DRAW"}</p>
            <h2 id="mlbb-result-title">{entry.simulated ? "Your preview result" : "Congratulations!"}</h2>
            <p className={styles.wonLine}>{entry.simulated ? "You revealed " : "You won "}<strong>{entry.rewardName}</strong></p>
            <div className={styles.resultRows}>
              <div><span>Nickname</span><strong>{entry.playerName}</strong></div>
              <div><span>User ID</span><strong>{entry.userId}</strong></div>
              <div><span>Zone ID</span><strong>{entry.zoneId}</strong></div>
              <div><span>Entry fee</span><strong>{entry.simulated ? "$1.29 (simulated)" : "Free"}</strong></div>
              <div><span>Entry reference</span><strong className={styles.fullReference}>{entry.id}</strong></div>
              <div><span>Delivery status</span><strong data-status={entry.deliveryStatus}>{deliveryLabel(entry.deliveryStatus)}</strong></div>
            </div>
            {entry.deliveryNotice && <p className={styles.deliveryNotice}>{entry.deliveryNotice}</p>}
            {entry.simulated && <p className={styles.resultNote}>Simulated payment and reward delivery only. No real payment, provider order, or prize was created.</p>}
            <LuckyDrawReceiptTools reference={entry.id} onRefresh={entry.simulated ? undefined : refreshDelivery} />
            <div className={styles.resultActions}>{entry.simulated ? <button type="button" className={styles.secondaryButton} onClick={resetPreview}>Try again</button> : <button type="button" className={styles.secondaryButton} onClick={() => { setShowResult(false); void loadCampaign(); }}>View delivery status</button>}{modalMode ? <button type="button" className={styles.primaryLink} onClick={() => setShowResult(false)}>Close result</button> : <Link href="/lucky-draw?category=mobile-legends" className={styles.primaryLink}>Back to Lucky Draw</Link>}</div>
          </section>
        </div>
      ), document.body)}
    </Container>
  );
}
