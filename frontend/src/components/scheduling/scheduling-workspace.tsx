"use client";

/**
 * Scheduling Workspace — composição.
 *
 * ## Fluxo
 *
 * ```
 * fuso da unidade ──> período ──> query key ──> hooks ──> BFF ──> backend
 *                                                  │
 *     ocorrências · conflitos · inteligência ◄──────┘
 *                          │
 *                 normalização por dia local
 *                          │
 *        grade de horas (≤ 7 dias) · grade de semanas · lista
 * ```
 *
 * A janela e o fuso entram na query key, então trocar de período ou de unidade
 * é uma consulta nova — e voltar ao período anterior reaproveita o cache.
 *
 * ## Período, não "visão"
 *
 * A pessoa escolhe o período — 7 dias (padrão, a semana atual), 15 dias,
 * 1 mês ou um intervalo manual — e se quer vê-lo em calendário ou em lista.
 * O calendário se adapta ao tamanho: até 7 dias é a grade de horas; acima
 * disso, a grade de semanas com eventos em linhas compactas. Clicar em um dia
 * abre só aquele dia na grade de horas.
 *
 * ## Componentes desacoplados da fonte
 *
 * As visões recebem `ReadonlyMap<string, DayBucket>` e não sabem de onde
 * vieram os dados — o que permite reaproveitá-las no aplicativo móvel.
 *
 * ## Análise sob demanda
 *
 * Conflitos, disponibilidade e inteligência abrem numa coluna ao lado pelo
 * botão "Análise". A contagem de conflitos fica no botão, então o aviso não
 * some quando a coluna está fechada.
 *
 * ## O que **não** acontece aqui
 *
 * Recorrência não é expandida, conflito não é detectado, disponibilidade não é
 * avaliada e recomendação não é gerada. Tudo isso são respostas do servidor —
 * este arquivo escolhe a janela, distribui o estado e desenha.
 */
import { useMemo, useState } from "react";
import { CalendarClock } from "lucide-react";

import { PanelError, PanelLoading } from "@/components/panels";
import {
  useSchedulingCalendars,
  useSchedulingConflicts,
  useSchedulingAvailability,
  useSchedulingIntelligence,
  useSchedulingOccurrences,
} from "@/hooks/scheduling/use-scheduling";
import {
  chronological,
  conflictsByEvent,
  customPeriod,
  dayKeyToInstant,
  describePeriod,
  groupByDay,
  periodGridDays,
  periodLength,
  periodWindow,
  presetPeriod,
  shiftPeriod,
  TIME_GRID_MAX_DAYS,
  toIsoRange,
  zonedDateKey,
  addZonedDays,
  type AgendaPeriod,
  type PeriodPreset,
} from "@/lib/scheduling";
import { useSession } from "@/providers/session-provider";
import { useAction } from "@/actions";
import { useActiveScope } from "@/providers/use-active-scope";
import type {
  SchedulingEventDetail,
  SchedulingEventQuery,
} from "@/types/scheduling";
import { CalendarSetup } from "./calendar-setup";
import { OperationAgendaSheet } from "./operation-agenda.sheet";
import { EventDetailSheet } from "./event-detail.sheet";
import { EventFormDialog } from "./event-form.dialog";
import { AvailabilityPanel } from "./panels/availability.panel";
import { ConflictsPanel } from "./panels/conflicts.panel";
import { IntelligencePanel } from "./panels/intelligence.panel";
import { PRODUCT_CAPABILITY, PRODUCT_FEATURE } from "@/registry/product-access";
import {
  SchedulingFilters,
  type SchedulingFiltersValue,
} from "./scheduling-filters";
import { SchedulingToolbar, type AgendaDisplay } from "./scheduling-toolbar";
import { useSchedulingTimeZone } from "./use-scheduling-timezone";
import { ListView } from "./views/list-view";
import { PeriodGridView } from "./views/period-grid";
import { TimeGrid } from "./views/time-grid";

interface PeriodState {
  period: AgendaPeriod;
  /** Fuso em que o período foi calculado. */
  timeZone: string;
  /** A pessoa já mexeu no período? Se não, ele acompanha o fuso resolvido. */
  touched: boolean;
}

