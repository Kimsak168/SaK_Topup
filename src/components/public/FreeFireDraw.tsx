"use client";

import { useStorefrontLocale } from "./StorefrontLocale";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DrawReceiptHeader } from "./DrawReceiptHeader";
import { useDrawResultDialog } from "./useDrawResultDialog";
import { LuckyDrawPaymentNotice } from "./LuckyDrawPaymentNotice";
import { FreeFireRewardArtwork } from "./FreeFireRewardArtwork";
import { CaseOpeningRoulette, type CasePhase } from "./CaseOpeningRoulette";
import { FreeFireWheel, startWheel, wheelAngle } from "./FreeFireWheel";
import { LuckyDrawPoster } from "./LuckyDrawPoster";
import { LuckyDrawHelp, LuckyDrawIntro, LuckyDrawProgress } from "./LuckyDrawGuide";
import AbaPayWayV2Modal, { type AbaPayWayV2ModalData } from "./AbaPayWayV2Modal";
import { drawDeadline, newOpeningId, checkDrawPlayer, fetchDrawJson, loadDrawDetails } from "./drawRequest";
import { FREE_FIRE_BOX_CONFIG, FREE_FIRE_BOX_REWARD_LABELS, getRewardRarity, type FreeFireBoxType } from "@/lib/freeFireBoxConfig";
import { ROBUX_BOX_CONFIG, ROBUX_BOX_REWARD_LABELS } from "@/lib/robuxBoxConfig";
import { MLBB_BOX, MLBB_DIAMOND_PACKAGES, MLBB_LABELS, MLBB_ARTWORK } from "@/lib/mlbbBoxConfig";
import { MAGIC_CHESS_BOX, MAGIC_CHESS_DIAMOND_PACKAGES, MAGIC_CHESS_LABELS, MAGIC_CHESS_ARTWORK } from "@/lib/magicChessBoxConfig";
import { Check, CheckCircle2, ChevronDown, ChevronRight, Gift, LoaderCircle, RotateCcw, ShieldCheck, Trophy, X } from "lucide-react";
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
interface DrawOpening { boxId: string; entryId: string; reward: string; rewardKey: string; openedAt: string | null; deliveryStatus: string | null }

interface CampaignState {
  isOpen: boolean;
  entriesRemaining: number;
  rewards: DrawReward[];
  notice: string | null;
}

const UNLOCK_DURATION_MS = 1800;
const SESSION_KEY = "riel-free-fire-draw-entry";
const CHECKOUT_SESSION_KEY = "riel-free-fire-box-checkout";
const FALLBACK_ART: Record<string, string> = {
  ...MLBB_ARTWORK,
  ...MAGIC_CHESS_ARTWORK,
  "weekly-diamond-pass": "/images/packages/mlbb-weekly-transparent.webp",
  "2987-diamonds": "/images/packages/mlbb-2398.webp",
  "diamonds-25": "/images/mlbb-diamond.webp",
  "diamonds-100": "/images/mlbb-diamond.webp",
  "diamonds-310": "/images/diamond-crystals.webp",
  "diamonds-520": "/images/diamond-crystals.webp",
  "diamonds-5600": "/images/diamond-crystals.webp",
  weekly: "/images/packages/freefire-weekly-transparent.webp",
  "weekly-lite": "/images/packages/ff-weeklylite.webp",
  "weekly-lite-2": "/images/packages/ff-weeklylite.webp",
  "weekly-lite-3": "/images/packages/ff-weeklylite.webp",
  "weekly-lite-5": "/images/packages/ff-weeklylite.webp",
  "weekly-2": "/images/packages/freefire-weekly-transparent.webp",
  "weekly-3": "/images/packages/freefire-weekly-transparent.webp",
  "weekly-5": "/images/packages/freefire-weekly-transparent.webp",
  monthly: "/images/packages/freefire-monthly-transparent.webp",
  "3-in-1": "/images/packages/freefire-3in1-transparent.webp",
  "diamonds-11500": "/images/diamond-crystals.webp",
};

function normalizeDrawRewards(items: unknown): DrawReward[] {
  if (!Array.isArray(items)) return [];
  return items.map((raw) => {
    const item = raw as Record<string, unknown>;
    return {
      key: String(item.key ?? item.rewardId ?? ""),
      label: String(item.label ?? item.rewardName ?? ""),
      image: typeof (item.image ?? item.productImage) === "string" ? String(item.image ?? item.productImage) : null,
      probability: typeof item.probability === "number" ? item.probability : null,
      available: Boolean(item.available),
      inventoryRemaining: typeof item.inventoryRemaining === "number" ? item.inventoryRemaining : null,
    };
  });
}

function normalizeDrawEntry(raw: unknown): DrawEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  return {
    id: String(item.id ?? ""),
    campaignId: String(item.campaignId ?? ""),
    playerId: String(item.playerId ?? item.userId ?? ""),
    zoneId: typeof item.zoneId === "string" ? item.zoneId : undefined,
    playerName: typeof item.playerName === "string" ? item.playerName : undefined,
    rewardKey: String(item.rewardKey ?? item.rewardId ?? ""),
    rewardLabel: String(item.rewardLabel ?? item.rewardName ?? ""),
    probability: typeof item.probability === "number" ? item.probability : 0,
    deliveryStatus: String(item.deliveryStatus ?? "processing"),
    providerStatus: typeof item.providerStatus === "string" ? item.providerStatus : null,
    deliveryNotice: typeof item.deliveryNotice === "string" ? item.deliveryNotice : null,
    simulated: Boolean(item.simulated),
  };
}

