"use client";

/**
 * Grade de horas — base das visões de dia e semana.
 *
 * Uma grade com N colunas: a visão do dia usa uma, a da semana usa sete. Não
 * há dois componentes de calendário, e acrescentar uma visão de "3 dias" seria
 * passar `days` com três chaves.
 *
 * **Sem biblioteca de calendário.** O que a grade precisa — posicionar blocos
 * por minuto e distribuir sobreposições em faixas — são vinte linhas de
 * aritmética sobre dados que o backend já entregou prontos. Uma dependência
 * externa traria seu próprio modelo de evento, seu próprio tratamento de fuso
 * e seu próprio calendário de recorrência, justamente as três coisas que aqui
 * pertencem ao servidor.
 *
 * As sobreposições desenhadas aqui são **layout**, não detecção de conflito:
 * quem diz que dois eventos conflitam é `GET /scheduling/conflicts`.
 */
import { useState } from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { layoutDay, type DayBucket, type DaySegment } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { laneGeometry } from "@/lib/scheduling-lane-geometry";
import { EventBlock } from "./event-block";

/** 40px por hora: um evento de 30 min ainda mostra o título sem inflar a grade. */
const HOUR_HEIGHT = 40;
const MINUTES_IN_DAY = 24 * 60;
/** Primeira hora visível ao abrir — a grade rola sozinha até aqui. */
const FOCUS_HOUR = 7;
/**
 * Quantos agendamentos simultâneos cabem lado a lado. Na semana a coluna tem
 * ~170px: dois blocos ainda mostram título; o resto vira "+N".
 */
const WEEK_MAX_LANES = 2;
const DAY_MAX_LANES = 5;

export interface TimeGridProps {
  days: readonly string[];
  buckets: ReadonlyMap<string, DayBucket>;
  timeZone: string;
  conflicts: ReadonlyMap<string, number>;
  selectedEventId: string | null;
  onSelect: (eventId: string) => void;
  /** Cabeçalho de cada coluna. Ausente na visão de um dia só. */
  renderHeader?: (dayKey: string) => React.ReactNode;
}

