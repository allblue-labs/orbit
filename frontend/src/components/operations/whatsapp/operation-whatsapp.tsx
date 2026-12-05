"use client";

/**
 * Avisar o cliente de um atendimento pelo WhatsApp.
 *
 * Um ícone discreto abre a confirmação — nunca a conversa direto. Nela a
 * pessoa vê para qual número vai, confere (e pode ajustar) o texto pronto e
 * só então abre o WhatsApp com o número **cadastrado no cliente**.
 *
 * - Cliente sem número (ou com um número que não dá para usar): a confirmação
 *   diz isso e oferece o campo para cadastrar na hora — o número vai para o
 *   cadastro do cliente e a conversa abre em seguida. Quem não pode editar
 *   clientes vê o aviso, sem o campo.
 * - Atendimento concluído com a OS emitida: o PDF pode ir junto. O `wa.me`
 *   não carrega anexo, então o arquivo é baixado para ser anexado na conversa
 *   que abre; onde o navegador compartilha arquivos, há também o envio pela
 *   folha do sistema (arquivo + texto, escolhendo o contato no WhatsApp).
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Paperclip, Share2 } from "lucide-react";

import { useAction } from "@/actions";
import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { isDocumentIssued, shareOutcomeOf } from "@/documents/issued-document";
import {
  FetchBlocked,
  fetchIssuedDocumentFile,
  saveFile,
} from "@/documents/issued-document-file";
import {
  useCustomer,
  useUpdateCustomer,
} from "@/hooks/customers/use-customers";
import { errorCopy } from "@/lib/error-copy";
import { notifyError, notifyInfo } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/session-provider";
import {
  formatWhatsappNumber,
  whatsappMessage,
  whatsappNumber,
  whatsappUrl,
  type WhatsappMessageKind,
  type WhatsappOperationContext,
} from "./whatsapp-message";

/** O documento emitido da operação, como a lista e o detalhe publicam. */
export interface WhatsappDocument {
  executionId: string;
  code: string;
  title: string;
  renderStatus: string;
}

interface Props {
  kind: WhatsappMessageKind;
  customerId: string | null | undefined;
  /** Sem a organização: ela vem da sessão. */
  context: Omit<WhatsappOperationContext, "organizationName">;
  document?: WhatsappDocument | null;
  className?: string;
}

/** O glifo do WhatsApp, no traço dos ícones da interface. */
export function WhatsappGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M3.5 20.5l1.3-4.1A8.5 8.5 0 1 1 8 19.5z" />
      <path d="M9.4 8.4c.2 3 3.1 5.9 6.1 6.1l1-1.5-2-1-1 .8a5 5 0 0 1-2.4-2.4l.8-1-1-2z" />
    </svg>
  );
}

