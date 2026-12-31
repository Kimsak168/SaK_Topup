"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CheckCircle2, Download, X } from "lucide-react";
import { usePaymentQrDownload } from './usePaymentQrDownload';
import { toast } from "sonner";
import { drawDeadline } from "./drawRequest";
import QRCode from "qrcode";
import { getKhqrMerchantName } from "@/lib/khqr";
import styles from "./AbaPayWayV2Modal.module.css";



export interface AbaPayWayV2ModalData {
  orderNumber: string;
  transactionId: string;
  amount: number;
  currency: string;
  packageName: string;
  gameName: string;
  paymentStatus?: string;
  merchantName?: string;
  qrString?: string | null;
  qrImage?: string | null;
  qrPngUrl?: string | null;
  deepLink?: string | null;
  payUrl?: string | null;
  expireInSec?: number;
  isLoading?: boolean;
}

interface AbaPayWayV2ModalProps {
  isOpen: boolean;
  data: AbaPayWayV2ModalData | null;
  onClose: () => void;
  onSuccess: (result: { orderNumber: string; transactionId: string; confirmation: Record<string, unknown> }) => void;
  onRetry?: () => void;
  paymentCheckUrl?: string;
  checkoutToken?: string;
  successDescription?: string;
}

export default function AbaPayWayV2Modal(props: AbaPayWayV2ModalProps) {
  if (!props.isOpen || !props.data) return null;
  return <KhqrPaymentDialog key={props.data.transactionId || props.data.orderNumber} {...props} data={props.data} />;
}

