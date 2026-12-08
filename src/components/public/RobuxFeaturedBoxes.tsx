"use client";

import { Gift } from "lucide-react";
import { LuckyDrawPoster, type LuckyDrawCategory } from "./LuckyDrawPoster";
import styles from "./HomeFeaturedPackages.module.css";

const ROBUX_DRAW_CARDS: { category: LuckyDrawCategory; title: string; game: string; price: string }[] = [
  { category: "robux", title: "ប្រអប់សំណាង Robux", game: "Robux Normal", price: "$0.49" },
  { category: "robux-vip", title: "ប្រអប់សំណាង Robux VIP", game: "Robux VIP", price: "$1.99" },
];

export function RobuxFeaturedBoxes() {
  return (
    <section className={styles.section} aria-labelledby="robux-lucky-boxes-heading">
      <h3 id="robux-lucky-boxes-heading" className={styles.heading}>
        <Gift size={22} aria-hidden="true" />
        <span lang="km">ប្រអប់សំណាង Robux</span>
      </h3>
      <div className={`${styles.grid} ${styles.gridTwo}`}>
        {ROBUX_DRAW_CARDS.map((card) => (
          <button
            key={card.category}
            type="button"
            aria-label={`${card.game} Lucky Box · ${card.price}`}
            className={styles.card}
            onClick={() =>
              window.dispatchEvent(new CustomEvent("open-lucky-draw", { detail: { category: card.category } }))
            }
          >
            <span className={styles.artwork}>
              <LuckyDrawPoster category={card.category} />
            </span>
            <span className={styles.cardTitle} lang="km">
              {card.title}
            </span>
            <span className={styles.game}>{card.game}</span>
            <span className={styles.price}>{card.price}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
