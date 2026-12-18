import type { MetadataRoute } from "next";
import { isProductionSite, sitemapFor } from "@/lib/seo";

/** Sitemap só das páginas públicas; vazio fora de produção. */
export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapFor(isProductionSite());
}
