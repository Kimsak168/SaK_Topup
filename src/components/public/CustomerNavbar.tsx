"use client";

import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gamepad2, Headphones, Home, Menu, Package, Search, Sparkles, X } from "lucide-react";
import { SOCIAL_URLS } from "@/lib/socialLinks";
import { SpiderWebSvg } from "./HalloweenAccents";
import styles from "./CustomerNavbar.module.css";

const navLinks = [
  { href: "/", label: "Home", Icon: Home },
  { href: "/#games", label: "Games", Icon: Gamepad2 },
  { href: "/topups", label: "Top-Ups", Icon: Gamepad2 },
  { href: "/products", label: "Products", Icon: Package },
  { href: "/#services", label: "Services", Icon: Sparkles },
];

const telegramIconPath = "M9.78 15.43 9.4 20.8c.54 0 .78-.23 1.06-.51l2.55-2.44 5.29 3.87c.97.54 1.67.26 1.91-.9L23.67 4c.35-1.44-.55-2.09-1.48-1.67L1.84 10.18c-1.39.56-1.38 1.33-.25 1.67l5.22 1.63L18.9 5.86c.57-.35 1.09-.16.66.23Z";

type HomeSection = "home" | "games" | "services";

function isCurrentPage(pathname: string, href: string, activeHomeSection: HomeSection): boolean {
  if (href === "/") return pathname === "/" && activeHomeSection === "home";
  if (href === "/topups") return pathname.startsWith("/topups");
  if (href === "/products") return pathname.startsWith("/products");
  if (href.endsWith("#services")) {
    return pathname.startsWith("/services") || (pathname === "/" && activeHomeSection === "services");
  }
  return pathname.startsWith("/games") || pathname.startsWith("/game/") ||
    (pathname === "/" && activeHomeSection === "games");
}

function validSocialUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    // Missing or malformed social destinations are omitted.
  }
}

const drawerSocialLinks = [
  {
    label: "Telegram",
    href: validSocialUrl(SOCIAL_URLS.telegram),
    iconSrc: "/images/platforms/telegram-icon.svg",
  },
  {
    label: "Facebook",
    href: validSocialUrl(SOCIAL_URLS.facebook),
    iconSrc: "/images/platforms/facebook-icon.svg",
  },
  {
    label: "TikTok",
    href: validSocialUrl(SOCIAL_URLS.tiktok),
    iconSrc: "/images/platforms/tiktok-icon.svg",
  },
].filter((link): link is typeof link & { href: string } => Boolean(link.href));

const FULL_BRAND_TEXT = "Asura Store";

