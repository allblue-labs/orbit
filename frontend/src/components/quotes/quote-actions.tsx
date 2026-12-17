"use client";

/**
 * As cinco transições da proposta.
 *
 * ## A máquina de estados não é reimplementada
 *
 * Cada botão aparece quando **duas** coisas são verdade: a sessão pode ver a
 * ação (Action Registry) e o orçamento aceita a transição agora
 * (`transitions`, publicado pelo backend). Deduzir do status criaria uma
 * segunda máquina de estados, e as duas divergiriam no primeiro estado novo.
 *
 * ## Nenhuma antecipação
 *
 * Toda transição espera a resposta. O backend usa o estado de origem no
 * `where` e devolve 409 para o segundo clique — antecipar mostraria um
 * orçamento aprovado que o servidor vai negar.
 *
 * Recusa e cancelamento pedem motivo porque o contrato o exige; um "tem
 * certeza?" mandaria uma requisição que voltaria 400.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileDown } from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/financial/confirm.dialog";
import { QuoteReasonDialog } from "./quote-reason.dialog";
import { useAction } from "@/actions";
import {
  useIssueQuoteDocument,
  useQuoteDocument,
  useQuoteTransition,
} from "@/hooks/quotes/use-quotes";
import { ROUTES } from "@/lib/routes";
import { type Quote } from "@/types/quotes";
import { IssuedDocumentActions } from "@/documents/issued-document-actions";
import { QuoteConvertDialog } from "./quote-convert.dialog";
import { QuoteCustomerAcceptance } from "./quote-customer-acceptance";

type Pending = "reject" | "cancel" | "convert" | null;

export function QuoteActions({ quote }: { quote: Quote }) {
  const send = useAction("quote.send");
  const approve = useAction("quote.approve");
  const reject = useAction("quote.reject");
  const cancel = useAction("quote.cancel");
  const convert = useAction("quote.convert");
  const issue = useAction("quote.issueDocument");

  const transition = useQuoteTransition(quote.id);
  const issueDocument = useIssueQuoteDocument(quote.id);
  const download = useQuoteDocument(quote.id);
  const router = useRouter();
  const [pending, setPending] = useState<Pending>(null);

  const can = quote.transitions;
  const showSend = send.allowed && can.canSend;
  const showApprove = approve.allowed && can.canApprove;
  const showReject = reject.allowed && can.canReject;
  const showCancel = cancel.allowed && can.canCancel;
  const showConvert = convert.allowed && can.canConvert;

  /**
   * Emitir não é transição, e por isso não consulta `transitions`.
   *
   * O que a proposta permite agora é sobre o ciclo dela — enviar, aprovar,
   * converter. Emitir o documento não muda o estado de nada: é criar o papel.
   * Só não se emite rascunho, porque ali o preço ainda muda — e essa é a mesma
   * regra que o servidor aplica, não uma segunda cópia dela.
   */
  const showIssue =
    issue.allowed &&
    quote.status !== "DRAFT" &&
    !quote.document &&
    !quote.customerAccepted;

  const anything =
    showSend ||
    showApprove ||
    showReject ||
    showCancel ||
    showConvert ||
    showIssue ||
    quote.customerAccepted ||
    quote.document !== null;

  if (!anything) {
    return (
      <div className="space-y-3">
        <QuoteCustomerAcceptance quote={quote} canGenerate={false} />
        <p className="text-sm text-muted-foreground">
          Não há ação disponível para esta proposta agora.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <QuoteCustomerAcceptance
        quote={quote}
        canGenerate={send.allowed && ["DRAFT", "SENT"].includes(quote.status)}
      />
      <div className="flex flex-wrap gap-2">
        {showSend ? (
          <Button
            size="sm"
            onClick={() => transition.mutate({ action: "send" })}
            disabled={transition.isPending}
          >
            <send.definition.icon className="size-4" />
            {send.label}
          </Button>
        ) : null}

        {showApprove ? (
          <Button
            size="sm"
            onClick={() => transition.mutate({ action: "approve" })}
            disabled={transition.isPending}
          >
            <approve.definition.icon className="size-4" />
            {approve.label}
          </Button>
        ) : null}

        {showConvert ? (
          <Button
            size="sm"
            onClick={() => {
              transition.reset();
              setPending("convert");
            }}
          >
            <convert.definition.icon className="size-4" />
            {convert.label}
          </Button>
        ) : null}

        {/*
          Emitir leva para a execução, e isso é parte do ato.
          O documento ainda precisa da assinatura do proponente, e é lá que se
          assina e se emite. Ficar nesta tela deixaria a pessoa achando que
          terminou — com um documento em rascunho que ninguém recebeu.
        */}
        {/* Já emitida: o documento sai daqui, sem ir até a execução. */}
        {quote.customerAccepted ? (
          <Button
            size="sm"
            variant="outline"
            disabled={download.isPending}
            onClick={() => download.mutate(undefined)}
          >
            <FileDown className="size-4" />
            {download.isPending
              ? "Preparando PDF…"
              : "Baixar orçamento assinado"}
          </Button>
        ) : quote.document ? (
          <IssuedDocumentActions
            executionId={quote.document.executionId}
            renderStatus={quote.document.renderStatus}
            code={quote.document.code}
            title={quote.title}
            variant="full"
          />
        ) : null}

        {showIssue ? (
          <Button
            size="sm"
            variant="outline"
            disabled={issueDocument.isPending}
            onClick={() =>
              issueDocument.mutate(undefined, {
                onSuccess: (execution) =>
                  router.push(`${ROUTES.executions}/${execution.id}`),
              })
            }
          >
            <issue.definition.icon className="size-4" />
            {issueDocument.isPending ? "Emitindo…" : issue.label}
          </Button>
        ) : null}

        {showReject ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPending("reject")}
          >
            <reject.definition.icon className="size-4" />
            {reject.label}
          </Button>
        ) : null}

        {showCancel ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() => setPending("cancel")}
          >
            <cancel.definition.icon className="size-4" />
            {cancel.label}
          </Button>
        ) : null}
      </div>

      <MutationError error={transition.error} />
      <MutationError error={download.error} />

      <QuoteReasonDialog
        open={pending === "reject"}
        onOpenChange={(open) => !open && setPending(null)}
        title="Registrar recusa do cliente"
        description="O motivo fica registrado. É a informação comercial que mais falta seis meses depois."
        confirmLabel="Registrar recusa"
        isPending={transition.isPending}
        onConfirm={(reason) =>
          transition.mutate(
            { action: "reject", reason },
            { onSuccess: () => setPending(null) },
          )
        }
      />

      <QuoteReasonDialog
        open={pending === "cancel"}
        onOpenChange={(open) => !open && setPending(null)}
        title={cancel.confirm?.title ?? "Cancelar esta proposta?"}
        description={cancel.confirm?.body ?? ""}
        confirmLabel={cancel.confirm?.confirmLabel ?? "Cancelar proposta"}
        destructive
        isPending={transition.isPending}
        onConfirm={(reason) =>
          transition.mutate(
            { action: "cancel", reason },
            { onSuccess: () => setPending(null) },
          )
        }
      />

      <QuoteConvertDialog
        quote={quote}
        open={pending === "convert"}
        onOpenChange={(open) => !open && setPending(null)}
        isPending={transition.isPending}
        mutationError={transition.error}
        onConfirm={(convert) =>
          transition.mutate(
            { action: "convert", convert },
            { onSuccess: () => setPending(null) },
          )
        }
      />
    </div>
  );
}

/** Reexportado para telas que só precisam do diálogo de exclusão de rascunho. */
export { ConfirmDialog };
