import Image from "next/image";
import { X } from "lucide-react";
import styles from "./FreeFireDraw.module.css";

export function DrawReceiptHeader({ title, onClose }: { title: string; onClose: () => void }) {
  const logo = "/images/riel-emblem-logo.webp";
  return (
    <header className={styles.receiptHeader}>
      <Image src={logo} alt="" width={56} height={44} loading="eager" />
      <div>
        <strong>RIEL TOPUP</strong>
        <span>{title}</span>
      </div>
      <button type="button" className={styles.closeButton} aria-label="Close result" onClick={onClose}>
        <X size={19} />
      </button>
    </header>
  );
}
