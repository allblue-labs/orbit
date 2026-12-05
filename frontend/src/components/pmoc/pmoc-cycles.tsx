"use client";

/**
 * As execuções de um plano, e os equipamentos de cada uma.
 *
 * ## "Execução", e não "ciclo"
 *
 * O modelo do servidor sempre se chamou `PmocExecution`; "ciclo" era nome
 * só desta tela, e a divergência obrigava quem lê o código a traduzir duas
 * vezes. Ficou o nome do domínio.
 *
 * ## Execução do plano não é ordem de serviço
 *
 * É uma **competência**: a janela com vencimento em que a manutenção daquele
 * período deve acontecer. Não tem status de OS, não tem responsável único, e
 * **não gera documento** — quem gera é cada equipamento executado, no nível
 * de baixo (`PmocEquipmentExecution`).
 *
 * ## O progresso vem do que o servidor devolve
 *
 * "3 de 8 concluídos" é contado sobre a lista de equipamentos que o backend
 * publica para a execução — uma consulta, não uma por equipamento. A execução
 * não publica um campo de progresso, e inventar um exigiria carregar tudo de
 * qualquer forma; contar o que já está em mãos é honesto e não custa
 * requisição nenhuma.
 */
import { ASSET_CATEGORY_LABELS } from "@/entities";
import { useState } from "react";
import { CalendarClock, Package, Play, UserRoundCheck } from "lucide-react";

import {
  CycleStatusBadge,
  DocumentStatusBadge,
  CycleEquipmentStatusBadge,
} from "@/components/pmoc/pmoc-presentation";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  usePmocCycles,
  usePmocEquipmentExecutions,
} from "@/hooks/pmoc/use-pmoc";
import { PmocTechnicalReview } from "./pmoc-technical-review";
import {
  PmocReportHistory,
  PmocReturnedReport,
} from "./report-return/pmoc-report-return";
import { AttendanceReport } from "./attendance/attendance-report";
import { PmocAttendanceDialog } from "./attendance/attendance.dialog";
import { PmocEquipmentActions } from "./pmoc-equipment-actions";
import { useSession } from "@/providers/session-provider";

import { useDateFormatters } from "@/hooks/use-date-formatters";
import { cn } from "@/lib/utils";
import { executionBlockedLabel, knownBlockedReason } from "@/registry";
import type { PmocCycle, PmocCycleEquipmentRow, PmocPlan } from "@/types/pmoc";
import { PmocPlanEditDialog } from "./pmoc-plan-edit.dialog";
import { ListState } from "@/workspace";

export function PmocCyclesPanel({ plan }: { plan: PmocPlan }) {
  const planId = plan.id;
  const [editing, setEditing] = useState(false);
  const cycles = usePmocCycles(planId);
  const [selected, setSelected] = useState<string | null>(null);

  const nextCycle = cycles.data
    ?.filter((cycle) => cycle.status === "PENDING")
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
  const current = selected ?? nextCycle?.id ?? cycles.data?.[0]?.id ?? null;

  return (
    <div className="space-y-4">
      <ListState
        isPending={cycles.isPending}
        error={cycles.error}
        onRetry={() => void cycles.refetch()}
        items={cycles.data ?? []}
        empty={{
          icon: <CalendarClock className="size-5" />,
          title: "Nenhuma execução disponível",
          description:
            "As execuções são abertas quando o plano é ativado, seguindo a periodicidade contratada.",
        }}
      >
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
            <CycleList
              cycles={rows}
              selectedId={current}
              nextCycleId={nextCycle?.id}
              onSelect={setSelected}
            />
            {current ? (
              <EquipmentExecutions
                key={current}
                planId={planId}
                cycleId={current}
                onAttend={() => setSelected(current)}
                onDefineResponsible={() => setEditing(true)}
              />
            ) : null}
          </div>
        )}
      </ListState>
      <PmocPlanEditDialog
        plan={plan}
        open={editing}
        onOpenChange={setEditing}
      />
    </div>
  );
}