function deliveryLabel(status: string, _locale: string) {
  void _locale;
  switch (status) {
    case "simulated": return "សាកល្បង · មិនមានការដឹកជញ្ជូនរង្វាន់ទេ";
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

function useCaseReveal(casePhase: CasePhase, setCasePhase: (phase: CasePhase) => void, finishCase: () => void) {
  useEffect(() => {
    if (casePhase !== "landed" && casePhase !== "revealed") return;
    const timer = casePhase === "landed"
      ? window.setTimeout(() => setCasePhase("revealed"), 1400)
      : window.setTimeout(finishCase, 1750);
    return () => window.clearTimeout(timer);
  }, [casePhase, setCasePhase, finishCase]);
}

// Replay always lands on the saved reward.
function BoxReplay({ rewards, guaranteedKey, guaranteedTitle, savedKey, onResult, mobileLegends = false, magicChess = false }: {
  rewards: CatalogueItem[];
  guaranteedKey?: string;
  guaranteedTitle?: string;
  savedKey: string;
  onResult: () => void;
  mobileLegends?: boolean;
  magicChess?: boolean;
}) {
  const { t, locale } = useStorefrontLocale();
  const [phase, setPhase] = useState<CasePhase>("idle");
  const finish = useCallback(() => {
    setPhase("idle");
    onResult();
  }, [onResult]);

  useEffect(() => {
    if (phase !== "unlocking") return;
    const timer = window.setTimeout(() => setPhase("spinning"), UNLOCK_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  useCaseReveal(phase, setPhase, finish);

  const boxImageSrc = magicChess
    ? MAGIC_CHESS_BOX.chest
    : mobileLegends
      ? MLBB_BOX.chest
      : "/images/lucky-draw/free-fire-gift-box-transparent.webp";
  const boxTitle = magicChess
    ? "ប្រអប់សំណាង Magic Chess"
    : mobileLegends
      ? "ប្រអប់សំណាង Mobile Legends"
      : "ប្រអប់សំណាង Free Fire";

  return (
    <>
      <button
        type="button"
        className={styles.replayOpening}
        onClick={() => setPhase("unlocking")}
        aria-haspopup="dialog"
        lang={locale}
      >
        <RotateCcw size={15} /> {t("Replay", "មើលម្ដងទៀត")}
      </button>
      {phase !== "idle" && (
        <CaseOpeningRoulette
          smoothSpin
          fullOpening


          playback="replay"
          boxImageSrc={boxImageSrc}
          boxTitle={guaranteedTitle ?? boxTitle}
          rewards={rewards}
          phase={phase}
          guaranteedKey={guaranteedKey}
          winningKey={savedKey}
          onSpinComplete={() => setPhase("landed")}
          onSkip={finish}
        />
      )}
    </>
  );
}

type CatalogueItem = Pick<DrawReward, "key" | "image" | "label">;

function publicPackageImage(item: CatalogueItem, packages: readonly CatalogueItem[]) {
  if (item.key === "diamonds-100" || item.key === "diamonds-25" || item.key === "3-in-1") return FALLBACK_ART[item.key];
  if (
    item.key === "weekly-diamond-pass" ||
    (item.key.startsWith("mlbb-") && /weekly/i.test(item.label) && !/elite/i.test(item.label))
  ) {
    return "/images/packages/mlbb-weekly-transparent.webp";
  }
  return packages.find(pkg => pkg.key === item.key)?.image || item.image || FALLBACK_ART[item.key] || null;
}

function getMlbbFallbackArt(key: string, label: string): string {
  if (FALLBACK_ART[key]) return FALLBACK_ART[key];
  if (/diamond\s*pass/i.test(label)) return "/images/packages/mlbb-diamond-pass.webp";
  if (/weekly\s*elite/i.test(label)) return "/images/packages/mlbb-weekly-elite-pack.webp";
  if (/monthly\s*elite/i.test(label)) return "/images/packages/mlbb-monthly-elite-pack.webp";
  if (/twilight/i.test(label)) return "/images/packages/mlbb-twilight.webp";
  if (/weekly/i.test(label)) return "/images/packages/mlbb-weekly-transparent.webp";
  return "/images/mlbb-diamond.webp";
}

function mlbbPassPriority(label: string): number {
  const match = /[\u00d7x]\s*(\d+)/i.exec(label);
  return match ? Number(match[1]) : 1;
}

// Live catalogue packages can differ from the saved draw rewards.
function galleryColor(key: string, label: string) {
  const diamonds = /^(\d+)-diamonds$/.exec(key);
  if (diamonds) {
    const amount = Number(diamonds[1]);
    return amount >= 1000 ? "gold" : amount >= 343 ? "red" : "blue";
  }
  if (key.startsWith("mlbb-") && /weekly/i.test(label)) {
    return mlbbPassPriority(label) >= 3 ? "gold" : "red";
  }
  return getRewardRarity(key);
}

const MAX_MLBB_CATALOGUE_DIAMONDS = 2500;

function selectMlbbCataloguePackages(
  guaranteed: CatalogueItem,
  storePackages: readonly CatalogueItem[],
  maxTotal = 15,
): CatalogueItem[] {
  const others = storePackages.filter(pkg => pkg.key !== guaranteed.key);
  const diamonds: Array<{ item: CatalogueItem; amount: number }> = [];
  const passes: CatalogueItem[] = [];

  for (const pkg of others) {
    const match = /^(\d+)-diamonds$/.exec(pkg.key);
    if (match) {
      const amount = Number(match[1]);
      if (amount <= MAX_MLBB_CATALOGUE_DIAMONDS) diamonds.push({ item: pkg, amount });
    } else {
      passes.push(pkg);
    }
  }

  diamonds.sort((a, b) => a.amount - b.amount);
  passes.sort((a, b) => mlbbPassPriority(a.label) - mlbbPassPriority(b.label));

  const selectedPasses = passes.slice(0, Math.min(3, Math.max(0, maxTotal - 1)));
  const diamondSlots = Math.max(0, maxTotal - 1 - selectedPasses.length);

  let selectedDiamonds: CatalogueItem[];
  if (diamonds.length <= diamondSlots) {
    selectedDiamonds = diamonds.map(entry => entry.item);
  } else if (diamondSlots <= 1) {
    selectedDiamonds = diamondSlots === 1 ? [diamonds[diamonds.length - 1].item] : [];
  } else {
    selectedDiamonds = [];
    for (let i = 0; i < diamondSlots; i += 1) {
      const index = Math.round((i * (diamonds.length - 1)) / (diamondSlots - 1));
      selectedDiamonds.push(diamonds[index].item);
    }
  }

  const selected = [guaranteed, ...selectedDiamonds, ...selectedPasses];
  return [...selected, ...MLBB_DIAMOND_PACKAGES.filter(pkg => !selected.some(item => item.key === pkg.key))].slice(0, maxTotal);
}

const FREE_FIRE_STANDARD_DISPLAY_KEYS = [
  "weekly-lite",
  "weekly",
  "monthly",
  "3-in-1",
] as const;

const FREE_FIRE_VIP_DISPLAY_KEYS = [
  "weekly",
  "diamonds-11500",
  "monthly",
  "3-in-1",
] as const;

function selectFreeFireCataloguePackages(
  activeRewards: readonly CatalogueItem[],
  storePackages: readonly CatalogueItem[],
  boxType: FreeFireBoxType = "standard",
): CatalogueItem[] {
  const byRewardKey = new Map(activeRewards.map(item => [item.key, item]));
  const byStoreKey = new Map(storePackages.map(pkg => [pkg.key, pkg]));
  const displayKeys = boxType === "lite" ? FREE_FIRE_BOX_CONFIG.lite.rewardKeys : boxType === "vip" ? FREE_FIRE_VIP_DISPLAY_KEYS : FREE_FIRE_STANDARD_DISPLAY_KEYS;

  return displayKeys.map((key) => {
    const item = byRewardKey.get(key) ?? byStoreKey.get(key) ?? { key, label: FREE_FIRE_BOX_REWARD_LABELS[key], image: null };
    return {
      key,
      label: FREE_FIRE_BOX_REWARD_LABELS[key] || item.label,
      image: publicPackageImage(item, storePackages),
    };
  });
}

function selectMagicChessCataloguePackages(
  activeRewards: readonly CatalogueItem[],
  maxTotal = 10,
): CatalogueItem[] {
  const pool = new Map<string, CatalogueItem>();
  for (const reward of activeRewards) pool.set(reward.key, reward);
  for (const key of MAGIC_CHESS_BOX.rewardKeys) {
    if (!pool.has(key)) {
      pool.set(key, { key, label: MAGIC_CHESS_LABELS[key] || key, image: MAGIC_CHESS_ARTWORK[key] || null });
    }
  }

  const guaranteed = activeRewards.length === 1 ? activeRewards[0] : null;
  const diamonds: Array<{ item: CatalogueItem; amount: number }> = [];
  const passes: CatalogueItem[] = [];

  for (const item of pool.values()) {
    if (guaranteed && item.key === guaranteed.key) continue;
    const match = /^mcgg-(\d+)-diamonds$/.exec(item.key);
    if (match) diamonds.push({ item, amount: Number(match[1]) });
    else passes.push(item);
  }

  diamonds.sort((a, b) => a.amount - b.amount);
  passes.sort((a, b) => mlbbPassPriority(a.label) - mlbbPassPriority(b.label));

  const selectedPasses = passes.slice(0, Math.min(3, Math.max(0, maxTotal - (guaranteed ? 1 : 0))));
  const diamondSlots = Math.max(0, maxTotal - (guaranteed ? 1 : 0) - selectedPasses.length);

  let selectedDiamonds: CatalogueItem[];
  if (diamonds.length <= diamondSlots) {
    selectedDiamonds = diamonds.map(entry => entry.item);
  } else if (diamondSlots <= 1) {
    selectedDiamonds = diamondSlots === 1 ? [diamonds[0].item] : [];
  } else {
    selectedDiamonds = [];
    for (let i = 0; i < diamondSlots; i += 1) {
      const index = Math.round((i * (diamonds.length - 1)) / (diamondSlots - 1));
      selectedDiamonds.push(diamonds[index].item);
    }
  }

  const selected = [...(guaranteed ? [guaranteed] : []), ...selectedDiamonds, ...selectedPasses];
  return [...selected, ...MAGIC_CHESS_DIAMOND_PACKAGES.filter(pkg => !selected.some(item => item.key === pkg.key))].slice(0, maxTotal);
}

function useStorePackages(game: FreeFireDrawProps["game"]) {
  const [items, setItems] = useState<CatalogueItem[]>([]);
  useEffect(() => {
    if (game === "magic-chess") return;
    const controller = new AbortController();
    const code = game === "mobile-legends" ? "mlbb" : "freefire_khsgmy";
    fetch("/api/games/webbuilder/" + code + "/packages", { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!Array.isArray(data?.packages) || controller.signal.aborted) return;
        const catalogue = new Map<string, CatalogueItem>();
        for (const pkg of data.packages) {
          if (!pkg.isAvailable || !pkg.name) continue;
          const label = pkg.name.trim();
          const amount = /^(\d+)\s*diamonds?$/i.exec(label.replaceAll(",", ""))?.[1];
          const normalizedSlug = label
            .toLowerCase()
            .replace(/ membership$/, "")
            .replace(/\s*[\u00d7x]\s*(\d+)$/i, "-$1")
            .replace(/\s+/g, "-");
          const key = amount
            ? code === "mlbb" ? amount + "-diamonds" : "diamonds-" + amount
            : code === "mlbb" ? "mlbb-" + normalizedSlug : normalizedSlug;
          if (!amount) {
            const isAllowedPass = code === "mlbb"
              ? /\bweekly\b/i.test(label) && !/\belite\b/i.test(label)
              : /^(weekly|monthly|3-in-1)/.test(normalizedSlug);
            if (!isAllowedPass) continue;
          }
          const image = code === "mlbb" && !amount
            ? "/images/packages/mlbb-weekly-transparent.webp"
            : pkg.customImage || (code === "mlbb" ? getMlbbFallbackArt(key, label) : FALLBACK_ART[key]);
          catalogue.set(key, { key, label, image });
        }
        setItems([...catalogue.values()].sort((a, b) => Number(b.key.startsWith("diamonds-")) - Number(a.key.startsWith("diamonds-"))));
      })
      .catch(() => { /* The saved reward remains available if the store is offline. */ });
    return () => controller.abort();
  }, [game]);
  return items;
}

function LuckyDrawPackageGallery({ rewards, title, guaranteedKey, catalogue = false }: {
  rewards: readonly Pick<DrawReward, "key" | "image" | "label">[];
  title: string;
  guaranteedKey?: string;
  catalogue?: boolean;
}) {
  const { t, locale } = useStorefrontLocale();
  const preview = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const poster = (
    <div className={styles.livePool} data-package-poster data-count={rewards.length} data-catalogue={catalogue || guaranteedKey ? "packages" : undefined}>
      {rewards.map(item => (
        <div className={styles.packageTile} data-package-rarity={galleryColor(item.key, item.label)} data-package-key={item.key} data-guaranteed={item.key === guaranteedKey || undefined} key={item.key}>
          <div className={styles.packageCardArtwork}>
            <Image src={item.image || FALLBACK_ART[item.key] || "/images/riel-emblem-logo.webp"} alt="" fill sizes="(max-width: 600px) 24vw, 150px" />
          </div>
          <span>{item.label}</span>
        </div>
      ))}
    </div>
  );
  return (
    <figure className={styles.packageGallery} data-gallery lang={locale} aria-label={title}>
      {poster}
      <button
        type="button"
        className={styles.zoomPoster}
        aria-haspopup="dialog"
        aria-label={t("Enlarge package poster", "ពង្រីករូបភាពកញ្ចប់")}
        onClick={() => { setExpanded(true); preview.current?.showModal(); }}
      />
      <dialog
        ref={preview}
        className={styles.posterPreview}
        aria-label={title}
        onClose={() => setExpanded(false)}
        onKeyDown={event => event.stopPropagation()}
        onClick={event => { if (event.target === event.currentTarget) preview.current?.close(); }}
      >
        <header>
          {title}
          <button type="button" aria-label={t("Close preview", "បិទ")} onClick={() => preview.current?.close()}><X size={20} /></button>
        </header>
        {expanded && poster}
      </dialog>
    </figure>
  );
}

type FreeFireDrawProps = { resumeOrder?: string; recoveryToken?: string; modalMode?: boolean; sandboxPreview?: boolean; paidCheckout?: boolean; boxType?: FreeFireBoxType; game?: "free-fire" | "mobile-legends" | "magic-chess" };

export function FreeFireDraw(props: FreeFireDrawProps) {
  return <FreeFireDrawContent {...props} />;
}

function FreeFireDrawContent({ resumeOrder, recoveryToken, modalMode = false, sandboxPreview = false, paidCheckout = false, boxType = "standard", game = "free-fire" }: FreeFireDrawProps) {
  const { t, locale } = useStorefrontLocale();
  const [boxQuantity, setBoxQuantity] = useState<number | "">(1);
  const [activeBoxType, setActiveBoxType] = useState<FreeFireBoxType>(boxType);
  const isMlbb = game === "mobile-legends";
  const maxBoxQuantity = 10;
  const isMagicChess = game === "magic-chess";
  const isZoneGame = isMlbb || isMagicChess;
  const storePackages = useStorePackages(game);
  const usesFreeFirePoster = paidCheckout && !isZoneGame && activeBoxType !== "vip";
  const compactReceipt = modalMode && paidCheckout && isZoneGame;
  const config = isMlbb ? MLBB_BOX : isMagicChess ? MAGIC_CHESS_BOX : FREE_FIRE_BOX_CONFIG[activeBoxType];
  const labels: Record<string, string> = isMlbb ? MLBB_LABELS : isMagicChess ? MAGIC_CHESS_LABELS : FREE_FIRE_BOX_REWARD_LABELS;
  const REWARD_CARDS = useMemo(() => config.rewardKeys.map((key) => ({
    key,
    label: labels[key],
    image: FALLBACK_ART[key],
  })), [config.rewardKeys, labels]);
  const checkoutSessionKey = isMlbb
    ? "riel-mlbb-box-checkout"
    : isMagicChess
      ? "riel-magic-chess-box-checkout"
      : activeBoxType === "vip"
        ? "riel-free-fire-vip-box-checkout"
        : activeBoxType === "lite" ? "riel-free-fire-lite-box-checkout" : CHECKOUT_SESSION_KEY;
  const drawApiBase = isMlbb ? "/api/mlbb-draw" : isMagicChess ? "/api/magic-chess-draw" : "/api/free-fire-draw";
  const requestDraw = useCallback(async (url: string, options?: RequestInit) => {
    const resolvedUrl = isZoneGame
      ? url.replace("/api/free-fire-draw", drawApiBase)
      : url;
    const result = options?.cache === "no-store" && !options.method
      ? await loadDrawDetails(resolvedUrl)
      : await fetchDrawJson(resolvedUrl, options);
    if (isZoneGame) {
      const data = result.data;
      if (data.userId) data.playerId = data.userId;
      if (data.entry) data.entry = { ...data.entry, playerId: data.entry.userId, rewardKey: data.entry.rewardId, rewardLabel: data.entry.rewardName };
      if (Array.isArray(data.rewards)) data.rewards = data.rewards.map((reward: { rewardId: string; rewardName: string; productImage: string }) => ({ ...reward, key: reward.rewardId, label: reward.rewardName, image: reward.productImage }));
    }
    return result;
  }, [isZoneGame, drawApiBase]);
  const [campaignPrice, setCampaignPrice] = useState<number>(config.price);
  const [checkoutPrice, setBoxPrice] = useState<number | null>(null);
  const boxPrice = checkoutPrice ?? campaignPrice;
  const totalPrice = paidCheckout
    ? Math.round(boxPrice * Number(boxQuantity) * 100) / 100
    : boxPrice;
  const formattedPrice = `$${totalPrice.toFixed(2)}`;
  const [campaign, setCampaign] = useState<CampaignState | null>(null);
  const [campaignLoading, setCampaignLoading] = useState(!sandboxPreview);
  const [campaignError, setCampaignError] = useState(false);
  const [guestCookiePresent, setGuestCookiePresent] = useState<boolean | null>(null);
  // A saved token lets us check the order while campaign details are loading.
  // Keep this decision stable when the campaign response arrives.
  const [savedSessionKey] = useState(() => {
    if (!paidCheckout || sandboxPreview || typeof window === "undefined") return null;
    try {
      return localStorage.getItem(checkoutSessionKey) ? checkoutSessionKey : null;
    } catch {
      return null;
    }
  });
  const hasGuestRecovery = resumeOrder || isZoneGame || sandboxPreview || savedSessionKey === checkoutSessionKey
    ? false : guestCookiePresent;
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
  const [recoveredOrderNumber, setRecoveredOrderNumber] = useState("");
  const hasCheckout = Boolean(checkoutToken || recoveredOrderNumber);
  const [remainingBoxCount, setRemainingBoxCount] = useState<number | null>(null);
  const [openingHistory, setOpeningHistory] = useState<DrawOpening[]>([]);
  const [checkoutBusy, setCheckoutBusy] = useState(paidCheckout);
  const [paymentReady, setPaymentReady] = useState(false);
  const [paymentData, setPaymentData] = useState<AbaPayWayV2ModalData | null>(null);
  const [showPayment, setShowPayment] = useState(false);
  const [checkoutEnded, setCheckoutEnded] = useState(false);
  const [paidRewards, setPaidRewards] = useState<DrawReward[] | null>(null);
  const [casePhase, setCasePhase] = useState<CasePhase>("idle");
  const classicBox = game === "free-fire" && activeBoxType === "standard";
  const [selectedCard, setSelectedCard] = useState<number | null>(null);
  const usesPrizeWheel = game === "free-fire" && !classicBox;
  const rotorRef = useRef<SVGGElement>(null);
  const spinRef = useRef<ReturnType<typeof startWheel> | null>(null);
  const [caseWinningKey, setCaseWinningKey] = useState<string | null>(null);
  const [caseSpinNonce, setCaseSpinNonce] = useState(0);
  const pendingWinEntryRef = useRef<DrawEntry | null>(null);
  const skipCaseRef = useRef(false);
  const openingRequestIdRef = useRef<string | null>(null);
  const closeResult = useCallback(() => {
    setShowResult(false);
    if (paidCheckout && remainingBoxCount !== null && remainingBoxCount > 0) {
      setSelectedCard(null);
      setEntry(null);
    }
  }, [paidCheckout, remainingBoxCount]);
  const showSavedResult = useCallback(() => setShowResult(true), []);
  const resultRef = useDrawResultDialog(showResult, closeResult);
  const animationRef = useRef(false);
  const [editedAccount, setEditedAccount] = useState(false);
  const pendingEntryId = entry?.id;
  const pendingPlayerId = entry?.playerId;
  const pendingDeliveryStatus = entry?.deliveryStatus;
  const playerInputId = isMlbb
    ? (modalMode ? "mlbb-modal-user-id" : "mlbb-user-id")
    : isMagicChess
      ? (modalMode ? "magic-chess-modal-user-id" : "magic-chess-user-id")
      : modalMode ? "free-fire-modal-player-id" : "free-fire-player-id";
  const statusId = modalMode ? "free-fire-modal-verification-status" : "free-fire-verification-status";
  const headingId = modalMode ? "free-fire-modal-rewards-title" : "rewards-title";

  useEffect(() => () => {
    animationRef.current = false;
    spinRef.current?.cancel();
  }, []);

  const loadCampaign = useCallback(async () => {
    setCampaignLoading(true);
    setCampaignError(false);
    try {
      const endpoint = isZoneGame
        ? (paidCheckout ? `${drawApiBase}/checkout` : drawApiBase)
      : (paidCheckout ? `/api/free-fire-draw/checkout?boxType=${activeBoxType}` : "/api/free-fire-draw");
      const { response, data } = await requestDraw(endpoint, { cache: "no-store" });
      if (!response.ok || !data.success) throw new Error("Unable to load draw details.");
      if (response.ok && data.success) {
        setGuestCookiePresent(data.hasGuestRecovery === true);
        setCampaign({ isOpen: data.isOpen, entriesRemaining: data.entriesRemaining, rewards: normalizeDrawRewards(data.rewards), notice: data.notice || null });
        if (paidCheckout && typeof data.price === "number" && data.price > 0) setCampaignPrice(data.price);
      }
    } catch {
      // A campaign outage must not block recovery of an existing purchase.
      setGuestCookiePresent(true);
      setCampaignError(true);
      setCampaign({ isOpen: false, entriesRemaining: 0, rewards: [], notice: "Draw details could not be loaded." });
    } finally {
      setCampaignLoading(false);
    }
  }, [isZoneGame, drawApiBase, paidCheckout, activeBoxType, requestDraw]);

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
    if (!paidCheckout || hasGuestRecovery === null) return;
    let active = true;
    const resume = async () => {
      try {
        let purchase: { token?: string; playerId?: string; zoneId?: string; quantity?: number } = {};
        try { purchase = JSON.parse(localStorage.getItem(checkoutSessionKey) || "{}") || {}; }
        catch { /* A valid HttpOnly recovery cookie can still restore Free Fire. */ }
        if (recoveryToken) purchase = { token: recoveryToken };
        if (!purchase.token || !/^[a-f0-9]{64}$/.test(purchase.token)) {
          purchase = {};
          if (isZoneGame || sandboxPreview) return;
        }
        if (purchase.token && !resumeOrder) {
          setCheckoutToken(purchase.token);
          setPlayerId(purchase.playerId || "");
          if (Number.isInteger(purchase.quantity) && purchase.quantity! >= 1 && purchase.quantity! <= maxBoxQuantity) setBoxQuantity(purchase.quantity!);
          if (isZoneGame) setZoneId(purchase.zoneId || "");
        }
        const check = (body: object) => requestDraw(`${drawApiBase}/checkout/check`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        let result = await check({ orderNumber: resumeOrder, checkoutToken: purchase.token });
        if (!active) return;
        if (resumeOrder && !isZoneGame && purchase.token) {
          if (!recoveryToken && (result.response.status === 404 || result.response.status === 403)) {
            result = await check({ orderNumber: resumeOrder });
          } else if (result.data.success && result.data.orderNumber === resumeOrder) {
            setCheckoutToken(purchase.token);
          }
        }
        if (!active) return;
        // A rejected replacement checkout can leave a token that was never persisted.
        // Ask the server to authenticate the original purchase by cookie instead.
        if (!isZoneGame && !resumeOrder && purchase.token && result.response.status === 404) {
          const recovered = await check({});
          if (!active) return;
          if (recovered.response.ok && recovered.data.success) {
            result = recovered;
            setCheckoutToken("");
            try { localStorage.removeItem(checkoutSessionKey); } catch { /* Cookie remains valid. */ }
          }
        }
        const { response, data } = result;
        if (!resumeOrder && !purchase.token && (!response.ok || !data.success || (data.boxType || "standard") !== activeBoxType ||
          ["EXPIRED", "FAILED"].includes(data.paymentStatus))) return;
        if (resumeOrder && (!response.ok || !data.success || data.orderNumber !== resumeOrder)) {
          setVerificationMessage("Unable to resume this box. Return to your account and try again.");
          return;
        }
        if (resumeOrder && isZoneGame && purchase.token) setCheckoutToken(purchase.token);
        if (!response.ok || !data.success) {
          if (response.status === 404) {
            localStorage.removeItem(checkoutSessionKey);
            setCheckoutToken("");
            setVerificationMessage("");
            return;
          }
          setVerificationMessage(response.status === 403
            ? "Use the original browser to resume this purchase."
            : "Unable to check this purchase. Try again to resume the same checkout.");
          return;
        }
        if (!isZoneGame && (data.boxType || "standard") !== activeBoxType) {
          if (!resumeOrder) localStorage.removeItem(checkoutSessionKey);
          setCheckoutToken("");
          return;
        }
        const resolvedPlayerId = String(data.playerId || data.userId || purchase.playerId);
        if (data.orderNumber) setRecoveredOrderNumber(data.orderNumber);
        setPlayerId(resolvedPlayerId);
        if (isZoneGame) setZoneId(data.zoneId || purchase.zoneId || "");
        if (typeof data.price === "number") setBoxPrice(data.price / Math.max(1, Number(data.totalBoxes) || Number(purchase.quantity) || 1));
        if (Number.isInteger(data.totalBoxes) && data.totalBoxes >= 1 && data.totalBoxes <= maxBoxQuantity) setBoxQuantity(data.totalBoxes);
        setVerifiedPlayer({ id: resolvedPlayerId, name: data.playerName });
        setPaymentReady(data.isPaid === true);
        setPaymentData(data.payment);
        setPaidRewards(normalizeDrawRewards(data.rewards));
        setRemainingBoxCount(typeof data.remainingBoxes === "number" ? data.remainingBoxes : null);
        setOpeningHistory(data.openingHistory || []);
        const ended = !data.isPaid && ["FAILED", "EXPIRED"].includes(data.paymentStatus);
        setCheckoutEnded(ended);
        const normalizedEntry = normalizeDrawEntry(data.entry);
        if ((typeof data.remainingBoxes !== "number" || data.remainingBoxes === 0) && normalizedEntry) { setEntry(normalizedEntry); setHighlightedKey(normalizedEntry.rewardKey); }
        else setEntry(null);
        setVerificationMessage(data.notice || (ended
          ? "This payment has ended. If you already paid, check this payment again before starting another box."
          : data.isPaid ? "Payment confirmed. Your box is ready." : `Resume your existing payment for ${data.playerName || resolvedPlayerId} below.`));
      } catch {
        if (active) setVerificationMessage("Unable to resume payment. Retry this purchase below.");
      } finally { if (active) setCheckoutBusy(false); }
    };
    void resume();
    return () => { active = false; };
  }, [resumeOrder, recoveryToken, paidCheckout, checkoutSessionKey, activeBoxType, isZoneGame, drawApiBase, hasGuestRecovery, requestDraw, sandboxPreview]);



  useEffect(() => {
    if (!pendingEntryId || !pendingPlayerId || !["selected", "processing"].includes(pendingDeliveryStatus || "")) return;
    let active = true;
    let checking = false;
    const purchase = checkoutToken ? { checkoutToken } : { orderNumber: recoveredOrderNumber };
    const timer = window.setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const pollEndpoint = paidCheckout ? `${drawApiBase}/checkout/check` : drawApiBase;
        const { response, data } = await requestDraw(pollEndpoint, {
          method: paidCheckout ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(paidCheckout ? { ...purchase, entryId: pendingEntryId } : { entryId: pendingEntryId, playerId: pendingPlayerId }),
        });
        const nextEntry = normalizeDrawEntry(data.entry);
        if (active && response.ok && data.success && nextEntry?.id === pendingEntryId) {
          setEntry(current => current?.id === pendingEntryId ? nextEntry : current);
          if (Array.isArray(data.openingHistory)) setOpeningHistory(data.openingHistory);
        }
      } catch {
        // Keep showing the last provider-confirmed status while the API is unavailable.
      } finally { checking = false; }
    }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [pendingEntryId, pendingPlayerId, pendingDeliveryStatus, drawApiBase, paidCheckout, checkoutToken, recoveredOrderNumber, requestDraw]);


  const cleanId = playerId.trim();
  const validZone = isMlbb ? /^\d{4,5}$/.test(zoneId) : isMagicChess ? /^\d{3,10}$/.test(zoneId) : true;
  const validAccount = /^\d{6,20}$/.test(cleanId) && validZone;
  const verifyUrl = isZoneGame ? "/api/player/verify" : "/api/free-fire-draw/verify";
  const verifyBody = JSON.stringify(
    isMlbb
      ? { supplier: "webbuilder", code: "mlbb", slug: "mlbb", userId: cleanId, serverId: zoneId }
      : isMagicChess
        ? { supplier: "webbuilder", code: "magic_chess", slug: "magic-chess-gogo", userId: cleanId, serverId: zoneId }
        : { playerId: cleanId }
  );

  useEffect(() => {
    if (!editedAccount || !validAccount || verifying || verifiedPlayer || hasCheckout || entry) return;
    const timer = window.setTimeout(() => {
      void checkDrawPlayer(verifyUrl, verifyBody).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [editedAccount, validAccount, verifying, verifiedPlayer, hasCheckout, entry, verifyUrl, verifyBody]);

  const handleVerify = async () => {
    setEditedAccount(false);
    if (!validAccount) {
      setVerifiedPlayer(null);
      setVerificationMessage(
        isZoneGame
          ? "សូមបញ្ចូលលេខអ្នកលេង និងលេខតំបន់ឱ្យត្រឹមត្រូវ។"
          : "សូមបញ្ចូលលេខអ្នកលេង Free Fire ឱ្យត្រឹមត្រូវ។",
      );
      return;
    }
    setVerifying(true);
    setVerificationMessage("");
    setVerifiedPlayer(null);
    try {
      const { response, data } = await checkDrawPlayer(verifyUrl, verifyBody);
      if (!response.ok || !data.success) throw new Error(data.error || "មិនអាចផ្ទៀងផ្ទាត់គណនីនេះបានទេ។");
      const verifiedName = data.playerName || "Verified Player";
      setPlayerId(cleanId);
      setVerifiedPlayer({ id: cleanId, name: verifiedName });
      setVerificationMessage(
        paidCheckout
          ? `បានផ្ទៀងផ្ទាត់៖ ${verifiedName}។ សូមបន្តបង់ប្រាក់តាម KHQR។`
          : `បានផ្ទៀងផ្ទាត់៖ ${verifiedName}។`,
      );
    } catch (error) {
      setVerificationMessage(error instanceof Error ? error.message : "មិនអាចផ្ទៀងផ្ទាត់គណនីបានទេ។");
    } finally {
      setVerifying(false);
    }
  };

  // Clockwise order on a 2x2 grid: top-left(0) -> top-right(1) -> bottom-right(3) -> bottom-left(2)
  const getClockwiseOrder = (len: number) => (len === 4 ? [0, 1, 3, 2] : Array.from({ length: len }, (_, i) => i));

  const animateToReward = async (
    rewardKey: string,
    cards: readonly CatalogueItem[] = REWARD_CARDS,
    startPos = -1,
  ) => {
    const pool = cards.length ? cards : REWARD_CARDS;
    const targetIdx = pool.findIndex((reward) => reward.key === rewardKey);
    if (targetIdx < 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setHighlightedKey(rewardKey);
      setRevealedKey(rewardKey);
      setShowResult(true);
      return;
    }
    animationRef.current = true;
    const order = getClockwiseOrder(pool.length);
    const targetOrderPos = Math.max(0, order.indexOf(targetIdx));
    const currentPos = ((startPos % order.length) + order.length) % order.length;
    const offset = (targetOrderPos - currentPos + order.length) % order.length;
    // Always do 3 full clockwise laps + exact offset so deceleration lands smoothly on the winner
    const totalSteps = order.length * 3 + (offset === 0 ? order.length : offset);

    for (let step = 1; step <= totalSteps; step += 1) {
      if (!animationRef.current) break;
      const pos = (currentPos + step) % order.length;
      setHighlightedKey(pool[order[pos]].key);
      const progress = step / totalSteps;
      const delay = Math.round(85 + Math.pow(progress, 3) * 225);
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
    if (animationRef.current) {
      setHighlightedKey(rewardKey);
      setRevealedKey(rewardKey);
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      if (animationRef.current) setShowResult(true);
    }
    animationRef.current = false;
  };

  const activeRewardSource = paidRewards?.length ? paidRewards : campaign?.rewards;
  const rewardCards = useMemo<DrawReward[]>(() => activeRewardSource?.length
    ? activeRewardSource.filter(item => !paidCheckout || (item.available && item.probability !== 0)).map((item) => ({
      ...item,
      label: item.label || labels[item.key] || item.key,
      image: publicPackageImage(item, storePackages),
    }))
    : REWARD_CARDS.map((reward) => ({
      ...reward,
      probability: null,
      available: false,
      inventoryRemaining: null,
    })), [activeRewardSource, labels, REWARD_CARDS, paidCheckout, storePackages]);

  const finishCase = useCallback(() => {
    const won = pendingWinEntryRef.current;
    if (!won) {
      // Dismissing the animation never cancels or repeats an opening in flight.
      skipCaseRef.current = true;
      setCasePhase("idle");
      return;
    }
    pendingWinEntryRef.current = null;
    openingRequestIdRef.current = null;
    try { sessionStorage.removeItem(`riel-free-fire-opening:${recoveredOrderNumber || checkoutToken}`); } catch { /* The next attempt gets a fresh request ID. */ }
    animationRef.current = false;
    setHighlightedKey(won.rewardKey);
    setRevealedKey(won.rewardKey);
    setEntry(won);
    setCasePhase("idle");
    setCaseWinningKey(null);
    setEntering(false);
    setShowResult(true);
  }, [recoveredOrderNumber, checkoutToken]);

  useCaseReveal(casePhase, setCasePhase, finishCase);

  const openingInFlight = useRef(false);
  const handleEnter = async (instant = false, cardIndex?: number) => {
    if (openingInFlight.current) return;
    if (entering || entry) return;
    if (paidCheckout && (!paymentReady || remainingBoxCount === 0)) return;
    openingInFlight.current = true;
    if (cardIndex !== undefined) {
      setSelectedCard(cardIndex);
      setVerificationMessage("");
    }
    setEntering(true);
    try {
      if (paidCheckout) {
        const requestKey = `riel-free-fire-opening:${recoveredOrderNumber || checkoutToken}`;
        if (!openingRequestIdRef.current) {
          let savedId: string | null = null;
          try { savedId = sessionStorage.getItem(requestKey); } catch { /* In-memory retry below. */ }
          openingRequestIdRef.current = savedId && /^[a-f0-9-]{36}$/i.test(savedId) ? savedId : newOpeningId();
          try { sessionStorage.setItem(requestKey, openingRequestIdRef.current); } catch { /* Retain ID in memory. */ }
        }
        animationRef.current = true;
        setRevealedKey(null);
        setHighlightedKey(null);
        const skipOpening = instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (usesPrizeWheel && !skipOpening && rotorRef.current?.animate) {
          spinRef.current = startWheel(rotorRef.current);
        }
        setCaseWinningKey(null);
        const baseCards = publicPackages.slice(0, 4);
        const preSpinOrder = getClockwiseOrder(baseCards.length);
        let preSpinDone = false;
        // Keep the last illuminated position so the slowdown starts on the next card.
        let preSpinPos = -1;
        const preSpinLoop = (isZoneGame && !skipOpening && baseCards.length > 1)
          ? (async () => {
            while (!preSpinDone && animationRef.current) {
              preSpinPos = (preSpinPos + 1) % preSpinOrder.length;
              setHighlightedKey(baseCards[preSpinOrder[preSpinPos]].key);
              await new Promise((resolve) => window.setTimeout(resolve, 85));
            }
          })()
          : Promise.resolve();

        let apiResult: { response: Response; data: { success?: boolean; error?: string; entry?: unknown; remainingBoxes?: number; openingHistory?: DrawOpening[] } };
        try {
          apiResult = await requestDraw(`${drawApiBase}/checkout/draw`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(checkoutToken ? { checkoutToken } : { orderNumber: recoveredOrderNumber }), requestId: openingRequestIdRef.current }), signal: drawDeadline(60_000),
          }) as { response: Response; data: { success?: boolean; error?: string; entry?: unknown; remainingBoxes?: number; openingHistory?: DrawOpening[] } };
        } finally {
          preSpinDone = true;
        }
        await preSpinLoop;

        const { response, data } = apiResult;
        const won = normalizeDrawEntry(data.entry);
        if (!response.ok || !data.success || !won) {
          throw new Error(data.error || "Unable to open this box. Retry to recover your paid reward.");
        }
        setRemainingBoxCount(typeof data.remainingBoxes === "number" ? data.remainingBoxes : remainingBoxCount);
        setOpeningHistory(data.openingHistory || []);
        if (!animationRef.current) return;
        setCaseWinningKey(won.rewardKey);
        const wonCard: CatalogueItem = rewardCards.find((r) => r.key === won.rewardKey) ?? {
          key: won.rewardKey,
          label: won.rewardLabel || labels[won.rewardKey] || won.rewardKey,
          image: publicPackageImage({ key: won.rewardKey, label: won.rewardLabel, image: null }, storePackages),
        };
        const spinCards = baseCards.some((c) => c.key === won.rewardKey)
          ? baseCards
          : [...baseCards.slice(0, 3), wonCard];
        if (classicBox) {
          if (cardIndex !== undefined) {
            const order = [0, 1, 3, 2];
            const start = order.indexOf(cardIndex);
            let stop = start;
            // Rotate the reveal position only. The server already selected the reward.
            try {
              const key = "riel-free-fire-last-card";
              const previous = sessionStorage.getItem(key);
              if (previous !== null && /^[0-3]$/.test(previous)) stop = (Number(previous) + 1) % 4;
              sessionStorage.setItem(key, String(stop));
            } catch { /* Use the tapped position when storage is unavailable. */ }
            if (!skipOpening) {
              const steps = 8 + (stop - start + 4) % 4;
              for (let step = 0; step < steps; step++) {
                if (!animationRef.current) return;
                setSelectedCard(order[(start + step) % 4]);
                await new Promise(resolve => window.setTimeout(resolve, 95 + 210 * (step / steps) ** 3));
              }
            }
            if (!animationRef.current) return;
            setSelectedCard(order[stop]);
          }
          setRevealedKey(won.rewardKey);
          // Let the winning card finish flipping before showing its receipt.
          await new Promise(resolve => window.setTimeout(resolve, skipOpening ? 400 : 900));
          if (!animationRef.current) return;
          setEntry(won);
          await new Promise(resolve => window.setTimeout(resolve, skipOpening ? 800 : 1500));
          if (!animationRef.current) return;
          setShowResult(true);
        } else if (skipOpening) {
          setHighlightedKey(won.rewardKey);
          setRevealedKey(won.rewardKey);
          setEntry(won);
          setShowResult(true);
        } else if (usesPrizeWheel) {
          const target = wheelAngle(activeBoxType === "vip", activeBoxType === "lite", won.rewardKey,
            rewardCards.findIndex(card => card.key === won.rewardKey));
          await spinRef.current?.land(target);
          if (!animationRef.current) return;
          await new Promise(resolve => window.setTimeout(resolve, 550));
          if (!animationRef.current) return;
          setRevealedKey(won.rewardKey);
          setEntry(won);
          setShowResult(true);
        } else {
          await animateToReward(won.rewardKey, spinCards, preSpinPos);
          setEntry(won);
        }
        openingRequestIdRef.current = null;
        try { sessionStorage.removeItem(requestKey); } catch { /* The next attempt gets a fresh request ID. */ }
        return;
      }
      if (!verifiedPlayer || verifiedPlayer.id !== playerId.trim() || (!sandboxPreview && !campaign?.isOpen)) return;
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
      setSelectedCard(null);
      setCasePhase("idle");
      setVerificationMessage(error instanceof Error ? error.message : "The free draw is temporarily unavailable.");
      setEntering(false);
    } finally {
      spinRef.current?.cancel();
      spinRef.current = null;
      openingInFlight.current = false;
      if (!(paidCheckout && pendingWinEntryRef.current)) {
        setEntering(false);
      }
    }
  };

  useEffect(() => {
    if (paidCheckout && !isZoneGame && recoveredOrderNumber) {
      window.dispatchEvent(new Event("free-fire-checkout-updated"));
    }
  }, [paidCheckout, isZoneGame, recoveredOrderNumber, paymentReady, remainingBoxCount]);

  const autoStartedVipOrder = useRef("");
  useEffect(() => {
    const order = recoveredOrderNumber || checkoutToken;
    if (!paidCheckout || !usesPrizeWheel || activeBoxType !== "vip" || !paymentReady ||
      checkoutBusy || showPayment || entering || entry || !remainingBoxCount ||
      !order || autoStartedVipOrder.current === order) return;
    autoStartedVipOrder.current = order;
    void handleEnter();
  });

  // The QR modal owns polling while visible. Keep the same order recoverable
  // after a bank-app return, a reload or closing the payment overlay.
  useEffect(() => {
    if (!paidCheckout || showPayment || checkoutBusy || paymentReady ||
      !hasCheckout || paymentData?.paymentStatus === "REVIEW") return;
    const controller = new AbortController();
    let busy = false;
    let attempts = 0;
    let refreshOnReturn = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (busy || document.hidden || controller.signal.aborted) return;
      clearTimeout(timer);
      busy = true;
      refreshOnReturn = false;
      const startedAt = Date.now();
      try {
        const { response, data } = await requestDraw(drawApiBase + "/checkout/check", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(checkoutToken ? { checkoutToken } : { orderNumber: recoveredOrderNumber }),
          signal: drawDeadline(12000, controller.signal),
        });
        if (controller.signal.aborted || response.status === 403 || response.status === 404) return;
        if (response.ok && data.success && (!recoveredOrderNumber || data.orderNumber === recoveredOrderNumber)) {
          if (data.isPaid === true) {
            setRecoveredOrderNumber(data.orderNumber);
            const id = String(data.playerId || data.userId);
            setPlayerId(id);
            setVerifiedPlayer({ id, name: data.playerName });
            if (isZoneGame) setZoneId(data.zoneId);
            setRemainingBoxCount(data.remainingBoxes);
            setOpeningHistory(data.openingHistory || []);
            setPaidRewards(normalizeDrawRewards(data.rewards));
            setEntry(data.remainingBoxes ? null : normalizeDrawEntry(data.entry));
            setVerificationMessage("");
            setPaymentReady(true);
            return;
          }
          if (["FAILED", "EXPIRED", "REVIEW"].includes(data.paymentStatus)) {
            setCheckoutEnded(data.paymentStatus !== "REVIEW");
            setVerificationMessage(data.notice || "Payment ended. If already paid, check this order again before starting another.");
            if (data.paymentStatus !== "EXPIRED") return;
          }
        }
      } catch {
        // A temporary network error must never trigger a replacement payment.
      } finally {
        busy = false;
      }
      if (controller.signal.aborted) return;
      if (refreshOnReturn) {
        timer = setTimeout(check, 0);
      } else if (++attempts < 60) {
        const interval = attempts < 6 ? 2000 : 10000;
        timer = setTimeout(check, Math.max(500, interval - (Date.now() - startedAt)));
      }
    };
    const onReturn = () => {
      if (document.hidden) return;
      // A check started before switching to the bank may still report pending.
      if (busy) refreshOnReturn = true;
      else void check();
    };
    timer = setTimeout(check, 500);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, [paidCheckout, showPayment, checkoutBusy, paymentReady, hasCheckout, paymentData,
    requestDraw, drawApiBase, checkoutToken, recoveredOrderNumber, isZoneGame]);


  const [preparingQr, setPreparingQr] = useState(false);
  const checkoutInFlight = useRef(false);
  const handleCheckout = async (newPayment = false) => {
    if (checkoutInFlight.current) return;
    if (boxQuantity === "" || checkoutBusy || (!verifiedPlayer && !hasCheckout)) return;
    checkoutInFlight.current = true;
    setPreparingQr(true);
    setCheckoutBusy(true);
    setVerificationMessage("");
    setShowPayment(true);
    try {
      // Cookie-only guests already have a QR. Creating a new token would
      // conflict with the pending order and prevent them from resuming it.
      const resumeGuest = !newPayment && !isZoneGame && !checkoutToken && Boolean(recoveredOrderNumber);
      let body: Record<string, unknown> = { orderNumber: recoveredOrderNumber };
      if (!resumeGuest) {
        const token = (!newPayment && checkoutToken) || Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, "0")).join("");
        try {
          localStorage.setItem(checkoutSessionKey, JSON.stringify({ token, playerId, ...(isZoneGame ? { zoneId } : {}), quantity: boxQuantity }));
        } catch {
          // Free Fire also saves a recovery cookie. Other games require the local token.
          if (isZoneGame) throw new Error("Enable browser storage to save and resume this payment.");
        }
        setCheckoutToken(token);
        body = { ...(isZoneGame ? { userId: playerId, zoneId } : { playerId, boxType: activeBoxType }), checkoutToken: token, quantity: boxQuantity };
      }
      const resumeExisting = !newPayment && (resumeGuest || Boolean(recoveredOrderNumber && paymentData));
      const checkoutUrl = drawApiBase + (resumeExisting ? "/checkout/check" : "/checkout");
      let result = await requestDraw(checkoutUrl, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: drawDeadline(60_000),
      });
      if (result.response.status === 409 && !isZoneGame && /resume the existing guest box/i.test(result.data.error || "")) {
        // The rejected token never became a checkout. Restore the cookie-bound purchase instead.
        try { localStorage.removeItem(checkoutSessionKey); } catch { /* Cookie remains valid. */ }
        setCheckoutToken("");
        setRecoveredOrderNumber("");
        result = await requestDraw(drawApiBase + "/checkout/check", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
        });
        if (result.data.success && (result.data.boxType || "standard") !== activeBoxType) {
          setActiveBoxType(result.data.boxType === "vip" || result.data.boxType === "lite" ? result.data.boxType : "standard");
        }
      }
      const { response, data } = result;
      if (!response.ok || !data.success) {
        if (response.status === 409 && /expired/i.test(data.error || "")) setCheckoutEnded(true);
        throw new Error(data.error || "Unable to start payment. Retry this purchase.");
      }
      const confirmedPlayer = String(data.playerId || data.userId || playerId).trim();
      setPlayerId(confirmedPlayer);
      setVerifiedPlayer({ id: confirmedPlayer, name: data.playerName });
      if (typeof data.price === "number") setBoxPrice(data.price / Math.max(1, Number(data.totalBoxes) || boxQuantity));
      if (Number.isInteger(data.totalBoxes) && data.totalBoxes >= 1 && data.totalBoxes <= maxBoxQuantity) setBoxQuantity(data.totalBoxes);
      setPaymentData(data.payment);
      setPaidRewards(normalizeDrawRewards(data.rewards));
      setRemainingBoxCount(typeof data.remainingBoxes === "number" ? data.remainingBoxes : null);
      if (typeof data.orderNumber === "string") setRecoveredOrderNumber(data.orderNumber);
      setPaymentReady(data.isPaid === true);
      setCheckoutEnded(["FAILED", "EXPIRED"].includes(data.paymentStatus));
      if (data.notice) setVerificationMessage(data.notice);
      else if (["FAILED", "EXPIRED"].includes(data.paymentStatus)) setVerificationMessage("This payment has ended. If you already paid, check this payment again before starting another box.");
      setShowPayment(visible => visible && Boolean(data.payment) && !data.isPaid && !["REVIEW", "FAILED", "EXPIRED"].includes(data.paymentStatus));
      setOpeningHistory(data.openingHistory || []);
      const normalizedEntry = normalizeDrawEntry(data.entry);
      if (normalizedEntry && !data.remainingBoxes) { setEntry(normalizedEntry); setHighlightedKey(normalizedEntry.rewardKey); }
    } catch (error) {
      setShowPayment(false);
      setPaymentData(null);
      setVerificationMessage(error instanceof Error ? error.message : "Payment could not be started.");
    } finally {
      setPreparingQr(false);
      checkoutInFlight.current = false;
      setCheckoutBusy(false);
    }
  };

  const handlePaymentSuccess = async (confirmation: Record<string, unknown>) => {
    setShowPayment(false);
    setCheckoutBusy(true);
    try {
      const { response, data } = confirmation.isPaid === true && typeof confirmation.remainingBoxes === "number"
        ? { response: { ok: true }, data: confirmation }
        : await requestDraw(`${drawApiBase}/checkout/check`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(checkoutToken ? { checkoutToken } : { orderNumber: recoveredOrderNumber }),
        });
      if (!response.ok || !data.success || !data.isPaid) throw new Error(data.error || data.notice || "Payment confirmation is pending. Resume this payment to check again.");
      setPaymentReady(true);
      setOpeningHistory(data.openingHistory || []);
      const normalizedEntry = normalizeDrawEntry(data.entry);
      if (normalizedEntry && !data.remainingBoxes) setEntry(normalizedEntry);
      setRemainingBoxCount(typeof data.remainingBoxes === "number" ? data.remainingBoxes : remainingBoxCount);
      setVerificationMessage("");
    } catch (error) {
      setVerificationMessage(error instanceof Error ? error.message : "Payment confirmation is pending.");
    } finally { setCheckoutBusy(false); }
  };

  const startAnotherBox = () => {
    setSelectedCard(null);
    try { localStorage.removeItem(checkoutSessionKey); } catch { /* Storage may be blocked. */ }
    setBoxPrice(null);
    openingRequestIdRef.current = null;
    setCheckoutToken(""); setRecoveredOrderNumber(""); setRemainingBoxCount(null); setOpeningHistory([]); setPaymentData(null); setPaymentReady(false); setCheckoutEnded(false);
    setEntry(null); setShowResult(false); setHighlightedKey(null); setRevealedKey(null); setVerificationMessage(""); setPaidRewards(null);
    setCasePhase("idle"); setCaseWinningKey(null); pendingWinEntryRef.current = null;
  };

  const resetPreview = () => {
    setShowResult(false);
    setEntry(null);
    setHighlightedKey(null);
    setRevealedKey(null);
  };
  const Container = modalMode ? "div" : "main";
  const Heading = modalMode ? "h2" : "h1";
  const displayEntry = entry;
  const visibleWinnerKey = entering ? revealedKey : entry?.rewardKey;
  const paidReveal = paidCheckout && (paymentReady || Boolean(entry));
  const giftStage = paidCheckout && !paymentReady && !entry;
  // Older purchases must display the original pool saved with their checkout.
  const fixedBox = paidCheckout && (
    (isMlbb && rewardCards.length === 1 && rewardCards[0].key === MLBB_BOX.rewardKeys[0]) ||
    (isMagicChess && rewardCards.length === 1 && rewardCards[0].key === MAGIC_CHESS_BOX.rewardKeys[0])
  );
  const fullBoxOpening = false;
  const showFirePoster = usesFreeFirePoster && !paidReveal && !entry && casePhase === "idle";
  const showMlbbPoster = isMlbb && !paidReveal && Boolean(activeRewardSource?.length) && fixedBox && !entry && casePhase === "idle";
  // Keep the public gallery, live spin and replay on the same package list.
  const catalogueSource = campaign?.rewards.length
    ? campaign.rewards.filter(item => !paidCheckout || (item.available && item.probability !== 0)).map(item => ({
      key: item.key,
      label: item.label || labels[item.key] || item.key,
      image: publicPackageImage(item, storePackages),
    }))
    : rewardCards;
  const publicPackages = !catalogueSource.length && !classicBox
    ? []
    : isMagicChess
      ? selectMagicChessCataloguePackages(catalogueSource)
      : isMlbb
        ? selectMlbbCataloguePackages(catalogueSource[0], [...catalogueSource.slice(1), ...storePackages.filter(pkg => !catalogueSource.some(item => item.key === pkg.key))])
        : selectFreeFireCataloguePackages(catalogueSource, storePackages, activeBoxType);

  // A saved order can win a package outside today's public gallery.
  const activeWinKey = entering ? caseWinningKey : entry?.rewardKey;
  const winningReward = rewardCards.find(item => item.key === activeWinKey);
  const reelCards = winningReward && !publicPackages.some(item => item.key === winningReward.key)
    ? [...publicPackages.slice(0, 9), winningReward]
    : publicPackages;
  const dialogPayment = preparingQr ? {
    isLoading: true, transactionId: "generating", orderNumber: "",
    amount: boxPrice * Number(boxQuantity), currency: "USD",
    packageName: "Lucky Box", gameName: game,
  } : paymentData;
  const guaranteedKey = rewardCards.length === 1 ? rewardCards[0].key : undefined;
  const reelTitle = rewardCards.length === 1
    ? t("Guaranteed", "ធានាទទួលបាន") + " · " + rewardCards[0].label
    : reelCards.length > rewardCards.length ? t("Package preview", "មើលកញ្ចប់") : undefined;

  const showFireCatalogue = !isZoneGame && giftStage && rewardCards.length === 1;
  const showMagicChessPoster = isMagicChess && paidCheckout && !paidReveal && !entry && casePhase === "idle";
  function getArtDrawCards() {
    const base = publicPackages.slice(0, 4);
    if (!activeWinKey) return base;
    const winner = winningReward ?? {
      key: activeWinKey,
      label: entry?.rewardLabel || labels[activeWinKey] || activeWinKey,
      image: publicPackageImage({ key: activeWinKey, label: entry?.rewardLabel || activeWinKey, image: null }, storePackages),
    };
    if (classicBox && selectedCard !== null) {
      const previews = base.filter(card => card.key !== activeWinKey).slice(0, 3);
      previews.splice(selectedCard, 0, winner);
      return previews;
    }
    return base.some(item => item.key === activeWinKey) ? base : [...base.slice(0, 3), winner];
  }
  const artDrawCards = getArtDrawCards();
  const savedFireResult = modalMode && fullBoxOpening && Boolean(entry) && !entering;
  const caseBoxImage = isMlbb
    ? MLBB_BOX.chest
    : isMagicChess
      ? MAGIC_CHESS_BOX.chest
      : "/images/lucky-draw/free-fire-gift-box-transparent.webp";
  const drawnReward = rewardCards.find(reward => reward.key === (entering ? highlightedKey : entry?.rewardKey));

  const localizedBoxName = isMlbb
    ? "ប្រអប់សំណាង Mobile Legends"
    : isMagicChess
      ? "ប្រអប់សំណាង Magic Chess"
      : activeBoxType === "vip"
        ? "ប្រអប់សំណាង VIP"
        : activeBoxType === "lite" ? "កាតសំណាង Free Fire" : "ប្រអប់សំណាង Free Fire";
  if (resumeOrder && !paymentReady && !entry) {
    return (
      <main className="mx-auto max-w-lg p-6 text-center" role="status">
        {checkoutBusy ? t("Loading your box…", "កំពុងផ្ទុកប្រអប់របស់អ្នក…")
          : recoveredOrderNumber === resumeOrder && paymentData?.paymentStatus === "PENDING" && !checkoutEnded
          ? t("Checking your payment. Your box will appear here when payment is confirmed.", "កំពុងពិនិត្យការទូទាត់។ ប្រអប់របស់អ្នកនឹងបង្ហាញនៅទីនេះពេលការទូទាត់បានបញ្ជាក់។")
          : t("Reopen this link in the same browser and website you paid on. If it still fails, contact support with your receipt. Do not pay again.", "សូមបើកតំណនេះក្នុងកម្មវិធីរុករក និងគេហទំព័រដែលអ្នកបានបង់ប្រាក់។ បើនៅតែមិនបាន សូមទាក់ទងផ្នែកជំនួយដោយភ្ជាប់បង្កាន់ដៃ។ កុំបង់ប្រាក់ម្ដងទៀត។")}
        <p className="mt-3 break-all">{resumeOrder}</p>
        {!checkoutBusy && <button className={styles.secondaryButton} type="button" onClick={() => window.location.reload()}>ព្យាយាមម្ដងទៀត</button>}
      </main>
    );
  }
  const currentCategory = isMlbb ? "mobile-legends" : isMagicChess ? "magic-chess" : activeBoxType === "standard" ? "free-fire" : activeBoxType;

  return (
    <Container data-saved-fire-result={savedFireResult || undefined} data-fire-opening={fullBoxOpening && paidReveal && !showFirePoster && !showMlbbPoster && !showMagicChessPoster || undefined} data-paid-reveal={paidReveal || undefined} data-lucky-draw-modal={modalMode || undefined} className={styles.page + (modalMode ? " " + styles.modalPage + " " + styles.compactPage : "") + (paidReveal ? " " + styles.revealPage : "")}>
      <div className={styles.shell}>
        {!modalMode && <><LuckyDrawIntro category={currentCategory} /><LuckyDrawProgress verified={Boolean(verifiedPlayer)} completed={Boolean(entry)} paidCheckout={paidCheckout} isPaid={paymentReady} /></>}
        {campaignError && !entry && <div className={styles.campaignAlert} role="alert"><p>Draw details could not be loaded. Check your connection and try again.</p><button type="button" disabled={campaignLoading} onClick={() => { void loadCampaign(); }}>{campaignLoading ? "Checking…" : "Try again"}</button></div>}
        {(giftStage || showFirePoster) && (
          <div className={classicBox ? styles.giftStage : styles.singlePosterStage} data-gift-stage="true">
            <div className={classicBox ? styles.giftPoster : styles.singlePosterBox}>
              {classicBox
                ? <Image src="/images/lucky-draw/free-fire-gift-box.webp" width={340} height={408} alt="Free Fire Lucky Box" className="h-full w-full object-contain" priority />
                : <LuckyDrawPoster category={currentCategory} transparentBackground />}
            </div>
          </div>
        )}
        {paidReveal && !showFirePoster && !showMlbbPoster && !showMagicChessPoster && <section className={styles.singleDraw} data-single-draw="true" aria-label="Draw one reward" aria-busy={entering}>
          {classicBox && (!entry || selectedCard !== null) && <p role="status" lang="km">
            {visibleWinnerKey ? "អ្នកឈ្នះរង្វាន់ហើយ!" : entering ? "កំពុងចាប់រង្វាន់…" : "ប៉ះកាតណាមួយដើម្បីចាប់រង្វាន់"}
          </p>}
          {classicBox && entry && selectedCard === null ? (
            <div className={styles.drawWindow} data-reward={entry.rewardKey}>
              <div className={styles.drawWindowArt}>
                <FreeFireRewardArtwork rewardKey={entry.rewardKey} image={drawnReward?.image || FALLBACK_ART[entry.rewardKey]} eager />
              </div>
            </div>
          ) : usesPrizeWheel ? <FreeFireWheel
            lite={activeBoxType === "lite"}
            vip={activeBoxType === "vip"}
            prizes={rewardCards.some(card => card.key === (caseWinningKey || entry?.rewardKey)) || !(caseWinningKey || entry)
              ? rewardCards
              : [...rewardCards, ...artDrawCards.filter(card => card.key === (caseWinningKey || entry?.rewardKey))]}
            winningKey={entering ? caseWinningKey : entry?.rewardKey}
            revealed={Boolean(entry) && !entering}
            rotorRef={rotorRef}
          /> : <div className={styles.artDrawGrid} data-classic={classicBox || undefined}
            data-picking={classicBox && !entering && !entry && !checkoutBusy && remainingBoxCount !== 0 || undefined}
            data-has-winner={Boolean(visibleWinnerKey) || undefined}>
            {artDrawCards.map((reward, index) => {
              const chosen = classicBox && selectedCard === index;
              const isRevealed = classicBox
                ? Boolean(visibleWinnerKey && chosen)
                : visibleWinnerKey === reward.key;
              const isHighlighted = classicBox ? chosen : entering && highlightedKey === reward.key;
              return (
                <div
                  key={classicBox ? index : reward.key}
                  className={styles.artDrawCard}
                  data-highlighted={isHighlighted || undefined}
                  data-revealed={isRevealed || undefined}
                  aria-label={classicBox ? undefined : isRevealed ? reward.label : "Riel Topup mystery reward"}
                >
                  {classicBox && !isRevealed && <button type="button" className={styles.pickCard}
                    aria-label={t("Choose card", "ជ្រើសរើសកាត") + " " + (index + 1)}
                    disabled={entering || checkoutBusy || remainingBoxCount === 0}
                    onClick={() => void handleEnter(false, index)} />}
                  <div className={styles.artDrawInner}>
                    <div className={classicBox ? styles.classicBack : styles.cardBack} data-card-back="true" aria-hidden={isRevealed}>
                      {!classicBox && <span className={styles.cardShimmer} aria-hidden="true" />}
                      <Image src="/images/riel-emblem-logo.webp" alt={classicBox ? "" : "Riel Topup mystery reward"} width={classicBox ? 76 : 110} height={classicBox ? 76 : 110} priority />
                    </div>
                    {isRevealed && <div className={styles.artDrawFace} aria-hidden={!isRevealed}>
                      {(!classicBox || chosen) && <span className={styles.winnerGlow} aria-hidden="true" />}
                      {chosen && <strong className={styles.wonLabel} lang="km">ឈ្នះ</strong>}
                      <FreeFireRewardArtwork rewardKey={reward.key} image={reward.image || FALLBACK_ART[reward.key]} eager />
                      <span className={styles.artDrawLabel}>{reward.label}</span>
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>}
        </section>}
        {!paidCheckout && <section className={styles.rewardSection} aria-labelledby={headingId}>
          <div className={styles.sectionHeading} hidden={paidReveal && (entering || Boolean(entry))}>
            <div>
              <span className={styles.step}>{paidCheckout ? "YOUR REWARDS" : sandboxPreview ? "EXPLORE THE REWARDS" : "FREE PROMOTIONAL DRAW"}</span>
              <Heading id={headingId}>{isMlbb ? "Mobile Legends rewards" : isMagicChess ? "Magic Chess rewards" : activeBoxType === "vip" ? "Free Fire VIP rewards" : modalMode ? "Free Fire rewards" : "Free Fire Lucky Draw"}</Heading>
            </div>
            <span className={styles.freePill}><CheckCircle2 size={15} /> {paidCheckout ? (paymentReady ? "Payment confirmed" : `$${boxPrice.toFixed(2)} per box`) : sandboxPreview ? "Demo only" : "No purchase required"}</span>
          </div>

          <div className={styles.rewardGrid}>
            {rewardCards.map((reward) => (
              <article
                key={reward.key}
                data-reward={reward.key}
                data-rarity={getRewardRarity(reward.key)}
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
                  {!sandboxPreview && reward.inventoryRemaining !== null && <small className={styles.inventory}>{reward.inventoryRemaining} remaining</small>}
                  {!reward.available && !sandboxPreview && <small className={styles.unavailable}>Currently unavailable</small>}
                </div>
              </article>
            ))}
          </div>

        </section>}

        {paidCheckout && paymentReady && !savedFireResult && <div className={styles.paidDrawActions}>
          {recoveredOrderNumber && <small className="block select-text break-all">{recoveredOrderNumber}</small>}
          {(!modalMode || fullBoxOpening) && !entering && (
            <p role="status" lang="km">
              {entry
                ? "រង្វាន់របស់អ្នកត្រូវបានរក្សាទុក។ សូមពិនិត្យស្ថានភាពដឹកជញ្ជូនខាងក្រោម។"
                : remainingBoxCount === null
                  ? "បានទទួលការទូទាត់។ សូមបើកប្រអប់ដើម្បីមើលរង្វាន់។"
                  : `បានទទួលការទូទាត់។ នៅសល់ ${remainingBoxCount} ប្រអប់។`}
            </p>
          )}
          {!classicBox && !entry && <button type="button" className={styles.enterButton} onClick={() => void handleEnter()} disabled={entering || checkoutBusy || remainingBoxCount === 0} lang="km">{entering ? <LoaderCircle className={styles.spinIcon} size={18} /> : <Gift size={18} />}{activeBoxType === "vip" ? t(entering ? "Drawing…" : "Spin the VIP wheel", entering ? "កំពុងបង្វិល…" : "បង្វិលកង់សំណាង VIP") : entering ? "កំពុងបើក…" : "បើកប្រអប់"}</button>}
          {fullBoxOpening && !entry && !entering && (
            <button type="button" className={styles.instantOpening} onClick={() => void handleEnter(true)} disabled={checkoutBusy || remainingBoxCount === 0}>
              បើកដោយគ្មានចលនា
            </button>
          )}
          {verificationMessage && verificationMessage !== "Payment confirmed. Your box is ready." && <p role="alert">{verificationMessage}</p>}
          {!entering && openingHistory.length > 0 && <ol aria-label="Box opening history" className="mt-3 grid gap-2 text-left text-xs">{openingHistory.map((opening) => <li key={opening.boxId} className="rounded-lg border border-white/10 px-3 py-2"><strong>{opening.reward}</strong><span className="ml-2 opacity-70">{opening.openedAt ? new Date(opening.openedAt).toLocaleString() : "បានបើក"}</span><small className="block opacity-60">ប្រអប់ {opening.boxId} · {opening.deliveryStatus ? deliveryLabel(opening.deliveryStatus, "km") : "បានរក្សាទុក"}</small></li>)}</ol>}
        </div>}

        <section hidden={paidCheckout && (paymentReady || Boolean(entry))} className={styles.entrySection} aria-label={isMlbb ? "Verify your Mobile Legends account" : isMagicChess ? "Verify your Magic Chess account" : "Verify your Free Fire account"}>
          <div className={styles.entryForm}>
            <label htmlFor={playerInputId} lang="km">{isMlbb ? "លេខសម្គាល់អ្នកលេង និងតំបន់ Mobile Legends" : isMagicChess ? "លេខសម្គាល់អ្នកលេង និងតំបន់ Magic Chess" : "លេខអ្នកលេង Free Fire"}</label>
            <div className={styles.inputRow}>
              <input
                id={playerInputId}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
                value={playerId}
                disabled={verifying || entering || checkoutBusy || Boolean(entry) || hasCheckout}
                onChange={(event) => {
                  setEditedAccount(true);
                  setPlayerId(
                    event.target.value.replace(/\D/g, "").slice(0, 20)
                  );
                  setVerifiedPlayer(null);
                  setVerificationMessage("");
                }}
                placeholder={isZoneGame ? "លេខអ្នកលេង" : "បញ្ចូលលេខអ្នកលេង Free Fire"}
                aria-label={isMlbb ? "Mobile Legends User ID" : isMagicChess ? "Magic Chess User ID" : "Free Fire Player ID"}
                aria-describedby={statusId}
                onKeyDown={(event) => { if (event.key === "Enter" && !verifying) { event.preventDefault(); void handleVerify(); } }}
              />
              {isZoneGame && (
                <input
                  id={isMlbb ? (modalMode ? "mlbb-modal-zone-id" : "mlbb-zone-id") : modalMode ? "magic-chess-modal-zone-id" : "magic-chess-zone-id"}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={10}
                  value={zoneId}
                  disabled={verifying || entering || checkoutBusy || Boolean(entry) || hasCheckout}
                  onChange={event => { setEditedAccount(true); setZoneId(event.target.value.replace(/\D/g, "").slice(0, 10)); setVerifiedPlayer(null); setVerificationMessage(""); }}
                  placeholder="លេខតំបន់"
                  aria-label={isMlbb ? "Mobile Legends Zone ID" : "Magic Chess Zone ID"}
                  aria-describedby={statusId}
                />
              )}
              <button type="button" onClick={handleVerify} disabled={verifying || entering || checkoutBusy || Boolean(entry) || hasCheckout} className={styles.verifyButton} lang="km">
                {verifying ? <LoaderCircle className={styles.spinIcon} size={17} /> : <ShieldCheck size={17} />}
                {verifying ? "កំពុងពិនិត្យ" : "ផ្ទៀងផ្ទាត់"}
              </button>
            </div>
            <p id={statusId} className={styles.verifyStatus + " " + (verifiedPlayer ? styles.verifySuccess : verificationMessage ? styles.verifyError : "")} aria-live="polite" lang="km">
              {verifiedPlayer ? <CheckCircle2 size={15} /> : null}
              {verificationMessage || (verifiedPlayer ? "បានផ្ទៀងផ្ទាត់៖ " + verifiedPlayer.name : "សូមផ្ទៀងផ្ទាត់គណនីជាមុន។")}
            </p>
            {modalMode && <LuckyDrawPaymentNotice paidCheckout={paidCheckout} isPaid={paymentReady} price={boxPrice} quantity={boxQuantity} />}
            {sandboxPreview && <p className={styles.closedNotice} role="status">សាកល្បង · មិនគិតប្រាក់ទេ។</p>}
            <div className={styles.entryActions}>
              {paidCheckout && !hasCheckout && (
                <label className={styles.boxQuantityLabel}>
                  <span>ចំនួនប្រអប់</span>
                  <input
                    className={styles.boxQuantityInput}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={2}
                    aria-required="true"
                    aria-invalid={boxQuantity === ""}
                    aria-label="ចំនួនប្រអប់ (1 ដល់ 10)"
                    disabled={checkoutBusy || showPayment}
                    value={boxQuantity}
                    onFocus={event => event.currentTarget.select()}
                    onClick={event => event.currentTarget.select()}
                    onChange={event => {
                      const value = event.currentTarget.value.trim();
                      if (value === "") {
                        setBoxQuantity("");
                        return;
                      }
                      if (/^\d+$/.test(value)) {
                        const parsed = Number(value);
                        if (parsed >= 1 && parsed <= maxBoxQuantity) setBoxQuantity(parsed);
                      }
                    }}
                  />
                </label>
              )}
              <button type="button" onClick={() => void (paidCheckout ? handleCheckout() : handleEnter())} disabled={paidCheckout ? boxQuantity === "" || checkoutBusy || showPayment || entering || (!hasCheckout && (!verifiedPlayer || verifiedPlayer.id !== playerId.trim() || !campaign?.isOpen)) : (!sandboxPreview && !campaign?.isOpen) || !verifiedPlayer || verifiedPlayer.id !== playerId.trim() || entering || Boolean(entry)} className={styles.enterButton} lang="km">
                {entering || checkoutBusy || showPayment ? <LoaderCircle className={styles.spinIcon} size={18} /> : <Gift size={18} />}
                {paidCheckout
                  ? checkoutBusy || showPayment ? "កំពុងរៀបចំ…"
                    : hasCheckout ? "ពិនិត្យការទូទាត់" : "បើកប្រអប់"
                  : entering ? "កំពុងបើក…" : "បើកប្រអប់"}
              </button>
              <span className={styles.noCost} lang="km">{paidCheckout ? <>សរុប <strong aria-live="polite">{formattedPrice}</strong></> : sandboxPreview ? <>សរុប <strong>{formattedPrice}</strong></> : <><strong>ឥតគិតថ្លៃ</strong></>}</span>
            </div>
            {paidCheckout && checkoutEnded && <button type="button" className={styles.secondaryButton} onClick={startAnotherBox} lang="km">បើកប្រអប់ថ្មី</button>}
            {!sandboxPreview && !hasCheckout && !campaign?.isOpen && <p className={styles.closedNotice} role="status" lang="km">{campaignLoading ? "កំពុងពិនិត្យ…" : "ប្រអប់សំណាងនេះត្រូវបានផ្អាកជាបណ្តោះអាសន្ន។"}</p>}
            {!sandboxPreview && !paidCheckout && campaign?.isOpen && <p className={styles.limitNotice} lang="km">នៅសល់ {campaign.entriesRemaining.toLocaleString()} រង្វាន់។</p>}
          </div>
        </section>

        {displayEntry && !showResult && !entering && (
          <button type="button" className={styles.entryReceipt} onClick={() => setShowResult(true)}>
            <Trophy size={18} />
            {savedFireResult ? (
              <>
                <span>
                  <strong>{displayEntry.rewardLabel}</strong>
                  <span aria-live="polite">{deliveryLabel(displayEntry.deliveryStatus, locale)}</span>
                </span>
                <ChevronRight size={18} />
              </>
            ) : <span><strong>{displayEntry.rewardLabel}</strong> · {deliveryLabel(displayEntry.deliveryStatus, locale)}</span>}
          </button>
        )}

        {fullBoxOpening && displayEntry && !showResult && !entering && (
          <div className={styles.savedActions}>
            {savedFireResult && openingHistory.length > 0 && (
              <details className={styles.savedHistory}>
                <summary>
                  {t("Box details", "ព័ត៌មានលម្អិតអំពីប្រអប់")}
                  <ChevronDown size={16} />
                </summary>
                <ol aria-label="Box opening history">
                  {openingHistory.map(opening => (
                    <li key={opening.boxId}>
                      <strong>{opening.reward}</strong>
                      {opening.deliveryStatus && <span>{deliveryLabel(opening.deliveryStatus, locale)}</span>}
                      {opening.openedAt && <time dateTime={opening.openedAt}>{new Date(opening.openedAt).toLocaleString()}</time>}
                      <small>{t("Box ID", "លេខសម្គាល់ប្រអប់")} · {opening.boxId}</small>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {drawnReward && <BoxReplay rewards={reelCards} guaranteedKey={guaranteedKey} guaranteedTitle={reelTitle} savedKey={drawnReward.key} mobileLegends={isMlbb} magicChess={isMagicChess} onResult={showSavedResult} />}
          </div>
        )}
        {paidCheckout && displayEntry && !entering && remainingBoxCount === 0 && (
          resumeOrder
            ? <a className={styles.secondaryButton} href="/account" lang="km">ត្រឡប់ទៅគណនី</a>
            : <button type="button" className={styles.secondaryButton} onClick={startAnotherBox} lang="km">ទិញប្រអប់ថ្មី</button>
        )}
        {!modalMode && <LuckyDrawHelp game={game} paidCheckout={paidCheckout} price={boxPrice} />}
        {!modalMode && <Link href="/" className={styles.backLink} lang="km">ត្រឡប់ទៅទំព័រដើម</Link>}
      </div>

      {showResult && displayEntry && createPortal((
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeResult(); }}>
          <section ref={resultRef} data-draw-result="true" className={styles.resultModal + (modalMode && (isZoneGame || !paidCheckout) ? " " + styles.blackGoldResult : "")} role="dialog" aria-modal="true" aria-labelledby="draw-result-title" lang="km">
            <DrawReceiptHeader title={displayEntry.simulated ? "សាកល្បង" : paidCheckout ? localizedBoxName : "ប្រអប់សំណាង Free Fire"} onClose={closeResult} />
            <div className={styles.resultMembershipArtwork}><FreeFireRewardArtwork rewardKey={displayEntry.rewardKey} image={rewardCards.find(reward => reward.key === displayEntry.rewardKey)?.image || FALLBACK_ART[displayEntry.rewardKey]} eager /></div>
            <h2 id="draw-result-title" className={compactReceipt ? styles.visuallyHidden : undefined}>{compactReceipt ? displayEntry.rewardLabel : displayEntry.simulated ? "លទ្ធផលសាកល្បង" : "អបអរសាទរ!"}</h2>
            {!compactReceipt && <p className={styles.wonLine}>{displayEntry.simulated ? "អ្នកបានបើកឃើញ " : "អ្នកបានឈ្នះ "}<strong>{displayEntry.rewardLabel}</strong></p>}
            {!compactReceipt && <>
              <div className={styles.resultRows}>
                <div><span>{isMlbb ? "លេខគណនី Mobile Legends" : isMagicChess ? "លេខគណនី Magic Chess" : "លេខគណនី Free Fire"}</span><strong>{displayEntry.playerId}</strong></div>
                {isZoneGame && <div><span>លេខតំបន់</span><strong>{displayEntry.zoneId || zoneId}</strong></div>}
                <div><span>តម្លៃសរុប</span><strong>{paidCheckout ? `${formattedPrice} · បានបង់` : displayEntry.simulated ? `${formattedPrice} (សាកល្បង)` : "ឥតគិតថ្លៃ"}</strong></div>
                <div><span>លេខយោង</span><strong className={styles.fullReference}>{displayEntry.id}</strong></div>
                <div><span>ស្ថានភាពដឹកជញ្ជូន</span><strong aria-live="polite" data-status={displayEntry.deliveryStatus}>{deliveryLabel(displayEntry.deliveryStatus, "km")}</strong></div>
              </div>
              {displayEntry.deliveryNotice && ["failed", "manual_review"].includes(displayEntry.deliveryStatus) && (
                <p className={styles.deliveryNotice}>{displayEntry.deliveryNotice}</p>
              )}
            </>}
            {displayEntry.simulated && <button type="button" className={styles.secondaryButton} onClick={resetPreview}>សាកល្បងម្ដងទៀត</button>}
          </section>
        </div>
      ), document.body)}
      {paidCheckout && showPayment && dialogPayment && createPortal(
        <div data-box-payment="true">
          <AbaPayWayV2Modal isOpen data={dialogPayment} checkoutToken={checkoutToken} paymentCheckUrl={`${drawApiBase}/checkout/check`} successDescription="ប្រអប់របស់អ្នករួចរាល់សម្រាប់បើកហើយ។" onClose={() => setShowPayment(false)} onSuccess={({ confirmation }) => { void handlePaymentSuccess(confirmation); }} onRetry={() => { startAnotherBox(); void handleCheckout(true); }} />
        </div>, document.body,
      )}
    </Container>
  );
}
