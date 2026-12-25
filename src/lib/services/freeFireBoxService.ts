import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { after } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { FreeFireBoxCheckout, type IFreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";
import { FreeFireDrawCampaign } from "@/models/FreeFireDrawCampaign";
import { FreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { Payment } from "@/models/Payment";
import {
  availableInventory,
  chooseFreeFireDrawReward, ensureFreeFireDrawCampaign, getFreeFirePackages, getFreeFireDrawPublicState,
  refreshFreeFireDrawDelivery, submitFreeFireDrawDelivery, usablePackage, verifyFreeFirePlayer,
} from "./freeFireDrawService";
import { checkVngZz2Transaction, generateVngZz2Qr, isVngZz2Configured, type CheckTransactionResult } from "./vngzzPayWayService";
import { FREE_FIRE_BOX_CONFIG, type FreeFireBoxType } from "@/lib/freeFireBoxConfig";
import { sendTelegramNotification } from "./telegramNotificationService";
import { GamePackage } from "@/models/GamePackage";

async function calculateBoxProfit(amount: number, supplierProductCode: string): Promise<number | undefined> {
  const pkg = await GamePackage.findOne({ supplierProductCode }).select("buyingPrice").lean().catch(() => null);
  if (typeof pkg?.buyingPrice !== "number" || !Number.isFinite(pkg.buyingPrice)) return undefined;
  return Math.round((amount - pkg.buyingPrice) * 100) / 100;
}

export const FREE_FIRE_BOX_PRICE = 0.68;
const RESERVATION_MS = 10 * 60_000;

export async function getFreeFireBoxPublicState(boxType: FreeFireBoxType = "standard") {
  await prepare();
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const [campaign, packages] = await Promise.all([
    releaseExpiredReservations().then(() => ensureFreeFireDrawCampaign(boxType)),
    getFreeFirePackages(),
  ]);
  const state = await getFreeFireDrawPublicState(boxType, campaign, packages);
  const allRewardsReady = campaign.rewards.some(reward => reward.isEnabled && reward.probability > 0) && config.rewardKeys.every((key) =>
    campaign.rewards.some((reward) => reward.key === key && reward.isEnabled && reward.probability >= 0) &&
    state.rewards.some((reward) => reward.key === key && reward.available)
  );
  const notice = campaign.paidBoxEnabled === false ? "The Lucky Box is currently paused."
    : !isVngZz2Configured() ? "ABA KHQR payments are temporarily unavailable."
    : !process.env.WEBBUILDER_API_KEY?.trim() ? "Membership delivery is temporarily unavailable."
    : state.entriesRemaining <= 0 ? "The Lucky Box has reached its entry limit."
    : !allRewardsReady ? "The Lucky Box is unavailable until all four rewards are ready."
    : null;
  return { ...state, boxType, isOpen: notice === null, notice, price: config.price, currency: "USD" };
}

export class FreeFireBoxError extends Error {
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
    FreeFireBoxCheckout.collection.createIndex({ tokenHash: 1 }, { unique: true }),
    FreeFireBoxCheckout.collection.createIndex({ orderNumber: 1 }, { unique: true }),
    FreeFireBoxCheckout.collection.createIndex({ transactionId: 1 }, { unique: true, sparse: true }),
    FreeFireBoxCheckout.collection.createIndex({ paymentStatus: 1, reserved: 1, expiresAt: 1 }),
  ]).catch((error) => { indexes = undefined; throw error; });
  await indexes;
}

export async function findFreeFireBox(token: string) {
  await prepare();
  const checkout = await FreeFireBoxCheckout.findOne({ tokenHash: hashToken(token) });
  if (!checkout) throw new FreeFireBoxError("Checkout not found. Use the original browser to resume your purchase.", 404);
  return checkout;
}

// Reservation release and late-payment recovery both write the same campaign
// document as normal draws, so MongoDB transactions serialize inventory changes.
async function expiredReservations() {
  return FreeFireBoxCheckout.find({ reserved: true, paymentStatus: { $in: ["PENDING", "FAILED", "EXPIRED"] }, expiresAt: { $lte: new Date() } }).limit(25).select("_id");

}

