import type { BoxCredential } from "@/lib/checkoutAccount";
import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { notifyBoxPaymentFailure, trackBoxNotification } from "./boxNotifications";
import { after } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { MlbbBoxCheckout, type IMlbbBoxCheckout } from "@/models/MlbbBoxCheckout";
import { MlbbDrawCampaign, type IMlbbDrawCampaign } from "@/models/MlbbDrawCampaign";
import { MlbbDrawEntry, type IMlbbDrawEntry } from "@/models/MlbbDrawEntry";
import { Payment } from "@/models/Payment";
import {
  hasInventory as availableInventory,
  ensureMlbbDrawCampaign, MLBB_REWARD_DEFINITIONS,
  submitMlbbDrawDelivery, isUsableProduct as usablePackage, verifyMlbbDrawAccount, publicMlbbDrawEntry, refreshMlbbDrawDelivery,
} from "./mlbbDrawService";
import { checkVngZz2Transaction, generateVngZz2Qr, isVngZz2Configured, type CheckTransactionResult } from "./vngzzPayWayService";
import { GamePackage } from "@/models/GamePackage";
import { sendTelegramNotification } from "./telegramNotificationService";

import { boxProfit, boxUnitPrice } from "./boxNotificationAmounts";

import { MLBB_BOX } from "@/lib/mlbbBoxConfig";

export const MLBB_BOX_PRICE = MLBB_BOX.price;
const guaranteed = MLBB_REWARD_DEFINITIONS.find(item => item.rewardId === MLBB_BOX.rewardKeys[0])!;
function isWebBuilderConfigured() {
  return Boolean(process.env.WEBBUILDER_API_KEY?.trim());
}
async function getPaidMlbbPackages(session?: mongoose.ClientSession) {
  return GamePackage.find({ supplier: "webbuilder", $or: [{ gameCode: "mlbb" }, { gameSlug: "mlbb" }, { gameSlug: "mobile-legends" }] }).session(session || null).lean();
}
const RESERVATION_MS = 10 * 60_000;

// Free promotion odds are independent. A paid box always reserves the same SKU.
async function getBoxReward(campaign: IMlbbDrawCampaign, session?: mongoose.ClientSession) {
  const reward = campaign.rewards.find(item => item.rewardId === guaranteed.rewardId);
  if (!reward?.isActive || reward.productSku !== guaranteed.productSku || !availableInventory(reward)) return null;
  const packages = await getPaidMlbbPackages(session);
  return usablePackage(packages.find(pkg => pkg.supplierProductCode === reward.productSku)) ? reward : null;
}

