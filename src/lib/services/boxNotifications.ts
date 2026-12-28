import "server-only";
import { sendTelegramNotification } from "./telegramNotificationService";
import { after } from "next/server";

// Start immediately, then let Next keep the task alive after the HTTP response.
export function trackBoxNotification(task: Promise<unknown>): Promise<void> {
  const done = task.then(result => {
    if (result && typeof result === "object" && "ok" in result && result.ok === false) {
      console.warn("[Lucky Box] Telegram notification was not accepted");
    }
  }, () => {
    console.warn("[Lucky Box] Telegram notification failed");
  });
  try {
    after(done);
  } catch {
    // A standalone worker has no Next request scope. The task is already running.
  }
  return done;
}

export function notifyBoxPaymentFailure(checkout: {
  orderNumber: string; playerName?: string; playerId?: string; userId?: string; zoneId?: string; amount: number;
  currency: string; transactionId?: string;
}, gameName: string) {
  const { orderNumber, playerName, playerId, amount, currency, transactionId } = checkout;
  trackBoxNotification(sendTelegramNotification({
    kind: "PAYMENT", status: "FAILED",
    payload: { orderNumber, customerName: playerName, playerId: playerId || checkout.userId, serverId: checkout.zoneId,
      amount, currency, transactionId, gameName, packageName: "Lucky Draw", paymentMethod: "aba_payway_v2", occurredAt: new Date() },
  }));
}
