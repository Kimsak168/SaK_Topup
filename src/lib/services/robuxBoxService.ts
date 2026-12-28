import { notifyBoxPaymentFailure } from "./boxNotifications";
import "server-only";
import crypto from "crypto";
import mongoose, { type ClientSession } from "mongoose";
import { after } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { RobuxBoxCheckout, type IRobuxBoxCheckout } from "@/models/RobuxBoxCheckout";
import { RobuxDrawCampaign, type IRobuxDrawReward } from "@/models/RobuxDrawCampaign";
import { RobuxDrawEntry, type IRobuxDrawEntry } from "@/models/RobuxDrawEntry";
import { Payment } from "@/models/Payment";
import { GamePackage } from "@/models/GamePackage";
import {
  ROBUX_BOX_CONFIG,
  ROBUX_BOX_REWARD_LABELS,
  ROBUX_REWARD_SKUS,
  type RobuxBoxType,
  type RobuxRewardKey,
} from "@/lib/robuxBoxConfig";
import {
  checkVngZz2Transaction,
  generateVngZz2Qr,
  isVngZz2Configured,
  type CheckTransactionResult,
} from "./vngzzPayWayService";
import {
  checkVngzzOrder,
  checkVngzzPlayer,
  createVngzzOrder,
  isVngzzGameConfigured,
} from "@/lib/suppliers/vngzz2";
import { sendTelegramNotification } from "./telegramNotificationService";
import { buildVerifyCacheKey, getCachedVerifyResult, setCachedVerifyResult } from "./playerVerifyCache";

const RESERVATION_MS = 10 * 60_000;