export function OperationWhatsappAction(props: Props) {
  const [open, setOpen] = useState(false);
  const label =
    props.kind === "completed"
      ? "Enviar a conclusão pelo WhatsApp"
      : "Avisar o cliente pelo WhatsApp";
  if (!props.customerId) return null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
            className={cn(
              "text-muted-foreground hover:text-[#1da851] focus-visible:text-[#1da851]",
              props.className,
            )}
            onClick={(event) => {
              event.stopPropagation();
              setOpen(true);
            }}
          >
            <WhatsappGlyph className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
          onClick={(event) => event.stopPropagation()}
        >
          {open ? (
            <WhatsappConfirmation
              {...props}
              customerId={props.customerId}
              onDone={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function WhatsappConfirmation({
  kind,
  customerId,
  context,
  document,
  onDone,
}: Props & { customerId: string; onDone: () => void }) {
  const session = useSession();
  const customer = useCustomer(customerId);
  const update = useUpdateCustomer(customerId);
  const canEditCustomer = useAction("customer.update").allowed;

  const documentReady =
    kind === "completed" && document && isDocumentIssued(document.renderStatus);
  const [withDocument, setWithDocument] = useState(Boolean(documentReady));
  const [typedNumber, setTypedNumber] = useState("");
  const [busy, setBusy] = useState<"share" | null>(null);

  const customerName =
    customer.data?.tradeName ||
    customer.data?.legalName ||
    context.customerName ||
    null;
  const fullContext = useMemo<WhatsappOperationContext>(
    () => ({
      ...context,
      customerName,
      organizationName: session.organization?.displayName,
    }),
    [context, customerName, session.organization?.displayName],
  );
  const defaultText = whatsappMessage(kind, fullContext, {
    withDocument: Boolean(documentReady && withDocument),
  });
  /* O texto acompanha os dados até a pessoa editar; depois, é dela. */
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? defaultText;

  const saved = whatsappNumber(customer.data?.phone);
  const typed = whatsappNumber(typedNumber);
  const number = saved ?? typed;
  const needsNumber = !customer.isPending && !saved;

  const title =
    kind === "completed"
      ? "Enviar a conclusão pelo WhatsApp"
      : "Avisar o cliente pelo WhatsApp";

  /*
   * O PDF é buscado assim que a confirmação abre, e não no clique: tanto abrir
   * a conversa quanto a folha de compartilhamento só funcionam dentro do
   * gesto, e um `await` antes deles (URL assinada + download) faz o navegador
   * recusar — no Safari, a folha pede "toque de novo" para sempre e a aba do
   * WhatsApp não abre.
   */
  const wantsDocument = Boolean(documentReady && withDocument);
  const pdf = useQuery({
    queryKey: ["whatsapp-os-pdf", document?.executionId],
    queryFn: () =>
      fetchIssuedDocumentFile(
        { executionId: document!.executionId },
        { code: document!.code, title: document!.title },
      ),
    enabled: wantsDocument,
    /* A URL assinada vence em minutos; o arquivo já baixado, não. Ao fechar
       a confirmação ele é descartado — uma reemissão da OS nunca reaproveita
       o PDF antigo. */
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  /** Cadastra o número digitado, quando é o caso. */
  const persistNumber = () => {
    if (saved || !typed) return;
    update.mutate(
      { phone: typedNumber.trim() },
      {
        onError: (error) =>
          notifyError(
            "Não foi possível salvar o número no cadastro do cliente.",
            errorCopy(error),
          ),
      },
    );
  };

  const notifyPdfFailure = () =>
    notifyError(
      "Não foi possível baixar o PDF da OS.",
      pdf.error instanceof FetchBlocked
        ? "Baixe o documento pela operação e anexe na conversa."
        : errorCopy(pdf.error),
    );

  /** Tudo síncrono: a conversa abre no próprio gesto do clique. */
  const openConversation = () => {
    if (!number) return;
    const url = whatsappUrl(number, text);
    /* Aberta antes de qualquer outra coisa: no gesto, nenhum navegador
       bloqueia. (Com `noopener` o retorno é sempre nulo — não há o que
       conferir.) */
    window.open(url, "_blank", "noopener,noreferrer");
    if (wantsDocument) {
      if (pdf.data) {
        saveFile(pdf.data);
        notifyInfo(
          "PDF da OS baixado.",
          "O link do WhatsApp só leva o texto: arraste o arquivo para a conversa ou anexe pelo clipe.",
        );
      } else if (pdf.isError) {
        notifyPdfFailure();
      }
    }
    persistNumber();
    onDone();
  };

  const canShareFiles =
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function";

  /** Há como mandar arquivo e texto juntos — o caminho principal. */
  const sharesFile = wantsDocument && canShareFiles && Boolean(pdf.data);

  /** Também síncrono até o `share`: nada de `await` antes da folha abrir. */
  const shareWithDocument = () => {
    const file = pdf.data;
    if (!file) return;
    if (!navigator.canShare({ files: [file], text })) {
      saveFile(file);
      notifyInfo(
        "PDF da OS baixado.",
        "Este navegador não compartilha arquivos. Use Abrir conversa e anexe o arquivo.",
      );
      return;
    }
    persistNumber();
    setBusy("share");
    navigator
      .share({ files: [file], text })
      .then(onDone)
      .catch((error: unknown) => {
        const outcome = shareOutcomeOf(error);
        if (outcome === "cancelled") return;
        if (outcome === "activation") {
          notifyInfo(
            "O navegador recusou o compartilhamento.",
            "Toque de novo em Compartilhar.",
          );
          return;
        }
        notifyError("Não foi possível compartilhar o PDF.", errorCopy(error));
      })
      .finally(() => setBusy(null));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Confira o destino e a mensagem antes de abrir a conversa.
        </DialogDescription>
      </DialogHeader>

      {customer.isPending ? (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          Buscando o contato do cliente…
        </p>
      ) : customer.error ? (
        <MutationError error={customer.error} />
      ) : (
        <div className="space-y-4">
          {saved ? (
            <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <span className="text-muted-foreground">Para </span>
              <span className="font-medium">{customerName ?? "o cliente"}</span>
              <span className="text-muted-foreground"> · </span>
              <span className="font-mono">{formatWhatsappNumber(saved)}</span>
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span>
                  {customer.data?.phone
                    ? `O telefone cadastrado de ${customerName ?? "o cliente"} (${customer.data.phone}) não é um número de WhatsApp válido.`
                    : `${customerName ?? "Este cliente"} não tem telefone cadastrado.`}
                </span>
              </p>
              {canEditCustomer ? (
                <div className="space-y-1.5">
                  <Label htmlFor="whatsapp-number">WhatsApp do cliente</Label>
                  <Input
                    id="whatsapp-number"
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="(81) 99876-5432"
                    maxLength={32}
                    value={typedNumber}
                    onChange={(event) => setTypedNumber(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {typedNumber && !typed
                      ? "Informe o DDD e o número (com o +DDI se não for do Brasil)."
                      : "O número fica salvo no cadastro do cliente."}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Peça a quem administra os clientes para cadastrar o número.
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="whatsapp-text">Mensagem</Label>
            <Textarea
              id="whatsapp-text"
              rows={11}
              value={text}
              onChange={(event) => setEdited(event.target.value)}
              className="text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Você pode ajustar o texto antes de enviar.
            </p>
          </div>

          {documentReady ? (
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              <label className="flex items-start gap-2">
                <Checkbox
                  checked={withDocument}
                  onCheckedChange={(value) => {
                    setWithDocument(value === true);
                    /* O texto pronto muda com o anexo; uma edição manual é
                       refeita a partir dele. */
                    setEdited(null);
                  }}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">Enviar o PDF da OS</span>
                  <span className="block text-xs text-muted-foreground">
                    {canShareFiles
                      ? "Enviar com o PDF abre o compartilhamento do sistema: escolha o WhatsApp e o contato, e o arquivo vai junto com a mensagem."
                      : "O link do WhatsApp não carrega anexo: o PDF é baixado para você arrastar ou anexar na conversa que abre."}
                  </span>
                </span>
              </label>
              {withDocument && pdf.isPending ? (
                <p
                  role="status"
                  className="flex items-center gap-2 text-xs text-muted-foreground"
                >
                  <Loader2 className="size-3.5 animate-spin" />
                  Preparando o PDF da OS…
                </p>
              ) : null}
              {withDocument && pdf.isError ? (
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-destructive">
                  Não foi possível preparar o PDF; a conversa abre só com o
                  texto.
                  <button
                    type="button"
                    className="underline underline-offset-2"
                    onClick={() => void pdf.refetch()}
                  >
                    Tentar de novo
                  </button>
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      <DialogFooter className="gap-2 sm:gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
        <Button
          type="button"
          variant={sharesFile ? "outline" : "default"}
          disabled={
            !number ||
            busy !== null ||
            customer.isPending ||
            (wantsDocument && pdf.isPending)
          }
          onClick={openConversation}
        >
          {wantsDocument && pdf.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : wantsDocument && pdf.data ? (
            <Paperclip className="size-4" />
          ) : (
            <WhatsappGlyph className="size-4" />
          )}
          {needsNumber && typed
            ? "Salvar número e abrir conversa"
            : wantsDocument && pdf.data
              ? "Abrir conversa e baixar o PDF"
              : "Abrir conversa"}
        </Button>
        {sharesFile ? (
          <Button
            type="button"
            disabled={busy !== null}
            onClick={shareWithDocument}
          >
            {busy === "share" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Share2 className="size-4" />
            )}
            Enviar com o PDF
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
