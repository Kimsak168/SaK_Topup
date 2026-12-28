"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import type { PublicBanner } from "@/lib/services/bannerService";
import styles from "./PromotionalBanner.module.css";

const DRAG_THRESHOLD = 8;

export function PromotionalBanner({ banners: slides }: { banners: PublicBanner[] }) {
  const count = slides.length;
  const [position, setPosition] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const dragStart = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const activeIndex = count ? ((position % count) + count) % count : 0;

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (count < 2 || focused || !visible) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (!document.hidden && !motion.matches && dragStart.current === null) {
        setPosition((current) => current + 1);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  // Restart the reading time after a swipe, keyboard navigation or slide selection.
  }, [count, focused, visible, position]);

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragStart.current === null) return;
    const distance = event.clientX - dragStart.current;
    if (!suppressClick.current && Math.abs(distance) < DRAG_THRESHOLD) return;
    suppressClick.current = true;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragStart.current === null) return;
    const distance = event.clientX - dragStart.current;
    if (event.type === "pointerup" && Math.abs(distance) >= 24) {
      setPosition((current) => current - Math.sign(distance));
    }
    dragStart.current = null;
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
      <div ref={stage} className={styles.stage} data-single={count === 1}>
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
          {slides.map((banner, index) => {
            const active = index === activeIndex;
            const title = banner.title || `Promotion ${index + 1}`;
            const imageUrl = banner.imageUrl;
            const artwork = !imageUrl || failedImages[imageUrl] ? (
              <span className={styles.unavailable}>{title} image is temporarily unavailable.</span>
            ) : (
              <Image
                src={imageUrl}
                alt={title}
                fill
                sizes="(max-width: 800px) 100vw, 800px"
                preload={index === 0}
                draggable={false}
                onError={() => setFailedImages((previous) => ({ ...previous, [imageUrl]: true }))}
              />
            );

            return (
              <div
                key={banner.id || index}
                className={styles.card}
                aria-hidden={!active}
              >
                {active && banner.targetUrl ? (
                  <Link href={banner.targetUrl} draggable={false}>{artwork}</Link>
                ) : artwork}
              </div>
            );
          })}
        </div>
      </div>
      {count > 1 && (
        <div className={styles.dots}>
          {slides.map((banner, index) => (
            <button
              key={banner.id || index}
              type="button"
              aria-label={`Show promotion ${index + 1}`}
              aria-current={index === activeIndex ? "true" : undefined}
              onClick={() => setPosition(index)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
