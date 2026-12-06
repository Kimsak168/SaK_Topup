"use client";

import { GameSearch } from "@/components/public/GameSearch";
import type { ClientGame } from "@/types/game";
import type { ReactNode } from "react";

interface HomeCatalogueProps {
  games: ClientGame[];
  initialError?: string | null;
  featuredContent?: ReactNode;
}

export function HomeCatalogue({ games, initialError, featuredContent }: HomeCatalogueProps) {
  return (
    <GameSearch
      initialGames={games}
      initialError={initialError}
      heading="ហ្គេមពេញនិយម"
      featuredContent={featuredContent}
    />
  );
}
