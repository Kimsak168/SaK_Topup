import type { BoxCredential } from "@/lib/checkoutAccount";
import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { after } from "next/server";
import { notifyBoxPaymentFailure, trackBoxNotification } from "./boxNotifications";
import { connectDB } from "@/lib/mongodb";
import { MagicChessBoxCheckout, type IMagicChessBoxCheckout } from "@/models/MagicChessBoxCheckout";
import { MagicChessDrawCampaign, type IMagicChessDrawCampaign } from "@/models/MagicChessDrawCampaign";
import { MagicChessDrawEntry, type IMagicChessDrawEntry } from "@/models/MagicChessDrawEntry";
import { Payment } from "@/models/Payment";
import {
  hasMagicChessInventory as availableInventory,
  ensureMagicChessDrawCampaign,
  MAGIC_CHESS_REWARD_DEFINITIONS,
  submitMagicChessDrawDelivery,
  isUsableMagicChessProduct as usablePackage,
  verifyMagicChessDrawAccount,
  publicMagicChessDrawEntry,
  refreshMagicChessDrawDelivery,
} from "./magicChessDrawService";
import { checkVngZz2Transaction, generateVngZz2Qr, isVngZz2Configured, type CheckTransactionResult } from "./vngzzPayWayService";
import { GamePackage } from "@/models/GamePackage";
import { sendTelegramNotification } from "./telegramNotificationService";
import { boxProfit, boxUnitPrice } from "./boxNotificationAmounts";
import { MAGIC_CHESS_BOX } from "@/lib/magicChessBoxConfig";
import { magicChessUnits, hasValidMagicChessOdds, selectMagicChessReward } from "@/lib/magicChessOdds";

export const MAGIC_CHESS_BOX_PRICE = MAGIC_CHESS_BOX.price;
const RESERVATION_MS = 10 * 60_000;

function isWebBuilderConfigured() {
  return Boolean(process.env.WEBBUILDER_API_KEY?.trim());
}

async function getPaidMagicChessPackages(session?: mongoose.ClientSession) {
  return GamePackage.find({
    supplier: "webbuilder",
    $or: [
      { gameCode: "magic_chess" },
      { gameSlug: "magic-chess-gogo" },
      { gameSlug: "magic_chess" },
      { supplierProductCode: { $in: MAGIC_CHESS_REWARD_DEFINITIONS.map(item => item.productSku) } },
    ],
  }).session(session || null).lean();
}

async function getBoxPool(campaign: IMagicChessDrawCampaign, session?: mongoose.ClientSession) {
  if (!hasValidMagicChessOdds(campaign.rewards)) return null;
  const rewards = campaign.rewards.filter(item => item.isActive && item.probability > 0);
  const packages = await getPaidMagicChessPackages(session);
  const valid = rewards.every(reward => {
    const definition = MAGIC_CHESS_REWARD_DEFINITIONS.find(item => item.rewardId === reward.rewardId);
    const product = packages.find(pkg => pkg.supplierProductCode === reward.productSku);
    return definition?.productSku === reward.productSku && availableInventory(reward) &&
      usablePackage(product, magicChessUnits(reward.rewardId));
  });
  return valid ? rewards : null;
}

export async function getMagicChessBoxPublicState() {
  await prepare();
  await releaseExpiredReservations();
  const campaign = await ensureMagicChessDrawCampaign();
  const pool = await getBoxPool(campaign);
  const entriesRemaining = Math.max(0, campaign.maxEntries - campaign.entriesIssued);
  const notice = !campaign.paidBoxEnabled ? "The Lucky Box is currently paused."
    : !isVngZz2Configured() ? "ABA KHQR payments are temporarily unavailable."
    : !isWebBuilderConfigured() ? "Reward delivery is temporarily unavailable."
    : !entriesRemaining ? "The Lucky Box has reached its entry limit."
    : !pool ? "Reward odds or inventory are currently unavailable."
    : null;
  return {
    campaignId: campaign.campaignId,
    entriesRemaining,
    isOpen: !notice,
    notice,
    price: MAGIC_CHESS_BOX_PRICE,
    currency: "USD",
    rewards: campaign.rewards.filter(reward => reward.isActive && reward.probability > 0).map(reward => ({
      rewardId: reward.rewardId,
      rewardName: reward.rewardName,
      productImage: reward.productImage,
      probability: reward.probability,
      available: Boolean(pool),
      isActive: true,
      inventoryRemaining: reward.inventoryLimit ? Math.max(0, reward.inventoryLimit - reward.awardedCount) : null,
    })),
  };
}

