"use client";

import { memo } from "react";
import Link from "next/link";
import { ClientGame } from "@/types/game";

interface ActiveGamesTickerProps {
  games: ClientGame[];
}

function GameList({ games, ariaHidden }: { games: ClientGame[]; ariaHidden?: boolean }) {
  return (
    <div
      aria-hidden={ariaHidden}
      className="ticker-list"
    >
      <strong>Riel Topup</strong>
      <strong lang="km">សូមស្វាគមន៍មកកាន់ Riel Topup</strong>
      <strong>Game Top-ups</strong>
      <strong>Pay with ABA KHQR</strong>
      {games.map((game) => (
        <Link
          key={game.id || game.slug || game.code || game.name}
          href={game.path || `/games/${game.supplier}/${game.code || game.slug}`}
          prefetch={false}
          tabIndex={ariaHidden ? -1 : 0}
        >
          {game.name}
        </Link>
      ))}
    </div>
  );
}

export const ActiveGamesTicker = memo(function ActiveGamesTicker({ games }: ActiveGamesTickerProps) {

  // Filter only valid active games and deduplicate
  const uniqueGames = Array.from(
    new Map(
      games
        .filter((g) => Boolean(g.name && g.name.trim()))
        .map((g) => [g.name.trim().toLowerCase(), g])
    ).values()
  );

  const durationSec = 20 + uniqueGames.length * 3;

  return (
    <div
      role="region"
      aria-label="Announcements and games"
      className="ticker-wrapper"
    >
      <div className="ticker-window">
        <div className="ticker-track" style={{ ["--ticker-duration" as string]: `${durationSec}s` }}>
          <GameList games={uniqueGames} />
          <GameList games={uniqueGames} ariaHidden={true} />
        </div>
      </div>
    </div>
  );
});
