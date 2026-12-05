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
import {
  AlertTriangle,
  FileText,
  Loader2,
  RotateCcw,
  Send,
} from "lucide-react";

import { useAction } from "@/actions";
import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  isDocumentIssued,
  issuedFileName,
  shareOutcomeOf,
} from "@/documents/issued-document";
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
          className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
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
    typeof navigator.canShare === "function" &&
    (!pdf.data || navigator.canShare({ files: [pdf.data] }));

  /**
   * Uma ação só, decidida pelo que dá para fazer:
   * - sem anexo: abre a conversa com o cliente, texto pronto;
   * - com anexo e compartilhamento de arquivos: a folha do sistema leva PDF e
   *   texto juntos (o link do WhatsApp não carrega arquivo);
   * - com anexo sem esse recurso: abre a conversa e baixa o PDF para anexar.
   */
  const mode: "open" | "share" | "open-download" = !wantsDocument
    ? "open"
    : canShareFiles
      ? "share"
      : "open-download";

  /** Também síncrono até o `share`: nada de `await` antes da folha abrir. */
  const shareWithDocument = () => {
    const file = pdf.data;
    if (!file) return;
    persistNumber();
    setBusy("share");
    navigator
      .share({ files: [file], text })
      .then(onDone)
      .catch((error: unknown) => {
        const outcome = shareOutcomeOf(error);
        if (outcome === "cancelled") return;
        notifyError(
          "O navegador não compartilhou o PDF.",
          "Desligue o anexo para abrir a conversa só com o texto, ou tente de novo.",
        );
      })
      .finally(() => setBusy(null));
  };

  const who = customerName ?? "o cliente";
  const attachmentBlocked = wantsDocument && !pdf.data;
  const primaryDisabled =
    busy !== null ||
    customer.isPending ||
    attachmentBlocked ||
    (mode !== "share" && !number);

  const primaryLabel =
    mode === "share"
      ? "Enviar com o PDF"
      : needsNumber && typed
        ? "Salvar número e abrir o WhatsApp"
        : mode === "open-download"
          ? "Abrir o WhatsApp e baixar o PDF"
          : "Abrir o WhatsApp";

  const hint =
    mode === "share"
      ? `Na próxima tela, escolha o WhatsApp e a conversa com ${who}. O PDF e a mensagem vão juntos.`
      : mode === "open-download"
        ? "O link do WhatsApp não leva anexo: arraste o PDF baixado para a conversa."
        : `A conversa com ${who} abre com a mensagem pronta.`;

  return (
    <>
      <DialogHeader className="border-b px-6 pb-4 pt-6 text-left">
        <DialogTitle className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-full bg-[#25d366]/12 text-[#1da851]">
            <WhatsappGlyph className="size-4" />
          </span>
          {title}
        </DialogTitle>
        <DialogDescription>
          Confira o destino e a mensagem antes de enviar.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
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
          <>
            <section className="space-y-2">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Para
              </h3>
              {saved ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
                  <span className="truncate text-sm font-medium">{who}</span>
                  <span className="shrink-0 font-mono text-sm text-muted-foreground">
                    {formatWhatsappNumber(saved)}
                  </span>
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                  <p className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                    <span>
                      {customer.data?.phone
                        ? `O telefone cadastrado de ${who} (${customer.data.phone}) não é um número de WhatsApp válido.`
                        : `${customerName ?? "Este cliente"} não tem telefone cadastrado.`}
                    </span>
                  </p>
                  {canEditCustomer ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="whatsapp-number">
                        WhatsApp do cliente
                      </Label>
                      <Input
                        id="whatsapp-number"
                        inputMode="tel"
                        autoComplete="off"
                        placeholder="(81) 99876-5432"
                        maxLength={32}
                        value={typedNumber}
                        onChange={(event) => setTypedNumber(event.target.value)}
                        className="bg-background"
                      />
                      <p className="text-xs text-muted-foreground">
                        {typedNumber && !typed
                          ? "Informe o DDD e o número (com o +DDI se não for do Brasil)."
                          : "O número fica salvo no cadastro do cliente."}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Peça a quem administra os clientes para cadastrar o
                      número.
                    </p>
                  )}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label
                  htmlFor="whatsapp-text"
                  className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
                >
                  Mensagem
                </Label>
                {edited !== null ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => setEdited(null)}
                  >
                    <RotateCcw className="size-3" />
                    Restaurar texto pronto
                  </button>
                ) : null}
              </div>
              <Textarea
                id="whatsapp-text"
                value={text}
                onChange={(event) => setEdited(event.target.value)}
                className="min-h-56 resize-y text-sm leading-relaxed"
              />
            </section>

            {documentReady ? (
              <section className="space-y-2">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Anexo
                </h3>
                <div
                  className={cn(
                    "flex items-center gap-3 rounded-lg border px-3 py-2.5",
                    !withDocument && "opacity-60",
                  )}
                >
                  <FileText className="size-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {pdf.data?.name ??
                        issuedFileName(document!, "application/pdf")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {!withDocument ? (
                        "Não vai junto"
                      ) : pdf.isPending ? (
                        <span className="inline-flex items-center gap-1">
                          <Loader2 className="size-3 animate-spin" />
                          Preparando o PDF…
                        </span>
                      ) : pdf.isError ? (
                        <span className="text-destructive">
                          {pdf.error instanceof FetchBlocked
                            ? "O PDF não pôde ser lido pelo navegador."
                            : "Não foi possível preparar o PDF."}{" "}
                          <button
                            type="button"
                            className="underline underline-offset-2"
                            onClick={() => void pdf.refetch()}
                          >
                            Tentar de novo
                          </button>
                        </span>
                      ) : pdf.data ? (
                        `PDF · ${fileSize(pdf.data.size)}`
                      ) : null}
                    </p>
                  </div>
                  <Switch
                    checked={withDocument}
                    aria-label="Enviar o PDF da OS"
                    onCheckedChange={(value) => {
                      setWithDocument(value);
                      /* O texto pronto muda com o anexo; uma edição manual é
                         refeita a partir dele. */
                      setEdited(null);
                    }}
                  />
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t bg-muted/30 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground sm:max-w-[55%]">{hint}</p>
        <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={primaryDisabled}
            onClick={mode === "share" ? shareWithDocument : openConversation}
            className="bg-[#1da851] text-white hover:bg-[#178f45]"
          >
            {busy !== null || (wantsDocument && pdf.isPending) ? (
              <Loader2 className="size-4 animate-spin" />
            ) : mode === "share" ? (
              <Send className="size-4" />
            ) : (
              <WhatsappGlyph className="size-4" />
            )}
            {primaryLabel}
          </Button>
        </div>
      </div>
    </>
  );
}

function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}
