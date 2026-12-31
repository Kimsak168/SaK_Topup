import { FreeFireWheel } from "./FreeFireWheel";
import Image from "next/image";
import styles from "./LuckyDrawPoster.module.css";

export type LuckyDrawCategory = "free-fire" | "mobile-legends" | "magic-chess" | "vip" | "lite";

export function LuckyDrawPoster({ category, storefront = false, transparentBackground = false }: {
  category: LuckyDrawCategory;
  storefront?: boolean;
  transparentBackground?: boolean;
}) {
  if (!storefront && (category === "free-fire" || category === "vip" || category === "lite")) return <FreeFireWheel lite={category === "lite"} vip={category === "vip"} />;
  const useCutout = transparentBackground;
  const artwork = category === "vip"
    ? "/images/lucky-draw/free-fire-vip-gift-box.webp"
    : "/images/lucky-draw/free-fire-gift-box-transparent.webp";
  return (
    <div className={`${styles.imagePoster}${useCutout ? ` ${styles.transparentPoster}` : ""}`}>
      <Image
        src={storefront ? artwork : "/images/riel-emblem-logo.webp"}
        style={storefront && category === "vip" ? { mixBlendMode: "screen" } : undefined}
        alt="Unopened lucky box"
        fill
        sizes="(max-width: 600px) 50vw, 320px"
        className={styles.giftImage}
      />
    </div>
  );
}
