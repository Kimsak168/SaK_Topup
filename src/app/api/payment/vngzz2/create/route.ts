import { robuxSendSlugs } from "@/lib/robuxSend";
import { after, NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { Payment } from "@/models/Payment";
import { Game } from "@/models/Game";
import { GamePackage } from "@/models/GamePackage";
import {
  generateVngZz2Qr,
  isVngZz2Configured,
  VngZz2ConfigError,
  type GenerateQrResult,
} from "@/lib/services/vngzzPayWayService";
import { watchOrderPaymentUntilSettled } from "@/lib/services/serverPaymentWatcher";
import { sendTelegramSystemErrorAlert } from "@/lib/services/telegramNotificationService";

import { getVngzzProducts } from "@/lib/suppliers/vngzz2";

async function robuxAvailable(productCode: string) {
  const products = await getVngzzProducts("robux_send", true).catch(() => []);
  return products.some(item => item.product_code === productCode && item.available);
}

const gameFields = "name requiresServer checkoutSupported";
const packageFields = "name supplierProductCode isActive supplierAvailable sellingPrice buyingPrice";

function respondWithOrderQr(orderNumber: string, amount: number, qrResult: GenerateQrResult, timing: string) {
  try {
    after(async () => {
      await watchOrderPaymentUntilSettled(orderNumber, qrResult.transactionId);
    });
  } catch {
    void watchOrderPaymentUntilSettled(orderNumber, qrResult.transactionId).catch(() => {});
  }

  return NextResponse.json({
    success: true,
    orderNumber,
    transactionId: qrResult.transactionId,
    amount,
    currency: qrResult.currency || "USD",
    state: qrResult.state,
    qrString: qrResult.qrString,
    qrImage: qrResult.qrImage,
    qrPngUrl: qrResult.qrPngUrl,
    payUrl: qrResult.payUrl,
    deepLink: qrResult.deepLink,
    expireInSec: qrResult.expireInSec,
    gateway: "aba_payway_v2",
    isSandbox: false,
  }, { headers: { "Server-Timing": timing } });
}

export const dynamic = "force-dynamic";
export const maxDuration = 240;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      ["orderNumber", "gameSlug", "supplier", "supplierProductCode", "playerId", "serverId", "playerName"].some(
        (key) => body[key] !== undefined && (typeof body[key] !== "string" || body[key].length > 256)
      ) || (body.supplier !== undefined && !["webbuilder", "g2bulk", "vngzz2"].includes(body.supplier))
    ) {
      return NextResponse.json({ success: false, error: "Invalid checkout details" }, { status: 400 });
    }

    const {
      orderNumber,
      gameSlug,
      supplier,
      supplierProductCode,
      expectedPrice,
      playerId,
      serverId,
      playerName,
    } = body;

    if (!orderNumber && (!String(playerId || "").trim() || !String(supplierProductCode || "").trim())) {
      return NextResponse.json(
        { success: false, error: "Player ID and package selection are required" },
        { status: 400 }
      );
    }

    if (!isVngZz2Configured()) {
      return NextResponse.json(
        { success: false, error: "KHQR payments are temporarily unavailable. Please try again later." },
        { status: 503 }
      );
    }

    const started = Date.now();
    await connectDB();
    const connected = Date.now();

    let targetOrder = null;

    if (orderNumber) {
      targetOrder = await Order.findOne({ orderNumber: String(orderNumber).trim() });
      if (!targetOrder) {
        return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
      }

      const currentPayStatus = String(targetOrder.paymentStatus).toUpperCase();
      if (currentPayStatus === "PAID") {
        return NextResponse.json({ success: false, error: "This order has already been paid" }, { status: 400 });
      }

      if (targetOrder.serviceType === "digital" || targetOrder.supplier === "pe_supply") {
        return NextResponse.json(
          { success: false, error: "Digital products are no longer available." },
          { status: 400 }
        );
      }

      // Parallelize game validation and package price lookup
      const [savedGame, pkg] = await Promise.all([
        targetOrder.supplier === "vngzz2"
          ? Game.findOne({ supplier: "vngzz2", isActive: true, $or: [{ slug: targetOrder.gameSlug }, { supplierGameCode: targetOrder.gameSlug }] }, gameFields).lean()
          : Promise.resolve(null),
        GamePackage.findOne({
          supplier: targetOrder.supplier || "webbuilder",
          supplierProductCode: targetOrder.supplierProductCode,
          $or: [{ gameSlug: targetOrder.gameSlug }, { gameCode: targetOrder.gameSlug }],
        }, packageFields).lean(),
      ]);

      if (targetOrder.supplier === "vngzz2" && (!savedGame || savedGame.checkoutSupported === false)) {
        return NextResponse.json({ success: false, error: "This game is unavailable for checkout." }, { status: 400 });
      }

      if (
        !pkg ||
        pkg.isActive === false || pkg.supplierAvailable === false ||
        typeof pkg.sellingPrice !== "number" ||
        !Number.isFinite(pkg.sellingPrice) ||
        pkg.sellingPrice <= 0
      ) {
        return NextResponse.json(
          { success: false, error: "The selected package is unavailable or pending price configuration." },
          { status: 400 }
        );
      }

      if (targetOrder.supplier === "vngzz2" && robuxSendSlugs.includes(targetOrder.gameSlug)) {
        if (!targetOrder.robuxAutoDelivery || !(await robuxAvailable(pkg.supplierProductCode))) {
          return NextResponse.json({ success: false, error: "This Robux checkout is unavailable. Start a new order." }, { status: 400 });
        }
      }

      // Persist the price and its new transaction together after QR generation.
      if (targetOrder.amount !== pkg.sellingPrice) {
        targetOrder.amount = pkg.sellingPrice;
        targetOrder.buyingPrice = pkg.buyingPrice || 0;
        targetOrder.profit = pkg.sellingPrice - (pkg.buyingPrice || 0);
      }
    } else {
      const cleanPlayerId = String(playerId || "").trim();
      const cleanProductCode = String(supplierProductCode || "").trim();
      const cleanGameSlug = String(gameSlug || "freefire_khsgmy").trim();
      const cleanSupplier = (supplier || "webbuilder") as "webbuilder" | "g2bulk" | "vngzz2";

      if (!cleanPlayerId) {
        return NextResponse.json({ success: false, error: "Player ID is required" }, { status: 400 });
      }

      if (!cleanProductCode) {
        return NextResponse.json({ success: false, error: "Game package selection is required" }, { status: 400 });
      }

      // Parallelize Game and GamePackage lookup
      const [game, pkg] = await Promise.all([
        Game.findOne({
          supplier: cleanSupplier,
          $or: [{ slug: cleanGameSlug }, { supplierGameCode: cleanGameSlug }],
          isActive: true,
        }, gameFields).lean(),
        GamePackage.findOne({
          supplier: cleanSupplier,
          supplierProductCode: cleanProductCode,
          $or: [{ gameSlug: cleanGameSlug }, { gameCode: cleanGameSlug }],
        }, packageFields).lean(),
      ]);

      if (!game) {
        return NextResponse.json({ success: false, error: "The selected game is unavailable." }, { status: 400 });
      }

      if (game.checkoutSupported === false) return NextResponse.json({ success: false, error: "This game requires additional account details. Please contact support." }, { status: 400 });

      if (game?.requiresServer && !String(serverId || "").trim()) {
        return NextResponse.json(
          { success: false, error: `Server ID is required for ${game.name}` },
          { status: 400 }
        );
      }

      if (
        !pkg ||
        typeof pkg.sellingPrice !== "number" ||
        !Number.isFinite(pkg.sellingPrice) ||
        pkg.sellingPrice <= 0 ||
        pkg.isActive === false || pkg.supplierAvailable === false
      ) {
        void sendTelegramSystemErrorAlert({
          source: "Client Checkout (Package Unavailable)",
          gameName: game?.name || cleanGameSlug,
          packageName: pkg?.name || cleanProductCode,
          playerId: cleanPlayerId,
          serverId: serverId ? String(serverId).trim() : undefined,
          playerName: playerName ? String(playerName).trim() : undefined,
          supplier: cleanSupplier,
          reason: !pkg
            ? `Package code "${cleanProductCode}" not found`
            : pkg.supplierAvailable === false
              ? "Package marked unavailable by supplier (Out of Stock)"
              : "Package is inactive or missing selling price",
        }).catch(() => {});

        return NextResponse.json(
          { success: false, error: "The selected package is unavailable or pending price configuration." },
          { status: 400 }
        );
      }

      if (
        expectedPrice !== undefined &&
        (typeof expectedPrice !== "number" ||
          !Number.isFinite(expectedPrice) ||
          Math.round(expectedPrice * 100) !== Math.round(pkg.sellingPrice * 100))
      ) {
        return NextResponse.json(
          { success: false, error: "The package price has changed. Please refresh and select it again." },
          { status: 409 }
        );
      }

      const robuxAutoDelivery = cleanSupplier === "vngzz2" && robuxSendSlugs.includes(cleanGameSlug);
      if (robuxAutoDelivery && (!/^roblox_send_[1-9]\d*$/.test(pkg.supplierProductCode) || !(await robuxAvailable(pkg.supplierProductCode)))) {
        return NextResponse.json({ success: false, error: "This Robux amount is unavailable. Choose another package." }, { status: 400 });
      }

      const generatedOrderNumber = `ASURA-${Date.now().toString().slice(-6)}-${crypto
        .randomBytes(2)
        .toString("hex")
        .toUpperCase()}`;

      // Generate the QR first so new checkouts only perform one parallel DB write roundtrip
      // and never leave orphan unpaid orders in MongoDB if QR creation fails.
      const providerStarted = Date.now();
      const qrResult = await generateVngZz2Qr({
        retryOnTimeout: true,
        amount: pkg.sellingPrice,
        currency: "USD",
        orderNumber: generatedOrderNumber,
        metadata: {
          gameName: game?.name || "Game Top-Up",
          packageName: pkg.name,
          playerId: cleanPlayerId,
        },
      });

      const saveStarted = Date.now();
      const [createdOrder] = await Promise.all([
        Order.create({
          orderNumber: generatedOrderNumber,
          gameSlug: cleanGameSlug,
          robuxAutoDelivery,
          gameName: game?.name || "Game Top-Up",
          supplier: cleanSupplier,
          packageId: String(pkg._id),
          packageName: pkg.name,
          supplierProductCode: pkg.supplierProductCode,
          playerId: cleanPlayerId,
          serverId: serverId ? String(serverId).trim() : undefined,
          playerName: playerName ? String(playerName).trim() : undefined,
          amount: pkg.sellingPrice,
          buyingPrice: pkg.buyingPrice || 0,
          profit: pkg.sellingPrice - (pkg.buyingPrice || 0),
          currency: "USD",
          transactionId: qrResult.transactionId,
          checkoutUrl: qrResult.payUrl,
          qrString: qrResult.qrString,
          qrImage: qrResult.qrImage,
          qrPngUrl: qrResult.qrPngUrl,
          paymentMethod: "aba_payway_v2",
          paymentGateway: "aba_payway_v2",
          paymentStatus: "PENDING",
          fulfillmentStatus: "NOT_STARTED",
        }),
        Payment.updateOne(
          { orderNumber: generatedOrderNumber },
          {
            paymentId: `PAY-${generatedOrderNumber}`,
            orderNumber: generatedOrderNumber,
            gateway: "aba_payway_v2",
            transactionId: qrResult.transactionId,
            amount: pkg.sellingPrice,
            currency: "USD",
            status: "PENDING",
          },
          { upsert: true }
        ),
      ]);

      return respondWithOrderQr(createdOrder.orderNumber, createdOrder.amount, qrResult,
        checkoutTiming(started, connected, providerStarted, saveStarted));
    }

    // Existing orderNumber path: customer checkout must always use a provider-issued payment code.
    const providerStarted = Date.now();
    const qrResult = await generateVngZz2Qr({
      retryOnTimeout: true,
      amount: targetOrder.amount,
      currency: "USD",
      orderNumber: targetOrder.orderNumber,
      metadata: {
        gameName: targetOrder.gameName,
        packageName: targetOrder.packageName,
        playerId: targetOrder.playerId,
      },
    });

    const saveStarted = Date.now();
    targetOrder.transactionId = qrResult.transactionId;
    targetOrder.paymentMethod = "aba_payway_v2";
    targetOrder.paymentGateway = "aba_payway_v2";
    targetOrder.checkoutUrl = qrResult.payUrl || targetOrder.checkoutUrl;
    targetOrder.qrString = qrResult.qrString;
    targetOrder.qrImage = qrResult.qrImage;
    targetOrder.qrPngUrl = qrResult.qrPngUrl;
    targetOrder.paymentStatus = "PENDING";

    // Parallelize targetOrder save and Payment upsert for optimal speed
    await Promise.all([
      targetOrder.save(),
      Payment.updateOne(
        { orderNumber: targetOrder.orderNumber },
        {
          paymentId: `PAY-${targetOrder.orderNumber}`,
          orderNumber: targetOrder.orderNumber,
          gateway: "aba_payway_v2",
          transactionId: qrResult.transactionId,
          amount: targetOrder.amount,
          currency: "USD",
          status: "PENDING",
        },
        { upsert: true }
      ),
    ]);

    return respondWithOrderQr(targetOrder.orderNumber, targetOrder.amount, qrResult,
      checkoutTiming(started, connected, providerStarted, saveStarted));
  } catch (error: unknown) {
    const errMessage = error instanceof Error ? error.message : "Unknown payment creation error";
    void sendTelegramSystemErrorAlert({
      source: "Client Checkout (Payment QR Generation Error)",
      reason: errMessage,
    }).catch(() => {});

    if (error instanceof VngZz2ConfigError) {
      console.warn("[KHQRPay ABA] Configuration note:", error.message);
      return NextResponse.json(
        { success: false, error: "Payment gateway is temporarily unconfigured. Please contact support." },
        { status: 400 }
      );
    }

    console.error("[KHQRPay ABA] Error generating payment:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unable to initialize ABA PayWay V2 checkout. Please try again.",
      },
      { status: 500 }
    );
  }
}

function checkoutTiming(started: number, connected: number, providerStarted: number, saveStarted: number) {
  const finished = Date.now();
  const timing = {
    connect: connected - started, catalog: providerStarted - connected,
    provider: saveStarted - providerStarted, save: finished - saveStarted,
  };
  if (process.env.NODE_ENV === "development" || finished - started >= 2000) {
    console.info("[KHQRPay] checkout timings (ms)", timing);
  }
  return Object.entries(timing).map(([stage, ms]) => `${stage};dur=${ms}`).join(", ");
}
