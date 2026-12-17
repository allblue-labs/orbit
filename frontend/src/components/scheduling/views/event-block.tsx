"use client";

/**
 * Bloco de uma ocorrência.
 *
 * É o único componente que sabe desenhar um evento; as quatro visões o
 * reutilizam em variantes diferentes. Ele recebe um `DaySegment` — já
 * recortado no dia — e não conhece endpoint algum.
 *
 * Marcas que ele apresenta, todas vindas do servidor:
 *
 * - **continuação** (`↑`/`↓`) quando a ocorrência atravessa a meia-noite;
 * - **recorrência**, de `occurrence.recurring`;
 * - **conflito**, da contagem que `GET /scheduling/conflicts` produziu;
 * - **fuso diferente**, quando o evento foi criado em outro fuso que não o da
 *   visão — nesse caso o horário local do evento é exibido junto.
 *
 * ## Variantes
 *
 * - `grid` — bloco posicionado na grade de horas;
 * - `inline` — faixa "dia todo" acima da grade de horas;
 * - `chip` — uma linha só, para as células da grade de semanas. Horário,
 *   título e marcas cabem em 20px; o restante fica no detalhe.
 */
import { AlertTriangle, ArrowDown, ArrowUp, Globe, Repeat } from "lucide-react";

import type { DaySegment } from "@/lib/scheduling";
import { formatZonedTime } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { eventStatusAccent, eventTypeLabel } from "../event-badges";

export function EventBlock({
  segment,
  timeZone,
  conflictCount,
  selected,
  onSelect,
  variant,
}: {
  segment: DaySegment;
  timeZone: string;
  conflictCount: number;
  selected: boolean;
  onSelect: (eventId: string) => void;
  variant: "grid" | "inline" | "chip";
}) {
  if (variant === "chip") {
    return (
      <EventChip
        segment={segment}
        timeZone={timeZone}
        conflictCount={conflictCount}
        selected={selected}
        onSelect={onSelect}
      />
    );
  }

  const { occurrence } = segment;
  const isOperation = occurrence.type === "OPERATION";
  const compact =
    isOperation ||
    (variant === "grid" && segment.endMinute - segment.startMinute < 45);
  const foreignZone = occurrence.timezone !== timeZone;

  return (
    <button
      type="button"
      onClick={() => onSelect(occurrence.eventId)}
      title={occurrence.title}
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded border-l-2 px-1 py-0.5 text-left leading-tight transition-colors",
        isOperation && "justify-center py-0.5",
        eventStatusAccent(occurrence.status),
        selected
          ? "bg-primary/20 ring-1 ring-primary/60"
          : "bg-surface-strong/80 hover:bg-surface-strong",
        occurrence.status === "CANCELLED" && "opacity-60",
      )}
    >
      <span className="flex min-w-0 items-center gap-1">
        {segment.continuesBefore ? (
          <ArrowUp
            className="size-3 shrink-0 text-muted-foreground"
            aria-label="Começou no dia anterior"
          />
        ) : null}
        {isOperation && !occurrence.allDay ? (
          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
            {formatZonedTime(occurrence.startsAt, timeZone)}
          </span>
        ) : null}
        <span className="truncate text-[11px] font-medium">
          {occurrence.title}
        </span>
        {occurrence.recurring ? (
          <Repeat
            className="size-3 shrink-0 text-muted-foreground"
            aria-label="Recorrente"
          />
        ) : null}
        {conflictCount > 0 ? (
          <AlertTriangle
            className="size-3 shrink-0 text-amber-400"
            aria-label={`${conflictCount} conflito(s)`}
          />
        ) : null}
        {segment.continuesAfter ? (
          <ArrowDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-label="Continua no dia seguinte"
          />
        ) : null}
      </span>

      {compact ? null : (
        <span className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
          {/*
           * O horário vai num elemento próprio para poder encurtar com
           * reticências. Solto, era texto anónimo dentro de um flex: não
           * encolhia, e o `overflow-hidden` do bloco cortava-o em silêncio.
           */}
          <span className="truncate">
            {occurrence.allDay ? (
              "Dia todo"
            ) : (
              <>
                {formatZonedTime(occurrence.startsAt, timeZone)}–
                {formatZonedTime(occurrence.endsAt, timeZone)}
              </>
            )}
          </span>
          {foreignZone ? (
            <span
              className="flex items-center gap-0.5"
              title={`Evento criado em ${occurrence.timezone}`}
            >
              <Globe className="size-2.5" aria-hidden />
              {formatZonedTime(occurrence.startsAt, occurrence.timezone)}
            </span>
          ) : null}
          <span className="truncate">· {eventTypeLabel(occurrence.type)}</span>
        </span>
      )}
    </button>
  );
}

function EventChip({
  segment,
  timeZone,
  conflictCount,
  selected,
  onSelect,
}: {
  segment: DaySegment;
  timeZone: string;
  conflictCount: number;
  selected: boolean;
  onSelect: (eventId: string) => void;
}) {
  const { occurrence } = segment;
  const time =
    occurrence.allDay || segment.continuesBefore
      ? null
      : formatZonedTime(occurrence.startsAt, timeZone);

  return (
    <button
      type="button"
      onClick={() => onSelect(occurrence.eventId)}
      title={`${time ? `${time} · ` : ""}${occurrence.title} · ${eventTypeLabel(occurrence.type)}`}
      className={cn(
        "flex h-5 w-full min-w-0 items-center gap-1 rounded-sm border-l-2 px-1 text-left text-[11px] leading-none transition-colors",
        eventStatusAccent(occurrence.status),
        selected
          ? "bg-primary/20 ring-1 ring-primary/60"
          : "hover:bg-surface-strong",
        occurrence.allDay && !selected && "bg-surface-strong/60",
        occurrence.status === "CANCELLED" && "line-through opacity-60",
      )}
    >
      {time ? (
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {time}
        </span>
      ) : null}
      <span className="truncate font-medium">{occurrence.title}</span>
      {occurrence.recurring ? (
        <Repeat
          className="size-2.5 shrink-0 text-muted-foreground"
          aria-label="Recorrente"
        />
      ) : null}
      {conflictCount > 0 ? (
        <AlertTriangle
          className="size-2.5 shrink-0 text-amber-400"
          aria-label={`${conflictCount} conflito(s)`}
        />
      ) : null}
    </button>
  );
}