export class RobuxBoxError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function normalizeCheckoutToken(value: unknown): string | null {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function availableInventory(reward: Pick<IRobuxDrawReward, "inventoryLimit" | "awardedCount">) {
  return !reward.inventoryLimit || reward.inventoryLimit <= 0 || reward.awardedCount < reward.inventoryLimit;
}

function usablePackage(pkg?: { isActive?: boolean; supplierAvailable?: boolean; stockStatus?: string } | null) {
  if (!pkg) return true; // VngZz2 robux_send SKUs are fixed supplier codes
  return pkg.isActive !== false && pkg.supplierAvailable !== false && pkg.stockStatus !== "out_of_stock";
}

function chooseRobuxReward(eligible: IRobuxDrawReward[]): IRobuxDrawReward | null {
  const positive = eligible.filter((r) => r.probability > 0);
  if (!positive.length) return null;
  const scale = 10_000;
  const weights = positive.map((r) => Math.max(1, Math.round(r.probability * scale)));
  const total = weights.reduce((a, b) => a + b, 0);
  const pick = crypto.randomInt(0, total);
  let acc = 0;
  for (let i = 0; i < positive.length; i++) {
    acc += weights[i];
    if (pick < acc) return positive[i];
  }
  return positive[0];
}

async function calculateBoxProfit(amount: number, supplierProductCode: string): Promise<number | undefined> {
  const pkg = await GamePackage.findOne({ supplier: "vngzz2", supplierProductCode })
    .select("buyingPrice")
    .lean()
    .catch(() => null);
  if (typeof pkg?.buyingPrice !== "number" || !Number.isFinite(pkg.buyingPrice)) return undefined;
  return Math.round((amount - pkg.buyingPrice) * 100) / 100;
}

let indexes: Promise<unknown> | undefined;
async function prepare() {
  await connectDB();
  indexes ??= Promise.all([
    RobuxBoxCheckout.collection.createIndex({ tokenHash: 1 }, { unique: true }),
    RobuxBoxCheckout.collection.createIndex({ orderNumber: 1 }, { unique: true }),
    RobuxBoxCheckout.collection.createIndex({ transactionId: 1 }, { unique: true, sparse: true }),
    RobuxBoxCheckout.collection.createIndex({ paymentStatus: 1, reserved: 1, expiresAt: 1 }),
  ]).catch((error) => {
    indexes = undefined;
    throw error;
  });
  await indexes;
}

export async function getRobuxPackages(session?: ClientSession) {
  const query = GamePackage.find({
    supplier: "vngzz2",
    $or: [{ gameSlug: "robux-send" }, { gameCode: "robux_send" }],
  }).select("supplierProductCode name buyingPrice sellingPrice isActive supplierAvailable stockStatus customImage");
  if (session) query.session(session);
  return query.lean();
}

export async function ensureRobuxDrawCampaign(boxType: RobuxBoxType = "standard") {
  await connectDB();
  const cfg = ROBUX_BOX_CONFIG[boxType];
  let campaign = await RobuxDrawCampaign.findOne({ key: cfg.campaignKey });
  if (!campaign) {
    const defaultRewards: IRobuxDrawReward[] = cfg.rewardKeys.map((key, idx) => ({
      key,
      label: ROBUX_BOX_REWARD_LABELS[key as RobuxRewardKey],
      supplierProductCode: ROBUX_REWARD_SKUS[key as RobuxRewardKey],
      probability: idx === 0 ? 100 : 0,
      inventoryLimit: null,
      awardedCount: 0,
      isEnabled: true,
      image: "/images/roblox-official.webp",
    }));
    campaign = await RobuxDrawCampaign.findOneAndUpdate(
      { key: cfg.campaignKey },
      {
        $setOnInsert: {
          key: cfg.campaignKey,
          campaignId: cfg.campaignId,
          paidBoxEnabled: true,
          maxEntries: 10000,
          entriesIssued: 0,
          rewards: defaultRewards,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
  }
  return campaign!;
}

async function releaseExpiredReservations() {
  const stale = await RobuxBoxCheckout.find({
    reserved: true,
    paymentStatus: { $in: ["PENDING", "FAILED", "EXPIRED"] },
    expiresAt: { $lte: new Date() },
  })
    .limit(25)
    .select("_id");

  for (const candidate of stale) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const checkout = await RobuxBoxCheckout.findById(candidate._id).session(session);
        if (!checkout?.reserved || checkout.paidAt || checkout.expiresAt.getTime() > Date.now()) return;
        const campaign = await RobuxDrawCampaign.findOne({
          key: ROBUX_BOX_CONFIG[checkout.boxType || "standard"].campaignKey,
          campaignId: checkout.campaignId,
        }).session(session);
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
    } finally {
      await session.endSession();
    }
  }
}

export async function getRobuxBoxPublicState(boxType: RobuxBoxType = "standard") {
  await prepare();
  await releaseExpiredReservations();
  const config = ROBUX_BOX_CONFIG[boxType];
  const campaign = await ensureRobuxDrawCampaign(boxType);
  const packages = await getRobuxPackages();

  const totalWeight = campaign.rewards
    .filter((r) => r.isEnabled && availableInventory(r))
    .reduce((sum, r) => sum + r.probability, 0);

  const rewards = config.rewardKeys.map((key) => {
    const item = campaign.rewards.find((r) => r.key === key);
    const pkg = item ? packages.find((p) => p.supplierProductCode === item.supplierProductCode) : null;
    const available = Boolean(item && item.isEnabled && availableInventory(item) && usablePackage(pkg));
    const probability =
      item && available && totalWeight > 0
        ? Math.round((item.probability / totalWeight) * 10000) / 100
        : item?.probability ?? 0;
    return {
      key,
      label: item?.label || ROBUX_BOX_REWARD_LABELS[key as RobuxRewardKey],
      image: item?.image || pkg?.customImage || "/images/roblox-official.webp",
      probability,
      available,
      inventoryRemaining:
        item && item.inventoryLimit && item.inventoryLimit > 0 ? Math.max(0, item.inventoryLimit - item.awardedCount) : null,
    };
  });

  const entriesRemaining = Math.max(0, campaign.maxEntries - campaign.entriesIssued);
  const allRewardsReady =
    campaign.rewards.some((r) => r.isEnabled && r.probability > 0) &&
    config.rewardKeys.every(
      (key) =>
        campaign.rewards.some((r) => r.key === key && r.isEnabled && r.probability >= 0) &&
        rewards.some((r) => r.key === key && r.available)
    );

  const notice =
    campaign.paidBoxEnabled === false
      ? "The Lucky Box is currently paused."
      : !isVngZz2Configured()
        ? "ABA KHQR payments are temporarily unavailable."
        : !isVngzzGameConfigured()
          ? "Robux delivery is temporarily unavailable."
          : entriesRemaining <= 0
            ? "The Lucky Box has reached its entry limit."
            : !allRewardsReady
              ? "The Lucky Box is unavailable until all four rewards are ready."
              : null;

  return {
    campaignId: campaign.campaignId,
    boxType,
    isOpen: notice === null,
    notice,
    price: config.price,
    currency: "USD",
    maxEntries: campaign.maxEntries,
    entriesRemaining,
    rewards,
  };
}

export async function findRobuxBox(token: string) {
  await prepare();
  const checkout = await RobuxBoxCheckout.findOne({ tokenHash: hashToken(token) });
  if (!checkout) {
    throw new RobuxBoxError("Checkout not found. Use the original browser to resume your purchase.", 404);
  }
  return checkout;
}

export async function createRobuxBox(playerId: string, token: string, boxType: RobuxBoxType = "standard", quantity = 1) {
  await prepare();
  const config = ROBUX_BOX_CONFIG[boxType];
  const tokenHash = hashToken(token);
  let checkout = await RobuxBoxCheckout.findOne({ tokenHash });
  const created = !checkout;

  if (checkout && checkout.playerId.toLowerCase() !== playerId.toLowerCase()) {
    throw new RobuxBoxError("This checkout belongs to another Roblox Username.", 409);
  }
  if (checkout && (checkout.boxType || "standard") !== boxType) {
    throw new RobuxBoxError("This checkout belongs to another box type.", 409);
  }

  if (!checkout) {
    if (!isVngZz2Configured()) throw new RobuxBoxError("ABA KHQR is temporarily unavailable.", 503);

    const verifyRoblox = async () => {
      const cacheKeys = [
        buildVerifyCacheKey("vngzz2", "robux_send", playerId),
        buildVerifyCacheKey("vngzz2", "robux-send", playerId),
      ];
      for (const key of cacheKeys) {
        const hit = getCachedVerifyResult<{ success: true; playerName?: string }>(key);
        if (hit?.success) {
          return { valid: true as const, username: hit.playerName || playerId, message: undefined as string | undefined };
        }
      }
      const res = await checkVngzzPlayer("robux_send", playerId);
      if (res.valid) {
        setCachedVerifyResult(cacheKeys[0], { success: true, playerName: res.username || playerId });
      }
      return res;
    };

    const [, , check] = await Promise.all([
      ensureRobuxDrawCampaign(boxType),
      releaseExpiredReservations(),
      verifyRoblox(),
    ]);
    if (!check.valid) {
      throw new RobuxBoxError(check.message || "Roblox account could not be verified.", 400);
    }
    const verifiedName = check.username || playerId;

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        checkout = await RobuxBoxCheckout.findOne({ tokenHash }).session(session);
        if (checkout) return;
        const campaign = await RobuxDrawCampaign.findOne({ key: config.campaignKey }).session(session);
        const packages = await getRobuxPackages(session);
        const eligible =
          campaign?.rewards.filter(
            (reward) =>
              reward.isEnabled &&
              availableInventory(reward) &&
              usablePackage(packages.find((pkg) => pkg.supplierProductCode === reward.supplierProductCode))
          ) || [];
        if (
          !campaign ||
          campaign.paidBoxEnabled === false ||
          campaign.entriesIssued + quantity > campaign.maxEntries ||
          !eligible.some((r) => r.probability > 0) ||
          !config.rewardKeys.every((key) => eligible.some((r) => r.key === key))
        ) {
          throw new RobuxBoxError("The Lucky Box is unavailable until all four rewards are ready.", 503);
        }
        const totalW = eligible.reduce((sum, item) => sum + item.probability, 0);
        const [reward, ...extraRewards] = Array.from({ length: quantity }, () => {
          if (!eligible.every(availableInventory)) {
            throw new RobuxBoxError("Insufficient inventory. Try fewer boxes.", 409);
          }
          const selected = chooseRobuxReward(eligible)!;
          selected.awardedCount += 1;
          campaign.entriesIssued += 1;
          return {
            key: selected.key, label: selected.label, supplierProductCode: selected.supplierProductCode,
            probability: Math.round(selected.probability / totalW * 10000) / 100,
          };
        });
        await campaign.save({ session });

        [checkout] = await RobuxBoxCheckout.create(
          [
            {
              tokenHash,
              boxType,
              orderNumber: `${boxType === "vip" ? "RBXVIP" : "RBXBOX"}-${crypto.randomUUID()}`,
              campaignId: campaign.campaignId,
              playerId,
              playerName: verifiedName,
              amount: Math.round(config.price * 100) * quantity / 100,
              currency: "USD",
              reward, extraRewards,
              rewards: eligible.map((item) => ({
                key: item.key,
                label: item.label,
                image:
                  item.image ||
                  packages.find((pkg) => pkg.supplierProductCode === item.supplierProductCode)?.customImage ||
                  "/images/roblox-official.webp",
                probability: Math.round((item.probability / totalW) * 10000) / 100,
                available: true,
                inventoryRemaining: null,
              })),
              reserved: true,
              expiresAt: new Date(Date.now() + RESERVATION_MS),
              paymentStatus: "PENDING",
            },
          ],
          { session }
        );
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      checkout = await RobuxBoxCheckout.findOne({ tokenHash });
      if (!checkout) throw error;
    } finally {
      await session.endSession();
    }
  }

  if (!checkout) throw new RobuxBoxError("Unable to create checkout.", 503);
  if (quantity !== 1 + checkout.extraRewards.length) throw new RobuxBoxError("Checkout quantity cannot change.", 409);
  if (checkout.paymentStatus === "PENDING" && !checkout.qr) {
    if (!checkout.reserved || checkout.expiresAt.getTime() <= Date.now()) {
      throw new RobuxBoxError("This checkout has expired. Start a new purchase.", 409);
    }
    const qr = await generateVngZz2Qr({
      amount: checkout.amount,
      currency: "USD",
      orderNumber: checkout.orderNumber,
      idempotencyKey: checkout.orderNumber,
      metadata: {
        purpose: boxType === "vip" ? "robux-vip-box" : "robux-lucky-box",
        playerId,
      },
    });
    if (
      qr.transactionId.startsWith("SANDBOX-") ||
      qr.transactionId.startsWith("TXN-SANDBOX-") ||
      Math.round(qr.amount * 100) !== Math.round(checkout.amount * 100) ||
      qr.currency !== "USD"
    ) {
      throw new RobuxBoxError("Payment provider returned invalid checkout details.", 503);
    }
    checkout =
      (await RobuxBoxCheckout.findOneAndUpdate(
        { _id: checkout._id, transactionId: { $exists: false } },
        { $set: { transactionId: qr.transactionId, qr, qrCreationStatus: "ready" } },
        { returnDocument: "after" }
      )) || (await findRobuxBox(token));
    const watchOrderNum = checkout.orderNumber;
    try {
      after(async () => { await watchRobuxBoxUntilSettled(watchOrderNum); });
    } catch {
      void watchRobuxBoxUntilSettled(watchOrderNum).catch(() => {});
    }
  }
  return { checkout, created };
}

export async function watchRobuxBoxUntilSettled(orderNumber: string, maxWaitMs = 180_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const interval = Date.now() - started < 30_000 ? 3000 : 15_000;
    await new Promise((resolve) => setTimeout(resolve, interval));
    try {
      await prepare();
      const doc = await RobuxBoxCheckout.findOne({ orderNumber });
      if (!doc || doc.paidAt || doc.paymentStatus === "FAILED") return;
      const updated = await reconcileRobuxBoxCheckout(doc);
      if (updated.paidAt || updated.paymentStatus === "FAILED") return;
    } catch {
      // Transient provider inquiry error; retry on next tick
    }
  }
}

