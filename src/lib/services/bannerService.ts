import "server-only";
import { cache } from "react";
import { Banner } from "@/models/Banner";
import { cachePublicQuery, BANNERS_TAG } from "./cacheService";
import { catalogueQuery, withCatalogueTimeout } from "./catalogueTiming";
import { versionImageUrl } from "@/lib/blob-shared";

export interface PublicBanner {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  imageUrl: string;
  targetUrl: string;
  ctaText: string;
  accentColor: string;
}

const legacyBannerStore = "https://9bzwjnv1fayr5odz.public.blob.vercel-storage.com/banners/";
const bundledBannerImages = new Map([
  [`${legacyBannerStore}12257984_4945797-ka5y18tn2zc.png`, "/images/riel-welcome-banner.webp"],
  [`${legacyBannerStore}banner-6b12fcc41c9a0ebbec6fc15-sgyx3c89jv.webp`, "/images/freefire.webp"],
  [`${legacyBannerStore}banner-6b12fcdc1c9a0ebbec6fc16-iws9sv4en9g.webp`, "/images/mlbb.webp"],
  [`${legacyBannerStore}banner-6b12fd1e1c9a0ebbec6fc16-395q5oqpwnh.webp`, "/images/pubgm-banner.webp"],
]);

const readBanners = cache(cachePublicQuery("banners", BANNERS_TAG, async (): Promise<PublicBanner[]> =>
  withCatalogueTimeout(catalogueQuery("banners", async () => {
    const banners = await Banner.find({ isActive: true })
      .select("title subtitle badge imageUrl targetUrl ctaText accentColor sortOrder updatedAt")
      .sort({ sortOrder: 1, createdAt: -1 }).limit(4).maxTimeMS(4000).lean();

    return banners.map(banner => ({
      id: String(banner._id), title: banner.title || "", subtitle: banner.subtitle ?? "",
      badge: banner.badge ?? "", targetUrl: banner.targetUrl ?? "", ctaText: banner.ctaText ?? "",
      accentColor: banner.accentColor || "pink",
      imageUrl: bundledBannerImages.get(banner.imageUrl) ?? versionImageUrl(banner.imageUrl, banner.updatedAt),
    }));
  }))
));

export async function getPublicBanners(): Promise<PublicBanner[]> {
  return readBanners();
}