export class MagicChessBoxError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function normalizeCheckoutToken(value: unknown): string | null {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

let indexes: Promise<unknown> | undefined;
async function prepare() {
  await connectDB();
  indexes ??= Promise.all([
    MagicChessBoxCheckout.collection.createIndex({ tokenHash: 1 }, { unique: true }),
    MagicChessBoxCheckout.collection.createIndex({ orderNumber: 1 }, { unique: true }),
    MagicChessBoxCheckout.collection.createIndex({ transactionId: 1 }, { unique: true, sparse: true }),
    MagicChessBoxCheckout.collection.createIndex({ paymentStatus: 1, reserved: 1, expiresAt: 1 }),
  ]).catch((error) => { indexes = undefined; throw error; });
  await indexes;
}

export async function findMagicChessBox(token: BoxCredential) {
  await prepare();
  const accountId = typeof token === "string" ? undefined : token.accountId;
  const filter = typeof token !== "string" && "orderNumber" in token
    ? { accountId, orderNumber: token.orderNumber }
    : { tokenHash: hashToken(typeof token === "string" ? token : token.token) };
  const checkout = await MagicChessBoxCheckout.findOne(filter);
  if (checkout?.accountId && checkout.accountId !== accountId) throw new MagicChessBoxError("Sign in to the account that owns this purchase.", 403);
  if (!checkout) throw new MagicChessBoxError("Checkout not found. Use the original browser to resume your purchase.", 404);
  return checkout;
}

async function releaseExpiredReservations() {
  const stale = await MagicChessBoxCheckout.find({
    reserved: true,
    paymentStatus: { $in: ["PENDING", "FAILED", "EXPIRED"] },
    expiresAt: { $lte: new Date() },
  }).limit(25).select("_id");
  for (const candidate of stale) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const checkout = await MagicChessBoxCheckout.findById(candidate._id).session(session);
        if (!checkout?.reserved || checkout.paidAt || checkout.paymentStatus === "REVIEW" || checkout.expiresAt.getTime() > Date.now()) return;
        const campaign = await MagicChessDrawCampaign.findOne<IMagicChessDrawCampaign>({ key: "magic-chess", campaignId: checkout.campaignId }).session(session);
        if (campaign) {
          for (const boxReward of checkout.boxRewards?.length ? checkout.boxRewards : [checkout.reward]) {
            const reward = campaign.rewards.find((item) => item.rewardId === boxReward.key);
            if (reward) reward.awardedCount = Math.max(0, reward.awardedCount - 1);
          }
          campaign.entriesIssued = Math.max(0, campaign.entriesIssued - (checkout.totalBoxes || 1));
          await campaign.save({ session });
        }
        checkout.reserved = false;
        checkout.paymentStatus = "EXPIRED";
        await checkout.save({ session });
      });
    } finally { await session.endSession(); }
  }
}

