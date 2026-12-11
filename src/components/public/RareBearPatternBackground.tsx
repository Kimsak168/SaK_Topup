/*
 * Static dark backdrop (originally inspired by Uiverse.io rare-bear-68, MIT).
 * Kept as pure CSS gradients so it costs no animation or paint work while scrolling.
 */

import styles from "./RareBearPatternBackground.module.css";

export function RareBearPatternBackground() {
  return (
    <div className={styles.container} aria-hidden="true">
      <div className={styles.patternBg} />
    </div>
  );
}
