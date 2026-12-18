/**
 * Período da Agenda — o recorte que o filtro escolhe.
 *
 * A Agenda deixou de ter "Dia / Semana / Mês / Lista" como modos separados.
 * O que a pessoa escolhe agora é **o período** (7 dias, 15 dias, 1 mês ou um
 * intervalo manual) e **como enxergá-lo** (calendário ou lista). A grade se
 * adapta ao tamanho do período:
 *
 * - até 7 dias → grade de horas, uma coluna por dia;
 * - mais que isso → grade de semanas, com os eventos em linhas compactas.
 *
 * O padrão é a semana atual: 7 dias a partir do domingo, no fuso da agenda.
 *
 * Os dias são chaves `AAAA-MM-DD` locais, inclusivas nas duas pontas — a
 * mesma chave usada para agrupar ocorrências, então período e grade nunca
 * discordam sobre em que dia algo está.
 */
import {
  addZonedDays,
  addZonedMonths,
  startOfZonedDay,
  startOfZonedMonth,
  startOfZonedWeek,
  zonedDateKey,
} from "./timezone";
import { enumerateDays, type ViewWindow } from "./view-window";

export const PERIOD_PRESETS = ["WEEK", "FORTNIGHT", "MONTH"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export type PeriodKind = PeriodPreset | "CUSTOM";

export const PERIOD_PRESET_LABELS: Readonly<Record<PeriodPreset, string>> = {
  WEEK: "7 dias",
  FORTNIGHT: "15 dias",
  MONTH: "1 mês",
};

/** Maior intervalo manual aceito — um ano. Acima disso a consulta pesa. */
export const MAX_PERIOD_DAYS = 366;

/** Até quantos dias a grade de horas é usada no lugar da grade de semanas. */
export const TIME_GRID_MAX_DAYS = 7;

export interface AgendaPeriod {
  readonly kind: PeriodKind;
  /** Primeiro dia, inclusivo (`AAAA-MM-DD`). */
  readonly start: string;
  /** Último dia, inclusivo (`AAAA-MM-DD`). */
  readonly end: string;
}

/** Instante da meia-noite local de uma chave de dia. */
export function dayKeyToInstant(dayKey: string, timeZone: string): Date {
  return startOfZonedDay(new Date(`${dayKey}T12:00:00Z`), timeZone);
}

function shiftKey(dayKey: string, days: number, timeZone: string): string {
  return zonedDateKey(
    addZonedDays(dayKeyToInstant(dayKey, timeZone), days, timeZone),
    timeZone,
  );
}

/** Quantos dias o período cobre, contando as duas pontas. */
export function periodLength(period: AgendaPeriod): number {
  const start = Date.parse(`${period.start}T12:00:00Z`);
  const end = Date.parse(`${period.end}T12:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

/**
 * Período de uma predefinição contendo `reference`.
 *
 * 7 e 15 dias começam no domingo da semana de referência; "1 mês" é o mês
 * do calendário, do dia 1 ao último dia.
 */
export function presetPeriod(
  preset: PeriodPreset,
  reference: Date,
  timeZone: string,
): AgendaPeriod {
  if (preset === "MONTH") {
    const first = startOfZonedMonth(reference, timeZone);
    const next = addZonedMonths(first, 1, timeZone);
    return {
      kind: preset,
      start: zonedDateKey(first, timeZone),
      end: zonedDateKey(addZonedDays(next, -1, timeZone), timeZone),
    };
  }

  const start = zonedDateKey(startOfZonedWeek(reference, timeZone), timeZone);
  const days = preset === "WEEK" ? 7 : 15;
  return { kind: preset, start, end: shiftKey(start, days - 1, timeZone) };
}

/** Intervalo manual. Inverte as pontas se vierem trocadas e limita o tamanho. */
export function customPeriod(
  first: string,
  last: string,
  timeZone: string,
): AgendaPeriod {
  const [start, end] = first <= last ? [first, last] : [last, first];
  const period: AgendaPeriod = { kind: "CUSTOM", start, end };
  if (periodLength(period) <= MAX_PERIOD_DAYS) return period;
  return {
    kind: "CUSTOM",
    start,
    end: shiftKey(start, MAX_PERIOD_DAYS - 1, timeZone),
  };
}

/** Avança ou recua um período inteiro do mesmo tamanho. */
export function shiftPeriod(
  period: AgendaPeriod,
  direction: 1 | -1,
  timeZone: string,
): AgendaPeriod {
  if (period.kind === "MONTH") {
    const reference = addZonedMonths(
      dayKeyToInstant(period.start, timeZone),
      direction,
      timeZone,
    );
    return presetPeriod("MONTH", reference, timeZone);
  }

  const step = periodLength(period) * direction;
  return {
    kind: period.kind,
    start: shiftKey(period.start, step, timeZone),
    end: shiftKey(period.end, step, timeZone),
  };
}

/** Janela de consulta do período: da meia-noite do início à do dia seguinte ao fim. */
export function periodWindow(
  period: AgendaPeriod,
  timeZone: string,
): ViewWindow {
  const from = dayKeyToInstant(period.start, timeZone);
  const to = addZonedDays(dayKeyToInstant(period.end, timeZone), 1, timeZone);
  return { from, to, days: enumerateDays(from, to, timeZone), timeZone };
}

/**
 * Dias da grade de semanas: o período estendido do domingo da primeira semana
 * ao sábado da última, para a grade fechar em linhas de sete.
 */
export function periodGridDays(
  period: AgendaPeriod,
  timeZone: string,
): readonly string[] {
  const gridStart = startOfZonedWeek(
    dayKeyToInstant(period.start, timeZone),
    timeZone,
  );
  const gridEnd = addZonedDays(
    startOfZonedWeek(dayKeyToInstant(period.end, timeZone), timeZone),
    7,
    timeZone,
  );
  return enumerateDays(gridStart, gridEnd, timeZone);
}

export function isInPeriod(dayKey: string, period: AgendaPeriod): boolean {
  return dayKey >= period.start && dayKey <= period.end;
}

/** Rótulo do período: "08 – 14 de dez. de 2026", "Dezembro de 2026"… */
export function describePeriod(
  period: AgendaPeriod,
  timeZone: string,
): string {
  const start = dayKeyToInstant(period.start, timeZone);

  if (period.kind === "MONTH") {
    const label = new Intl.DateTimeFormat("pt-BR", {
      timeZone,
      month: "long",
      year: "numeric",
    }).format(start);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  const end = dayKeyToInstant(period.end, timeZone);
  const full = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  if (period.start === period.end) {
    const label = new Intl.DateTimeFormat("pt-BR", {
      timeZone,
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
    }).format(start);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  const sameYear = period.start.slice(0, 4) === period.end.slice(0, 4);
  const head = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    day: "2-digit",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" as const }),
  });
  return `${head.format(start)} – ${full.format(end)}`;
}
