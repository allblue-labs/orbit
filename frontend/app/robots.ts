import type { MetadataRoute } from "next";
import { isProductionSite, robotsFor } from "@/lib/seo";

/**
 * robots.txt gerado por requisição.
 *
 * Estático, ele seria assado no build — e a mesma imagem vai para a staging e
 * para a produção. Lendo `FRONTEND_ORIGIN` a cada requisição, a staging
 * responde `Disallow: /` e só `portal-orbit.com.br` libera os robôs.
 */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return robotsFor(isProductionSite());
}
