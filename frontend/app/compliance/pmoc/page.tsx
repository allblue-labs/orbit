import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { OrbitLogo } from "@/components/brand/orbit-logo";
import { PmocGuidelinesDocument } from "@/components/compliance/pmoc-guidelines-document";
import { PMOC_GUIDELINES } from "@/components/compliance/pmoc-guidelines.content";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/routes";
import { pageOpenGraph } from "@/lib/seo";

export const metadata: Metadata = {
  title: "PMOC: diretrizes do Plano de Manutenção, Operação e Controle — Orbit",
  description: PMOC_GUIDELINES.summary,
  alternates: { canonical: "/compliance/pmoc" },
  openGraph: pageOpenGraph(
    "/compliance/pmoc",
    "Diretrizes de PMOC — Orbit",
    PMOC_GUIDELINES.summary,
  ),
};

/**
 * Diretrizes de PMOC — página institucional pública.
 *
 * Fora de `PROTECTED_PREFIXES`: abre sem sessão, como `/planos`. O texto vem
 * inteiro de `pmoc-guidelines.content.ts`; esta página só põe o cabeçalho
 * institucional em volta. Estática: não lê dado nenhum do backend.
 */
export default function PmocGuidelinesPage() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-xl print:static">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-y-2 px-4 py-3 sm:h-16 sm:flex-nowrap sm:px-6 sm:py-0">
          <Link
            href={ROUTES.home}
            aria-label="Orbit — início"
            className="rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <OrbitLogo />
          </Link>
          <div className="flex items-center gap-2 print:hidden">
            <Button asChild variant="ghost" size="sm">
              <Link href={ROUTES.login}>Entrar</Link>
            </Button>
            <Button asChild size="sm">
              <Link href={ROUTES.register}>
                Começar agora
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
        <PmocGuidelinesDocument />
      </main>
    </div>
  );
}
