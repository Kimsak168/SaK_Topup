import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { notifyBoxPaymentFailure, trackBoxNotification } from "./boxNotifications";
import { after } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { FreeFireBoxCheckout, type IFreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";
import { FreeFireDrawCampaign } from "@/models/FreeFireDrawCampaign";
import { FreeFireDrawEntry, type IFreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { Payment } from "@/models/Payment";
import {
  availableInventory,
  chooseFreeFireDrawReward, ensureFreeFireDrawCampaign, getFreeFirePackages, getFreeFireDrawPublicState,
  refreshFreeFireDrawDelivery, submitFreeFireDrawDelivery, usablePackage, verifyFreeFirePlayer,
} from "./freeFireDrawService";
import { checkVngZz2Transaction, generateVngZz2Qr, isVngZz2Configured, type CheckTransactionResult } from "./vngzzPayWayService";
import { FREE_FIRE_BOX_CONFIG, type FreeFireBoxType } from "@/lib/freeFireBoxConfig";
import { sendTelegramNotification } from "./telegramNotificationService";
import { boxProfit, boxUnitPrice } from "./boxNotificationAmounts";

export const FREE_FIRE_BOX_PRICE = FREE_FIRE_BOX_CONFIG.standard.price;
const RESERVATION_MS = 10 * 60_000;

export async function getFreeFireBoxPublicState(boxType: FreeFireBoxType = "standard") {
  await prepare();
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const [campaign, packages] = await Promise.all([
    releaseExpiredReservations().then(() => ensureFreeFireDrawCampaign(boxType)),
    getFreeFirePackages(),
  ]);
  const state = await getFreeFireDrawPublicState(boxType, campaign, packages);
  const enabledRewards = campaign.rewards.filter((reward) => reward.isEnabled);
  const requiredKeys = config.rewardKeys;
  const allRewardsReady = enabledRewards.length >= 2 && enabledRewards.length === campaign.rewards.length && enabledRewards.some((reward) => reward.probability > 0) && enabledRewards.every((reward) =>
    reward.probability >= 0 && state.rewards.some((item) => item.key === reward.key && item.available)
  ) && (boxType !== "standard" ? requiredKeys.every((key) => enabledRewards.some((reward) => reward.key === key)) : true);
  const notice = campaign.paidBoxEnabled === false ? "The Lucky Box is currently paused."
    : !isVngZz2Configured() ? "ABA KHQR payments are temporarily unavailable."
    : !process.env.WEBBUILDER_API_KEY?.trim() ? "Membership delivery is temporarily unavailable."
    : state.entriesRemaining <= 0 ? "The Lucky Box has reached its entry limit."
    : !allRewardsReady ? `The Lucky Box is unavailable until all ${campaign.rewards.length === 4 ? "four" : campaign.rewards.length} configured rewards are ready.`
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

// Rebuild the previous box-index layout without selecting or delivering any new prizes.
async function restoreLegacyBoxes(checkout: IFreeFireBoxCheckout) {
  if (checkout.boxRewards?.length || !checkout.reward?.key) return checkout;
  const items = [checkout.reward, ...(checkout.extraRewards || [])];
  const references = items.map((_, i) => i ? checkout.orderNumber + "-" + (i + 1) : checkout.orderNumber);
  const entries = await FreeFireDrawEntry.find({ providerReference: { $in: references }, playerId: checkout.playerId }).select("providerReference").lean();
  const boxRewards = items.map((reward, index) => {
    const found = entries.find(item => item.providerReference === references[index]);
    const entryId = found ? String(found._id) : index === 0 ? checkout.entryId : undefined;
    return { boxId: references[index], key: reward.key, label: reward.label, supplierProductCode: reward.supplierProductCode, probability: reward.probability, entryId };
  });
  const openedBoxes = boxRewards.filter(item => item.entryId).length;
  const openingRequests = boxRewards.flatMap((item, index) => item.entryId ? [{
    requestId: "00000000-0000-0000-0000-00000000000" + index, boxId: item.boxId, entryId: item.entryId,
  }] : []);
  await FreeFireBoxCheckout.collection.updateOne({ _id: checkout._id, "boxRewards.0": { $exists: false } }, {
    $set: { boxRewards, totalBoxes: items.length, openedBoxes, remainingBoxes: items.length - openedBoxes, openingRequests },
  });
  return FreeFireBoxCheckout.findById(checkout._id).orFail();
}

export async function findFreeFireBox(token: string) {
  await prepare();
  const digest = hashToken(token);
  const checkout = await FreeFireBoxCheckout.findOne({ $or: [
    { tokenHash: digest },
    { recoveryHash: digest, recoveryExpiresAt: { $gt: new Date() }, paymentStatus: "PAID", accountId: null },
  ] });
  if (!checkout) throw new FreeFireBoxError("Checkout not found. Use the original browser to resume your purchase.", 404);
  return restoreLegacyBoxes(checkout);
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
        if (!checkout?.reserved || checkout.paidAt || checkout.paymentStatus === "REVIEW" || checkout.expiresAt.getTime() > Date.now()) return;
        const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].campaignKey, campaignId: checkout.campaignId }).session(session);
        const reservations = checkout.boxRewards?.length ? checkout.boxRewards : [checkout.reward, ...(checkout.extraRewards || [])];
        if (campaign) {
          for (const reservation of reservations) {
            const reward = campaign.rewards.find((item) => item.key === reservation.key && item.supplierProductCode === reservation.supplierProductCode);
            if (reward) reward.awardedCount = Math.max(0, reward.awardedCount - 1);
          }
          campaign.entriesIssued = Math.max(0, campaign.entriesIssued - reservations.length);
          await campaign.save({ session });
        }
        checkout.reserved = false;
        checkout.paymentStatus = "EXPIRED";
        await checkout.save({ session });
      });
    } finally { await session.endSession(); }
  }
}

