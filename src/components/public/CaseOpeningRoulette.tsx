"use client";

import Image from "next/image";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronsRight, Volume2, VolumeX } from "lucide-react";
import { FreeFireRewardArtwork } from "./FreeFireRewardArtwork";
import { getRewardRarity, type CaseRarityTier } from "@/lib/freeFireBoxConfig";
import { useStorefrontLocale } from "./StorefrontLocale";
import styles from "./CaseOpeningRoulette.module.css";

export interface CaseRouletteReward {
  key: string;
  label: string;
  image?: string | null;
}

function PackageArtwork({ reward }: { reward: CaseRouletteReward }) {
  if (!reward.image) return <FreeFireRewardArtwork rewardKey={reward.key} eager />;
  return <Image src={reward.image} alt="" fill sizes="(max-width: 600px) 34vw, 220px" loading="eager" style={{ objectFit: "contain" }} />;
}

export type CasePhase = "idle" | "unlocking" | "spinning" | "landed" | "revealed";

interface CaseOpeningRouletteProps {
  boxImageSrc: string;
  boxTitle: string;
  rewards: CaseRouletteReward[];
  phase: CasePhase;
  guaranteedKey?: string;
  winningKey: string | null;
  spinNonce?: number;
  onSpinComplete: () => void;
  onSkip?: () => void;
  smoothSpin?: boolean;
  fullOpening?: boolean;
  playback?: "demo" | "replay";
}

// Side cards keep wide screens filled. Only ten packages cross the center.
const PACKAGE_COUNT = 10;
const SIDE_CARDS = 12;
const STRIP_LENGTH = PACKAGE_COUNT + SIDE_CARDS * 2;
const WINNER_INDEX = SIDE_CARDS + PACKAGE_COUNT - 1;

