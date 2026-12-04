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
  const [busy, setBusy] = useState<"open" | "share" | null>(null);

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

  const fetchDocument = () =>
    fetchIssuedDocumentFile(
      { executionId: document!.executionId },
      { code: document!.code, title: document!.title },
    );

  /** Cadastra o número digitado, quando é o caso, antes de abrir a conversa. */
  const persistNumber = async () => {
    if (saved || !typed) return;
    await update.mutateAsync({ phone: typedNumber.trim() });
  };

  const openConversation = async () => {
    if (!number) return;
    /* Abre a aba no gesto: depois de um `await`, o navegador bloquearia. */
    const tab = window.open("", "_blank");
    setBusy("open");
    try {
      await persistNumber();
      if (documentReady && withDocument) {
        try {
          saveFile(await fetchDocument());
          notifyInfo(
            "PDF da OS baixado.",
            "Anexe o arquivo na conversa pelo clipe do WhatsApp.",
          );
        } catch (error) {
          notifyError(
            "Não foi possível baixar o PDF da OS.",
            error instanceof FetchBlocked
              ? "Baixe o documento pela operação e anexe na conversa."
              : errorCopy(error),
          );
        }
      }
      const url = whatsappUrl(number, text);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.assign(url);
      }
      onDone();
    } catch (error) {
      tab?.close();
      notifyError(
        "Não foi possível salvar o número do cliente.",
        errorCopy(error),
      );
    } finally {
      setBusy(null);
    }
  };

  const canShareFiles =
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function";

  const shareWithDocument = async () => {
    setBusy("share");
    try {
      await persistNumber();
      const file = await fetchDocument();
      if (!navigator.canShare({ files: [file], text })) {
        saveFile(file);
        notifyInfo(
          "PDF da OS baixado.",
          "Este navegador não compartilha arquivos. Use Abrir conversa e anexe o arquivo.",
        );
        return;
      }
      await navigator.share({ files: [file], text });
      onDone();
    } catch (error) {
      const outcome = shareOutcomeOf(error);
      if (outcome === "cancelled") return;
      if (outcome === "activation") {
        notifyInfo("Toque de novo para compartilhar.");
        return;
      }
      notifyError("Não foi possível compartilhar o PDF.", errorCopy(error));
    } finally {
      setBusy(null);
    }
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
                    O WhatsApp não recebe anexo por link: o PDF é baixado para
                    você anexar na conversa que abre.
                  </span>
                </span>
              </label>
              {withDocument && canShareFiles ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null || !number}
                  onClick={() => void shareWithDocument()}
                >
                  {busy === "share" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Share2 className="size-4" />
                  )}
                  Compartilhar PDF e mensagem pelo sistema
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
        <Button
          type="button"
          disabled={!number || busy !== null || customer.isPending}
          onClick={() => void openConversation()}
        >
          {busy === "open" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : documentReady && withDocument ? (
            <Paperclip className="size-4" />
          ) : (
            <WhatsappGlyph className="size-4" />
          )}
          {needsNumber && typed
            ? "Salvar número e abrir conversa"
            : "Abrir conversa"}
        </Button>
      </DialogFooter>
    </>
  );
}
