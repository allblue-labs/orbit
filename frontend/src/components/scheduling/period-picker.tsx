"use client";

/**
 * Seletor de período da Agenda.
 *
 * Predefinições de um clique (7 dias, 15 dias, 1 mês) e um intervalo manual
 * escolhido em um calendário de dois meses. O intervalo manual aceita até um
 * ano; acima disso a consulta fica pesada e a grade ilegível.
 */
import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { ptBR } from "date-fns/locale";
import type { DateRange } from "react-day-picker";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  customPeriod,
  MAX_PERIOD_DAYS,
  PERIOD_PRESET_LABELS,
  PERIOD_PRESETS,
  periodLength,
  type AgendaPeriod,
  type PeriodPreset,
} from "@/lib/scheduling";
import { cn } from "@/lib/utils";

function keyToDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function dateToKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function PeriodPicker({
  period,
  timeZone,
  onPreset,
  onCustom,
}: {
  period: AgendaPeriod;
  timeZone: string;
  onPreset: (preset: PeriodPreset) => void;
  onCustom: (period: AgendaPeriod) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  const [month, setMonth] = useState<Date>();

  const draftDays =
    draft?.from && draft.to
      ? periodLength({
          kind: "CUSTOM",
          start: dateToKey(draft.from),
          end: dateToKey(draft.to),
        })
      : draft?.from
        ? 1
        : 0;
  const tooLong = draftDays > MAX_PERIOD_DAYS;

  const apply = () => {
    if (!draft?.from || tooLong) return;
    const start = dateToKey(draft.from);
    const end = draft.to ? dateToKey(draft.to) : start;
    onCustom(customPeriod(start, end, timeZone));
    setOpen(false);
  };

  return (
    <div
      className="flex w-fit flex-wrap items-center gap-1 rounded-lg border border-border p-0.5"
      role="group"
      aria-label="Período da agenda"
    >
      {PERIOD_PRESETS.map((preset) => (
        <button
          key={preset}
          type="button"
          onClick={() => onPreset(preset)}
          aria-pressed={period.kind === preset}
          className={cn(
            "rounded-md px-3 py-1 text-sm transition-colors",
            period.kind === preset
              ? "bg-primary/15 font-medium text-primary"
              : "text-muted-foreground hover:bg-surface-strong",
          )}
        >
          {PERIOD_PRESET_LABELS[preset]}
        </button>
      ))}

      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setDraft({
              from: keyToDate(period.start),
              to: keyToDate(period.end),
            });
            setMonth(keyToDate(period.start));
          }
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-pressed={period.kind === "CUSTOM"}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1 text-sm transition-colors",
              period.kind === "CUSTOM"
                ? "bg-primary/15 font-medium text-primary"
                : "text-muted-foreground hover:bg-surface-strong",
            )}
          >
            <CalendarRange className="size-3.5" aria-hidden />
            Personalizado
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <p className="border-b px-3 py-2 text-sm font-medium">
            Escolha o primeiro e o último dia
          </p>
          <Calendar
            mode="range"
            locale={ptBR}
            numberOfMonths={2}
            selected={draft}
            month={month}
            onMonthChange={setMonth}
            onSelect={setDraft}
          />
          <div className="flex items-center justify-between gap-3 border-t p-2">
            <span
              className={cn(
                "text-xs",
                tooLong ? "text-destructive" : "text-muted-foreground",
              )}
              role="status"
            >
              {tooLong
                ? `Máximo de ${MAX_PERIOD_DAYS} dias`
                : draftDays > 0
                  ? `${draftDays} ${draftDays === 1 ? "dia" : "dias"}`
                  : "Nenhum dia selecionado"}
            </span>
            <Button
              type="button"
              size="sm"
              onClick={apply}
              disabled={!draft?.from || tooLong}
            >
              Aplicar período
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
