import { LuckyDrawPoster, type LuckyDrawCategory } from "./LuckyDrawPoster";
import styles from "./FreeFireDraw.module.css";

export function LuckyDrawShowcase({ game }: { game: LuckyDrawCategory }) {
  return (
    <aside className={styles.showcase + " " + styles.showcaseArtworkOnly} aria-label="Lucky Box rewards">
      <div className={styles.showcaseArtwork}><LuckyDrawPoster category={game} /></div>
    </aside>
  );
}