function KhqrPaymentDialog({
  data,
  onClose,
  onSuccess,
  onRetry,
  paymentCheckUrl = "/api/payment/khqrpay/check",
  checkoutToken,
  successDescription = "Your order is now being processed.",
}: Omit<AbaPayWayV2ModalProps, "data"> & { data: AbaPayWayV2ModalData }) {
  const initialSeconds = data.expireInSec && data.expireInSec > 0 ? data.expireInSec : 180;
  const [deadline] = useState(() => Date.now() + initialSeconds * 1000);
  const [timeLeft, setTimeLeft] = useState(initialSeconds);
  const [paymentStatus, setPaymentStatus] = useState(data.paymentStatus?.toUpperCase() || "PENDING");
  const [isSuccess, setIsSuccess] = useState(false);
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const providerQr = data.qrImage || data.qrPngUrl;
  const qrImageRef = useRef<HTMLImageElement>(null);
  const [providerQrFailed, setProviderQrFailed] = useState(false);
  const [generatedQr, setGeneratedQr] = useState<string | null>(null);
  const [generationFailed, setGenerationFailed] = useState(false);
  const renderedQr = generatedQr || (!providerQrFailed && providerQr) || null;
  const qrError = !renderedQr && (!data.qrString || generationFailed);
  const manualCheck = useRef<(() => void) | null>(null);

  const isBox = paymentCheckUrl.endsWith("/checkout/check");
  const inReview = isBox && paymentStatus === "REVIEW";
  const isExpired = timeLeft === 0 || paymentStatus === "EXPIRED";
  const isFailed = paymentStatus === "FAILED";
  const paymentEnded = isExpired || isFailed || isSuccess || inReview;
  // Keep checking late transfers for 15 minutes after the visual countdown.
  const pollingFinished = isSuccess || isFailed;
  const confirmation = useRef<Record<string, unknown>>({});
  const notifySuccess = useEffectEvent(() =>
    onSuccess({ orderNumber: data.orderNumber, transactionId: data.transactionId, confirmation: confirmation.current })
  );

  const handleManualCheck = () => manualCheck.current?.();

  const [confirmClose, setConfirmClose] = useState(false);
  const requestClose = () => {
    if (!data.isLoading && data.transactionId !== "generating" && paymentStatus === "PENDING" && !paymentEnded && !confirmClose) {
      setConfirmClose(true);
    } else {
      onClose();
    }
  };

  const autoLaunchedRef = useRef<string | null>(null);
  const providerLink = data.deepLink?.trim();
  const abaLink = providerLink?.startsWith("abamobilebank://") ? providerLink
    : data.qrString?.startsWith("000201")
      ? `abamobilebank://ababank.com?${new URLSearchParams({ type: "payway", qrcode: data.qrString })}`
      : null;

  useEffect(() => {
    if (!abaLink || data.isLoading || paymentEnded || paymentStatus !== "PENDING") return;
    if (autoLaunchedRef.current === data.transactionId) return;
    const isMobile =
      typeof navigator !== "undefined" &&
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!isMobile || /TikTok|musical_ly|BytedanceWebview|trill/i.test(navigator.userAgent)) return;
    autoLaunchedRef.current = data.transactionId;
    window.location.href = abaLink;
  }, [abaLink, data.isLoading, data.transactionId, paymentEnded, paymentStatus]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  useEffect(() => {
    if (paymentEnded) return;
    const timer = setInterval(() => {
      setTimeLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline, paymentEnded]);

  // Encode immediately while the hosted image loads. Inline images are already ready.
  useEffect(() => {
    const payload = data.qrString;
    if (!payload || data.isLoading || (providerQr?.startsWith("data:") && !providerQrFailed)) return;
    let cancelled = false;
    const encode = async () => {
      if (qrImageRef.current?.complete && qrImageRef.current.naturalWidth) return;
      try {
        const url = await QRCode.toDataURL(payload, {
          errorCorrectionLevel: "H",
          margin: 4,
          width: 360,
          color: { dark: "#000000", light: "#ffffff" },
        });
        if (!cancelled) setGeneratedQr(url);
      } catch {
        if (!cancelled) setGenerationFailed(true);
      }
    };
    void encode();
    return () => { cancelled = true; };
  }, [data.qrString, data.isLoading, providerQr, providerQrFailed]);

  // Manual checks, returning from ABA and periodic polling share one request.
  useEffect(() => {
    if (pollingFinished || data.isLoading || data.transactionId === "generating" ||
        (!data.orderNumber && !data.transactionId && !checkoutToken)) return;
    let active: AbortController | undefined;
    let manual = false;
    let nextCheck: ReturnType<typeof setTimeout>;
    const body = JSON.stringify({
      orderNumber: data.orderNumber, transactionId: data.transactionId,
      ...(checkoutToken ? { checkoutToken } : {}),
    });

    const check = async (requested = false) => {
      if (requested) {
        manual = true;
        setIsCheckingPayment(true);
      }
      if (active) return;
      if (!requested && (document.hidden || Date.now() >= deadline + 900_000)) return;
      clearTimeout(nextCheck);
      active = new AbortController();
      const { signal } = active;
      const startedAt = Date.now();
      try {
        const response = await fetch(paymentCheckUrl, {
          method: "POST", headers: { "Content-Type": "application/json" }, body, signal: drawDeadline(12000, signal),
        });
        const result = response.ok ? await response.json() : null;
        if (signal.aborted) return;
        if (result?.success) {
          const status = result.isPaid === true ? "PAID" : String(result.paymentStatus || "PENDING").toUpperCase();
          setPaymentStatus(status);
          if (status === "PAID" && (!checkoutToken || result.isPaid === true)) {
            confirmation.current = result;
            setIsSuccess(true);
            toast.success("Payment received", { description: successDescription });
            return;
          }
          if (status === "FAILED") return;
          if (manual && status === "PENDING") toast.info("Payment not detected yet", { description: "If you already transferred in ABA, wait a few seconds and tap again." });
        } else if (manual) {
          toast.error("Could not verify payment. Please try again.");
        }
      } catch {
        if (manual && !signal.aborted) toast.error("Network error", { description: "Could not reach payment server." });
      } finally {
        if (!signal.aborted) {
          active = undefined;
          if (manual) setIsCheckingPayment(false);
          manual = false;
        }
      }
      if (!signal.aborted && !document.hidden && Date.now() < deadline + 900_000) {
        // Count network time towards the interval without overlapping requests.
        const interval = Date.now() >= deadline ? 10_000 : isBox ? 2000 : 5000;
        nextCheck = setTimeout(check, Math.max(500, interval - (Date.now() - startedAt)));
      }
    };

    manualCheck.current = () => { void check(true); };
    const pause = () => {
      clearTimeout(nextCheck);
      active?.abort();
      active = undefined;
    };
    const onReturn = () => {
      // Do not wait for a pre-transfer request when the bank app hands back control.
      if (document.hidden) {
        pause();
        return;
      }
      void check(manual);
    };
    window.addEventListener("pagehide", pause);
    window.addEventListener("offline", pause);
    window.addEventListener("online", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    nextCheck = setTimeout(check, isBox ? 500 : 1500);
    return () => {
      manualCheck.current = null;
      pause();
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("offline", pause);
      window.removeEventListener("online", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [data.orderNumber, data.transactionId, data.isLoading, deadline, pollingFinished, paymentCheckUrl, checkoutToken, successDescription, isBox]);

  useEffect(() => {
    if (!isSuccess) return;
    const timer = setTimeout(() => notifySuccess(), 250);
    return () => clearTimeout(timer);
  }, [isSuccess]);

  // Prevent accidental swipe-to-close inside Telegram Mini App while payment is active
  useEffect(() => {
    const webApp = typeof window !== "undefined" ? window.Telegram?.WebApp : undefined;
    const canConfirmClose = Boolean(webApp?.initData && webApp?.isVersionAtLeast?.("6.2"));
    if (!paymentEnded && canConfirmClose && webApp?.enableClosingConfirmation) {
      try {
        webApp.enableClosingConfirmation();
      } catch {
        // ignore
      }
    }
    return () => {
      if (canConfirmClose && webApp?.disableClosingConfirmation) {
        try {
          webApp.disableClosingConfirmation();
        } catch {
          // ignore
        }
      }
    };
  }, [paymentEnded]);

  const currency = (data.currency || "USD").toUpperCase();
  const amount = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: currency === "KHR" ? 0 : 2,
    maximumFractionDigits: currency === "KHR" ? 0 : 2,
  }).format(data.amount);
  const merchantName = getKhqrMerchantName(data.qrString) || data.merchantName || "Riel Topup";
  const formattedMinutes = Math.floor(timeLeft / 60);
  const formattedSeconds = String(timeLeft % 60).padStart(2, "0");

  const { ready: downloadReady, saveQr: handleSaveQr } = usePaymentQrDownload(data.qrString, renderedQr, data.transactionId || data.orderNumber);

  return (
    <div
      className={styles.abaV2Overlay}
      role="dialog"
      aria-modal="true"
      aria-label="ABA KHQR payment"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <section className={styles.abaV2Card}>
        <header className={styles.abaV2Header}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/payments/khqr-wordmark-transparent.webp" alt="KHQR" />
          <button type="button" className={styles.abaV2Close} aria-label="Close payment" onClick={requestClose}>
            <X size={21} aria-hidden="true" />
          </button>
        </header>

        {confirmClose && !paymentEnded ? (
          <div className={styles.abaV2Unavailable}>
            <strong>Close this payment screen?</strong>
            {isBox && <span>Return to this box in the same browser to resume payment.</span>}
            <button type="button" onClick={onClose}>Close payment</button>
            <button type="button" onClick={() => setConfirmClose(false)}>Keep paying</button>
          </div>
        ) : inReview ? (
          <div className={styles.abaV2Unavailable} role="status">
            <strong>Payment received for review</strong>
            <span>Do not pay again. Contact support with order {data.orderNumber}.</span>
            <button type="button" onClick={onClose}>Close</button>
          </div>
        ) : isSuccess ? (
          <div className={styles.abaV2Success} role="status">
            <CheckCircle2 size={52} aria-hidden="true" />
            <h3>Payment received</h3>
            <p>{isBox ? successDescription : `Your ${data.packageName} order is being processed.`}</p>
          </div>
        ) : !paymentEnded && (renderedQr || data.isLoading || data.transactionId === "generating" || (!qrError && timeLeft > 0)) ? (
          <div className={styles.abaV2Body}>
            <div className={styles.abaV2Payee}>
              <div>
                <strong>{merchantName}</strong>
                <span>
                  {amount} <small>{currency}</small>
                </span>
              </div>
              <time aria-label="Time remaining">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.abaV2Loading}
                  src="/payments/loading.svg"
                  alt=""
                  aria-hidden="true"
                />
                {formattedMinutes}:{formattedSeconds}
              </time>
            </div>

            <div className={styles.abaV2Divider} />

            <div className={styles.abaV2Qr}>
              {renderedQr && !data.isLoading ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    ref={qrImageRef}
                    src={renderedQr}
                    fetchPriority="high"
                    alt="Scan this dynamic KHQR to pay the displayed amount"
                    onError={() => {
                      if (!generatedQr && providerQr) {
                        setProviderQrFailed(true);
                      } else {
                        setGeneratedQr(null);
                        setGenerationFailed(true);
                      }
                    }}
                  />
                  <svg className={styles.bakongMark} aria-hidden="true" viewBox="-12 -12 224 224">
                    <circle cx="100" cy="100" r="112" fill="#fff"/>
                    <circle cx="100" cy="100" r="100" fill="#e61e26"/>
                    <path fill="#fff" d="M185 93h-15l-16-16V44h-32L100 20 78 44H46v33l-23 23 23 23v33h32l22 24 22-24h32v-33l16-16h15l-20 21v40h-38l-27 28-27-28H35v-40L8 100l27-28V32h38l27-28 27 28h38v40Z"/>
                    <path fill="#fff" d="M138 93h-11q-3-6-3-11v-7h-9c-4 0-7-4-15-4s-11 4-15 4h-9v8c0 5-4 8-4 17s4 12 4 17v8h9c4 0 7 4 15 4s11-4 15-4h9v-7q0-5 3-11h11l-3 11v18h-18c-5 0-8 4-17 4s-12-4-17-4H65v-18c0-5-4-9-4-18s4-13 4-18V64h18c5 0 8-4 17-4s12 4 17 4h18v18Z"/>
                  </svg>
                </>
              ) : (
                <div className={styles.abaV2QrLoading}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className={styles.abaV2Loading}
                    src="/payments/loading.svg"
                    alt=""
                    style={{ width: 34, height: 34 }}
                  />
                  <span>Generating KHQR...</span>
                </div>
              )}
            </div>

            <footer className={styles.abaV2Footer}>
              <div className={styles.abaV2Scan}>
                <b>Scan to pay</b>
                <span>or</span>
              </div>
              <button
                type="button"
                className={styles.abaV2Download}
                onClick={handleSaveQr}
                disabled={!downloadReady || Boolean(data.isLoading)}
              >
                <Download size={16} aria-hidden="true" /> Download QR
              </button>
              <p>Scan or upload the QR in a banking app that supports KHQR.</p>
            </footer>
          </div>
        ) : (
          <div className={styles.abaV2Unavailable} role="status">
            <strong>
              {isExpired
                ? "Payment session expired"
                : isFailed
                ? "Payment unsuccessful"
                : "KHQR unavailable"}
            </strong>
            <span>{isBox && isExpired ? "Already transferred? Check this order before paying again." : "Create a new secure payment session to continue."}</span>
            {isExpired && (
              <button
                type="button"
                onClick={handleManualCheck}
                disabled={isCheckingPayment}
                className={styles.abaV2Download}
                style={{ width: "100%", justifyContent: "center", marginBottom: "0.5rem" }}
              >
                {isCheckingPayment ? "Checking Payment..." : "I Already Paid — Check Status"}
              </button>
            )}
            {onRetry && (
              <button type="button" onClick={onRetry} disabled={isCheckingPayment}>
                Create new payment
              </button>
            )}
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
