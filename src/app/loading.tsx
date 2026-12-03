import styles from "./loading.module.css";

export default function Loading() {
  return (
    <main className={styles.stage}>
      <div className={styles.progressTrack} aria-hidden="true">
        <span className={styles.progressGlow} />
      </div>

      <section className={styles.loadingCard} role="status" aria-live="polite" aria-label="កំពុងផ្ទុកហាង Asura Store">
        <div className={styles.brand} aria-hidden="true">
          <span className={styles.brandIcon}>
            <i className={styles.petalTop} />
            <i className={styles.petalRight} />
            <i className={styles.petalBottom} />
            <i className={styles.petalLeft} />
            <i className={styles.brandCenter} />
          </span>
          <span className={styles.brandText}>
            <span className={styles.brandName}>ASURA STORE</span>
            <span className={styles.brandCaption}>GAME TOP-UP · DIGITAL GOODS</span>
          </span>
        </div>

        <div className={styles.cradle} aria-hidden="true">
          <span className={`${styles.pendulum} ${styles.pendulumLeft}`}><i /></span>
          <span className={`${styles.pendulum} ${styles.pendulumInner}`}><i /></span>
          <span className={`${styles.pendulum} ${styles.pendulumCenter}`}><i /></span>
          <span className={`${styles.pendulum} ${styles.pendulumInner}`}><i /></span>
          <span className={`${styles.pendulum} ${styles.pendulumRight}`}><i /></span>
        </div>

        <div className={styles.loadingCopy}>
          <p className={styles.title}>កំពុងរៀបចំហាងរបស់អ្នក</p>
          <p className={styles.description}>សូមរង់ចាំបន្តិច ខណៈពេលផ្ទុកហ្គេម និងការផ្តល់ជូន</p>
        </div>

        <span className={styles.srOnly}>កំពុងផ្ទុកទំព័រ សូមរង់ចាំបន្តិច។</span>
      </section>
    </main>
  );
}
