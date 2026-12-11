import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { after } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { MlbbBoxCheckout, type IMlbbBoxCheckout } from "@/models/MlbbBoxCheckout";
import { MlbbDrawCampaign, type IMlbbDrawCampaign } from "@/models/MlbbDrawCampaign";
import { MlbbDrawEntry, type IMlbbDrawEntry } from "@/models/MlbbDrawEntry";
import { Payment } from "@/models/Payment";
import {
  hasInventory as availableInventory,
  chooseMlbbDrawReward, ensureMlbbDrawCampaign, getMlbbDrawPublicState, hasValidOdds, MLBB_REWARD_DEFINITIONS,
  submitMlbbDrawDelivery, isUsableProduct as usablePackage, verifyMlbbDrawAccount, publicMlbbDrawEntry, refreshMlbbDrawDelivery,
} from "./mlbbDrawService";
import { checkVngZz2Transaction, generateVngZz2Qr, isVngZz2Configured, type CheckTransactionResult } from "./vngzzPayWayService";
import { GamePackage } from "@/models/GamePackage";
import { isVngzzGameConfigured } from "@/lib/suppliers/vngzz2";
import { sendTelegramNotification } from "./telegramNotificationService";

async function calculateBoxProfit(amount: number, supplierProductCode: string): Promise<number | undefined> {
  const pkg = await GamePackage.findOne({ supplierProductCode }).select("buyingPrice").lean().catch(() => null);
  if (typeof pkg?.buyingPrice !== "number" || !Number.isFinite(pkg.buyingPrice)) return undefined;
  return Math.round((amount - pkg.buyingPrice) * 100) / 100;
}

export const MLBB_BOX_PRICE = 1.29;
async function getPaidMlbbPackages(session?: mongoose.ClientSession) {
  return GamePackage.find({ supplier: "vngzz2", $or: [{ gameCode: "mlbb" }, { gameSlug: "mobile-legends" }] }).session(session || null).lean();
}
const RESERVATION_MS = 10 * 60_000;

export async function getMlbbBoxPublicState() {
  await prepare();
  await releaseExpiredReservations();
  const config = { price: MLBB_BOX_PRICE, campaignKey: "mobile-legends", name: "Mobile Legends Lucky Box", rewardKeys: MLBB_REWARD_DEFINITIONS.map(item => item.rewardId) };
  const campaign = await ensureMlbbDrawCampaign();
  const state = await getMlbbDrawPublicState();
  const allRewardsReady = hasValidOdds(campaign.rewards) && campaign.rewards.some((reward) => reward.isActive && reward.probability > 0) && config.rewardKeys.every((key) =>
    campaign.rewards.some((reward) => reward.rewardId === key && reward.isActive && reward.probability >= 0) &&
    state.rewards.some((reward) => reward.rewardId === key && reward.available)
  );
  const notice = campaign.paidBoxEnabled !== true ? "The Lucky Box is currently paused."
    : !isVngZz2Configured() ? "ABA KHQR payments are temporarily unavailable."
    : !isVngzzGameConfigured() ? "Reward delivery is temporarily unavailable."
    : state.entriesRemaining <= 0 ? "The Lucky Box has reached its entry limit."
    : !allRewardsReady ? "The Lucky Box is unavailable until all four rewards are ready."
    : null;
  return { ...state, isOpen: notice === null, notice, price: config.price, currency: "USD" };
}

