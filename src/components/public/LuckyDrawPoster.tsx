import Image from "next/image";
import styles from "./LuckyDrawPoster.module.css";

export type LuckyDrawCategory = "free-fire" | "mobile-legends" | "vip";

export function LuckyDrawPoster({ category }: { category: LuckyDrawCategory }) {
  const isMlbb = category === "mobile-legends";
  const alt = isMlbb
    ? "Mobile Legends Lucky Box diamonds and weekly passes gift artwork"
    : category === "vip"
      ? "Free Fire VIP Lucky Box membership gift artwork"
      : "Free Fire Lucky Box membership gift artwork";

  const src = isMlbb
    ? "/images/lucky-draw/mobile-legends-gift-box-black.webp"
    : category === "vip"
      ? "/images/lucky-draw/free-fire-vip-gift-box.jpg"
      : "/images/lucky-draw/free-fire-gift-box.webp";

  return (
    <div className={styles.imagePoster + (isMlbb ? " " + styles.mobileLegendsImage : "")}>
      <Image
        src={src}
        alt={alt}
        fill
        sizes="(max-width: 600px) 50vw, 320px"
        className={styles.giftImage}
      />
    </div>
  );
}
