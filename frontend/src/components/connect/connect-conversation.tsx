"use client";

/**
 * Conversa da oportunidade (CN-04) dentro da caixa do Connect.
 *
 * Não é chat público nem CRM: uma conversa por solicitação e empresa, que
 * existe enquanto a oportunidade existe. A atualização é polling incremental
 * (`after=<último seq>`) no intervalo que a API sugere, com backoff em
 * falha e pausa com a aba oculta. Push e aviso na caixa só sinalizam.
 *
 * Envio: cada mensagem nasce com uma chave do cliente; "Tentar de novo" usa a
 * mesma chave, e o servidor devolve a mensagem gravada em vez de duplicar.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  FileText,
  Flag,
  Loader2,
  Lock,
  Paperclip,
  RotateCcw,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useApiMutation, useApiQuery } from "@/hooks/api";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { ApiError } from "@/lib/api-error";
import { cn } from "@/lib/utils";
import {
  connectService,
  type ConnectConversation,
  type ConnectMessage,
  type ConnectOutgoingMessage,
  type ConnectReportReason,
} from "@/services/connect.service";

const MAX_BACKOFF_MS = 60_000;
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf";
const CONTACT_HINT =
  /(\b\d{4,5}[-\s]?\d{4}\b|@[a-z0-9-]+\.[a-z]|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b)/i;

const REPORT_OPTIONS: { value: ConnectReportReason; label: string }[] = [
  { value: "SPAM", label: "Spam ou propaganda" },
  { value: "HARASSMENT", label: "Assédio ou ofensa" },
  { value: "FRAUD", label: "Tentativa de golpe" },
  { value: "INAPPROPRIATE", label: "Conteúdo impróprio" },
  { value: "PERSONAL_DATA", label: "Pedido indevido de dados pessoais" },
  { value: "OTHER", label: "Outro motivo" },
];

interface Pending {
  key: string;
  message: ConnectOutgoingMessage;
  fileLabel: string | null;
  state: "sending" | "failed";
  error: unknown;
}

const newKey = () =>
  `web-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")}`;

const readAsDataUri = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Junta mensagens por seq (sem duplicar, ordem determinística). */
function merge(list: ConnectMessage[], incoming: ConnectMessage[]) {
  const bySeq = new Map(list.map((m) => [m.seq, m]));
  for (const message of incoming) bySeq.set(message.seq, message);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

export function ConnectConversationPanel({
  opportunityId,
  canSend,
}: {
  opportunityId: string;
  canSend: boolean;
}) {
  const head = useApiQuery(
    connectService.keys.conversation(opportunityId),
    (options) => connectService.conversation(opportunityId, options),
  );
  if (head.isLoading)
    return (
      <div className="flex min-h-24 items-center justify-center">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  if (head.error || !head.data) return <MutationError error={head.error} />;
  return (
    <Thread
      key={head.data.id}
      initial={head.data}
      canSend={canSend}
      opportunityId={opportunityId}
    />
  );
}

function Thread({
  initial,
  canSend,
  opportunityId,
}: {
  initial: ConnectConversation;
  canSend: boolean;
  opportunityId: string;
}) {
  const { formatDateTime } = useDateFormatters();
  const [conversation, setConversation] = useState(initial);
  const [messages, setMessages] = useState<ConnectMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [offline, setOffline] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const latest = useRef(0);
  const backoff = useRef(0);
  const readSent = useRef(initial.companyLastReadSeq);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const id = initial.id;

  const apply = useCallback(
    (page: { items: ConnectMessage[]; conversation: ConnectConversation }) => {
      setConversation(page.conversation);
      if (page.items.length) {
        setMessages((list) => merge(list, page.items));
        latest.current = Math.max(
          latest.current,
          page.items[page.items.length - 1]!.seq,
        );
      }
    },
    [],
  );

  // Primeira página + polling incremental com backoff.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const controller = new AbortController();
    const schedule = (ms: number) => {
      if (!stopped && ms > 0) timer = setTimeout(tick, ms);
    };
    async function tick() {
      if (document.visibilityState === "hidden") return schedule(5_000);
      try {
        const page = await connectService.messages(
          id,
          latest.current ? { after: latest.current } : { limit: 30 },
          { signal: controller.signal, retries: 0 },
        );
        if (!latest.current) setHasOlder(page.hasOlder);
        apply(page);
        backoff.current = 0;
        setOffline(false);
        schedule(page.pollAfterMs);
      } catch {
        if (controller.signal.aborted) return;
        backoff.current = Math.min(
          MAX_BACKOFF_MS,
          backoff.current ? backoff.current * 2 : 4_000,
        );
        setOffline(true);
        schedule(backoff.current);
      }
    }
    void tick();
    const wake = () => {
      if (document.visibilityState === "visible" && timer) {
        clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      controller.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [id, apply]);

  // Marca como lida o que está na tela (o ponteiro só avança no servidor).
  useEffect(() => {
    const top = messages.length ? messages[messages.length - 1]!.seq : 0;
    if (top > readSent.current && document.visibilityState === "visible") {
      readSent.current = top;
      connectService
        .markRead(id, top)
        .then(setConversation)
        .catch(() => {
          readSent.current = 0;
        });
    }
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [id, messages]);

  const loadOlder = async () => {
    if (!messages.length) return;
    setLoadingOlder(true);
    try {
      const page = await connectService.messages(id, {
        before: messages[0]!.seq,
        limit: 30,
      });
      setHasOlder(page.hasOlder);
      setMessages((list) => merge(list, page.items));
    } finally {
      setLoadingOlder(false);
    }
  };

  const deliver = async (item: Pending) => {
    setPending((list) =>
      list.map((p) =>
        p.key === item.key ? { ...p, state: "sending", error: null } : p,
      ),
    );
    try {
      const sent = await connectService.sendMessage(id, item.key, item.message);
      setMessages((list) => merge(list, [sent.message]));
      latest.current = Math.max(latest.current, sent.message.seq);
      readSent.current = Math.max(readSent.current, sent.message.seq);
      setPending((list) => list.filter((p) => p.key !== item.key));
    } catch (error) {
      setPending((list) =>
        list.map((p) =>
          p.key === item.key ? { ...p, state: "failed", error } : p,
        ),
      );
    }
  };

  const submit = async () => {
    const text = body.trim();
    if (!text && !file) return;
    let attachment: ConnectOutgoingMessage["attachment"];
    if (file) {
      if (file.size > conversation.limits.maxAttachmentBytes) {
        setFileError("O arquivo passa de 700 KB.");
        return;
      }
      attachment = { dataUri: await readAsDataUri(file), fileName: file.name };
    }
    const item: Pending = {
      key: newKey(),
      message: { ...(text ? { body: text } : {}), attachment },
      fileLabel: file?.name ?? null,
      state: "sending",
      error: null,
    };
    setPending((list) => [...list, item]);
    setBody("");
    setFile(null);
    setFileError(null);
    void deliver(item);
  };

  const open = conversation.status === "OPEN";
  const writable = open && conversation.canSend && canSend;
  const contactWarning = CONTACT_HINT.test(body);
  const readByParty = conversation.partyLastReadSeq;
  const shown = useMemo(
    () => messages.filter((m) => !pending.some((p) => p.key === m.clientKey)),
    [messages, pending],
  );

  return (
    <div className="space-y-3" aria-label="Conversa com o consumidor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">Conversa com o consumidor</h4>
        <div className="flex items-center gap-2">
          {offline ? (
            <span className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
              <AlertTriangle className="size-3.5" /> Reconectando…
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setReporting(true)}
            aria-label="Denunciar comunicação abusiva"
          >
            <Flag className="mr-1 size-3.5" /> Denunciar
          </Button>
        </div>
      </div>

      <p className="flex gap-2 rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
        {conversation.privacyNotice}
      </p>

      {!open ? (
        <p className="flex gap-2 rounded-lg border border-dashed p-2 text-xs text-muted-foreground">
          <Lock className="mt-0.5 size-3.5 shrink-0" />
          {conversation.status === "CLOSED"
            ? "Conversa encerrada."
            : "Conversa somente leitura: a oportunidade não está mais ativa."}
          {conversation.hiddenMessageCount === 1
            ? " 1 mensagem do consumidor deixou de ficar visível."
            : conversation.hiddenMessageCount
              ? ` ${conversation.hiddenMessageCount} mensagens do consumidor deixaram de ficar visíveis.`
              : ""}
        </p>
      ) : null}

      <div className="max-h-[28rem] space-y-2 overflow-y-auto rounded-lg border p-3">
        {hasOlder ? (
          <div className="text-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadOlder()}
              disabled={loadingOlder}
            >
              {loadingOlder ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                "Mensagens anteriores"
              )}
            </Button>
          </div>
        ) : null}
        {shown.map((message) =>
          message.kind === "SYSTEM" ? (
            <p
              key={message.id}
              className="py-1 text-center text-xs text-muted-foreground"
            >
              {message.systemText ?? "Atualização da solicitação"} ·{" "}
              {formatDateTime(message.createdAt)}
            </p>
          ) : (
            <Bubble
              key={message.id}
              conversationId={id}
              message={message}
              read={message.mine && readByParty >= message.seq}
              at={formatDateTime(message.createdAt)}
            />
          ),
        )}
        {pending.map((item) => (
          <div key={item.key} className="flex justify-end">
            <div className="max-w-[80%] space-y-1 rounded-lg bg-primary/10 px-3 py-2 text-sm">
              {item.message.body ? (
                <p className="whitespace-pre-wrap">{item.message.body}</p>
              ) : null}
              {item.fileLabel ? (
                <p className="flex items-center gap-1 text-xs">
                  <Paperclip className="size-3" /> {item.fileLabel}
                </p>
              ) : null}
              {item.state === "sending" ? (
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" /> Enviando…
                </p>
              ) : (
                <div className="space-y-1">
                  <p className="flex items-center gap-1 text-xs text-destructive">
                    <AlertTriangle className="size-3" /> Não enviada.
                    {failureText(item.error)}
                  </p>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void deliver(item)}
                    >
                      <RotateCcw className="mr-1 size-3" /> Tentar de novo
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setPending((list) =>
                          list.filter((p) => p.key !== item.key),
                        )
                      }
                    >
                      Descartar
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      {writable ? (
        <div className="space-y-2">
          <Textarea
            value={body}
            maxLength={conversation.limits.maxBodyLength}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Escreva para o consumidor…"
            aria-label="Mensagem"
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
                void submit();
            }}
          />
          {contactWarning ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Parece um telefone, e-mail ou documento. Combine contatos só
              quando forem necessários para o atendimento.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setFileError(null);
                  event.target.value = "";
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip className="mr-1 size-3.5" /> Anexar
              </Button>
              {file ? (
                <span className="flex items-center gap-1">
                  {file.name}
                  <button
                    type="button"
                    aria-label="Remover anexo"
                    onClick={() => setFile(null)}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ) : (
                <span>Imagem ou PDF, até 700 KB.</span>
              )}
              {fileError ? (
                <span className="text-destructive">{fileError}</span>
              ) : null}
            </div>
            <Button
              size="sm"
              onClick={() => void submit()}
              disabled={!body.trim() && !file}
            >
              <Send className="mr-1 size-3.5" /> Enviar
            </Button>
          </div>
          {messages.every((m) => !m.mine || m.kind === "SYSTEM") ? (
            <p className="text-xs text-muted-foreground">
              A primeira resposta também registra ciência da oportunidade.
            </p>
          ) : null}
        </div>
      ) : open && !canSend ? (
        <p className="text-xs text-muted-foreground">
          Seu acesso permite ler a conversa, mas não responder.
        </p>
      ) : null}

      <ReportDialog
        conversationId={id}
        opportunityId={opportunityId}
        messages={messages.filter((m) => !m.mine && m.kind === "TEXT")}
        open={reporting}
        onOpenChange={setReporting}
      />
    </div>
  );
}

function failureText(error: unknown): string {
  if (error instanceof ApiError) {
    const wait = error.retryAfterSeconds;
    return ` ${error.message}${wait ? ` Tente em cerca de ${Math.ceil(wait / 60)} min.` : ""}`;
  }
  return " Verifique a conexão.";
}

function Bubble({
  conversationId,
  message,
  read,
  at,
}: {
  conversationId: string;
  message: ConnectMessage;
  read: boolean;
  at: string;
}) {
  return (
    <div className={cn("flex", message.mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] space-y-1 rounded-lg px-3 py-2 text-sm",
          message.mine ? "bg-primary/10" : "bg-muted",
        )}
      >
        {!message.mine ? (
          <p className="text-xs font-medium text-muted-foreground">
            {message.senderLabel}
          </p>
        ) : null}
        {message.redacted ? (
          <p className="italic text-muted-foreground">Conteúdo removido.</p>
        ) : message.body ? (
          <p className="whitespace-pre-wrap break-words">{message.body}</p>
        ) : null}
        {message.attachments.map((file) => (
          <ConversationFile
            key={file.id}
            conversationId={conversationId}
            file={file}
          />
        ))}
        <p className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
          {at}
          {message.mine ? (
            read ? (
              <CheckCheck className="size-3 text-primary" aria-label="Lida" />
            ) : (
              <Check className="size-3" aria-label="Enviada" />
            )
          ) : null}
        </p>
      </div>
    </div>
  );
}

/** Anexo privado: baixado com a sessão, nunca por URL pública. */
function ConversationFile({
  conversationId,
  file,
}: {
  conversationId: string;
  file: ConnectMessage["attachments"][number];
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const image = file.mimeType.startsWith("image/");
  useEffect(() => {
    if (!image) return;
    const controller = new AbortController();
    let local: string | null = null;
    connectService
      .conversationFile(conversationId, file.id, controller.signal)
      .then((blob) => {
        local = URL.createObjectURL(blob);
        setUrl(local);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (local) URL.revokeObjectURL(local);
    };
  }, [conversationId, file.id, image]);

  if (!image)
    return (
      <button
        type="button"
        className="flex items-center gap-1 text-xs underline"
        onClick={() => {
          void connectService
            .conversationFile(conversationId, file.id)
            .then((blob) => {
              const local = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = local;
              link.download = file.fileName;
              link.click();
              setTimeout(() => URL.revokeObjectURL(local), 5_000);
            });
        }}
      >
        <FileText className="size-3.5" /> {file.fileName}
        {file.pageCount ? ` · ${file.pageCount} pág.` : ""}
      </button>
    );
  if (failed)
    return (
      <p className="text-xs text-muted-foreground">Imagem indisponível.</p>
    );
  if (!url) return <Loader2 className="size-4 animate-spin" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- blob local privado
    <img
      src={url}
      alt={file.fileName}
      className="max-h-48 rounded-md border object-contain"
    />
  );
}

function ReportDialog({
  conversationId,
  opportunityId,
  messages,
  open,
  onOpenChange,
}: {
  conversationId: string;
  opportunityId: string;
  messages: ConnectMessage[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState<ConnectReportReason>("HARASSMENT");
  const [messageId, setMessageId] = useState<string>("none");
  const [note, setNote] = useState("");
  const report = useApiMutation(
    () =>
      connectService.reportConversation(conversationId, {
        reason,
        ...(messageId !== "none" ? { messageId } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    {
      invalidate: [connectService.keys.conversation(opportunityId)],
      notify: "Denúncia registrada. A equipe do Orbit vai analisar.",
      onSuccess: () => onOpenChange(false),
    },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Denunciar comunicação abusiva</DialogTitle>
          <DialogDescription>
            A denúncia fica registrada para a equipe do Orbit. O consumidor não
            é avisado.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>Motivo</Label>
            <Select
              value={reason}
              onValueChange={(value) => setReason(value as ConnectReportReason)}
            >
              <SelectTrigger aria-label="Motivo da denúncia">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REPORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {messages.length ? (
            <div className="space-y-1">
              <Label>Mensagem (opcional)</Label>
              <Select value={messageId} onValueChange={setMessageId}>
                <SelectTrigger aria-label="Mensagem denunciada">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">A conversa toda</SelectItem>
                  {messages.slice(-10).map((message) => (
                    <SelectItem key={message.id} value={message.id}>
                      {(message.body ?? "Anexo").slice(0, 60)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-1">
            <Label htmlFor="report-note">Observação (opcional)</Label>
            <Textarea
              id="report-note"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {report.error ? <MutationError error={report.error} /> : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            onClick={() => report.mutate()}
            disabled={report.isPending}
          >
            Denunciar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
