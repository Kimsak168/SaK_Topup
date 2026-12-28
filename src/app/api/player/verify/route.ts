import { NextRequest, NextResponse } from "next/server";
import { getVerificationGame } from "@/lib/services/verificationGameService";
import { buildVerifyCacheKey, getCachedVerifyResult, setCachedVerifyResult } from "@/lib/services/playerVerifyCache";
import { GamePackage } from "@/models/GamePackage";
import { checkG2BulkPlayer } from "@/lib/suppliers/g2bulk";
import { checkWebBuilderPlayer, getWebBuilderProducts, isWebBuilderProductAvailable } from "@/lib/suppliers/webbuilder";
import { WEBBUILDER_REGIONAL_GAMES } from "@/lib/suppliers/webbuilderRegions";
import { checkVngzzPlayer, isVngzzGameConfigured } from "@/lib/suppliers/vngzz2";

export const dynamic = "force-dynamic";

function maskId(id: string): string {
  if (id.length <= 4) return "***";
  return `${id.slice(0, 3)}***${id.slice(-2)}`;
}

// Default fallback product IDs for live WebBuilder player checks
const DEFAULT_PRODUCT_IDS: Record<string, string> = {
  freefire: "web_product_9c49381bdfe8553e36e8e506",
  freefire_khsgmy: "web_product_9c49381bdfe8553e36e8e506",
  "free-fire-khsgmy": "web_product_9c49381bdfe8553e36e8e506",
  mlbb: "web_product_bdd61202860568f9c8c564bc",
  "mobile-legends": "web_product_bdd61202860568f9c8c564bc",
  hok: "web_product_5d5a074e928d4dbff6bebd6f",
  "honor-of-kings": "web_product_5d5a074e928d4dbff6bebd6f",
  pubgm: "web_product_acb34a831eb344936774bbbf",
  "pubg-mobile": "web_product_acb34a831eb344936774bbbf",
  bloodstrike: "web_product_cc2201edb2aba26f0d9e4771",
  "blood-strike": "web_product_cc2201edb2aba26f0d9e4771",
  magic_chess: "web_product_728d7bb2d3093c3b5510d54b",
  "magic-chess-gogo": "web_product_728d7bb2d3093c3b5510d54b",
  "8ballpool": "web_product_7a23e527167b9178535f6eb7",
  "8-ball-pool": "web_product_7a23e527167b9178535f6eb7",
  telegram: "web_product_48141dd62f817a8f0450b293",
  "telegram-stars": "web_product_48141dd62f817a8f0450b293",
};

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  const started = performance.now();
  const spans: { name: string; ms: number }[] = [];

  const timed = async <T,>(name: string, operation: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try {
      return await operation();
    } finally {
      spans.push({ name, ms: performance.now() - start });
    }
  };

  let cacheKey = "";
  const respond = (body: unknown, init?: ResponseInit) => {
    if (
      init?.status === undefined &&
      body &&
      typeof body === "object" &&
      (body as Record<string, unknown>).success === true &&
      cacheKey
    ) {
      setCachedVerifyResult(cacheKey, body as Record<string, unknown>);
    }
    const total = performance.now() - started;
    const app = Math.max(0, total - spans.reduce((sum, span) => sum + span.ms, 0));
    const headers = new Headers(init?.headers);
    headers.set("Cache-Control", "no-store");
    headers.set(
      "Server-Timing",
      [...spans, { name: "app", ms: app }, { name: "total", ms: total }]
        .map((span) => `${span.name};dur=${span.ms.toFixed(1)}`)
        .join(", ")
    );
    return NextResponse.json(body, { ...init, headers });
  };

  let supplierSignal: AbortSignal | undefined;
  const signal = () => {
    supplierSignal ??= AbortSignal.any([req.signal, AbortSignal.timeout(7000)]);
    return AbortSignal.any([supplierSignal, AbortSignal.timeout(4800)]);
  };

  const verifyG2Bulk = (game: string, id: string, server?: string) =>
    timed(game === "mlbb_global" ? "g2bulk_global" : "g2bulk", () => checkG2BulkPlayer(game, id, server, signal()));
  const verifyWebBuilder = (productId: string, id: string, server?: string) =>
    timed("webbuilder", () => checkWebBuilderPlayer(productId, id, server, signal()));

  try {
    const body = await req.json().catch(() => ({}));
    const { code, slug, userId, serverId } = body;
    const suppliedCode = String(code || slug || "").trim();
    const requestedGame = suppliedCode.toLowerCase();
    // Likes are delivered manually. Verify the underlying Free Fire account
    // without sending the store's ff-likes-* package to a supplier.
    const isFreeFireLikes = requestedGame === "free-fire-likes" || requestedGame === "freefire-likes";
    const supplier = isFreeFireLikes ? "webbuilder" : body.supplier;
    const gameIdentifier = isFreeFireLikes ? "freefire_khsgmy" : requestedGame;
    const cleanUserId = String(userId || "").trim();
    const cleanServerId = serverId ? String(serverId).trim() : undefined;
    if (["roblox", "robux", "robux_send", "robux-send"].includes(gameIdentifier)) {
      if (typeof userId !== "string" || !/^[a-z0-9_]{3,20}$/i.test(cleanUserId)) {
        return respond({ success: false, isValid: false, message: "Enter a Roblox username with 3–20 letters, numbers or underscores." }, { status: 400 });
      }

      // Account existence does not establish supplier eligibility at checkout.
      cacheKey = buildVerifyCacheKey("roblox", "username", cleanUserId.toLowerCase());
      const account = getCachedVerifyResult(cacheKey);
      if (account) return respond(account);

      // Primary: VngZz2 robux_send check_id (reliable even when Roblox public API rate-limits cloud IPs).
      if (isVngzzGameConfigured()) {
        const vngzz = await timed("vngzz2_robux", () => checkVngzzPlayer("robux_send", cleanUserId, undefined, signal()));
        if (vngzz.valid) {
          return respond({
            success: true,
            isValid: true,
            playerName: vngzz.username || cleanUserId,
            message: "Roblox username confirmed",
          });
        }
        const isTransient = Boolean(
          vngzz.message && (/^Supplier returned HTTP (429|5\d\d|401|403)/.test(vngzz.message) || vngzz.message.startsWith("Verification check failed:"))
        );
        if (!isTransient) {
          return respond({
            success: false,
            isValid: false,
            message: "Roblox account not found. Enter your username, not your display name.",
          }, { status: 400 });
        }
      }

      // Fallback: Official Roblox Users API when VngZz2 is unconfigured or transiently unavailable.
      try {
        const users = await timed("roblox", async () => {
          const response = await fetch("https://users.roblox.com/v1/usernames/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ usernames: [cleanUserId], excludeBannedUsers: true }),
            cache: "no-store",
            signal: signal(),
          });
          if (!response.ok) throw new Error("Lookup failed");
          const { data } = await response.json();
          if (!Array.isArray(data)) throw new Error("Invalid response");
          return data;
        });
        if (!users.length) {
          return respond({ success: false, isValid: false, message: "Roblox account not found. Enter your username, not your display name." }, { status: 400 });
        }
        const user = users[0];
        if (!Number.isSafeInteger(user?.id) || user.id <= 0 || typeof user.name !== "string" || user.name.toLowerCase() !== cleanUserId.toLowerCase()) {
          throw new Error("Unexpected account");
        }
        return respond({ success: true, isValid: true, playerName: user.name, message: "Roblox username confirmed" });
      } catch {
        return respond({ success: false, isValid: false, message: "Roblox verification is temporarily unavailable. Please try again." }, { status: 503 });
      }
    }

    cacheKey = buildVerifyCacheKey(String(supplier || ""), gameIdentifier, cleanUserId, cleanServerId);
    const cached = getCachedVerifyResult(cacheKey);
    if (cached) {
      return respond(cached);
    }

    // Keep VNGZZ2 regional games on their own supplier and product.
    if (supplier === "vngzz2") {
      if (!gameIdentifier || !cleanUserId) return respond({ success: false, message: "Please enter your Player ID." }, { status: 400 });
      if (gameIdentifier === "roblox_giftscards" || gameIdentifier === "robux-code") {
        const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanUserId);
        if (!isEmail) {
          return respond({
            success: false,
            isValid: false,
            message: "Please enter a valid Email address for Roblox Gift Card delivery.",
          }, { status: 400 });
        }
        return respond({
          success: true,
          isValid: true,
          playerName: cleanUserId,
          message: "Email confirmed for gift card delivery",
        });
      }

      // Supplier codes are case-sensitive. Only submit IDs for a resolved game.
      const game = await timed("metadata", async () => {
        const exact = await getVerificationGame("vngzz2", suppliedCode);
        if (exact || suppliedCode === gameIdentifier) return exact;
        return getVerificationGame("vngzz2", gameIdentifier);
      });
      if (!game || game.supplier !== "vngzz2") return respond({ success: false, message: "Game unavailable." }, { status: 404 });
      if (game.requiresServer && !cleanServerId) return respond({ success: false, message: "Please enter your Server / Zone ID." }, { status: 400 });

      if (game.supplierGameCode === "Roblox_GiftsCards") {
        const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanUserId);
        if (!isEmail) {
          return respond({
            success: false,
            isValid: false,
            message: "Please enter a valid Email address for Roblox Gift Card delivery.",
          }, { status: 400 });
        }
        return respond({
          success: true,
          isValid: true,
          playerName: cleanUserId,
          message: "Email confirmed for gift card delivery",
        });
      }

      const resolvedVngzzCode = game.supplierGameCode || suppliedCode;
      const check = await timed("vngzz2", () => checkVngzzPlayer(resolvedVngzzCode, cleanUserId, cleanServerId, signal()));

      if (check.valid) {
        return respond({
          success: true,
          isValid: true,
          playerName: check.username || "Verified Player",
          message: "Player ID verified successfully",
        });
      }

      return respond({
        success: false,
        isValid: false,
        message: check.message || "Player ID could not be verified. Please check your ID and try again.",
      }, { status: 400 });
    }

    if (!gameIdentifier || !cleanUserId) {
      return respond(
        { success: false, message: "Please enter your Player ID to verify" },
        { status: 400 }
      );
    }

    const isFreeFire =
      gameIdentifier.includes("freefire") ||
      gameIdentifier === "ff" ||
      gameIdentifier === "free-fire" ||
      gameIdentifier.includes("khsgmy");

    const isHonorOfKings =
      gameIdentifier === "hok" ||
      gameIdentifier.includes("honor") ||
      supplier === "webbuilder";

    let targetSupplier = supplier
      ? String(supplier).trim().toLowerCase()
      : isFreeFire
        ? "webbuilder"
        : isHonorOfKings
          ? "webbuilder"
          : "g2bulk";

    if (supplier) {
      targetSupplier = String(supplier).trim().toLowerCase();
    }

    const serverRequiredDefault =
      gameIdentifier === "mlbb" ||
      gameIdentifier === "mobile-legends" ||
      gameIdentifier === "magic_chess" ||
      gameIdentifier === "magic-chess-gogo";
    const defaultProductId =
      targetSupplier === "webbuilder" ? DEFAULT_PRODUCT_IDS[gameIdentifier] : undefined;
    const bodyProductId = isFreeFireLikes ? "" : String(body.productId || body.product_id || body.packageId || "").trim();
    const canSpeculateWebBuilder =
      Boolean(defaultProductId) && !bodyProductId && (!serverRequiredDefault || Boolean(cleanServerId));

    const speculativeWbPromise =
      targetSupplier === "webbuilder" && canSpeculateWebBuilder
        ? verifyWebBuilder(defaultProductId!, cleanUserId, cleanServerId)
        : null;

    let game = null;
    try {
      game = await timed("metadata", () => getVerificationGame(targetSupplier, gameIdentifier));
    } catch (dbErr) {
      console.warn("[PlayerVerify] DB query fallback:", dbErr instanceof Error ? dbErr.message : String(dbErr));
    }

    if (game?.requiresServer && !cleanServerId) {
      return respond(
        { success: false, message: `Please enter your ${game.serverLabel || "Zone / Server ID"}` },
        { status: 400 }
      );
    }

    if (game?.supplier) {
      targetSupplier = game.supplier;
    }

    // Determine normalized supplier game code
    const targetCode = game?.supplierGameCode || (isFreeFire ? "freefire_khsgmy" : isHonorOfKings ? "hok" : gameIdentifier);
    const regionalCode = targetSupplier === "webbuilder"
      ? WEBBUILDER_REGIONAL_GAMES.find(([, code]) => code === targetCode || code === gameIdentifier)?.[1]
      : undefined;

    // ==========================================
    // 0. WEBBUILDER API VERIFICATION (HoK, MLBB, Free Fire)
    // ==========================================
    if (targetSupplier === "webbuilder" || isHonorOfKings || isFreeFire) {
      let productId = bodyProductId;
      if (regionalCode || (!productId && targetCode === "zepeto")) {
        const dbProduct = await timed("db_pkg", () =>
          GamePackage.findOne({
            supplier: "webbuilder",
            gameCode: regionalCode || targetCode,
            ...(productId ? { supplierProductCode: productId } : {}),
            isActive: true,
            supplierAvailable: { $ne: false },
          })
            .select("supplierProductCode -_id")
            .lean()
        ).catch(() => null);

        if (dbProduct?.supplierProductCode) {
          productId = dbProduct.supplierProductCode;
        } else {
          const products = await timed("catalogue", () => getWebBuilderProducts({ gameCode: regionalCode || targetCode }));
          const product = products.find((candidate) =>
            (!productId || candidate.id === productId) && isWebBuilderProductAvailable(candidate)
          );
          if (!product) return respond({ success: false, isUnavailable: true, message: "The selected package is unavailable for this game and region." });
          productId = product.id;
        }
      } else if (
        !productId ||
        productId === "hok" ||
        productId === "mlbb" ||
        productId === "freefire" ||
        productId.startsWith("sample") ||
        productId.length < 8
      ) {
        if (isFreeFire) {
          productId = DEFAULT_PRODUCT_IDS.freefire;
        } else if (gameIdentifier.includes("mlbb") || gameIdentifier.includes("mobile-legends")) {
          productId = DEFAULT_PRODUCT_IDS.mlbb;
        } else {
          productId = DEFAULT_PRODUCT_IDS[gameIdentifier] || DEFAULT_PRODUCT_IDS.hok;
        }
      }

      const usedSpeculative =
        speculativeWbPromise && productId === (bodyProductId || defaultProductId);
      const wbRes = usedSpeculative
        ? await speculativeWbPromise
        : await verifyWebBuilder(productId, cleanUserId, cleanServerId);
      const duration = Date.now() - startTime;

      if (wbRes.success) {
        console.log(
          `[PlayerVerify] ${game?.supplierGameCode || gameIdentifier} via WebBuilder: SUCCESS (IGN: ${wbRes.username}, Region: ${wbRes.region || "N/A"}) in ${duration}ms [UID: ${maskId(cleanUserId)}]`
        );
        return respond({
          success: true,
          playerName: wbRes.username,
          username: wbRes.username,
          region: wbRes.region,
          zone_name: wbRes.zone_name,
          message: `Verified: ${wbRes.username}${wbRes.region ? ` (${wbRes.region})` : ""}`,
        });
      }

      if (wbRes.isInvalidId) {
        console.log(
          `[PlayerVerify] ${game?.supplierGameCode || gameIdentifier} via WebBuilder: INVALID_ID in ${duration}ms [UID: ${maskId(cleanUserId)}]`
        );
        return respond(
          {
            success: false,
            isInvalidId: true,
            message: wbRes.message || "Player account not found. Please verify your Player ID and Zone ID.",
          },
          { status: 400 }
        );
      }

      const isStandardMlbb =
        !regionalCode &&
        (targetCode === "mlbb" || targetCode === "mobile-legends" || gameIdentifier.includes("mlbb"));

      if ((isFreeFire || isStandardMlbb) && !regionalCode && wbRes.isUnavailable) {
        console.warn(
          `[PlayerVerify] WebBuilder ${isStandardMlbb ? "MLBB" : "Free Fire"} check was unavailable (${wbRes.message}). Attempting G2Bulk fallback...`
        );
      } else {
        return respond({
          success: false,
          isUnavailable: true,
          message: wbRes.message || "Verification service is temporarily busy. You can still proceed.",
        });
      }
    }

    // ==========================================
    // 1. FREE FIRE (G2Bulk fallback)
    // ==========================================
    if (isFreeFire) {
      const g2Res = await verifyG2Bulk("freefire_sgmy", cleanUserId, cleanServerId);
      const totalDuration = Date.now() - startTime;

      if (g2Res.success) {
        console.log(
          `[PlayerVerify] Free Fire via G2Bulk fallback: SUCCESS (IGN: ${g2Res.playerName}) in ${totalDuration}ms [UID: ${maskId(cleanUserId)}]`
        );
        return respond(g2Res);
      }

      if (g2Res.isInvalidId) {
        console.log(
          `[PlayerVerify] Free Fire via G2Bulk fallback: INVALID_ID in ${totalDuration}ms [UID: ${maskId(cleanUserId)}]`
        );
        return respond(g2Res, { status: 400 });
      }

      // Both failed due to network / temporary supplier issue
      return respond({
        success: false,
        isUnavailable: true,
        message: "Live verification server is temporarily busy. You can still proceed with your Top Up.",
      });
    }

    // ==========================================
    // 2. MOBILE LEGENDS: BANG BANG (MLBB)
    // ==========================================
    if (targetCode === "mlbb" || targetCode === "mobile-legends" || gameIdentifier.includes("mlbb")) {
      // 2a. First try G2Bulk mlbb
      const g2Res = await verifyG2Bulk("mlbb", cleanUserId, cleanServerId);
      const duration = Date.now() - startTime;

      if (g2Res.success) {
        console.log(
          `[PlayerVerify] MLBB via G2Bulk: SUCCESS (IGN: ${g2Res.playerName}) in ${duration}ms [UID: ${maskId(cleanUserId)}]`
        );
        return respond(g2Res);
      }

      // 2b. If invalid on standard mlbb, also check Indonesian mlbb_global
      if (g2Res.isInvalidId) {
        const g2GlobalRes = await verifyG2Bulk("mlbb_global", cleanUserId, cleanServerId);
        if (g2GlobalRes.success) {
          console.log(
            `[PlayerVerify] MLBB via G2Bulk mlbb_global: SUCCESS (IGN: ${g2GlobalRes.playerName}) [UID: ${maskId(cleanUserId)}]`
          );
          return respond(g2GlobalRes);
        }
      }

      if (g2Res.isInvalidId) {
        return respond(
          {
            success: false,
            isInvalidId: true,
            message: "Player account not found. Please double check your User ID and Zone ID.",
          },
          { status: 400 }
        );
      }

      return respond(g2Res);
    }

    // ==========================================
    // 3. PUBG MOBILE & OTHER G2BULK GAMES
    // ==========================================
    const result = await verifyG2Bulk(targetCode, cleanUserId, cleanServerId);
    const duration = Date.now() - startTime;

    console.log(
      `[PlayerVerify] Game: ${targetCode} via G2Bulk: ${result.success ? "SUCCESS (" + result.playerName + ")" : result.isInvalidId ? "INVALID" : "UNAVAILABLE"} in ${duration}ms [UID: ${maskId(cleanUserId)}]`
    );

    return respond(result, {
      status: result.isInvalidId ? 400 : 200,
    });
  } catch (error) {
    console.error("[PlayerVerify] Error:", error instanceof Error ? error.message : String(error));
    return respond(
      {
        success: false,
        isUnavailable: true,
        message: "Verification service temporarily unavailable. You can still proceed if your Player ID is correct.",
      },
      { status: 200 }
    );
  }
}
