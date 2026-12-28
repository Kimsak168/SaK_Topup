import "server-only";
import { connectDB } from "@/lib/mongodb";
import { FreeFireBoxCheckout, type IFreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";
import { MlbbBoxCheckout, type IMlbbBoxCheckout } from "@/models/MlbbBoxCheckout";
import { MagicChessBoxCheckout, type IMagicChessBoxCheckout } from "@/models/MagicChessBoxCheckout";
import { RobuxBoxCheckout, type IRobuxBoxCheckout } from "@/models/RobuxBoxCheckout";
import { reconcileFreeFireBoxCheckout } from "./freeFireBoxService";
import { reconcileMlbbBoxCheckout } from "./mlbbBoxService";
import { reconcileMagicChessBoxCheckout } from "./magicChessBoxService";
import { reconcileRobuxBoxCheckout } from "./robuxBoxService";

export interface ReconciledBoxResult {
  orderNumber: string;
  paymentStatus: string;
  isPaid: boolean;
}

export async function reconcileAnyBoxByRef(ref: {
  orderNumber?: string;
  transactionId?: string;
}): Promise<ReconciledBoxResult | null> {
  const orderNumber = ref.orderNumber?.trim() || "";
  const transactionId = ref.transactionId?.trim() || "";
  const clauses: Array<Record<string, string>> = [];
  if (transactionId) clauses.push({ transactionId });
  if (orderNumber) clauses.push({ orderNumber });
  if (clauses.length === 0) return null;

  await connectDB();
  const query = clauses.length === 1 ? clauses[0] : { $or: clauses };

  const ff = await FreeFireBoxCheckout.findOne(query);
  if (ff) {
    const saved = await reconcileFreeFireBoxCheckout(ff);
    return {
      orderNumber: saved.orderNumber,
      paymentStatus: saved.paymentStatus,
      isPaid: Boolean(saved.paidAt) && saved.paymentStatus === "PAID",
    };
  }

  const mlbb = await MlbbBoxCheckout.findOne(query);
  if (mlbb) {
    const saved = await reconcileMlbbBoxCheckout(mlbb);
    return {
      orderNumber: saved.orderNumber,
      paymentStatus: saved.paymentStatus,
      isPaid: Boolean(saved.paidAt) && saved.paymentStatus === "PAID",
    };
  }

  const mc = await MagicChessBoxCheckout.findOne(query);
  if (mc) {
    const saved = await reconcileMagicChessBoxCheckout(mc);
    return {
      orderNumber: saved.orderNumber,
      paymentStatus: saved.paymentStatus,
      isPaid: Boolean(saved.paidAt) && saved.paymentStatus === "PAID",
    };
  }
  const rbx = await RobuxBoxCheckout.findOne(query);
  if (rbx) {
    const saved = await reconcileRobuxBoxCheckout(rbx);
    return {
      orderNumber: saved.orderNumber,
      paymentStatus: saved.paymentStatus,
      isPaid: Boolean(saved.paidAt) && saved.paymentStatus === "PAID",
    };
  }

  return null;
}

export async function reconcileRecentBoxCheckoutsBatch(
  limit = 4,
  maxDurationMs = 5000
): Promise<{ checked: number; paid: number }> {
  if (limit <= 0 || maxDurationMs <= 300) return { checked: 0, paid: 0 };
  const started = Date.now();
  await connectDB();

  const sort = { lastBackgroundPaymentCheckAt: 1, createdAt: 1 } as const;
  const cutoff = new Date(Date.now() - 40 * 60_000);

  const [ffDocs, mlbbDocs, mcDocs, rbxDocs] = await Promise.all([
    FreeFireBoxCheckout.find({
      createdAt: { $gte: cutoff },
      paidAt: { $exists: false },
      transactionId: { $exists: true, $ne: "" },
      paymentStatus: { $in: ["PENDING", "EXPIRED"] },
    }).sort(sort).limit(limit),
    MlbbBoxCheckout.find({
      createdAt: { $gte: cutoff },
      paidAt: { $exists: false },
      transactionId: { $exists: true, $ne: "" },
      paymentStatus: { $in: ["PENDING", "EXPIRED"] },
    }).sort(sort).limit(limit),
    MagicChessBoxCheckout.find({
      createdAt: { $gte: cutoff },
      paidAt: { $exists: false },
      transactionId: { $exists: true, $ne: "" },
      paymentStatus: { $in: ["PENDING", "EXPIRED"] },
    }).sort(sort).limit(limit),
    RobuxBoxCheckout.find({
      createdAt: { $gte: cutoff },
      paidAt: { $exists: false },
      transactionId: { $exists: true, $ne: "" },
      paymentStatus: { $in: ["PENDING", "EXPIRED"] },
    }).sort(sort).limit(limit),
  ]);

  type Candidate =
    | { kind: "ff"; createdAt: Date; doc: IFreeFireBoxCheckout }
    | { kind: "mlbb"; createdAt: Date; doc: IMlbbBoxCheckout }
    | { kind: "mc"; createdAt: Date; doc: IMagicChessBoxCheckout }
    | { kind: "rbx"; createdAt: Date; doc: IRobuxBoxCheckout };

  const candidates: Candidate[] = [
    ...ffDocs.map((doc) => ({ kind: "ff" as const, createdAt: doc.createdAt, doc })),
    ...mlbbDocs.map((doc) => ({ kind: "mlbb" as const, createdAt: doc.createdAt, doc })),
    ...mcDocs.map((doc) => ({ kind: "mc" as const, createdAt: doc.createdAt, doc })),
    ...rbxDocs.map((doc) => ({ kind: "rbx" as const, createdAt: doc.createdAt, doc })),
  ].sort((a, b) =>
    (a.doc.lastBackgroundPaymentCheckAt?.getTime() ?? 0) -
    (b.doc.lastBackgroundPaymentCheckAt?.getTime() ?? 0) ||
    a.createdAt.getTime() - b.createdAt.getTime()
  );

  let checked = 0;
  let paid = 0;
  for (const item of candidates.slice(0, limit)) {
    if (Date.now() - started >= maxDurationMs) break;
    checked += 1;
    try {
      // Rotate checked purchases to the back even when the provider is unavailable.
      item.doc.lastBackgroundPaymentCheckAt = new Date();
      await item.doc.save();
      if (item.kind === "ff") {
        const res = await reconcileFreeFireBoxCheckout(item.doc);
        if (res.paidAt && res.paymentStatus === "PAID") paid += 1;
      } else if (item.kind === "mlbb") {
        const res = await reconcileMlbbBoxCheckout(item.doc);
        if (res.paidAt && res.paymentStatus === "PAID") paid += 1;
      } else if (item.kind === "mc") {
        const res = await reconcileMagicChessBoxCheckout(item.doc);
        if (res.paidAt && res.paymentStatus === "PAID") paid += 1;
      } else {
        const res = await reconcileRobuxBoxCheckout(item.doc);
        if (res.paidAt && res.paymentStatus === "PAID") paid += 1;
      }
    } catch {
      // Transient provider inquiry error; retry on next sweep
    }
  }

  return { checked, paid };
}