export async function getMlbbBoxPublicState() {
  await prepare();
  await releaseExpiredReservations();
  const campaign = await ensureMlbbDrawCampaign();
  const reward = await getBoxReward(campaign);
  const entriesRemaining = Math.max(0, campaign.maxEntries - campaign.entriesIssued);
  const notice = !campaign.paidBoxEnabled ? "The Lucky Box is currently paused."
    : !isVngZz2Configured() ? "ABA KHQR payments are temporarily unavailable."
    : !isWebBuilderConfigured() ? "Reward delivery is temporarily unavailable."
    : !entriesRemaining ? "The Lucky Box has reached its entry limit."
    : !reward ? "55 Diamonds are currently unavailable."
    : null;
  return {
    campaignId: campaign.campaignId, entriesRemaining, isOpen: !notice, notice,
    price: MLBB_BOX_PRICE, currency: "USD",
    rewards: [{
      rewardId: guaranteed.rewardId, rewardName: guaranteed.rewardName, productImage: guaranteed.productImage,
      probability: 100, available: Boolean(reward), isActive: true,
      inventoryRemaining: reward?.inventoryLimit ? reward.inventoryLimit - reward.awardedCount : null,
    }],
  };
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

export async function findMlbbBox(token: BoxCredential) {
  await prepare();
  const accountId = typeof token === "string" ? undefined : token.accountId;
  const filter = typeof token !== "string" && "orderNumber" in token
    ? { accountId, orderNumber: token.orderNumber }
    : { tokenHash: hashToken(typeof token === "string" ? token : token.token) };
  const checkout = await MlbbBoxCheckout.findOne(filter);
  if (checkout?.accountId && checkout.accountId !== accountId) throw new MlbbBoxError("Sign in to the account that owns this purchase.", 403);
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
        if (!checkout?.reserved || checkout.paidAt || checkout.paymentStatus === "REVIEW" || checkout.expiresAt.getTime() > Date.now()) return;
        const campaign = await MlbbDrawCampaign.findOne<IMlbbDrawCampaign>({ key: "mobile-legends", campaignId: checkout.campaignId }).session(session);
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

export async function createMlbbBox(userId: string, token: string, zoneId: string, quantity = 1, accountId?: string) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) throw new MlbbBoxError("You may purchase 1 to 10 boxes per order.", 400);
  const checkoutStarted = Date.now();
  await prepare();
  const tokenHash = hashToken(token);
  let checkout = await MlbbBoxCheckout.findOne({ tokenHash });
  if (!isWebBuilderConfigured()) throw new MlbbBoxError("Mobile Legends delivery is temporarily unavailable.", 503);
  // Only the transaction that inserts the checkout owns the first QR request.
  let created = false;
  if (checkout && (checkout.accountId !== accountId || checkout.userId !== userId || checkout.zoneId !== zoneId)) throw new MlbbBoxError("This checkout belongs to another Player ID.", 409);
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
      created = await session.withTransaction(async () => {
        checkout = await MlbbBoxCheckout.findOne({ tokenHash }).session(session);
        if (checkout) return false;
        const campaign = await MlbbDrawCampaign.findOne<IMlbbDrawCampaign>({ key: "mobile-legends" }).session(session);
        if (!campaign?.paidBoxEnabled || campaign.entriesIssued + quantity > campaign.maxEntries) {
          throw new MlbbBoxError("The Lucky Box is unavailable for this quantity.", 503);
        }
        const reward = await getBoxReward(campaign, session);
        if (!reward) throw new MlbbBoxError("55 Diamonds are currently unavailable.", 503);
        if (reward.inventoryLimit && reward.awardedCount + quantity > reward.inventoryLimit) {
          throw new MlbbBoxError("Not enough reward inventory for this quantity.", 409);
        }
        const selected = { key: guaranteed.rewardId, label: guaranteed.rewardName, supplierProductCode: guaranteed.productSku, probability: 100 };
        const boxRewards = Array.from({ length: quantity }, () => ({ ...selected }));
        reward.awardedCount += quantity;
        campaign.entriesIssued += quantity;
        await campaign.save({ session });
        [checkout] = await MlbbBoxCheckout.create([{
          qrCreationStatus: "creating",
          accountId, tokenHash, orderNumber: `RIEL-ML-${crypto.randomBytes(4).toString("hex").toUpperCase()}`, campaignId: campaign.campaignId,
          userId, zoneId, playerName: verification.playerName, amount: Math.round(MLBB_BOX_PRICE * quantity * 100) / 100, currency: "USD",
          reward: selected, boxRewards, totalBoxes: quantity, openedBoxes: 0, remainingBoxes: quantity,
          rewards: [{ key: selected.key, label: selected.label, image: guaranteed.productImage, probability: 100, available: true, inventoryRemaining: null }],
          reserved: true, expiresAt: new Date(Date.now() + RESERVATION_MS), paymentStatus: "PENDING",
        }], { session });
        return true;
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      checkout = await MlbbBoxCheckout.findOne({ tokenHash });
      if (!checkout) throw error;
    } finally { await session.endSession(); }
  }
  if (!checkout) throw new MlbbBoxError("Unable to create checkout.", 503);
  if ((checkout.accountId !== accountId || checkout.userId !== userId || checkout.zoneId !== zoneId)) throw new MlbbBoxError("This checkout belongs to another Player ID.", 409);
  if ((checkout.totalBoxes || 1) !== quantity) throw new MlbbBoxError("This checkout has a different quantity.", 409);
  if (checkout.paymentStatus === "PENDING" && !checkout.qr) {
    if (!checkout.reserved || checkout.expiresAt.getTime() <= Date.now()) throw new MlbbBoxError("This checkout has expired. Start a new purchase.", 409);
    const claimId = checkout._id;
    const ownsQr = created || (await MlbbBoxCheckout.updateOne({ _id: checkout._id, qrCreationStatus: "new" }, { $set: { qrCreationStatus: "creating" } })).modifiedCount === 1;
    if (!ownsQr) {
      // A second tab may arrive while the first is still persisting its QR.
      for (let attempt = 0; attempt < 10; attempt++) {
        const pending = await MlbbBoxCheckout.findById(checkout._id);
        if (pending?.qr) return { checkout: pending, created: false };
        if (pending?.qrCreationStatus !== "creating") break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new MlbbBoxError("Payment creation is pending review. Keep your receipt and do not pay a second QR.", 503);
    }
    const providerStarted = Date.now();
    const qr = await generateVngZz2Qr({ amount: checkout.amount, currency: "USD", orderNumber: checkout.orderNumber, idempotencyKey: checkout.orderNumber, metadata: { purpose: "mlbb-lucky-box", userId, zoneId } }).catch(async error => {
      await MlbbBoxCheckout.updateOne({ _id: claimId }, { $set: { qrCreationStatus: "unknown" } });
      throw error;
    });
    const providerFinished = Date.now();
    if (providerFinished - checkoutStarted >= 2000) {
      console.info("[Lucky Draw] Slow QR creation", {
        game: "mlbb",
        preparationMs: Math.round(providerStarted - checkoutStarted),
        providerMs: Math.round(providerFinished - providerStarted),
      });
    }
    if (qr.transactionId.startsWith("SANDBOX-") || qr.transactionId.startsWith("TXN-SANDBOX-") || Math.round(qr.amount * 100) !== Math.round(checkout.amount * 100) || qr.currency !== "USD") throw new MlbbBoxError("Payment provider returned invalid checkout details.", 503);
    checkout = await MlbbBoxCheckout.findOneAndUpdate({ _id: checkout._id, transactionId: { $exists: false } }, { $set: { transactionId: qr.transactionId, qr, qrCreationStatus: "ready" } }, { returnDocument: "after" }) || await findMlbbBox(accountId ? { accountId, token } : token);
    const watchOrderNum = checkout.orderNumber;
    try {
      after(async () => { await watchMlbbBoxUntilSettled(watchOrderNum); });
    } catch {
      if (!qr.transactionId.startsWith("khqrpay-")) {
        void watchMlbbBoxUntilSettled(watchOrderNum).catch(() => {});
      }
    }
  }
  return { checkout, created };
}

export async function watchMlbbBoxUntilSettled(orderNumber: string, maxWaitMs = 180_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const interval = Date.now() - started < 30_000 ? 2500 : 15_000;
    await new Promise((resolve) => setTimeout(resolve, interval));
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
  if (checkout.paidAt || checkout.paymentStatus === "REVIEW") return checkout;
  if (!checkout.transactionId) {
    if (checkout.expiresAt.getTime() <= Date.now()) {
      checkout.paymentStatus = "EXPIRED";
      await checkout.save();
    }
    return checkout;
  }
  const payment = await checkVngZz2Transaction(checkout.transactionId);
  if (!payment) return (await MlbbBoxCheckout.findById(checkout._id)) || checkout;
  if (!matchesBoxPayment(checkout, payment)) {
    if (payment.isPaid || payment.state === "PAID") throw new MlbbBoxError("Payment details could not be verified. Keep your receipt and contact support.", 503);
    // Expired/failed providers can still settle late. Keep checking the same
    // transaction; a local timer or network error never proves payment failure.
    if (payment.state === "EXPIRED" || payment.state === "FAILED") {
      const transition = await MlbbBoxCheckout.updateOne({ _id: checkout._id, paidAt: { $exists: false }, paymentStatus: { $ne: "REVIEW" } }, { $set: { paymentStatus: payment.state } });
      if (transition.modifiedCount && payment.state === "FAILED") notifyBoxPaymentFailure(checkout, "Mobile Legends Lucky Box");
    }
    return (await MlbbBoxCheckout.findById(checkout._id)) || checkout;
  }
  let newlyPaid = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      checkout = (await MlbbBoxCheckout.findById(checkout._id).session(session))!;
      newlyPaid = false;
      if (checkout.paidAt || checkout.paymentStatus === "REVIEW") return;
      newlyPaid = true;
      if (!checkout.reserved) {
        const campaign = await MlbbDrawCampaign.findOne<IMlbbDrawCampaign>({ key: "mobile-legends", campaignId: checkout.campaignId }).session(session);
        const packages = await getPaidMlbbPackages(session);
        const boxRewards = checkout.boxRewards?.length ? checkout.boxRewards : [checkout.reward];
        const originalCounts = new Map<string, number>();
        let canReserveAll = Boolean(campaign && campaign.entriesIssued + boxRewards.length <= campaign.maxEntries);
        if (campaign && canReserveAll) {
          for (const item of boxRewards) {
            const reward = campaign.rewards.find((candidate) => candidate.rewardId === item.key && candidate.productSku === item.supplierProductCode);
            if (!reward || !availableInventory(reward) || !usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.productSku))) { canReserveAll = false; break; }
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
      await Payment.updateOne({ paymentId: checkout.orderNumber }, { $setOnInsert: { paymentId: checkout.orderNumber, orderNumber: checkout.orderNumber, gateway: checkout.transactionId?.startsWith("khqrpay-") ? "khqrpay" : "aba_payway_v2", transactionId: checkout.transactionId, amount: checkout.amount, currency: checkout.currency, status: "PAID", paidAt: checkout.paidAt } }, { upsert: true, session });
    });
  } finally { await session.endSession(); }
  const saved = (await MlbbBoxCheckout.findById(checkout._id)) || checkout;
  if (newlyPaid && saved.paymentStatus === "PAID") {
    const notify = async () => {
      const rewards = saved.boxRewards?.length ? saved.boxRewards : [saved.reward];
      const profit = await boxProfit(saved.amount, "webbuilder", ...rewards.map(item => item.supplierProductCode));
      return sendTelegramNotification({
        kind: "PAYMENT",
        status: "SUCCESS",
        payload: {
          orderNumber: saved.orderNumber,
          customerName: saved.playerName,
          gameName: "Mobile Legends Lucky Box",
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

export async function checkMlbbBox(token: BoxCredential) {
  return reconcileMlbbBoxCheckout(await findMlbbBox(token));
}

export async function mlbbOpeningHistory(checkout: IMlbbBoxCheckout) {
  const ids = checkout.boxRewards?.flatMap(box => box.entryId ? [box.entryId] : []) || [];
  if (!ids.length && checkout.entryId) ids.push(checkout.entryId);
  if (!ids.length) return [];
  const entries = await MlbbDrawEntry.find({ _id: { $in: ids } }).select("rewardName rewardId deliveryStatus createdAt").lean();
  return ids.flatMap(entryId => {
    const item = entries.find(entry => String(entry._id) === entryId);
    return item ? [{ entryId, boxId: entryId, reward: item.rewardName, rewardKey: item.rewardId, openedAt: item.createdAt, deliveryStatus: item.deliveryStatus }] : [];
  });
}

export async function boxCheckoutResponse(checkout: IMlbbBoxCheckout) {
  const openedRewards = checkout.boxRewards?.length ? checkout.boxRewards.filter((item) => item.entryId) : [];
  const latestEntryId = openedRewards.at(-1)?.entryId || checkout.entryId;
  let entry: IMlbbDrawEntry | null = latestEntryId ? await MlbbDrawEntry.findById(latestEntryId) : null;
  if (entry && ["selected", "processing"].includes(entry.deliveryStatus)) {
    const prevStatus = entry.deliveryStatus;
    entry = entry.providerOrderId ? await refreshMlbbDrawDelivery(entry) : (await submitMlbbDrawDelivery(String(entry._id))).entry || entry;
    if (entry && entry.deliveryStatus !== prevStatus && ["delivered", "failed", "manual_review"].includes(entry.deliveryStatus)) {
      const unitPrice = boxUnitPrice(checkout);
      const profit = await boxProfit(unitPrice, "webbuilder", entry.productSku);
      trackBoxNotification(sendTelegramNotification({
        kind: "ORDER",
        status: entry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
        payload: {
          orderNumber: checkout.orderNumber,
          customerName: checkout.playerName,
          gameName: "Mobile Legends Lucky Box",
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
    openingHistory: await mlbbOpeningHistory(checkout),
    success: true, price: checkout.amount, totalBoxes: checkout.totalBoxes || 1, openedBoxes: checkout.openedBoxes || 0, remainingBoxes: checkout.entryId && !checkout.boxRewards?.length ? 0 : checkout.remainingBoxes ?? Math.max(0, (checkout.totalBoxes || 1) - (checkout.openedBoxes || 0)), orderNumber: checkout.orderNumber, userId: checkout.userId, zoneId: checkout.zoneId, playerName: checkout.playerName,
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

export async function redeemMlbbBox(token: BoxCredential, requestId: string) {
  const checkout = await checkMlbbBox(token);
  if (checkout.paymentStatus !== "PAID" || !checkout.reserved || !checkout.paidAt) throw new MlbbBoxError("Payment must be confirmed before opening this box.", 402);
  // A separate per-purchase campaign identity preserves the existing free-draw
  // unique index while allowing multiple independent paid boxes for one player.
  const rewards: IMlbbBoxCheckout["boxRewards"] = checkout.boxRewards?.length
    ? checkout.boxRewards
    : [{ ...checkout.reward, entryId: checkout.entryId }];
  const previous = rewards.find(item => item.requestId === requestId);
  if (previous?.entryId) return publicMlbbDrawEntry(await MlbbDrawEntry.findById(previous.entryId).orFail());
  const rewardIndex = rewards.findIndex((item) => !item.entryId);
  if (rewardIndex < 0) {
    const latest = rewards.at(-1)?.entryId;
    if (latest) return publicMlbbDrawEntry(await MlbbDrawEntry.findById(latest) as IMlbbDrawEntry);
    throw new MlbbBoxError("No unopened boxes remain.", 409);
  }
  const boxReward = rewards[rewardIndex];
  const legacy = checkout.orderNumber.startsWith("MLBBBOX-");
  const campaignId = legacy ? `paid:${checkout.orderNumber}` : `paid:${checkout.orderNumber}:${rewardIndex + 1}`;
  const entry = await MlbbDrawEntry.findOneAndUpdate({ campaignId, userId: checkout.userId, zoneId: checkout.zoneId }, { $setOnInsert: {
    campaignId, userId: checkout.userId, zoneId: checkout.zoneId, playerName: checkout.playerName,
    rewardId: boxReward.key, rewardName: boxReward.label,
    productSku: boxReward.supplierProductCode, probability: boxReward.probability,
    deliveryStatus: "selected", providerReference: legacy ? checkout.orderNumber : `${checkout.orderNumber}-${rewardIndex + 1}`,
  } }, { returnDocument: "after", upsert: true });
  const entryId = String(entry._id);
  const opening = checkout.boxRewards?.length
    ? { [`boxRewards.${rewardIndex}.requestId`]: requestId, [`boxRewards.${rewardIndex}.entryId`]: entryId }
    : { boxRewards: [{ ...boxReward, requestId, entryId }] };
  const claimed = await MlbbBoxCheckout.updateOne(
    { _id: checkout._id, [`boxRewards.${rewardIndex}.entryId`]: { $exists: false } },
    { $set: { ...opening, entryId, openedBoxes: rewardIndex + 1, remainingBoxes: rewards.length - rewardIndex - 1 } },
  );
  if (!claimed.modifiedCount) {
    const saved = await MlbbBoxCheckout.findById(checkout._id).orFail();
    const retry = saved.boxRewards.find(item => item.requestId === requestId);
    if (!retry?.entryId) throw new MlbbBoxError("Another opening is in progress.", 409);
    return publicMlbbDrawEntry(await MlbbDrawEntry.findById(retry.entryId).orFail());
  }
  const wasSelected = entry.deliveryStatus === "selected";
  const pricePerBox = boxUnitPrice(checkout);
  const profit = await boxProfit(pricePerBox, "webbuilder", entry.productSku);
  const delivery = ["selected", "processing"].includes(entry.deliveryStatus) ? await submitMlbbDrawDelivery(String(entry._id)) : { entry };
  const finalEntry = delivery.entry || entry;
  if (wasSelected && (finalEntry.deliveryStatus === "delivered" || finalEntry.deliveryStatus === "failed" || finalEntry.deliveryStatus === "manual_review")) {
    trackBoxNotification(sendTelegramNotification({
      kind: "ORDER",
      status: finalEntry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
      payload: {
        orderNumber: checkout.orderNumber,
        customerName: checkout.playerName,
        gameName: "Mobile Legends Lucky Box",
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
  return publicMlbbDrawEntry(finalEntry);
}