export async function createFreeFireBox(playerId: string, token: string, boxType: FreeFireBoxType = "standard", quantity = 1, accountId?: string) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
    throw new FreeFireBoxError("You may purchase 1 to 10 boxes per order.", 400);
  }
  const checkoutStarted = Date.now();
  await prepare();
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const tokenHash = hashToken(token);
  const [existing, candidates] = await Promise.all([
    FreeFireBoxCheckout.findOne({ tokenHash }),
    expiredReservations(),
  ]);
  let checkout: IFreeFireBoxCheckout | null = existing;
  if (checkout) checkout = await restoreLegacyBoxes(checkout);
  // Only the transaction that inserts the checkout owns the first QR request.
  let created = false;
  if (checkout && checkout.accountId !== accountId) throw new FreeFireBoxError("This checkout belongs to a different customer session.", 403);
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
      created = await session.withTransaction(async () => {
        checkout = await FreeFireBoxCheckout.findOne({ tokenHash }).session(session);
        if (checkout) return false;
        const campaign = await FreeFireDrawCampaign.findOne({ key: config.campaignKey }).session(session);
        const packages = await getFreeFirePackages(session);
        const eligible = campaign?.rewards.filter((reward) => reward.isEnabled && availableInventory(reward) && usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.supplierProductCode))) || [];
        const hasAllEnabled = Boolean(campaign) && eligible.length === campaign!.rewards.length && campaign!.rewards.every((reward) => reward.isEnabled && eligible.some((item) => item.key === reward.key));
        const requiredKeys = config.rewardKeys;
        const hasRequiredRewards = boxType === "standard" || requiredKeys.every((key) => eligible.some((reward) => reward.key === key));
        if (!campaign || campaign.paidBoxEnabled === false || campaign.entriesIssued + quantity > campaign.maxEntries || eligible.length < 2 || !eligible.some(reward => reward.probability > 0) || !hasAllEnabled || !hasRequiredRewards) {
          throw new FreeFireBoxError("The Lucky Box is unavailable until all configured rewards are ready.", 503);
        }
        const boxRewards = [];
        for (let boxIndex = 0; boxIndex < quantity; boxIndex += 1) {
          const candidates = eligible.filter((reward) => availableInventory(reward));
          const selected = chooseFreeFireDrawReward(candidates);
          if (!selected) throw new FreeFireBoxError("Not enough reward inventory for this quantity.", 409);
          const probability = Math.round(selected.probability / candidates.reduce((sum, item) => sum + item.probability, 0) * 10000) / 100;
          selected.awardedCount += 1;
          boxRewards.push({ boxId: crypto.randomUUID(), key: selected.key, label: selected.label, supplierProductCode: selected.supplierProductCode, probability });
        }
        const selected = boxRewards[0];
        campaign.entriesIssued += quantity;
        await campaign.save({ session });
        [checkout] = await FreeFireBoxCheckout.create([{
          qrCreationStatus: "creating",
          tokenHash, boxType, orderNumber: `${boxType === "vip" ? "RIEL-VIP" : boxType === "lite" ? "RIEL-LITE" : "RIEL-FF"}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`, campaignId: campaign.campaignId,
          playerId, playerName: verification.playerName, amount: Math.round(config.price * quantity * 100) / 100, currency: "USD",
          totalBoxes: quantity, openedBoxes: 0, remainingBoxes: quantity, accountId,
          reward: selected,
          boxRewards,
          rewards: eligible.map((item) => ({ key: item.key, label: item.label, image: item.image || packages.find((pkg) => pkg.supplierProductCode === item.supplierProductCode)?.customImage || null, probability: Math.round(item.probability / eligible.reduce((sum, reward) => sum + reward.probability, 0) * 10000) / 100, available: true, inventoryRemaining: null })),
          reserved: true, expiresAt: new Date(Date.now() + RESERVATION_MS), paymentStatus: "PENDING",
        }], { session });
        return true;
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
  if ((checkout.totalBoxes || 1) !== quantity) throw new FreeFireBoxError("This checkout has a different quantity.", 409);
  if (checkout.paymentStatus === "PENDING" && !checkout.qr) {
    if (!checkout.reserved || checkout.expiresAt.getTime() <= Date.now()) throw new FreeFireBoxError("This checkout has expired. Start a new purchase.", 409);
    const claimId = checkout._id;
    const ownsQr = created || (await FreeFireBoxCheckout.updateOne({ _id: checkout._id, qrCreationStatus: "new" }, { $set: { qrCreationStatus: "creating" } })).modifiedCount === 1;
    if (!ownsQr) {
      // A second tab may arrive while the first is still persisting its QR.
      for (let attempt = 0; attempt < 10; attempt++) {
        const pending = await FreeFireBoxCheckout.findById(checkout._id);
        if (pending?.qr) return { checkout: pending, created: false };
        if (pending?.qrCreationStatus !== "creating") break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new FreeFireBoxError("Payment creation is pending review. Keep your receipt and do not pay a second QR.", 503);
    }
    const providerStarted = Date.now();
    const qr = await generateVngZz2Qr({ amount: checkout.amount, currency: "USD", orderNumber: checkout.orderNumber, idempotencyKey: checkout.orderNumber, metadata: { purpose: boxType === "vip" ? "free-fire-vip-box" : "free-fire-lucky-box", playerId } }).catch(async error => {
      await FreeFireBoxCheckout.updateOne({ _id: claimId }, { $set: { qrCreationStatus: "unknown" } });
      throw error;
    });
    const providerFinished = Date.now();
    if (providerFinished - checkoutStarted >= 2000) {
      console.info("[Lucky Draw] Slow QR creation", {
        game: "freeFire",
        preparationMs: Math.round(providerStarted - checkoutStarted),
        providerMs: Math.round(providerFinished - providerStarted),
      });
    }
    if (qr.transactionId.startsWith("SANDBOX-") || qr.transactionId.startsWith("TXN-SANDBOX-") || Math.round(qr.amount * 100) !== Math.round(checkout.amount * 100) || qr.currency !== "USD") throw new FreeFireBoxError("Payment provider returned invalid checkout details.", 503);
    checkout = await FreeFireBoxCheckout.findOneAndUpdate({ _id: checkout._id, transactionId: { $exists: false } }, { $set: { transactionId: qr.transactionId, qr, qrCreationStatus: "ready" } }, { returnDocument: "after" }) || await findFreeFireBox(token);
    const watchOrderNum = checkout.orderNumber;
    try {
      after(async () => { await watchFreeFireBoxUntilSettled(watchOrderNum); });
    } catch {
      if (!qr.transactionId.startsWith("khqrpay-")) {
        void watchFreeFireBoxUntilSettled(watchOrderNum).catch(() => {});
      }
    }
  }
  return { checkout, created };
}

