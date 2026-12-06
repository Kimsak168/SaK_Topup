import Image from "next/image";
import styles from "./FreeFireDraw.module.css";

export function LuckyDrawPaymentNotice({ paidCheckout = false, isPaid = false, price = 0.69 }: { paidCheckout?: boolean; isPaid?: boolean; price?: number }) {
  const amount = `$${price.toFixed(2)}`;
  return (
    <div className={styles.paymentNotice}>
      <Image src="/images/aba-logo.webp" width={44} height={44} alt="ABA" />
      <div>
        <strong>ABA KHQR</strong>
        <span>{paidCheckout ? (isPaid ? "Payment confirmed · ready to open" : `Pay ${amount} to open one box`) : "Payments disabled in preview"}</span>
      </div>
      <span className={styles.previewBadge}>{paidCheckout ? (isPaid ? "Paid" : amount) : "Not charged"}</span>
    </div>
  );
}
