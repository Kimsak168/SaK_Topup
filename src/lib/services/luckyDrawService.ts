import "server-only";
import crypto from "crypto";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { RewardWallet } from "@/models/RewardWallet";
import { LUCKY_PRIZES, LuckyPrize } from "@/types/luckyDraw";
import { sendTelegramNotification } from "@/lib/services/telegramNotificationService";

export { LUCKY_PRIZES };
export type { LuckyPrize };

function pickWeightedPrize(): { prize: LuckyPrize; index: number } {
  const totalWeight = LUCKY_PRIZES.reduce((sum, p) => sum + p.weight, 0);
  const randomVal = crypto.randomInt(0, totalWeight);
  let cumulative = 0;

  for (let i = 0; i < LUCKY_PRIZES.length; i++) {
    cumulative += LUCKY_PRIZES[i].weight;
    if (randomVal < cumulative) {
      return { prize: LUCKY_PRIZES[i], index: i };
    }
  }

  return { prize: LUCKY_PRIZES[0], index: 0 };
}

function generateVoucherCode(prefix: string): string {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${rand}`;
}

export async function getLuckyDrawStatus(orderNumber: string) {
  await connectDB();
  const order = await Order.findOne({ orderNumber: orderNumber.trim() });
  if (!order) {
    return { success: false, error: "Order not found" };
  }

  const isPaid = String(order.paymentStatus).toUpperCase() === "PAID";
  const hasSpun = Boolean(order.luckyDraw?.spun);

  const identifier = order.customerContact || order.playerId || order.orderNumber;
  const wallet = await RewardWallet.findOne({ identifier });

  return {
    success: true,
    orderNumber: order.orderNumber,
    isPaid,
    eligible: isPaid && !hasSpun,
    hasSpun,
    prize: order.luckyDraw?.prize || null,
    customerPoints: wallet?.points || 0,
    prizes: LUCKY_PRIZES.map(({ id, name, label, icon, color }) => ({ id, name, label, icon, color })),
  };
}

export async function spinOrderLuckyDraw(orderNumber: string) {
  await connectDB();
  const order = await Order.findOne({ orderNumber: orderNumber.trim() });

  if (!order) {
    return { success: false, error: "Order not found." };
  }

  const isPaid = String(order.paymentStatus).toUpperCase() === "PAID";
  if (!isPaid) {
    return { success: false, error: "Only confirmed paid orders are eligible for the Lucky Draw." };
  }

  if (order.luckyDraw?.spun) {
    return {
      success: false,
      error: "This order has already been spun.",
      prize: order.luckyDraw.prize,
      alreadySpun: true,
    };
  }

  // 1. Pick prize by cryptographic weighted random
  const { prize, index } = pickWeightedPrize();

  // 2. Generate voucher code if applicable
  let code: string | undefined;
  if (prize.id === "ff-weekly") {
    code = generateVoucherCode("FF-WEEKLY");
  } else if (prize.id === "mlbb-weekly") {
    code = generateVoucherCode("MLBB-WEEKLY");
  } else if (prize.type === "discount") {
    code = generateVoucherCode("SAVE");
  } else if (prize.type === "diamonds") {
    code = generateVoucherCode("DIA");
  } else if (prize.type === "pass") {
    code = generateVoucherCode("PASS");
  }

  const wonPrize = {
    id: prize.id,
    name: prize.name,
    label: prize.label,
    icon: prize.icon,
    type: prize.type,
    value: prize.value,
    code,
    description: prize.description,
  };

  // Commit the spin and wallet credit together. A concurrent retry loses the claim.
  const credit = await Order.db.transaction(async session => {
    const claimed = await Order.updateOne(
      { _id: order._id, paymentStatus: order.paymentStatus, "luckyDraw.spun": { $ne: true } },
      { $set: { luckyDraw: { eligible: true, spun: true, spunAt: new Date(), prize: wonPrize } } },
      { session },
    );
    if (!claimed.modifiedCount) return null;

    // 4. Update customer RewardWallet
    const identifier = order.customerContact || order.playerId || order.orderNumber;
    let wallet = await RewardWallet.findOne({ identifier }).session(session);
    if (!wallet) {
      wallet = new RewardWallet({ identifier, points: 0, totalPointsEarned: 0 });
    }

    // Calculate order bonus points (10 pts per $1 spent)
    const orderEarnedPoints = Math.max(1, Math.floor((order.amount || 0) * 10));
    const spinEarnedPoints = prize.type === "points" ? prize.value : 0;
    const totalNewPoints = orderEarnedPoints + spinEarnedPoints;

    wallet.points += totalNewPoints;
    wallet.totalPointsEarned += totalNewPoints;

    wallet.transactions.push({
      type: "EARN_ORDER",
      points: orderEarnedPoints,
      orderNumber: order.orderNumber,
      description: `Order ${order.orderNumber} top-up reward ($${(order.amount || 0).toFixed(2)})`,
      createdAt: new Date(),
    });

    if (spinEarnedPoints > 0) {
      wallet.transactions.push({
        type: "EARN_LUCKY_DRAW",
        points: spinEarnedPoints,
        orderNumber: order.orderNumber,
        description: `Lucky Spin prize: ${prize.label}`,
        createdAt: new Date(),
      });
    }

    if (code) {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30); // 30 days validity
      wallet.vouchers.push({
        code,
        title: prize.label,
        type: prize.type as "discount" | "diamonds" | "views" | "pass",
        value: prize.value,
        minSpend: prize.type === "discount" ? 0.50 : 0,
        isUsed: false,
        orderNumber: order.orderNumber,
        expiresAt,
        createdAt: new Date(),
      });
    }

    await wallet.save({ session });
    return { points: wallet.points, orderEarnedPoints };
  });
  if (!credit) {
    const saved = await Order.findById(order._id).select("luckyDraw");
    return { success: false, error: "Order is no longer eligible.", alreadySpun: Boolean(saved?.luckyDraw?.spun), prize: saved?.luckyDraw?.prize };
  }

  await sendTelegramNotification({
    kind: "ORDER",
    status: "SUCCESS",
    payload: {
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      gameName: `${order.gameName || "Order"} — Lucky Draw Spin`,
      packageName: code ? `${wonPrize.label} (${code})` : wonPrize.label,
      playerId: order.playerId || order.customerContact || "-",
      serverId: order.serverId || undefined,
      amount: order.amount || 0,
      currency: order.currency || "USD",
      paymentMethod: order.paymentMethod,
      paymentGateway: order.paymentGateway,
      supplier: "lucky-draw",
      occurredAt: new Date(),
    },
  }).catch(() => {});

  return {
    success: true,
    prize: wonPrize,
    sliceIndex: index,
    customerPoints: credit.points,
    orderPointsEarned: credit.orderEarnedPoints,
    code,
  };
}
