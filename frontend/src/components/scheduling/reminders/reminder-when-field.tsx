"use client";

/**
 * "Quando lembrar" — data e hora do primeiro disparo de um lembrete.
 *
 * Substitui o `datetime-local` nativo, que em cada navegador tinha um visual
 * e um jeito de digitar diferentes e escondia o calendário atrás de um ícone.
 * Aqui a pessoa resolve em um clique na maioria dos casos:
 *
 * 1. **Atalhos** — amanhã, em 1 semana, em 1, 3 ou 6 meses, em 1 ano;
 * 2. **Data** — um calendário que fecha ao escolher o dia;
 * 3. **Hora** — hora e minutos (de 5 em 5) sempre visíveis ao lado.
 *
 * Embaixo, a frase do que vai acontecer ("Qui., 10 de jun. de 2027 às 09:00
 * · daqui a 6 meses") confirma a escolha sem precisar abrir nada.
 *
 * O valor é o mesmo de antes — `AAAA-MM-DDTHH:mm`, hora de parede no fuso da
 * agenda —, então o formulário e o contrato não mudam.
 */
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { ptBR } from "date-fns/locale";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  addZonedDays,
  addZonedMonths,
  zonedDateKey,
  zonedParts,
} from "@/lib/scheduling";
import { cn } from "@/lib/utils";

const SHORTCUTS: readonly {
  label: string;
  days?: number;
  months?: number;
}[] = [
  { label: "Amanhã", days: 1 },
  { label: "Em 1 semana", days: 7 },
  { label: "Em 1 mês", months: 1 },
  { label: "Em 3 meses", months: 3 },
  { label: "Em 6 meses", months: 6 },
  { label: "Em 1 ano", months: 12 },
];

const HOURS = Array.from({ length: 24 }, (_, hour) =>
  String(hour).padStart(2, "0"),
);
const MINUTES = Array.from({ length: 12 }, (_, step) =>
  String(step * 5).padStart(2, "0"),
);

/** Data (`AAAA-MM-DD`) de um atalho, contada a partir de hoje no fuso da agenda. */
export function shortcutDate(
  shortcut: { days?: number; months?: number },
  timeZone: string,
  now: Date = new Date(),
): string {
  const target = shortcut.months
    ? addZonedMonths(now, shortcut.months, timeZone)
    : addZonedDays(now, shortcut.days ?? 0, timeZone);
  return zonedDateKey(target, timeZone);
}

function keyToDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function dateToKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** "daqui a 6 meses", "amanhã", "há 3 dias"… */
function relativeLabel(dateKey: string, todayKey: string): string {
  const diff = Math.round(
    (Date.parse(`${dateKey}T12:00:00Z`) - Date.parse(`${todayKey}T12:00:00Z`)) /
      86_400_000,
  );
  if (diff === 0) return "hoje";
  if (diff === 1) return "amanhã";
  if (diff === -1) return "ontem";
  const abs = Math.abs(diff);
  const text =
    abs < 14
      ? `${abs} dias`
      : abs < 60
        ? `${Math.round(abs / 7)} semanas`
        : abs < 365
          ? `${Math.round(abs / 30.44)} meses`
          : Math.round(abs / 365.25) === 1
            ? "1 ano"
            : `${Math.round(abs / 365.25)} anos`;
  return diff > 0 ? `daqui a ${text}` : `há ${text}`;
}

export function ReminderWhenField({
  id,
  value,
  timeZone,
  onChange,
}: {
  id: string;
  /** `AAAA-MM-DDTHH:mm`, ou vazio. */
  value: string;
  timeZone: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [date = "", time = "09:00"] = value ? value.split("T") : [];
  const [hour, minute] = time.split(":");
  const now = zonedParts(new Date(), timeZone);
  const todayKey = `${now.year}-${String(now.month).padStart(2, "0")}-${String(now.day).padStart(2, "0")}`;

  /** Minutos fora do passo de 5 (vindos de um lembrete antigo) continuam na lista. */
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort();

  const set = (nextDate: string, nextHour = hour, nextMinute = minute) =>
    onChange(`${nextDate}T${nextHour}:${nextMinute}`);

  const dateLabel = date
    ? new Intl.DateTimeFormat("pt-BR", {
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(keyToDate(date))
    : "";

  return (
    <div className="space-y-2">
      <div
        className="flex flex-wrap gap-1"
        role="group"
        aria-label="Atalhos de data do lembrete"
      >
        {SHORTCUTS.map((shortcut) => {
          const target = shortcutDate(shortcut, timeZone);
          const active = target === date;
          return (
            <button
              key={shortcut.label}
              type="button"
              aria-pressed={active}
              onClick={() => set(target)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                active
                  ? "border-primary/60 bg-primary/15 font-medium text-primary"
                  : "border-border text-muted-foreground hover:bg-surface-strong hover:text-foreground",
              )}
            >
              {shortcut.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              id={id}
              type="button"
              variant="outline"
              aria-required="true"
              className={cn(
                "min-w-44 flex-1 justify-start font-normal",
                !date && "text-muted-foreground",
              )}
            >
              <CalendarDays className="size-4" aria-hidden />
              {dateLabel || "Escolha a data"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              locale={ptBR}
              selected={date ? keyToDate(date) : undefined}
              defaultMonth={date ? keyToDate(date) : keyToDate(todayKey)}
              onSelect={(picked) => {
                if (!picked) return;
                set(dateToKey(picked));
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>

        <div className="flex items-center gap-1">
          <select
            aria-label="Hora do lembrete"
            value={hour}
            disabled={!date}
            onChange={(event) => set(date, event.target.value)}
            className="h-9 rounded-md border border-input bg-transparent px-2 text-sm tabular-nums disabled:opacity-50"
          >
            {HOURS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <span aria-hidden>:</span>
          <select
            aria-label="Minutos do lembrete"
            value={minute}
            disabled={!date}
            onChange={(event) => set(date, hour, event.target.value)}
            className="h-9 rounded-md border border-input bg-transparent px-2 text-sm tabular-nums disabled:opacity-50"
          >
            {minutes.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p
        className={cn(
          "text-xs",
          date && date < todayKey ? "text-amber-500" : "text-muted-foreground",
        )}
        aria-live="polite"
      >
        {date
          ? `${dateLabel.charAt(0).toUpperCase()}${dateLabel.slice(1)} às ${hour}:${minute} · ${relativeLabel(date, todayKey)}${date < todayKey ? " (data já passou)" : ""}`
          : "Escolha um atalho ou uma data no calendário."}
      </p>
    </div>
  );
}
