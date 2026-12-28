import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./storefront-theme.css";
import { cn } from "@/lib/utils";
import { ThemeToaster } from "@/components/ThemeToaster";
import { StorefrontThemeProvider } from "@/components/StorefrontThemeProvider";
import { TelegramMiniAppProvider } from "@/components/TelegramMiniAppProvider";
import { TikTokPixel } from "@/components/TikTokPixel";

const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "100 800",
  variable: "--font-jetbrains-mono",
  display: "swap",
  preload: false,
});

const kantumruyPro = localFont({
  src: "./fonts/kantumruy-pro-khmer.woff2",
  weight: "400 700",
  variable: "--font-kantumruy-pro",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.rieltopup.store"),
  title: {
    default: "Riel Topup",
    template: "%s | Riel Topup",
  },
  description:
    "Instant automated game top-up and social media services in Cambodia. Fast 24/7 delivery via KHQR.",
  keywords: [
    "Riel Topup",
    "Game Top Up",
    "Free Fire Diamonds",
    "PUBG Mobile UC",
    "Mobile Legends Diamonds",
    "MLBB Weekly Pass",
    "Honor of Kings Tokens",
    "Roblox Robux",
    "Instant Gaming Recharge",
  ],
  icons: {
    icon: [
      { url: "/favicon-riel-v2.ico", sizes: "any" },
      { url: "/images/riel-emblem-logo.webp", type: "image/webp", sizes: "512x512" },
    ],
  },
  openGraph: {
    title: "Riel Topup",
    description:
      "Instant automated game top-up and digital products in Cambodia. Fast 24/7 delivery via KHQR.",
    url: "https://www.rieltopup.store",
    siteName: "Riel Topup",
    images: [
      {
        url: "/images/riel-emblem-logo.webp",
        width: 512,
        height: 512,
        alt: "Riel Topup",
      },
    ],
    type: "website",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="km"
      suppressHydrationWarning
      className={cn(
        "h-full antialiased scroll-smooth bg-black dark",
        inter.variable,
        jetbrainsMono.variable,
        kantumruyPro.variable,
        "font-sans"
      )}
    >
      <body
        suppressHydrationWarning
        className="min-h-full flex flex-col bg-black text-foreground font-sans selection:bg-primary selection:text-primary-foreground"
      >
        <StorefrontThemeProvider>
          <TelegramMiniAppProvider>
            {children}
            <ThemeToaster />
          </TelegramMiniAppProvider>
        </StorefrontThemeProvider>
        <TikTokPixel pixelId={process.env.TIKTOK_PIXEL_ID || "DCOJKN3C77U8UQDTCOV0"} />
      </body>
    </html>
  );
}
