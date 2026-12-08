"use client";

import { useState, useMemo, useEffect, useCallback, useDeferredValue } from "react";
import type { ReactNode } from "react";
import { Search, X, RotateCcw, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { ClientGame } from "@/types/game";
import { GameCard } from "./GameCard";
import { GameGridSkeleton } from "./HomeSkeletons";
import { ActiveGamesTicker } from "./ActiveGamesTicker";
import { RobuxFeaturedBoxes } from "./RobuxFeaturedBoxes";

interface GameSearchProps {
  initialGames: ClientGame[];
  initialError?: string | null;
  heading?: string;
  featuredContent?: ReactNode;
  onGameSelect?: (game: ClientGame) => void;
  selectedGameId?: string;
}

// Strictly check if game is marked popular by administrator
function isGamePopular(game: ClientGame): boolean {
  return Boolean(game.isPopular);
}


// Aliases mapping for common gaming search shortcuts
const SEARCH_ALIASES: Record<string, string[]> = {
  ff: ["free fire", "freefire", "free fire (khsgmy)"],
  sgmy: ["free fire (sgmy)", "free fire (khsgmy)", "sgmy"],
  ffsgmy: ["free fire (sgmy)", "free fire (khsgmy)", "freefire_sgmy"],
  khsgmy: ["free fire", "free fire (khsgmy)", "freefire_sgmy", "khsgmy"],
  ffkhsgmy: ["free fire", "free fire (khsgmy)", "freefire_sgmy"],
  pubg: ["pubg mobile", "pubgm"],
  pubgm: ["pubg mobile", "pubgm"],
  ml: ["mobile legends", "mlbb"],
  mlbb: ["mobile legends", "mlbb"],
  val: ["valorant", "vp"],
  cod: ["call of duty", "codm"],
  codm: ["call of duty", "codm"],
  hsr: ["honkai", "star rail"],
  gi: ["genshin", "genshin impact"],
  wr: ["wild rift", "league of legends"],
};

function matchesSearch(game: ClientGame, query: string): boolean {
  const terms = [query, ...(SEARCH_ALIASES[query] || [])];
  const name = game.name.toLowerCase();
  const slug = (game.slug || "").toLowerCase();
  const publisher = (game.publisher || "").toLowerCase();
  return terms.some((term) => name.includes(term) || slug.includes(term) || publisher.includes(term));
}

export function GameSearch({ initialGames, initialError, heading = "ហ្គេមពេញនិយម", featuredContent, onGameSelect, selectedGameId }: GameSearchProps) {
  const [games, setGames] = useState<ClientGame[]>(() => initialGames || []);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(initialError || null);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const deferredQuery = useDeferredValue(activeQuery);

  // Sync when initialGames changes
  useEffect(() => {
    setGames(initialGames || []);
    setFetchError(initialError || null);
  }, [initialGames, initialError]);

  // Client-side fallback retry mechanism
  const fetchClientGames = useCallback(async () => {
    setIsLoading(true);
    setFetchError(null);
    try {
      const res = await fetch("/api/games", {
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to load games");
      }
      setGames(data.games || []);
      if (!data.games || data.games.length === 0) {
        setFetchError("មិនទាន់មានហ្គេមសកម្មក្នុងប្រព័ន្ធនៅឡើយទេ។");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "មានបញ្ហាតភ្ជាប់បណ្តាញ";
      setFetchError(msg);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const query = searchTerm.trim();
    setActiveQuery(query);
    if (query && !isLoading && !fetchError && games.length > 0 && !games.some((game) => matchesSearch(game, query.toLowerCase()))) {
      toast.info("No games found", { id: "game-search", description: `No results for "${query}"` });
    }
  };

  const handleClear = () => {
    setSearchTerm("");
    setActiveQuery("");
  };

  // Sort games: Mobile Legends and Free Fire first, then popular games, preserving server order
  const sortedGames = useMemo(() => {
    const priorityRank = (game: ClientGame) => {
      const s = (game.slug || "").toLowerCase();
      if (s === "mlbb" || s === "mobile-legends") return 0;
      if (s === "free-fire-khsgmy" || s === "free-fire") return 1;
      if (isGamePopular(game)) return 2;
      return 3;
    };
    return [...games].sort((a, b) => priorityRank(a) - priorityRank(b));
  }, [games]);

  // Filter games based on search query (real-time filtering by name)
  const filteredGames = useMemo(() => {
    const rawQuery = deferredQuery.trim().toLowerCase();
    if (!rawQuery) return sortedGames;

    return sortedGames.filter((game) => matchesSearch(game, rawQuery));
  }, [deferredQuery, sortedGames]);

  const robuxGames = useMemo(
    () => filteredGames.filter((game) => /robux|roblox/i.test(game.slug) || /robux|roblox/i.test(game.code)),
    [filteredGames]
  );

  const popularGames = useMemo(
    () => filteredGames.filter((game) => !(/robux|roblox/i.test(game.slug) || /robux|roblox/i.test(game.code))),
    [filteredGames]
  );

  return (
    <section id="games" className="storefront-catalogue" aria-labelledby="games-heading">
      <form onSubmit={handleSearchSubmit} role="search" aria-label="Search games" className="storefront-search">
        <div className="storefront-search-field">
          <Search aria-hidden="true" className="storefront-search-icon" />
          <label htmlFor="game-search" className="sr-only">Search for games</label>
          <input
            id="game-search"
            type="search"
            name="gameQuery"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            aria-controls="game-results"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setActiveQuery(e.target.value);
            }}
            placeholder="Search for games..."
          />
          {searchTerm && (
            <button type="button" onClick={handleClear} className="storefront-search-clear" aria-label="Clear search input">
              <X aria-hidden="true" size={16} />
            </button>
          )}
        </div>
        <button type="submit" className="storefront-search-submit">
          <Search aria-hidden="true" size={16} />
          Search
        </button>
      </form>

      <div className="storefront-ticker">
        <ActiveGamesTicker games={games} />
      </div>

      {featuredContent}

      {robuxGames.length > 0 ? (
        <>
          <RobuxFeaturedBoxes />
          <div className="mb-6">
            <div className="storefront-catalogue-heading">
              <div>
                <h2>Robux</h2>
              </div>
              <span aria-hidden="true" className="storefront-game-count">{robuxGames.length} games</span>
            </div>
            <div className="storefront-grid">
              {robuxGames.map((game) => (
                <GameCard
                  key={game.id || game.slug}
                  game={game}
                  onSelect={onGameSelect}
                  isSelected={selectedGameId === game.id}
                />
              ))}
            </div>
          </div>
        </>
      ) : null}

      <div className="storefront-catalogue-heading">
        <div>
          <h2 id="games-heading">{heading}</h2>
        </div>
        <span aria-hidden="true" className="storefront-game-count">{popularGames.length} games</span>
      </div>

      {/* 3. Games Grid or Skeleton / Error / Empty States */}
      <div id="game-results" className="min-h-64" aria-busy={isLoading || activeQuery !== deferredQuery}>
      <p className="sr-only" role="status">{isLoading ? "Loading games" : `${filteredGames.length} games found`}</p>
      {isLoading ? (
        <GameGridSkeleton count={10} />
      ) : fetchError && games.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#BBF7D0] bg-white px-5 py-10 text-center sm:py-16 shadow-xs">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F0FDF4] text-[#16A34A] mb-3">
            <AlertCircle className="h-5 w-5" />
          </div>
          <h3 className="text-sm sm:text-base font-bold text-[#172033]">មិនអាចផ្ទុកទិន្នន័យហ្គេមបានទេ</h3>
          <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-[#64748B] max-w-md break-words">
            {fetchError}. សូមពិនិត្យការតភ្ជាប់អ៊ីនធឺណិត ឬចុចប៊ូតុងខាងក្រោមដើម្បីព្យាយាមម្តងទៀត។
          </p>
          <button
            type="button"
            onClick={fetchClientGames}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#16A34A] hover:bg-[#22C55E] active:bg-[#15803D] px-4 py-2 text-xs sm:text-sm font-bold text-white shadow-xs transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>ព្យាយាមម្តងទៀត (Retry)</span>
          </button>
        </div>
      ) : popularGames.length > 0 ? (
        <div className="storefront-grid">
          {popularGames.map((game) => (
            <GameCard
              key={game.id || game.slug}
              game={game}
              onSelect={onGameSelect}
              isSelected={selectedGameId === game.id}
            />
          ))}
        </div>
      ) : robuxGames.length > 0 ? null : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#BBF7D0] bg-white px-5 py-12 text-center sm:py-16">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#16A34A] mb-3">
            <Search className="h-5 w-5" />
          </div>
          <h3 className="text-base font-bold text-[#172033]">រកមិនឃើញហ្គេមទេ</h3>
          <p className="mt-2 text-sm leading-relaxed text-[#64748B] max-w-sm break-words">
            {activeQuery
              ? `មិនមានលទ្ធផលសម្រាប់ "${activeQuery}"។ សូមព្យាយាមស្វែងរក Free Fire, PUBG Mobile ឬ Mobile Legends។`
              : "មិនទាន់មានហ្គេមត្រូវបានបើកដំណើរការនៅឡើយទេ។"}
          </p>
          {activeQuery ? (
            <button
              type="button"
              onClick={handleClear}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] px-4 py-2.5 text-xs font-bold text-[#16A34A] hover:bg-[#16A34A] hover:text-white active:bg-[#22C55E] transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>សម្អាតការស្វែងរក (Clear)</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={fetchClientGames}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#16A34A] hover:bg-[#22C55E] active:bg-[#15803D] px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>ផ្ទុកឡើងវិញ (Reload)</span>
            </button>
          )}
        </div>
      )}
      </div>
    </section>
  );
}