export class MlbbBoxError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function normalizeCheckoutToken(value: unknown): string | null {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function hashToken(token: string) { return crypto.createHash("sha256").update(token).digest("hex"); }

let indexes: Promise<unknown> | undefined;
async function prepare() {
  await connectDB();
  indexes ??= Promise.all([
    MlbbBoxCheckout.collection.createIndex({ tokenHash: 1 }, { unique: true }),
    MlbbBoxCheckout.collection.createIndex({ orderNumber: 1 }, { unique: true }),
    MlbbBoxCheckout.collection.createIndex({ transactionId: 1 }, { unique: true, sparse: true }),
    MlbbBoxCheckout.collection.createIndex({ paymentStatus: 1, reserved: 1, expiresAt: 1 }),
  ]).catch((error) => { indexes = undefined; throw error; });
  await indexes;
}

export async function findMlbbBox(token: string) {
  await prepare();
  const checkout = await MlbbBoxCheckout.findOne({ tokenHash: hashToken(token) });
  if (!checkout) throw new MlbbBoxError("Checkout not found. Use the original browser to resume your purchase.", 404);
  return checkout;
}

// Reservation release and late-payment recovery both write the same campaign
// document as normal draws, so MongoDB transactions serialize inventory changes.
async function releaseExpiredReservations() {
  const stale = await MlbbBoxCheckout.find({ reserved: true, paymentStatus: { $in: ["PENDING", "FAILED", "EXPIRED"] }, expiresAt: { $lte: new Date() } }).limit(25).select("_id");
  for (const candidate of stale) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const checkout = await MlbbBoxCheckout.findById(candidate._id).session(session);
        if (!checkout?.reserved || checkout.paidAt || checkout.expiresAt.getTime() > Date.now()) return;
        const campaign = await MlbbDrawCampaign.findOne<IMlbbDrawCampaign>({ key: "mobile-legends", campaignId: checkout.campaignId }).session(session);
        const reward = campaign?.rewards.find((item) => item.rewardId === checkout.reward.key);
        if (campaign && reward) {
          campaign.entriesIssued = Math.max(0, campaign.entriesIssued - 1);
          reward.awardedCount = Math.max(0, reward.awardedCount - 1);
          await campaign.save({ session });
        }
        checkout.reserved = false;
        checkout.paymentStatus = "EXPIRED";
        await checkout.save({ session });
      });
    } finally { await session.endSession(); }
  }
}

