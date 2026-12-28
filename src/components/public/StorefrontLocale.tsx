"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type Locale = "en" | "km";
const LocaleContext = createContext<{ locale: Locale; setLocale: (locale: Locale) => void }>({ locale: "en", setLocale: () => {} });
const localeKey = "natopup-locale";

export function StorefrontLocale({ children, className }: { children: ReactNode; className: string }) {
  const [locale, updateLocale] = useState<Locale>("en");

  useEffect(() => {
    try {
      if (localStorage.getItem(localeKey) === "km") updateLocale("km");
    } catch { /* Language still works without browser storage. */ }
  }, []);

  function setLocale(next: Locale) {
    updateLocale(next);
    try {
      localStorage.setItem(localeKey, next);
    } catch { /* Keep the language for this visit. */ }
  }

  return <LocaleContext.Provider value={{ locale, setLocale }}><div lang={locale} className={className}>{children}</div></LocaleContext.Provider>;
}

export function useStorefrontLocale() {
  const { locale, setLocale } = useContext(LocaleContext);
  return { locale, setLocale, t: (en: string, km: string) => locale === "km" ? km : en };
}

export function StorefrontText({ en, km }: { en: string; km: string }) {
  return useStorefrontLocale().t(en, km);
}

const khmerStatuses = new Map([
  ["PAID", "បានបង់"],
  ["PENDING", "កំពុងរង់ចាំ"],
  ["PROCESSING", "កំពុងដំណើរការ"],
  ["COMPLETED", "បានបញ្ចប់"],
  ["FAILED", "មិនជោគជ័យ"],
  ["EXPIRED", "ផុតកំណត់"],
  ["CANCELLED", "បានបោះបង់"],
  ["REFUNDED", "បានសងប្រាក់"],
  ["UNDERPAID", "ទូទាត់មិនគ្រប់"],
  ["NOT_STARTED", "មិនទាន់ចាប់ផ្ដើម"],
  ["MANUAL_REVIEW", "កំពុងត្រួតពិនិត្យ"],
]);

export function StorefrontStatus({ status }: { status: string }) {
  return useStorefrontLocale().t(status, khmerStatuses.get(status.toUpperCase()) ?? status);
}

export function StorefrontLanguageSelect({ className }: { className: string }) {
  const { locale, setLocale, t } = useStorefrontLocale();
  return (
    <select
      className={className}
      aria-label={t("Website language", "ភាសាគេហទំព័រ")}
      value={locale}
      onChange={event => setLocale(event.currentTarget.value === "km" ? "km" : "en")}
    >
      <option value="en" lang="en">English</option>
      <option value="km" lang="km">ខ្មែរ</option>
    </select>
  );
}