export function CustomerNavbar({ logoUrl }: { logoUrl?: string | null } = {}) {
  const pathname = usePathname();
  const [resolvedLogoUrl, setResolvedLogoUrl] = useState(logoUrl || undefined);
  const [activeHomeSection, setActiveHomeSection] = useState<HomeSection>("home");
  const [typedText, setTypedText] = useState(FULL_BRAND_TEXT);
  const [isDeleting, setIsDeleting] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerId = useId();
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);

  // Continuous looping writing (typewriter) animation for "Asura Store"
  useEffect(() => {
    let timer: NodeJS.Timeout;

    if (!isDeleting) {
      if (typedText.length < FULL_BRAND_TEXT.length) {
        timer = setTimeout(() => {
          setTypedText(FULL_BRAND_TEXT.slice(0, typedText.length + 1));
        }, 130);
      } else {
        // Full text visible: stay for 3.0s before erasing
        timer = setTimeout(() => {
          setIsDeleting(true);
        }, 3000);
      }
    } else {
      if (typedText.length > 0) {
        timer = setTimeout(() => {
          setTypedText(FULL_BRAND_TEXT.slice(0, typedText.length - 1));
        }, 60);
      } else {
        // Erased completely: pause 450ms then start writing again
        timer = setTimeout(() => {
          setIsDeleting(false);
        }, 450);
      }
    }

    return () => clearTimeout(timer);
  }, [typedText, isDeleting]);

  useEffect(() => {
    // null means the server successfully resolved the existing default logo.
    // Only a failed/missing server read needs the client fallback request.
    if (logoUrl !== undefined) {
      setResolvedLogoUrl(logoUrl || undefined);
      return;
    }

    const controller = new AbortController();
    let active = true;

    void fetch("/api/settings/public-logo", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const result = (await response.json()) as { logoUrl?: unknown };
        if (active && typeof result.logoUrl === "string" && result.logoUrl.trim()) {
          setResolvedLogoUrl(result.logoUrl);
        }
      })
      .catch((error) => {
        if (error instanceof Error && error.name === "AbortError") return;
        // Fallback to default logo gracefully without error alerts
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [logoUrl]);

  useEffect(() => {
    if (pathname !== "/") {
      setActiveHomeSection("home");
      return;
    }

    let frame = 0;
    let activeSection: HomeSection | undefined;
    const updateActiveSection = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const marker = window.innerHeight * 0.3;
        const services = document.getElementById("all-platforms")?.getBoundingClientRect() || document.getElementById("services")?.getBoundingClientRect();
        const games = document.getElementById("games")?.getBoundingClientRect();
        const next: HomeSection =
          services && services.top <= marker ? "services" :
          games && games.top <= marker ? "games" :
          "home";
        if (next !== activeSection) {
          activeSection = next;
          setActiveHomeSection(next);
        }
      });
    };

    updateActiveSection();
    window.addEventListener("scroll", updateActiveSection, { passive: true });
    window.addEventListener("hashchange", updateActiveSection);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateActiveSection);
      window.removeEventListener("hashchange", updateActiveSection);
    };
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerCloseRef.current?.focus({ preventScroll: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDrawerOpen(false);
        window.requestAnimationFrame(() => drawerTriggerRef.current?.focus({ preventScroll: true }));
        return;
      }

      if (event.key !== "Tab") return;
      const drawer = document.getElementById(drawerId);
      const focusable = drawer?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled])',
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (drawer && !drawer.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [drawerId, drawerOpen]);

  const closeDrawer = () => {
    setDrawerOpen(false);
    window.requestAnimationFrame(() => drawerTriggerRef.current?.focus({ preventScroll: true }));
  };
  const telegramSupportUrl = validSocialUrl(SOCIAL_URLS.telegram);

  return (
    <header className={`${styles.header} public-navbar`}>
      <a href="#main-content" className="skip-link">Skip to content</a>
      <div className={styles.shell}>
        <SpiderWebSvg className="pointer-events-none absolute top-0 right-0 size-16 sm:size-24 text-sky-400/25 z-0" />
        <Link href="/" aria-label="Asura Store Home" className={styles.brand}>
          <span className="relative inline-flex items-center">
            <Image
              src={resolvedLogoUrl || "/images/asura-store-logo.webp"}
              alt="Asura Store"
              width={64}
              height={64}
              sizes="64px"
              quality={100}
              preload
              className={styles.logo}
            />
            {/* Cute Water Festival Lotus perched on the logo */}
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1.5 text-sm sm:text-base select-none pointer-events-none drop-shadow-md sm:animate-bounce"
              style={{ animationDuration: "2.8s" }}
            >
              🪷
            </span>
          </span>
          <span aria-hidden="true" className={styles.wordmark}>
            <span className={styles.wordmarkText}>
              {typedText}
              <span className={styles.caret} aria-hidden="true">|</span>
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-gradient-to-r from-sky-500/15 via-blue-500/15 to-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold tracking-wider text-sky-700 dark:text-sky-300 shadow-sm ml-2 align-middle">
              <span className="text-xs leading-none">🚣‍♂️</span>
              <span>បុណ្យអុំទូក</span>
            </span>
          </span>
        </Link>

        <nav aria-label="Primary navigation" className={styles.primaryNav}>
          {navLinks.map(({ href, label }) => {
            const active = isCurrentPage(pathname, href, activeHomeSection);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`${styles.navLink} ${active ? styles.navLinkActive : ""}`}
              >
                {label}
              </Link>
            );
          })}
        </nav>

        <div className={styles.actions}>
          <Link
            href="/games#game-search"
            className={styles.searchButton}
            aria-label="Search games"
            title="Search games"
          >
            <Search aria-hidden="true" />
          </Link>
          {telegramSupportUrl ? (
            <a
              href={telegramSupportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`${styles.searchButton} ${styles.telegramButton}`}
              aria-label="Telegram support (opens in a new tab)"
              title="Telegram support"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
                <path d={telegramIconPath} />
              </svg>
            </a>
          ) : null}
          <button
            ref={drawerTriggerRef}
            type="button"
            className={styles.menuButton}
            aria-label="Open navigation menu"
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            aria-controls={drawerOpen ? drawerId : undefined}
            title="Menu"
            onClick={() => setDrawerOpen(true)}
          >
            <Menu aria-hidden="true" />
          </button>
        </div>
      </div>

      {drawerOpen && (
        <div className={styles.drawerLayer}>
          <button
            type="button"
            className={styles.drawerBackdrop}
            onClick={closeDrawer}
            aria-label="Close navigation menu"
          />
          <aside
            id={drawerId}
            role="dialog"
            aria-modal="true"
            aria-label="Site menu"
            className={styles.drawer}
          >
            <div className={`${styles.drawerHeader} relative overflow-hidden`}>
              <SpiderWebSvg className="pointer-events-none absolute top-0 right-0 size-16 text-sky-400/25 z-0" />
              <Link href="/" className={styles.drawerBrand} aria-label="Asura Store Home" onClick={closeDrawer}>
                <span className="relative inline-flex items-center">
                  <Image src={resolvedLogoUrl || "/images/asura-store-logo.webp"} alt="Asura Store" width={48} height={48} sizes="48px" quality={100} />
                  <span aria-hidden="true" className="absolute -top-1 -right-1 text-xs select-none">🪷</span>
                </span>
                <span aria-hidden="true" className={styles.drawerWordmark}>
                  <span>Asura</span> <strong>Store</strong>
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-extrabold text-sky-300 ml-1.5 align-middle">
                    🚣‍♂️ បុណ្យអុំទូក
                  </span>
                </span>
              </Link>
              <button
                ref={drawerCloseRef}
                type="button"
                className={styles.drawerClose}
                onClick={closeDrawer}
                aria-label="Close navigation menu"
                title="Close menu"
              >
                <X aria-hidden="true" />
              </button>
            </div>

            <nav aria-label="Menu navigation" className={styles.drawerNav}>
              {navLinks.map(({ href, label, Icon }) => {
                const active = isCurrentPage(pathname, href, activeHomeSection);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={closeDrawer}
                    aria-label={label}
                    title={label}
                    aria-current={active ? "page" : undefined}
                    className={`${styles.drawerLink} ${active ? styles.drawerLinkActive : ""}`}
                  >
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>

            <section className={styles.drawerSocials} aria-labelledby={`${drawerId}-socials-title`}>
              <h2 id={`${drawerId}-socials-title`} className={styles.drawerSectionTitle}>Social &amp; support</h2>
              <div className={styles.drawerSocialList}>
                {drawerSocialLinks.map(({ label, href, iconSrc }) => (
                  <a
                    key={label}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={closeDrawer}
                    className={styles.drawerSocialLink}
                    aria-label={`${label} (opens in a new tab)`}
                    title={label}
                  >
                    <span className={styles.drawerSocialIcon}>
                      <Image
                        src={iconSrc}
                        alt=""
                        width={28}
                        height={28}
                        className={styles.drawerSocialBrandImg}
                      />
                    </span>
                    <span>{label}</span>
                  </a>
                ))}
                <Link
                  href="/orders"
                  onClick={closeDrawer}
                  className={styles.drawerSocialLink}
                  aria-label="Customer support and order help"
                  title="Support"
                >
                  <span className={`${styles.drawerSocialIcon} ${styles.drawerSupportIcon}`}>
                    <Headphones aria-hidden="true" />
                  </span>
                  <span>Support</span>
                </Link>
              </div>
            </section>
          </aside>
        </div>
      )}
    </header>
  );
}
