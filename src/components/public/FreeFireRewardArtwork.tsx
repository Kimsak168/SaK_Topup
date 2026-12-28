import Image from "next/image";
import { MLBB_ARTWORK } from "@/lib/mlbbBoxConfig";
import { magicChessUnits } from "@/lib/magicChessOdds";
import { MAGIC_CHESS_ARTWORK } from "@/lib/magicChessBoxConfig";
import styles from "./FreeFireDraw.module.css";

const MCGG_PACKAGE_ICONS: Record<string, string> = {
  "mcgg-weekly": "/images/packages/mcgg-weekly-pass.webp",
};

export function MlbbPosterIcon({ icon, reel = false }: { icon: string; reel?: boolean }) {
  if (icon in MCGG_PACKAGE_ICONS) {
    return (
      <div className={styles.membershipArtwork}>
        <Image src={MCGG_PACKAGE_ICONS[icon]} alt="" fill sizes={reel ? "180px" : "120px"} loading="eager" />
      </div>
    );
  }
  return (
    <div className={styles.packageArt} data-icon={icon} data-reel-icon={reel || undefined}>
      <Image src="/images/packages/mlbb-poster-icons.webp" width={1280} height={1280} sizes={reel ? "380px" : "(max-width: 600px) 160px, 240px"} alt="" loading="eager" />
    </div>
  );
}

const DIAMOND_IMAGE_MAP: Record<string, string> = {
  "2987-diamonds": "/images/packages/mlbb-2398.webp",
  "diamonds-25": "/images/mlbb-diamond.webp",
  "diamonds-100": "/images/mlbb-diamond.webp",
  "diamonds-310": "/images/packages/ff-310.webp",
  "diamonds-520": "/images/packages/ff-520.webp",
  "diamonds-5600": "/images/packages/ff-5600.webp",
  "diamonds-11500": "/images/packages/ff-11500.webp",
};

const DIAMOND_AMOUNTS: Record<string, string> = {
  "2987-diamonds": "2,987",
  "diamonds-25": "25",
  "diamonds-100": "100",
  "diamonds-310": "310",
  "diamonds-520": "520",
  "diamonds-5600": "5,600",
  "diamonds-11500": "11,500",
};

const PASS_MULTIPLIER_BADGE: Record<string, { base: "weekly" | "weekly-lite"; tag: string }> = {
  "weekly-lite-2": { base: "weekly-lite", tag: "LITE ×2" },
  "weekly-lite-3": { base: "weekly-lite", tag: "LITE ×3" },
  "weekly-lite-5": { base: "weekly-lite", tag: "LITE ×5" },
  "weekly-2": { base: "weekly", tag: "×2" },
  "weekly-3": { base: "weekly", tag: "×3" },
  "weekly-5": { base: "weekly", tag: "×5" },
};

export function FreeFireRewardArtwork({ rewardKey, image, eager = false }: { rewardKey: string; image?: string | null; eager?: boolean }) {
  const loading = eager ? "eager" : "lazy";
  const mlbbImage = MLBB_ARTWORK[rewardKey];
  const mcggImage = MAGIC_CHESS_ARTWORK[rewardKey];
  const amount =
    DIAMOND_AMOUNTS[rewardKey] ||
    (mlbbImage && /^(\d+)-diamonds$/.exec(rewardKey)?.[1]) ||
    (mcggImage && /^mcgg-(\d+)-diamonds$/.exec(rewardKey)?.[1]);
  if (amount) {
    return (
      <div className={styles.diamondPrizeArtwork}>
        <Image src={mcggImage || image || mlbbImage || DIAMOND_IMAGE_MAP[rewardKey]} alt="" fill sizes="220px" loading={loading} />
        <strong>{amount}</strong>
      </div>
    );
  }
  if (mcggImage) {
    const units = magicChessUnits(rewardKey);
    return (
      <div className={styles.membershipArtwork}>
        <Image src={mcggImage} alt="" fill sizes="220px" loading={loading} />
        {units > 1 && <span className={styles.liteTag}>&times;{units}</span>}
      </div>
    );
  }
  if (rewardKey === "weekly-diamond-pass") {
    return (
      <div className={styles.membershipArtwork}>
        <Image src="/images/packages/mlbb-weekly.webp" alt="Mobile Legends Weekly Diamond Pass" fill sizes="220px" loading={loading} />
      </div>
    );
  }
  if (rewardKey in PASS_MULTIPLIER_BADGE) {
    const meta = PASS_MULTIPLIER_BADGE[rewardKey];
    const isLite = meta.base === "weekly-lite";
    return (
      <div className={styles.membershipArtwork}>
        <Image
          src={isLite ? "/images/packages/ff-weeklylite.webp" : "/images/packages/ff-weekly.webp"}
          alt=""
          fill
          sizes="220px"
          loading={loading}
        />
        <span className={styles.liteTag}>{meta.tag}</span>
      </div>
    );
  }
  if (rewardKey === "weekly") {
    return <div className={styles.membershipArtwork}><Image src="/images/packages/ff-weekly.webp" alt="" fill sizes="220px" loading={loading} /></div>;
  }
  if (rewardKey === "weekly-lite") {
    return <div className={styles.membershipArtwork}><Image src={image || "/images/packages/ff-weeklylite.webp"} alt="" fill sizes="220px" loading={loading} /></div>;
  }
  if (rewardKey === "monthly") {
    return <div className={styles.membershipArtwork}><Image src={image || "/images/packages/freefire-monthly-transparent.webp"} alt="" fill sizes="220px" loading={loading} /></div>;
  }
  if (rewardKey === "3-in-1") {
    return (
      <div className={`${styles.membershipArtwork} ${styles.membershipBundle}`}>
        <Image src="/images/packages/ff-monthly-membership.webp" alt="" fill sizes="220px" loading={loading} className={styles.bundleMonthly} />
        <Image src="/images/packages/ff-weeklylite.webp" alt="" fill sizes="180px" loading={loading} className={styles.bundleLite} />
        <Image src="/images/packages/ff-weekly.webp" alt="" fill sizes="180px" loading={loading} className={styles.bundleWeekly} />
      </div>
    );
  }
  return <Image src={image || "/images/packages/ff-weekly.webp"} alt="" fill sizes="220px" loading={loading} />;
}