export async function createMlbbBox(userId: string, token: string, zoneId: string) {
  await prepare();
  const config = { price: MLBB_BOX_PRICE, campaignKey: "mobile-legends", name: "Mobile Legends Lucky Box", rewardKeys: MLBB_REWARD_DEFINITIONS.map(item => item.rewardId) };
  const tokenHash = hashToken(token);
  let checkout = await MlbbBoxCheckout.findOne({ tokenHash });
  if (!isVngzzGameConfigured()) throw new MlbbBoxError("Mobile Legends delivery is temporarily unavailable.", 503);
  const created = !checkout;
  if (checkout && (checkout.userId !== userId || checkout.zoneId !== zoneId)) throw new MlbbBoxError("This checkout belongs to another Player ID.", 409);
  if (!checkout) {
    if (!isVngZz2Configured()) throw new MlbbBoxError("ABA KHQR is temporarily unavailable.", 503);
    const [, , verification] = await Promise.all([
      ensureMlbbDrawCampaign(),
      releaseExpiredReservations(),
      verifyMlbbDrawAccount(userId, zoneId),
    ]);
    if (!verification.success) throw new MlbbBoxError(verification.message, verification.unavailable ? 503 : 400);
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        checkout = await MlbbBoxCheckout.findOne({ tokenHash }).session(session);
        if (checkout) return;
        const campaign = await MlbbDrawCampaign.findOne<IMlbbDrawCampaign>({ key: "mobile-legends" }).session(session);
        const packages = await getPaidMlbbPackages(session);
        const eligible = campaign?.rewards.filter((reward) => reward.isActive && reward.probability >= 0 && availableInventory(reward) && usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.productSku))) || [];
        if (!campaign || !hasValidOdds(campaign.rewards) || campaign.paidBoxEnabled !== true || campaign.entriesIssued >= campaign.maxEntries || !eligible.some((reward) => reward.probability > 0) || !config.rewardKeys.every((key) => eligible.some((reward) => reward.rewardId === key))) {
          throw new MlbbBoxError("The Lucky Box is unavailable until all four rewards are ready.", 503);
        }
        const selected = chooseMlbbDrawReward(eligible);
        if (!selected) throw new MlbbBoxError("Winning chances must total 100%.", 503);
        const probability = Math.round(selected.probability / eligible.reduce((sum, item) => sum + item.probability, 0) * 10000) / 100;
        selected.awardedCount += 1;
        campaign.entriesIssued += 1;
        await campaign.save({ session });
        [checkout] = await MlbbBoxCheckout.create([{
          tokenHash, orderNumber: `MLBBBOX-${crypto.randomUUID()}`, campaignId: campaign.campaignId,
          userId, zoneId, playerName: verification.playerName, amount: config.price, currency: "USD",
          reward: { key: selected.rewardId, label: selected.rewardName, supplierProductCode: selected.productSku, probability },
          rewards: eligible.map((item) => ({ key: item.rewardId, label: item.rewardName, image: item.productImage || packages.find((pkg) => pkg.supplierProductCode === item.productSku)?.customImage || null, probability: Math.round(item.probability / eligible.reduce((sum, reward) => sum + reward.probability, 0) * 10000) / 100, available: true, inventoryRemaining: null })),
          reserved: true, expiresAt: new Date(Date.now() + RESERVATION_MS), paymentStatus: "PENDING",
        }], { session });
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      checkout = await MlbbBoxCheckout.findOne({ tokenHash });
      if (!checkout) throw error;
    } finally { await session.endSession(); }
  }
  if (!checkout) throw new MlbbBoxError("Unable to create checkout.", 503);
  if ((checkout.userId !== userId || checkout.zoneId !== zoneId)) throw new MlbbBoxError("This checkout belongs to another Player ID.", 409);
  if (checkout.paymentStatus === "PENDING" && !checkout.qr) {
    if (!checkout.reserved || checkout.expiresAt.getTime() <= Date.now()) throw new MlbbBoxError("This checkout has expired. Start a new purchase.", 409);
    // The persisted order reference is also the provider's idempotency key.
    // A timeout is retried with this token, never with a new purchase reference.
    const idempotentProvider = Boolean((process.env.VNGZZ2_PRIMARY_API_KEY || process.env.VNGZZ2_PAYMENT_API_KEY)?.trim());
    if (!idempotentProvider) {
      // The fallback provider has no documented idempotency support. Only one
      // creation attempt is safe; an uncertain outcome must not create a second QR.
      const claimed = await MlbbBoxCheckout.findOneAndUpdate({ _id: checkout._id, qrCreationStatus: "new" }, { $set: { qrCreationStatus: "creating" } }, { returnDocument: "after" });
      if (!claimed) throw new MlbbBoxError(`Payment creation is pending review. Keep receipt ${checkout.orderNumber}; do not pay a second QR.`, 503);
    }
    let qr;
    try {
      qr = await generateVngZz2Qr({ amount: checkout.amount, currency: "USD", orderNumber: checkout.orderNumber, idempotencyKey: checkout.orderNumber, metadata: { purpose: "mlbb-lucky-box", userId, zoneId } });
    } catch (error) {
      if (!idempotentProvider) await MlbbBoxCheckout.updateOne({ _id: checkout._id }, { $set: { qrCreationStatus: "unknown" } });
      throw error;
    }
    if (qr.transactionId.startsWith("SANDBOX-") || qr.transactionId.startsWith("TXN-SANDBOX-") || Math.round(qr.amount * 100) !== Math.round(checkout.amount * 100) || qr.currency !== "USD") throw new MlbbBoxError("Payment provider returned invalid checkout details.", 503);
    checkout = await MlbbBoxCheckout.findOneAndUpdate({ _id: checkout._id, transactionId: { $exists: false } }, { $set: { transactionId: qr.transactionId, qr, qrCreationStatus: "ready" } }, { returnDocument: "after" }) || await findMlbbBox(token);
    const watchOrderNum = checkout.orderNumber;
    try {
      after(async () => { await watchMlbbBoxUntilSettled(watchOrderNum); });
    } catch {
      void watchMlbbBoxUntilSettled(watchOrderNum).catch(() => {});
    }
  }
  return { checkout, created };
}