function CycleList({
  cycles,
  selectedId,
  nextCycleId,
  onSelect,
}: {
  cycles: readonly PmocCycle[];
  selectedId: string | null;
  nextCycleId?: string;
  onSelect: (id: string) => void;
}) {
  const { formatDate } = useDateFormatters();
  return (
    <ul className="space-y-2" aria-label="Execuções do plano">
      {cycles.map((cycle) => (
        <li key={cycle.id}>
          <button
            type="button"
            onClick={() => onSelect(cycle.id)}
            aria-current={cycle.id === selectedId ? "true" : undefined}
            className={cn(
              "w-full rounded-xl border px-3 py-2.5 text-left transition-colors",
              cycle.id === selectedId
                ? "border-primary/40 bg-primary/5"
                : "border-border hover:bg-surface-strong",
            )}
          >
            {cycle.id === nextCycleId ? (
              <span className="mb-2 flex items-center gap-1.5 text-xs font-medium text-primary">
                <CalendarClock className="size-3.5" />
                Próxima execução prevista
              </span>
            ) : null}
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                Execução {cycle.sequenceNumber}
              </span>
              <CycleStatusBadge status={cycle.status} />
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {/** `dueOn` é data civil — exibida como o servidor a resolveu. */}
              Vencimento {formatDate(cycle.dueOn)}
            </span>
            {cycle.performedAt ? (
              <span className="block text-xs text-muted-foreground">
                Cumprido em {formatDate(cycle.performedAt)}
              </span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

function EquipmentExecutions({
  planId,
  cycleId,
  onAttend,
  onDefineResponsible,
}: {
  planId: string;
  cycleId: string;
  onAttend: () => void;
  onDefineResponsible: () => void;
}) {
  const rows = usePmocEquipmentExecutions(planId, cycleId);
  const items = rows.data ?? [];
  const done = items.filter((row) => row.status === "COMPLETED").length;
  /** Qual equipamento está sendo atendido agora. `null` fecha o diálogo. */
  const [attending, setAttending] = useState<string | null>(null);

  return (
    <section className="space-y-3" aria-label="Equipamentos desta execução">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Equipamentos desta execução</h3>
        {items.length > 0 ? (
          <p className="text-xs tabular-nums text-muted-foreground">
            {done} de {items.length} equipamentos concluídos
          </p>
        ) : null}
      </div>

      <ListState
        isPending={rows.isPending}
        error={rows.error}
        onRetry={() => void rows.refetch()}
        items={items}
        empty={{
          icon: <Package className="size-5" />,
          title: "Nenhum equipamento nesta execução",
          description:
            "A execução abrange os equipamentos cobertos pelo plano no momento em que foi aberta.",
        }}
      >
        {(equipment) => (
          <ul className="space-y-3">
            {equipment.map((row) => (
              <EquipmentRow
                key={row.coverageId}
                row={row}
                planId={planId}
                cycleId={cycleId}
                onManage={onAttend}
                onDefineResponsible={onDefineResponsible}
                onAttend={() => {
                  // Completing the last equipment opens the next cycle on the
                  // server. Keep this cycle selected throughout the attendance.
                  onAttend();
                  setAttending(row.equipment.id);
                }}
              />
            ))}
          </ul>
        )}
      </ListState>

      <PmocAttendanceDialog
        planId={planId}
        cycleId={cycleId}
        assetId={attending}
        open={attending !== null}
        onOpenChange={(open) => !open && setAttending(null)}
      />
    </section>
  );
}

/**
 * Um equipamento da execução — atendido ou não.
 *
 * Quando há execução, mostra quem fez, quando, com quantas evidências e qual
 * documento. Quando não há, mostra o que o servidor respondeu na própria
 * linha: pronto para execução, ou o motivo do bloqueio.
 *
 * A disponibilidade vinha de uma consulta de preparação **por linha** — vinte
 * equipamentos, vinte requisições, só para escrever uma frase em cada. Agora
 * ela chega na mesma resposta que traz a lista, calculada pela mesma regra do
 * domínio. A preparação continua existindo onde decide algo: no momento de
 * iniciar a execução.
 */
function EquipmentRow({
  row,
  onAttend,
  planId,
  cycleId,
  onManage,
  onDefineResponsible,
}: {
  row: PmocCycleEquipmentRow;
  onAttend: () => void;
  planId: string;
  cycleId: string;
  onManage: () => void;
  onDefineResponsible: () => void;
}) {
  const { formatDateTime } = useDateFormatters();
  const eligibility = row.eligibility;
  const session = useSession();

  // A rota de início verifica pmoc.manage; as capacidades do plano são conferidas na API.
  const canAttend = session.hasPermission("pmoc.manage");

  return (
    <li className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{row.equipment.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {row.equipment.identifier ??
              row.equipment.serialNumber ??
              ASSET_CATEGORY_LABELS[row.equipment.category] ??
              row.equipment.category}
          </p>
        </div>
        <CycleEquipmentStatusBadge status={row.status} />
      </div>

      {row.schedule ? (
        <div className="grid gap-2 rounded-lg bg-muted/30 p-3 text-xs sm:grid-cols-2">
          {!row.execution ? (
            <p>
              <span className="text-muted-foreground">Técnico previsto: </span>
              {row.schedule.responsibleFieldTechnician?.displayName ??
                "A definir"}
            </p>
          ) : null}
          {row.schedule.scheduledFor ? (
            <p>
              <span className="text-muted-foreground">Agendado para: </span>
              {formatDateTime(row.schedule.scheduledFor)}
            </p>
          ) : null}
          {row.schedule.notes ? (
            <p className="whitespace-pre-wrap break-words sm:col-span-2">
              {row.schedule.notes}
            </p>
          ) : null}
          {row.schedule.cancellationReason ? (
            <p className="sm:col-span-2">
              <span className="text-muted-foreground">
                Motivo do cancelamento:{" "}
              </span>
              {row.schedule.cancellationReason}
            </p>
          ) : null}
        </div>
      ) : null}

      {row.execution ? (
        <>
          <div className="grid gap-2 text-xs sm:grid-cols-2">
            <p className="min-w-0 truncate">
              <span className="text-muted-foreground">Manutenção: </span>
              <span className="tabular-nums">
                {row.execution.sequenceNumber}
              </span>
            </p>
            <p className="min-w-0 truncate">
              <span className="text-muted-foreground">Técnico em Campo: </span>
              {row.execution.responsibleFieldTechnician.displayName}
            </p>
            {row.execution.auxiliaryTechnicians.length > 0 ? (
              <p className="min-w-0 truncate">
                <span className="text-muted-foreground">
                  Auxiliares técnicos:{" "}
                </span>
                {row.execution.auxiliaryTechnicians
                  .map((person) => person.displayName)
                  .join(", ")}
              </p>
            ) : null}
            {row.execution.performedAt ? (
              <p>
                <span className="text-muted-foreground">Executado em: </span>
                {formatDateTime(row.execution.performedAt)}
              </p>
            ) : null}
          </div>

          <Separator />

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            {/**
             * As evidências vêm dentro da execução deste equipamento — são
             * coleções distintas por linha, então não há como as fotos de uma
             * máquina aparecerem na outra.
             */}
            <span className="text-muted-foreground">
              {row.execution.evidence.length === 0
                ? "Nenhuma evidência registrada"
                : `${row.execution.evidence.length} evidência(s)`}
            </span>

            {/**
             * O documento é **deste** equipamento. Cada máquina executada tem
             * o próprio PMOC; não existe um PDF único da execução.
             */}
            {row.execution.artifactExecution ? (
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Documento:</span>
                <DocumentStatusBadge
                  status={row.execution.artifactExecution.status}
                />
                <Button asChild variant="ghost" size="sm">
                  <a href={`/execucoes/${row.execution.artifactExecution.id}`}>
                    Abrir
                  </a>
                </Button>
              </span>
            ) : (
              <span className="text-muted-foreground">
                Documento ainda não emitido
              </span>
            )}

            {/*
             * A porta para uma execução **já aberta**.
             *
             * É o caso mais provável: o técnico começou em campo e o dono fecha na
             * web, ou emite o relatório que ficou pendente. Sem isto, uma execução
             * em andamento não tinha como ser concluída pela página — e um
             * documento não emitido ficava assim para sempre.
             *
             * O mesmo diálogo atende os dois estados, porque é a preparação que
             * decide em qual passo ele abre.
             */}
            {canAttend &&
            row.status !== "CANCELLED" &&
            (row.status === "IN_PROGRESS" ||
              !row.execution.artifactExecution) ? (
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                onClick={onAttend}
              >
                <Play className="size-3.5" />
                {row.status === "IN_PROGRESS"
                  ? "Continuar atendimento"
                  : "Emitir relatório"}
              </Button>
            ) : null}
          </div>
          {row.execution.artifactExecution?.status === "UNDER_REVIEW" ? (
            <PmocTechnicalReview
              executionId={row.execution.id}
              planId={planId}
              cycleId={cycleId}
              canApprove={Boolean(
                session.user?.id &&
                row.execution.technicalReviewerId === session.user.id,
              )}
            />
          ) : row.execution.artifactExecution?.status === "RETURNED" ? (
            <PmocReturnedReport
              planId={planId}
              cycleId={cycleId}
              execution={row.execution}
            />
          ) : row.execution.artifactExecution &&
            session.hasPermission("artifact_executions.read") &&
            session.hasPermission("artifact_manifests.read") ? (
            <AttendanceReport artifactId={row.execution.artifactExecution.id} />
          ) : null}
          {/* O código ganha "-R2", "-R3"… a cada reenvio após devolução. */}
          {row.execution.artifactExecution?.status === "RETURNED" ||
          /-R\d+$/.test(row.execution.artifactExecution?.code ?? "") ? (
            <PmocReportHistory executionId={row.execution.id} />
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {row.status === "CANCELLED" ? (
            <span className="text-muted-foreground">
              Atendimento cancelado neste período.
            </span>
          ) : eligibility.ready ? (
            <>
              <span className="text-muted-foreground">
                Pronto para execução.
              </span>
            </>
          ) : (
            <ul className="space-y-0.5">
              {eligibility.blockedReasons.map((reason) => (
                <li key={reason} className="text-amber-400">
                  {reason === "TECHNICAL_RESPONSIBLE_MISSING" && !canAttend
                    ? "O plano não tem Responsável Técnico definido."
                    : executionBlockedLabel(reason, knownBlockedReason)}
                </li>
              ))}
            </ul>
          )}
          {canAttend && row.status !== "CANCELLED" ? (
            <Button
              size="sm"
              onClick={onAttend}
              disabled={!eligibility.ready}
              title={
                !eligibility.ready
                  ? "Confira os ajustes necessários indicados neste equipamento."
                  : undefined
              }
            >
              <Play className="size-3.5" />
              Atender
            </Button>
          ) : null}
        </div>
      )}
      {canAttend &&
      row.eligibility.blockedReasons.includes(
        "TECHNICAL_RESPONSIBLE_MISSING",
      ) ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onDefineResponsible}
        >
          <UserRoundCheck className="size-3.5" />
          Definir Responsável Técnico
        </Button>
      ) : null}
      <PmocEquipmentActions
        planId={planId}
        cycleId={cycleId}
        row={row}
        onInteract={onManage}
      />
    </li>
  );
}
