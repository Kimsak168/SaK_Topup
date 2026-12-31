"use client";

import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import { ChristmasLogo } from "./ChristmasLogo";
import { preloadDraw } from "./drawRequest";
import { LuckyDrawPoster, type LuckyDrawCategory } from "./LuckyDrawPoster";
import styles from "./HomeFeaturedPackages.module.css";

const DRAW_CARDS: { category: LuckyDrawCategory; title: string; game: string; price: string | null }[] = [
  { category: "lite", title: "កាតសំណាង", game: "Free Fire", price: "$" + FREE_FIRE_BOX_CONFIG.lite.price.toFixed(2) },
  { category: "free-fire", title: "ប្រអប់សំណាង", game: "Free Fire", price: "$" + FREE_FIRE_BOX_CONFIG.standard.price.toFixed(2) },
  { category: "vip", title: "ប្រអប់សំណាង VIP", game: "Free Fire VIP", price: "$" + FREE_FIRE_BOX_CONFIG.vip.price.toFixed(2) },
];

export function HomeFeaturedPackages() {
  return (
    <section className={styles.section} aria-labelledby="lucky-boxes-heading">
      <h3 id="lucky-boxes-heading" className={styles.heading}>
        <ChristmasLogo />
        <span lang="km">ជ្រើសរើសប្រអប់សំណាងរបស់អ្នក</span>
      </h3>
      <div className={styles.grid}>
        {DRAW_CARDS.map((card) => (
          <button
            key={card.category}
            type="button"
            aria-label={(card.category === "lite" ? card.title + " " + card.game : card.game + " Lucky Box") + (card.price ? " · " + card.price : " · coming soon")}
            className={styles.card}
            onPointerEnter={() => preloadDraw(card.category)}
            onPointerDown={() => preloadDraw(card.category)}
            onFocus={() => preloadDraw(card.category)}
            onClick={() => window.dispatchEvent(new CustomEvent("open-lucky-draw", { detail: { category: card.category } }))}
          >
            <span className={styles.artwork}><LuckyDrawPoster storefront category={card.category} transparentBackground /></span>
            <span className={styles.cardTitle} lang="km">{card.title}</span>
            <span className={styles.game}>{card.game}</span>
            <span className={styles.price}>{card.price || "Coming soon"}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
