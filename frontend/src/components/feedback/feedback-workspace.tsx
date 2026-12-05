"use client";

/**
 * Feedback da operação.
 *
 * O canal para quem usa o Orbit no dia a dia contar o que travou, o que
 * poderia ser melhor, o que não entendeu e o que funcionou bem. Cada envio
 * fica registrado e chega por e-mail ao time do Orbit; a pessoa acompanha os
 * próprios envios ao lado.
 *
 * A tela de origem vai junto (`?de=/operacoes/…`, preenchido pelo atalho do
 * menu): "deu erro aqui" sem o "aqui" custa uma troca de mensagens a mais.
 */
import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  Bug,
  CheckCircle2,
  HeartHandshake,
  HelpCircle,
  Lightbulb,
  Loader2,
  Send,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
import { cn } from "@/lib/utils";
import {
  feedbackService,
  type FeedbackArea,
  type FeedbackCategory,
  type FeedbackItem,
  type FeedbackSeverity,
  type FeedbackStatus,
} from "@/services/feedback.service";

const CATEGORIES: readonly {
  value: FeedbackCategory;
  label: string;
  hint: string;
  icon: typeof Bug;
}[] = [
  {
    value: "PROBLEM",
    label: "Problema",
    hint: "Algo deu erro ou não funcionou",
    icon: Bug,
  },
  {
    value: "SUGGESTION",
    label: "Sugestão",
    hint: "Uma ideia para facilitar o trabalho",
    icon: Lightbulb,
  },
  {
    value: "QUESTION",
    label: "Dúvida",
    hint: "Não sei como fazer algo",
    icon: HelpCircle,
  },
  {
    value: "PRAISE",
    label: "Elogio",
    hint: "Algo que funcionou muito bem",
    icon: HeartHandshake,
  },
];

const AREAS: readonly { value: FeedbackArea; label: string }[] = [
  { value: "OPERATIONS", label: "Operações e atendimentos" },
  { value: "SCHEDULING", label: "Agenda" },
  { value: "CUSTOMERS", label: "Clientes e equipamentos" },
  { value: "QUOTES", label: "Orçamentos e vendas" },
  { value: "FINANCIAL", label: "Financeiro" },
  { value: "DOCUMENTS", label: "Documentos e relatórios" },
  { value: "PMOC", label: "PMOC" },
  { value: "MOBILE_APP", label: "Aplicativo mobile" },
  { value: "ACCOUNT", label: "Conta, equipe e plano" },
  { value: "OTHER", label: "Outro" },
];

const SEVERITIES: readonly {
  value: FeedbackSeverity;
  label: string;
  hint: string;
}[] = [
  { value: "LOW", label: "Baixa", hint: "Dá para contornar" },
  { value: "MEDIUM", label: "Média", hint: "Atrapalha o trabalho" },
  { value: "HIGH", label: "Alta", hint: "Impede parte do trabalho" },
  { value: "BLOCKING", label: "Bloqueante", hint: "A operação parou" },
];

const STATUS_LABEL: Record<FeedbackStatus, string> = {
  RECEIVED: "Recebido",
  IN_REVIEW: "Em análise",
  RESOLVED: "Resolvido",
  CLOSED: "Encerrado",
};

const CATEGORY_LABEL = Object.fromEntries(
  CATEGORIES.map((item) => [item.value, item.label]),
) as Record<FeedbackCategory, string>;
const AREA_LABEL = Object.fromEntries(
  AREAS.map((item) => [item.value, item.label]),
) as Record<FeedbackArea, string>;

const PLACEHOLDER: Record<FeedbackCategory, string> = {
  PROBLEM:
    "O que você estava fazendo, o que esperava que acontecesse e o que aconteceu. Se apareceu uma mensagem de erro, copie aqui.",
  SUGGESTION: "Conte a ideia e como ela ajudaria no dia a dia da equipe.",
  QUESTION: "Conte o que você está tentando fazer.",
  PRAISE: "Conte o que funcionou bem — isso também guia o que fazemos.",
};

/** Só caminhos internos: o parâmetro vem da URL e qualquer um o escreve. */
function originPath(value: string | null): string | undefined {
  if (!value || !value.startsWith("/") || value.startsWith("//"))
    return undefined;
  return value.slice(0, 300);
}

export function FeedbackWorkspace() {
  const params = useSearchParams();
  const origin = originPath(params.get("de"));
  const [sent, setSent] = useState<FeedbackItem | null>(null);

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className="glass-panel rounded-xl p-6">
        {sent ? (
          <SentPanel item={sent} onAgain={() => setSent(null)} />
        ) : (
          <FeedbackForm origin={origin} onSent={setSent} />
        )}
      </section>
      <MySubmissions />
    </div>
  );
}

