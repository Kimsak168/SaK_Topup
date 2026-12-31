"use client";

import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import Link from "next/link";
import { useState } from "react";
import { Copy, Check, ChevronDown, Gift, Headphones, ShieldCheck, Trophy } from "lucide-react";
import type { LuckyDrawCategory } from "./LuckyDrawPoster";
import { useStorefrontLocale } from "./StorefrontLocale";
import styles from "./LuckyDrawGuide.module.css";

const categories = [
  { id: "free-fire", label: "Free Fire" },
  { id: "lite", label: "កាតសំណាង Free Fire", note: "$1.60" },
  { id: "vip", label: "VIP", note: "$1.99" },
  { id: "mobile-legends", label: "Mobile Legends" },
  { id: "magic-chess", label: "Magic Chess" },
] as const;

export function LuckyDrawIntro({ category }: { category: LuckyDrawCategory }) {
  const { locale } = useStorefrontLocale();
  const headline = category === "mobile-legends"
    ? <>ប្រអប់សំណាង<br /><span>Mobile Legends</span></>
    : category === "magic-chess"
      ? <>ប្រអប់សំណាង<br /><span>Magic Chess</span></>
      : category === "vip"
        ? <>ប្រអប់សំណាង<br /><span>VIP</span></>
        : <>{category === "lite" ? "កាតសំណាង" : "ប្រអប់សំណាង"}<br /><span>Free Fire</span></>;
  return (
    <header className={styles.intro}>
      <div className={styles.introCopy}>
        <span className={styles.eyebrow}><Gift size={16} aria-hidden="true" /> RIEL TOPUP REWARDS</span>
        <p className={styles.headline} lang={locale}>{headline}</p>
        <p>Choose your game and verify your account before entering.</p>
      </div>
      <nav className={styles.categories} aria-label="Lucky draw categories">
        {categories.map((item) => (
          <Link key={item.id} href={`/lucky-draw?category=${item.id}`} aria-current={category === item.id ? "page" : undefined}>
            {item.label}{"note" in item && <small>{item.note}</small>}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function LuckyDrawProgress({ verified, completed, paidCheckout = false, isPaid = false }: {
  verified: boolean;
  completed: boolean;
  paidCheckout?: boolean;
  isPaid?: boolean;
}) {
  const steps = paidCheckout
    ? [{ label: "Verify account", done: verified }, { label: "Confirm payment", done: isPaid }, { label: "Reveal reward", done: completed }]
    : [{ label: "Explore rewards", done: verified || completed }, { label: "Verify account", done: verified || completed }, { label: "Reveal reward", done: completed }];
  const current = steps.findIndex((step) => !step.done);
  return (
    <ol className={styles.progress} aria-label="Your draw progress">
      {steps.map((step, index) => (
        <li key={step.label} data-done={step.done} aria-current={index === current ? "step" : undefined}>
          <span aria-hidden="true">{step.done ? <Check size={16} /> : index === 0 ? <Gift size={16} /> : index === steps.length - 1 ? <Trophy size={16} /> : <ShieldCheck size={16} />}</span>
          {step.label}
          <span className={styles.srOnly}>{step.done ? " completed" : index === current ? " current step" : " upcoming"}</span>
        </li>
      ))}
    </ol>
  );
}

export function LuckyDrawHelp({ game, paidCheckout = false, price = FREE_FIRE_BOX_CONFIG.standard.price }: { game: "free-fire" | "mobile-legends" | "magic-chess"; paidCheckout?: boolean; price?: number }) {
  const account = game === "free-fire" ? "Player ID" : "User ID and Zone ID";
  const accountAnswer = game === "free-fire"
    ? "Open Free Fire and tap your profile in the top left. Copy the numeric Player ID below your nickname. Verify that the returned player name is yours before continuing."
    : game === "magic-chess"
      ? "Open Magic Chess: Go Go and tap your profile. Your User ID appears beneath your name; the number in parentheses is your Zone ID. Enter both and check the verified nickname."
      : "Open Mobile Legends and tap your profile. Your User ID appears beneath your name; the number in parentheses is your Zone ID. Enter both and check the verified nickname.";
  const questions = [
    { question: `Where do I find my ${account}?`, answer: accountAnswer },
    { question: "Does it cost anything to enter?", answer: paidCheckout ? `Each box costs $${price.toFixed(2)}. Verify your account, complete ABA KHQR payment, then open your box. If confirmation is delayed, resume the same payment before starting another box.` : "This promotional draw is free. No purchase or payment is required. Paid Lucky Boxes are available separately on the homepage and Lucky Draw page." },
    { question: "What if my reward is still processing?", answer: "Your result stays recorded while delivery is processing. Delivery status updates automatically while the receipt is open. Keep your entry reference. If delivery fails or needs review, contact support with your account ID and entry reference." },
    { question: "Can I enter again?", answer: paidCheckout ? "You can buy up to 10 boxes at once. Each box gives one reward. Resume an unfinished purchase in the same browser. Check a pending payment before creating a new purchase." : "Entry limits and reward availability depend on the active campaign. Refreshing the page does not create another entry or change a saved reward." },
  ];
  return (
    <section className={styles.help} aria-label="Lucky draw help">
      <div className={styles.helpHeading}><div><span className={styles.eyebrow}>BEFORE YOU PLAY</span><h2>A few things to know</h2></div><ShieldCheck size={26} aria-hidden="true" /></div>
      {questions.map(({ question, answer }) => <details key={question}><summary>{question}<ChevronDown size={17} aria-hidden="true" /></summary><p>{answer}</p></details>)}
      <div className={styles.support}><Headphones size={20} aria-hidden="true" /><p>Need a hand with your reward?<span>Keep your account ID and entry reference ready.</span></p><Link href="/contact" prefetch={false}>Contact support</Link></div>
    </section>
  );
}

export function LuckyDrawReceiptTools({ reference, onRefresh }: { reference: string; onRefresh?: () => Promise<void> }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const copyReference = async () => {
    try {
      await navigator.clipboard.writeText(reference);
      setMessage("Entry reference copied.");
    } catch {
      setMessage("Select and copy the entry reference shown above.");
    }
  };
  const refresh = async () => {
    if (!onRefresh || busy) return;
    setBusy(true);
    setMessage("");
    try { await onRefresh(); setMessage("Delivery status updated."); }
    catch { setMessage("Unable to check delivery. Please try again."); }
    finally { setBusy(false); }
  };
  return (
    <div className={styles.receiptTools}>
      <div><button type="button" onClick={copyReference}><Copy size={15} aria-hidden="true" />Copy reference</button>{onRefresh && <button type="button" disabled={busy} onClick={refresh}>{busy ? "Checking…" : "Check delivery"}</button>}<Link href="/contact" prefetch={false}>Get help</Link></div>
      <p role="status">{message}</p>
    </div>
  );
}