export async function watchFreeFireBoxUntilSettled(orderNumber: string, maxWaitMs = 180_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const interval = Date.now() - started < 30_000 ? 2500 : 5000;
    await new Promise((resolve) => setTimeout(resolve, interval));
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
  let checkout = await restoreLegacyBoxes(initial);
  if (checkout.paidAt || checkout.paymentStatus === "REVIEW") return checkout;
  if (!checkout.transactionId) {
    if (checkout.expiresAt.getTime() <= Date.now()) {
      checkout.paymentStatus = "EXPIRED";
      await checkout.save();
    }
    return checkout;
  }
  const payment = await checkVngZz2Transaction(checkout.transactionId);
  if (!payment) return (await FreeFireBoxCheckout.findById(checkout._id)) || checkout;
  if (!matchesBoxPayment(checkout, payment)) {
    if (payment.isPaid || payment.state === "PAID") throw new FreeFireBoxError("Payment details could not be verified. Keep your receipt and contact support.", 503);
    // Expired/failed providers can still settle late. Keep checking the same
    // transaction; a local timer or network error never proves payment failure.
    if (payment.state === "EXPIRED" || payment.state === "FAILED") {
      const terminalStatus: "EXPIRED" | "FAILED" = payment.state;
      const session = await mongoose.startSession();
      try {
        const failed = await session.withTransaction(async () => {
          const current = await FreeFireBoxCheckout.findById(checkout._id).session(session);
          if (!current || current.paidAt || current.paymentStatus === "REVIEW") return;
          if (current.reserved) {
            const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_BOX_CONFIG[current.boxType || "standard"].campaignKey, campaignId: current.campaignId }).session(session);
            const reservations = current.boxRewards?.length ? current.boxRewards : [current.reward];
            if (campaign) {
              for (const reservation of reservations) {
                const reward = campaign.rewards.find((item) => item.key === reservation.key && item.supplierProductCode === reservation.supplierProductCode);
                if (reward) reward.awardedCount = Math.max(0, reward.awardedCount - 1);
              }
              campaign.entriesIssued = Math.max(0, campaign.entriesIssued - reservations.length);
              await campaign.save({ session });
            }
            current.reserved = false;
          }
          const changed = current.paymentStatus !== terminalStatus;
          current.paymentStatus = terminalStatus;
          await current.save({ session });
          return changed && terminalStatus === "FAILED";
        });
        if (failed) notifyBoxPaymentFailure(checkout, FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].name);
      } finally { await session.endSession(); }
    }
    return (await FreeFireBoxCheckout.findById(checkout._id)) || checkout;
  }
  let newlyPaid = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      checkout = (await FreeFireBoxCheckout.findById(checkout._id).session(session))!;
      newlyPaid = false;
      if (checkout.paidAt || checkout.paymentStatus === "REVIEW") return;
      newlyPaid = true;
      if (!checkout.reserved) {
        const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].campaignKey, campaignId: checkout.campaignId }).session(session);
        const reservations = checkout.boxRewards?.length ? checkout.boxRewards : [checkout.reward];
        const packages = await getFreeFirePackages(session);
        const rewardCounts = new Map<string, number>();
        for (const item of reservations) {
          const key = `${item.key}:${item.supplierProductCode}`;
          rewardCounts.set(key, (rewardCounts.get(key) || 0) + 1);
        }
        const canRestore = Boolean(campaign) && campaign!.entriesIssued + reservations.length <= campaign!.maxEntries && [...rewardCounts].every(([compound, count]) => {
          const [key, productCode] = compound.split(":");
          const reward = campaign!.rewards.find((item) => item.key === key && item.supplierProductCode === productCode);
          return Boolean(reward && (reward.inventoryLimit === 0 || reward.awardedCount + count <= reward.inventoryLimit) && usablePackage(packages.find((pkg) => pkg.supplierProductCode === productCode)));
        });
        if (campaign && canRestore) {
          for (const [compound, count] of rewardCounts) {
            const [key, productCode] = compound.split(":");
            const reward = campaign.rewards.find((item) => item.key === key && item.supplierProductCode === productCode)!;
            reward.awardedCount += count;
          }
          campaign.entriesIssued += reservations.length;
          await campaign.save({ session });
          checkout.reserved = true;
        }
      }
      checkout.paymentStatus = checkout.reserved ? "PAID" : "REVIEW";
      checkout.paidAt = new Date();
      await checkout.save({ session });
      await Payment.updateOne({ paymentId: checkout.orderNumber }, { $setOnInsert: { paymentId: checkout.orderNumber, orderNumber: checkout.orderNumber, gateway: checkout.transactionId?.startsWith("khqrpay-") ? "khqrpay" : "aba_payway_v2", transactionId: checkout.transactionId, amount: checkout.amount, currency: checkout.currency, status: "PAID", paidAt: checkout.paidAt } }, { upsert: true, session });
    });
  } finally { await session.endSession(); }
  const saved = (await FreeFireBoxCheckout.findById(checkout._id)) || checkout;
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
          gameName: FREE_FIRE_BOX_CONFIG[saved.boxType || "standard"].name,
          packageName: rewards.length > 1 ? `${rewards.length} Lucky Boxes` : saved.reward.label,
          playerId: saved.playerId,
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