export function matchesRobuxBoxPayment(
  checkout: Pick<IRobuxBoxCheckout, "transactionId" | "amount" | "currency">,
  payment: CheckTransactionResult
) {
  return (
    payment.success &&
    payment.isPaid === true &&
    payment.state === "PAID" &&
    payment.transactionId === checkout.transactionId &&
    Number.isFinite(payment.amount) &&
    Math.round(payment.amount * 100) === Math.round(checkout.amount * 100) &&
    payment.currency === checkout.currency
  );
}

export async function reconcileRobuxBoxCheckout(initial: IRobuxBoxCheckout): Promise<IRobuxBoxCheckout> {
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
  if (!matchesRobuxBoxPayment(checkout, payment)) {
    if (payment.isPaid || payment.state === "PAID") {
      throw new RobuxBoxError("Payment details could not be verified. Keep your receipt and contact support.", 503);
    }
    if (payment.state === "EXPIRED" || payment.state === "FAILED") {
      const transition = await RobuxBoxCheckout.updateOne(
        { _id: checkout._id, paidAt: { $exists: false } },
        { $set: { paymentStatus: payment.state } }
      );
      if (transition.modifiedCount && payment.state === "FAILED") notifyBoxPaymentFailure(checkout, ROBUX_BOX_CONFIG[checkout.boxType || "standard"].name);
    }
    return (await RobuxBoxCheckout.findById(checkout._id)) || checkout;
  }

  let newlyPaid = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      checkout = (await RobuxBoxCheckout.findById(checkout._id).session(session))!;
      if (checkout.paidAt) return;
      newlyPaid = true;
      if (!checkout.reserved) {
        const campaign = await RobuxDrawCampaign.findOne({
          key: ROBUX_BOX_CONFIG[checkout.boxType || "standard"].campaignKey,
          campaignId: checkout.campaignId,
        }).session(session);
        const packages = await getRobuxPackages(session);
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
      await Payment.updateOne(
        { paymentId: checkout.orderNumber },
        {
          $setOnInsert: {
            paymentId: checkout.orderNumber,
            orderNumber: checkout.orderNumber,
            gateway: "aba_payway_v2",
            transactionId: checkout.transactionId,
            amount: checkout.amount,
            currency: checkout.currency,
            status: "PAID",
            paidAt: checkout.paidAt,
          },
        },
        { upsert: true, session }
      );
    });
  } finally {
    await session.endSession();
  }

  const saved = (await RobuxBoxCheckout.findById(checkout._id)) || checkout;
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
        gameName: ROBUX_BOX_CONFIG[saved.boxType || "standard"].name,
        packageName: items.map(item => item.label).join(", "),
        playerId: saved.playerId,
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

