"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDrawResultDialog } from "./useDrawResultDialog";
import { LuckyDrawPaymentNotice } from "./LuckyDrawPaymentNotice";
import { FreeFireRewardArtwork } from "./FreeFireRewardArtwork";
import { LuckyDrawPoster } from "./LuckyDrawPoster";
import { LuckyDrawHelp, LuckyDrawIntro, LuckyDrawProgress, LuckyDrawReceiptTools } from "./LuckyDrawGuide";
import AbaPayWayV2Modal, { type AbaPayWayV2ModalData } from "./AbaPayWayV2Modal";
import { fetchDrawJson, loadDrawDetails } from "./drawRequest";
import { FREE_FIRE_BOX_CONFIG, FREE_FIRE_BOX_REWARD_LABELS, type FreeFireBoxType } from "@/lib/freeFireBoxConfig";
import { ROBUX_BOX_CONFIG, ROBUX_BOX_REWARD_LABELS } from "@/lib/robuxBoxConfig";
import { Check, CheckCircle2, LoaderCircle, ShieldCheck, Sparkles, Trophy, X } from "lucide-react";
import styles from "./FreeFireDraw.module.css";

interface DrawReward {
  key: string;
  label: string;
  image: string | null;
  probability: number | null;
  available: boolean;
  inventoryRemaining: number | null;
}

interface DrawEntry {
  id: string;
  campaignId: string;
  playerId: string;
  zoneId?: string;
  playerName?: string;
  rewardKey: string;
  rewardLabel: string;
  probability: number;
  deliveryStatus: string;
  providerStatus?: string | null;
  deliveryNotice?: string | null;
  simulated?: boolean;
}

interface CampaignState {
  isOpen: boolean;
  entriesRemaining: number;
  rewards: DrawReward[];
  notice: string | null;
}

const SESSION_KEY = "riel-free-fire-draw-entry";
const CHECKOUT_SESSION_KEY = "riel-free-fire-box-checkout";

function forgetCheckout(key: string, token: string) {
  try {
    const saved = localStorage.getItem(key);
    if (saved && JSON.parse(saved)?.token === token) localStorage.removeItem(key);
  } catch {
    // Storage can become unavailable after payment. Keep the reward visible.
  }
}
const FALLBACK_ART: Record<string, string> = {
  "weekly-diamond-pass": "/images/packages/mlbb-weekly-transparent.webp",
  "55-diamonds": "/images/mlbb-diamond.webp",
  "343-diamonds": "/images/mlbb-diamond.webp",
  "2987-diamonds": "/images/mlbb-diamond.webp",
  weekly: "/images/packages/freefire-weekly-transparent.webp",
  "weekly-lite": "/images/packages/freefire-weekly-transparent.webp",
  monthly: "/images/packages/freefire-monthly-transparent.webp",
  "3-in-1": "/images/packages/freefire-monthly-transparent.webp",
  "diamonds-11500": "/images/mlbb-diamond.webp",
  "robux-25": "/images/roblox-official.webp",
  "robux-50": "/images/roblox-official.webp",
  "robux-100": "/images/roblox-official.webp",
  "robux-500": "/images/roblox-official.webp",
  "robux-1000": "/images/roblox-official.webp",
  "robux-2000": "/images/roblox-official.webp",
  "robux-10000": "/images/roblox-official.webp",
};

function deliveryLabel(status?: string) {
  switch (status) {
    case "simulated": return "Simulated only · no prize delivery";
    case "delivered": return "បានដឹកជញ្ជូនរួចរាល់";
    case "processing": return "កំពុងដំណើរការដឹកជញ្ជូន";
    case "failed": return "ការដឹកជញ្ជូនបរាជ័យ · ក្រុមការងារនឹងពិនិត្យ";
    case "manual_review": return "កំពុងពិនិត្យការដឹកជញ្ជូន";
    default: return "កំពុងរង់ចាំស្ថានភាពដឹកជញ្ជូន";
  }
}

function createSandboxPreview(rewards: DrawReward[], player: { id: string; name: string }): DrawEntry {
  const values = crypto.getRandomValues(new Uint32Array(2));
  const selected = rewards[values[0] % rewards.length];
  const token = Array.from(values, (value) => value.toString(36)).join("").toUpperCase();
  return {
    id: "SIM-" + token,
    campaignId: "sandbox-preview",
    playerId: player.id,
    playerName: player.name,
    rewardKey: selected.key,
    rewardLabel: selected.label,
    probability: 0,
    deliveryStatus: "simulated",
    providerStatus: "sandbox_preview",
    deliveryNotice: "Sandbox preview only. No payment was processed and no membership was delivered.",
    simulated: true,
  };
}

const MLBB_BOX = { price: 1.29, name: "Mobile Legends Lucky Box", rewardKeys: ["weekly-diamond-pass", "55-diamonds", "343-diamonds", "2987-diamonds"] };
const MLBB_LABELS: Record<string, string> = { "weekly-diamond-pass": "Weekly Diamond Pass", "55-diamonds": "55 Diamonds", "343-diamonds": "343 Diamonds", "2987-diamonds": "2,987 Diamonds" };

