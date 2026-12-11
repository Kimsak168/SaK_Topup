import type { CSSProperties } from "react";

// Winter & New Year Floating Particles (Snowflakes, Golden Stars, Festive Gifts, Frost Crystals)
function CrystalSnowflakeSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <g stroke="#E0F2FE" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {/* Main 3 axes */}
        <line x1="16" y1="3" x2="16" y2="29" />
        <line x1="4.7" y1="9.5" x2="27.3" y2="22.5" />
        <line x1="27.3" y1="9.5" x2="4.7" y2="22.5" />
        {/* Crystal branches */}
        <path d="M13 6.5 L16 9.5 L19 6.5" stroke="#7DD3FC" strokeWidth="1.3" />
        <path d="M13 25.5 L16 22.5 L19 25.5" stroke="#7DD3FC" strokeWidth="1.3" />
        <path d="M6.8 13.8 L10.6 12.9 L9.8 9.1" stroke="#7DD3FC" strokeWidth="1.3" />
        <path d="M22.2 22.9 L21.4 19.1 L25.2 18.2" stroke="#7DD3FC" strokeWidth="1.3" />
        <path d="M25.2 13.8 L21.4 12.9 L22.2 9.1" stroke="#7DD3FC" strokeWidth="1.3" />
        <path d="M9.8 22.9 L10.6 19.1 L6.8 18.2" stroke="#7DD3FC" strokeWidth="1.3" />
      </g>
      <circle cx="16" cy="16" r="2.2" fill="#FFFFFF" />
    </svg>
  );
}

function GoldenStarSparkleSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="10" fill="#FACC15" opacity="0.2" />
      <path
        d="M16 3 C17.4 11.2 20.8 14.6 29 16 C20.8 17.4 17.4 20.8 16 29 C14.6 20.8 11.2 17.4 3 16 C11.2 14.6 14.6 11.2 16 3 Z"
        fill="#FEF08A"
        stroke="#FACC15"
        strokeWidth="0.8"
      />
      <circle cx="16" cy="16" r="2.5" fill="#FFFFFF" />
      <circle cx="7" cy="7" r="1.2" fill="#FDE047" />
      <circle cx="25" cy="24" r="1" fill="#FFFFFF" />
    </svg>
  );
}

function FestiveGiftSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      {/* Ribbon loops */}
      <path
        d="M16 10 C12 5 8 7 10 10.5 C12 11.5 14.5 11 16 10 Z"
        fill="#FBBF24"
      />
      <path
        d="M16 10 C20 5 24 7 22 10.5 C20 11.5 17.5 11 16 10 Z"
        fill="#FBBF24"
      />
      {/* Lid */}
      <rect x="6" y="10" width="20" height="4.5" rx="1.5" fill="#FF6EC4" />
      {/* Box body */}
      <rect x="7.5" y="14.5" width="17" height="12.5" rx="2" fill="#EC4899" />
      {/* Vertical & horizontal gold ribbon */}
      <rect x="14.4" y="10" width="3.2" height="17" fill="#FDE047" />
      <rect x="7.5" y="19" width="17" height="2.6" fill="#FDE047" opacity="0.9" />
    </svg>
  );
}

function FrostCrystalSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <polygon
        points="16,3 25,12 21,27 11,27 7,12"
        fill="#C084FC"
        fillOpacity="0.3"
        stroke="#E9D5FF"
        strokeWidth="1.2"
      />
      <polygon
        points="16,6 22,13 16,25 10,13"
        fill="#A5F3FC"
        fillOpacity="0.65"
      />
      <path d="M16 6 L16 25 M10 13 L22 13" stroke="#FFFFFF" strokeWidth="0.9" strokeOpacity="0.8" />
    </svg>
  );
}

interface SeasonalParticle {
  type: "snow" | "star" | "gift" | "crystal";
  left: string;
  size: number;
  mobileSize: number;
  duration: number;
  delay: number;
  drift: number;
  rotation: number;
  opacity: number;
  visibility: "all" | "tablet" | "desktop";
}

