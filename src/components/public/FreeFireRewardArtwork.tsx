import Image from "next/image";
import styles from "./FreeFireDraw.module.css";

const WEEKLY = "/images/packages/freefire-weekly-transparent.webp";
const MONTHLY = "/images/packages/freefire-monthly-transparent.webp";

export function FreeFireRewardArtwork({ rewardKey, image, eager = false }: { rewardKey: string; image?: string | null; eager?: boolean }) {
  if (rewardKey === "weekly-diamond-pass") return <div className={styles.membershipArtwork}><Image src="/images/packages/mlbb-weekly-transparent.png" alt="Mobile Legends Weekly Diamond Pass" fill sizes="(max-width: 600px) 44vw, 240px" loading={eager ? "eager" : "lazy"} /></div>;
  if (rewardKey === "55-diamonds") return <div className={styles.diamondPrizeArtwork}><Image src="/images/mlbb-diamond.webp" alt="55 Mobile Legends Diamonds" fill sizes="220px" loading={eager ? "eager" : "lazy"} /><strong>55</strong></div>;
  if (rewardKey === "343-diamonds") return <div className={styles.diamondPrizeArtwork}><Image src="/images/mlbb-diamond.webp" alt="600 Mobile Legends Diamonds" fill sizes="220px" loading={eager ? "eager" : "lazy"} /><strong>600</strong></div>;
  if (rewardKey === "2987-diamonds") return <div className={styles.diamondPrizeArtwork}><Image src="/images/mlbb-diamond.webp" alt="1060 Mobile Legends Diamonds" fill sizes="220px" loading={eager ? "eager" : "lazy"} /><strong>1060</strong></div>;
  if (rewardKey === "diamonds-11500") return <div className={styles.diamondPrizeArtwork}><Image src="/images/mlbb-diamond.webp" alt="10000 Free Fire Diamonds" fill sizes="220px" loading={eager ? "eager" : "lazy"} /><strong>10000</strong></div>;
  const composite = rewardKey === "3-in-1" && (!image || image === MONTHLY);
  const blueLite = rewardKey === "weekly-lite" && (!image || image === WEEKLY);
  return (
    <div className={styles.membershipArtwork + (composite ? " " + styles.membershipBundle : "")}>
      {composite ? <>
        <Image src={MONTHLY} alt="Monthly membership" fill sizes="220px" loading={eager ? "eager" : "lazy"} className={styles.bundleMonthly} />
        <Image src={WEEKLY} alt="Weekly Lite membership" fill sizes="150px" loading={eager ? "eager" : "lazy"} className={styles.bundleLite} />
        <Image src={WEEKLY} alt="Weekly membership" fill sizes="150px" loading={eager ? "eager" : "lazy"} className={styles.bundleWeekly} />
      </> : <Image src={image || (rewardKey === "monthly" ? MONTHLY : WEEKLY)} alt={rewardKey === "weekly-lite" ? "Weekly Lite membership" : rewardKey === "monthly" ? "Monthly membership" : "Weekly membership"} fill sizes="(max-width: 600px) 44vw, 240px" loading={eager ? "eager" : "lazy"} className={blueLite ? styles.liteArtwork : undefined} />}
      {blueLite && <span className={styles.liteTag}>LITE</span>}
    </div>
  );
}
