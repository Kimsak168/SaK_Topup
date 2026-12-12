import "server-only";
import { Setting } from "@/models/Setting";
import { cachePublicQuery, SETTINGS_TAG } from "./cacheService";
import { catalogueQuery, withCatalogueTimeout } from "./catalogueTiming";

const DEFAULT_PUBLIC_LOGO_URL = "/images/riel-emblem-logo.webp";

export const getPublicLogoUrl = cachePublicQuery("logo", SETTINGS_TAG, async () =>
  withCatalogueTimeout(catalogueQuery("logo", async () => {
    const setting = await Setting.findOne({ key: "general" }).select("logoUrl").maxTimeMS(4000).lean();
    const logoUrl = setting?.logoUrl?.trim();
    if (!logoUrl) return null;

    const normalizedLogoUrl = logoUrl.toLowerCase();
    if (
      normalizedLogoUrl.includes("asura-store-logo.webp") ||
      normalizedLogoUrl.includes("/images/logo.webp") ||
      /riel-topup-logo\.(?:png|webp)/.test(normalizedLogoUrl)
    ) {
      return DEFAULT_PUBLIC_LOGO_URL;
    }

    return logoUrl;
  }))
);
