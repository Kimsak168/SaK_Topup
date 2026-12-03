"use client";

import { memo, useState } from "react";
import { StorefrontLink } from "./StorefrontLink";
import Image from "next/image";
import { toast } from "sonner";
import { ClientGame } from "@/types/game";
import styles from "./GameCard.module.css";

interface GameCardProps {
  game: ClientGame;
  onSelect?: (game: ClientGame) => void;
  isSelected?: boolean;
}

const FALLBACK_IMAGE = "/images/freefire.webp";
const failedImageSources = new Set<string>();

function getImageSource(image: string): string {
  const source = image?.trim();
  if (!source) return FALLBACK_IMAGE;
  if (source.startsWith("/") && !source.startsWith("//")) return source;

  try {
    const url = new URL(source);
    if (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")) {
      return source;
    }
  } catch {
    // Missing or malformed artwork uses the existing local fallback.
  }
  return FALLBACK_IMAGE;
}

export const GameCard = memo(function GameCard({ game, onSelect, isSelected = false }: GameCardProps) {
  const href = game.path || `/games/${game.supplier}/${game.code || game.slug}`;
  const imageSource = getImageSource(game.image);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const imgSrc = failedImage === imageSource || failedImageSources.has(imageSource)
    ? FALLBACK_IMAGE
    : imageSource;
  const isComingSoon = game.badge?.trim().toUpperCase().replace(/[\s-]+/g, "_") === "COMING_SOON";

  return (
    <StorefrontLink
      href={href}
      aria-label={isComingSoon ? `${game.name} (Coming Soon)` : `Top up ${game.name}`}
      title={isComingSoon ? `${game.name} — Coming Soon` : game.name}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (isComingSoon) {
          event.preventDefault();
          toast.info(`${game.name} — Coming Soon`, {
            id: "game-selection",
            description: "Not available for purchase yet.",
          });
          return;
        }
        if (onSelect) {
          event.preventDefault();
          onSelect(game);
        }
        toast.success("Game selected", { id: "game-selection", description: game.name });
      }}
      onKeyDown={(event) => {
        if (event.key === " " && !event.repeat) {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
      aria-current={onSelect && isSelected ? "true" : undefined}
      className={`${styles.card} group rounded-[16px] sm:rounded-[18px] focus-visible:ring-2 focus-visible:ring-[#ff6ec4] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0d12] ${isSelected ? styles.cardSelected : ""}`}
    >
      <div className={styles.artwork}>
        {!isLoaded && (
          <div className="absolute inset-0 z-0 animate-pulse bg-[#181C26]" />
        )}
        <Image
          src={imgSrc}
          alt={game.name}
          fill
          sizes="(max-width: 339px) 50vw, (max-width: 767px) 33vw, (max-width: 1023px) 25vw, (max-width: 1599px) 17vw, 240px"
          quality={80}
          loading="lazy"
          className="relative z-10 object-cover object-center transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.05] motion-reduce:transition-none"
          onLoad={() => setIsLoaded(true)}
          onError={() => {
            setIsLoaded(true);
            if (imgSrc === FALLBACK_IMAGE) return;
            failedImageSources.add(imageSource);
            setFailedImage(imageSource);
          }}
        />
      </div>

      <div className={styles.titleWrap}>
        <h3 className={`${styles.title} line-clamp-1 w-full min-w-0 text-[11px] leading-[14px] min-[380px]:text-[12px] min-[380px]:leading-[15px] sm:text-[13px] sm:leading-[17px] font-semibold tracking-[-0.01em] wrap-anywhere`}>
          {game.name}
        </h3>
        {isComingSoon && (
          <span className={`${styles.comingSoon} text-[8px] min-[380px]:text-[9px] font-bold uppercase tracking-wider leading-none mt-0.5`}>
            Coming Soon
          </span>
        )}
      </div>
    </StorefrontLink>
  );
});
