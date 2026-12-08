import Image from "next/image";
import styles from "./LuckyDrawPoster.module.css";

export type LuckyDrawCategory = "free-fire" | "mobile-legends" | "vip" | "robux" | "robux-vip";

export function LuckyDrawPoster({ category }: { category: LuckyDrawCategory }) {
  if (category === "robux" || category === "robux-vip") {
    const isVip = category === "robux-vip";
    return (
      <div className={styles.robuxPoster + (isVip ? " " + styles.robuxPosterVip : "")}>
        <span className={styles.robuxBadge}>{isVip ? "VIP" : "ROBUX"}</span>
        <div className={styles.robuxCoinWrap}>
          <svg viewBox="0 0 120 120" aria-hidden="true" style={{ width: "100%", height: "100%" }}>
            <defs>
              <linearGradient id={isVip ? "posterVipGold" : "posterStdGold"} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={isVip ? "#fef9c3" : "#fef08a"} />
                <stop offset="45%" stopColor={isVip ? "#fbbf24" : "#f59e0b"} />
                <stop offset="100%" stopColor={isVip ? "#b45309" : "#92400e"} />
              </linearGradient>
            </defs>
            <polygon
              points="60,10 101,33 101,83 60,106 19,83 19,33"
              fill={`url(#${isVip ? "posterVipGold" : "posterStdGold"})`}
              stroke="#fef08a"
              strokeWidth="3.2"
              strokeLinejoin="round"
            />
            <polygon
              points="60,22 90,39 90,77 60,94 30,77 30,39"
              fill="#120d04"
              stroke="#fbbf24"
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <rect
              x="44"
              y="42"
              width="32"
              height="32"
              rx="5.5"
              fill={`url(#${isVip ? "posterVipGold" : "posterStdGold"})`}
              stroke="#fef9c3"
              strokeWidth="2"
            />
            <rect x="54" y="52" width="12" height="12" rx="2" fill="#120d04" />
          </svg>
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
