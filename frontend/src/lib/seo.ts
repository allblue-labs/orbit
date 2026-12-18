/**
 * SEO do Orbit — o que os buscadores podem ver, e onde.
 *
 * ## Só produção é indexável
 *
 * A mesma imagem do frontend roda em produção (`portal-orbit.com.br`), na
 * staging (`orbit.allblue-labs.com`) e em máquinas locais. Quem decide se o
 * site se apresenta aos robôs é `FRONTEND_ORIGIN`, lido **em tempo de
 * execução**: só quando ele é exatamente a origem de produção o site libera
 * indexação. Qualquer outro valor — staging, localhost, variável ausente —
 * responde `Disallow: /` no robots.txt, `noindex` no HTML e `X-Robots-Tag`
 * no cabeçalho. O erro possível de configuração é, portanto, sumir do Google;
 * nunca publicar a staging.
 *
 * Não se usa o `Host` da requisição: atrás do ingress e da Cloudflare ele
 * depende de como cada proxy repassa o cabeçalho, e um engano ali tiraria a
 * produção do ar nas buscas sem nenhum sinal visível.
 *
 * ## Lista de permissão, não de bloqueio
 *
 * São indexáveis só as páginas institucionais listadas em
 * `INDEXABLE_PATHS`. Toda rota nova nasce `noindex` até alguém decidir
 * expô-la — esquecer de bloquear uma área privada não a publica.
 */
import type { MetadataRoute } from "next";
import type { PlanCatalog } from "@/types/billing";
import { LANDING_FAQ } from "@/components/landing/landing-faq";

export const SITE_ORIGIN = "https://portal-orbit.com.br";
export const SITE_NAME = "Orbit";

/** Cabeçalho para tudo que não deve aparecer em busca. */
export const NOINDEX_HEADER = "noindex, nofollow, noarchive";

/** `true` apenas no deploy de produção (`FRONTEND_ORIGIN` = portal-orbit.com.br). */
export function isProductionSite(
  frontendOrigin: string | undefined = process.env.FRONTEND_ORIGIN,
): boolean {
  if (!frontendOrigin) return false;
  // FRONTEND_ORIGIN aceita lista separada por vírgula; a primeira é a pública.
  const first = frontendOrigin.split(",")[0]?.trim().replace(/\/+$/, "");
  return first === SITE_ORIGIN;
}

/** Páginas públicas que podem ser indexadas (e entram no sitemap). */
export const INDEXABLE_PATHS = [
  "/",
  "/planos",
  "/compliance/pmoc",
  "/cadastro",
  "/login",
  "/legal/termos",
  "/legal/privacidade",
] as const;

export function isIndexablePath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return (INDEXABLE_PATHS as readonly string[]).includes(path);
}

/**
 * Caminhos fora do alcance dos robôs mesmo em produção.
 *
 * Áreas logadas, painel da plataforma, portal do cliente, BFF e todos os
 * links com token (orçamento, contrato, convite, redefinição de senha,
 * etiqueta QR). Essas rotas também respondem `X-Robots-Tag: noindex`, que é
 * o que de fato impede a indexação de um endereço que vazou por um link.
 *
 * `/_next/` fica liberado: o Google precisa do CSS e do JS para avaliar a
 * página.
 */
export const DISALLOWED_PREFIXES = [
  "/api/",
  "/dashboard",
  "/operacoes",
  "/artefatos",
  "/execucoes",
  "/documentos",
  "/agenda",
  "/ativos",
  "/catalogo",
  "/catalogos",
  "/equipe",
  "/financeiro",
  "/orcamentos",
  "/relatorios",
  "/configuracoes",
  "/perfil",
  "/organizacao",
  "/clientes",
  "/chamados",
  "/notificacoes",
  "/feedback",
  "/connect",
  "/pmoc",
  "/rvt",
  "/q/",
  "/plataforma",
  "/design-system",
  "/portal",
  "/proposta/",
  "/contrato/",
  "/convite",
  "/confirmar-email",
  "/recuperar-senha",
  "/redefinir-senha",
  "/legal/*/", // versões antigas dos termos: só a vigente é indexada
] as const;

export function robotsFor(production: boolean): MetadataRoute.Robots {
  if (!production) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...DISALLOWED_PREFIXES],
    },
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  };
}

const SITEMAP_PRIORITY: Record<(typeof INDEXABLE_PATHS)[number], number> = {
  "/": 1,
  "/planos": 0.9,
  "/compliance/pmoc": 0.8,
  "/cadastro": 0.7,
  "/login": 0.3,
  "/legal/termos": 0.2,
  "/legal/privacidade": 0.2,
};

export function sitemapFor(production: boolean): MetadataRoute.Sitemap {
  if (!production) return [];
  return INDEXABLE_PATHS.map((path) => ({
    url: path === "/" ? SITE_ORIGIN : `${SITE_ORIGIN}${path}`,
    changeFrequency: path.startsWith("/legal") ? "yearly" : "weekly",
    priority: SITEMAP_PRIORITY[path],
  }));
}