export async function createMagicChessBox(userId: string, token: string, zoneId: string, quantity = 1, accountId?: string) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
    throw new MagicChessBoxError("You may purchase 1 to 10 boxes per order.", 400);
  }
  const checkoutStarted = Date.now();
  await prepare();
  const tokenHash = hashToken(token);
  let checkout = await MagicChessBoxCheckout.findOne({ tokenHash });
  if (!isWebBuilderConfigured()) throw new MagicChessBoxError("Magic Chess delivery is temporarily unavailable.", 503);
  // Only the transaction that inserts the checkout owns the first QR request.
  let created = false;
  if (checkout && (checkout.accountId !== accountId || checkout.userId !== userId || checkout.zoneId !== zoneId)) {
    throw new MagicChessBoxError("This checkout belongs to another Player ID.", 409);
  }
  if (!checkout) {
    if (!isVngZz2Configured()) throw new MagicChessBoxError("ABA KHQR is temporarily unavailable.", 503);
    const [, , verification] = await Promise.all([
      ensureMagicChessDrawCampaign(),
      releaseExpiredReservations(),
      verifyMagicChessDrawAccount(userId, zoneId),
    ]);
    if (!verification.success) throw new MagicChessBoxError(verification.message, verification.unavailable ? 503 : 400);
    const session = await mongoose.startSession();
    try {
      created = await session.withTransaction(async () => {
        checkout = await MagicChessBoxCheckout.findOne({ tokenHash }).session(session);
        if (checkout) return false;
        const campaign = await MagicChessDrawCampaign.findOne<IMagicChessDrawCampaign>({ key: "magic-chess" }).session(session);
        if (!campaign?.paidBoxEnabled || campaign.entriesIssued + quantity > campaign.maxEntries) {
          throw new MagicChessBoxError("The Lucky Box is unavailable for this quantity.", 503);
        }
        const pool = await getBoxPool(campaign, session);
        if (!pool) throw new MagicChessBoxError("Reward odds or inventory are currently unavailable.", 503);
        const rewardSnapshot = pool.map(reward => ({
          key: reward.rewardId, label: reward.rewardName, image: reward.productImage,
          probability: reward.probability, available: true,
          inventoryRemaining: reward.inventoryLimit ? reward.inventoryLimit - reward.awardedCount : null,
        }));
        const boxRewards = Array.from({ length: quantity }, () => {
          const reward = selectMagicChessReward(pool, crypto.randomInt(10_000));
          if (!reward) throw new MagicChessBoxError("Reward odds are invalid.", 503);
          if (!availableInventory(reward)) throw new MagicChessBoxError("Not enough reward inventory for this quantity.", 409);
          reward.awardedCount += 1;
          return { key: reward.rewardId, label: reward.rewardName, supplierProductCode: reward.productSku, probability: reward.probability };
        });
        campaign.entriesIssued += quantity;
        await campaign.save({ session });
        [checkout] = await MagicChessBoxCheckout.create([{
          qrCreationStatus: "creating",
          accountId, tokenHash,
          orderNumber: `RIEL-MC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
          campaignId: campaign.campaignId,
          userId,
          zoneId,
          playerName: verification.playerName,
          amount: Math.round(MAGIC_CHESS_BOX_PRICE * quantity * 100) / 100,
          currency: "USD",
          reward: boxRewards[0],
          boxRewards,
          totalBoxes: quantity,
          openedBoxes: 0,
          remainingBoxes: quantity,
          rewards: rewardSnapshot,
          reserved: true,
          expiresAt: new Date(Date.now() + RESERVATION_MS),
          paymentStatus: "PENDING",
        }], { session });
        return true;
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      checkout = await MagicChessBoxCheckout.findOne({ tokenHash });
      if (!checkout) throw error;
    } finally { await session.endSession(); }
  }
  if (!checkout) throw new MagicChessBoxError("Unable to create checkout.", 503);
  if (checkout.accountId !== accountId || checkout.userId !== userId || checkout.zoneId !== zoneId) {
    throw new MagicChessBoxError("This checkout belongs to another Player ID.", 409);
  }
  if ((checkout.totalBoxes || 1) !== quantity) throw new MagicChessBoxError("This checkout has a different quantity.", 409);
  if (checkout.paymentStatus === "PENDING" && !checkout.qr) {
    if (!checkout.reserved || checkout.expiresAt.getTime() <= Date.now()) {
      throw new MagicChessBoxError("This checkout has expired. Start a new purchase.", 409);
    }
    const claimId = checkout._id;
    const ownsQr = created || (await MagicChessBoxCheckout.updateOne({ _id: checkout._id, qrCreationStatus: "new" }, { $set: { qrCreationStatus: "creating" } })).modifiedCount === 1;
    if (!ownsQr) {
      // A second tab may arrive while the first is still persisting its QR.
      for (let attempt = 0; attempt < 10; attempt++) {
        const pending = await MagicChessBoxCheckout.findById(checkout._id);
        if (pending?.qr) return { checkout: pending, created: false };
        if (pending?.qrCreationStatus !== "creating") break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new MagicChessBoxError("Payment creation is pending review. Keep your receipt and do not pay a second QR.", 503);
    }
    const providerStarted = Date.now();
    const qr = await generateVngZz2Qr({
      amount: checkout.amount,
      currency: "USD",
      orderNumber: checkout.orderNumber,
      idempotencyKey: checkout.orderNumber,
      metadata: { purpose: "magic-chess-lucky-box", userId, zoneId },
    }).catch(async error => {
      await MagicChessBoxCheckout.updateOne({ _id: claimId }, { $set: { qrCreationStatus: "unknown" } });
      throw error;
    });
    const providerFinished = Date.now();
    if (providerFinished - checkoutStarted >= 2000) {
      console.info("[Lucky Draw] Slow QR creation", {
        game: "magicChess",
        preparationMs: Math.round(providerStarted - checkoutStarted),
        providerMs: Math.round(providerFinished - providerStarted),
      });
    }
    if (qr.transactionId.startsWith("SANDBOX-") || qr.transactionId.startsWith("TXN-SANDBOX-") || Math.round(qr.amount * 100) !== Math.round(checkout.amount * 100) || qr.currency !== "USD") {
      throw new MagicChessBoxError("Payment provider returned invalid checkout details.", 503);
    }
    checkout = await MagicChessBoxCheckout.findOneAndUpdate(
      { _id: checkout._id, transactionId: { $exists: false } },
      { $set: { transactionId: qr.transactionId, qr, qrCreationStatus: "ready" } },
      { returnDocument: "after" },
    ) || await findMagicChessBox(accountId ? { accountId, token } : token);
    const watchOrderNum = checkout.orderNumber;
    try {
      after(async () => { await watchMagicChessBoxUntilSettled(watchOrderNum); });
    } catch {
      if (!qr.transactionId.startsWith("khqrpay-")) {
        void watchMagicChessBoxUntilSettled(watchOrderNum).catch(() => {});
      }
    }
  }
  return { checkout, created };
}

export async function watchMagicChessBoxUntilSettled(orderNumber: string, maxWaitMs = 180_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const interval = Date.now() - started < 30_000 ? 2500 : 15_000;
    await new Promise((resolve) => setTimeout(resolve, interval));
    try {
      await prepare();
      const doc = await MagicChessBoxCheckout.findOne({ orderNumber });
      if (!doc || doc.paidAt || doc.paymentStatus === "FAILED") return;
      const updated = await reconcileMagicChessBoxCheckout(doc);
      if (updated.paidAt || updated.paymentStatus === "FAILED") return;
    } catch {
      // Transient provider inquiry error; retry on next tick
    }
  }
}

export function matchesMagicChessBoxPayment(checkout: Pick<IMagicChessBoxCheckout, "transactionId" | "amount" | "currency">, payment: CheckTransactionResult) {
  return payment.success && payment.isPaid === true && payment.state === "PAID" &&
    payment.transactionId === checkout.transactionId && Number.isFinite(payment.amount) &&
    Math.round(payment.amount * 100) === Math.round(checkout.amount * 100) && payment.currency === checkout.currency;
}

export async function reconcileMagicChessBoxCheckout(initial: IMagicChessBoxCheckout): Promise<IMagicChessBoxCheckout> {
  await prepare();
  let checkout = initial;
  if (checkout.paidAt || checkout.paymentStatus === "REVIEW") return checkout;
  if (!checkout.transactionId) {
    if (checkout.expiresAt.getTime() <= Date.now()) {
      checkout.paymentStatus = "EXPIRED";
      await checkout.save();
    }
    return checkout;
  }
  const payment = await checkVngZz2Transaction(checkout.transactionId);
  if (!payment) return (await MagicChessBoxCheckout.findById(checkout._id)) || checkout;
  if (!matchesMagicChessBoxPayment(checkout, payment)) {
    if (payment.isPaid || payment.state === "PAID") {
      throw new MagicChessBoxError("Payment details could not be verified. Keep your receipt and contact support.", 503);
    }
    if (payment.state === "EXPIRED" || payment.state === "FAILED") {
      const transition = await MagicChessBoxCheckout.updateOne(
        { _id: checkout._id, paidAt: { $exists: false }, paymentStatus: { $ne: "REVIEW" } },
        { $set: { paymentStatus: payment.state } },
      );
      if (transition.modifiedCount && payment.state === "FAILED") notifyBoxPaymentFailure(checkout, "Magic Chess Lucky Box");
    }
    return (await MagicChessBoxCheckout.findById(checkout._id)) || checkout;
  }
  let newlyPaid = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      checkout = (await MagicChessBoxCheckout.findById(checkout._id).session(session))!;
      newlyPaid = false;
      if (checkout.paidAt || checkout.paymentStatus === "REVIEW") return;
      newlyPaid = true;
      if (!checkout.reserved) {
        const campaign = await MagicChessDrawCampaign.findOne<IMagicChessDrawCampaign>({ key: "magic-chess", campaignId: checkout.campaignId }).session(session);
        const packages = await getPaidMagicChessPackages(session);
        const boxRewards = checkout.boxRewards?.length ? checkout.boxRewards : [checkout.reward];
        const originalCounts = new Map<string, number>();
        let canReserveAll = Boolean(campaign && campaign.entriesIssued + boxRewards.length <= campaign.maxEntries);
        if (campaign && canReserveAll) {
          for (const item of boxRewards) {
            const reward = campaign.rewards.find((candidate) => candidate.rewardId === item.key && candidate.productSku === item.supplierProductCode);
            if (!reward || !availableInventory(reward) || !usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.productSku), magicChessUnits(reward.rewardId))) {
              canReserveAll = false;
              break;
            }
            if (!originalCounts.has(reward.rewardId)) originalCounts.set(reward.rewardId, reward.awardedCount);
            reward.awardedCount += 1;
          }
        }
        if (campaign && canReserveAll) {
          campaign.entriesIssued += boxRewards.length;
          await campaign.save({ session });
          checkout.reserved = true;
        } else if (campaign) {
          for (const [rewardId, count] of originalCounts) {
            const reward = campaign.rewards.find((item) => item.rewardId === rewardId);
            if (reward) reward.awardedCount = count;
          }
        }
      }
      checkout.paymentStatus = checkout.reserved ? "PAID" : "REVIEW";
      checkout.paidAt = new Date();
      await checkout.save({ session });
      await Payment.updateOne(
        { paymentId: checkout.orderNumber },
        {
          $setOnInsert: {
            paymentId: checkout.orderNumber,
            orderNumber: checkout.orderNumber,
            gateway: checkout.transactionId?.startsWith("khqrpay-") ? "khqrpay" : "aba_payway_v2",
            transactionId: checkout.transactionId,
            amount: checkout.amount,
            currency: checkout.currency,
            status: "PAID",
            paidAt: checkout.paidAt,
          },
        },
        { upsert: true, session },
      );
    });
  } finally { await session.endSession(); }
  const saved = (await MagicChessBoxCheckout.findById(checkout._id)) || checkout;
  if (newlyPaid && saved.paymentStatus === "PAID") {
    const notify = async () => {
      const rewards = saved.boxRewards?.length ? saved.boxRewards : [saved.reward];
      const profit = await boxProfit(saved.amount, "webbuilder", ...rewards.flatMap(item => Array<string>(magicChessUnits(item.key)).fill(item.supplierProductCode)));
      return sendTelegramNotification({
        kind: "PAYMENT",
        status: "SUCCESS",
        payload: {
          orderNumber: saved.orderNumber,
          customerName: saved.playerName,
          gameName: "Magic Chess Lucky Box",
          packageName: rewards.length > 1 ? `${rewards.length} Lucky Boxes` : saved.reward.label,
          playerId: saved.userId,
          serverId: saved.zoneId,
          amount: saved.amount,
          currency: saved.currency,
          profit,
          paymentMethod: saved.transactionId?.startsWith("khqrpay-") ? "khqr" : "aba_payway_v2",
          paymentGateway: saved.transactionId?.startsWith("khqrpay-") ? "khqrpay" : "aba_payway_v2",
          supplier: "webbuilder",
          transactionId: saved.transactionId,
          occurredAt: new Date(),
        },
      });
    };
    trackBoxNotification(notify());
  }
  return saved;
}

export async function checkMagicChessBox(token: BoxCredential) {
  return reconcileMagicChessBoxCheckout(await findMagicChessBox(token));
}

export async function getMagicChessOpeningHistory(checkout: IMagicChessBoxCheckout) {
  const rewards = checkout.boxRewards?.length ? checkout.boxRewards : [{ ...checkout.reward, entryId: checkout.entryId }];
  const ids = rewards.flatMap(reward => reward.entryId ? [reward.entryId] : []);
  if (!ids.length) return [];
  const entries = await MagicChessDrawEntry.find({ _id: { $in: ids } }).select("createdAt deliveryStatus").lean();
  const byId = new Map(entries.map(entry => [String(entry._id), entry]));
  return rewards.flatMap((reward, index) => {
    if (!reward.entryId) return [];
    const entry = byId.get(reward.entryId);
    return [{
      boxId: `${checkout.orderNumber}:${index + 1}`,
      entryId: reward.entryId,
      reward: reward.label,
      rewardKey: reward.key,
      openedAt: entry?.createdAt?.toISOString() || null,
      deliveryStatus: entry?.deliveryStatus || null,
    }];
  });
}

export async function magicChessBoxCheckoutResponse(checkout: IMagicChessBoxCheckout) {
  const openedRewards = checkout.boxRewards?.length ? checkout.boxRewards.filter((item) => item.entryId) : [];
  const latestEntryId = openedRewards.at(-1)?.entryId || checkout.entryId;
  let entry: IMagicChessDrawEntry | null = latestEntryId ? await MagicChessDrawEntry.findById(latestEntryId) : null;
  if (entry && ["selected", "processing"].includes(entry.deliveryStatus)) {
    const prevStatus = entry.deliveryStatus;
    entry = entry.providerOrderId ? await refreshMagicChessDrawDelivery(entry) : (await submitMagicChessDrawDelivery(String(entry._id))).entry || entry;
    if (entry && entry.deliveryStatus !== prevStatus && ["delivered", "failed", "manual_review"].includes(entry.deliveryStatus)) {
      const unitPrice = boxUnitPrice(checkout);
      const profit = await boxProfit(unitPrice, "webbuilder", ...Array<string>(magicChessUnits(entry.rewardId)).fill(entry.productSku));
      trackBoxNotification(sendTelegramNotification({
        kind: "ORDER",
        status: entry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
        payload: {
          orderNumber: checkout.orderNumber,
          customerName: checkout.playerName,
          gameName: "Magic Chess Lucky Box",
          packageName: entry.rewardName,
          playerId: checkout.userId,
          serverId: checkout.zoneId,
          amount: unitPrice,
          currency: checkout.currency,
          profit,
          paymentMethod: "aba_payway_v2",
          paymentGateway: "aba_payway_v2",
          supplier: "webbuilder",
          supplierOrderId: entry.providerOrderId,
          transactionId: checkout.transactionId,
          errorReason: entry.deliveryError,
          occurredAt: new Date(),
        },
      }));
    }
  }
  return {
    success: true,
    price: checkout.amount,
    totalBoxes: checkout.totalBoxes || 1,
    openedBoxes: checkout.openedBoxes || 0,
    remainingBoxes: checkout.remainingBoxes ?? Math.max(0, (checkout.totalBoxes || 1) - (checkout.openedBoxes || 0)),
    openingHistory: await getMagicChessOpeningHistory(checkout),
    orderNumber: checkout.orderNumber,
    userId: checkout.userId,
    zoneId: checkout.zoneId,
    playerName: checkout.playerName,
    paymentStatus: checkout.paymentStatus,
    isPaid: checkout.paymentStatus === "PAID",
    rewards: checkout.rewards.map((item) => ({
      rewardId: item.key,
      rewardName: item.label,
      productImage: item.image,
      probability: item.probability,
      available: item.available,
      inventoryRemaining: item.inventoryRemaining,
      isActive: true,
    })),
    notice: checkout.paymentStatus === "REVIEW" ? `Payment received. Contact support with receipt ${checkout.orderNumber} to resolve your reward.` : null,
    payment: checkout.qr ? {
      ...checkout.qr,
      orderNumber: checkout.orderNumber,
      amount: checkout.amount,
      currency: checkout.currency,
      packageName: "Magic Chess Lucky Box",
      gameName: "Magic Chess: Go Go",
      paymentStatus: checkout.paymentStatus,
      expireInSec: Math.max(1, Math.floor((Math.min(checkout.expiresAt.getTime(), new Date(checkout.createdAt).getTime() + checkout.qr.expireInSec * 1000) - Date.now()) / 1000)),
    } : null,
    entry: entry ? publicMagicChessDrawEntry(entry) : null,
  };
}

export async function redeemMagicChessBox(token: BoxCredential, requestId = crypto.randomUUID()) {
  const checkout = await checkMagicChessBox(token);
  if (checkout.paymentStatus !== "PAID" || !checkout.reserved || !checkout.paidAt) {
    throw new MagicChessBoxError("Payment must be confirmed before opening this box.", 402);
  }
  const session = await mongoose.startSession();
  let entry: IMagicChessDrawEntry | undefined;
  try {
    entry = await session.withTransaction(async () => {
      const current = await MagicChessBoxCheckout.findById(checkout._id).session(session);
      if (!current || current.paymentStatus !== "PAID" || !current.reserved || !current.paidAt) {
        throw new MagicChessBoxError("Payment must be confirmed before opening this box.", 402);
      }
      const previous = current.openingRequests?.find(item => item.requestId === requestId);
      if (previous) {
        const saved = await MagicChessDrawEntry.findById(previous.entryId).session(session);
        if (!saved) throw new MagicChessBoxError("The saved opening requires review.", 409);
        return saved;
      }
      if (!current.boxRewards?.length) current.boxRewards = [{ ...current.reward, entryId: current.entryId }];
      const rewardIndex = current.boxRewards.findIndex(item => !item.entryId);
      if (rewardIndex < 0) {
        const latest = current.boxRewards.at(-1)?.entryId;
        const saved = latest ? await MagicChessDrawEntry.findById(latest).session(session) : null;
        if (saved) return saved;
        throw new MagicChessBoxError("No unopened boxes remain.", 409);
      }
      const boxReward = current.boxRewards[rewardIndex];
      const campaignId = `paid:${current.orderNumber}:${rewardIndex + 1}`;
      const saved = await MagicChessDrawEntry.findOneAndUpdate(
        { campaignId, userId: current.userId, zoneId: current.zoneId },
        { $setOnInsert: {
          campaignId, userId: current.userId, zoneId: current.zoneId,
          playerName: current.playerName, rewardId: boxReward.key,
          rewardName: boxReward.label, productSku: boxReward.supplierProductCode,
          probability: boxReward.probability, deliveryStatus: "selected",
          providerReference: `${current.orderNumber}-${rewardIndex + 1}`,
        } },
        { returnDocument: "after", upsert: true, session },
      );
      current.boxRewards[rewardIndex].entryId = String(saved._id);
      current.entryId = String(saved._id);
      current.openedBoxes = rewardIndex + 1;
      current.remainingBoxes = Math.max(0, current.boxRewards.length - rewardIndex - 1);
      current.openingRequests ??= [];
      current.openingRequests.push({ requestId, entryId: String(saved._id) });
      await current.save({ session });
      return saved;
    });
  } finally { await session.endSession(); }
  if (!entry) throw new MagicChessBoxError("Unable to save this opening. Retry with the same request ID.", 503);
  const wasSelected = entry.deliveryStatus === "selected";
  const pricePerBox = boxUnitPrice(checkout);
  const profit = await boxProfit(pricePerBox, "webbuilder", ...Array<string>(magicChessUnits(entry.rewardId)).fill(entry.productSku));
  const delivery = ["selected", "processing"].includes(entry.deliveryStatus) ? await submitMagicChessDrawDelivery(String(entry._id)) : { entry };
  const finalEntry = delivery.entry || entry;
  if (wasSelected && (finalEntry.deliveryStatus === "delivered" || finalEntry.deliveryStatus === "failed" || finalEntry.deliveryStatus === "manual_review")) {
    trackBoxNotification(sendTelegramNotification({
      kind: "ORDER",
      status: finalEntry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
      payload: {
        orderNumber: checkout.orderNumber,
        customerName: checkout.playerName,
        gameName: "Magic Chess Lucky Box",
        packageName: finalEntry.rewardName,
        playerId: checkout.userId,
        serverId: checkout.zoneId,
        amount: pricePerBox,
        currency: checkout.currency,
        profit,
        paymentMethod: "aba_payway_v2",
        paymentGateway: "aba_payway_v2",
        supplier: "webbuilder",
        supplierOrderId: finalEntry.providerOrderId,
        transactionId: checkout.transactionId,
        errorReason: finalEntry.deliveryError,
        occurredAt: new Date(),
      },
    }));
  } else if (wasSelected && finalEntry.deliveryStatus === "processing") {
    const entryId = String(finalEntry._id);
    const watchDelivery = async () => {
      const started = Date.now();
      while (Date.now() - started < 52_000) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const latest = await MagicChessDrawEntry.findById(entryId);
        if (!latest || latest.deliveryStatus !== "processing") return;
        const refreshed = await refreshMagicChessDrawDelivery(latest);
        if (refreshed.deliveryStatus === "delivered" || refreshed.deliveryStatus === "failed") {
          await sendTelegramNotification({
            kind: "ORDER",
            status: refreshed.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
            payload: {
              orderNumber: checkout.orderNumber,
              customerName: checkout.playerName,
              gameName: "Magic Chess Lucky Box",
              packageName: refreshed.rewardName,
              playerId: checkout.userId,
              serverId: checkout.zoneId,
              amount: pricePerBox,
              currency: checkout.currency,
              profit,
              paymentMethod: "aba_payway_v2",
              paymentGateway: "aba_payway_v2",
              supplier: "webbuilder",
              supplierOrderId: refreshed.providerOrderId,
              transactionId: checkout.transactionId,
              errorReason: refreshed.deliveryError,
              occurredAt: new Date(),
            },
          }).catch(() => {});
          return;
        }
      }
    };
    try { after(watchDelivery); } catch { /* Non-request context */ }
  }
  return publicMagicChessDrawEntry(finalEntry);
}
