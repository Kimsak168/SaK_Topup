import Image from "next/image";
import styles from "./FreeFireDraw.module.css";

export function LuckyDrawPaymentNotice({ paidCheckout = false, isPaid = false, price = 0.68, quantity = 1 }: { paidCheckout?: boolean; isPaid?: boolean; price?: number; quantity?: number }) {
  const amount = `$${price.toFixed(2)}`;
  return (
    <div className={styles.paymentNotice}>
      <Image src="/images/aba-logo.webp" width={44} height={44} alt="ABA" />
      <div>
        <strong><Image src="/payments/bakong-round.svg" alt="Bakong" width={20} height={20} unoptimized className="inline-block size-5 shrink-0" /> ABA KHQR</strong>
        <span>{paidCheckout ? (isPaid ? "Payment confirmed · ready to open" : `Pay ${amount} to open ${quantity === 1 ? "one box" : quantity + " boxes"}`) : "Payments disabled in preview"}</span>
      </div>
      <span className={styles.previewBadge}>{paidCheckout ? (isPaid ? "Paid" : amount) : "Not charged"}</span>
    </div>
  );
}