export function TimeGrid({
  days,
  buckets,
  timeZone,
  conflicts,
  selectedEventId,
  onSelect,
  renderHeader,
}: TimeGridProps) {
  const allDayRows = days.map((day) => buckets.get(day)?.allDay ?? []);
  const hasAllDay = allDayRows.some((row) => row.length > 0);

  return (
    <div
      /**
       * A semana rola dentro do painel, não some nele.
       *
       * `overflow-hidden` existia para as bordas arredondadas, e numa tela de
       * 375px cortava trinta pixels da grade — os dois últimos dias ficavam
       * inalcançáveis, sem barra e sem aviso. Rolar na horizontal mantém a
       * grade inteira ao alcance e o corte onde ele é decoração.
       */
      className="glass-panel overflow-x-auto rounded-xl"
    >
      <div className={days.length > 1 ? "min-w-[42rem]" : undefined}>
      {renderHeader ? (
        <div
          className="grid border-b border-border"
          style={{ gridTemplateColumns: `4rem repeat(${days.length}, 1fr)` }}
        >
          <div />
          {days.map((day) => (
            <div key={day} className="min-w-0 border-l border-border px-1 py-1">
              {renderHeader(day)}
            </div>
          ))}
        </div>
      ) : null}

      {hasAllDay ? (
        <div
          className="grid border-b border-border bg-surface-strong/30"
          style={{ gridTemplateColumns: `4rem repeat(${days.length}, 1fr)` }}
        >
          <div className="px-2 py-2 text-[10px] text-muted-foreground uppercase">
            Dia todo
          </div>
          {days.map((day, index) => (
            <div key={day} className="min-w-0 space-y-0.5 border-l border-border p-1">
              {allDayRows[index].map((segment) => (
                <EventBlock
                  key={`${segment.occurrence.occurrenceId}-allday`}
                  segment={segment}
                  timeZone={timeZone}
                  conflictCount={conflicts.get(segment.occurrence.eventId) ?? 0}
                  selected={selectedEventId === segment.occurrence.eventId}
                  onSelect={onSelect}
                  variant="chip"
                />
              ))}
            </div>
          ))}
        </div>
      ) : null}

      <div
        className="max-h-[34rem] overflow-y-auto"
        ref={(node) => {
          /**
           * Rola até a manhã ao montar. Callback de ref em vez de efeito: é
           * um ajuste de apresentação no nó, não estado de React.
           */
          if (node && node.scrollTop === 0) {
            node.scrollTop = FOCUS_HOUR * HOUR_HEIGHT;
          }
        }}
      >
        <div
          className="grid"
          style={{ gridTemplateColumns: `4rem repeat(${days.length}, 1fr)` }}
        >
          <HourGutter />
          {days.map((day) => (
            <DayColumn
              key={day}
              segments={buckets.get(day)?.timed ?? []}
              maxLanes={days.length > 1 ? WEEK_MAX_LANES : DAY_MAX_LANES}
              timeZone={timeZone}
              conflicts={conflicts}
              selectedEventId={selectedEventId}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}

function HourGutter() {
  return (
    <div className="relative" style={{ height: 24 * HOUR_HEIGHT }}>
      {Array.from({ length: 24 }, (_, hour) => (
        <div
          key={hour}
          className="absolute right-2 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums"
          style={{ top: hour * HOUR_HEIGHT }}
        >
          {hour === 0 ? "" : `${String(hour).padStart(2, "0")}:00`}
        </div>
      ))}
    </div>
  );
}

/** Altura de um atendimento na grade: uma linha (horário + título). */
const OPERATION_HEIGHT = 20;
/** Altura mínima de qualquer bloco, para o título continuar legível. */
const MIN_HEIGHT = 18;
/** Tira do "+N" à direita de um grupo que transbordou. */
const OVERFLOW_WIDTH = "2.25rem";
const pxToMinutes = (px: number) => (px / HOUR_HEIGHT) * 60;

function blockHeight(segment: DaySegment): number {
  if (segment.occurrence.type === "OPERATION") return OPERATION_HEIGHT;
  const raw =
    ((segment.endMinute - segment.startMinute) / MINUTES_IN_DAY) *
    24 *
    HOUR_HEIGHT;
  return Math.max(raw, MIN_HEIGHT);
}

function DayColumn({
  segments,
  timeZone,
  conflicts,
  selectedEventId,
  maxLanes,
  onSelect,
}: {
  segments: readonly DaySegment[];
  timeZone: string;
  conflicts: ReadonlyMap<string, number>;
  selectedEventId: string | null;
  maxLanes: number;
  onSelect: (eventId: string) => void;
}) {
  /**
   * Faixas calculadas pela altura desenhada: um atendimento de 8h ocupa uma
   * linha na grade e não deve espremer o que vem duas horas depois.
   */
  const layout = layoutDay(segments, {
    maxLanes,
    visualEndMinute: (segment) =>
      segment.startMinute + pxToMinutes(blockHeight(segment)),
  });
  const topOf = (minute: number) =>
    (minute / MINUTES_IN_DAY) * 24 * HOUR_HEIGHT;

  return (
    <div
      className="relative border-l border-border"
      style={{ height: 24 * HOUR_HEIGHT }}
    >
      {Array.from({ length: 24 }, (_, hour) => (
        <div
          key={hour}
          className={cn(
            "absolute inset-x-0 border-t",
            hour % 6 === 0 ? "border-border" : "border-border/40",
          )}
          style={{ top: hour * HOUR_HEIGHT }}
        />
      ))}

      {layout.placed.map(({ segment, lane, lanes: total, overflowed }) => {
        /**
         * Grupo que transbordou: as faixas visíveis dividem a coluna menos a
         * tira do "+N", em vez de meia coluna cada.
         */
        const { left, width } = overflowed
          ? {
              left: `calc(${lane} * (100% - ${OVERFLOW_WIDTH}) / ${total})`,
              width: `calc((100% - ${OVERFLOW_WIDTH}) / ${total})`,
            }
          : laneGeometry(lane, total);

        return (
          <div
            key={`${segment.occurrence.occurrenceId}-${segment.startMinute}`}
            className="absolute px-0.5 focus-within:z-20 hover:z-20"
            style={{
              top: topOf(segment.startMinute),
              height: blockHeight(segment),
              left,
              width,
              /** Quem começa mais tarde fica por cima, como na leitura. */
              zIndex: lane + 1,
            }}
          >
            <EventBlock
              segment={segment}
              timeZone={timeZone}
              conflictCount={conflicts.get(segment.occurrence.eventId) ?? 0}
              selected={selectedEventId === segment.occurrence.eventId}
              onSelect={onSelect}
              variant="grid"
            />
          </div>
        );
      })}

      {layout.overflow.map((group) => {
        const left = `calc(100% - ${OVERFLOW_WIDTH})`;
        const width = OVERFLOW_WIDTH;
        return (
          <div
            key={`overflow-${group.startMinute}-${group.segments[0]?.occurrence.occurrenceId}`}
            className="absolute px-0.5"
            style={{
              top: topOf(group.startMinute),
              height: OPERATION_HEIGHT,
              left,
              width,
              zIndex: group.lane + 1,
            }}
          >
            <OverflowBlock
              segments={group.segments}
              timeZone={timeZone}
              conflicts={conflicts}
              selectedEventId={selectedEventId}
              onSelect={onSelect}
            />
          </div>
        );
      })}
    </div>
  );
}

/** "+N": os agendamentos que não couberam lado a lado, listados ao abrir. */
function OverflowBlock({
  segments,
  timeZone,
  conflicts,
  selectedEventId,
  onSelect,
}: {
  segments: readonly DaySegment[];
  timeZone: string;
  conflicts: ReadonlyMap<string, number>;
  selectedEventId: string | null;
  onSelect: (eventId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-full w-full items-center justify-center rounded bg-primary/15 px-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/25"
          aria-label={`Mais ${segments.length} agendamento(s) neste horário`}
        >
          +{segments.length}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-0.5 p-1.5" align="start">
        <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
          {segments.length} agendamento(s) a mais
        </p>
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {segments.map((segment) => (
            <EventBlock
              key={segment.occurrence.occurrenceId}
              segment={segment}
              timeZone={timeZone}
              conflictCount={conflicts.get(segment.occurrence.eventId) ?? 0}
              selected={selectedEventId === segment.occurrence.eventId}
              onSelect={(eventId) => {
                setOpen(false);
                onSelect(eventId);
              }}
              variant="chip"
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
