"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowUpRight, CalendarDays,
  Gamepad2, LayoutDashboard, LogOut, Menu, Moon, Sun,
  Package, Search, ShoppingBag, SlidersHorizontal, Sparkles, X,
} from "lucide-react";

const mainLinks = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/orders", label: "Orders", icon: ShoppingBag },
  { href: "/admin/packages", label: "Packages", icon: Package },
  { href: "/admin/games", label: "Games", icon: Gamepad2 },
  { href: "/admin/events", label: "Events", icon: CalendarDays },
  { href: "/admin/free-fire-draw", label: "Lucky Draw", icon: Sparkles, keywords: "Free Fire VIP Mobile Legends Magic Chess Lucky Draw" },
  { href: "/admin/settings", label: "Settings", icon: SlidersHorizontal },
  { href: "/admin/banners", label: "Banners", icon: LayoutDashboard },
];

const LUCKY_DRAW_PATHS = ["/admin/free-fire-draw", "/admin/mlbb-draw", "/admin/magic-chess-draw"];

function isCurrent(pathname: string, href: string) {
  if (href === "/admin/free-fire-draw") {
    return LUCKY_DRAW_PATHS.some((path) => pathname === path || pathname.startsWith(path + "/"));
  }
  return pathname === href || (href !== "/admin" && pathname.startsWith(href + "/"));
}

function AdminSidebar({
  pathname, mobile, isLoggingOut, onNavigate, onLogout,
}: {
  pathname: string;
  mobile?: boolean;
  isLoggingOut: boolean;
  onNavigate?: () => void;
  onLogout: () => void;
}) {
  const renderLink = ({ href, label, icon: Icon }: (typeof mainLinks)[number]) => (
    <Link key={href} href={href} onClick={onNavigate} title={label} className="workspace-nav-link"
      aria-current={isCurrent(pathname, href) ? "page" : undefined}>
      <Icon size={19} aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );

  return (
    <div className="workspace-sidebar-body">
      <div className="workspace-brand-row">
        <Link href="/admin" className="workspace-brand" onClick={onNavigate} aria-label="Riel Top-Up admin">
          <Image src="/images/riel-topup-logo.webp" alt="" width={54} height={54} />
          <span className="workspace-brand-wordmark">
            <strong>Riel <span>Top-Up</span></strong>
            <small>Store admin</small>
          </span>
        </Link>
        {mobile && <button type="button" className="workspace-icon-button" aria-label="Close admin navigation" onClick={onNavigate}><X size={20} /></button>}
      </div>
      <nav className="workspace-nav" aria-label="Admin sections">
        {mainLinks.map(renderLink)}
      </nav>
      <div className="workspace-sidebar-footer">
        <button type="button" onClick={onLogout} disabled={isLoggingOut} className="workspace-nav-link" title="Sign out">
          <LogOut size={19} aria-hidden="true" /><span>{isLoggingOut ? "Signing out…" : "Sign out"}</span>
        </button>
      </div>
    </div>
  );
}