async function releaseExpiredReservations(candidates?: Awaited<ReturnType<typeof expiredReservations>>) {
  const stale = candidates ?? await expiredReservations();
  for (const candidate of stale) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const checkout = await FreeFireBoxCheckout.findById(candidate._id).session(session);
        if (!checkout?.reserved || checkout.paidAt || checkout.expiresAt.getTime() > Date.now()) return;
        const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].campaignKey, campaignId: checkout.campaignId }).session(session);
        if (campaign) {
          for (const item of [checkout.reward, ...checkout.extraRewards]) {
            const reward = campaign.rewards.find(candidate => candidate.key === item.key);
            if (reward) reward.awardedCount = Math.max(0, reward.awardedCount - 1);
            campaign.entriesIssued = Math.max(0, campaign.entriesIssued - 1);
          }
          await campaign.save({ session });
        }
        checkout.reserved = false;
        checkout.paymentStatus = "EXPIRED";
        await checkout.save({ session });
      });
    } finally { await session.endSession(); }
  }
}

export async function createFreeFireBox(playerId: string, token: string, boxType: FreeFireBoxType = "standard", quantity = 1) {
  await prepare();
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const tokenHash = hashToken(token);
  const [existing, candidates] = await Promise.all([
    FreeFireBoxCheckout.findOne({ tokenHash }),
    expiredReservations(),
  ]);
  let checkout = existing;
  const created = !checkout;
  if (checkout && checkout.playerId !== playerId) throw new FreeFireBoxError("This checkout belongs to another Player ID.", 409);
  if (checkout && (checkout.boxType || "standard") !== boxType) throw new FreeFireBoxError("This checkout belongs to another box type.", 409);
  if (!checkout) {
    if (!isVngZz2Configured()) throw new FreeFireBoxError("ABA KHQR is temporarily unavailable.", 503);
    const [, , verification] = await Promise.all([
      ensureFreeFireDrawCampaign(boxType),
      releaseExpiredReservations(candidates),
      verifyFreeFirePlayer(playerId),
    ]);
    if (!verification.success) throw new FreeFireBoxError(verification.message, verification.unavailable ? 503 : 400);
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        checkout = await FreeFireBoxCheckout.findOne({ tokenHash }).session(session);
        if (checkout) return;
        const campaign = await FreeFireDrawCampaign.findOne({ key: config.campaignKey }).session(session);
        const packages = await getFreeFirePackages(session);
        const eligible = campaign?.rewards.filter((reward) => reward.isEnabled && availableInventory(reward) && usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.supplierProductCode))) || [];
        if (!campaign || campaign.paidBoxEnabled === false || campaign.entriesIssued + quantity > campaign.maxEntries || !eligible.some(reward => reward.probability > 0) || !config.rewardKeys.every((key) => eligible.some((reward) => reward.key === key))) {
          throw new FreeFireBoxError("The Lucky Box is unavailable until all four rewards are ready.", 503);
        }
        const totalW = eligible.reduce((sum, item) => sum + item.probability, 0);
        const [reward, ...extraRewards] = Array.from({ length: quantity }, () => {
          if (!eligible.every(availableInventory)) {
            throw new FreeFireBoxError("Insufficient inventory. Try fewer boxes.", 409);
          }
          const selected = chooseFreeFireDrawReward(eligible)!;
          selected.awardedCount += 1;
          campaign.entriesIssued += 1;
          return {
            key: selected.key, label: selected.label, supplierProductCode: selected.supplierProductCode,
            probability: Math.round(selected.probability / totalW * 10000) / 100,
          };
        });
        await campaign.save({ session });
        [checkout] = await FreeFireBoxCheckout.create([{
          tokenHash, boxType, orderNumber: `${boxType === "vip" ? "VIPBOX" : "FFBOX"}-${crypto.randomUUID()}`, campaignId: campaign.campaignId,
          playerId, playerName: verification.playerName, amount: Math.round(config.price * 100) * quantity / 100, currency: "USD",
          reward, extraRewards,
          rewards: eligible.map((item) => ({ key: item.key, label: item.label, image: item.image || packages.find((pkg) => pkg.supplierProductCode === item.supplierProductCode)?.customImage || null, probability: Math.round(item.probability / eligible.reduce((sum, reward) => sum + reward.probability, 0) * 10000) / 100, available: true, inventoryRemaining: null })),
          reserved: true, expiresAt: new Date(Date.now() + RESERVATION_MS), paymentStatus: "PENDING",
        }], { session });
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      checkout = await FreeFireBoxCheckout.findOne({ tokenHash });
      if (!checkout) throw error;
    } finally { await session.endSession(); }
  }
  if (!checkout) throw new FreeFireBoxError("Unable to create checkout.", 503);
  if (checkout.playerId !== playerId) throw new FreeFireBoxError("This checkout belongs to another Player ID.", 409);
  if ((checkout.boxType || "standard") !== boxType) throw new FreeFireBoxError("This checkout belongs to another box type.", 409);
  if (quantity !== 1 + checkout.extraRewards.length) throw new FreeFireBoxError("Checkout quantity cannot change.", 409);
  if (checkout.paymentStatus === "PENDING" && !checkout.qr) {
    if (!checkout.reserved || checkout.expiresAt.getTime() <= Date.now()) throw new FreeFireBoxError("This checkout has expired. Start a new purchase.", 409);
    // The persisted order reference is also the provider's idempotency key.
    // A timeout is retried with this token, never with a new purchase reference.
    const idempotentProvider = Boolean((process.env.VNGZZ2_PRIMARY_API_KEY || process.env.VNGZZ2_PAYMENT_API_KEY)?.trim());
    if (!idempotentProvider) {
      // The fallback provider has no documented idempotency support. Only one
      // creation attempt is safe; an uncertain outcome must not create a second QR.
      const claimed = await FreeFireBoxCheckout.findOneAndUpdate({ _id: checkout._id, qrCreationStatus: "new" }, { $set: { qrCreationStatus: "creating" } }, { returnDocument: "after" });
      if (!claimed) throw new FreeFireBoxError(`Payment creation is pending review. Keep receipt ${checkout.orderNumber}; do not pay a second QR.`, 503);
    }
    let qr;
    try {
      qr = await generateVngZz2Qr({ amount: checkout.amount, currency: "USD", orderNumber: checkout.orderNumber, idempotencyKey: checkout.orderNumber, metadata: { purpose: boxType === "vip" ? "free-fire-vip-box" : "free-fire-lucky-box", playerId } });
    } catch (error) {
      if (!idempotentProvider) await FreeFireBoxCheckout.updateOne({ _id: checkout._id }, { $set: { qrCreationStatus: "unknown" } });
      throw error;
    }
    if (qr.transactionId.startsWith("SANDBOX-") || qr.transactionId.startsWith("TXN-SANDBOX-") || Math.round(qr.amount * 100) !== Math.round(checkout.amount * 100) || qr.currency !== "USD") throw new FreeFireBoxError("Payment provider returned invalid checkout details.", 503);
    checkout = await FreeFireBoxCheckout.findOneAndUpdate({ _id: checkout._id, transactionId: { $exists: false } }, { $set: { transactionId: qr.transactionId, qr, qrCreationStatus: "ready" } }, { returnDocument: "after" }) || await findFreeFireBox(token);
    const watchOrderNum = checkout.orderNumber;
    try {
      after(async () => { await watchFreeFireBoxUntilSettled(watchOrderNum); });
    } catch {
      void watchFreeFireBoxUntilSettled(watchOrderNum).catch(() => {});
    }
  }
  return { checkout, created };
}

