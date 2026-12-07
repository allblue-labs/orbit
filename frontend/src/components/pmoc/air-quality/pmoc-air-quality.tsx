"use client";

/**
 * Aba "Qualidade do ar" do PMOC.
 *
 * ```text
 * resumo do plano  → avaliações válidas, fora da referência, ações abertas
 * avaliação        → coleta (data, quem coletou, laboratório, laudo)
 *   └ medição      → ambiente, parâmetro, valor + unidade, método, limite
 *       └ ação     → o que fazer, quem, até quando, como foi comprovado
 * anexos           → laudo em PDF e fotos, só por URL assinada
 * ```
 *
 * O Orbit não traz limites: sem a declaração do responsável técnico a medição
 * fica "Sem referência". Só o RT atual do plano declara limites, e a tela
 * esconde os campos para os demais — o servidor recusa de qualquer forma.
 */
import { useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Download,
  FileText,
  FileUp,
  Loader2,
  Plus,
  ShieldCheck,
  Wrench,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { PanelError } from "@/components/panels";
import { PmocChip } from "@/components/pmoc/pmoc-presentation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUpload } from "@/hooks/api/use-transfer";
import {
  useIssuePmocAirQualityReport,
  usePmocAirQuality,
} from "@/hooks/pmoc/use-pmoc";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { browserUrlFor } from "@/lib/backend-url";
import { useSession } from "@/providers/session-provider";
import { pmocService } from "@/services/pmoc.service";
import type {
  PmocAirQualityAssessmentReadModel,
  PmocAirQualityMeasurementReadModel,
  PmocAirQualityOverviewReadModel,
} from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";
import {
  OUTCOME,
  REPORT_STAGE,
  formatLimit,
  formatMeasured,
  reportStage,
} from "./air-quality.model";
import { AirQualityReportDialog } from "./air-quality-report.dialog";
import { RecordAssessmentDialog } from "./air-quality-record.dialog";
import {
  LimitDialog,
  OpenActionDialog,
  ResolveActionDialog,
  VoidAssessmentDialog,
} from "./air-quality-actions.dialogs";

const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const MAX_BYTES = 20 * 1024 * 1024;

type Dialogo =
  | { kind: "record" }
  | { kind: "limit"; measurement: PmocAirQualityMeasurementReadModel }
  | { kind: "action"; measurement: PmocAirQualityMeasurementReadModel }
  | {
      kind: "resolve";
      actionId: string;
      origin: PmocAirQualityAssessmentReadModel;
    }
  | { kind: "void"; assessment: PmocAirQualityAssessmentReadModel }
  | null;

export function PmocAirQualityPanel({ planId }: { planId: string }) {
  const visao = usePmocAirQuality(planId);
  const session = useSession();
  const canManage = session.hasPermission("pmoc.manage");
  /* O laudo é um documento do estúdio: criar exige também essa permissão. */
  const canIssueReport =
    canManage && session.hasPermission("artifact_executions.create");
  const [dialogo, setDialogo] = useState<Dialogo>(null);

  if (visao.isPending)
    return (
      <div className="space-y-3">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  if (visao.error)
    return (
      <PanelError error={visao.error} onRetry={() => void visao.refetch()} />
    );
  if (!visao.data) return null;
  const data = visao.data;
  const fechar = () => setDialogo(null);

  return (
    <div className="space-y-4">
      <Summary overview={data} />

      {data.environments.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          Cadastre os ambientes climatizados na documentação técnica do plano
          (Editar plano) para registrar medições por ambiente.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {data.canDefineLimits
            ? "Você é o responsável técnico deste plano: os limites e a referência técnica de cada medição são seus."
            : "Os limites de cada medição são declarados pelo responsável técnico do plano."}
        </p>
        {canManage ? (
          <Button
            size="sm"
            onClick={() => setDialogo({ kind: "record" })}
            disabled={data.environments.length === 0}
          >
            <Plus className="mr-1 h-4 w-4" />
            Registrar avaliação
          </Button>
        ) : null}
      </div>

      {data.assessments.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          Nenhuma avaliação de qualidade do ar registrada neste plano.
        </p>
      ) : (
        <ul className="space-y-4">
          {data.assessments.map((assessment) => (
            <AssessmentCard
              key={assessment.id}
              planId={planId}
              assessment={assessment}
              canManage={canManage}
              canIssueReport={canIssueReport}
              canDefineLimits={data.canDefineLimits}
              canApproveReport={data.canApproveReport}
              onDialog={setDialogo}
            />
          ))}
        </ul>
      )}

      {dialogo?.kind === "record" ? (
        <RecordAssessmentDialog
          planId={planId}
          overview={data}
          onClose={fechar}
        />
      ) : null}
      {dialogo?.kind === "limit" ? (
        <LimitDialog
          planId={planId}
          measurement={dialogo.measurement}
          onClose={fechar}
        />
      ) : null}
      {dialogo?.kind === "action" ? (
        <OpenActionDialog
          planId={planId}
          measurement={dialogo.measurement}
          onClose={fechar}
        />
      ) : null}
      {dialogo?.kind === "resolve" ? (
        <ResolveActionDialog
          planId={planId}
          actionId={dialogo.actionId}
          candidates={data.assessments.filter(
            (a) =>
              a.status === "RECORDED" &&
              a.collectedAt > dialogo.origin.collectedAt,
          )}
          onClose={fechar}
        />
      ) : null}
      {dialogo?.kind === "void" ? (
        <VoidAssessmentDialog
          planId={planId}
          assessment={dialogo.assessment}
          onClose={fechar}
        />
      ) : null}
    </div>
  );
}

function Summary({ overview }: { overview: PmocAirQualityOverviewReadModel }) {
  const { formatDateTime } = useDateFormatters();
  const s = overview.summary;
  const itens: { label: string; value: string; alerta?: boolean }[] = [
    { label: "Avaliações válidas", value: String(s.assessments) },
    {
      label: "Última coleta",
      value: s.lastCollectedAt ? formatDateTime(s.lastCollectedAt) : "—",
    },
    {
      label: "Fora da referência",
      value: String(s.measurementsOutside),
      alerta: s.measurementsOutside > 0,
    },
    {
      label: "Sem referência",
      value: String(s.measurementsWithoutReference),
    },
    {
      label: "Ações abertas",
      value:
        s.overdueActions > 0
          ? `${s.openActions} (${s.overdueActions} vencida${s.overdueActions === 1 ? "" : "s"})`
          : String(s.openActions),
      alerta: s.overdueActions > 0,
    },
    {
      label: "Fora sem ação",
      value: String(s.outsideWithoutAction),
      alerta: s.outsideWithoutAction > 0,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 rounded-xl border p-4 sm:grid-cols-3 lg:grid-cols-6">
      {itens.map((item) => (
        <div key={item.label} className="space-y-1">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd
            className={
              item.alerta
                ? "flex items-center gap-1 font-medium tabular-nums text-destructive"
                : "font-medium tabular-nums"
            }
          >
            {item.alerta ? <AlertTriangle className="h-3.5 w-3.5" /> : null}
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function AssessmentCard({
  planId,
  assessment,
  canManage,
  canIssueReport,
  canDefineLimits,
  canApproveReport,
  onDialog,
}: {
  planId: string;
  assessment: PmocAirQualityAssessmentReadModel;
  canManage: boolean;
  canIssueReport: boolean;
  canDefineLimits: boolean;
  /** RT do plano, ou proprietário com a responsabilidade técnica ligada. */
  canApproveReport: boolean;
  onDialog: (dialogo: Dialogo) => void;
}) {
  const { formatDateTime, formatDate } = useDateFormatters();
  const anulada = assessment.status === "VOIDED";
  const ativa = !anulada;
  const emitir = useIssuePmocAirQualityReport(planId);
  const laudo = assessment.report;
  const [laudoAberto, setLaudoAberto] = useState(false);

  return (
    <li
      className={
        anulada
          ? "space-y-3 rounded-xl border border-dashed p-4 opacity-75"
          : "space-y-3 rounded-xl border p-4"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h4 className="font-medium">
            Coleta de {formatDateTime(assessment.collectedAt)}
          </h4>
          <p className="text-sm text-muted-foreground">
            Coletado por {assessment.collector.name}
            {assessment.laboratoryName ? ` · ${assessment.laboratoryName}` : ""}
            {assessment.laboratoryAccreditation
              ? ` (${assessment.laboratoryAccreditation})`
              : ""}
            {assessment.reportNumber
              ? ` · Laudo ${assessment.reportNumber}`
              : ""}
          </p>
          {assessment.referenceStandard ? (
            <p className="text-xs text-muted-foreground">
              Referência informada: {assessment.referenceStandard}
            </p>
          ) : null}
          {assessment.notes ? (
            <p className="whitespace-pre-line text-sm">{assessment.notes}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {anulada ? (
            <PmocChip
              presentation={{
                label: "Anulada",
                tone: "neutral",
                description: assessment.voided?.reason,
              }}
            />
          ) : null}
          {laudo ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setLaudoAberto(true)}
            >
              <FileText className="mr-1 h-4 w-4" />
              Laudo
              <PmocChip
                className="ml-2"
                presentation={REPORT_STAGE[reportStage(laudo)]}
              />
            </Button>
          ) : ativa && canIssueReport ? (
            <Button
              size="sm"
              title="Prepara o laudo de qualidade do ar com esta avaliação. O responsável técnico escreve o parecer, aprova com a assinatura dele e emite o PDF."
              disabled={emitir.isPending}
              onClick={() =>
                emitir.mutate(
                  { assessmentId: assessment.id },
                  { onSuccess: () => setLaudoAberto(true) },
                )
              }
            >
              {emitir.isPending ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <FileText className="mr-1 h-4 w-4" />
              )}
              Emitir laudo
            </Button>
          ) : null}
          {ativa && canManage ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onDialog({ kind: "void", assessment })}
            >
              <Ban className="mr-1 h-4 w-4" />
              Anular
            </Button>
          ) : null}
        </div>
      </div>

      <MutationError error={emitir.error} />

      {anulada && assessment.voided ? (
        <p className="rounded-lg bg-surface-strong p-2 text-sm">
          Anulada em {formatDateTime(assessment.voided.at)}
          {assessment.voided.by
            ? ` por ${assessment.voided.by.name}`
            : ""}: {assessment.voided.reason}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-normal">Ambiente</th>
              <th className="py-1 pr-3 font-normal">Parâmetro</th>
              <th className="py-1 pr-3 font-normal">Medido</th>
              <th className="py-1 pr-3 font-normal">Método</th>
              <th className="py-1 pr-3 font-normal">Limite (RT)</th>
              <th className="py-1 pr-3 font-normal">Resultado</th>
              <th className="py-1 font-normal" />
            </tr>
          </thead>
          <tbody>
            {assessment.measurements.map((m) => (
              <MeasurementRows
                key={m.id}
                measurement={m}
                active={ativa}
                canManage={canManage}
                canDefineLimits={canDefineLimits}
                formatDate={formatDate}
                onLimit={() => onDialog({ kind: "limit", measurement: m })}
                onAction={() => onDialog({ kind: "action", measurement: m })}
                onResolve={(actionId) =>
                  onDialog({ kind: "resolve", actionId, origin: assessment })
                }
              />
            ))}
          </tbody>
        </table>
      </div>

      <Attachments
        planId={planId}
        assessment={assessment}
        canUpload={ativa && canManage}
      />
      {laudoAberto && laudo ? (
        <AirQualityReportDialog
          planId={planId}
          assessment={assessment}
          canApprove={canApproveReport}
          canIssueReport={canIssueReport}
          onClose={() => setLaudoAberto(false)}
        />
      ) : null}
    </li>
  );
}

function MeasurementRows({
  measurement: m,
  active,
  canManage,
  canDefineLimits,
  formatDate,
  onLimit,
  onAction,
  onResolve,
}: {
  measurement: PmocAirQualityMeasurementReadModel;
  active: boolean;
  canManage: boolean;
  canDefineLimits: boolean;
  formatDate: (value: string) => string;
  onLimit: () => void;
  onAction: () => void;
  onResolve: (actionId: string) => void;
}) {
  const resultado = OUTCOME[m.outcome];
  return (
    <>
      <tr className="border-t align-top">
        <td className="py-2 pr-3">
          {m.environmentName}
          {m.samplingPoint ? (
            <span className="block text-xs text-muted-foreground">
              {m.samplingPoint}
            </span>
          ) : null}
        </td>
        <td className="py-2 pr-3">{m.parameterLabel}</td>
        <td className="py-2 pr-3 tabular-nums">
          {formatMeasured(m.value, m.unit)}
        </td>
        <td className="py-2 pr-3 text-muted-foreground">{m.method}</td>
        <td className="py-2 pr-3">
          {m.limit ? (
            <span title={m.limit.reference}>
              <span className="tabular-nums">
                {formatLimit(m.limit, m.unit)}
              </span>
              <span className="block text-xs text-muted-foreground">
                {m.limit.reference}
                {m.limit.definedBy ? ` · ${m.limit.definedBy.name}` : ""}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
        <td className="py-2 pr-3">
          <PmocChip presentation={resultado} />
          {m.requiresAction ? (
            <span className="mt-1 block text-xs text-destructive">
              Requer ação corretiva
            </span>
          ) : null}
        </td>
        <td className="py-2 text-right">
          <div className="flex justify-end gap-1">
            {active && canDefineLimits ? (
              <Button size="sm" variant="ghost" onClick={onLimit}>
                <ShieldCheck className="mr-1 h-4 w-4" />
                {m.limit ? "Revisar limite" : "Definir limite"}
              </Button>
            ) : null}
            {active && canManage && m.outcome === "OUTSIDE" ? (
              <Button size="sm" variant="ghost" onClick={onAction}>
                <Wrench className="mr-1 h-4 w-4" />
                Ação corretiva
              </Button>
            ) : null}
          </div>
        </td>
      </tr>
      {m.correctiveActions.map((acao) => (
        <tr key={acao.id} className="text-xs">
          <td />
          <td colSpan={5} className="pb-2 pr-3">
            <div className="rounded-lg bg-surface-strong p-2">
              <div className="flex flex-wrap items-center gap-2">
                <PmocChip
                  presentation={
                    acao.status === "RESOLVED"
                      ? { label: "Encerrada", tone: "success" }
                      : acao.overdue
                        ? { label: "Vencida", tone: "critical" }
                        : { label: "Aberta", tone: "warning" }
                  }
                />
                <span className="text-sm">{acao.description}</span>
              </div>
              <p className="mt-1 text-muted-foreground">
                {acao.responsible
                  ? `Responsável: ${acao.responsible.name}`
                  : "Sem responsável definido"}
                {acao.dueOn ? ` · Prazo: ${formatDate(acao.dueOn)}` : ""}
              </p>
              {acao.status === "RESOLVED" ? (
                <p className="mt-1">
                  {acao.resolution}
                  {acao.resolvedBy ? ` — ${acao.resolvedBy.name}` : ""}
                  {acao.verificationAssessmentId
                    ? " · comprovada por nova coleta"
                    : ""}
                </p>
              ) : null}
            </div>
          </td>
          <td className="pb-2 text-right align-top">
            {acao.status === "OPEN" && canManage ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onResolve(acao.id)}
              >
                Encerrar
              </Button>
            ) : null}
          </td>
        </tr>
      ))}
    </>
  );
}

function Attachments({
  planId,
  assessment,
  canUpload,
}: {
  planId: string;
  assessment: PmocAirQualityAssessmentReadModel;
  canUpload: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const [baixando, setBaixando] = useState<string | null>(null);
  const upload = useUpload<PmocAirQualityAssessmentReadModel>(
    pmocService.airQualityAttachmentPath(assessment.id),
    { invalidate: [pmocService.keys.airQuality(planId)] },
  );

  async function enviar(file: File | undefined) {
    if (!file) return;
    setProblema(null);
    if (!ACCEPT.split(",").includes(file.type)) {
      setProblema("Envie o laudo em PDF ou uma imagem (JPEG, PNG ou WebP).");
      return;
    }
    if (!file.size || file.size > MAX_BYTES) {
      setProblema("O arquivo deve ter até 20 MB e conter dados.");
      return;
    }
    try {
      await upload.upload(file);
    } catch (error) {
      setProblema(
        error instanceof Error ? error.message : "Não foi possível enviar.",
      );
    }
  }

  /* Sempre download: navegar para a URL baixa sem sair da tela, e não depende
     de pop-up depois de um await. */
  async function baixar(attachmentId: string) {
    setBaixando(attachmentId);
    setProblema(null);
    try {
      const assinada = await pmocService.airQualityAttachmentUrl(
        attachmentId,
        "download",
      );
      const link = document.createElement("a");
      link.href = browserUrlFor(assinada.url);
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      setProblema(
        error instanceof Error ? error.message : "Não foi possível baixar.",
      );
    } finally {
      setBaixando(null);
    }
  }

  if (!assessment.attachments.length && !canUpload) return null;

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-medium">Laudos e anexos</h5>
        {canUpload ? (
          <>
            <input
              ref={input}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(event) => {
                void enviar(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={upload.isUploading}
              onClick={() => input.current?.click()}
            >
              {upload.isUploading ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <FileUp className="mr-1 h-4 w-4" />
              )}
              Anexar laudo ou foto
            </Button>
          </>
        ) : null}
      </div>
      {assessment.attachments.length ? (
        <ul className="space-y-1">
          {assessment.attachments.map((anexo) => (
            <li
              key={anexo.id}
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
            >
              <span className="min-w-0 truncate">
                {anexo.kind === "REPORT"
                  ? "Laudo"
                  : anexo.kind === "PHOTO"
                    ? "Foto"
                    : "Anexo"}
                : {anexo.caption || anexo.fileName}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={baixando === anexo.id}
                onClick={() => void baixar(anexo.id)}
              >
                <Download className="mr-1 h-4 w-4" />
                Baixar
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          Nenhum anexo. Os arquivos ficam privados e só abrem por link
          temporário.
        </p>
      )}
      {problema ? <p className="text-sm text-destructive">{problema}</p> : null}
    </div>
  );
}
