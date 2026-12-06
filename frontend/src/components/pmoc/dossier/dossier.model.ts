/**
 * Período do dossiê do PMOC — as mesmas regras que o servidor aplica, para a
 * tela recusar antes de pedir. O servidor continua sendo quem decide
 * (`PMOC_DOSSIER_PERIOD_INVALID`), no fuso da unidade.
 */
export const DOSSIER_MAX_DAYS = 5 * 366;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function validDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Hoje (AAAA-MM-DD) no fuso informado. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Sugestão inicial: os últimos doze meses até hoje. */
export function defaultDossierPeriod(today: string): {
  from: string;
  to: string;
} {
  const start = new Date(`${today}T00:00:00.000Z`);
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  start.setUTCDate(start.getUTCDate() + 1);
  return { from: start.toISOString().slice(0, 10), to: today };
}

/** Motivo da recusa, ou `null` quando o período pode ser pedido. */
export function dossierPeriodProblem(
  period: { from: string; to: string },
  today: string,
): string | null {
  if (!validDay(period.from) || !validDay(period.to))
    return "Informe as duas datas do período.";
  if (period.from > period.to) return "O início do período é posterior ao fim.";
  if (period.to > today) return "O período não pode terminar no futuro.";
  const days =
    (Date.parse(`${period.to}T00:00:00Z`) -
      Date.parse(`${period.from}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (days > DOSSIER_MAX_DAYS)
    return "O período máximo de um dossiê é de cinco anos.";
  return null;
}