export async function checkFreeFireBox(token: string) {
  return reconcileFreeFireBoxCheckout(await findFreeFireBox(token));
}

export async function findFreeFireBoxForAccount(orderNumber: string, accountId: string) {
  await prepare();
  const checkout = await FreeFireBoxCheckout.findOne({ orderNumber, accountId });
  if (!checkout) throw new FreeFireBoxError("Order not found for this account.", 404);
  return checkout;
}

export async function checkFreeFireBoxForAccount(orderNumber: string, accountId: string) {
  return reconcileFreeFireBoxCheckout(await findFreeFireBoxForAccount(orderNumber, accountId));
}

export async function listFreeFireBoxesForAccount(accountId: string) {
  await prepare();
  const checkouts = await FreeFireBoxCheckout.find({ accountId }).sort({ createdAt: -1 }).limit(100);
  return Promise.all(checkouts.map(async (checkout) => boxCheckoutResponse(await reconcileFreeFireBoxCheckout(checkout))));
}

async function openedEntries(checkout: IFreeFireBoxCheckout) {
  const ids = checkout.boxRewards?.flatMap(box => box.entryId ? [box.entryId] : []) || [];
  if (!ids.length && checkout.entryId) ids.push(checkout.entryId);
  const entries = ids.length ? await FreeFireDrawEntry.find({ _id: { $in: ids } }) : [];
  const byId = new Map(entries.map(entry => [String(entry._id), serializeBoxEntry(entry)]));
  return ids.map(id => byId.get(id)).filter(Boolean);
}

