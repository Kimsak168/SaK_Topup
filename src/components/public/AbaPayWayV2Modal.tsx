"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CheckCircle2, Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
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
  onSuccess: (result: { orderNumber: string; transactionId: string }) => void;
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
  paymentCheckUrl = "/api/payment/vngzz2/check",
  checkoutToken,
  successDescription = "Your order is now being processed.",
}: Omit<AbaPayWayV2ModalProps, "data"> & { data: AbaPayWayV2ModalData }) {
  const initialSeconds = data.expireInSec && data.expireInSec > 0 ? data.expireInSec : 180;
  const [deadline] = useState(() => Date.now() + initialSeconds * 1000);
  const [timeLeft, setTimeLeft] = useState(initialSeconds);
  const [paymentStatus, setPaymentStatus] = useState(data.paymentStatus?.toUpperCase() || "PENDING");
  const [isSuccess, setIsSuccess] = useState(false);
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const [renderedQr, setRenderedQr] = useState<string | null>(data.qrImage || data.qrPngUrl || null);
  const [generatedQr, setGeneratedQr] = useState<string | null>(null);
  const [providerQrFailed, setProviderQrFailed] = useState(false);
  const [qrError, setQrError] = useState(false);

  const isExpired = timeLeft === 0 || paymentStatus === "EXPIRED";
  const isFailed = paymentStatus === "FAILED";
  const paymentEnded = isExpired || isFailed || isSuccess;
  // Polling continues in the background even if the 3-minute visual timer reaches 0,
  // allowing late payments (up to 7 minutes) from mobile banking apps to be caught automatically!
  const pollingFinished = isSuccess || isFailed;
  const notifySuccess = useEffectEvent(() =>
    onSuccess({ orderNumber: data.orderNumber, transactionId: data.transactionId })
  );

  const handleManualCheck = async () => {
    if (isCheckingPayment || (!data.orderNumber && !data.transactionId && !checkoutToken)) return;
    setIsCheckingPayment(true);
    try {
      const response = await fetch(paymentCheckUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber: data.orderNumber, transactionId: data.transactionId, ...(checkoutToken ? { checkoutToken } : {}) }),
      });
      const result = response.ok ? await response.json() : null;
      if (result?.success) {
        const status = result.isPaid ? "PAID" : String(result.paymentStatus || "PENDING").toUpperCase();
        setPaymentStatus(status);
        if (status === "PAID") {
          setIsSuccess(true);
          toast.success("Payment received", { description: successDescription });
          return;
        }
        if (status === "EXPIRED" || status === "PENDING") {
          toast.info("Payment not detected yet", { description: "If you already transferred in ABA, wait a few seconds and tap again." });
        }
      }
    } catch {
      toast.error("Network error", { description: "Could not reach payment server." });
    } finally {
      setIsCheckingPayment(false);
    }
  };

  const requestClose = () => {
    if (data.isLoading || data.transactionId === "generating") {
      onClose();
      return;
    }
    if (paymentStatus === "PENDING" && !paymentEnded && !window.confirm("Do you want to cancel this order?")) {
      return;
    }
    onClose();
  };

  const autoLaunchedRef = useRef<string | null>(null);

  useEffect(() => {
    if (data.isLoading || paymentEnded || paymentStatus !== "PENDING") return;
    let deepLink = data.deepLink?.trim();
    if (!deepLink?.startsWith("abamobilebank://")) {
      if (!data.qrString?.startsWith("000201")) return;
      const query = new URLSearchParams({ type: "payway", qrcode: data.qrString });
      deepLink = `abamobilebank://ababank.com?${query}`;
    }
    if (autoLaunchedRef.current === data.transactionId) return;
    const isMobile =
      typeof navigator !== "undefined" &&
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!isMobile) return;
    autoLaunchedRef.current = data.transactionId;
    window.location.href = deepLink;
  }, [data.deepLink, data.qrString, data.isLoading, data.transactionId, paymentEnded, paymentStatus]);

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

  // Prefer the payment provider's QR image and keep a clean generated QR as fallback.
  useEffect(() => {
    let cancelled = false;
    const providerQr = data.qrImage || data.qrPngUrl || null;

    // Show the provider QR as soon as it arrives. Local encoding is only a
    // fallback, so it should never delay a customer who already has a QR.
    setGeneratedQr(null);
    setProviderQrFailed(false);
    if (providerQr) {
      setRenderedQr(providerQr);
      setQrError(false);
    } else {
      setRenderedQr(null);
      setQrError(false);
    }

    const render = async () => {
      try {
        if (!data.qrString) {
          if (!cancelled && !providerQr) {
            setRenderedQr(null);
            setGeneratedQr(null);
            setQrError(true);
          }
          return;
        }

        // Keep the fallback QR high-contrast and standard sized for reliable scans.
        const canvas = document.createElement("canvas");
        await QRCode.toCanvas(canvas, data.qrString, {
          errorCorrectionLevel: "H",
          margin: 4,
          width: 360,
          color: { dark: "#000000", light: "#ffffff" },
        });

        const url = canvas.toDataURL("image/png");
        if (!cancelled) {
          setGeneratedQr(url);
          if (!providerQr) {
            setRenderedQr(url);
            setQrError(false);
          }
        }
      } catch {
        if (!cancelled) {
          setGeneratedQr(null);
          if (!providerQr) {
            setRenderedQr(null);
            setQrError(true);
          }
        }
      }
    };

    void render();
    return () => {
      cancelled = true;
    };
  }, [data.qrString, data.qrImage, data.qrPngUrl]);

  useEffect(() => {
    if (!providerQrFailed) return;
    if (generatedQr) {
      setRenderedQr(generatedQr);
      setQrError(false);
    } else {
      setRenderedQr(null);
      setQrError(true);
    }
  }, [generatedQr, providerQrFailed]);

  // Payment status polling
  useEffect(() => {
    if (pollingFinished || data.isLoading || data.transactionId === "generating" || (!data.orderNumber && !checkoutToken)) return;
    let cancelled = false;
    let inFlight = false;
    let nextCheck: ReturnType<typeof setTimeout>;
    const controller = new AbortController();

    const check = async () => {
      if (inFlight || cancelled) return;
      // Allow checking up to 15 minutes after deadline in case customer switched apps to pay
      if (Date.now() >= deadline + 900_000) return;
      inFlight = true;
      try {
        const response = await fetch(paymentCheckUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderNumber: data.orderNumber, transactionId: data.transactionId, ...(checkoutToken ? { checkoutToken } : {}) }),
          signal: controller.signal,
        });
        const result = response.ok ? await response.json() : null;
        if (cancelled) return;
        if (result?.success) {
          const status = result.isPaid ? "PAID" : String(result.paymentStatus || "PENDING").toUpperCase();
          setPaymentStatus(status);
          if (status === "PAID") {
            setIsSuccess(true);
            toast.success("Payment received", { description: successDescription });
            return;
          }
          if (status === "FAILED") return;
        }
      } catch {
        // A temporary network failure must never be treated as a paid order.
      } finally {
        inFlight = false;
      }
      if (!cancelled && Date.now() < deadline + 900_000) {
        clearTimeout(nextCheck);
        nextCheck = setTimeout(check, Date.now() < deadline ? 1800 : 3500);
      }
    };

    // Auto-check immediately when customer returns from ABA mobile banking app
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !cancelled) {
        void check();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleVisibilityChange);
    window.addEventListener("pageshow", handleVisibilityChange);

    nextCheck = setTimeout(check, 1500);
    return () => {
      cancelled = true;
      clearTimeout(nextCheck);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleVisibilityChange);
      window.removeEventListener("pageshow", handleVisibilityChange);
      controller.abort();
    };
  }, [data.orderNumber, data.transactionId, data.isLoading, deadline, pollingFinished, paymentCheckUrl, checkoutToken, successDescription]);

  useEffect(() => {
    if (!isSuccess) return;
    const timer = setTimeout(() => notifySuccess(), 650);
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

  const handleSaveQr = async () => {
    if (!renderedQr) return;
    try {
      const isTgWebApp = Boolean(typeof window !== "undefined" && window.Telegram?.WebApp?.initData);
      if (isTgWebApp && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const res = await fetch(renderedQr);
        const blob = await res.blob();
        const fileName = `KHQR-${data.transactionId || data.orderNumber}.png`;
        const file = new File([blob], fileName, { type: "image/png" });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `ABA KHQR - ${data.orderNumber}`,
          });
          toast.success("QR Code ready to save or share!");
          return;
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      // Fallback to standard link download
    }
    const link = document.createElement("a");
    link.href = renderedQr;
    link.download = `KHQR-${data.transactionId || data.orderNumber}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("QR Code downloaded!");
  };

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
        </header>

        {isSuccess ? (
          <div className={styles.abaV2Success} role="status">
            <CheckCircle2 size={52} aria-hidden="true" />
            <h3>Payment received</h3>
            <p>Your {data.packageName} order is being processed.</p>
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
                    src={renderedQr}
                    alt="Scan this dynamic KHQR to pay the displayed amount"
                    onError={() => {
                      if (renderedQr !== generatedQr && (data.qrImage || data.qrPngUrl)) {
                        setProviderQrFailed(true);
                        return;
                      }
                      setRenderedQr(null);
                      setQrError(true);
                    }}
                  />
                  <span className={styles.bakongMark} aria-hidden="true" />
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
                disabled={!renderedQr || Boolean(data.isLoading)}
              >
                <Download size={16} aria-hidden="true" /> Download QR
              </button>
              <button
                type="button"
                className={styles.abaV2Download}
                onClick={handleManualCheck}
                disabled={isCheckingPayment || !renderedQr || Boolean(data.isLoading)}
                style={{ marginTop: "0.35rem" }}
              >
                <RefreshCw size={15} aria-hidden="true" /> {isCheckingPayment ? "Checking..." : "I Already Paid — Check"}
              </button>
              <p>
                and upload to Mobile Banking app
                <br />
                supporting KHQR
              </p>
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
            <span>Create a new secure payment session to continue.</span>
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
              <button type="button" onClick={onRetry}>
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
