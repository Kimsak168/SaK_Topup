import Image from "next/image";
import styles from "./LuckyDrawPoster.module.css";

export type LuckyDrawCategory = "free-fire" | "mobile-legends" | "vip" | "robux" | "robux-vip";

export function LuckyDrawPoster({ category }: { category: LuckyDrawCategory }) {
  if (category === "robux" || category === "robux-vip") {
    const isVip = category === "robux-vip";
    return (
      <div className={styles.robuxPoster + (isVip ? " " + styles.robuxPosterVip : "")}>
        <span className={styles.robuxBadge}>{isVip ? "VIP" : "ROBUX"}</span>
        <div className={styles.robuxLogoWrap}>
          <Image
            src="/images/lucky-draw/robux-blue-logo.webp"
            alt={isVip ? "Robux VIP Lucky Box" : "Robux Lucky Box"}
            fill
            sizes="(max-width: 600px) 120px, 160px"
            className={styles.robuxLogoImg}
          />
        </div>
        <span className={styles.robuxMaxPill}>{isVip ? "UP TO 10,000 R$" : "UP TO 1,000 R$"}</span>
      </div>
    );
  }

  const isMlbb = category === "mobile-legends";
  const alt = isMlbb
    ? "Mobile Legends Lucky Box diamonds and weekly passes gift artwork"
    : category === "vip"
      ? "Free Fire VIP Lucky Box membership gift artwork"
      : "Free Fire Lucky Box membership gift artwork";

  const src = isMlbb
    ? "/images/lucky-draw/mobile-legends-gift-box-black.webp"
    : category === "vip"
      ? "/images/lucky-draw/free-fire-vip-gift-box.webp"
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
