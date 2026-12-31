"use client";

import dynamic from "next/dynamic";
import { StorefrontText, useStorefrontLocale } from "./StorefrontLocale";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChristmasLogo } from "./ChristmasLogo";
import { Gift, X } from "lucide-react";
import styles from "./LuckyDrawModal.module.css";
import { preloadDraw } from "./drawRequest";

const FreeFireDraw = dynamic(() => import("./FreeFireDraw").then(module => module.FreeFireDraw), {
  loading: () => (
    <p role="status" className="p-6 text-center">
      <StorefrontText en="Loading Lucky Box…" km="កំពុងផ្ទុកប្រអប់សំណាង…" />
    </p>
  ),
});

type DrawCategory = "free-fire" | "mobile-legends" | "magic-chess" | "vip" | "lite";
interface OpenLuckyDrawDetail { category?: DrawCategory }

function isDrawCategory(value: unknown): value is DrawCategory {
  return (
    value === "free-fire" ||
    value === "mobile-legends" ||
    value === "magic-chess" ||
    value === "lite" || value === "vip"
  );
}

export function LuckyDrawModal() {
  const { t, locale } = useStorefrontLocale();
  const [isOpen, setIsOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [category, setCategory] = useState<DrawCategory>("free-fire");
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const closeModal = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      closingRef.current = false;
      setIsOpen(false);
      setIsClosing(false);
    }, 170);
  }, []);

  useEffect(() => {
    // Warm the shared draw chunk after hydration without starting a checkout.
    const warmDraw = () => { void import("./FreeFireDraw").catch(() => {}); };
    const cancelWarmup = "requestIdleCallback" in window
      ? (() => {
          const id = window.requestIdleCallback(warmDraw, { timeout: 1500 });
          return () => window.cancelIdleCallback(id);
        })()
      : (() => {
          const id = setTimeout(warmDraw, 800);
          return () => clearTimeout(id);
        })();
    const handleOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenLuckyDrawDetail>).detail;
      if (!dialogRef.current) {
        previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
      closingRef.current = false;
      setIsClosing(false);
      const nextCategory = isDrawCategory(detail?.category) ? detail.category : "free-fire";
      preloadDraw(nextCategory);
      setCategory(nextCategory);
      setIsOpen(true);
    };
    window.addEventListener("open-lucky-draw", handleOpen as EventListener);
    return () => {
      cancelWarmup();
      window.removeEventListener("open-lucky-draw", handleOpen as EventListener);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previousDocumentOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    closeRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('[data-box-payment="true"]') || dialogRef.current?.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        if (document.querySelector('[data-draw-result="true"]')) return;
        closeModal();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), summary, a[href], [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousDocumentOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      previousFocus.current?.focus();
    };
  }, [isOpen, closeModal]);

  if (!isOpen) return null;

  const modalTitle = ({
    "mobile-legends": "ប្រអប់សំណាង Mobile Legends",
    "magic-chess": "ប្រអប់សំណាង Magic Chess",
    "free-fire": "ប្រអប់សំណាង Free Fire",
    lite: "កាតសំណាង Free Fire",
    vip: "ប្រអប់សំណាង VIP",
  })[category];

  return createPortal((
    <div
      className={styles.backdrop + (isClosing ? " " + styles.backdropClosing : "")}
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }}
    >
      <section
        ref={dialogRef}
        className={styles.dialog + " " + styles.blackGoldDialog + (isClosing ? " " + styles.dialogClosing : "")}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lucky-draw-modal-title"
      >
        <header className={styles.header}>
          <span className={styles.headerIcon} aria-hidden="true"><Gift size={21} /></span>
          <div className={styles.headerCopy}>
            <h1 id="lucky-draw-modal-title" lang={locale}>{modalTitle}</h1>
          </div>
          <button ref={closeRef} type="button" className={styles.close} aria-label={t("Close Lucky Draw", "បិទប្រអប់សំណាង")} onClick={closeModal}>
            <X size={19} />
          </button>
        </header>

        <div
          id="lucky-draw-modal-panel"
          role="region"
          aria-labelledby="lucky-draw-modal-title"
          className={styles.content}
        >
          {category === "free-fire" ? <FreeFireDraw modalMode paidCheckout /> : null}
          {category === "mobile-legends" ? <FreeFireDraw key="mlbb" modalMode paidCheckout game="mobile-legends" /> : null}
          {category === "magic-chess" ? <FreeFireDraw key="magic-chess" modalMode paidCheckout game="magic-chess" /> : null}
          {(category === "lite" || category === "vip") ? <FreeFireDraw key={category} modalMode paidCheckout boxType={category} /> : null}
        </div>
      </section>
    </div>
  ), document.body);
}