/**
 * Termos de busca do público do Orbit.
 *
 * O Google ignora `<meta name="keywords">`; o Bing ainda lê. O que pesa de
 * verdade é o mesmo vocabulário aparecer em título, descrição e texto da
 * página — por isso esta lista também orienta o texto da landing.
 */
export const SEO_KEYWORDS = [
  "software de gestão para refrigeração",
  "software para climatização",
  "sistema para empresa de ar condicionado",
  "software HVAC-R",
  "HVAC-R",
  "gestão de serviços de refrigeração",
  "ordem de serviço refrigeração",
  "aplicativo de ordem de serviço",
  "PMOC",
  "software PMOC",
  "plano de manutenção, operação e controle",
  "manutenção preventiva de ar condicionado",
  "gestão de técnicos de campo",
  "app para técnico de refrigeração",
  "relatório técnico de ar condicionado",
  "orçamento de ar condicionado",
  "controle de equipamentos de climatização",
  "câmara fria",
  "refrigeração comercial",
] as const;

export const DEFAULT_TITLE =
  "Orbit | Software de gestão para refrigeração e climatização (HVAC-R)";
export const DEFAULT_DESCRIPTION =
  "Software de gestão para empresas de refrigeração e climatização: ordens de serviço, PMOC, visitas técnicas, orçamentos e app do técnico que funciona offline. Do chamado ao relatório assinado.";

type JsonLd = Record<string, unknown>;

/**
 * Dados estruturados da landing: organização, site e o produto.
 *
 * As ofertas saem do catálogo público — o mesmo que a página mostra. Preço
 * em dado estruturado que não bate com a página é motivo de penalidade.
 */
export function landingJsonLd(catalog: PlanCatalog | null): JsonLd {
  const prices = (catalog?.plans ?? [])
    .filter((plan) => plan.isActive !== false)
    .map((plan) => Number(plan.monthlyPrice))
    .filter((price) => Number.isFinite(price) && price > 0);

  const application: JsonLd = {
    "@type": "SoftwareApplication",
    "@id": `${SITE_ORIGIN}/#software`,
    name: SITE_NAME,
    url: SITE_ORIGIN,
    description: DEFAULT_DESCRIPTION,
    applicationCategory: "BusinessApplication",
    applicationSubCategory:
      "Gestão de serviços de refrigeração e climatização (HVAC-R)",
    operatingSystem: "Web, Android, iOS",
    inLanguage: "pt-BR",
    publisher: { "@id": `${SITE_ORIGIN}/#organization` },
    featureList: [
      "Ordens de serviço do chamado à assinatura do cliente",
      "PMOC com agenda recorrente e documentos",
      "Visitas técnicas recorrentes",
      "Aplicativo do técnico com funcionamento offline",
      "Cadastro de clientes e equipamentos com etiqueta QR",
      "Orçamentos, financeiro e relatórios gerenciais",
    ],
  };
  if (prices.length > 0) {
    application.offers = {
      "@type": "AggregateOffer",
      priceCurrency: catalog?.plans[0]?.currency?.toUpperCase() || "BRL",
      lowPrice: Math.min(...prices).toFixed(2),
      highPrice: Math.max(...prices).toFixed(2),
      offerCount: prices.length,
      url: `${SITE_ORIGIN}/planos`,
    };
  }

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_ORIGIN}/#organization`,
        name: SITE_NAME,
        url: SITE_ORIGIN,
        logo: `${SITE_ORIGIN}/orbit_logo.png`,
        areaServed: { "@type": "Country", name: "Brasil" },
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_ORIGIN}/#website`,
        url: SITE_ORIGIN,
        name: SITE_NAME,
        inLanguage: "pt-BR",
        publisher: { "@id": `${SITE_ORIGIN}/#organization` },
      },
      application,
      {
        "@type": "FAQPage",
        "@id": `${SITE_ORIGIN}/#perguntas`,
        mainEntity: LANDING_FAQ.map((item) => ({
          "@type": "Question",
          name: item.pergunta,
          acceptedAnswer: { "@type": "Answer", text: item.resposta },
        })),
      },
    ],
  };
}

/** Serializa JSON-LD sem permitir que um texto feche a tag `<script>`. */
export function serializeJsonLd(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * Open Graph de uma página pública.
 *
 * O Next substitui o objeto `openGraph` do layout inteiro quando a página
 * declara o seu, então nome do site, idioma e tipo vão de novo aqui. A imagem
 * vem de `app/opengraph-image.png`.
 */
export function pageOpenGraph(
  path: string,
  title: string,
  description: string,
): NonNullable<import("next").Metadata["openGraph"]> {
  return {
    url: path,
    title,
    description,
    siteName: SITE_NAME,
    locale: "pt_BR",
    type: "website",
  };
}
