import type { Metadata } from "next";
import { headers } from "next/headers";
import { LandingContent } from "@/components/landing/landing-content";
import { carregarCatalogoPublico } from "@/server/public-plan-catalog";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  landingJsonLd,
  pageOpenGraph,
  serializeJsonLd,
} from "@/lib/seo";

export const metadata: Metadata = {
  title: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: pageOpenGraph("/", DEFAULT_TITLE, DEFAULT_DESCRIPTION),
};

/**
 * Landing.
 *
 * Server Component fino: lê o catálogo público de planos — uma chamada, no
 * servidor — e entrega para o conteúdo, que é de cliente por causa das
 * animações. A separação existe para que a seção de Planos chegue renderizada,
 * e não depois da hidratação.
 */
/**
 * Renderizada a cada requisição.
 *
 * O catálogo de planos vem do backend, e o backend não existe durante o build:
 * gerar esta página estaticamente faria a compilação depender de um servidor
 * no ar — e assaria os preços de um instante no HTML publicado.
 *
 * O custo é pequeno porque a leitura do catálogo é cacheada por cinco minutos
 * no nível do `fetch`: muitas visitas, uma ida ao backend.
 */
export const dynamic = "force-dynamic";

export default async function LandingPage() {
  const catalog = await carregarCatalogoPublico();
  const nonce = (await headers()).get("x-orbit-csp-nonce") ?? undefined;
  return (
    <>
      {/* Dados estruturados para o Google: organização, site e produto. */}
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(landingJsonLd(catalog)),
        }}
      />
      <LandingContent catalog={catalog} />
    </>
  );
}