export async function watchMlbbBoxUntilSettled(orderNumber: string, maxWaitMs = 52_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      await prepare();
      const doc = await MlbbBoxCheckout.findOne({ orderNumber });
      if (!doc || doc.paidAt || doc.paymentStatus === "FAILED") return;
      const updated = await reconcileMlbbBoxCheckout(doc);
      if (updated.paidAt || updated.paymentStatus === "FAILED") return;
    } catch {
      // Transient provider inquiry error; retry on next tick
    }
  }
}

export function matchesBoxPayment(checkout: Pick<IMlbbBoxCheckout, "transactionId" | "amount" | "currency">, payment: CheckTransactionResult) {
  return payment.success && payment.isPaid === true && payment.state === "PAID" &&
    payment.transactionId === checkout.transactionId && Number.isFinite(payment.amount) &&
    Math.round(payment.amount * 100) === Math.round(checkout.amount * 100) && payment.currency === checkout.currency;
}

export async function reconcileMlbbBoxCheckout(initial: IMlbbBoxCheckout): Promise<IMlbbBoxCheckout> {
  await prepare();
  let checkout = initial;
  if (checkout.paidAt) return checkout;
  if (!checkout.transactionId) {
    if (checkout.expiresAt.getTime() <= Date.now()) {
      checkout.paymentStatus = "EXPIRED";
      await checkout.save();
    }
    return checkout;
  }
  const payment = await checkVngZz2Transaction(checkout.transactionId);
  if (!matchesBoxPayment(checkout, payment)) {
    if (payment.isPaid || payment.state === "PAID") throw new MlbbBoxError("Payment details could not be verified. Keep your receipt and contact support.", 503);
    // Expired/failed providers can still settle late. Keep checking the same
    // transaction; a local timer or network error never proves payment failure.
    if (payment.state === "EXPIRED" || payment.state === "FAILED") {
      await MlbbBoxCheckout.updateOne({ _id: checkout._id, paidAt: { $exists: false } }, { $set: { paymentStatus: payment.state } });
    }
    return (await MlbbBoxCheckout.findById(checkout._id)) || checkout;
  }
  let newlyPaid = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      checkout = (await MlbbBoxCheckout.findById(checkout._id).session(session))!;
      if (checkout.paidAt) return;
      newlyPaid = true;
      if (!checkout.reserved) {
        const campaign = await MlbbDrawCampaign.findOne<IMlbbDrawCampaign>({ key: "mobile-legends", campaignId: checkout.campaignId }).session(session);
        const reward = campaign?.rewards.find((item) => item.rewardId === checkout.reward.key && item.productSku === checkout.reward.supplierProductCode);
        const packages = await getPaidMlbbPackages(session);
        if (campaign && reward && availableInventory(reward) && campaign.entriesIssued < campaign.maxEntries && usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.productSku))) {
          reward.awardedCount += 1;
          campaign.entriesIssued += 1;
          await campaign.save({ session });
          checkout.reserved = true;
        }
      }
      checkout.paymentStatus = checkout.reserved ? "PAID" : "REVIEW";
      checkout.paidAt = new Date();
      await checkout.save({ session });
      await Payment.updateOne({ paymentId: checkout.orderNumber }, { $setOnInsert: { paymentId: checkout.orderNumber, orderNumber: checkout.orderNumber, gateway: "aba_payway_v2", transactionId: checkout.transactionId, amount: checkout.amount, currency: checkout.currency, status: "PAID", paidAt: checkout.paidAt } }, { upsert: true, session });
    });
  } finally { await session.endSession(); }
  const saved = (await MlbbBoxCheckout.findById(checkout._id)) || checkout;
  if (newlyPaid && saved.paymentStatus === "PAID") {
    const profit = await calculateBoxProfit(saved.amount, saved.reward.supplierProductCode);
    await sendTelegramNotification({
      kind: "PAYMENT",
      status: "SUCCESS",
      payload: {
        orderNumber: saved.orderNumber,
        customerName: saved.playerName,
        gameName: "Mobile Legends Lucky Box",
        packageName: saved.reward.label,
        playerId: saved.userId,
        serverId: saved.zoneId,
        amount: saved.amount,
        currency: saved.currency,
        profit,
        paymentMethod: "aba_payway_v2",
        paymentGateway: "aba_payway_v2",
        supplier: "vngzz2",
        transactionId: saved.transactionId,
        occurredAt: new Date(),
      },
    }).catch(() => {});
  }
  return saved;
}