export function SchedulingWorkspace() {
  const session = useSession();
  const { businessUnitId } = useActiveScope();
  const { timeZone, origin: timeZoneOrigin } = useSchedulingTimeZone();

  const [display, setDisplay] = useState<AgendaDisplay>("CALENDAR");
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [periodState, setPeriodState] = useState<PeriodState>(() => ({
    period: presetPeriod("WEEK", new Date(), timeZone),
    timeZone,
    touched: false,
  }));
  const [filters, setFilters] = useState<SchedulingFiltersValue>({});
  const [labels, setLabels] = useState<{ customer?: string; asset?: string }>(
    {},
  );
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SchedulingEventDetail | null>(null);
  const [formDayKey, setFormDayKey] = useState(() =>
    zonedDateKey(new Date(), timeZone),
  );

  /**
   * O fuso da agenda pode chegar depois da primeira renderização (preferência
   * da conta, unidade). Enquanto a pessoa não mexeu no período, a semana
   * atual é recalculada no fuso certo.
   */
  const period =
    !periodState.touched && periodState.timeZone !== timeZone
      ? presetPeriod("WEEK", new Date(), timeZone)
      : periodState.period;
  const setPeriod = (next: AgendaPeriod) =>
    setPeriodState({ period: next, timeZone, touched: true });

  /** Exigências declaradas no Action Registry, não repetidas aqui. */
  const canManage = useAction("scheduling-event.create").allowed;
  const canSeeIntelligence =
    showAnalysis &&
    session.hasPermission("scheduling.intelligence.read") &&
    session.hasCapability("scheduling.intelligence") &&
    session.canUseProductFeature(
      PRODUCT_CAPABILITY.ORBIT_INTELLIGENCE,
      PRODUCT_FEATURE.SCHEDULING_INTELLIGENCE,
    );

  const length = periodLength(period);
  const useTimeGrid = display === "CALENDAR" && length <= TIME_GRID_MAX_DAYS;
  const useWeekGrid = display === "CALENDAR" && !useTimeGrid;

  const window = useMemo(
    () => periodWindow(period, timeZone),
    [period, timeZone],
  );

  /**
   * A grade de semanas consulta a **grade** inteira, não só o período: as
   * bordas aparecem esmaecidas, mas preenchidas.
   */
  const days = useMemo(
    () => (useWeekGrid ? periodGridDays(period, timeZone) : window.days),
    [useWeekGrid, period, timeZone, window.days],
  );

  const query = useMemo<SchedulingEventQuery>(() => {
    const range = useWeekGrid
      ? {
          from: dayKeyToInstant(days[0], timeZone).toISOString(),
          to: addZonedDays(
            dayKeyToInstant(days[days.length - 1], timeZone),
            1,
            timeZone,
          ).toISOString(),
        }
      : toIsoRange(window);

    return {
      ...range,
      businessUnitId: filters.businessUnitId ?? businessUnitId ?? undefined,
      calendarId: filters.calendarId,
      userId: filters.userId,
      customerId: filters.customerId,
      assetId: filters.assetId,
      status: filters.status,
    };
  }, [useWeekGrid, days, window, timeZone, filters, businessUnitId]);

  const calendars = useSchedulingCalendars(query.businessUnitId);
  const occurrences = useSchedulingOccurrences(query);
  const conflicts = useSchedulingConflicts(query);
  const availability = useSchedulingAvailability(
    { businessUnitId: query.businessUnitId, userId: filters.userId },
    showAnalysis,
  );
  const intelligence = useSchedulingIntelligence(query, canSeeIntelligence);

  const buckets = useMemo(
    () => groupByDay(occurrences.data ?? [], days, timeZone),
    [occurrences.data, days, timeZone],
  );

  const selectedOccurrence = occurrences.data?.find(
    (occurrence) => occurrence.eventId === selectedEventId,
  );
  const selectedOperation =
    selectedOccurrence?.source.module === "operations" &&
    selectedOccurrence.source.entityType === "OPERATION"
      ? selectedOccurrence.source.entityId
      : null;

  const conflictIndex = useMemo(
    () => conflictsByEvent(conflicts.data ?? []),
    [conflicts.data],
  );

  const todayKey = zonedDateKey(new Date(), timeZone);
  const isEmpty =
    !occurrences.isPending &&
    !occurrences.error &&
    chronological(occurrences.data ?? []).length === 0;

  const openCreate = (dayKey?: string) => {
    setEditing(null);
    setFormDayKey(dayKey ?? todayKey);
    setFormOpen(true);
  };

  const openDay = (dayKey: string) => {
    setPeriod(customPeriod(dayKey, dayKey, timeZone));
    setDisplay("CALENDAR");
  };

  const goToday = () => {
    if (period.kind !== "CUSTOM") {
      setPeriod(presetPeriod(period.kind, new Date(), timeZone));
      return;
    }
    const start = todayKey;
    const end = zonedDateKey(
      addZonedDays(dayKeyToInstant(start, timeZone), length - 1, timeZone),
      timeZone,
    );
    setPeriod(customPeriod(start, end, timeZone));
  };

  return (
    /** A gutter da página é do `SchedulingTabs`; aqui, só o ritmo interno. */
    <div className="space-y-4">
      <SchedulingToolbar
        period={period}
        periodLabel={describePeriod(period, timeZone)}
        display={display}
        timeZone={timeZone}
        timeZoneOrigin={timeZoneOrigin}
        canManage={canManage}
        showAnalysis={showAnalysis}
        conflictCount={conflicts.data?.length ?? 0}
        onDisplayChange={setDisplay}
        onPreset={(preset: PeriodPreset) =>
          setPeriod(presetPeriod(preset, new Date(), timeZone))
        }
        onCustom={setPeriod}
        onShift={(direction) => setPeriod(shiftPeriod(period, direction, timeZone))}
        onToday={goToday}
        onToggleAnalysis={() => setShowAnalysis((current) => !current)}
        onCreate={() => openCreate()}
      />

      {calendars.data?.length === 0 ? (
        <CalendarSetup
          timeZone={timeZone}
          businessUnitId={query.businessUnitId}
          isFirst
        />
      ) : null}

      <SchedulingFilters
        value={filters}
        calendars={calendars.data ?? []}
        customerLabel={labels.customer}
        assetLabel={labels.asset}
        onChange={(patch, nextLabels) => {
          setFilters((current) => ({ ...current, ...patch }));
          if (nextLabels) {
            setLabels((current) => ({ ...current, ...nextLabels }));
          }
        }}
        onReset={() => {
          setFilters({});
          setLabels({});
        }}
      />

      <div
        className={
          showAnalysis
            ? "grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,340px)]"
            : "grid gap-6"
        }
      >
        <div className="min-w-0 space-y-2">
          {isEmpty && display === "CALENDAR" ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarClock className="size-3.5" aria-hidden />
              Nada agendado neste período. Ajuste os filtros, mude o período ou
              crie um evento.
            </p>
          ) : null}

          {occurrences.isPending ? (
            <PanelLoading rows={8} />
          ) : occurrences.error ? (
            <PanelError
              error={occurrences.error}
              onRetry={() => void occurrences.refetch()}
            />
          ) : display === "LIST" ? (
            <ListView
              days={days}
              buckets={buckets}
              timeZone={timeZone}
              conflicts={conflictIndex}
              selectedEventId={selectedEventId}
              todayKey={todayKey}
              onSelect={setSelectedEventId}
            />
          ) : useWeekGrid ? (
            <PeriodGridView
              days={days}
              buckets={buckets}
              period={period}
              timeZone={timeZone}
              conflicts={conflictIndex}
              selectedEventId={selectedEventId}
              todayKey={todayKey}
              onSelect={setSelectedEventId}
              onOpenDay={openDay}
            />
          ) : (
            <TimeGrid
              days={days}
              buckets={buckets}
              timeZone={timeZone}
              conflicts={conflictIndex}
              selectedEventId={selectedEventId}
              onSelect={setSelectedEventId}
              renderHeader={
                days.length > 1
                  ? (dayKey) => (
                      <DayHeader
                        dayKey={dayKey}
                        timeZone={timeZone}
                        today={dayKey === todayKey}
                        onOpen={() => openDay(dayKey)}
                      />
                    )
                  : undefined
              }
            />
          )}
        </div>

        {showAnalysis ? (
          <div className="min-w-0 space-y-6">
            <ConflictsPanel
              query={conflicts}
              timeZone={timeZone}
              onSelectEvent={setSelectedEventId}
            />
            <AvailabilityPanel query={availability} canManage={canManage} />
            {canSeeIntelligence ? (
              <IntelligencePanel query={intelligence} timeZone={timeZone} />
            ) : null}
          </div>
        ) : null}
      </div>

      {selectedOperation && selectedOccurrence ? (
        <OperationAgendaSheet
          occurrence={selectedOccurrence}
          operationId={selectedOperation}
          timeZone={timeZone}
          onClose={() => setSelectedEventId(null)}
        />
      ) : null}
      <EventDetailSheet
        eventId={
          selectedOperation || selectedEventId?.startsWith("operation:")
            ? null
            : selectedEventId
        }
        timeZone={timeZone}
        canManage={canManage}
        onOpenChange={(open) => {
          if (!open) setSelectedEventId(null);
        }}
        onEdit={(event) => {
          setEditing(event);
          setSelectedEventId(null);
          setFormOpen(true);
        }}
      />

      <EventFormDialog
        open={formOpen}
        editing={editing}
        calendars={calendars.data ?? []}
        timeZone={timeZone}
        defaultDayKey={formDayKey}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
      />
    </div>
  );
}

function DayHeader({
  dayKey,
  timeZone,
  today,
  onOpen,
}: {
  dayKey: string;
  timeZone: string;
  today: boolean;
  onOpen: () => void;
}) {
  const instant = new Date(`${dayKey}T12:00:00Z`);
  const weekday = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    weekday: "short",
  })
    .format(instant)
    .replace(".", "");

  return (
    <button
      type="button"
      onClick={onOpen}
      title="Ver só este dia"
      className="flex w-full items-center justify-center gap-1.5 rounded-md py-0.5 transition-colors hover:bg-surface-strong"
    >
      <span
        className={
          today
            ? "text-[10px] font-semibold tracking-wide text-primary uppercase"
            : "text-[10px] tracking-wide text-muted-foreground uppercase"
        }
      >
        {weekday}
      </span>
      <span
        className={
          today
            ? "flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground tabular-nums"
            : "text-sm font-medium tabular-nums"
        }
      >
        {dayKey.slice(8, 10).replace(/^0/, "")}
      </span>
    </button>
  );
}