async function getBoxOpeningHistory(checkout: Pick<IFreeFireBoxCheckout, "orderNumber" | "boxRewards" | "reward" | "entryId">) {
  const boxes = checkout.boxRewards?.length ? checkout.boxRewards : [{ boxId: `legacy-${checkout.orderNumber}`, ...checkout.reward, entryId: checkout.entryId }];
  const ids = boxes.flatMap((box) => box.entryId ? [box.entryId] : []);
  const entries = ids.length ? await FreeFireDrawEntry.find({ _id: { $in: ids } }).select("_id rewardKey rewardLabel deliveryStatus createdAt").lean() : [];
  const byId = new Map(entries.map((entry) => [String(entry._id), entry]));
  return boxes.filter((box) => box.entryId).map((box) => {
    const opening = byId.get(box.entryId!);
    return { boxId: box.boxId, entryId: box.entryId, reward: opening?.rewardLabel || box.label, rewardKey: opening?.rewardKey || box.key, openedAt: opening?.createdAt || null, deliveryStatus: opening?.deliveryStatus || null };
  });
}

export async function boxCheckoutResponse(checkout: IFreeFireBoxCheckout, requestedEntryId?: string) {
  // The legacy entryId points to the first opening, even on multi-box orders.
  const openedIds = checkout.boxRewards?.flatMap(box => box.entryId ? [box.entryId] : []) || [];
  if (requestedEntryId && requestedEntryId !== checkout.entryId && !openedIds.includes(requestedEntryId)) {
    throw new FreeFireBoxError("Receipt not found for this checkout.", 404);
  }
  const entryId = requestedEntryId || openedIds.at(-1) || checkout.entryId;
  let entry: Awaited<ReturnType<typeof refreshFreeFireDrawDelivery>> | null =
    entryId ? await FreeFireDrawEntry.findById(entryId) : null;
  const prevStatus = entry?.deliveryStatus;
  if (entry && (entry.deliveryStatus === "processing" || entry.deliveryStatus === "selected")) {
    // A reload may be the first chance to recover a lost supplier response.
    const refreshed = entry.providerOrderId
      ? await refreshFreeFireDrawDelivery(entry)
      : checkout.paymentStatus === "PAID" && entry.updatedAt && Date.now() - entry.updatedAt.getTime() > 120_000
        ? (await submitFreeFireDrawDelivery(String(entry._id))).entry || entry
        : entry;
    entry = refreshed;
    if (refreshed.deliveryStatus !== prevStatus && ["delivered", "failed", "manual_review"].includes(refreshed.deliveryStatus)) {
      const unitPrice = boxUnitPrice(checkout);
      const profit = await boxProfit(unitPrice, "webbuilder", refreshed.supplierProductCode);
      trackBoxNotification(sendTelegramNotification({
        kind: "ORDER",
        status: refreshed.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
        payload: {
          orderNumber: checkout.orderNumber,
          customerName: checkout.playerName,
          gameName: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].name,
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
      }));
    }
  }
  return {
    success: true, boxType: checkout.boxType || "standard", price: checkout.amount, orderNumber: checkout.orderNumber, playerId: checkout.playerId, playerName: checkout.playerName,
    totalBoxes: checkout.totalBoxes || 1, openedBoxes: checkout.openedBoxes || (checkout.entryId ? 1 : 0), remainingBoxes: checkout.remainingBoxes ?? Math.max(0, (checkout.totalBoxes || 1) - (checkout.openedBoxes || (checkout.entryId ? 1 : 0))),
    entries: await openedEntries(checkout),
    openingHistory: await getBoxOpeningHistory(checkout),
    paymentStatus: checkout.paymentStatus, isPaid: checkout.paymentStatus === "PAID",
    rewards: checkout.rewards,
    notice: checkout.paymentStatus === "REVIEW" ? `Payment received. Contact support with receipt ${checkout.orderNumber} to resolve your membership.` : null,
    payment: checkout.qr ? {
      ...checkout.qr, orderNumber: checkout.orderNumber, amount: checkout.amount, currency: checkout.currency,
      packageName: FREE_FIRE_BOX_CONFIG[checkout.boxType || "standard"].name, gameName: "Free Fire", paymentStatus: checkout.paymentStatus,
      expireInSec: Math.max(1, Math.floor((Math.min(checkout.expiresAt.getTime(), new Date(checkout.createdAt).getTime() + checkout.qr.expireInSec * 1000) - Date.now()) / 1000)),
    } : null,
    entry: entry ? serializeBoxEntry(entry) : null,
  };
}