export function AdminDashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [query, setQuery] = useState("");
  const drawerRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLDialogElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const active = mainLinks.find(({ href }) => isCurrent(pathname, href))?.label ?? "Admin";
  const contentClass = pathname === "/admin" ? "workspace-overview-content" : pathname === "/admin/settings" ? "workspace-settings-content" : "";
  const matches = mainLinks.filter(link =>
    [link.label, link.keywords].some(value => value?.toLowerCase().includes(query.trim().toLowerCase()))
  );

  useEffect(() => {
    try { setIsDarkMode(localStorage.getItem("saksuuu_admin_theme") !== "light"); } catch { /* Storage is optional. */ }
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (searchRef.current?.open) searchRef.current.close();
      else {
        drawerRef.current?.close();
        setQuery("");
        searchRef.current?.showModal();
        searchInput.current?.focus();
      }
    };
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeDrawerOnDesktop = () => { if (desktop.matches) drawerRef.current?.close(); };
    window.addEventListener("keydown", shortcut);
    desktop.addEventListener("change", closeDrawerOnDesktop);
    return () => {
      window.removeEventListener("keydown", shortcut);
      desktop.removeEventListener("change", closeDrawerOnDesktop);
    };
  }, []);

  useEffect(() => {
    drawerRef.current?.close();
    searchRef.current?.close();
    contentRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  async function handleLogout() {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      const response = await fetch("/api/admin/auth/logout", { method: "POST" });
      if (!response.ok && response.status !== 401) throw new Error("Logout failed");
      drawerRef.current?.close();
      router.replace("/admin/login");
      router.refresh();
    } catch {
      toast.error("Could not sign out. Please try again.");
    } finally {
      setIsLoggingOut(false);
    }
  }

  const sidebarProps = { pathname, isLoggingOut, onLogout: handleLogout };

  return (
    <div className={`admin-shell workspace-shell ${isDarkMode ? "admin-shell-dark" : "admin-shell-light"}`}>
      <div className="workspace-frame">
        <aside className="workspace-sidebar">
          <AdminSidebar {...sidebarProps} />
        </aside>
        <div className="workspace-main">
          <header className="workspace-header">
            <div className="workspace-breadcrumb">
              <button type="button" className="workspace-icon-button workspace-mobile-trigger" aria-label="Open admin navigation"
                aria-haspopup="dialog" onClick={() => drawerRef.current?.showModal()}>
                <Menu size={21} />
              </button>
              <span>Admin</span><span aria-hidden="true">/</span><strong>{active}</strong>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" className="workspace-icon-button" aria-label="Search admin pages"
                onClick={() => { setQuery(""); searchRef.current?.showModal(); searchInput.current?.focus(); }}>
                <Search size={18} aria-hidden="true" />
              </button>
              <button type="button" className="workspace-icon-button"
                aria-label={isDarkMode ? "Use light theme" : "Use dark theme"}
                onClick={() => {
                  setIsDarkMode(!isDarkMode);
                  try { localStorage.setItem("saksuuu_admin_theme", isDarkMode ? "light" : "dark"); } catch { /* Session only. */ }
                }}>
                {isDarkMode ? <Sun size={18} /> : <Moon size={18} />}
              </button>
              <Link className="workspace-storefront" href="/" target="_blank" rel="noopener noreferrer" aria-label="Open storefront in a new tab">
                <span className="hidden sm:inline">Storefront</span><ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            </div>
          </header>
          <main ref={contentRef} id="main-content" tabIndex={-1} className={`admin-content workspace-content ${contentClass}`}>
            <div className="admin-workspace">{children}</div>
          </main>
        </div>
      </div>
      <dialog ref={drawerRef} className="workspace-drawer" aria-label="Admin navigation"
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <AdminSidebar {...sidebarProps} mobile onNavigate={() => drawerRef.current?.close()} />
      </dialog>
      <dialog ref={searchRef} className="workspace-search" aria-label="Find an admin page"
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <div className="admin-command-input">
          <Search size={20} aria-hidden="true" />
          <input ref={searchInput} aria-label="Search admin pages" placeholder="Find an admin page" value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              const first = searchRef.current?.querySelector("a");
              if (event.key === "ArrowDown") { event.preventDefault(); first?.focus(); }
              if (event.key === "Enter") first?.click();
            }} />
          <button type="button" aria-label="Close page search" onClick={() => searchRef.current?.close()}><X size={18} /></button>
        </div>
        <div className="admin-command-results">
          {matches.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} onClick={() => searchRef.current?.close()}>
              <Icon size={17} aria-hidden="true" /><span>{label}</span><ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          ))}
          {!matches.length && <p className="admin-command-empty">No matching pages.</p>}
        </div>
      </dialog>
    </div>
  );
}
