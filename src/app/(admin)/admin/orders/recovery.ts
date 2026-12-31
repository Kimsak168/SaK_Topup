"use server";

import { randomBytes, createHash } from "node:crypto";
import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, verifyAdminToken } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { FreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";

export async function issueBoxRecovery(orderNumber: string) {
  const session = (await cookies()).get(ADMIN_COOKIE_NAME);
  if (!session || !await verifyAdminToken(session.value)) throw new Error("Admin session required.");
  if (typeof orderNumber !== "string" || orderNumber.length > 80) return null;
  await connectDB();
  const checkout = await FreeFireBoxCheckout.findOne({ orderNumber, paymentStatus: "PAID", accountId: null }).select("playerId").lean();
  if (!checkout) return null;
  const secret = randomBytes(32).toString("hex");
  const token = createHash("sha256").update(secret + ":" + checkout.playerId).digest("hex");
  const result = await FreeFireBoxCheckout.updateOne({ _id: checkout._id, paymentStatus: "PAID", accountId: null }, { $set: {
    recoveryHash: createHash("sha256").update(token).digest("hex"),
    recoveryExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  } });
  return result.modifiedCount ? "/lucky-draw/recover?order=" + encodeURIComponent(orderNumber) + "#" + secret : null;
}