function FeedbackForm({
  origin,
  onSent,
}: {
  origin?: string;
  onSent: (item: FeedbackItem) => void;
}) {
  const [category, setCategory] = useState<FeedbackCategory | null>(null);
  const [area, setArea] = useState<FeedbackArea | "">("");
  const [severity, setSeverity] = useState<FeedbackSeverity | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [allowContact, setAllowContact] = useState(true);

  const send = useApiMutation(feedbackService.create, {
    invalidate: [feedbackService.keys.module()],
    notify: "Feedback enviado. Obrigado!",
    onSuccess: (item) => onSent(item),
  });

  const missing = !category
    ? "Escolha o tipo de feedback."
    : !area
      ? "Escolha a área do Orbit."
      : category === "PROBLEM" && !severity
        ? "Diga o quanto o problema atrapalha."
        : title.trim().length < 3
          ? "Dê um título curto (pelo menos 3 letras)."
          : description.trim().length < 10
            ? "Descreva com um pouco mais de detalhe (pelo menos 10 letras)."
            : null;

  const submit = () => {
    if (missing || !category || !area) return;
    send.mutate({
      category,
      area,
      ...(category === "PROBLEM" && severity ? { severity } : {}),
      title: title.trim(),
      description: description.trim(),
      ...(origin ? { pagePath: origin } : {}),
      client: "WEB",
      allowContact,
    });
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">O que você quer contar?</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CATEGORIES.map((item) => {
            const Icon = item.icon;
            const active = category === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(item.value)}
                className={cn(
                  "flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-primary bg-primary/10"
                    : "border-border hover:bg-muted/50",
                )}
              >
                <Icon
                  className={cn(
                    "size-4",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <span className="text-sm font-medium">{item.label}</span>
                <span className="text-xs leading-snug text-muted-foreground">
                  {item.hint}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Área do Orbit" htmlFor="feedback-area">
          <Select
            value={area}
            onValueChange={(value) => setArea(value as FeedbackArea)}
          >
            <SelectTrigger id="feedback-area">
              <SelectValue placeholder="Escolha a área" />
            </SelectTrigger>
            <SelectContent>
              {AREAS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {category === "PROBLEM" ? (
          <Field label="Quanto atrapalha" htmlFor="feedback-severity">
            <Select
              value={severity ?? ""}
              onValueChange={(value) => setSeverity(value as FeedbackSeverity)}
            >
              <SelectTrigger id="feedback-severity">
                <SelectValue placeholder="Escolha a gravidade" />
              </SelectTrigger>
              <SelectContent>
                {SEVERITIES.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label} — {item.hint}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
      </div>

      <Field label="Título" htmlFor="feedback-title">
        <Input
          id="feedback-title"
          value={title}
          maxLength={160}
          placeholder="Ex.: Não consigo concluir a OS pelo app"
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>

      <Field
        label="Detalhes"
        htmlFor="feedback-description"
        hint={`${description.trim().length}/5000`}
      >
        <Textarea
          id="feedback-description"
          rows={7}
          maxLength={5000}
          value={description}
          placeholder={
            PLACEHOLDER[category ?? "PROBLEM"] ?? PLACEHOLDER.PROBLEM
          }
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>

      {origin ? (
        <p className="text-xs text-muted-foreground">
          Tela de origem: <span className="font-mono">{origin}</span>
        </p>
      ) : null}

      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={allowContact}
          onCheckedChange={(value) => setAllowContact(value === true)}
          className="mt-0.5"
        />
        <span>
          O time do Orbit pode me responder por e-mail
          <span className="block text-xs text-muted-foreground">
            Usamos o e-mail da sua conta, só para tratar deste assunto.
          </span>
        </span>
      </label>

      {send.error ? <MutationError error={send.error} /> : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {missing && (category || title || description) ? (
          <p className="text-xs text-muted-foreground">{missing}</p>
        ) : null}
        <Button type="submit" disabled={Boolean(missing) || send.isPending}>
          {send.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}
          Enviar feedback
        </Button>
      </div>
    </form>
  );
}

function SentPanel({
  item,
  onAgain,
}: {
  item: FeedbackItem;
  onAgain: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-4 py-6" role="status">
      <CheckCircle2 className="size-8 text-emerald-600" />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Recebemos o seu feedback</h2>
        <p className="text-sm text-muted-foreground">
          Ele já está com o time do Orbit. Protocolo{" "}
          <span className="font-mono">{item.id.slice(-8).toUpperCase()}</span>.
        </p>
      </div>
      <Button variant="outline" onClick={onAgain}>
        Enviar outro
      </Button>
    </div>
  );
}

function MySubmissions() {
  const { formatDateTime } = useDateFormatters();
  const mine = useApiQuery(feedbackService.keys.mine(), ({ signal }) =>
    feedbackService.mine({ signal }),
  );
  const items = mine.data?.data ?? [];

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold">Meus envios</h2>
      {mine.isPending ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : mine.error ? (
        <MutationError error={mine.error} />
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Você ainda não enviou feedback. O que você contar aqui chega direto ao
          time do Orbit.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-lg border p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 truncate text-sm font-medium">
                  {item.title}
                </p>
                <Badge variant="secondary" className="shrink-0">
                  {STATUS_LABEL[item.status] ?? item.status}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {CATEGORY_LABEL[item.category]} ·{" "}
                {AREA_LABEL[item.area] ?? item.area} ·{" "}
                {formatDateTime(item.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}