// Negative delays distribute floating Winter & New Year particles naturally across the screen on load.
const SEASONAL_PARTICLES: SeasonalParticle[] = [
  { type: "snow", left: "clamp(8px, 2.2vw, 28px)", size: 26, mobileSize: 18, duration: 11.5, delay: -2, drift: 20, rotation: 180, opacity: 0.72, visibility: "all" },
  { type: "star", left: "calc(100% - clamp(28px, 3vw, 48px))", size: 24, mobileSize: 17, duration: 12.5, delay: -5, drift: -22, rotation: -120, opacity: 0.75, visibility: "all" },
  { type: "crystal", left: "16%", size: 22, mobileSize: 16, duration: 10.5, delay: -7.5, drift: 26, rotation: 140, opacity: 0.62, visibility: "all" },
  { type: "snow", left: "84%", size: 24, mobileSize: 17, duration: 13, delay: -3.5, drift: -20, rotation: -180, opacity: 0.68, visibility: "all" },
  { type: "gift", left: "46%", size: 24, mobileSize: 17, duration: 14, delay: -9, drift: 22, rotation: 45, opacity: 0.64, visibility: "all" },
  { type: "star", left: "11%", size: 23, mobileSize: 16, duration: 12, delay: -6, drift: 18, rotation: 140, opacity: 0.7, visibility: "tablet" },
  { type: "snow", left: "89%", size: 25, mobileSize: 18, duration: 11.5, delay: -10, drift: -24, rotation: -160, opacity: 0.68, visibility: "tablet" },
  { type: "crystal", left: "34%", size: 22, mobileSize: 16, duration: 13.5, delay: -4, drift: 24, rotation: -140, opacity: 0.6, visibility: "tablet" },
  { type: "snow", left: "4%", size: 27, mobileSize: 19, duration: 10.5, delay: -8, drift: 16, rotation: 180, opacity: 0.7, visibility: "desktop" },
  { type: "gift", left: "95%", size: 25, mobileSize: 18, duration: 11, delay: -1.5, drift: -16, rotation: -40, opacity: 0.65, visibility: "desktop" },
  { type: "star", left: "64%", size: 23, mobileSize: 17, duration: 14.5, delay: -11, drift: 28, rotation: 180, opacity: 0.68, visibility: "desktop" },
  { type: "snow", left: "73%", size: 25, mobileSize: 18, duration: 12, delay: -6.5, drift: -22, rotation: -150, opacity: 0.66, visibility: "desktop" },
];

type ParticleStyle = CSSProperties & {
  [property: `--flower-${string}`]: string | number;
};

export function FallingFlowersBackground({ debug = false }: { debug?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="falling-flowers-background fixed inset-0 pointer-events-none overflow-hidden z-[1] select-none"
      style={{
        zIndex: 1,
        contain: "strict",
        ...(debug ? { outline: "2px dashed rgba(56, 189, 248, 0.35)", outlineOffset: "-2px" } : {}),
      }}
    >
      {SEASONAL_PARTICLES.map((particle, index) => {
        const style: ParticleStyle = {
          left: particle.left,
          "--flower-size": `${particle.size}px`,
          "--flower-mobile-size": `${particle.mobileSize}px`,
          "--flower-dur": `${particle.duration}s`,
          "--flower-delay": `${particle.delay}s`,
          "--flower-drift": `${particle.drift}px`,
          "--flower-rot": `${particle.rotation}deg`,
          "--flower-op": particle.opacity,
        };

        const visibilityClass =
          particle.visibility === "desktop"
            ? "hidden lg:block"
            : particle.visibility === "tablet"
              ? "hidden md:block"
              : "block";

        const shadowClass =
          particle.type === "snow"
            ? "md:drop-shadow-[0_0_8px_rgba(125,211,252,0.65)]"
            : particle.type === "star"
              ? "md:drop-shadow-[0_0_10px_rgba(250,204,21,0.65)]"
              : particle.type === "gift"
                ? "md:drop-shadow-[0_2px_8px_rgba(255,110,196,0.55)]"
                : "md:drop-shadow-[0_0_8px_rgba(192,132,252,0.6)]";

        return (
          <span
            key={index}
            className={`dreamy-falling-flower romdul-falling-flower ${visibilityClass}`}
            style={style}
          >
            <span className={`block h-full w-full ${shadowClass}`}>
              {particle.type === "snow" ? (
                <CrystalSnowflakeSvg className="h-full w-full" />
              ) : particle.type === "star" ? (
                <GoldenStarSparkleSvg className="h-full w-full" />
              ) : particle.type === "gift" ? (
                <FestiveGiftSvg className="h-full w-full" />
              ) : (
                <FrostCrystalSvg className="h-full w-full" />
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
}

// Re-exports for backwards compatibility
export { FallingFlowersBackground as RomdulFlowers };
export { FallingFlowersBackground as HalloweenBackground };
export { FallingFlowersBackground as WaterFestivalBackground };
