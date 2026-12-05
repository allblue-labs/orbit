"use client";

/**
 * Status da execução.
 *
 * **Sem máquina de estados local.** `ArtifactExecutionStateMachine` decide
 * quais transições valem, e `ArtifactExecutionService` ainda exige
 * `canComplete` para `UNDER_REVIEW` e `COMPLETED`. Reproduzir isso aqui daria
 * duas verdades que divergem no primeiro ajuste do servidor.
 *
 * O painel oferece os destinos que o servidor publica em `transitions` — a
 * máquina de estados dele, não uma cópia aqui. Oferecer todos os status fazia
 * a pessoa clicar em "Concluída" num rascunho e receber uma recusa. A recusa
 * que ainda vier (execução incompleta) aparece com a mensagem do backend.
 *
 * Laudo de qualidade do ar e relatório de PMOC têm o andamento controlado
 * fora daqui (`managedBy`): o painel diz onde, em vez de oferecer botões.
 *
 * O que a interface acrescenta é contexto, não regra: quando o servidor já
 * disse que a execução não está pronta para encerrar (`canComplete: false`),
 * isso é exibido ao lado das ações — é informação vinda de lá, não um
 * julgamento feito aqui.
 */
import { ArrowRight } from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { PanelFrame } from "@/components/panels";
import { Button } from "@/components/ui/button";
import type {
  ArtifactExecution,
  ArtifactExecutionStatus,
} from "@/types/artifact-executions";
import { ARTIFACT_EXECUTION_STATUSES } from "@/types/artifact-executions";

const GERIDO_POR: Readonly<Record<string, string>> = {
  PMOC_AIR_QUALITY:
    "O andamento deste laudo é controlado na avaliação de qualidade do ar do PMOC: lá o responsável técnico aprova, assina e emite o PDF. Aqui você pode completar o parecer.",
  PMOC_EQUIPMENT:
    "O andamento deste relatório segue o atendimento e a revisão técnica no PMOC.",
};
import {
  ExecutionStatusBadge,
  executionStatusLabel,
} from "../execution-badges";

export function StatusSection({
  execution,
  canExecute,
  pending,
  pendingTarget,
  error,
  onChange,
}: {
  execution: ArtifactExecution;
  canExecute: boolean;
  pending: boolean;
  pendingTarget: ArtifactExecutionStatus | null;
  error: unknown;
  onChange: (status: ArtifactExecutionStatus) => void;
}) {
  /* Só o que o servidor permite a partir do status atual, na ordem da lista. */
  const permitidos = new Set(execution.transitions ?? []);
  const targets = ARTIFACT_EXECUTION_STATUSES.filter((status) =>
    permitidos.has(status),
  );
  const gerido = execution.managedBy ? GERIDO_POR[execution.managedBy] : null;

  return (
    <PanelFrame
      panelId="artifact-execution-status"
      title="Status"
      description="As mudanças possíveis dependem da situação atual"
      actions={<ExecutionStatusBadge status={execution.status} />}
    >
      <div className="space-y-4">
        {gerido ? (
          <p className="text-sm text-muted-foreground">{gerido}</p>
        ) : canExecute ? (
          targets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Não há mudança de status disponível a partir da situação atual.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {targets.map((status) => (
                  <Button
                    key={status}
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => onChange(status)}
                  >
                    <ArrowRight className="size-3.5" />
                    {pending && pendingTarget === status
                      ? "Enviando…"
                      : executionStatusLabel(status)}
                  </Button>
                ))}
              </div>

              {execution.progressDetails.canComplete ? null : (
                <p className="text-xs text-muted-foreground">
                  Ainda há campos obrigatórios ou assinaturas pendentes —
                  transições que exigem execução completa serão recusadas.
                </p>
              )}
            </>
          )
        ) : (
          <p className="text-sm text-muted-foreground">
            Sua conta não pode alterar o andamento desta execução.
          </p>
        )}

        <MutationError error={error} />
      </div>
    </PanelFrame>
  );
}
