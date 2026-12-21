import Image from "next/image";
import styles from "./FreeFireDraw.module.css";

const DIAMOND_AMOUNTS: Record<string, string> = {
  "55-diamonds": "55",
  "343-diamonds": "343",
  "2987-diamonds": "2,987",
  "diamonds-11500": "11,500",
};

const ROBUX_AMOUNTS: Record<string, string> = {
  "robux-25": "25",
  "robux-50": "50",
  "robux-100": "100",
  "robux-500": "500",
  "robux-1000": "1,000",
  "robux-2000": "2,000",
  "robux-10000": "10,000",
};

function RobuxGoldCoinSvg({ vipGlow = false }: { vipGlow?: boolean }) {
  return (
    <svg
      viewBox="0 0 120 120"
      aria-hidden="true"
      style={{ width: "100%", height: "100%", padding: "6px 12px 26px", overflow: "visible" }}
    >
      <defs>
        <radialGradient id="rbxGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={vipGlow ? "#fde047" : "#fbbf24"} stopOpacity={vipGlow ? "0.42" : "0.28"} />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rbxOuter" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="45%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id="rbxInner" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#92400e" />
          <stop offset="55%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#fef9c3" />
        </linearGradient>
      </defs>
      <circle cx="60" cy="58" r="52" fill="url(#rbxGlow)" />
      {/* Outer rounded hexagon */}
      <polygon
        points="60,12 99,34 99,82 60,104 21,82 21,34"
        fill="url(#rbxOuter)"
        stroke="#fef08a"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Inner recessed hexagon ring */}
      <polygon
        points="60,23 89,40 89,76 60,93 31,76 31,40"
        fill="#1c1406"
        stroke="url(#rbxInner)"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      {/* Center Robux rounded square emblem */}
      <rect
        x="45"
        y="43"
        width="30"
        height="30"
        rx="5"
        fill="url(#rbxOuter)"
        stroke="#fef9c3"
        strokeWidth="2"
      />
      <rect x="54" y="52" width="12" height="12" rx="2" fill="#1c1406" />
    </svg>
  );
}

export function FreeFireRewardArtwork({ rewardKey, image, eager = false }: { rewardKey: string; image?: string | null; eager?: boolean }) {
  const loading = eager ? "eager" : "lazy";
  if (rewardKey in ROBUX_AMOUNTS) {
    const isHighTier = rewardKey === "robux-2000" || rewardKey === "robux-10000";
    return (
      <div className={styles.diamondPrizeArtwork}>
        <RobuxGoldCoinSvg vipGlow={isHighTier} />
        <strong>{ROBUX_AMOUNTS[rewardKey]}</strong>
      </div>
    );
  }
  if (rewardKey in DIAMOND_AMOUNTS) {
    return (
      <div className={styles.diamondPrizeArtwork}>
        <Image src="/images/mlbb-diamond.webp" alt="" fill sizes="220px" loading={loading} />
        <strong>{DIAMOND_AMOUNTS[rewardKey]}</strong>
      </div>
    );
  }
  if (rewardKey === "weekly-diamond-pass") {
    return (
      <div className={styles.membershipArtwork}>
        <Image src="/images/packages/mlbb-weekly-transparent.webp" alt="Mobile Legends Weekly Diamond Pass" fill sizes="220px" loading={loading} />
      </div>
    );
  }
  if (rewardKey === "weekly") {
    return <div className={styles.membershipArtwork}><Image src="/images/packages/freefire-weekly-transparent.webp" alt="" fill sizes="220px" loading={loading} /></div>;
  }
  if (rewardKey === "weekly-lite") {
    return <div className={styles.membershipArtwork}><Image src="/images/packages/freefire-weekly-transparent.webp" alt="" fill sizes="220px" loading={loading} className={styles.liteArtwork} /><span className={styles.liteTag}>LITE</span></div>;
  }
  if (rewardKey === "monthly") {
    return <div className={styles.membershipArtwork}><Image src="/images/packages/freefire-monthly-transparent.webp" alt="" fill sizes="220px" loading={loading} /></div>;
  }
  if (rewardKey === "3-in-1") {
    return (
      <div className={`${styles.membershipArtwork} ${styles.membershipBundle}`}>
        <Image src="/images/packages/freefire-monthly-transparent.webp" alt="" fill sizes="220px" loading={loading} className={styles.bundleMonthly} />
        <Image src="/images/packages/freefire-weekly-transparent.webp" alt="" fill sizes="180px" loading={loading} className={styles.bundleLite} />
        <Image src="/images/packages/freefire-weekly-transparent.webp" alt="" fill sizes="180px" loading={loading} className={styles.bundleWeekly} />
      </div>
    );
  }
  return <Image src={image || "/images/packages/freefire-weekly-transparent.webp"} alt="" fill sizes="220px" loading={loading} />;
}