export function FreeFireDraw({ modalMode = false, sandboxPreview = false, paidCheckout = false, boxType = "standard", game = "free-fire" }: { modalMode?: boolean; sandboxPreview?: boolean; paidCheckout?: boolean; boxType?: FreeFireBoxType; game?: "free-fire" | "mobile-legends" | "robux" }) {
  const isMlbb = game === "mobile-legends";
  const isRobux = game === "robux";
  const paidFreeFire = paidCheckout && game === "free-fire";
  const [resumeAttempt, setResumeAttempt] = useState(0);
  const config = isMlbb ? MLBB_BOX : isRobux ? ROBUX_BOX_CONFIG[boxType] : FREE_FIRE_BOX_CONFIG[boxType];
  const labels: Record<string, string> = isMlbb ? MLBB_LABELS : isRobux ? ROBUX_BOX_REWARD_LABELS : FREE_FIRE_BOX_REWARD_LABELS;
  const REWARD_CARDS = config.rewardKeys.map(key => ({ key, label: labels[key], image: FALLBACK_ART[key] }));
  const checkoutSessionKey = isMlbb
    ? "riel-mlbb-box-checkout"
    : isRobux
      ? (boxType === "vip" ? "riel-robux-vip-box-checkout" : "riel-robux-box-checkout")
      : boxType === "vip"
        ? "riel-free-fire-vip-box-checkout"
        : CHECKOUT_SESSION_KEY;
  const requestDraw = useCallback(async (url: string, options?: RequestInit) => {
    const resolvedUrl = isMlbb
      ? url.replace("/api/free-fire-draw", "/api/mlbb-draw")
      : isRobux
        ? url.replace("/api/free-fire-draw", "/api/robux-draw")
        : url;
    const result = options?.cache === "no-store" && !options.method
      ? await loadDrawDetails(resolvedUrl)
      : await fetchDrawJson(resolvedUrl, options);
    if (isMlbb) {
      const data = result.data;
      if (data.userId) data.playerId = data.userId;
      if (data.entry) data.entry = { ...data.entry, playerId: data.entry.userId, rewardKey: data.entry.rewardId, rewardLabel: data.entry.rewardName };
      if (Array.isArray(data.rewards)) data.rewards = data.rewards.map((reward: { rewardId: string; rewardName: string; productImage: string }) => ({ ...reward, key: reward.rewardId, label: reward.rewardName, image: reward.productImage }));
    }
    return result;
  }, [isMlbb, isRobux]);
  const [boxPrice, setBoxPrice] = useState<number>(config.price);
  const [quantity, setQuantity] = useState(1);
  const [entries, setEntries] = useState<DrawEntry[]>([]);
  const total = Math.round(boxPrice * 100) * quantity / 100;
  const formattedPrice = `$${total.toFixed(2)}`;
  const [campaign, setCampaign] = useState<CampaignState | null>(null);
  const [campaignLoading, setCampaignLoading] = useState(!sandboxPreview);
  const [campaignError, setCampaignError] = useState(false);
  const [playerId, setPlayerId] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [verifiedPlayer, setVerifiedPlayer] = useState<{ id: string; name: string } | null>(null);
  const [verificationMessage, setVerificationMessage] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [entering, setEntering] = useState(false);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [entry, setEntry] = useState<DrawEntry | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [checkoutToken, setCheckoutToken] = useState("");
  const [checkoutBusy, setCheckoutBusy] = useState(paidCheckout);
  const [paymentReady, setPaymentReady] = useState(false);
  const [paymentData, setPaymentData] = useState<AbaPayWayV2ModalData | null>(null);
  const [showPayment, setShowPayment] = useState(false);
  const [checkoutEnded, setCheckoutEnded] = useState(false);
  const [paidRewards, setPaidRewards] = useState<DrawReward[] | null>(null);
  const closeResult = useCallback(() => setShowResult(false), [setShowResult]);
  const resultRef = useDrawResultDialog(showResult, closeResult);
  const animationRef = useRef(false);
  const verifyCacheRef = useRef(new Map<string, { name: string; expiresAt: number }>());
  const hasNextBox = paidCheckout && (quantity > 1 ? entries.length < quantity : !entry);
  const pendingEntryId = entry?.id;
  const pendingPlayerId = entry?.playerId;
  const pendingDeliveryStatus = entries.find(item => ["selected", "processing"].includes(item.deliveryStatus))?.deliveryStatus ?? entry?.deliveryStatus;
  const playerInputId = isMlbb ? (modalMode ? "mlbb-modal-user-id" : "mlbb-user-id") : isRobux ? (modalMode ? "robux-modal-username" : "robux-username") : modalMode ? "free-fire-modal-player-id" : "free-fire-player-id";
  const statusId = modalMode ? "free-fire-modal-verification-status" : "free-fire-verification-status";
  const headingId = modalMode ? "free-fire-modal-rewards-title" : "rewards-title";

  useEffect(() => () => { animationRef.current = false; }, []);

  const loadCampaign = useCallback(async () => {
    setCampaignLoading(true);
    setCampaignError(false);
    try {
      const { response, data } = await requestDraw(paidCheckout ? `/api/free-fire-draw/checkout?boxType=${boxType}` : "/api/free-fire-draw", { cache: "no-store" });
      if (!response.ok || !data.success) throw new Error("Unable to load draw details.");
      if (response.ok && data.success) {
        setCampaign({ isOpen: data.isOpen, entriesRemaining: data.entriesRemaining, rewards: data.rewards || [], notice: data.notice || null });
        if (paidCheckout && typeof data.price === "number" && data.price > 0) setBoxPrice(data.price);
      }
    } catch {
      setCampaignError(true);
      setCampaign({ isOpen: false, entriesRemaining: 0, rewards: [], notice: "Draw details could not be loaded." });
    } finally {
      setCampaignLoading(false);
    }
  }, [paidCheckout, boxType, requestDraw]);

  const restoreEntry = useCallback(async () => {
    try {
      const saved = sessionStorage.getItem(SESSION_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as { entryId?: string; playerId?: string };
      if (!parsed.entryId || !parsed.playerId) return;
      setPlayerId(parsed.playerId);
      const { response, data } = await requestDraw("/api/free-fire-draw", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId: parsed.entryId, playerId: parsed.playerId }),
      });
      if (response.ok && data.success) {
        setEntry(data.entry);
        setVerifiedPlayer({ id: data.entry.playerId, name: data.entry.playerName || "Verified Player" });
        setHighlightedKey(data.entry.rewardKey);
      }
    } catch {
      // The entry remains saved on the server; the customer can verify their ID to recover it.
    }
  }, [setPlayerId, setEntry, setVerifiedPlayer, setHighlightedKey, requestDraw]);

  useEffect(() => {
    if (!sandboxPreview) {
      void loadCampaign();
      if (!paidCheckout) void restoreEntry();
    }
  }, [loadCampaign, restoreEntry, sandboxPreview, paidCheckout]);

  useEffect(() => {
    if (!paidCheckout) return;
    let active = true;
    const resume = async () => {
      try {
        const saved = localStorage.getItem(checkoutSessionKey);
        if (!saved) return;
        const purchase = JSON.parse(saved) as { token?: string; playerId?: string; zoneId?: string };
        if (!purchase.token || !/^[a-f0-9]{64}$/.test(purchase.token) || (!paidFreeFire && !purchase.playerId)) {
          localStorage.removeItem(checkoutSessionKey);
          return;
        }
        setCheckoutToken(purchase.token);
        if (paidFreeFire && purchase.playerId) localStorage.setItem(checkoutSessionKey, JSON.stringify({ token: purchase.token }));
        setPlayerId(paidFreeFire ? "" : purchase.playerId || "");
        setCheckoutBusy(true);
        if (isMlbb) setZoneId(purchase.zoneId || "");
        const { response, data } = await requestDraw("/api/free-fire-draw/checkout/check", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checkoutToken: purchase.token }),
        });
        if (!active) return;
        const allOpened = data.success && data.entry && (data.entries?.length || 1) >= (data.quantity || 1);
        if (paidFreeFire && (response.status === 404 || allOpened)) {
          forgetCheckout(checkoutSessionKey, purchase.token);
          setCheckoutToken("");
          setVerificationMessage("");
          return;
        }
        if (!response.ok || !data.success) {
          setVerificationMessage("Unable to check this purchase. Try again to resume the same checkout.");
          return;
        }
        if ((data.boxType || "standard") !== boxType) {
          localStorage.removeItem(checkoutSessionKey);
          setCheckoutToken("");
          return;
        }
        setPlayerId(data.playerId || purchase.playerId);
        if (isMlbb) setZoneId(data.zoneId || purchase.zoneId || "");
        if (typeof data.price === "number") setBoxPrice(data.price / (data.quantity || 1));
        setQuantity(data.quantity || 1);
        setEntries(data.entries || []);
        setVerifiedPlayer({ id: data.playerId, name: data.playerName });
        setPaymentReady(data.isPaid === true);
        setPaymentData(data.payment);
        setPaidRewards(data.rewards);
        const ended = !data.isPaid && ["FAILED", "EXPIRED"].includes(data.paymentStatus);
        setCheckoutEnded(ended);
        if (data.entry) {
          setEntry(data.entry);
          setHighlightedKey(data.entry.rewardKey);
        }
        setVerificationMessage(data.notice || (ended
          ? "This payment has ended. If you already paid, check this payment again before starting another box."
          : data.isPaid ? "Payment confirmed. Your box is ready." : "Resume your existing payment below."));
      } catch {
        if (active) setVerificationMessage("Unable to resume payment. Retry this purchase below.");
      } finally { if (active) setCheckoutBusy(false); }
    };
    void resume();
    return () => { active = false; };
  }, [paidCheckout, checkoutSessionKey, boxType, isMlbb, requestDraw, paidFreeFire, resumeAttempt]);

  useEffect(() => {
    if (!paidFreeFire || !entry || hasNextBox || !checkoutToken) return;
    forgetCheckout(checkoutSessionKey, checkoutToken);
  }, [paidFreeFire, entry, hasNextBox, checkoutToken, checkoutSessionKey]);

  useEffect(() => {
    if (!pendingEntryId || !pendingPlayerId || !["selected", "processing"].includes(pendingDeliveryStatus || "")) return;
    const usePaidCheck = Boolean(checkoutToken) && (paidCheckout || isMlbb || isRobux);
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const { response, data } = await requestDraw(usePaidCheck ? "/api/free-fire-draw/checkout/check" : "/api/free-fire-draw", {
          method: usePaidCheck ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(usePaidCheck ? { checkoutToken } : { entryId: pendingEntryId, playerId: pendingPlayerId }),
        });
        if (active && response.ok && data.success && data.entry) {
          setEntry(data.entry);
          if (data.entries) setEntries(previous => data.entries.length >= previous.length ? data.entries : previous);
        }
      } catch {
        // Keep showing the last provider-confirmed status while the API is unavailable.
      }
    }, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pendingEntryId, pendingPlayerId, pendingDeliveryStatus, paidCheckout, isMlbb, isRobux, checkoutToken, requestDraw]);

  const handleVerify = async () => {
    const cleanId = playerId.trim();
    if (isRobux ? !/^[A-Za-z0-9_]{3,20}$/.test(cleanId) : (!/^\d{6,20}$/.test(cleanId) || (isMlbb && !/^\d{4,5}$/.test(zoneId)))) {
      setVerifiedPlayer(null);
      setVerificationMessage(isRobux ? "Enter a valid Roblox Username (3–20 characters)." : isMlbb ? "Enter a valid User ID and 4–5 digit Zone ID." : "Enter a valid Free Fire Player ID (6–20 digits).");
      return;
    }
    const cacheKey = `${game}:${cleanId}:${isMlbb ? zoneId : ""}`;
    const cachedVerify = verifyCacheRef.current.get(cacheKey);
    if (cachedVerify && cachedVerify.expiresAt > Date.now()) {
      setPlayerId(cleanId);
      setVerifiedPlayer({ id: cleanId, name: cachedVerify.name });
      setVerificationMessage(`Verified: ${cachedVerify.name}. ` + (paidCheckout ? "Continue to ABA KHQR payment." : sandboxPreview ? "You can open the preview." : "You can enter the free draw."));
      return;
    }

    setVerifying(true);
    setVerificationMessage("");
    setVerifiedPlayer(null);
    try {
      const { response, data } = await requestDraw((isMlbb || isRobux) ? "/api/player/verify" : "/api/free-fire-draw/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isRobux
            ? { supplier: "vngzz2", code: "robux_send", slug: "robux-send", userId: cleanId }
            : isMlbb
              ? { supplier: "webbuilder", code: "mlbb", slug: "mlbb", userId: cleanId, serverId: zoneId }
              : { playerId: cleanId }
        ),
      });
      if (!response.ok || !data.success) throw new Error(data.error || data.message || "Unable to verify this account.");
      const verifiedName = data.playerName || "Verified Player";
      verifyCacheRef.current.set(cacheKey, { name: verifiedName, expiresAt: Date.now() + 2 * 60_000 });
      setPlayerId(cleanId);
      setVerifiedPlayer({ id: cleanId, name: verifiedName });
      setVerificationMessage(`Verified: ${verifiedName}. ` + (paidCheckout ? "Continue to ABA KHQR payment." : sandboxPreview ? "You can open the preview." : "You can enter the free draw."));
    } catch (error) {
      setVerificationMessage(error instanceof Error ? error.message : "Account verification is unavailable.");
    } finally {
      setVerifying(false);
    }
  };

  const animateSpinStep = async (ms: number, randomByte: number, currentIdx: number) => {
    const nextIdx = (currentIdx + 1 + (randomByte % (REWARD_CARDS.length - 1))) % REWARD_CARDS.length;
    setHighlightedKey(REWARD_CARDS[nextIdx].key);
    await new Promise((resolve) => window.setTimeout(resolve, ms));
    return nextIdx;
  };

  const animateToReward = async (rewardKey: string, preSpinPromise?: Promise<unknown>) => {
    const target = REWARD_CARDS.findIndex((reward) => reward.key === rewardKey);
    if (target < 0) {
      setRevealedKey(rewardKey);
      setShowResult(true);
      return;
    }
    animationRef.current = true;
    let current = REWARD_CARDS.length - 1;
    const totalSteps = 18;
    const randomSteps = crypto.getRandomValues(new Uint8Array(totalSteps));
    for (let step = 0; step < totalSteps; step += 1) {
      if (!animationRef.current) break;
      const progress = (step + 1) / totalSteps;
      current = await animateSpinStep(55 + Math.pow(progress, 2.6) * 290, randomSteps[step], current);
    }
    if (preSpinPromise) await preSpinPromise;
    if (animationRef.current) {
      setHighlightedKey(rewardKey);
      setRevealedKey(rewardKey);
      await new Promise((resolve) => window.setTimeout(resolve, 850));
      if (animationRef.current) setShowResult(true);
    }
    animationRef.current = false;
  };

  const handleEnter = async () => {
    if (!verifiedPlayer || verifiedPlayer.id !== playerId.trim() || entering || (entry && !hasNextBox) || (paidCheckout ? !paymentReady : !sandboxPreview && !campaign?.isOpen)) return;
    setEntering(true);
    try {
      if (paidCheckout) {
        setRevealedKey(null);
        setVerificationMessage("");
        animationRef.current = true;
        let current = 0;
        let apiDone = false;
        const apiPromise = requestDraw("/api/free-fire-draw/checkout/draw", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checkoutToken, boxIndex: entries.length }), signal: AbortSignal.timeout(60_000),
        }).finally(() => { apiDone = true; });

        // Spin across the 4 covered logo cards immediately while API processes, at least 14 steps
        const randomBytes = crypto.getRandomValues(new Uint8Array(40));
        let step = 0;
        while (animationRef.current && (!apiDone || step < 14)) {
          const progress = Math.min(1, step / 20);
          current = await animateSpinStep(55 + Math.pow(progress, 2.2) * 220, randomBytes[step % randomBytes.length], current);
          step += 1;
        }
        const { response, data } = await apiPromise as { response: Response; data: { success?: boolean; error?: string; entry?: DrawEntry; entries?: DrawEntry[] } };
        if (!response.ok || !data.success || !data.entry) {
          throw new Error(data.error || "Unable to open this box. Retry to recover your paid reward.");
        }
        const wonEntry = data.entry;
        // Final slow-down ticks before landing on winning card
        for (let tail = 0; tail < 4; tail += 1) {
          if (!animationRef.current) break;
          current = await animateSpinStep(180 + tail * 90, randomBytes[(step + tail) % randomBytes.length], current);
        }
        if (animationRef.current) {
          setHighlightedKey(wonEntry.rewardKey);
          setRevealedKey(wonEntry.rewardKey);
          setEntries(data.entries || []);
          setEntry(wonEntry);
          await new Promise((resolve) => window.setTimeout(resolve, 850));
          if (animationRef.current) setShowResult(true);
        }
        animationRef.current = false;
        return;
      }
      if (sandboxPreview) {
        const simulatedEntry = createSandboxPreview(rewardCards, verifiedPlayer);
        setEntry(simulatedEntry);
        await animateToReward(simulatedEntry.rewardKey);
        return;
      }
      const { response, data } = await requestDraw("/api/free-fire-draw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: verifiedPlayer.id }),
      });
      if (!response.ok || !data.success || !data.entry) throw new Error(data.error || "Could not enter the free draw.");
      setEntry(data.entry);
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ entryId: data.entry.id, playerId: data.entry.playerId })); }
      catch { /* The server receipt remains valid when browser storage is unavailable. */ }
      await animateToReward(data.entry.rewardKey);
      await loadCampaign();
    } catch (error) {
      setVerificationMessage(error instanceof Error ? error.message : "The free draw is temporarily unavailable.");
    } finally {
      setEntering(false);
    }
  };

  const handleCheckout = async () => {
    if (checkoutBusy || (!verifiedPlayer && !checkoutToken)) return;
    if (paidFreeFire && checkoutToken && !playerId) {
      setResumeAttempt(attempt => attempt + 1);
      return;
    }
    setCheckoutBusy(true);
    setVerificationMessage("");
    // Instant loading modal so the user never waits 2-5s staring at a frozen button
    setPaymentData({
      orderNumber: "",
      transactionId: "generating",
      amount: total,
      currency: "USD",
      packageName: config.name,
      gameName: isRobux ? "Roblox" : isMlbb ? "Mobile Legends" : "Free Fire",
      merchantName: "Riel Topup",
      isLoading: true,
      qrString: null,
      qrImage: null,
    });
    setShowPayment(true);
    try {
      const token = checkoutToken || Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) => value.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(checkoutSessionKey, JSON.stringify(paidFreeFire ? { token } : { token, playerId, ...(isMlbb ? { zoneId } : {}) }));
      setCheckoutToken(token);
      const { response, data } = await requestDraw("/api/free-fire-draw/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(isMlbb ? { userId: playerId, zoneId, checkoutToken: token } : { playerId, checkoutToken: token, boxType, quantity }), signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok || !data.success) {
        if (response.status === 409 && /expired/i.test(data.error || "")) setCheckoutEnded(true);
        throw new Error(data.error || "Unable to start payment. Retry this purchase.");
      }
      setVerifiedPlayer({ id: data.playerId, name: data.playerName });
      if (typeof data.price === "number") setBoxPrice(data.price / (data.quantity || 1));
      setQuantity(data.quantity || 1);
      setEntries(data.entries || []);
      setPaymentData(data.payment);
      setPaidRewards(data.rewards);
      setPaymentReady(data.isPaid === true);
      setCheckoutEnded(["FAILED", "EXPIRED"].includes(data.paymentStatus));
      if (data.notice) setVerificationMessage(data.notice);
      else if (["FAILED", "EXPIRED"].includes(data.paymentStatus)) setVerificationMessage("This payment has ended. If you already paid, check this payment again before starting another box.");
      if (!data.isPaid && data.payment) setShowPayment(true);
      else setShowPayment(false);
      if (data.entry) { setEntry(data.entry); setHighlightedKey(data.entry.rewardKey); }
    } catch (error) {
      setShowPayment(false);
      setPaymentData(null);
      setVerificationMessage(error instanceof Error ? error.message : "Payment could not be started.");
    } finally { setCheckoutBusy(false); }
  };

  const handlePaymentSuccess = () => {
    // The modal already verified this checkout token. Redemption rechecks it on the server.
    setShowPayment(false);
    setPaymentReady(true);
    setVerificationMessage("");
  };

  const startAnotherBox = () => {
    if (paidFreeFire || isRobux) {
      setPlayerId("");
      setVerifiedPlayer(null);
      verifyCacheRef.current.clear();
    }
    if (isRobux) forgetCheckout(checkoutSessionKey, checkoutToken);
    else if (!paidFreeFire || !entry) localStorage.removeItem(checkoutSessionKey);
    setQuantity(1); setEntries([]);
    setCheckoutToken(""); setPaymentData(null); setPaymentReady(false); setCheckoutEnded(false);
    setEntry(null); setShowResult(false); setHighlightedKey(null); setRevealedKey(null); setVerificationMessage(""); setPaidRewards(null);
    void loadCampaign();
  };

  const changeRobloxUsername = async () => {
    if (!checkoutToken || checkoutBusy || paymentReady || entry || showPayment) return;
    if (!window.confirm("Leave this checkout and change username? If you already paid, stay here. Do not pay the old QR code after switching.")) return;
    setCheckoutBusy(true);
    try {
      const { response, data } = await requestDraw("/api/free-fire-draw/checkout/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkoutToken }),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 404 && data.success === false) {
        startAnotherBox();
        return;
      }
      if (!response.ok || !data.success) throw new Error("Payment check failed");
      if (data.isPaid || data.entry || data.entries?.length || data.paymentStatus === "REVIEW") {
        setVerificationMessage(data.notice || "This purchase is linked to the original username.");
        setResumeAttempt(attempt => attempt + 1);
        return;
      }
      if (data.isPaid !== false || !["PENDING", "EXPIRED", "FAILED"].includes(data.paymentStatus)) {
        throw new Error("Unknown payment status");
      }
      startAnotherBox();
    } catch {
      setVerificationMessage("Could not confirm payment status. Your checkout is saved. Please try again.");
    } finally {
      setCheckoutBusy(false);
    }
  };

  const resetPreview = () => {
    setShowResult(false);
    setEntry(null);
    setHighlightedKey(null);
    setRevealedKey(null);
  };
  const refreshDelivery = async () => {
    if (!entry) return;
    const usePaidCheck = Boolean(checkoutToken) && (paidCheckout || isMlbb || isRobux);
    const { response, data } = await requestDraw(usePaidCheck ? "/api/free-fire-draw/checkout/check" : "/api/free-fire-draw", {
      method: usePaidCheck ? "POST" : "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(usePaidCheck ? { checkoutToken } : { entryId: entry.id, playerId: entry.playerId }),
    });
    if (!response.ok || !data.success || !data.entry) throw new Error("Unable to check delivery.");
    setEntry(data.entry);
    setEntries(data.entries || []);
  };
  const Container = modalMode ? "div" : "main";
  const Heading = modalMode ? "h2" : "h1";
  const displayEntry = entries.at(-1) ?? entry;
  const buyAnotherBox = paidCheckout && displayEntry && !hasNextBox && !entering ? (
    <button type="button" className={styles.enterButton} onClick={startAnotherBox} lang="km">ទិញប្រអប់មួយទៀត</button>
  ) : null;
  const openLabel = quantity > 1 ? `បើក ${quantity} ប្រអប់` : "បើកប្រអប់";
  const boxResults = !entering && entries.length > 1 && (
    <ol className={styles.boxResults} aria-label="Box rewards">
      {entries.map((item, index) => (
        <li key={item.id}>
          <div className={styles.boxArt}>
            <FreeFireRewardArtwork rewardKey={item.rewardKey} image={(paidRewards || campaign?.rewards)?.find(reward => reward.key === item.rewardKey)?.image || FALLBACK_ART[item.rewardKey]} eager />
          </div>
          <div>Box {index + 1}<strong>{item.rewardLabel}</strong>{deliveryLabel(item.deliveryStatus)}</div>
        </li>
      ))}
    </ol>
  );
  const paidReveal = modalMode && paidCheckout && (paymentReady || Boolean(entry));
  const giftStage = modalMode && paidCheckout && !paymentReady && !entry;
  const rewardCards: DrawReward[] = REWARD_CARDS.map((reward) => {
    const current = (paidRewards || campaign?.rewards)?.find((item) => item.key === reward.key);
    return current || {
      ...reward,
      probability: null,
      available: false,
      inventoryRemaining: null,
    };
  });
  const drawnReward = rewardCards.find(reward => reward.key === (entering ? highlightedKey : displayEntry?.rewardKey));

  const currentCategory = isRobux ? (boxType === "vip" ? "robux-vip" : "robux") : isMlbb ? "mobile-legends" : boxType === "vip" ? "vip" : "free-fire";

  return (
    <Container data-paid-reveal={paidReveal || undefined} className={styles.page + (modalMode ? " " + styles.modalPage + " " + styles.compactPage : "") + (paidReveal ? " " + styles.revealPage : "")}>
      <div className={styles.shell}>
        {!modalMode && <><LuckyDrawIntro category={currentCategory} /><LuckyDrawProgress verified={Boolean(verifiedPlayer)} completed={Boolean(entry)} paidCheckout={paidCheckout} isPaid={paymentReady} /></>}
        {campaignError && !entry && <div className={styles.campaignAlert} role="alert"><p>Draw details could not be loaded. Check your connection and try again.</p><button type="button" disabled={campaignLoading} onClick={() => { void loadCampaign(); }}>{campaignLoading ? "Checking…" : "Try again"}</button></div>}
        {giftStage && (
          <div className={styles.giftStage} data-gift-stage="true">
            <div className={styles.artDrawGrid}>
              {rewardCards.map((reward) => (
                <div key={reward.key} className={styles.artDrawCard} aria-label={reward.label}>
                  <FreeFireRewardArtwork rewardKey={reward.key} image={reward.image || FALLBACK_ART[reward.key]} eager />
                  <span className={styles.artDrawLabel}>{reward.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {paidReveal && <section className={styles.singleDraw} data-single-draw="true" aria-label={quantity > 1 ? `Box ${Math.min(entries.length + 1, quantity)} of ${quantity}` : "Draw one reward"} aria-busy={entering}>
          {boxResults || ((!entry || entering) ? (
            <div className={styles.artDrawGrid}>
              {rewardCards.map((reward) => {
                const showCardBack = entering && revealedKey !== reward.key;
                return (
                  <div
                    key={reward.key}
                    className={styles.artDrawCard}
                    data-highlighted={entering && highlightedKey === reward.key || undefined}
                    aria-label={showCardBack ? "Riel Topup mystery reward" : reward.label}
                  >
                    <FreeFireRewardArtwork rewardKey={reward.key} image={reward.image || FALLBACK_ART[reward.key]} eager />
                    {!showCardBack && <span className={styles.artDrawLabel}>{reward.label}</span>}
                    {showCardBack && (
                      <div className={styles.cardBack} data-card-back="true">
                        <Image src="/images/riel-emblem-logo.webp" alt="Riel Topup mystery reward" width={110} height={110} priority />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={styles.drawWindow} data-reward={drawnReward?.key}>
              <div key={drawnReward?.key || "gift"} className={styles.drawWindowArt}>
                {drawnReward ? <FreeFireRewardArtwork rewardKey={drawnReward.key} image={drawnReward.image || FALLBACK_ART[drawnReward.key]} eager /> : <LuckyDrawPoster category={currentCategory} />}
              </div>
            </div>
          ))}
        </section>}
        <section hidden={giftStage || paidReveal} className={styles.rewardSection} aria-labelledby={headingId}>
          <div className={styles.sectionHeading} hidden={paidReveal && (entering || Boolean(entry))}>
            <div>
              <span className={styles.step}>{paidCheckout ? "YOUR REWARDS" : sandboxPreview ? "EXPLORE THE REWARDS" : "FREE PROMOTIONAL DRAW"}</span>
              <Heading id={headingId}>{isRobux ? (boxType === "vip" ? "Robux VIP rewards" : "Robux rewards") : isMlbb ? "Mobile Legends rewards" : boxType === "vip" ? "Free Fire VIP rewards" : modalMode ? "Free Fire rewards" : "Free Fire Lucky Draw"}</Heading>
            </div>
            <span className={styles.freePill}><CheckCircle2 size={15} /> {paidCheckout ? (paymentReady ? "Payment confirmed" : `$${boxPrice.toFixed(2)} per box`) : sandboxPreview ? "Demo only" : "No purchase required"}</span>
          </div>

          <div className={styles.rewardGrid}>
            {rewardCards.map((reward) => (
              <article
                key={reward.key}
                data-reward={reward.key}
                data-highlighted={entering && highlightedKey === reward.key || undefined}
                data-available={sandboxPreview || reward.available}
                className={styles.rewardCard + " " + (highlightedKey === reward.key ? styles.highlighted : "") + " " + ((!entering || revealedKey === reward.key) && entry?.rewardKey === reward.key ? styles.winner : "")}
              >
                <div className={styles.rewardArt}>
                  <FreeFireRewardArtwork rewardKey={reward.key} image={reward.image || FALLBACK_ART[reward.key]} eager={modalMode} />
                  {paidReveal && ((entering && revealedKey !== reward.key) || (entry && entry.rewardKey !== reward.key)) && <div className={styles.cardBack} data-card-back="true"><Image src="/images/riel-emblem-logo.webp" alt="Riel Topup mystery reward" width={110} height={110} /></div>}
                  {!entering && entry?.rewardKey === reward.key && <span className={styles.winnerCheck}><Check size={17} /></span>}
                </div>
                <div className={styles.rewardInfo} hidden={paidReveal && (entering || Boolean(entry))}>
                  <h2>{reward.label}</h2>
                  <span className={styles.probability}>
                    {sandboxPreview ? "Preview reward" : typeof reward.probability === "number" ? <>{reward.probability.toFixed(2)}% <small>winning chance</small></> : campaign ? "Odds not configured" : "Loading odds…"}
                  </span>
                  {!sandboxPreview && reward.inventoryRemaining !== null && <small className={styles.inventory}>{reward.inventoryRemaining} remaining</small>}
                  {!reward.available && !sandboxPreview && <small className={styles.unavailable}>Currently unavailable</small>}
                </div>
              </article>
            ))}
          </div>

        </section>

        {paidCheckout && (paymentReady || buyAnotherBox) && <div className={styles.paidDrawActions}>
          {!showResult && buyAnotherBox}
          {!modalMode && <p role="status">{hasNextBox && quantity > 1 ? `${quantity - entries.length} remaining` : entry ? "Your reward is saved. View its delivery status below." : "Payment received. Open your box to reveal one of these four rewards."}</p>}
          {hasNextBox && <button type="button" className={styles.enterButton} onClick={handleEnter} disabled={entering || checkoutBusy} lang="km">{entering ? <LoaderCircle className={styles.spinIcon} size={18} /> : <Sparkles size={18} />}{entering ? "កំពុងបើក…" : quantity > 1 ? `Open box ${entries.length + 1} of ${quantity}` : openLabel}</button>}
          {verificationMessage && <p role="alert">{verificationMessage}</p>}
        </div>}

        <section hidden={paidCheckout && (paymentReady || Boolean(entry))} className={styles.entrySection} aria-label={isRobux ? "Verify your Roblox account" : isMlbb ? "Verify your Mobile Legends account" : "Verify your Free Fire account"}>
          <div className={styles.entryForm}>
            <label htmlFor={playerInputId}>{isRobux ? "Roblox Username" : isMlbb ? "Mobile Legends User ID & Zone ID" : "Free Fire Player ID"}</label>
            <div className={styles.inputRow}>
              <input
                id={playerInputId}
                inputMode={isRobux ? "text" : "numeric"}
                autoComplete="off"
                spellCheck={false}
                maxLength={isRobux ? undefined : 20}
                value={playerId}
                disabled={verifying || entering || checkoutBusy || Boolean(entry) || Boolean(checkoutToken)}
                onChange={(event) => {
                  setPlayerId(
                    isRobux
                      ? event.target.value
                      : event.target.value.replace(/\D/g, "").slice(0, 20)
                  );
                  setVerifiedPlayer(null);
                  setVerificationMessage("");
                }}
                placeholder={isRobux ? "Enter your Roblox Username" : isMlbb ? "User ID" : "Enter your Player ID"}
                aria-label={isRobux ? "Roblox Username" : isMlbb ? "Mobile Legends User ID" : "Free Fire Player ID"}
                aria-describedby={statusId}
                onKeyDown={(event) => { if (event.key === "Enter" && !verifying) { event.preventDefault(); void handleVerify(); } }}
              />
              {isMlbb && <input id={modalMode ? "mlbb-modal-zone-id" : "mlbb-zone-id"} inputMode="numeric" autoComplete="off" maxLength={5} value={zoneId} disabled={verifying || entering || checkoutBusy || Boolean(entry) || Boolean(checkoutToken)} onChange={event => { setZoneId(event.target.value.replace(/\D/g, "").slice(0, 5)); setVerifiedPlayer(null); setVerificationMessage(""); }} placeholder="Zone ID" aria-label="Mobile Legends Zone ID" aria-describedby={statusId} />}
              <button type="button" onClick={handleVerify} disabled={verifying || entering || checkoutBusy || Boolean(entry) || Boolean(checkoutToken)} className={styles.verifyButton}>
                {verifying ? <LoaderCircle className={styles.spinIcon} size={17} /> : <ShieldCheck size={17} />}
                {verifying ? "Verifying" : modalMode ? "Verify" : "Verify account"}
              </button>
            </div>
            <p id={statusId} className={styles.verifyStatus + " " + (verifiedPlayer ? styles.verifySuccess : verificationMessage ? styles.verifyError : "")} aria-live="polite">
              {verifiedPlayer ? <CheckCircle2 size={15} /> : null}
              {verificationMessage || (verifiedPlayer ? "Verified: " + verifiedPlayer.name : "Account verification is required before entry.")}
            </p>
            {paidCheckout && !isMlbb && boxType === "standard" && (
              <div role="group" aria-label="Box quantity" className={styles.quantity}>
                <span>Boxes</span>
                {[1, 2, 3, 4, 5].map(count => (
                  <button key={count} type="button" aria-pressed={quantity === count}
                    disabled={checkoutBusy || Boolean(checkoutToken)}
                    onClick={() => setQuantity(count)}>{count}</button>
                ))}
              </div>
            )}
            {modalMode && <LuckyDrawPaymentNotice paidCheckout={paidCheckout} isPaid={paymentReady} price={total} quantity={quantity} />}
            {sandboxPreview && <p className={styles.closedNotice} role="status">Demo only · no charge or prize delivery. Live winning odds may differ.</p>}
            <div className={styles.entryActions}>
              <button type="button" onClick={paidCheckout ? handleCheckout : handleEnter} disabled={paidCheckout ? checkoutBusy || entering || (!checkoutToken && (!verifiedPlayer || verifiedPlayer.id !== playerId.trim() || !campaign?.isOpen)) : (!sandboxPreview && !campaign?.isOpen) || !verifiedPlayer || verifiedPlayer.id !== playerId.trim() || entering || Boolean(entry)} className={styles.enterButton} lang={paidCheckout ? "km" : undefined}>
                {entering || checkoutBusy ? <LoaderCircle className={styles.spinIcon} size={18} /> : <Sparkles size={18} />}
                {paidCheckout ? (checkoutBusy ? "កំពុងរៀបចំ…" : openLabel) : entering ? (sandboxPreview ? "Opening…" : "Drawing your reward…") : (sandboxPreview ? "បើកប្រអប់" : "Draw Now")}
              </button>
              <span className={styles.noCost}>{paidCheckout ? <>Total <strong>{formattedPrice}</strong></> : sandboxPreview ? <>Preview total <strong>{formattedPrice}</strong></> : <><strong>FREE</strong> · No purchase needed</>}</span>
            </div>
            {isRobux && paidCheckout && checkoutToken && !paymentReady && !entry && !showPayment && (
              <button type="button" className={styles.secondaryButton} disabled={checkoutBusy || entering} onClick={changeRobloxUsername}>
                Change Username
              </button>
            )}
            {!isRobux && paidCheckout && checkoutEnded && <button type="button" className={styles.secondaryButton} onClick={startAnotherBox}>Start a new box</button>}
            {!sandboxPreview && !checkoutToken && !campaign?.isOpen && <p className={styles.closedNotice} role="status">{campaignLoading ? "Checking draw availability…" : campaign?.notice || "This draw is not open right now."}</p>}
            {!sandboxPreview && !paidCheckout && campaign?.isOpen && <p className={styles.limitNotice}>{campaign.entriesRemaining.toLocaleString()} entries remaining in this campaign.</p>}
          </div>
        </section>

        {displayEntry && !showResult && !entering && (
          <button type="button" className={styles.entryReceipt} onClick={() => setShowResult(true)}>
            <Trophy size={18} />
            <span><strong>{displayEntry.rewardLabel}</strong> · {deliveryLabel(displayEntry.deliveryStatus)}</span>
          </button>
        )}

        {!modalMode && <LuckyDrawHelp game={game} paidCheckout={paidCheckout} price={boxPrice} />}
        {!modalMode && <Link href="/" className={styles.backLink}>Back to Riel Topup</Link>}
      </div>

      {showResult && displayEntry && createPortal((
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeResult(); }}>
          <section ref={resultRef} data-draw-result="true" className={styles.resultModal + (modalMode ? " " + styles.blackGoldResult : "")} role="dialog" aria-modal="true" aria-labelledby="draw-result-title">
            <button type="button" className={styles.closeButton} aria-label="Close result" onClick={closeResult}><X size={19} /></button>
            <div className={styles.resultMembershipArtwork}><FreeFireRewardArtwork rewardKey={displayEntry.rewardKey} image={(paidRewards || campaign?.rewards)?.find(reward => reward.key === displayEntry.rewardKey)?.image || FALLBACK_ART[displayEntry.rewardKey]} eager /></div>
            <span className={styles.resultIcon}><Trophy size={30} /></span>
            {!(modalMode && paidCheckout) && <p className={styles.resultEyebrow}>{paidCheckout ? config.name.toUpperCase() : displayEntry.simulated ? "SANDBOX SIMULATION · NO DELIVERY" : "FREE FIRE PROMOTIONAL DRAW"}</p>}
            <h2 id="draw-result-title" className={quantity === 1 && modalMode && paidCheckout ? styles.visuallyHidden : undefined}>{quantity > 1 ? `Box ${entries.length} of ${quantity} - ${displayEntry.rewardLabel}` : modalMode && paidCheckout ? displayEntry.rewardLabel : displayEntry.simulated ? "Your preview result" : "Congratulations!"}</h2>
            {quantity > 1 && hasNextBox && <button type="button" className={styles.enterButton} onClick={() => { closeResult(); void handleEnter(); }}>Open box {entries.length + 1} of {quantity}</button>}
            {buyAnotherBox}
            {!boxResults && !(modalMode && paidCheckout) && <p className={styles.wonLine}>{displayEntry.simulated ? "You revealed " : "You won "}<strong>{displayEntry.rewardLabel}</strong></p>}
            {!(modalMode && paidCheckout) && <>
            <div className={styles.resultRows}>
              <div><span>{isRobux ? "Roblox Username" : isMlbb ? "Mobile Legends ID" : "Free Fire ID"}</span><strong>{displayEntry.playerId}</strong></div>
              {isMlbb && <div><span>Zone ID</span><strong>{displayEntry.zoneId || zoneId}</strong></div>}
              <div><span>Entry fee</span><strong>{paidCheckout ? `${formattedPrice} · Paid` : displayEntry.simulated ? `${formattedPrice} (simulated)` : "Free"}</strong></div>
              <div><span>Entry reference</span><strong className={styles.fullReference}>{displayEntry.id}</strong></div>
              <div><span>Delivery status</span><strong data-status={displayEntry.deliveryStatus}>{deliveryLabel(displayEntry.deliveryStatus)}</strong></div>
            </div>
            {displayEntry.deliveryNotice && <p className={styles.deliveryNotice}>{displayEntry.deliveryNotice}</p>}
            <p className={styles.resultNote}>{displayEntry.simulated ? "This is only a visual sandbox preview. No payment, order, or prize delivery occurred." : "The provider confirms delivery status. If it is still processing, this entry will keep its result when you return."}</p>
            <LuckyDrawReceiptTools reference={displayEntry.id} onRefresh={displayEntry.simulated ? undefined : refreshDelivery} />
            </>}
            {!(modalMode && paidCheckout) && <div className={styles.resultActions}>
              {displayEntry.simulated && <button type="button" className={styles.secondaryButton} onClick={resetPreview}>Try again</button>}
              {entry && !displayEntry.simulated && <button type="button" className={styles.secondaryButton} onClick={() => { setShowResult(false); void loadCampaign(); }}>View draw status</button>}
              {modalMode ? <button type="button" className={styles.primaryLink} onClick={closeResult}>Close result</button> : <Link href={`/lucky-draw?category=${currentCategory}`} className={styles.primaryLink}>Back to Lucky Draw</Link>}
            </div>}
          </section>
        </div>
      ), document.body)}
      {paidCheckout && showPayment && paymentData && createPortal(
        <div data-box-payment="true">
          <AbaPayWayV2Modal isOpen data={paymentData} checkoutToken={checkoutToken} paymentCheckUrl={isRobux ? "/api/robux-draw/checkout/check" : isMlbb ? "/api/mlbb-draw/checkout/check" : "/api/free-fire-draw/checkout/check"} successDescription={quantity === 1 ? "Your box is ready to open." : `Your ${quantity} boxes are ready to open.`} onClose={() => setShowPayment(false)} onSuccess={handlePaymentSuccess} onRetry={() => { setShowPayment(false); void handleCheckout(); }} />
        </div>, document.body,
      )}
    </Container>
  );
}