export function serializeBoxEntry(entry: { _id: unknown; campaignId: string; playerId: string; playerName?: string; rewardKey: string; rewardLabel: string; probability: number; deliveryStatus: string; providerStatus?: string; deliveryError?: string }) {
  return { id: String(entry._id), campaignId: entry.campaignId, playerId: entry.playerId, playerName: entry.playerName, rewardKey: entry.rewardKey, rewardLabel: entry.rewardLabel, probability: entry.probability, deliveryStatus: entry.deliveryStatus, providerStatus: entry.providerStatus || null, deliveryNotice: entry.deliveryError || null };
}

export async function redeemFreeFireBox(token: string, requestId: string = crypto.randomUUID(), accountId?: string, expectedOrderNumber?: string) {
  const checkout = /^[a-f0-9]{64}$/.test(token)
    ? await findFreeFireBox(token)
    : accountId ? await findFreeFireBoxForAccount(token, accountId) : null;
  if (!checkout) throw new FreeFireBoxError("A valid checkout token or authenticated order is required.", 400);
  if (expectedOrderNumber && checkout.orderNumber !== expectedOrderNumber) throw new FreeFireBoxError("Order not found for this checkout.", 404);
  if (checkout.accountId && checkout.accountId !== accountId) throw new FreeFireBoxError("This order belongs to another customer account.", 403);
  await reconcileFreeFireBoxCheckout(checkout);
  return openReservedBox(checkout, requestId);
}

export async function openFreeFireBoxForCustomer(orderNumber: string, remainingBoxes: number) {
  await prepare();
  const checkout = await FreeFireBoxCheckout.findOne({ orderNumber });
  if (!checkout) throw new FreeFireBoxError("Box order not found.", 404);
  const restored = await restoreLegacyBoxes(checkout);
  return openReservedBox(restored, `admin-open-${remainingBoxes}`, remainingBoxes);
}

