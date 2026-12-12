"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { PublicBanner } from "@/lib/services/bannerService";
import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import styles from "./PromotionalBanner.module.css";

const DRAG_THRESHOLD = 8;
const DEGREES_PER_PIXEL = 0.38;
const luckyDrawSlide = {
  id: "storefront-lucky-draw",
  title: "ប្រអប់សំណាង",
  targetUrl: "#lucky-boxes-heading",
  imageUrl: undefined,
};

export function PromotionalBanner({ banners }: { banners: PublicBanner[] }) {
  const slides = [luckyDrawSlide, ...banners.slice(0, 4)];
  const count = slides.length;
  const step = 360 / Math.max(count, 1);
  const [position, setPosition] = useState(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [focused, setFocused] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const dragStart = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const activeIndex = count ? ((position % count) + count) % count : 0;

  useEffect(() => {
    if (count < 2 || focused || dragOffset) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (!document.hidden && !motion.matches && dragStart.current === null) {
        setPosition((current) => current + 1);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [count, focused, dragOffset]);

  function focusSlide(index: number) {
    setPosition((current) => {
      const offset = index - (((current % count) + count) % count);
      return current + offset - Math.round(offset / count) * count;
    });
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragStart.current === null) return;
    const distance = event.clientX - dragStart.current;
    if (!suppressClick.current && Math.abs(distance) < DRAG_THRESHOLD) return;
    suppressClick.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragOffset(distance * DEGREES_PER_PIXEL);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragStart.current === null) return;
    const distance = event.clientX - dragStart.current;
    if (event.type === "pointerup" && Math.abs(distance) >= 24) {
      const steps = Math.max(1, Math.round(Math.abs(distance) * DEGREES_PER_PIXEL / step));
      setPosition((current) => current - Math.sign(distance) * steps);
    }
    dragStart.current = null;
    setDragOffset(0);
  }

  return (
    <div
      role="region"
      aria-label="Promotions"
      aria-roledescription="carousel"
      className={styles.carousel}
      tabIndex={count > 1 ? 0 : undefined}
      onFocus={(event) => setFocused(event.target.matches(":focus-visible"))}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onKeyDown={(event) => {
        if (count < 2 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        event.preventDefault();
        setPosition((current) => current + (event.key === "ArrowRight" ? 1 : -1));
      }}
    >
      <div className={styles.stage} data-single={count === 1}>
        <div
          className={styles.viewport}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            suppressClick.current = false;
            if (count > 1) dragStart.current = event.clientX;
          }}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) endDrag(event);
          }}
          onClickCapture={(event) => {
            if (event.detail === 0 || !suppressClick.current) return;
            suppressClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div
            className={styles.ring}
            data-dragging={Boolean(dragOffset)}
            style={{ "--promotion-rotation": `${-position * step + dragOffset}deg` } as CSSProperties}
          >
            {slides.map((banner, index) => {
              const active = index === activeIndex;
              const title = banner.title || `Promotion ${index + 1}`;
              const imageUrl = banner.imageUrl;
              const artwork = imageUrl === undefined ? (
                <span className={styles.luckyDraw}>
                  <span className={styles.luckyDrawCopy} lang="km">
                    <span className={styles.luckyDrawGames} lang="en">Free Fire · Mobile Legends</span>
                    <strong>{title}</strong>
                    <span>បើកប្រអប់ដើម្បីឈ្នះពេជ្រ ប័ណ្ណ ឬសមាជិកភាព។</span>
                    <span className={styles.luckyDrawCta}>
                      ចាប់ពី&nbsp;${FREE_FIRE_BOX_CONFIG.standard.price.toFixed(2)}
                      <ArrowRight aria-hidden="true" />
                    </span>
                  </span>
                  <span className={styles.luckyDrawArt} aria-hidden="true">
                    <span className={styles.freeFireArt}>
                      <Image src="/images/lucky-draw/free-fire-gift-box.webp" alt="" fill sizes="(max-width: 920px) 23vw, 220px" draggable={false} />
                    </span>
                    <span className={styles.mobileLegendsArt}>
                      <Image src="/images/lucky-draw/mobile-legends-gift-box-black.webp" alt="" fill sizes="(max-width: 920px) 29vw, 310px" preload draggable={false} />
                    </span>
                  </span>
                </span>
              ) : !imageUrl || failedImages[imageUrl] ? (
                <span className={styles.unavailable}>{title} image is temporarily unavailable.</span>
              ) : (
                <Image
                  src={imageUrl}
                  alt={title}
                  fill
                  sizes={count === 1 ? "(max-width: 1100px) 100vw, 1100px" : "(max-width: 920px) 72vw, 660px"}
                  loading="eager"
                  draggable={false}
                  onError={() => setFailedImages((previous) => ({ ...previous, [imageUrl]: true }))}
                />
              );

              return (
                <div
                  key={banner.id || index}
                  className={styles.card}
                  style={{ "--angle": `${index * step}deg` } as CSSProperties}
                >
                  {active && banner.targetUrl ? (
                    <Link href={banner.targetUrl} draggable={false}>{artwork}</Link>
                  ) : !active ? (
                    <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => focusSlide(index)}>
                      {artwork}
                    </button>
                  ) : artwork}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