export async function checkMlbbBox(token: string) {
  return reconcileMlbbBoxCheckout(await findMlbbBox(token));
}

export async function boxCheckoutResponse(checkout: IMlbbBoxCheckout) {
  let entry: IMlbbDrawEntry | null = checkout.entryId ? await MlbbDrawEntry.findById(checkout.entryId) : null;
  if (entry && ["selected", "processing"].includes(entry.deliveryStatus)) {
    const prevStatus = entry.deliveryStatus;
    entry = entry.providerOrderId ? await refreshMlbbDrawDelivery(entry) : (await submitMlbbDrawDelivery(String(entry._id))).entry || entry;
    if (entry && entry.deliveryStatus !== prevStatus && ["delivered", "failed", "manual_review"].includes(entry.deliveryStatus)) {
      const profit = await calculateBoxProfit(checkout.amount, entry.productSku);
      await sendTelegramNotification({
        kind: "ORDER",
        status: entry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
        payload: {
          orderNumber: checkout.orderNumber,
          customerName: checkout.playerName,
          gameName: "Mobile Legends Lucky Box",
          packageName: entry.rewardName,
          playerId: checkout.userId,
          serverId: checkout.zoneId,
          amount: checkout.amount,
          currency: checkout.currency,
          profit,
          paymentMethod: "aba_payway_v2",
          paymentGateway: "aba_payway_v2",
          supplier: "vngzz2",
          supplierOrderId: entry.providerOrderId,
          transactionId: checkout.transactionId,
          errorReason: entry.deliveryError,
          occurredAt: new Date(),
        },
      }).catch(() => {});
    }
  }
  return {
    success: true, price: checkout.amount, orderNumber: checkout.orderNumber, userId: checkout.userId, zoneId: checkout.zoneId, playerName: checkout.playerName,
    paymentStatus: checkout.paymentStatus, isPaid: checkout.paymentStatus === "PAID",
    rewards: checkout.rewards.map(item => ({ rewardId: item.key, rewardName: item.label, productImage: item.image, probability: item.probability, available: item.available, inventoryRemaining: item.inventoryRemaining, isActive: true })),
    notice: checkout.paymentStatus === "REVIEW" ? `Payment received. Contact support with receipt ${checkout.orderNumber} to resolve your reward.` : null,
    payment: checkout.qr ? {
      ...checkout.qr, orderNumber: checkout.orderNumber, amount: checkout.amount, currency: checkout.currency,
      packageName: "Mobile Legends Lucky Box", gameName: "Mobile Legends", paymentStatus: checkout.paymentStatus,
      expireInSec: Math.max(1, Math.floor((Math.min(checkout.expiresAt.getTime(), new Date(checkout.createdAt).getTime() + checkout.qr.expireInSec * 1000) - Date.now()) / 1000)),
    } : null,
    entry: entry ? publicMlbbDrawEntry(entry) : null,
  };
}

