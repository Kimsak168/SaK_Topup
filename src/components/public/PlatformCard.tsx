"use client";

import { memo } from "react";
import { StorefrontLink } from "./StorefrontLink";
import Image from "next/image";

export interface PlatformItem {
  id: string;
  name: string;
  count?: number;
  image?: string;
}

const PLATFORM_IMAGES: Record<string, string> = {
  tiktok: "/images/platforms/tiktok-icon.svg",
  telegram: "/images/platforms/telegram-icon.svg",
  facebook: "/images/platforms/facebook-icon.svg",
  instagram: "/images/platforms/instagram-icon.svg",
  youtube: "/images/platforms/youtube-icon.svg",
  other: "/images/riel-emblem-logo.webp",
};

export const PlatformCard = memo(function PlatformCard({
  platform,
}: {
  platform: PlatformItem;
}) {
  const normId = platform.id.toLowerCase();
  const imgSrc = PLATFORM_IMAGES[normId] || platform.image || "/images/riel-emblem-logo.webp";
  const href = `/services/${normId}`;

  return (
    <StorefrontLink
      href={href}
      aria-label={`View ${platform.name} services`}
      title={platform.name}
      className="game-card group relative flex h-full min-w-0 flex-col overflow-hidden rounded-[14px] p-[2px] bg-rose-500/10 outline-none transition-[translate,box-shadow] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-[#C084FC] focus-visible:ring-offset-2 motion-safe:pointer-fine:hover:-translate-y-[2px] motion-safe:pointer-fine:hover:shadow-[0_8px_24px_-4px_rgba(244,63,94,0.35)] motion-reduce:transition-none sm:rounded-[16px]"
    >
      {/* Subtle base border ring */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 rounded-[inherit] border border-rose-500/20"
      />

      {/* Running Light Border Beam (ភ្លើងរត់) */}
      <span
        aria-hidden="true"
        className="card-running-light-beam pointer-events-none absolute -inset-[150%] m-auto aspect-square z-0"
      />

      {/* Inner Card Container */}
      <div className="game-card-inner relative z-10 flex h-full w-full flex-col overflow-hidden rounded-[12px] bg-[#07182E] sm:rounded-[14px]">
        <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-[#07182E]">
          <Image
            src={imgSrc}
            alt={platform.name}
            fill
            sizes="(max-width: 339px) 50vw, (max-width: 767px) 33vw, (max-width: 1023px) 25vw, (max-width: 1599px) 20vw, 280px"
            quality={80}
            loading="lazy"
            className="game-card-image relative z-10 object-cover object-center transition-[scale,opacity] duration-300 ease-out motion-safe:pointer-fine:group-hover:scale-[1.03] motion-reduce:transition-none"
          />
        </div>

        <div className="game-card-title flex min-h-[38px] min-[380px]:min-h-[42px] sm:min-h-[50px] min-w-0 shrink-0 flex-col items-center justify-center gap-0.5 bg-[#07182E] px-1.5 py-0.5 min-[380px]:px-2 sm:px-2.5 sm:py-1">
          <h3 className="line-clamp-1 w-full min-w-0 text-center text-[10.5px] leading-tight min-[380px]:text-[11.5px] min-[380px]:leading-[14px] sm:text-[13px] sm:leading-[16px] font-semibold tracking-[-0.01em] wrap-anywhere text-[#F8FAFC]">
            {platform.name}
          </h3>
          <span className="game-card-cta text-[8px] min-[380px]:text-[8.5px]">
            {typeof platform.count === "number" && platform.count > 0
              ? `${platform.count.toLocaleString()} services`
              : "Browse services"}{" "}
            <span aria-hidden="true">→</span>
          </span>
        </div>
      </div>
    </StorefrontLink>
  );
});
