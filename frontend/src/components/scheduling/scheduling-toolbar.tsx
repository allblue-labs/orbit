"use client";

/**
 * Barra da Agenda: período, forma de ver e ações.
 *
 * Primeira linha: navegação (anterior · hoje · próximo), o período em
 * exibição com o fuso declarado ao lado, e as ações. Segunda linha: o seletor
 * de período (7 dias, 15 dias, 1 mês, personalizado).
 *
 * Em um produto de campo, "que fuso é este horário?" é pergunta legítima, e a
 * resposta não pode depender de onde está a máquina que abriu a tela.
 */
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  PanelRight,
  Plus,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  zoneAbbreviation,
  type AgendaPeriod,
  type PeriodPreset,
} from "@/lib/scheduling";
import { PeriodPicker } from "./period-picker";

export type AgendaDisplay = "CALENDAR" | "LIST";

const DISPLAY_LABELS: Readonly<Record<AgendaDisplay, string>> = {
  CALENDAR: "Calendário",
  LIST: "Lista",
};

export function SchedulingToolbar({
  period,
  periodLabel,
  display,
  timeZone,
  timeZoneOrigin,
  canManage,
  showAnalysis,
  conflictCount,
  onDisplayChange,
  onPreset,
  onCustom,
  onShift,
  onToday,
  onToggleAnalysis,
  onCreate,
}: {
  period: AgendaPeriod;
  periodLabel: string;
  display: AgendaDisplay;
  timeZone: string;
  /** De onde saiu o fuso — unidade, organização ou navegador. */
  timeZoneOrigin: string;
  canManage: boolean;
  showAnalysis: boolean;
  conflictCount: number;
  onDisplayChange: (display: AgendaDisplay) => void;
  onPreset: (preset: PeriodPreset) => void;
  onCustom: (period: AgendaPeriod) => void;
  onShift: (direction: 1 | -1) => void;
  onToday: () => void;
  onToggleAnalysis: () => void;
  onCreate: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => onShift(-1)}
            aria-label="Período anterior"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={onToday}>
            Hoje
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => onShift(1)}
            aria-label="Próximo período"
          >
            <ChevronRight className="size-4" />
          </Button>

          <div className="ml-2 min-w-0">
            <p className="truncate text-base font-semibold">{periodLabel}</p>
            <p
              className="text-xs text-muted-foreground"
              title={`Fuso ${timeZone} (${timeZoneOrigin})`}
            >
              {timeZone} · {zoneAbbreviation(timeZone)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex overflow-hidden rounded-md border border-border"
            role="group"
            aria-label="Visão da agenda"
          >
            {(Object.keys(DISPLAY_LABELS) as AgendaDisplay[]).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onDisplayChange(option)}
                aria-pressed={display === option}
                className={cn(
                  "px-3 py-1.5 text-sm transition-colors",
                  display === option
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-surface-strong",
                )}
              >
                {DISPLAY_LABELS[option]}
              </button>
            ))}
          </div>

          <Button
            variant={showAnalysis ? "secondary" : "outline"}
            size="sm"
            onClick={onToggleAnalysis}
            aria-pressed={showAnalysis}
          >
            <PanelRight className="size-4" />
            Análise
            {conflictCount > 0 ? (
              <span
                className="flex items-center gap-0.5 text-amber-500"
                aria-label={`${conflictCount} conflito(s)`}
              >
                <AlertTriangle className="size-3.5" aria-hidden />
                {conflictCount}
              </span>
            ) : null}
          </Button>

          {canManage ? (
            <Button size="sm" onClick={onCreate}>
              <Plus className="size-4" />
              Novo evento
            </Button>
          ) : (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarDays className="size-3.5" aria-hidden />
              Somente leitura
            </span>
          )}
        </div>
      </div>

      <PeriodPicker
        period={period}
        timeZone={timeZone}
        onPreset={onPreset}
        onCustom={onCustom}
      />
    </div>
  );
}