export async function watchFreeFireBoxUntilSettled(orderNumber: string, maxWaitMs = 52_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      await prepare();
      const doc = await FreeFireBoxCheckout.findOne({ orderNumber });
      if (!doc || doc.paidAt || doc.paymentStatus === "FAILED") return;
      const updated = await reconcileFreeFireBoxCheckout(doc);
      if (updated.paidAt || updated.paymentStatus === "FAILED") return;
    } catch {
      // Transient provider inquiry error; retry on next tick
    }
  }
}

export function matchesBoxPayment(checkout: Pick<IFreeFireBoxCheckout, "transactionId" | "amount" | "currency">, payment: CheckTransactionResult) {
  return payment.success && payment.isPaid === true && payment.state === "PAID" &&
    payment.transactionId === checkout.transactionId && Number.isFinite(payment.amount) &&
    Math.round(payment.amount * 100) === Math.round(checkout.amount * 100) && payment.currency === checkout.currency;
}

export async function reconcileFreeFireBoxCheckout(initial: IFreeFireBoxCheckout): Promise<IFreeFireBoxCheckout> {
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
    if (payment.isPaid || payment.state === "PAID") throw new FreeFireBoxError("Payment details could not be verified. Keep your receipt and contact support.", 503);
    // Expired/failed providers can still settle late. Keep checking the same
    // transaction; a local timer or network error never proves payment failure.
    if (payment.state === "EXPIRED" || payment.state === "FAILED") {
      await FreeFireBoxCheckout.updateOne({ _id: checkout._id, paidAt: { $exists: false } }, { $set: { paymentStatus: payment.state } });
    }
    return (await FreeFireBoxCheckout.findById(checkout._id)) || checkout;
  }
  let newlyPaid = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      checkout = (await FreeFireBoxCheckout.findById(checkout._id).session(session))!;
      if (checkout.paidAt) return;
      newlyPaid = true;
      if (!checkout.reserved) {
        const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].campaignKey, campaignId: checkout.campaignId }).session(session);
        const packages = await getFreeFirePackages(session);
        const items = [checkout.reward, ...checkout.extraRewards];
        if (campaign && campaign.entriesIssued + items.length <= campaign.maxEntries && items.every(item => {
          const reward = campaign.rewards.find(candidate => candidate.key === item.key && candidate.supplierProductCode === item.supplierProductCode);
          if (!reward || !availableInventory(reward) || !usablePackage(packages.find(pkg => pkg.supplierProductCode === item.supplierProductCode))) return false;
          reward.awardedCount += 1;
          campaign.entriesIssued += 1;
          return true;
        })) {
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
  const saved = (await FreeFireBoxCheckout.findById(checkout._id)) || checkout;
  if (newlyPaid && saved.paymentStatus === "PAID") {
    const items = [saved.reward, ...saved.extraRewards];
    const profits = await Promise.all(items.map(item => calculateBoxProfit(saved.amount / items.length, item.supplierProductCode)));
    const profit = profits.every(value => value !== undefined)
      ? Math.round(profits.reduce<number>((sum, value) => sum + (value ?? 0), 0) * 100) / 100
      : undefined;
    await sendTelegramNotification({
      kind: "PAYMENT",
      status: "SUCCESS",
      payload: {
        orderNumber: saved.orderNumber,
        customerName: saved.playerName,
        gameName: FREE_FIRE_BOX_CONFIG[saved.boxType || "standard"].name,
        packageName: items.map(item => item.label).join(", "),
        playerId: saved.playerId,
        amount: saved.amount,
        currency: saved.currency,
        profit,
        paymentMethod: "aba_payway_v2",
        paymentGateway: "aba_payway_v2",
        supplier: "webbuilder",
        transactionId: saved.transactionId,
        occurredAt: new Date(),
      },
    }).catch(() => {});
  }
  return saved;
}