export async function redeemMlbbBox(token: string) {
  const checkout = await checkMlbbBox(token);
  if (checkout.paymentStatus !== "PAID" || !checkout.reserved || !checkout.paidAt) throw new MlbbBoxError("Payment must be confirmed before opening this box.", 402);
  // A separate per-purchase campaign identity preserves the existing free-draw
  // unique index while allowing multiple independent paid boxes for one player.
  const campaignId = `paid:${checkout.orderNumber}`;
  const entry = await MlbbDrawEntry.findOneAndUpdate({ campaignId, userId: checkout.userId, zoneId: checkout.zoneId }, { $setOnInsert: {
    campaignId, userId: checkout.userId, zoneId: checkout.zoneId, playerName: checkout.playerName,
    rewardId: checkout.reward.key, rewardName: checkout.reward.label,
    productSku: checkout.reward.supplierProductCode, probability: checkout.reward.probability,
    deliveryStatus: "selected", providerReference: checkout.orderNumber,
  } }, { returnDocument: "after", upsert: true });
  await MlbbBoxCheckout.updateOne({ _id: checkout._id }, { $set: { entryId: String(entry._id) } });
  const wasSelected = entry.deliveryStatus === "selected";
  const profit = await calculateBoxProfit(checkout.amount, entry.productSku);
  if (wasSelected) {
    await sendTelegramNotification({
      kind: "ORDER",
      status: "PENDING",
      payload: {
        orderNumber: checkout.orderNumber,
        customerName: checkout.playerName,
        gameName: "Mobile Legends Lucky Box",
        packageName: entry.rewardName,
        playerId: checkout.userId,
        serverId: checkout.zoneId,
        amount: checkout.amount,
        currency: checkout.currency,
        profit,
        paymentMethod: "aba_payway_v2",
        paymentGateway: "aba_payway_v2",
        supplier: "vngzz2",
        transactionId: checkout.transactionId,
        occurredAt: new Date(),
      },
    }).catch(() => {});
  }
  const delivery = ["selected", "processing"].includes(entry.deliveryStatus) ? await submitMlbbDrawDelivery(String(entry._id)) : { entry };
  const finalEntry = delivery.entry || entry;
  if (wasSelected && (finalEntry.deliveryStatus === "delivered" || finalEntry.deliveryStatus === "failed" || finalEntry.deliveryStatus === "manual_review")) {
    await sendTelegramNotification({
      kind: "ORDER",
      status: finalEntry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
      payload: {
        orderNumber: checkout.orderNumber,
        customerName: checkout.playerName,
        gameName: "Mobile Legends Lucky Box",
        packageName: finalEntry.rewardName,
        playerId: checkout.userId,
        serverId: checkout.zoneId,
        amount: checkout.amount,
        currency: checkout.currency,
        profit,
        paymentMethod: "aba_payway_v2",
        paymentGateway: "aba_payway_v2",
        supplier: "vngzz2",
        supplierOrderId: finalEntry.providerOrderId,
        transactionId: checkout.transactionId,
        errorReason: finalEntry.deliveryError,
        occurredAt: new Date(),
      },
    }).catch(() => {});
  } else if (wasSelected && finalEntry.deliveryStatus === "processing") {
    const entryId = String(finalEntry._id);
    const watchDelivery = async () => {
      const started = Date.now();
      while (Date.now() - started < 52_000) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const latest = await MlbbDrawEntry.findById(entryId);
        if (!latest || latest.deliveryStatus !== "processing") return;
        const refreshed = await refreshMlbbDrawDelivery(latest);
        if (refreshed.deliveryStatus === "delivered" || refreshed.deliveryStatus === "failed") {
          await sendTelegramNotification({
            kind: "ORDER",
            status: refreshed.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
            payload: {
              orderNumber: checkout.orderNumber,
              customerName: checkout.playerName,
              gameName: "Mobile Legends Lucky Box",
              packageName: refreshed.rewardName,
              playerId: checkout.userId,
              serverId: checkout.zoneId,
              amount: checkout.amount,
              currency: checkout.currency,
              profit,
              paymentMethod: "aba_payway_v2",
              paymentGateway: "aba_payway_v2",
              supplier: "vngzz2",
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
  return publicMlbbDrawEntry(finalEntry);
}
