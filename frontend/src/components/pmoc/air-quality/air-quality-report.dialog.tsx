"use client";

/**
 * O laudo de qualidade do ar de uma avaliação — do parecer ao PDF, sem sair
 * do PMOC.
 *
 * ```text
 * 1. Dados da avaliação  → congelados no laudo; "Atualizar" refaz com o atual
 * 2. Parecer técnico     → texto do RT (obrigatório) e recomendações
 * 3. Aprovação do RT     → assinatura salva + registro profissional de quem
 *                          aprova: o RT do plano, ou o proprietário que
 *                          também é RT
 *    Depois de aprovado, qualquer um com acesso emite, baixa e compartilha.
 * 4. PDF                 → pré-visualizar antes; emitir, baixar, compartilhar
 * ```
 *
 * Antes, "Emitir laudo" abria o documento no estúdio genérico: lá o painel de
 * status oferecia transições que o servidor recusava, e não havia como colher
 * a assinatura do RT — o laudo nunca chegava ao PDF. O andamento agora é da
 * avaliação; o estúdio continua aberto para quem quiser ver o documento.
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { DraftPreviewDialog } from "@/components/documents/draft-preview-dialog";
import { PmocChip } from "@/components/pmoc/pmoc-presentation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { IssuedDocumentActions } from "@/documents/issued-document-actions";
import {
  useArtifactExecution,
  useSaveArtifactResponse,
} from "@/hooks/artifact-executions/use-artifact-executions";
import {
  useAvailableRenderers,
  useRenderState,
  useRequestRender,
} from "@/hooks/documents/use-documents";
import {
  useApprovePmocAirQualityReport,
  useIssuePmocAirQualityReport,
} from "@/hooks/pmoc/use-pmoc";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { ROUTES } from "@/lib/routes";
import { pmocService } from "@/services/pmoc.service";
import type { ArtifactExecution } from "@/types/artifact-executions";
import type { PmocAirQualityAssessmentReadModel } from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";
import { REPORT_STAGE, reportStage } from "./air-quality.model";

const PARECER = { sectionId: "parecer", fieldId: "parecer" } as const;
const RECOMENDACOES = {
  sectionId: "parecer",
  fieldId: "recomendacoes",
} as const;

function resposta(
  execution: ArtifactExecution | undefined,
  alvo: { sectionId: string; fieldId: string },
): string {
  const achada = execution?.responses.find(
    (r) => r.sectionId === alvo.sectionId && r.fieldId === alvo.fieldId,
  );
  return typeof achada?.value === "string" ? achada.value : "";
}

export function AirQualityReportDialog({
  planId,
  assessment,
  canApprove,
  canIssueReport,
  onClose,
}: {
  planId: string;
  assessment: PmocAirQualityAssessmentReadModel;
  /**
   * Quem pede aprova e assina: o RT do plano, ou o proprietário com a
   * responsabilidade técnica ligada no perfil profissional.
   */
  canApprove: boolean;
  canIssueReport: boolean;
  onClose: () => void;
}) {
  const laudo = assessment.report;
  const executionId = laudo?.artifactExecutionId ?? "";
  const execution = useArtifactExecution(executionId);
  const render = useRenderState(executionId, Boolean(laudo));
  const { defaultRenderer } = useAvailableRenderers();
  const salvar = useSaveArtifactResponse(executionId);
  const atualizar = useIssuePmocAirQualityReport(planId);
  const aprovar = useApprovePmocAirQualityReport(planId);
  const emitir = useRequestRender(executionId);
  const { formatDateTime } = useDateFormatters();

  const renderStatus = render.data?.renderStatus ?? laudo?.renderStatus;
  const etapa = reportStage(laudo, renderStatus);

  /* O cartão mostra a etapa a partir da visão do plano: quando o PDF fica
     pronto aqui, ela é recarregada para o botão dizer "Laudo emitido". */
  const queryClient = useQueryClient();
  const arquivoPronto = renderStatus === "READY";
  useEffect(() => {
    if (arquivoPronto && laudo?.renderStatus !== "READY")
      void queryClient.invalidateQueries({
        queryKey: pmocService.keys.airQuality(planId),
      });
  }, [arquivoPronto, laudo?.renderStatus, planId, queryClient]);
  const aprovado =
    etapa !== "none" && etapa !== "draft" && etapa !== "outdated";

  const [parecer, setParecer] = useState("");
  const [recomendacoes, setRecomendacoes] = useState("");
  const [carregado, setCarregado] = useState<string | null>(null);
  /* O texto salvo entra nos campos uma vez por laudo; depois é a pessoa quem
     escreve — recarregar a execução não apaga o que ela está digitando. Um
     laudo atualizado é outro documento (outro id): os campos recarregam. */
  if (execution.data && carregado !== execution.data.id) {
    setCarregado(execution.data.id);
    setParecer(resposta(execution.data, PARECER));
    setRecomendacoes(resposta(execution.data, RECOMENDACOES));
  }

  const salvoParecer = resposta(execution.data, PARECER);
  const salvoRecomendacoes = resposta(execution.data, RECOMENDACOES);
  const alterado =
    parecer.trim() !== salvoParecer.trim() ||
    recomendacoes.trim() !== salvoRecomendacoes.trim();
  const semParecer = parecer.trim().length === 0;

  const salvarTexto = async () => {
    if (parecer.trim() !== salvoParecer.trim())
      await salvar.mutateAsync({ ...PARECER, value: parecer.trim() });
    if (recomendacoes.trim() !== salvoRecomendacoes.trim())
      await salvar.mutateAsync({
        ...RECOMENDACOES,
        value: recomendacoes.trim(),
      });
  };

  const aprovarEEmitir = async () => {
    if (alterado) await salvarTexto();
    await aprovar.mutateAsync(assessment.id);
    emitir.mutate({});
  };

  const medicoes = assessment.measurements;
  const fora = medicoes.filter((m) => m.outcome === "OUTSIDE").length;
  const semLimite = medicoes.filter((m) => m.outcome === "NO_REFERENCE").length;
  const abertas = medicoes
    .flatMap((m) => m.correctiveActions)
    .filter((a) => a.status === "OPEN").length;
  const assinatura = execution.data?.signatures.find((s) => !s.revokedAt);

  return (
    <Dialog open onOpenChange={(aberto) => (aberto ? null : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            Laudo de qualidade do ar
            <PmocChip presentation={REPORT_STAGE[etapa]} />
          </DialogTitle>
          <DialogDescription>
            Coleta de {formatDateTime(assessment.collectedAt)}
            {laudo ? ` · ${laudo.code}` : ""}. O laudo traz os ambientes, cada
            medição com o limite declarado pelo RT, as não conformidades e as
            ações corretivas desta avaliação.
          </DialogDescription>
        </DialogHeader>

        {!laudo ? (
          <p className="text-sm text-muted-foreground">
            Este laudo ainda não foi preparado.
          </p>
        ) : execution.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <ol className="space-y-5">
            {/* 1 — Dados da avaliação */}
            <Etapa
              numero={1}
              titulo="Dados da avaliação"
              feita={!laudo.outdated}
            >
              <p className="text-sm text-muted-foreground">
                {medicoes.length} medição{medicoes.length === 1 ? "" : "ões"}
                {fora ? ` · ${fora} fora do limite` : ""}
                {semLimite ? ` · ${semLimite} sem limite declarado` : ""}
                {abertas
                  ? ` · ${abertas} ação${abertas === 1 ? "" : "ões"} corretiva${abertas === 1 ? "" : "s"} aberta${abertas === 1 ? "" : "s"}`
                  : ""}
                .
              </p>
              {laudo.outdated ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                  Este laudo foi preparado no modelo anterior (um valor médio
                  por parâmetro). Atualize-o para usar o modelo atual, com cada
                  medição, limites, resultado e ações corretivas. O parecer já
                  escrito é mantido.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Os dados entram no laudo como estavam quando ele foi
                  preparado. Alterou limites ou ações depois? Atualize antes de
                  aprovar.
                </p>
              )}
              {!aprovado && canIssueReport ? (
                <Button
                  size="sm"
                  variant={laudo.outdated ? "default" : "outline"}
                  disabled={atualizar.isPending}
                  onClick={() =>
                    atualizar.mutate({
                      assessmentId: assessment.id,
                      refresh: true,
                    })
                  }
                >
                  {atualizar.isPending ? (
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1 h-4 w-4" />
                  )}
                  Atualizar com a avaliação
                </Button>
              ) : null}
              <MutationError error={atualizar.error} />
            </Etapa>

            {/* 2 — Parecer */}
            <Etapa
              numero={2}
              titulo="Parecer técnico"
              feita={salvoParecer.trim().length > 0}
            >
              <div className="space-y-1">
                <Label required htmlFor="aq-laudo-parecer">
                  Parecer
                </Label>
                <Textarea
                  id="aq-laudo-parecer"
                  rows={5}
                  maxLength={8000}
                  disabled={aprovado || laudo.outdated}
                  value={parecer}
                  onChange={(e) => setParecer(e.target.value)}
                  placeholder="Ex.: Os parâmetros de conforto ficaram dentro dos limites adotados. O CO2 na recepção ficou acima do limite no horário de pico; a renovação de ar foi ajustada (ver ações corretivas)."
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="aq-laudo-recomendacoes">Recomendações</Label>
                <Textarea
                  id="aq-laudo-recomendacoes"
                  rows={3}
                  maxLength={8000}
                  disabled={aprovado || laudo.outdated}
                  value={recomendacoes}
                  onChange={(e) => setRecomendacoes(e.target.value)}
                  placeholder="Ex.: Nova coleta de CO2 na recepção em 30 dias."
                />
              </div>
              {!aprovado ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!alterado || salvar.isPending || laudo.outdated}
                  onClick={() => void salvarTexto()}
                >
                  {salvar.isPending ? (
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  ) : null}
                  {alterado ? "Salvar parecer" : "Parecer salvo"}
                </Button>
              ) : null}
              <MutationError error={salvar.error} />
            </Etapa>

            {/* 3 — Aprovação do RT */}
            <Etapa
              numero={3}
              titulo="Aprovação do responsável técnico"
              feita={aprovado}
            >
              {aprovado ? (
                <p className="flex items-center gap-1 text-sm">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  Aprovado e assinado
                  {assinatura ? ` por ${assinatura.signerName}` : ""}
                  {laudo.approvedAt
                    ? ` em ${formatDateTime(laudo.approvedAt)}`
                    : ""}
                  .
                </p>
              ) : canApprove ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Ao aprovar, sua assinatura salva em Minha Conta e seu
                    registro profissional entram no laudo, e o PDF é gerado.
                    Depois disso o laudo não muda.
                  </p>
                  <Button
                    size="sm"
                    disabled={
                      semParecer ||
                      laudo.outdated ||
                      aprovar.isPending ||
                      salvar.isPending
                    }
                    onClick={() => void aprovarEEmitir()}
                  >
                    {aprovar.isPending ? (
                      <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="mr-1 h-4 w-4" />
                    )}
                    Aprovar, assinar e emitir PDF
                  </Button>
                  {semParecer ? (
                    <p className="text-xs text-muted-foreground">
                      Escreva o parecer para aprovar.
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Aguardando o responsável técnico do plano aprovar e assinar —
                  com a conta dele. Você pode deixar o parecer escrito para ele
                  revisar. O proprietário também aprova quando tem a
                  responsabilidade técnica ligada no perfil profissional (Equipe
                  › membro), com registro de conselho e assinatura salvos.
                </p>
              )}
              <MutationError error={aprovar.error} />
            </Etapa>

            {/* 4 — PDF */}
            <Etapa numero={4} titulo="PDF do laudo" feita={etapa === "issued"}>
              <div className="flex flex-wrap items-center gap-2">
                {defaultRenderer ? (
                  <DraftPreviewDialog
                    executionId={executionId}
                    renderer={defaultRenderer}
                    disabled={laudo.outdated}
                  />
                ) : null}
                {etapa === "issued" ? (
                  <IssuedDocumentActions
                    executionId={executionId}
                    renderStatus="READY"
                    code={laudo.code}
                    title={execution.data?.title ?? laudo.code}
                    variant="full"
                  />
                ) : etapa === "rendering" || emitir.isPending ? (
                  <span className="flex items-center gap-1 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Gerando o PDF…
                  </span>
                ) : aprovado ? (
                  <Button size="sm" onClick={() => emitir.mutate({})}>
                    <FileText className="mr-1 h-4 w-4" />
                    {etapa === "failed"
                      ? "Gerar o PDF novamente"
                      : "Emitir PDF"}
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    O PDF é emitido depois da aprovação do RT. Antes, use a
                    pré-visualização para conferir.
                  </span>
                )}
              </div>
              {etapa === "failed" && render.data?.error ? (
                <p className="text-xs text-destructive">{render.data.error}</p>
              ) : null}
              <MutationError error={emitir.error} />
            </Etapa>
          </ol>
        )}

        {laudo ? (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            O documento também fica em{" "}
            <Link
              className="underline underline-offset-2"
              href={`${ROUTES.executions}/${laudo.artifactExecutionId}`}
            >
              Documentos
            </Link>
            .
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Etapa({
  numero,
  titulo,
  feita,
  children,
}: {
  numero: number;
  titulo: string;
  feita: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="space-y-2">
      <h5 className="flex items-center gap-2 text-sm font-medium">
        {feita ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
        ) : (
          <span className="flex h-4 w-4 items-center justify-center rounded-full border text-[10px] tabular-nums text-muted-foreground">
            {numero}
          </span>
        )}
        {titulo}
      </h5>
      <div className="space-y-2 pl-6">{children}</div>
    </li>
  );
}
