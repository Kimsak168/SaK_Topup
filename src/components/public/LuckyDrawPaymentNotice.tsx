import Image from "next/image";
import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import styles from "./FreeFireDraw.module.css";

export function LuckyDrawPaymentNotice({ paidCheckout = false, isPaid = false, price = FREE_FIRE_BOX_CONFIG.standard.price, quantity = 1 }: {
  paidCheckout?: boolean; isPaid?: boolean; price?: number; quantity?: number | "";
}) {
  const unit = `$${price.toFixed(2)}`;
  const total = `$${(Math.round(price * 100) * Number(quantity) / 100).toFixed(2)}`;
  return (
    <div className={styles.paymentNotice} lang="km">
      <Image src="/images/payments/aba.svg" alt="ABA Bank" width={44} height={44} unoptimized />
      <div>
        <strong>ABA KHQR</strong>
        <span>{isPaid ? "បានបង់ប្រាក់" : quantity ? `${quantity} × ${unit}` : `${unit} ក្នុងមួយប្រអប់`}</span>
      </div>
      <span className={styles.previewBadge}>{paidCheckout ? (isPaid ? "បានបង់" : total) : "មើលជាមុន"}</span>
    </div>
  );
}
