"use client";

import { Suspense, useState, useEffect, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { toast } from "sonner";
import {
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  Check,
  Copy,
  Send,
} from "lucide-react";
import { ClientGame, ClientPackage } from "@/types/game";
import { trackTikTokEvent } from "@/lib/tiktokPixel";
import { PackageOptions } from "./PackageOptions";
import { DullBobcatCheckbox } from "./DullBobcatCheckbox";
import { BitterDonkeyInput } from "./BitterDonkeyInput";
import type { AbaPayWayV2ModalData } from "./AbaPayWayV2Modal";

const AbaPayWayV2Modal = dynamic(() => import("./AbaPayWayV2Modal"), {
  loading: () => <div role="status" className="fixed inset-0 z-50 grid place-items-center bg-black/70 text-white">Preparing secure payment...</div>,
});

interface GameTopUpClientProps {
  game: ClientGame;
  initialPackages: ClientPackage[];
}

// Only this invisible helper needs the URL query. Keep the form and packages
// server-rendered and cacheable, including when a featured offer is linked.
function PackageSelectionFromUrl({ packages, onSelect }: {
  packages: ClientPackage[];
  onSelect: (pkg: ClientPackage | null) => void;
}) {
  const searchParams = useSearchParams();
  const packageId = searchParams.get("package");

  useEffect(() => {
    if (!packageId) return;
    onSelect(packages.find((pkg) => pkg.id === packageId && pkg.isAvailable) || null);
  }, [packageId, packages, onSelect]);

  return null;
}

interface ActiveOrderInfo {
  orderNumber: string;
  transactionId: string;
  amount: number;
  packageName: string;
  playerId: string;
  serverId?: string;
  playerName?: string;
  paymentStatus: string;
  fulfillmentStatus: string;
}

export function GameTopUpClient({ game, initialPackages }: GameTopUpClientProps) {
  // Account Inputs
  const [userId, setUserId] = useState("");
  const [serverId, setServerId] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifiedName, setVerifiedName] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ userId?: string; serverId?: string }>({});
  const [verifyStatusType, setVerifyStatusType] = useState<"success" | "invalid" | "unsupported" | "unavailable" | null>(null);
  const verificationRequestRef = useRef(0);
  const verifyCacheRef = useRef(new Map<string, { data: Record<string, unknown>; statusType: "success" | "invalid" | "unsupported" | "unavailable"; expiresAt: number }>());
  const [showIdGuide, setShowIdGuide] = useState(false);
  const [headerImg, setHeaderImg] = useState<string>(() => game.image || "/images/freefire.webp");

  // Selected Package — no automatic pre-selection; customer must click to choose
  const [selectedPackage, setSelectedPackage] = useState<ClientPackage | null>(null);
  const selectedPackageRef = useRef<ClientPackage | null>(null);
  const applyPackageSelection = useCallback((pkg: ClientPackage | null) => {
    selectedPackageRef.current = pkg;
    setSelectedPackage(pkg);
  }, []);
  const handlePackageSelect = useCallback((pkg: ClientPackage) => {
    if (!pkg.isAvailable || pkg.isOutOfStock) {
      toast.error("This package is currently out of stock", { id: "package-selection" });
      return;
    }
    const deselected = selectedPackageRef.current?.id === pkg.id;
    applyPackageSelection(deselected ? null : pkg);
    if (deselected) {
      toast("Package deselected", { id: "package-selection", description: pkg.name, duration: 3000 });
    } else {
      trackTikTokEvent("ViewContent", {
        content_type: "product",
        currency: "USD",
        value: pkg.sellingPrice ?? undefined,
        contents: [{
          content_id: pkg.id,
          content_name: pkg.name,
          ...(pkg.sellingPrice !== null ? { price: pkg.sellingPrice, quantity: 1 } : {}),
        }],
      });
      const price = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(pkg.sellingPrice ?? 0);
      toast.success("Package selected", { id: "package-selection", description: `${pkg.name} • ${price}`, duration: 3000 });
    }
  }, [applyPackageSelection]);
  const selectedPaymentMethod = "aba_payway_v2" as const;
  const [paywayV2ModalData, setPaywayV2ModalData] = useState<AbaPayWayV2ModalData | null>(null);
  const [isPaywayV2Open, setIsPaywayV2Open] = useState(false);

  const isTelegramGame = game.slug === "roblox" || game.code === "roblox";
  const isRobuxSend =
    game.slug === "robux-send" ||
    game.code === "robux_send" ||
    game.code === "robux-send";

  const isRobloxUsername = isTelegramGame || isRobuxSend || game.code === "robux";
  const isAccountReady = Boolean(userId.trim()) &&
    (!game.requiresServer || Boolean(serverId.trim())) &&
    !verifying &&
    (verifyStatusType === "success" || (!isRobloxUsername && (verifyStatusType === "unsupported" || verifyStatusType === "unavailable")));
  const selectedTotal = selectedPackage?.sellingPrice ?? null;
  const selectedSubtotal = selectedPackage && selectedPackage.originalPrice !== null && selectedPackage.originalPrice > (selectedTotal ?? 0)
    ? selectedPackage.originalPrice
    : selectedTotal;
  const selectedDiscount = selectedSubtotal !== null && selectedTotal !== null
    ? Math.max(0, selectedSubtotal - selectedTotal)
    : 0;


  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [checkoutComplete, setCheckoutComplete] = useState(false);
  const [activeOrder, setActiveOrder] = useState<ActiveOrderInfo | null>(null);
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const checkoutPendingRef = useRef(false);
  const isComingSoon = game.badge?.trim().toUpperCase().replace(/[\s-]+/g, "_") === "COMING_SOON";
  const hasValidPayableSelection = Boolean(
    selectedPackage?.isAvailable &&
    !selectedPackage?.isOutOfStock &&
    selectedTotal !== null &&
    Number.isFinite(selectedTotal) &&
    selectedTotal > 0,
  );
  const canStartCheckout = !isComingSoon && game.checkoutSupported !== false && !isCheckingOut && isAccountReady && hasValidPayableSelection && Boolean(selectedPaymentMethod);

  // Load the payment UI during selection, without creating a transaction.
  useEffect(() => {
    if (hasValidPayableSelection && !isTelegramGame) {
      void import("./AbaPayWayV2Modal").catch(() => {});
    }
  }, [hasValidPayableSelection, isTelegramGame]);

  useEffect(() => {
    return () => {
      verificationRequestRef.current += 1;
      toast.dismiss("player-verification");
      toast.dismiss("checkout");
    };
  }, []);

  // Player ID verification
  const handleVerify = async () => {
    const cleanUserId = userId.trim();
    const cleanServerId = serverId.trim();
    const nextFieldErrors: { userId?: string; serverId?: string } = {};
    if (!cleanUserId) {
      nextFieldErrors.userId = isTelegramGame
        ? "ត្រូវបញ្ចូល Roblox Username ឱ្យបានត្រឹមត្រូវ"
        : `Enter your ${game.userIdLabel}.`;
    }
    if (game.requiresServer && !cleanServerId) {
      nextFieldErrors.serverId = `Enter your ${game.serverLabel}.`;
    }
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length) {
      if (!cleanUserId) {
        document.getElementById("player-id")?.focus();
      } else {
        document.getElementById("server-id")?.focus();
      }
      return;
    }
    const cacheKey = `${cleanUserId}:${cleanServerId}`;
    const cached = verifyCacheRef.current.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const data = cached.data;
      if (cached.statusType === "success") {
        const name = typeof data.playerName === "string" ? data.playerName : "Verified Player";
        setVerifiedName(name);
        setVerifyStatusType("success");
        toast.success("Player verified", { id: "player-verification", description: name });
        return;
      }
    }

    const requestId = ++verificationRequestRef.current;
    setVerifying(true);
    setVerifyError(null);
    setVerifiedName(null);
    setVerifyStatusType(null);
    toast.loading("Checking Player ID...", { id: "player-verification" });

    try {
      const res = await fetch("/api/player/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier: game.supplier,
          code: isRobuxSend ? "robux_send" : isTelegramGame ? "roblox" : game.code,
          slug: game.slug,
          packageId: selectedPackage?.supplierProductCode || undefined,
          userId: cleanUserId,
          serverId: cleanServerId,
        }),
      });

      const data = await res.json();
      if (verificationRequestRef.current !== requestId) return;
      if (res.ok && data.success) {
        verifyCacheRef.current.set(cacheKey, { data, statusType: "success", expiresAt: Date.now() + 2 * 60_000 });
        setVerifiedName(data.playerName || "Verified Player");
        setVerifyStatusType("success");
        toast.success("Player verified", { id: "player-verification", description: data.playerName || "Verified Player" });
      } else if (isRobloxUsername) {
        const message = data.message || "Could not verify this Roblox username. Please try again.";
        setVerifyError(message);
        setVerifyStatusType("invalid");
        toast.error(message, { id: "player-verification" });
      } else if (game.supplier === "vngzz2" && !res.ok) {
        const message = res.status === 400 && data.message && !/^(Supplier returned HTTP|Verification check failed)/.test(data.message)
          ? data.message
          : "Player verification is temporarily unavailable. Please try again.";
        setVerifyError(message);
        setVerifyStatusType("invalid");
        toast.error(message, { id: "player-verification" });
      } else if (data.isInvalidId) {
        const isLikes = game.slug === "free-fire-likes" || game.slug === "freefire-likes";
        const regionHint = "Check your Free Fire ID. Verification supports Cambodia, Singapore and Malaysia.";
        setVerifyError(isLikes ? regionHint : "Player account not found. Please double check your Player ID.");
        setVerifyStatusType("invalid");
        toast.error(isLikes ? "Free Fire ID not verified" : "Player not found", {
          id: "player-verification",
          description: isLikes ? regionHint : "Please check your Player ID and try again.",
        });
      } else if (data.isSupported === false) {
        setVerifyError("Live nickname verification is not available for this game.");
        setVerifyStatusType("unsupported");
        toast.info("Live verification unavailable", { id: "player-verification", description: "You can still proceed if your Player ID is correct." });
      } else if (data.isUnavailable) {
        setVerifyError("Verification service is busy. You can still proceed if your ID is correct.");
        setVerifyStatusType("unavailable");
        toast.warning("Verification temporarily unavailable", { id: "player-verification", description: "Please try again or check that your Player ID is correct." });
      } else {
        setVerifyError("Player ID could not be validated. Please check your Player ID and try again.");
        setVerifyStatusType("invalid");
        toast.error("Player not found", { id: "player-verification", description: "Please check your Player ID and try again." });
      }
    } catch {
      if (verificationRequestRef.current !== requestId) return;
      setVerifyError(isRobloxUsername ? "Could not reach Roblox. Please try again." : "Network error checking player ID. You can still proceed if your ID is correct.");
      setVerifyStatusType(isRobloxUsername ? "invalid" : "unavailable");
      toast.warning("Verification temporarily unavailable", { id: "player-verification", description: "Check your connection and try again." });
    } finally {
      if (verificationRequestRef.current === requestId) setVerifying(false);
    }
  };

  const handleCopyOrderNumber = async () => {
    if (activeOrder?.orderNumber) {
      try {
        await navigator.clipboard.writeText(activeOrder.orderNumber);
        setCopiedOrderNo(true);
        toast.success("Copied to clipboard", { id: "clipboard" });
        setTimeout(() => setCopiedOrderNo(false), 2000);
      } catch {
        toast.error("Unable to copy", { id: "clipboard", description: "Please copy the order number manually." });
      }
    }
  };

  const validateCheckout = () => {
    if (!userId.trim()) {
      const errorMsg = isTelegramGame
        ? "ត្រូវបញ្ចូល Roblox Username ឱ្យបានត្រឹមត្រូវ"
        : `Enter your ${game.userIdLabel}.`;
      setFieldErrors((current) => ({ ...current, userId: errorMsg }));
      document.getElementById("player-id")?.focus();
      toast.error(errorMsg, { id: "checkout" });
      return false;
    }
    if (game.requiresServer && !serverId.trim()) {
      setFieldErrors((current) => ({ ...current, serverId: `Enter your ${game.serverLabel}.` }));
      document.getElementById("server-id")?.focus();
      toast.error(`Please enter your ${game.serverLabel}`, { id: "checkout" });
      return false;
    }
    if (!isAccountReady) {
      toast.error("Please check and verify your account before checking out", { id: "checkout" });
      return false;
    }
    if (!selectedPackage) {
      toast.error("Please select a top-up package", { id: "checkout" });
      return false;
    }
    if (!selectedPackage.isAvailable || selectedPackage.sellingPrice === null) {
      toast.error("This package is currently unavailable. Please choose another package.", { id: "checkout" });
      return false;
    }
    return true;
  };

  const handleConfirmCheckout = async () => {
    if (checkoutPendingRef.current) return;
    if (!validateCheckout() || !selectedPackage) return;

    const packageToPurchase = selectedPackage;
    trackTikTokEvent("InitiateCheckout", {
      content_type: "product",
      currency: "USD",
      value: packageToPurchase.sellingPrice ?? undefined,
      contents: [{
        content_id: packageToPurchase.id,
        content_name: packageToPurchase.name,
        ...(packageToPurchase.sellingPrice !== null ? { price: packageToPurchase.sellingPrice, quantity: 1 } : {}),
      }],
    });
    checkoutPendingRef.current = true;
    setIsCheckingOut(true);

    if (isTelegramGame) {
      try {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            gameSlug: game.slug || game.code,
            supplier: game.supplier,
            supplierProductCode: packageToPurchase.supplierProductCode || packageToPurchase.id,
            playerId: userId.trim(),
            playerName: verifiedName || userId.trim(),
            paymentMethod: "manual",
          }),
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          toast.error("Unable to create order", {
            id: "checkout",
            description: data?.error || "Please try again or contact support.",
          });
          return;
        }

        const orderNumber = data.orderNumber;
        const khrAmount = Math.round((packageToPurchase.sellingPrice || 0) * 4100).toLocaleString();
        const tgMessage = `🛒 TOP-UP ORDER - ROBLOX SEND\n━━━━━━━━━━━━━━━━━━\nStore: Riel Topup\nOrder ID: ${orderNumber}\nGame: Roblox (Robux Send)\nRoblox Username: ${userId.trim()}\nPackage: ${packageToPurchase.name}\nPrice: $${(packageToPurchase.sellingPrice || 0).toFixed(2)} USD (≈ ${khrAmount} KHR)\nPayment: ABA / Wing / Bakong\n━━━━━━━━━━━━━━━━━━\nHello admin! I want to top up Robux Send for this account.`;

        const tgBase = process.env.NEXT_PUBLIC_TELEGRAM_SUPPORT || "https://t.me/sok_koemsak";
        const tgUrl = `${tgBase}${tgBase.includes("?") ? "&" : "?"}text=${encodeURIComponent(tgMessage)}`;

        if (typeof window !== "undefined") {
          window.open(tgUrl, "_blank", "noopener,noreferrer");
        }

        toast.success("Opening Telegram...", {
          id: "checkout",
          description: "Chat with admin to complete payment and receive your Robux.",
          duration: 4000,
        });
      } catch {
        toast.error("Unable to create order", {
          id: "checkout",
          description: "Check your connection and try again.",
        });
      } finally {
        checkoutPendingRef.current = false;
        setIsCheckingOut(false);
      }
      return;
    }

    // Instant modal display for zero perceived wait time
    setPaywayV2ModalData({
      orderNumber: "",
      transactionId: "generating",
      amount: packageToPurchase.sellingPrice || 0,
      currency: "USD",
      packageName: packageToPurchase.name,
      gameName: game.name,
      merchantName: "Riel Topup",
      isLoading: true,
      qrString: null,
      qrImage: null,
    });
    setIsPaywayV2Open(true);

    try {
      const res = await fetch("/api/payment/khqrpay/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gameSlug: game.slug || game.code,
          supplier: game.supplier,
          supplierProductCode: packageToPurchase.supplierProductCode || packageToPurchase.id,
          expectedPrice: packageToPurchase.sellingPrice,
          playerId: userId.trim(),
          serverId: serverId.trim() || undefined,
          playerName: verifiedName || undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setIsPaywayV2Open(false);
        setPaywayV2ModalData(null);
        toast.error("Unable to start payment", {
          id: "checkout",
          description: data?.error || "Please try again or contact support if the problem continues.",
        });
        return;
      }

      const newOrderInfo: ActiveOrderInfo = {
        orderNumber: data.orderNumber,
        transactionId: data.transactionId,
        amount: data.amount,
        packageName: packageToPurchase.name,
        playerId: userId.trim(),
        serverId: serverId.trim() || undefined,
        playerName: verifiedName || undefined,
        paymentStatus: "PENDING",
        fulfillmentStatus: "NOT_STARTED",
      };
      setActiveOrder(newOrderInfo);

      setPaywayV2ModalData({
        orderNumber: data.orderNumber,
        transactionId: data.transactionId,
        amount: data.amount,
        currency: data.currency || "USD",
        packageName: packageToPurchase.name,
        gameName: game.name,
        merchantName: "Riel Topup",
        qrString: data.qrString,
        qrImage: data.qrImage,
        qrPngUrl: data.qrPngUrl,
        deepLink: data.deepLink,
        payUrl: data.payUrl,
        expireInSec: data.expireInSec,
      });
      setIsPaywayV2Open(true);
      toast.success("KHQR generated", { id: "checkout", description: "Scan with ABA Mobile or any KHQR banking app." });
    } catch {
      setIsPaywayV2Open(false);
      setPaywayV2ModalData(null);
      toast.error("Unable to start payment", { id: "checkout", description: "Check your connection and try again." });
    } finally {
      checkoutPendingRef.current = false;
      setIsCheckingOut(false);
    }
  };

  return (
    <div className="topup-page-shell space-y-4 sm:space-y-5">
      <Suspense fallback={null}>
        <PackageSelectionFromUrl packages={initialPackages} onSelect={applyPackageSelection} />
      </Suspense>
      {/* Back Home button above Game Header Card */}
      <div>
        <Link
          href="/"
          aria-label="Back to home"
          className="topup-back-home group inline-flex items-center gap-1.5 shrink-0 rounded-xl border border-[#DCFCE7] bg-[#F0FDF4] px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-[11px] sm:text-xs font-bold text-[#172033] hover:text-[#16A34A] hover:border-[#16A34A] transition-colors shadow-xs"
        >
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5 text-[#16A34A]" />
          <span>Back Home</span>
        </Link>
      </div>

      {/* Simplified Game Header Card */}
      <div className="topup-game-card rounded-[14px] border border-[#DCFCE7] bg-white px-3 py-3 sm:px-5 sm:py-4">
        <div className="topup-game-header flex items-center justify-between gap-3">
          {/* Left: Game picture and name */}
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <div className="relative h-12 w-12 min-[360px]:h-14 min-[360px]:w-14 sm:h-16 sm:w-16 shrink-0 rounded-xl overflow-hidden border border-[#DCFCE7] shadow-xs bg-[#F0FDF4] group">
              <Image
                src={headerImg}
                alt={game.name}
                fill
                sizes="(min-width: 640px) 64px, 56px"
                quality={80}
                preload
                className="object-cover object-center transition-transform duration-300 group-hover:scale-105"
                onError={() => setHeaderImg("/images/freefire.webp")}
              />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-2xl font-bold text-[#172033] tracking-tight break-words">
                  {game.name}
                </h1>
                {isComingSoon && (
                  <span className="inline-flex items-center rounded-full bg-[#B54779] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                    Coming Soon
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] sm:text-xs text-[#64748B]">Direct top-up &middot; {game.currencyName}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Account and package selection with an order summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Left Column: Top-Up Process */}
        <div className="min-w-0 lg:col-span-8 space-y-4 sm:space-y-5">
          {/* STEP 1: Account Information */}
          <section data-topup-step="1" className="topup-step rounded-[14px] bg-white p-3 min-[360px]:p-3.5 sm:p-5 space-y-3 sm:space-y-4">
            {(isComingSoon || game.checkoutSupported === false) && (
              <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-300">
                {isComingSoon
                  ? "Coming Soon — This game is not available for purchase yet."
                  : "This game requires additional account details. Please contact support to place an order."}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="topup-step-title">
                <span className="topup-step-number">
                  1
                </span>
                <h2 className="text-sm sm:text-base font-bold text-[#172033]">
                  Account Information
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setShowIdGuide(!showIdGuide)}
                aria-expanded={showIdGuide}
                aria-controls="player-id-guide"
                className="flex min-h-7 items-center gap-1 text-[11px] sm:text-xs font-semibold text-[#16A34A] hover:text-[#22C55E] active:text-[#15803D] transition-colors cursor-pointer"
              >
                <HelpCircle className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                <span>How to find ID?</span>
              </button>
            </div>

            {/* Instruction Callout */}
            {showIdGuide && (
              <div id="player-id-guide" className="rounded-xl border border-[#DCFCE7] bg-[#F0FDF4] p-3 text-xs sm:text-sm leading-relaxed text-[#172033] animate-in fade-in">
                <p className="font-semibold text-[#16A34A] mb-1">
                  How to locate your {game.name} ID:
                </p>
                <p className="text-[#64748B]">{game.instruction}</p>
              </div>
            )}

            {isRobuxSend && (
              <aside
                role="note"
                lang="km"
                className="flex items-start gap-2.5 rounded-xl border border-[rgba(253,224,71,0.45)] bg-[rgba(251,191,36,0.12)] px-3.5 py-2.5 text-xs sm:text-sm font-medium leading-relaxed text-[#fef08a]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#fde047]" aria-hidden="true" />
                <span>
                  សូមធ្វើការ Verify Age និងពិនិត្យ Limit គណនី Roblox របស់អ្នកឱ្យបានច្បាស់លាស់ មុនពេលបញ្ជាទិញ Robux Send
                </span>
              </aside>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4">
              <div className={!game.requiresServer ? "sm:col-span-2" : ""}>
                <label htmlFor="player-id" className="block text-xs font-semibold text-[#172033] mb-1">
                  {game.userIdLabel} <span className="text-[#16A34A]">*</span>
                </label>
                <BitterDonkeyInput
                  id="player-id"
                  name="playerId"
                  autoCapitalize={isRobloxUsername ? "none" : undefined}
                  autoCorrect={isRobloxUsername ? "off" : undefined}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={userId}
                  onChange={(e) => {
                    verificationRequestRef.current += 1;
                    toast.dismiss("player-verification");
                    setUserId(isRobloxUsername ? e.target.value.replace(/^\s*@/, "") : e.target.value);
                    setFieldErrors((current) => ({ ...current, userId: undefined }));
                    setVerifying(false);
                    setVerifiedName(null);
                    setVerifyError(null);
                    setVerifyStatusType(null);
                  }}
                  placeholder={isRobloxUsername ? "Roblox username (e.g. Player123)" : `Enter ${game.userIdLabel}`}
                  invalid={Boolean(fieldErrors.userId || (verifyError && verifyStatusType === "invalid"))}
                  aria-describedby={fieldErrors.userId || (verifyError && verifyStatusType === "invalid") ? "player-id-error" : undefined}
                  className="font-mono"
                />
                {fieldErrors.userId ? (
                  <p id="player-id-error" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
                    {fieldErrors.userId}
                  </p>
                ) : isTelegramGame && !verifyError && !verifiedName ? (
                  <p className="mt-1.5 text-xs sm:text-[13px] font-medium text-rose-500 flex items-center gap-1">
                    <span className="text-amber-500">⚠️</span>
                    <span>ត្រូវបញ្ចូល Roblox Username ឱ្យបានត្រឹមត្រូវ</span>
                  </p>
                ) : (verifyError && verifyStatusType === "invalid") ? (
                  <p id="player-id-error" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
                    {verifyError}
                  </p>
                ) : null}
              </div>

              {game.requiresServer && (
                <div>
                  <label htmlFor="server-id" className="block text-xs font-semibold text-[#172033] mb-1">
                    {game.serverLabel} <span className="text-[#16A34A]">*</span>
                  </label>
                  <BitterDonkeyInput
                    id="server-id"
                    name="serverId"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={serverId}
                    onChange={(e) => {
                      verificationRequestRef.current += 1;
                      toast.dismiss("player-verification");
                      setServerId(e.target.value);
                      setFieldErrors((current) => ({ ...current, serverId: undefined }));
                      setVerifying(false);
                      setVerifiedName(null);
                      setVerifyError(null);
                      setVerifyStatusType(null);
                    }}
                    placeholder="Enter Zone ID"
                    invalid={Boolean(fieldErrors.serverId)}
                    aria-describedby={fieldErrors.serverId ? "server-id-error" : undefined}
                    className="font-mono"
                  />
                  {fieldErrors.serverId && (
                    <p id="server-id-error" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
                      {fieldErrors.serverId}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Verification Button & Status */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleVerify}
                disabled={verifying}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#16A34A] px-4 text-xs font-semibold text-white hover:bg-[#22C55E] disabled:opacity-50 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                {verifying ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    <span>Verifying account...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{isRobloxUsername ? "Verify Username" : "Verify Player"}</span>
                  </>
                )}
              </button>

              {verifiedName && (
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#22C55E] bg-emerald-50 border border-[#22C55E]/30 px-2.5 py-1.5 rounded-lg shadow-xs">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                  <span>Verified: {verifiedName}</span>
                </div>
              )}

              {verifyError && (verifyStatusType === "unsupported" || verifyStatusType === "unavailable") && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F59E0B] bg-amber-50 border border-[#F59E0B]/30 px-2.5 py-1.5 rounded-lg">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span>{verifyError}</span>
                </div>
              )}
            </div>
          </section>

          {/* STEP 2: Select Package */}
          <section data-topup-step="2" className="topup-step rounded-[14px] bg-white p-3 min-[360px]:p-3.5 sm:p-5 space-y-3 sm:space-y-4">
            <PackageOptions packages={initialPackages} selectedId={selectedPackage?.id} currencyName={game.currencyName} gameSlug={game.slug} onSelect={handlePackageSelect} />
          </section>

          {/* STEP 3: Payment Method */}
          <section data-topup-step="3" className="topup-step rounded-[14px] bg-white p-3 min-[360px]:p-3.5 sm:p-5 space-y-3 sm:space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="topup-step-title">
                <span className="topup-step-number">3</span>
                <h2 className="text-sm sm:text-base font-bold">
                  {isTelegramGame ? "Order & Payment Method" : "Payment method"}
                </h2>
              </div>
              <span className="text-xs font-semibold text-[#64748B]">
                {isTelegramGame ? "Direct Telegram Chat" : "Scan & Pay"}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3">
              {isTelegramGame ? (
                <div
                  className="topup-payment-method-option flex min-h-[76px] w-full items-center justify-between gap-3 rounded-xl border border-[#0088CC] bg-sky-50/60 ring-2 ring-[#0088CC]/25 p-3 sm:p-4 text-left transition-all"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#0088CC] text-white shadow-xs">
                      <Send className="h-5 w-5 text-white translate-x-[-1px] translate-y-[1px]" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 flex-wrap">
                        <span className="payment-method-title text-sm font-bold text-foreground">
                          Order via Telegram (Roblox Send)
                        </span>
                        <span className="inline-flex items-center rounded-full bg-[#0088CC]/10 px-2 py-0.5 text-[10px] font-bold text-[#0088CC]">
                          @sok_koemsak
                        </span>
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground leading-relaxed">
                        Chat directly to complete payment via <strong className="text-[#172033]">ABA</strong>, <strong className="text-[#172033]">Wing Bank</strong>, or <strong className="text-[#172033]">Bakong</strong> &amp; receive instant Robux Send.
                      </span>
                    </span>
                  </span>
                  <DullBobcatCheckbox
                    checked
                    readOnly
                    size={36}
                    ariaLabel="Telegram payment method selected"
                  />
                </div>
              ) : (
                <div
                  className="topup-payment-method-option flex min-h-[76px] w-full items-center justify-between gap-3 rounded-xl border border-[#004B87] bg-sky-50/50 ring-2 ring-[#004B87]/20 p-3 text-left transition-all"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-[#004B87]">
                      <Image src="/images/aba-logo.webp" alt="ABA" fill sizes="44px" quality={80} loading="lazy" className="object-cover" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-foreground">
                        ABA Mobile &amp; All Cambodian Banks (KHQR)
                      </span>
                    </span>
                  </span>
                  <DullBobcatCheckbox
                    checked
                    readOnly
                    size={36}
                    ariaLabel="KHQR payment method selected"
                  />
                </div>
              )}
            </div>
          </section>

        </div>

        {/* Right Column: Order Summary Drawer / Sticky Card */}
        <div className="min-w-0 lg:col-span-4 lg:sticky lg:top-28 space-y-3.5 sm:space-y-4">
          <div className="topup-summary topup-order-summary rounded-[20px] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#DCFCE7] pb-2.5">
              <h3 className="topup-summary-heading text-sm sm:text-base font-bold"><ShieldCheck aria-hidden="true" size={17} />Order Summary</h3>
            </div>

            {/* Selected Game & Package */}
            <div className="topup-summary-rows space-y-2 text-xs sm:text-sm">
              <div className="topup-summary-row">
                <span className="topup-summary-label">Game</span>
                <span className="topup-summary-value font-bold">{game.name}</span>
              </div>

              <div className="topup-summary-row">
                <span className="topup-summary-label">Package</span>
                <span className="topup-summary-value topup-summary-package font-bold">
                  {selectedPackage?.name || "None"}
                </span>
              </div>

              <div className="topup-summary-row">
                <span className="topup-summary-label">Account</span>
                <span className={`topup-summary-value font-semibold ${verifiedName ? "topup-summary-account-verified" : ""}`}>
                  {verifying ? "Verifying…" : verifiedName ? `Verified · ${verifiedName}` : verifyStatusType === "unsupported" || verifyStatusType === "unavailable" ? "Verification unavailable" : "Not verified"}
                </span>
              </div>

              <div className="topup-summary-row">
                <span className="topup-summary-label">{game.userIdLabel}</span>
                <span className="topup-summary-value font-mono">
                  {userId.trim() || <em className="font-sans">Not provided</em>}
                </span>
              </div>

              {game.requiresServer && (
                <div className="topup-summary-row">
                  <span className="topup-summary-label">{game.serverLabel}</span>
                  <span className="topup-summary-value font-mono">
                    {serverId.trim() || <em className="font-sans">Not provided</em>}
                  </span>
                </div>
              )}

              <div className="topup-summary-row">
                <span className="topup-summary-label">Payment</span>
                <span className="topup-summary-value font-bold">
                  {isTelegramGame ? "Telegram Chat (@sok_koemsak)" : "KHQR (ABA PayWay)"}
                </span>
              </div>
            </div>

            {/* Pricing Details */}
            <div className="topup-summary-pricing border-t pt-3 space-y-1">
              {selectedSubtotal !== null && selectedTotal !== null && selectedDiscount > 0 && (
                <>
                  <div className="topup-summary-secondary flex justify-between text-xs">
                    <span>Subtotal</span>
                    <span>${selectedSubtotal.toFixed(2)}</span>
                  </div>
                  <div className="topup-summary-discount flex justify-between text-xs font-medium">
                    <span>Discount</span>
                    <span>−${selectedDiscount.toFixed(2)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between items-baseline">
                <span className="topup-summary-total-label text-xs sm:text-sm font-bold">Total Amount</span>
                <div className="text-right">
                  <span className="topup-summary-total text-xl sm:text-2xl font-black">
                    {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(selectedTotal ?? 0)}
                  </span>
                  {selectedTotal !== null && (
                    <div className="topup-summary-khr text-[10px]">
                      ≈ {Math.round(selectedTotal * 4100).toLocaleString()} KHR
                    </div>
                  )}
                </div>
              </div>
            </div>

            <p className="topup-summary-hint text-xs leading-relaxed" aria-live="polite">
              {isComingSoon
                ? "Coming Soon — Not available for purchase yet."
                : !isAccountReady
                ? (isTelegramGame ? "Verify your username to continue." : "Verify your account to continue.")
                : !selectedPackage
                ? "Choose your package to continue."
                : isTelegramGame
                ? "Chat directly on Telegram to complete top-up."
                : "Continue to secure KHQR checkout."}
            </p>

            {/* CTA Button */}
            <button
              type="button"
              onClick={handleConfirmCheckout}
              disabled={!canStartCheckout}
              className={`topup-desktop-checkout w-full rounded-xl py-3 px-4 font-bold text-xs sm:text-sm text-white ${
                isTelegramGame
                  ? "bg-[#0088CC] hover:bg-[#0077B5] active:bg-[#006699]"
                  : "bg-[#16A34A] hover:bg-[#15803D] active:bg-[#15803D]"
              } disabled:opacity-50 disabled:pointer-events-none transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-2 active:scale-98`}
            >
              {isCheckingOut ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Processing Order...</span>
                </>
              ) : isTelegramGame ? (
                <>
                  <Send className="h-4 w-4" />
                  <span>ទាក់ទង Telegram ដើម្បីទិញ Robux</span>
                </>
              ) : (
                <>
                  <span>Payment</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            <div className="topup-payment-assurance flex items-center justify-center gap-1.5 pt-0.5">
              <ShieldCheck aria-hidden="true" className={`h-3.5 w-3.5 ${isTelegramGame ? "text-[#0088CC]" : "text-[#22C55E]"}`} />
              <span>
                {isTelegramGame
                  ? "100% Secure • Safe & Fast Delivery"
                  : selectedPaymentMethod === "aba_payway_v2"
                  ? "Official ABA PayWay Rail"
                  : "Secure KHQR Checkout"}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="topup-mobile-payment-bar" role="region" aria-label="Checkout summary">
        <div className="topup-mobile-payment-total" aria-live="polite">
          <span>Total Payment</span>
          <strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(selectedTotal ?? 0)}</strong>
        </div>
        <button
          type="button"
          onClick={handleConfirmCheckout}
          disabled={!canStartCheckout}
          className={isTelegramGame ? "bg-[#0088CC]! hover:bg-[#0077B5]!" : undefined}
        >
          {isCheckingOut ? (
            <><RefreshCw aria-hidden="true" className="topup-mobile-payment-spinner" /><span>Processing</span></>
          ) : isTelegramGame ? (
            <><Send aria-hidden="true" className="h-4 w-4 inline mr-1" /><span>ទាក់ទង Telegram</span></>
          ) : (
            <><span>Payment</span><ArrowRight aria-hidden="true" /></>
          )}
        </button>
      </div>

      {/* Checkout Confirmation Modal / Alert */}
      {!isTelegramGame && checkoutComplete && activeOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl bg-[#0e121b] border border-[rgba(253,224,71,0.34)] p-5 sm:p-7 space-y-5 text-center animate-in zoom-in-95 shadow-[0_24px_60px_rgba(0,0,0,0.75)]">
            {/* Branded Website Logo Header */}
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-dashed border-white/15">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative size-12 shrink-0 overflow-hidden rounded-2xl border border-[rgba(253,224,71,0.48)] bg-[#090b10] p-1 shadow-[0_0_20px_rgba(253,224,71,0.16)]">
                  <Image
                    src="/images/riel-emblem-logo.webp"
                    alt="Riel Topup"
                    width={48}
                    height={48}
                    quality={90}
                    className="size-full object-contain"
                  />
                </div>
                <div className="text-left min-w-0">
                  <span className="block text-base font-black text-[#fde047] tracking-tight">
                    Riel Topup
                  </span>
                  <span className="block text-[10px] font-semibold text-slate-400 tracking-wider uppercase">
                    Official Top-Up Receipt
                  </span>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-[rgba(253,224,71,0.28)] bg-[rgba(253,224,71,0.08)] px-2.5 py-1 text-[10px] font-bold text-[#fde047]">
                rieltopup.store
              </span>
            </div>

            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[rgba(34,197,94,0.14)] text-[#4ade80] border border-[rgba(74,222,128,0.42)] shadow-[0_0_22px_rgba(34,197,94,0.22)]">
              <CheckCircle2 className="h-7 w-7" />
            </div>

            <div className="space-y-1.5">
              <span className="inline-block px-3 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[rgba(34,197,94,0.14)] text-[#4ade80] border border-[rgba(74,222,128,0.38)]">
                Payment Verified
              </span>
              <h3 className="text-xl font-black text-white">Top-Up Dispatched!</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Your payment for{" "}
                <strong className="text-[#fde047]">{activeOrder.packageName}</strong> has been confirmed and queued for direct delivery.
              </p>
            </div>

            <div className="public-order-details rounded-2xl bg-[#080b11] p-4 text-xs text-left space-y-2.5 border border-white/10 font-mono">
              <div className="flex justify-between items-center pb-2 border-b border-dashed border-white/10">
                <span className="text-slate-400 font-sans">Store:</span>
                <span className="text-white font-sans font-bold flex items-center gap-1.5">
                  <Image
                    src="/images/riel-emblem-logo.webp"
                    alt=""
                    width={16}
                    height={16}
                    className="size-4 rounded-sm object-contain"
                  />
                  Riel Topup
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-slate-400 font-sans">Order Number:</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[#fde047] font-bold">{activeOrder.orderNumber}</span>
                  <button
                    type="button"
                    onClick={handleCopyOrderNumber}
                    className="p-1 text-slate-400 hover:text-[#fde047] transition-colors cursor-pointer"
                    aria-label="Copy order number"
                  >
                    {copiedOrderNo ? (
                      <Check className="h-3.5 w-3.5 text-[#4ade80]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">Game:</span>
                <span className="text-slate-100 font-sans font-semibold">{game.name}</span>
              </div>

              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">Package:</span>
                <span className="text-slate-100 font-sans font-semibold">{activeOrder.packageName}</span>
              </div>

              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">Player ID:</span>
                <span className="text-white font-bold">{activeOrder.playerId}</span>
              </div>

              {activeOrder.serverId && (
                <div className="flex justify-between">
                  <span className="text-slate-400 font-sans">Server / Zone:</span>
                  <span className="text-white">{activeOrder.serverId}</span>
                </div>
              )}

              {activeOrder.playerName && (
                <div className="flex justify-between">
                  <span className="text-slate-400 font-sans">IGN:</span>
                  <span className="text-[#4ade80] font-sans font-semibold">{activeOrder.playerName}</span>
                </div>
              )}

              <div className="flex justify-between pt-2 border-t border-dashed border-white/10">
                <span className="text-slate-400 font-sans">Amount Paid:</span>
                <span className="text-[#fde047] font-extrabold text-sm">
                  ${activeOrder.amount.toFixed(2)} USD
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">Status:</span>
                <span className="text-[#4ade80] font-bold">PAID (CONFIRMED)</span>
              </div>

              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">Delivery:</span>
                <span className="text-slate-200 font-sans">Automated Direct API</span>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <Link
                href={`/orders?orderNumber=${encodeURIComponent(activeOrder.orderNumber)}`}
                className="w-full rounded-xl bg-gradient-to-r from-[#fde047] to-[#f59e0b] hover:brightness-105 py-3 text-xs font-extrabold text-[#0b0d12] transition-all shadow-xs flex items-center justify-center gap-1.5"
              >
                <span>Track Live Order Status</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setCheckoutComplete(false)}
                className="w-full rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                Close & Return to Game
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ABA PayWay V2 Interactive QR Modal */}
      {isPaywayV2Open && <AbaPayWayV2Modal
        isOpen={isPaywayV2Open}
        data={paywayV2ModalData}
        onClose={() => setIsPaywayV2Open(false)}
        onSuccess={({ orderNumber, transactionId }) => {
          setIsPaywayV2Open(false);
          setActiveOrder((prev) =>
            prev
              ? {
                  ...prev,
                  orderNumber,
                  transactionId,
                  paymentStatus: "PAID",
                }
              : null
          );
          setCheckoutComplete(true);
        }}
        onRetry={() => {
          setIsPaywayV2Open(false);
          handleConfirmCheckout();
        }}
      />}
    </div>
  );
}
