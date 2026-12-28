import Image from "next/image";
import { MLBB_BOX } from "@/lib/mlbbBoxConfig";
import { MAGIC_CHESS_BOX } from "@/lib/magicChessBoxConfig";
import styles from "./LuckyDrawPoster.module.css";

export type LuckyDrawCategory = "free-fire" | "mobile-legends" | "magic-chess" | "vip" | "lite";

export function LuckyDrawPoster({ category, transparentBackground = false }: {
  category: LuckyDrawCategory;
  transparentBackground?: boolean;
}) {
  const isMlbb = category === "mobile-legends";
  const isMagicChess = category === "magic-chess";
  const alt = isMlbb
    ? "Mobile Legends Lucky Box gift artwork"
    : isMagicChess
      ? "Magic Chess Lucky Box gift artwork"
      : category === "vip"
        ? "Free Fire VIP Lucky Box membership gift artwork"
        : "Free Fire Lucky Box membership gift artwork";

  const useCutout = transparentBackground;
  const removeBlack = useCutout && category === "vip";
  const src = isMlbb
    ? MLBB_BOX.chest
    : isMagicChess
      ? MAGIC_CHESS_BOX.chest
      : category === "vip"
        ? "/images/lucky-draw/free-fire-vip-gift-box.webp"
        : useCutout ? "/images/lucky-draw/free-fire-gift-box-transparent.webp" : "/images/lucky-draw/free-fire-gift-box.webp";

  return (
    <div className={`${styles.imagePoster}${useCutout ? ` ${styles.transparentPoster}` : ""}`}>
      {removeBlack && (
        <svg width="0" height="0" aria-hidden="true">
          <defs>
            <filter id="vip-gift-cutout" colorInterpolationFilters="sRGB">
              {/* The VIP WebP has no alpha channel. Fade near-black pixels to transparent. */}
              <feColorMatrix type="matrix" values="1 0 0 0 0
                                                   0 1 0 0 0
                                                   0 0 1 0 0
                                                   5 5 5 0 -0.2" />
            </filter>
          </defs>
        </svg>
      )}
      <Image
        style={removeBlack ? { filter: "url(#vip-gift-cutout)" } : undefined}
        src={src}
        alt={alt}
        fill
        sizes="(max-width: 600px) 50vw, 320px"
        className={styles.giftImage}
      />
    </div>
  );
}
