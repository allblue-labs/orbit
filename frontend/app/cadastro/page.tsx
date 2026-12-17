import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageOpenGraph } from "@/lib/seo";

import { SignupContent } from "@/components/auth/signup-content";
import { carregarCatalogoPublico } from "@/server/public-plan-catalog";
import { signupPlanSelection } from "@/lib/signup-plan-selection";
import { backendJson } from "@/server/backend-client";
import type { LegalDocumentReadModel } from "@/types/contracts/modules/legal/legal.read-models";

const title =
  "Criar conta no Orbit — software para refrigeração e climatização";
const description =
  "Abra a conta da sua empresa de refrigeração ou climatização no Orbit e escolha o plano da operação. Confira as condições de avaliação de cada plano.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/cadastro" },
  openGraph: pageOpenGraph("/cadastro", title, description),
};

export const dynamic = "force-dynamic";

export default async function CadastroPage({
  searchParams,
}: {
  searchParams: Promise<{
    plano?: string | string[];
    periodicidade?: string | string[];
  }>;
}) {
  const [catalog, query, terms, requestHeaders] = await Promise.all([
    carregarCatalogoPublico(),
    searchParams,
    backendJson<LegalDocumentReadModel>({ path: "/legal/documents/termos" }),
    headers(),
  ]);
  const selection = signupPlanSelection(
    catalog,
    query.plano,
    query.periodicidade,
  );
  return (
    <SignupContent
      key={`${selection.planKey}:${selection.billingInterval}:${terms.version}`}
      catalog={catalog}
      legalVersion={terms.version}
      initialSelection={selection}
      turnstileSiteKey={process.env.TURNSTILE_SITE_KEY?.trim()}
      turnstileRequired={process.env.TURNSTILE_REQUIRED === "true"}
      turnstileNonce={requestHeaders.get("x-orbit-csp-nonce") ?? undefined}
    />
  );
}
