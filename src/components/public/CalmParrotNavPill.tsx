/*
 * From Uiverse.io by srinivasaiml - https://uiverse.io/srinivasaiml/calm-parrot-39
 * MIT License, Copyright (c) srinivasaiml (Srinivas )
 */

"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import styles from "./CalmParrotNavPill.module.css";

export interface NavPillOption {
  href: string;
  label: string;
  active: boolean;
}

interface CalmParrotNavPillProps {
  items: NavPillOption[];
  ariaLabel?: string;
  className?: string;
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function CalmParrotNavPill({
  items,
  ariaLabel = "Primary navigation",
  className = "",
}: CalmParrotNavPillProps) {
  const containerRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const activeIndex = items.findIndex((item) => item.active);
  const [indicator, setIndicator] = useState<{ x: number; width: number; ready: boolean }>({
    x: 0,
    width: 0,
    ready: false,
  });

  useIsomorphicLayoutEffect(() => {
    const updateIndicator = () => {
      if (activeIndex < 0) {
        setIndicator((prev) => ({ ...prev, ready: false }));
        return;
      }
      const el = itemRefs.current[activeIndex];
      if (!el) return;
      const width = Math.max(16, el.offsetWidth - 8);
      const x = el.offsetLeft + 4;
      setIndicator({ x, width, ready: true });
    };

    updateIndicator();
    window.addEventListener("resize", updateIndicator);
    return () => window.removeEventListener("resize", updateIndicator);
  }, [activeIndex, items.length]);

  return (
    <nav
      ref={containerRef}
      aria-label={ariaLabel}
      className={`${styles.pillRadioContainer} ${className}`.trim()}
    >
      {items.map((item, idx) => (
        <Link
          key={item.href}
          ref={(node) => {
            itemRefs.current[idx] = node;
          }}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={`${styles.pillItem} ${item.active ? styles.pillItemActive : ""}`.trim()}
        >
          {item.label}
        </Link>
      ))}
      <div
        aria-hidden="true"
        className={styles.pillIndicator}
        style={{
          width: indicator.ready ? `${indicator.width}px` : `calc(100% / ${Math.max(items.length * 2, 4)})`,
          transform: `translateX(${indicator.ready ? `${indicator.x}px` : "70%"})`,
          opacity: activeIndex >= 0 ? 1 : 0,
        }}
      />
    </nav>
  );
}
