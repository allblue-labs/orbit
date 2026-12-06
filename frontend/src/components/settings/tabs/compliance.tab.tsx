"use client";

/**
 * Compliance — onde a organização encontra as diretrizes institucionais.
 *
 * Só aponta para a página pública: o texto mora em
 * `components/compliance/pmoc-guidelines.content.ts` e não é repetido aqui.
 * A aba herda o portão de Configurações (`organization.read`); o documento é
 * público e não precisa de outra permissão.
 */
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";

import { PanelFrame } from "@/components/panels";
import { Button } from "@/components/ui/button";
import { formatGuidelineDate } from "@/components/compliance/pmoc-guidelines-document";
import { PMOC_GUIDELINES } from "@/components/compliance/pmoc-guidelines.content";
import { ROUTES } from "@/lib/routes";

export function ComplianceSettingsTab() {
  return (
    <PanelFrame
      panelId="settings-compliance-pmoc"
      title="Diretrizes de PMOC"
      description="Documento público do Orbit sobre o Plano de Manutenção, Operação e Controle"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <ShieldCheck className="size-6 shrink-0 text-primary" aria-hidden />
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Explica como o Orbit apoia a elaboração, a execução e a
            rastreabilidade do PMOC, o que cabe ao contratante e ao responsável
            técnico, e as referências oficiais usadas. Última revisão em{" "}
            {formatGuidelineDate(PMOC_GUIDELINES.revisedOn)}.
          </p>
          <Button asChild size="sm">
            <Link href={ROUTES.pmocGuidelines}>
              Ler diretrizes de PMOC
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
    </PanelFrame>
  );
}
