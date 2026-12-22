import Image from "next/image";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { SOCIAL_URLS } from "@/lib/socialLinks";
import { SpiderWebSvg } from "./HalloweenAccents";

const socialLinks = [
  {
    label: "Telegram",
    href: SOCIAL_URLS.telegram,
    color: "#229ED9",
    path: "M9.78 15.43 9.4 20.8c.54 0 .78-.23 1.06-.51l2.55-2.44 5.29 3.87c.97.54 1.67.26 1.91-.9L23.67 4c.35-1.44-.55-2.09-1.48-1.67L1.84 10.18c-1.39.56-1.38 1.33-.25 1.67l5.22 1.63L18.9 5.86c.57-.35 1.09-.16.66.23Z",
  },
].filter(({ href }) => {
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
});

export function CustomerFooter() {
  return (
    <footer className="storefront-footer relative z-10 overflow-hidden !py-3">
      {/* Decorative corner water festival ripples */}
      <SpiderWebSvg className="pointer-events-none absolute top-0 right-0 size-14 sm:size-20 text-sky-400/25 z-0" />
      <SpiderWebSvg className="pointer-events-none absolute top-0 left-0 size-12 sm:size-16 text-pink-400/15 z-0 -scale-x-100" />

      <div className="storefront-container relative z-10">
        <div className="storefront-footer-bottom !mt-0 !pt-0 !border-t-0 flex flex-col items-center text-center gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:text-left sm:pr-20">
          <div className="flex flex-col items-center gap-1 text-[11px] text-slate-400 sm:flex-row sm:items-center sm:gap-3">
            <div>
              <p>&copy; 2026 Riel Topup. All rights reserved.</p>
              <p>Credit from <span className="font-medium text-slate-300">@sok_koemsak</span></p>
            </div>
            <span aria-hidden="true" className="hidden sm:inline text-slate-600">&middot;</span>
            <div className="flex items-center gap-2">
              {socialLinks.map(({ label, href, color, path }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Visit us on ${label} (opens in a new tab)`}
                  className="flex size-5 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                  style={{ color }}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-3.5">
                    <path d={path} />
                  </svg>
                </a>
              ))}
              <Link
                href="/policy"
                className="font-medium text-slate-300 hover:text-white underline-offset-4 hover:underline transition-colors"
              >
                Privacy &amp; Policy
              </Link>
            </div>
          </div>

          <div className="flex items-center justify-center text-[11px] text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck aria-hidden="true" size={12} className="text-[#22C55E]" />
              <span>Secure payments</span>
              <Image src="/payments/bakong-round.svg" alt="Bakong" width={20} height={20} unoptimized className="inline-block size-5 shrink-0" />
              <Image src="/images/aba-logo.webp" alt="ABA Pay" width={18} height={18} sizes="18px" quality={80} className="size-4.5 rounded" loading="lazy" />
              <span className="font-semibold text-white">KHQR</span>
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