export async function checkRobuxBox(token: string) {
  return reconcileRobuxBoxCheckout(await findRobuxBox(token));
}

export async function submitRobuxDrawDelivery(
  entryId: string,
  retryFailed = false
): Promise<{ success: boolean; entry: IRobuxDrawEntry; error?: string }> {
  const claimStatuses = retryFailed ? (["selected", "failed"] as const) : (["selected"] as const);
  const claimed = await RobuxDrawEntry.findOneAndUpdate(
    { _id: entryId, deliveryStatus: { $in: [...claimStatuses] } },
    { $set: { deliveryStatus: "processing", deliveryError: "" } },
    { returnDocument: "after" }
  );
  const entry: IRobuxDrawEntry | null = claimed || (await RobuxDrawEntry.findById(entryId));
  if (!entry) throw new RobuxBoxError("Draw entry not found.", 404);
  if (!claimed && entry.providerOrderId) {
    return { success: entry.deliveryStatus !== "failed", entry, error: entry.deliveryError || undefined };
  }

  try {
    const result = await createVngzzOrder({
      gameCode: "robux_send",
      productCode: entry.supplierProductCode,
      playerId: entry.playerId,
      reference: entry.providerReference,
    });
    const status =
      result.status === "completed"
        ? "delivered"
        : result.status === "failed"
          ? "failed"
          : "processing";
    const updated = await RobuxDrawEntry.findByIdAndUpdate(
      entry._id,
      {
        $set: {
          deliveryStatus: status,
          providerOrderId: result.id,
          providerStatus: result.supplierStatus,
          ...(status === "delivered" ? { deliveredAt: new Date() } : {}),
          ...(status === "failed" ? { deliveryError: result.message } : {}),
        },
      },
      { returnDocument: "after" }
    );
    const finalEntry: IRobuxDrawEntry = updated || entry;
    return {
      success: status !== "failed",
      entry: finalEntry,
      ...(status === "failed" ? { error: result.message } : {}),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Robux delivery request failed.";
    const updated = await RobuxDrawEntry.findByIdAndUpdate(
      entry._id,
      { $set: { deliveryStatus: "failed", deliveryError: msg } },
      { returnDocument: "after" }
    );
    return { success: false, entry: updated || entry, error: msg };
  }
}

export async function refreshRobuxDrawDelivery(entry: IRobuxDrawEntry): Promise<IRobuxDrawEntry> {
  if (entry.deliveryStatus !== "processing") return entry;
  try {
    const check = await checkVngzzOrder(entry.providerReference);
    if (check.status === "completed") {
      return (
        (await RobuxDrawEntry.findByIdAndUpdate(
          entry._id,
          {
            $set: {
              deliveryStatus: "delivered",
              providerOrderId: check.id,
              providerStatus: check.supplierStatus,
              deliveredAt: new Date(),
            },
          },
          { returnDocument: "after" }
        )) || entry
      );
    }
    if (check.status === "failed") {
      return (
        (await RobuxDrawEntry.findByIdAndUpdate(
          entry._id,
          {
            $set: {
              deliveryStatus: "failed",
              providerStatus: check.supplierStatus,
              deliveryError: check.message,
            },
          },
          { returnDocument: "after" }
        )) || entry
      );
    }
  } catch {
    // Keep processing during transient upstream delays
  }
  return entry;
}

export function serializeRobuxBoxEntry(entry: {
  _id: unknown;
  campaignId: string;
  playerId: string;
  playerName?: string;
  rewardKey: string;
  rewardLabel: string;
  probability: number;
  deliveryStatus: string;
  providerStatus?: string;
  deliveryError?: string;
}) {
  return {
    id: String(entry._id),
    campaignId: entry.campaignId,
    playerId: entry.playerId,
    playerName: entry.playerName,
    rewardKey: entry.rewardKey,
    rewardLabel: entry.rewardLabel,
    probability: entry.probability,
    deliveryStatus: entry.deliveryStatus,
    providerStatus: entry.providerStatus || null,
    deliveryNotice: entry.deliveryError || null,
  };
}

export async function robuxBoxCheckoutResponse(checkout: IRobuxBoxCheckout) {
  let entry: IRobuxDrawEntry | null = checkout.entryId ? await RobuxDrawEntry.findById(checkout.entryId) : null;
  const prevStatus = entry?.deliveryStatus;
  if (entry && entry.deliveryStatus === "processing") {
    const refreshed = await refreshRobuxDrawDelivery(entry);
    entry = refreshed;
    if (refreshed.deliveryStatus !== prevStatus && ["delivered", "failed"].includes(refreshed.deliveryStatus)) {
      const profit = await calculateBoxProfit(checkout.amount / (1 + checkout.extraRewards.length), refreshed.supplierProductCode);
      await sendTelegramNotification({
        kind: "ORDER",
        status: refreshed.deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
        payload: {
          orderNumber: checkout.orderNumber,
          customerName: checkout.playerName,
          gameName: ROBUX_BOX_CONFIG[checkout.boxType || "standard"].name,
          packageName: refreshed.rewardLabel,
          playerId: checkout.playerId,
          amount: checkout.amount / (1 + checkout.extraRewards.length),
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
    }
  }

  const entries = entry ? [serializeRobuxBoxEntry(entry)] : [];
  if (entry && checkout.extraRewards.length) {
    const others = await RobuxDrawEntry.find({ providerReference: { $in: checkout.extraRewards.map((_, i) => boxReference(checkout.orderNumber, i + 1)) } }).sort({ providerReference: 1 });
    for (const other of others) {
      entries.push(serializeRobuxBoxEntry(other.deliveryStatus === "processing" ? await refreshRobuxDrawDelivery(other) : other));
    }
  }
  return {
    success: true,
    boxType: checkout.boxType || "standard",
    price: checkout.amount,
    orderNumber: checkout.orderNumber,
    playerId: checkout.playerId,
    playerName: checkout.playerName,
    paymentStatus: checkout.paymentStatus,
    isPaid: checkout.paymentStatus === "PAID",
    rewards: checkout.rewards,
    notice:
      checkout.paymentStatus === "REVIEW"
        ? `Payment received. Contact support with receipt ${checkout.orderNumber} to resolve your Robux.`
        : null,
    payment: checkout.qr
      ? {
          ...checkout.qr,
          orderNumber: checkout.orderNumber,
          amount: checkout.amount,
          currency: checkout.currency,
          packageName: ROBUX_BOX_CONFIG[checkout.boxType || "standard"].name,
          gameName: "Robux Send",
          paymentStatus: checkout.paymentStatus,
          expireInSec: Math.max(
            1,
            Math.floor(
              (Math.min(
                checkout.expiresAt.getTime(),
                new Date(checkout.createdAt).getTime() + checkout.qr.expireInSec * 1000
              ) -
                Date.now()) /
                1000
            )
          ),
        }
      : null,
    entry: entries[0] ?? null, entries, quantity: 1 + checkout.extraRewards.length,
  };
}

export async function redeemRobuxBox(token: string, boxIndex: unknown = 0) {
  const checkout = await checkRobuxBox(token);
  if (checkout.paymentStatus !== "PAID" || !checkout.reserved || !checkout.paidAt) {
    throw new RobuxBoxError("Payment must be confirmed before opening this box.", 402);
  }
  const items = [checkout.reward, ...checkout.extraRewards];
  if (typeof boxIndex !== "number" || !Number.isInteger(boxIndex) || boxIndex < 0 || boxIndex >= items.length) {
    throw new RobuxBoxError("Invalid box index.", 400);
  }
  const previous = boxIndex ? await RobuxDrawEntry.find({
    playerId: checkout.playerId,
    providerReference: { $in: items.slice(0, boxIndex).map((_, i) => boxReference(checkout.orderNumber, i)) },
  }).sort({ providerReference: 1 }) : [];
  if (previous.length !== boxIndex || (boxIndex > 0 && !checkout.entryId)) {
    throw new RobuxBoxError("Open the previous box first.", 409);
  }
  const entry = await deliverBox(checkout, items[boxIndex], boxReference(checkout.orderNumber, boxIndex), Math.round(checkout.amount * 100 / items.length) / 100);
  if (boxIndex === 0) {
    await RobuxBoxCheckout.updateOne({ _id: checkout._id }, { $set: { entryId: entry.id } });
  }
  return [...previous.map(item => serializeRobuxBoxEntry(item)), entry];
}

function boxReference(orderNumber: string, index: number) {
  return index ? `${orderNumber}-${index + 1}` : orderNumber;
}

async function deliverBox(checkout: IRobuxBoxCheckout, reward: IRobuxBoxCheckout["reward"], reference: string, unitPrice: number) {
  const campaignId = `paid:${reference}`;
  const entry = await RobuxDrawEntry.findOneAndUpdate(
    { campaignId, playerId: checkout.playerId },
    {
      $setOnInsert: {
        campaignId,
        playerId: checkout.playerId,
        playerName: checkout.playerName,
        rewardKey: reward.key,
        rewardLabel: reward.label,
        supplierProductCode: reward.supplierProductCode,
        probability: reward.probability,
        deliveryStatus: "selected",
        providerReference: reference,
      },
    },
    { returnDocument: "after", upsert: true }
  );
  const wasSelected = entry.deliveryStatus === "selected";
  const profit = await calculateBoxProfit(unitPrice, entry.supplierProductCode);
  const gameName = ROBUX_BOX_CONFIG[checkout.boxType || "standard"].name;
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
        supplier: "vngzz2",
        transactionId: checkout.transactionId,
        occurredAt: new Date(),
      },
    }).catch(() => {});
  }
  const delivery = wasSelected ? await submitRobuxDrawDelivery(String(entry._id)) : { entry };
  const finalEntry = delivery.entry || entry;
  if (wasSelected && (finalEntry.deliveryStatus === "delivered" || finalEntry.deliveryStatus === "failed")) {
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
        const latest = await RobuxDrawEntry.findById(entryId);
        if (!latest || latest.deliveryStatus !== "processing") return;
        const refreshed = await refreshRobuxDrawDelivery(latest);
        if (refreshed.deliveryStatus === "delivered" || refreshed.deliveryStatus === "failed") {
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
    try {
      after(watchDelivery);
    } catch {
      // Non-request context fallback
    }
  }

  return serializeRobuxBoxEntry(finalEntry);
}