export async function checkFreeFireBox(token: string) {
  return reconcileFreeFireBoxCheckout(await findFreeFireBox(token));
}

export async function boxCheckoutResponse(checkout: IFreeFireBoxCheckout) {
  let entry: Awaited<ReturnType<typeof refreshFreeFireDrawDelivery>> | null =
    checkout.entryId ? await FreeFireDrawEntry.findById(checkout.entryId) : null;
  const prevStatus = entry?.deliveryStatus;
  if (entry && entry.deliveryStatus === "processing" && entry.providerOrderId) {
    const refreshed = await refreshFreeFireDrawDelivery(entry);
    entry = refreshed;
    if (refreshed.deliveryStatus !== prevStatus && ["delivered", "failed", "manual_review"].includes(refreshed.deliveryStatus)) {
      const profit = await calculateBoxProfit(checkout.amount / (1 + checkout.extraRewards.length), refreshed.supplierProductCode);
      await sendTelegramNotification({
        kind: "ORDER",
        status: refreshed.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
        payload: {
          orderNumber: checkout.orderNumber,
          customerName: checkout.playerName,
          gameName: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].name,
          packageName: refreshed.rewardLabel,
          playerId: checkout.playerId,
          amount: checkout.amount / (1 + checkout.extraRewards.length),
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
    }
  }
  const entries = entry ? [serializeBoxEntry(entry)] : [];
  if (entry && checkout.extraRewards.length) {
    const others = await FreeFireDrawEntry.find({ providerReference: { $in: checkout.extraRewards.map((_, i) => boxReference(checkout.orderNumber, i + 1)) } }).sort({ providerReference: 1 });
    for (const other of others) {
      entries.push(serializeBoxEntry(other.deliveryStatus === "processing" ? await refreshFreeFireDrawDelivery(other) : other));
    }
  }
  return {
    success: true, boxType: checkout.boxType || "standard", price: checkout.amount, orderNumber: checkout.orderNumber, playerId: checkout.playerId, playerName: checkout.playerName,
    paymentStatus: checkout.paymentStatus, isPaid: checkout.paymentStatus === "PAID",
    rewards: checkout.rewards,
    notice: checkout.paymentStatus === "REVIEW" ? `Payment received. Contact support with receipt ${checkout.orderNumber} to resolve your membership.` : null,
    payment: checkout.qr ? {
      ...checkout.qr, orderNumber: checkout.orderNumber, amount: checkout.amount, currency: checkout.currency,
      packageName: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].name, gameName: "Free Fire", paymentStatus: checkout.paymentStatus,
      expireInSec: Math.max(1, Math.floor((Math.min(checkout.expiresAt.getTime(), new Date(checkout.createdAt).getTime() + checkout.qr.expireInSec * 1000) - Date.now()) / 1000)),
    } : null,
    entry: entries[0] ?? null, entries, quantity: 1 + checkout.extraRewards.length,
  };
}

export function serializeBoxEntry(entry: { _id: unknown; campaignId: string; playerId: string; playerName?: string; rewardKey: string; rewardLabel: string; probability: number; deliveryStatus: string; providerStatus?: string; deliveryError?: string }) {
  return { id: String(entry._id), campaignId: entry.campaignId, playerId: entry.playerId, playerName: entry.playerName, rewardKey: entry.rewardKey, rewardLabel: entry.rewardLabel, probability: entry.probability, deliveryStatus: entry.deliveryStatus, providerStatus: entry.providerStatus || null, deliveryNotice: entry.deliveryError || null };
}

export async function redeemFreeFireBox(token: string, boxIndex: unknown = 0) {
  const checkout = await checkFreeFireBox(token);
  if (checkout.paymentStatus !== "PAID" || !checkout.reserved || !checkout.paidAt) throw new FreeFireBoxError("Payment must be confirmed before opening this box.", 402);
  // A separate per-purchase campaign identity preserves the existing free-draw
  // unique index while allowing multiple independent paid boxes for one player.
  const items = [checkout.reward, ...checkout.extraRewards];
  if (typeof boxIndex !== "number" || !Number.isInteger(boxIndex) || boxIndex < 0 || boxIndex >= items.length) {
    throw new FreeFireBoxError("Invalid box index.", 400);
  }
  const previous = boxIndex ? await FreeFireDrawEntry.find({
    playerId: checkout.playerId,
    providerReference: { $in: items.slice(0, boxIndex).map((_, i) => boxReference(checkout.orderNumber, i)) },
  }).sort({ providerReference: 1 }) : [];
  if (previous.length !== boxIndex || (boxIndex > 0 && !checkout.entryId)) {
    throw new FreeFireBoxError("Open the previous box first.", 409);
  }
  const entry = await deliverBox(checkout, items[boxIndex], boxReference(checkout.orderNumber, boxIndex), Math.round(checkout.amount * 100 / items.length) / 100);
  if (boxIndex === 0) {
    await FreeFireBoxCheckout.updateOne({ _id: checkout._id }, { $set: { entryId: entry.id } });
  }
  return [...previous.map(item => serializeBoxEntry(item)), entry];
}

function boxReference(orderNumber: string, index: number) {
  return index ? `${orderNumber}-${index + 1}` : orderNumber;
}

async function deliverBox(checkout: IFreeFireBoxCheckout, reward: IFreeFireBoxCheckout["reward"], reference: string, unitPrice: number) {
  const campaignId = `paid:${reference}`;
  const entry = await FreeFireDrawEntry.findOneAndUpdate({ campaignId, playerId: checkout.playerId }, { $setOnInsert: {
    campaignId, playerId: checkout.playerId, playerName: checkout.playerName,
    rewardKey: reward.key, rewardLabel: reward.label,
    supplierProductCode: reward.supplierProductCode, probability: reward.probability,
    deliveryStatus: "selected", providerReference: reference,
  } }, { returnDocument: "after", upsert: true });
  const wasSelected = entry.deliveryStatus === "selected";
  const profit = await calculateBoxProfit(unitPrice, entry.supplierProductCode);
  const gameName = FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].name;
  if (wasSelected) {
    await sendTelegramNotification({
      kind: "ORDER",
      status: "PENDING",
      payload: {
        orderNumber: reference,
        customerName: checkout.playerName,
        gameName,
        packageName: entry.rewardLabel,
        playerId: checkout.playerId,
        amount: unitPrice,
        currency: checkout.currency,
        profit,
        paymentMethod: "aba_payway_v2",
        paymentGateway: "aba_payway_v2",
        supplier: "webbuilder",
        transactionId: checkout.transactionId,
        occurredAt: new Date(),
      },
    }).catch(() => {});
  }
  const delivery = entry.deliveryStatus === "selected" || (entry.deliveryStatus === "processing" && !entry.providerOrderId)
    ? await submitFreeFireDrawDelivery(String(entry._id)) : { entry };
  const finalEntry = delivery.entry || entry;
  if (wasSelected && (finalEntry.deliveryStatus === "delivered" || finalEntry.deliveryStatus === "failed" || finalEntry.deliveryStatus === "manual_review")) {
    await sendTelegramNotification({
      kind: "ORDER",
      status: finalEntry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
      payload: {
        orderNumber: reference,
        customerName: checkout.playerName,
        gameName,
        packageName: finalEntry.rewardLabel,
        playerId: checkout.playerId,
        amount: unitPrice,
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
    }).catch(() => {});
  } else if (wasSelected && finalEntry.deliveryStatus === "processing") {
    const entryId = String(finalEntry._id);
    const watchDelivery = async () => {
      const started = Date.now();
      while (Date.now() - started < 35_000) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const latest = await FreeFireDrawEntry.findById(entryId);
        if (!latest || latest.deliveryStatus !== "processing" || !latest.providerOrderId) {
          if (!latest || latest.deliveryStatus !== "processing") return;
          continue;
        }
        const refreshed = await refreshFreeFireDrawDelivery(latest);
        if (refreshed.deliveryStatus === "delivered" || refreshed.deliveryStatus === "failed" || refreshed.deliveryStatus === "manual_review") {
          await sendTelegramNotification({
            kind: "ORDER",
            status: refreshed.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
            payload: {
              orderNumber: reference,
              customerName: checkout.playerName,
              gameName,
              packageName: refreshed.rewardLabel,
              playerId: checkout.playerId,
              amount: unitPrice,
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
    try { after(watchDelivery); } catch { /* Non-request context fallback */ }
  }
  return serializeBoxEntry(finalEntry);
}
