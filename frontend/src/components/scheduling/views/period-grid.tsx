"use client";

/**
 * Grade de semanas — períodos maiores que 7 dias (15 dias, 1 mês, manual).
 *
 * A grade fecha em linhas de sete, do domingo da primeira semana ao sábado da
 * última; os dias fora do período ficam esmaecidos, mas preenchidos — a
 * consulta pede a grade inteira para as bordas não sugerirem "nada agendado"
 * quando há.
 *
 * Cada evento é uma linha de 20px (horário + título). A célula mostra os
 * primeiros e declara quantos ficaram de fora; clicar no número do dia abre
 * aquele dia na grade de horas.
 */
import {
  dayNumber,
  isInPeriod,
  type AgendaPeriod,
  type DayBucket,
} from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { EventBlock } from "./event-block";

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MAX_PER_CELL = 4;
const MONTHS = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];

export function PeriodGridView({
  days,
  buckets,
  period,
  timeZone,
  conflicts,
  selectedEventId,
  todayKey,
  onSelect,
  onOpenDay,
}: {
  days: readonly string[];
  buckets: ReadonlyMap<string, DayBucket>;
  period: AgendaPeriod;
  timeZone: string;
  conflicts: ReadonlyMap<string, number>;
  selectedEventId: string | null;
  todayKey: string;
  onSelect: (eventId: string) => void;
  onOpenDay: (dayKey: string) => void;
}) {
  return (
    <div
      /** Rola na horizontal em telas estreitas em vez de cortar os últimos dias. */
      className="glass-panel overflow-x-auto rounded-xl"
    >
      <div className="grid min-w-[42rem] grid-cols-7 border-b border-border">
        {WEEKDAYS.map((weekday) => (
          <div
            key={weekday}
            className="px-2 py-1.5 text-center text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
          >
            {weekday}
          </div>
        ))}
      </div>

      <div className="grid min-w-[42rem] grid-cols-7">
        {days.map((dayKey, index) => {
          const bucket = buckets.get(dayKey);
          const entries = [...(bucket?.allDay ?? []), ...(bucket?.timed ?? [])];
          const visible = entries.slice(0, MAX_PER_CELL);
          const hidden = entries.length - visible.length;
          const inPeriod = isInPeriod(dayKey, period);
          const isToday = dayKey === todayKey;
          const showMonth = dayKey.endsWith("-01") || index === 0;

          return (
            <div
              key={dayKey}
              data-day={dayKey}
              className={cn(
                "flex min-h-24 min-w-0 flex-col gap-0.5 border-t border-l border-border p-1 [&:nth-child(7n+1)]:border-l-0",
                !inPeriod && "bg-surface-strong/20 opacity-60",
                isToday && "bg-primary/5",
              )}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onOpenDay(dayKey)}
                  className={cn(
                    "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] tabular-nums transition-colors hover:bg-surface-strong",
                    isToday
                      ? "bg-primary font-semibold text-primary-foreground hover:bg-primary"
                      : inPeriod
                        ? "text-foreground"
                        : "text-muted-foreground",
                  )}
                  aria-label={`Abrir o dia ${dayKey.split("-").reverse().join("/")}`}
                >
                  {dayNumber(dayKey)}
                  {showMonth ? (
                    <span className="ml-0.5 font-normal">
                      {MONTHS[Number(dayKey.slice(5, 7)) - 1]}
                    </span>
                  ) : null}
                </button>
                {entries.length > 0 ? (
                  <span className="text-[10px] text-muted-foreground tabular-nums">
                    {entries.length}
                  </span>
                ) : null}
              </div>

              {visible.map((segment) => (
                <EventBlock
                  key={`${segment.occurrence.occurrenceId}-${dayKey}`}
                  segment={segment}
                  timeZone={timeZone}
                  conflictCount={conflicts.get(segment.occurrence.eventId) ?? 0}
                  selected={selectedEventId === segment.occurrence.eventId}
                  onSelect={onSelect}
                  variant="chip"
                />
              ))}

              {hidden > 0 ? (
                <button
                  type="button"
                  onClick={() => onOpenDay(dayKey)}
                  className="w-full px-1 text-left text-[10px] font-medium text-primary hover:underline"
                >
                  + {hidden} {hidden === 1 ? "evento" : "eventos"}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
