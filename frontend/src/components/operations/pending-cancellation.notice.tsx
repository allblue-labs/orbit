"use client";

/**
 * Pedido de cancelamento feito em campo, na ficha do atendimento.
 *
 * O técnico pede pelo app; o atendimento continua no status em que estava até
 * o proprietário decidir. Antes o pedido só existia na aba Pendências, e a
 * ficha mostrava "Aberto" sem dizer nada — o proprietário não sabia que havia
 * uma decisão esperando por ele. Aqui ele lê o motivo e decide no próprio
 * atendimento, com as mesmas quatro saídas da aba Pendências.
 */
import { useState } from "react";
import { TriangleAlert } from "lucide-react";

import { ConfirmDialog } from "@/components/financial/confirm.dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useResolveOperationCancellation } from "@/hooks/operations/use-operations";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { useSession } from "@/providers/session-provider";
import type { OperationCancellationDecision } from "@/types/operations";
import type { OperationPendingCancellationReadModel } from "@/types/contracts/modules/operations/operation.read-models";
import { CANCELLATION_OUTCOMES } from "./cancellation-queue.panel";

export function PendingCancellationNotice({
  request,
}: {
  request: OperationPendingCancellationReadModel;
}) {
  const session = useSession();
  const { formatDateTime } = useDateFormatters();
  const resolver = useResolveOperationCancellation();
  const [decisao, setDecisao] = useState<OperationCancellationDecision | null>(
    null,
  );
  const [observacao, setObservacao] = useState("");
  const podeDecidir = session.hasPermission("operations.status.update");
  const escolha = decisao ? CANCELLATION_OUTCOMES[decisao] : null;

  return (
    <section
      aria-label="Cancelamento solicitado"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30"
    >
      <div className="flex items-start gap-3">
        <TriangleAlert
          className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-400"
          aria-hidden
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              Cancelamento solicitado pelo técnico
            </h2>
            <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
              {request.requestedBy?.name ?? "Técnico"} ·{" "}
              {formatDateTime(request.requestedAt)} · o atendimento segue no
              status atual até você decidir.
            </p>
          </div>
          <p className="whitespace-pre-wrap text-sm text-foreground">
            {request.reason}
          </p>
          {podeDecidir ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {(
                Object.keys(
                  CANCELLATION_OUTCOMES,
                ) as OperationCancellationDecision[]
              ).map((decision) => {
                const desfecho = CANCELLATION_OUTCOMES[decision];
                const Icone = desfecho.icon;
                return (
                  <Button
                    key={decision}
                    type="button"
                    size="sm"
                    variant={desfecho.destructive ? "outline" : "secondary"}
                    className={
                      desfecho.destructive
                        ? "text-destructive hover:text-destructive"
                        : undefined
                    }
                    onClick={() => {
                      setObservacao("");
                      setDecisao(decision);
                    }}
                  >
                    <Icone className="size-3.5" />
                    {desfecho.label}
                  </Button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Quem pode alterar o status do atendimento decide este pedido.
            </p>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={decisao !== null}
        onOpenChange={(open) => {
          if (!open) setDecisao(null);
        }}
        title={escolha?.label ?? ""}
        body={escolha?.body}
        confirmLabel={escolha?.label ?? "Confirmar"}
        isPending={resolver.isPending}
        error={resolver.error}
        onConfirm={() => {
          if (!decisao) return;
          resolver.mutate(
            {
              id: request.id,
              resolution: decisao,
              notes: observacao.trim() || undefined,
            },
            { onSuccess: () => setDecisao(null) },
          );
        }}
      >
        <Textarea
          value={observacao}
          onChange={(event) => setObservacao(event.target.value)}
          placeholder="Resposta ao técnico (opcional)"
          rows={3}
          maxLength={2000}
        />
        {escolha?.followUp ? (
          <p className="text-xs text-muted-foreground">{escolha.followUp}</p>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
