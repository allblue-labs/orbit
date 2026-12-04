/**
 * Mensagens de WhatsApp de um atendimento — texto pronto e número do cliente.
 *
 * O Orbit ainda não envia mensagens sozinho. Até lá, quem opera abre a
 * conversa com o número cadastrado do cliente (`wa.me`) e o texto já vem
 * organizado: o que muda entre um atendimento e outro são só os dados.
 *
 * Tudo aqui é puro — nada de sessão, rede ou navegador — para que o texto e o
 * tratamento do número sejam testados sem montar tela.
 */

/** O que o texto precisa saber do atendimento. Campos ausentes somem do texto. */
export interface WhatsappOperationContext {
  organizationName?: string | null;
  customerName?: string | null;
  title: string;
  kindLabel?: string | null;
  /** O número da OS (`OS-000087`) quando existe; senão o código da operação. */
  reference?: string | null;
  scheduledStart?: string | null;
  completedAt?: string | null;
  timeZone?: string;
  address?: string | null;
  technicianName?: string | null;
  assets?: readonly string[];
}

export type WhatsappMessageKind = "scheduled" | "completed";

/**
 * O número no formato do `wa.me`: só dígitos, com o código do país.
 *
 * Cadastros brasileiros guardam o número como a pessoa digitou —
 * "(81) 99876-5432", "81998765432", "+55 81 99876-5432". Sem DDI, assume o
 * Brasil (55). Devolve `null` quando não dá para ter certeza do número: abrir
 * a conversa com a pessoa errada é pior do que pedir para corrigir.
 */
export function whatsappNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
    digits = digits.replace(/^00/, "");
    return digits.length >= 10 && digits.length <= 15 ? digits : null;
  }
  digits = digits.replace(/^0+/, "");
  // Celular (11) ou fixo (10) com DDD, sem o 55.
  if (digits.length === 10 || digits.length === 11) {
    return /^[1-9][0-9]/.test(digits) ? `55${digits}` : null;
  }
  // Já com o 55 na frente.
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55"))
    return digits;
  return null;
}

/** "(81) 99876-5432" para mostrar o destino antes de abrir a conversa. */
export function formatWhatsappNumber(digits: string): string {
  if (
    digits.startsWith("55") &&
    (digits.length === 12 || digits.length === 13)
  ) {
    const ddd = digits.slice(2, 4);
    const local = digits.slice(4);
    const split = local.length - 4;
    return `(${ddd}) ${local.slice(0, split)}-${local.slice(split)}`;
  }
  return `+${digits}`;
}

export function whatsappUrl(digits: string, text: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function when(iso: string | null | undefined, timeZone?: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  };
  const parts = new Intl.DateTimeFormat("pt-BR", options).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("weekday")}, ${get("day")}/${get("month")}/${get("year")} às ${get("hour")}:${get("minute")}`;
}

function line(label: string, value: string | null | undefined) {
  const text = value?.trim();
  return text ? `*${label}:* ${text}` : null;
}

function greeting(context: WhatsappOperationContext) {
  const name = context.customerName?.trim();
  const from = context.organizationName?.trim();
  return [
    name ? `Olá, ${name}! Tudo bem?` : "Olá! Tudo bem?",
    from ? `Aqui é da *${from}*.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Aviso de atendimento agendado — enviado ao criar ou a partir da lista. */
export function scheduledMessage(context: WhatsappOperationContext): string {
  const date = when(context.scheduledStart, context.timeZone);
  const details = [
    line("Serviço", context.title),
    line("Tipo", context.kindLabel),
    line("Ordem de serviço", context.reference),
    line("Data", date ?? "a combinar"),
    line("Endereço", context.address),
    line("Técnico", context.technicianName),
    line("Equipamentos", context.assets?.join(", ")),
  ].filter(Boolean);
  return [
    greeting(context),
    date ? "Seu atendimento está agendado:" : "Registramos o seu atendimento:",
    details.join("\n"),
    "Se precisar remarcar ou tiver alguma dúvida, é só responder esta mensagem.",
  ].join("\n\n");
}

/** Aviso de atendimento concluído; `withDocument` quando o PDF vai junto. */
export function completedMessage(
  context: WhatsappOperationContext,
  { withDocument = false }: { withDocument?: boolean } = {},
): string {
  const details = [
    line("Serviço", context.title),
    line("Tipo", context.kindLabel),
    line("Ordem de serviço", context.reference),
    line("Concluído em", when(context.completedAt, context.timeZone)),
    line("Técnico", context.technicianName),
    line("Equipamentos", context.assets?.join(", ")),
  ].filter(Boolean);
  return [
    greeting(context),
    "Seu atendimento foi concluído:",
    details.join("\n"),
    withDocument ? "Segue em anexo o relatório do atendimento (PDF)." : null,
    "Obrigado pela confiança! Qualquer dúvida, é só responder esta mensagem.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function whatsappMessage(
  kind: WhatsappMessageKind,
  context: WhatsappOperationContext,
  options?: { withDocument?: boolean },
) {
  return kind === "completed"
    ? completedMessage(context, options)
    : scheduledMessage(context);
}