async function openReservedBox(checkout: IFreeFireBoxCheckout, requestId: string, expectedRemaining?: number) {
  const currentCheckout = await FreeFireBoxCheckout.findById(checkout._id);
  if (!currentCheckout) throw new FreeFireBoxError("Paid box order is unavailable.", 404);
  const paidCheckout = currentCheckout;
  if (paidCheckout.paymentStatus !== "PAID" || !paidCheckout.reserved || !paidCheckout.paidAt) throw new FreeFireBoxError("Payment must be confirmed before opening this box.", 402);
  let entry = null as unknown as IFreeFireDrawEntry;
  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const current = await FreeFireBoxCheckout.findById(checkout._id).session(dbSession);
      if (!current || current.paymentStatus !== "PAID") throw new FreeFireBoxError("Paid box order is unavailable.", 409);
      const previous = current.openingRequests?.find((item) => item.requestId === requestId);
      if (previous) {
        const previousEntry = await FreeFireDrawEntry.findById(previous.entryId).session(dbSession);
        if (!previousEntry) throw new FreeFireBoxError("Opening result is unavailable.", 503);
        entry = previousEntry;
        return;
      }
      const totalBoxes = Math.max(1, current.totalBoxes || 1);
      if (expectedRemaining !== undefined && totalBoxes - (current.openedBoxes || 0) !== expectedRemaining) {
        throw new FreeFireBoxError("The box count changed. Refresh the order before opening another box.", 409);
      }
      if ((current.openedBoxes || 0) >= totalBoxes) {
        if (totalBoxes === 1 && current.entryId) {
          const previousEntry = await FreeFireDrawEntry.findById(current.entryId).session(dbSession);
          if (previousEntry) { entry = previousEntry; return; }
        }
        throw new FreeFireBoxError("No unopened boxes remain in this order.", 409);
      }
      const index = current.openedBoxes || 0;
      const reservation = current.boxRewards?.[index] || { boxId: `legacy-${current.orderNumber}`, ...current.reward };
      const boxId = reservation.boxId || `legacy-${current.orderNumber}`;
      const campaignId = `paid:${current.orderNumber}:${boxId}`;
      const providerReference = boxId.startsWith(current.orderNumber) ? boxId : totalBoxes === 1 ? current.orderNumber : `${current.orderNumber}-${boxId}`;
      entry = await FreeFireDrawEntry.findOneAndUpdate({ providerReference }, { $setOnInsert: {
        campaignId, playerId: current.playerId, playerName: current.playerName,
        rewardKey: reservation.key, rewardLabel: reservation.label,
        supplierProductCode: reservation.supplierProductCode, probability: reservation.probability,
        deliveryStatus: "selected", providerReference,
      } }, { returnDocument: "after", upsert: true, session: dbSession });
      current.openedBoxes = index + 1;
      current.remainingBoxes = Math.max(0, totalBoxes - current.openedBoxes);
      if (current.boxRewards?.[index]) current.boxRewards[index].entryId = String(entry._id);
      current.openingRequests.push({ requestId, boxId, entryId: String(entry._id) });
      if (index === 0) current.entryId = String(entry._id);
      await current.save({ session: dbSession });
    });
  } finally { await dbSession.endSession(); }
  const wasSelected = entry.deliveryStatus === "selected";
  const unitPrice = boxUnitPrice(paidCheckout);
  const profit = await boxProfit(unitPrice, "webbuilder", entry.supplierProductCode);
  const gameName = FREE_FIRE_BOX_CONFIG[paidCheckout.boxType || "standard"].name;
  const delivery = entry.deliveryStatus === "selected" || (entry.deliveryStatus === "processing" && !entry.providerOrderId)
    ? await submitFreeFireDrawDelivery(String(entry._id)) : { entry };
  const finalEntry = delivery.entry || entry;
  if (wasSelected && (finalEntry.deliveryStatus === "delivered" || finalEntry.deliveryStatus === "failed" || finalEntry.deliveryStatus === "manual_review")) {
    trackBoxNotification(sendTelegramNotification({
      kind: "ORDER",
      status: finalEntry.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
      payload: {
        orderNumber: checkout.orderNumber,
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
    }));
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
              orderNumber: checkout.orderNumber,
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
  const savedCheckout = await FreeFireBoxCheckout.findById(paidCheckout._id).lean();
  const totalBoxes = Math.max(1, savedCheckout?.totalBoxes || 1);
  const openedBoxes = savedCheckout?.openedBoxes || (savedCheckout?.entryId ? 1 : 0);
  return { entries: await openedEntries(savedCheckout!), entry: serializeBoxEntry(finalEntry), totalBoxes, openedBoxes, remainingBoxes: Math.max(0, totalBoxes - openedBoxes), openingHistory: await getBoxOpeningHistory(savedCheckout!) };
}