function createAudioEngine() {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function playTone(ctx: AudioContext | null, freq: number, durationSec: number, type: OscillatorType, gainValue: number, delaySec = 0) {
  if (!ctx || ctx.state === "closed") return;
  try {
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainValue, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  } catch {
    // Ignore audio errors
  }
}

function easeOutCsGoExact(t: number): number {
  return 1 - Math.pow(1 - t, 5.2);
}

function easeFreeFireSpin(progress: number): number {
  // Match velocity at the end of a short launch, then coast through the last card.
  const rampTime = 0.045;
  const brakePower = 2.25;
  const peakSpeed = 1 / (rampTime / 2 + (1 - rampTime) / brakePower);
  if (progress < rampTime) {
    return peakSpeed * progress ** 2 / (2 * rampTime);
  }
  return 1 - (1 - peakSpeed * rampTime / 2) * ((1 - progress) / (1 - rampTime)) ** brakePower;
}

export function CaseOpeningRoulette({
  boxImageSrc,
  boxTitle,
  rewards,
  phase,
  guaranteedKey,
  winningKey,
  spinNonce = 0,
  onSpinComplete,
  onSkip,
  smoothSpin = false,
  fullOpening = false,
  playback,
}: CaseOpeningRouletteProps) {
  const { locale, t } = useStorefrontLocale();
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const demo = playback === "demo";
  const immersive = smoothSpin && phase !== "idle";
  const trackRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const onSpinCompleteRef = useRef(onSpinComplete);

  useEffect(() => {
    onSpinCompleteRef.current = onSpinComplete;
  }, [onSpinComplete]);

  useEffect(() => {
    mutedRef.current = muted;
    if (muted && audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
  }, [muted]);

  const ensureAudio = useCallback(() => {
    if (mutedRef.current) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = createAudioEngine();
    }
    return audioCtxRef.current;
  }, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!immersive || !dialog) return;
    dialog.showModal();
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.documentElement.style.overflow = previous;
    };
  }, [immersive]);

  useEffect(() => () => {
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
  }, []);

  const stripItems = useMemo(() => {
    const winner = rewards.find((r) => r.key === winningKey);
    if (!winner) return [];
    const bytes = new Uint32Array(STRIP_LENGTH + 4);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i + spinNonce * 17) * 2654435761;
    }

    const items: Array<CaseRouletteReward & { rarity: CaseRarityTier; uid: string }> = [];
    // Include every displayed package once on the approach to the saved result.
    const unique = new Map(rewards.map(item => [item.key, item]));
    unique.delete(winner.key);
    const approach = [...unique.values()];
    for (let i = approach.length - 1; i > 0; i--) {
      const j = bytes[i] % (i + 1);
      [approach[i], approach[j]] = [approach[j], approach[i]];
    }
    const pool = [winner, ...approach.slice(0, PACKAGE_COUNT - 1)];
    for (let i = 0; i < STRIP_LENGTH; i += 1) {
      // Randomize only the scenery. The server's saved reward owns the landing slot.
      const index = (i - WINNER_INDEX + STRIP_LENGTH * pool.length) % pool.length;
      const chosen = pool[index];
      items.push({
        ...chosen,
        rarity: getRewardRarity(chosen.key),
        uid: `${spinNonce}-${i}-${chosen.key}`,
      });
    }
    return items;
  }, [rewards, winningKey, spinNonce]);

  useEffect(() => {
    if (phase !== "unlocking") return;
    const ctx = ensureAudio();
    playTone(ctx, 200, 0.12, "triangle", 0.08, 0);
    playTone(ctx, 330, 0.14, "triangle", 0.09, smoothSpin ? 0.75 : 0.16);
    playTone(ctx, 560, 0.25, "sine", 0.11, smoothSpin ? 1.35 : 0.5);
  }, [phase, ensureAudio, smoothSpin]);

  useEffect(() => {
    if (phase !== "spinning" || !winningKey || !stripItems.length) return;

    const track = trackRef.current;
    if (!track) return;

    // The track is exactly one card pitch wide, centered on the marker.
    // Percentage translations keep the landing aligned even across a rotation.
    const startIndex = SIDE_CARDS;
    const jitter = smoothSpin ? 0 : (crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32 - 0.5) * 0.44;
    const distance = WINNER_INDEX + jitter - startIndex;
    const durationMs = smoothSpin ? 4200 : 4000;
    let startTime: number | undefined;
    let lastTickIndex = -1;
    let finished = false;

    const frame = (now: number) => {
      startTime ??= now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = smoothSpin ? easeFreeFireSpin(progress) : easeOutCsGoExact(progress);
      const position = startIndex + distance * eased;
      track.style.transform = `translate3d(${-100 * position}%, 0, 0)`;
      const currentCardIdx = Math.round(position);
      if (currentCardIdx !== lastTickIndex && currentCardIdx >= 0 && currentCardIdx < stripItems.length) {
        lastTickIndex = currentCardIdx;
        const item = stripItems[currentCardIdx];
        const ctx = ensureAudio();
        const isGold = item.rarity === "gold";
        playTone(ctx, isGold ? 960 : 650 + (currentCardIdx % 2) * 45, isGold ? 0.05 : 0.026, isGold ? "triangle" : "square", isGold ? 0.075 : 0.045);
      }

      if (progress < 1) {
        rafRef.current = requestAnimationFrame(frame);
      } else if (!finished) {
        finished = true;
        const ctx = ensureAudio();
        const isGold = getRewardRarity(winningKey) === "gold";
        if (isGold) {
          playTone(ctx, 523.25, 0.22, "triangle", 0.13, 0);
          playTone(ctx, 659.25, 0.24, "triangle", 0.13, 0.09);
          playTone(ctx, 783.99, 0.28, "triangle", 0.14, 0.18);
          playTone(ctx, 1046.5, 0.55, "sine", 0.15, 0.28);
        } else {
          playTone(ctx, 587.33, 0.18, "triangle", 0.1, 0);
          playTone(ctx, 880, 0.34, "sine", 0.12, 0.12);
        }
        onSpinCompleteRef.current();
      }
    };

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [phase, winningKey, spinNonce, stripItems, ensureAudio, smoothSpin]);

  const showRoulette = phase === "spinning" || phase === "landed";
  const showReveal = phase === "revealed";
  const winnerObj = winningKey ? rewards.find((r) => r.key === winningKey) : null;
  const winnerRarity = winnerObj ? getRewardRarity(winnerObj.key) : "blue";

  const stage = (
      <div className={styles.stage} data-phase={phase}>
        {(showRoulette || immersive) && (
          <button
            type="button"
            className={styles.soundFloatingBtn}
            onClick={() => setMuted((prev) => !prev)}
            aria-label={muted ? "Unmute sound effects" : "Mute sound effects"}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
        )}

        {immersive && (
          <div className={styles.heading} role="status" lang={locale}>
            <span lang={locale}>{boxTitle}</span>
            <div>
              {phase === "unlocking"
                ? t("Unlocking box", "កំពុងដោះសោប្រអប់")
                : showReveal
                  ? (demo ? t("Sample reward", "រង្វាន់គំរូ") : t("Your reward", "រង្វាន់របស់អ្នក"))
                  : t("Opening box", "កំពុងបើកប្រអប់")}
            </div>
          </div>
        )}
        <div className={styles.crateBackdrop}>
          <Image src={boxImageSrc} alt={boxTitle} fill sizes={immersive ? "320px" : "232px"} loading="eager" className={styles.crateImg} />
        </div>

        {immersive && phase === "unlocking" && (
          <svg className={styles.lock} viewBox="0 0 48 56" aria-hidden="true">
            <path d="M11 26V16a13 13 0 0 1 26 0v10" fill="none" stroke="currentColor" strokeWidth="5" />
            <rect x="3" y="22" width="42" height="31" rx="7" fill="currentColor" />
            <path d="M24 34v8" stroke="#452809" strokeWidth="6" strokeLinecap="round" />
          </svg>
        )}
        <div className={styles.unlockFlash} aria-hidden="true" />

        {showRoulette && (
          <div className={styles.rouletteLayer} aria-hidden="true">
            <div className={styles.spotlightMask} aria-hidden="true" />
            <div className={styles.centerLine} aria-hidden="true" />

            <div
              ref={trackRef}
              className={styles.track}
              style={smoothSpin && phase === "landed" ? { transform: `translate3d(${-100 * WINNER_INDEX}%, 0, 0)` } : undefined}
            >
              {stripItems.map((item, idx) => (
                <div
                  key={item.uid}
                  data-reel-card="true"
                  data-package-key={item.key}
                  data-guaranteed={item.key === guaranteedKey || undefined}
                  data-rarity={item.rarity}
                  data-winner={phase === "landed" && idx === WINNER_INDEX ? "true" : undefined}
                  className={styles.card}
                >
                  <div className={styles.cardArt}>
                    <PackageArtwork reward={item} />
                  </div>
                  <span className={styles.cardLabel}>
                    {item.rarity === "gold" ? `★ ${item.label}` : item.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* REVEAL */}
        {showReveal && winnerObj && (
          <div className={styles.revealStage} data-rarity={winnerRarity} role="status">
            <div className={styles.revealHeader}>
              {winnerRarity === "gold" ? `★ ${winnerObj.label}` : winnerObj.label}
            </div>
            <div className={styles.revealArt}>
              <PackageArtwork reward={winnerObj} />
            </div>
          </div>
        )}
        {immersive && (
          <button type="button" className={styles.skip} onClick={onSkip} lang={locale}>
            {demo ? t("Close preview", "បិទគំរូ") : showReveal ? t("View result", "មើលលទ្ធផល") : t("Skip animation", "រំលងចលនា")} <ChevronsRight size={16} />
          </button>
        )}
      </div>
  );

  return (
    <div className={styles.wrapper} data-case-roulette="true" data-full-opening={fullOpening || undefined} data-playback={playback} data-phase={phase}>
      {immersive ? (
        <dialog
          ref={dialogRef}
          className={styles.opening}
          aria-label={boxTitle}
          onKeyDown={(event) => event.stopPropagation()}
          onCancel={(event) => { event.preventDefault(); onSkip?.(); }}
        >
          {stage}
        </dialog>
      ) : stage}
    </div>
  );
}
