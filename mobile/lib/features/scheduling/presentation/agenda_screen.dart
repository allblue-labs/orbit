/// Agenda operacional.
///
/// Um calendário do mês no topo, com **pontos coloridos** em cada dia que tem
/// compromisso — a cor diz o tipo (atendimento, PMOC, RVT, compromisso,
/// bloqueio). Abaixo, os filtros por tipo e a lista do dia escolhido.
///
/// Uma consulta só alimenta tudo: `GET /scheduling/agenda?view=MONTH`. O
/// servidor agrupa por dia civil no fuso da unidade; a tela só desenha. Trocar
/// de mês é outra consulta (e outra entrada de cache para uso offline).
///
/// O calendário aparece sempre — com ou sem compromissos no dia —, porque é
/// por ele que se navega.
library;

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/agenda_contracts.dart';
import '../../../core/time/civil_time.dart';
import '../../../core/presentation/field_registry.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/design/orbit_operational.dart';
import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_screen_header.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../../../core/routing/orbit_router.dart';
import '../../field/application/field_providers.dart';
import '../../operations/data/operations_repository.dart';

/// Relógio da agenda. Substituível nos testes.
final agendaClockProvider = Provider<OrbitClock>((ref) => const OrbitClock());

/// Hoje, no fuso da conta/unidade — não no relógio do aparelho.
final agendaTodayProvider = Provider.autoDispose<CivilDate>((ref) {
  final local = ref
      .watch(userTimezoneProvider)
      .at(ref.watch(agendaClockProvider).instant());
  return CivilDate(local.year, local.month, local.day);
});

/// Dia escolhido. `null` significa **hoje**.
final agendaDateProvider = StateProvider.autoDispose<CivilDate?>((ref) => null);

/// Mês em exibição (dia 1). `null` acompanha o dia escolhido.
final agendaMonthProvider = StateProvider.autoDispose<CivilDate?>(
  (ref) => null,
);

/// Filtro por tipo. `null` mostra todos.
final agendaCategoryProvider = StateProvider.autoDispose<AgendaCategory?>(
  (ref) => null,
);

CivilDate _firstOfMonth(CivilDate day) => CivilDate(day.year, day.month, 1);

CivilDate _addMonths(CivilDate month, int delta) {
  final total = month.year * 12 + (month.month - 1) + delta;
  return CivilDate(total ~/ 12, total % 12 + 1, 1);
}

/// O mês visível, resolvido.
final agendaVisibleMonthProvider = Provider.autoDispose<CivilDate>((ref) {
  final month = ref.watch(agendaMonthProvider);
  if (month != null) return month;
  return _firstOfMonth(
    ref.watch(agendaDateProvider) ?? ref.watch(agendaTodayProvider),
  );
});

final agendaProvider = FutureProvider.autoDispose<CachedResult<Agenda>>((
  ref,
) async {
  final month = ref.watch(agendaVisibleMonthProvider);
  final session = ref.watch(sessionProvider);
  return ref
      .watch(agendaRepositoryProvider)
      .load(
        view: 'MONTH',
        date: month,
        businessUnitId: session?.businessUnitId,
      );
});

/// Cor de cada tipo — a mesma no ponto do calendário, no filtro e na lista.
Color agendaCategoryColor(OrbitPalette palette, AgendaCategory category) =>
    switch (category) {
      AgendaCategory.service => palette.accent,
      AgendaCategory.pmoc => palette.success,
      AgendaCategory.rvt => palette.intelligence,
      AgendaCategory.appointment => palette.warning,
      AgendaCategory.block => palette.inkDisabled,
    };

class AgendaScreen extends ConsumerWidget {
  const AgendaScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);

    // A agenda depende do módulo de scheduling no plano.
    if (session != null && !session.hasCapability('scheduling.read')) {
      return Scaffold(
        appBar: AppBar(title: const Text('Agenda')),
        body: const Padding(
          padding: EdgeInsets.all(OrbitSpacing.lg),
          child: SectionEmpty(
            icon: Icons.lock_outline,
            message:
                'O plano da organização não inclui o módulo de agendamento.',
          ),
        ),
      );
    }

    final today = ref.watch(agendaTodayProvider);
    final selected = ref.watch(agendaDateProvider) ?? today;
    final month = ref.watch(agendaVisibleMonthProvider);
    final category = ref.watch(agendaCategoryProvider);
    final agenda = ref.watch(agendaProvider);

    /// Índice evento → item de campo. Vazio enquanto carrega ou quando a fila
    /// não tem nada correspondente; nesse caso o cartão fica sem toque.
    final workItems =
        ref.watch(agendaWorkItemIndexProvider).valueOrNull ??
        const <String, String>{};

    final result = agenda.valueOrNull;
    final byDay = <CivilDate, List<AgendaEvent>>{
      for (final day in result?.value.days ?? const <AgendaDay>[])
        if (day.date != null) day.date!: day.events,
    };
    bool visible(AgendaEvent event) =>
        category == null || event.category == category;

    final dayEvents = [...(byDay[selected] ?? const <AgendaEvent>[])]
      ..retainWhere(visible)
      ..sort((a, b) {
        final left = a.startsAt;
        final right = b.startsAt;
        if (left == null || right == null) return 0;
        return left.compareTo(right);
      });

    final monthCounts = <AgendaCategory, int>{};
    for (final events in byDay.values) {
      for (final event in events) {
        monthCounts[event.category] = (monthCounts[event.category] ?? 0) + 1;
      }
    }

    void selectDay(CivilDate day) {
      ref.read(agendaDateProvider.notifier).state = day == today ? null : day;
      ref.read(agendaMonthProvider.notifier).state = null;
    }

    return Scaffold(
      backgroundColor: context.orbit.background,
      body: Column(
        children: [
          Container(
            decoration: BoxDecoration(
              color: context.orbit.surface,
              boxShadow: OrbitShadow.card,
            ),
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(
                  OrbitSpacing.gutter,
                  OrbitSpacing.sm,
                  OrbitSpacing.sm,
                  OrbitSpacing.sm,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: OrbitScreenHeading(
                        title: 'Agenda',
                        count: result == null
                            ? null
                            : dayEvents.length == 1
                            ? '1 compromisso no dia'
                            : '${dayEvents.length} compromissos no dia',
                      ),
                    ),
                    IconButton(
                      tooltip: 'Hoje',
                      icon: const Icon(Icons.today),
                      onPressed: () {
                        ref.read(agendaDateProvider.notifier).state = null;
                        ref.read(agendaMonthProvider.notifier).state = null;
                      },
                    ),
                  ],
                ),
              ),
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () async => ref.invalidate(agendaProvider),
              child: ListView(
                padding: const EdgeInsets.only(bottom: OrbitSpacing.xl),
                children: [
                  if (result?.cachedAt != null)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(
                        OrbitSpacing.gutter,
                        OrbitSpacing.md,
                        OrbitSpacing.gutter,
                        0,
                      ),
                      child: StaleDataBanner(cachedAt: result!.cachedAt!),
                    ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(
                      OrbitSpacing.gutter,
                      OrbitSpacing.md,
                      OrbitSpacing.gutter,
                      OrbitSpacing.sm,
                    ),
                    child: AgendaMonthCalendar(
                      month: month,
                      selected: selected,
                      today: today,
                      eventsByDay: byDay,
                      filter: category,
                      loading: agenda.isLoading,
                      onSelect: selectDay,
                      onMonthChange: (delta) =>
                          ref.read(agendaMonthProvider.notifier).state =
                              _addMonths(month, delta),
                    ),
                  ),
                  OrbitChipStrip(
                    children: [
                      _CategoryChip(
                        label: 'Todos',
                        active: category == null,
                        onTap: () =>
                            ref.read(agendaCategoryProvider.notifier).state =
                                null,
                      ),
                      for (final option in AgendaCategory.values)
                        if ((monthCounts[option] ?? 0) > 0 ||
                            category == option)
                          _CategoryChip(
                            label: option.label,
                            color: agendaCategoryColor(context.orbit, option),
                            count: monthCounts[option] ?? 0,
                            active: category == option,
                            onTap: () =>
                                ref
                                    .read(agendaCategoryProvider.notifier)
                                    .state = category == option
                                ? null
                                : option,
                          ),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(
                      OrbitSpacing.gutter,
                      OrbitSpacing.md,
                      OrbitSpacing.gutter,
                      OrbitSpacing.sm,
                    ),
                    child: Text(
                      selected == today
                          ? 'Hoje, ${OrbitFormat.dayMonth(selected)}'
                          : _weekdayDay(selected),
                      style: OrbitType.sectionTitle.copyWith(
                        color: context.orbit.ink,
                      ),
                    ),
                  ),
                  ...agenda.when(
                    loading: () => const [
                      Padding(
                        padding: EdgeInsets.symmetric(
                          horizontal: OrbitSpacing.gutter,
                        ),
                        child: SectionLoading(lines: 4),
                      ),
                    ],
                    error: (error, _) => [
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: OrbitSpacing.gutter,
                        ),
                        child: SectionError(
                          error: error,
                          onRetry: () => ref.invalidate(agendaProvider),
                        ),
                      ),
                    ],
                    data: (_) => [
                      if (dayEvents.isEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: OrbitSpacing.md),
                          child: OrbitEmptyState(
                            icon: Icons.event_available_outlined,
                            title: category == null
                                ? 'Nenhum compromisso neste dia'
                                : 'Nenhum compromisso de ${category.label} '
                                      'neste dia',
                            description:
                                'Toque em um dia com ponto no calendário '
                                'para ver os compromissos.',
                          ),
                        )
                      else
                        Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: OrbitSpacing.gutter,
                          ),
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: context.orbit.surface,
                              borderRadius: OrbitRadius.card,
                              boxShadow: OrbitShadow.card,
                            ),
                            child: ClipRRect(
                              borderRadius: OrbitRadius.card,
                              child: Column(
                                children: [
                                  for (
                                    var i = 0;
                                    i < dayEvents.length;
                                    i++
                                  ) ...[
                                    if (i > 0) const OrbitRowDivider(),
                                    _EventRow(
                                      event: dayEvents[i],
                                      workItemId:
                                          workItems[dayEvents[i].eventId],
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

String _weekdayDay(CivilDate day) {
  final text = DateFormat(
    "EEEE, dd 'de' MMMM",
    'pt_BR',
  ).format(DateTime.utc(day.year, day.month, day.day));
  return text[0].toUpperCase() + text.substring(1);
}

/// Calendário do mês com pontos coloridos.
///
/// Cada dia mostra até três pontos, um por tipo presente (na ordem de
/// [AgendaCategory]); quando há mais tipos, o terceiro vira "+". É o máximo
/// que cabe numa célula de 40px e ainda se distingue de relance.
class AgendaMonthCalendar extends StatelessWidget {
  const AgendaMonthCalendar({
    super.key,
    required this.month,
    required this.selected,
    required this.today,
    required this.eventsByDay,
    required this.onSelect,
    required this.onMonthChange,
    this.filter,
    this.loading = false,
  });

  /// Dia 1 do mês exibido.
  final CivilDate month;
  final CivilDate selected;
  final CivilDate today;
  final Map<CivilDate, List<AgendaEvent>> eventsByDay;
  final AgendaCategory? filter;
  final bool loading;
  final ValueChanged<CivilDate> onSelect;
  final ValueChanged<int> onMonthChange;

  static const _weekdays = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

  @override
  Widget build(BuildContext context) {
    final p = context.orbit;
    final first = DateTime.utc(month.year, month.month, 1);
    final leading = first.weekday % 7; // domingo = 0
    final start = CivilDate(month.year, month.month, 1).addDays(-leading);
    final daysInMonth = DateTime.utc(month.year, month.month + 1, 0).day;
    final rows = ((leading + daysInMonth) / 7).ceil();
    final title = DateFormat('MMMM y', 'pt_BR').format(first);

    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: OrbitRadius.card,
        boxShadow: OrbitShadow.card,
      ),
      padding: const EdgeInsets.fromLTRB(4, 4, 4, OrbitSpacing.sm),
      child: Column(
        children: [
          Row(
            children: [
              IconButton(
                tooltip: 'Mês anterior',
                icon: const Icon(Icons.chevron_left),
                onPressed: () => onMonthChange(-1),
              ),
              Expanded(
                child: Text(
                  title[0].toUpperCase() + title.substring(1),
                  textAlign: TextAlign.center,
                  style: OrbitType.itemTitle.copyWith(color: p.ink),
                ),
              ),
              if (loading)
                const Padding(
                  padding: EdgeInsets.only(right: 4),
                  child: SizedBox.square(
                    dimension: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                ),
              IconButton(
                tooltip: 'Próximo mês',
                icon: const Icon(Icons.chevron_right),
                onPressed: () => onMonthChange(1),
              ),
            ],
          ),
          Row(
            children: [
              for (final label in _weekdays)
                Expanded(
                  child: Text(
                    label,
                    textAlign: TextAlign.center,
                    style: OrbitType.eyebrow.copyWith(color: p.inkSubtle),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 4),
          for (var row = 0; row < rows; row++)
            Row(
              children: [
                for (var column = 0; column < 7; column++)
                  Expanded(
                    child: _DayCell(
                      day: start.addDays(row * 7 + column),
                      inMonth:
                          start.addDays(row * 7 + column).month == month.month,
                      selected: start.addDays(row * 7 + column) == selected,
                      today: start.addDays(row * 7 + column) == today,
                      categories: _categoriesOf(
                        eventsByDay[start.addDays(row * 7 + column)],
                      ),
                      onTap: () => onSelect(start.addDays(row * 7 + column)),
                    ),
                  ),
              ],
            ),
        ],
      ),
    );
  }

  List<AgendaCategory> _categoriesOf(List<AgendaEvent>? events) {
    if (events == null || events.isEmpty) return const [];
    final present = {
      for (final event in events)
        if (filter == null || event.category == filter) event.category,
    };
    return [
      for (final category in AgendaCategory.values)
        if (present.contains(category)) category,
    ];
  }
}

class _DayCell extends StatelessWidget {
  const _DayCell({
    required this.day,
    required this.inMonth,
    required this.selected,
    required this.today,
    required this.categories,
    required this.onTap,
  });

  final CivilDate day;
  final bool inMonth;
  final bool selected;
  final bool today;
  final List<AgendaCategory> categories;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.orbit;
    final numberColor = selected
        ? Colors.white
        : today
        ? p.accent
        : inMonth
        ? p.ink
        : p.inkDisabled;
    final dots = categories.length > 3
        ? categories.take(2).toList()
        : categories;

    return Semantics(
      button: true,
      selected: selected,
      label:
          '${OrbitFormat.fullDate(day)}'
          '${categories.isEmpty ? '' : ', com compromissos: ${categories.map((c) => c.label).join(', ')}'}',
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: OrbitRadius.field,
        child: SizedBox(
          height: 44,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Container(
                width: 30,
                height: 30,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: selected ? p.accent : null,
                  shape: BoxShape.circle,
                  border: today && !selected
                      ? Border.all(color: p.accent, width: 1.5)
                      : null,
                ),
                child: Text(
                  '${day.day}',
                  style: OrbitType.label.copyWith(
                    color: numberColor,
                    fontWeight: today || selected
                        ? FontWeight.w700
                        : FontWeight.w500,
                  ),
                ),
              ),
              const SizedBox(height: 3),
              SizedBox(
                height: 6,
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (final category in dots)
                      _Dot(
                        color: agendaCategoryColor(p, category),
                        faded: !inMonth,
                      ),
                    if (categories.length > 3)
                      Text(
                        '+',
                        style: TextStyle(
                          fontSize: 8,
                          height: 0.8,
                          color: p.inkSubtle,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({required this.color, this.faded = false});

  final Color color;
  final bool faded;

  @override
  Widget build(BuildContext context) => Container(
    width: 6,
    height: 6,
    margin: const EdgeInsets.symmetric(horizontal: 1),
    decoration: BoxDecoration(
      color: faded ? color.withValues(alpha: 0.4) : color,
      shape: BoxShape.circle,
    ),
  );
}

/// Filtro por tipo. O ponto colorido faz as vezes de legenda do calendário.
class _CategoryChip extends StatelessWidget {
  const _CategoryChip({
    required this.label,
    required this.active,
    required this.onTap,
    this.color,
    this.count,
  });

  final String label;
  final bool active;
  final VoidCallback onTap;
  final Color? color;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final p = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(right: OrbitSpacing.sm),
      child: Semantics(
        selected: active,
        button: true,
        child: GestureDetector(
          onTap: onTap,
          behavior: HitTestBehavior.opaque,
          child: Container(
            padding: const EdgeInsets.symmetric(
              horizontal: OrbitSpacing.md,
              vertical: OrbitSpacing.sm,
            ),
            decoration: BoxDecoration(
              color: active ? p.accentSoft : p.surface,
              borderRadius: OrbitRadius.pill,
              border: Border.all(color: active ? p.accent : p.border),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (color != null) ...[
                  _Dot(color: color!),
                  const SizedBox(width: 6),
                ],
                Text(
                  count == null ? label : '$label · $count',
                  style: OrbitType.label.copyWith(
                    fontSize: 13,
                    color: active ? p.accent : p.inkMuted,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Um compromisso do dia.
///
/// Quando o evento corresponde a um item de campo, tocar abre **o item** — não
/// uma tela paralela de agenda. O item de trabalho é o ponto de entrada
/// operacional; a agenda é a projeção temporal dele.
///
/// É linha, não cartão: a agenda é uma sequência de horários, e o que a torna
/// legível é a coluna da esquerda alinhada de cima a baixo — que a moldura de
/// um cartão por evento desfazia.
class _EventRow extends StatelessWidget {
  const _EventRow({required this.event, this.workItemId});

  final AgendaEvent event;

  /// `null` quando o evento não é trabalho de campo desta pessoa.
  final String? workItemId;

  @override
  Widget build(BuildContext context) {
    /// Nada de código cru na tela. `SERVICE · SCHEDULED` era o que esta linha
    /// mostrava; quem lê quer "Atendimento · Programado", e o que não tem
    /// tradução simplesmente não aparece.
    final natureza = switch (event.category) {
      AgendaCategory.pmoc => 'PMOC',
      AgendaCategory.rvt => 'RVT',
      _ =>
        agendaEventTypeLabel(event.type) ??
            (event.category == AgendaCategory.service ? 'Atendimento' : null),
    };
    final situacao = operationalStatusLabel(event.status);
    final prioridade = agendaPriorityLabel(event.priority);

    final contexto = [
      if (natureza != null) natureza,
      if (situacao != null) situacao,
    ].join(' · ');

    /// O ponto da linha do tempo tem a cor do tipo — a mesma do calendário.
    return OrbitServiceRow(
      time: OrbitFormat.of(context).hourOf(event.startsAt),
      timeline: true,
      accent: agendaCategoryColor(context.orbit, event.category),
      padding: const EdgeInsets.symmetric(
        horizontal: OrbitSpacing.md,
        vertical: OrbitSpacing.ms,
      ),
      title: event.title,
      subtitle: contexto.isEmpty ? null : contexto,
      detail: 'até ${OrbitFormat.of(context).hourOf(event.endsAt)}',

      /// A seta é da própria linha; aqui o espaço da direita fica para o selo
      /// de prioridade, que só existe quando muda o que a pessoa faz.
      onTap: workItemId == null
          ? null
          : () => context.push(OrbitRoutes.workItemDetail(workItemId!)),
      status: prioridade == null
          ? null
          : OrbitStatusBadge(
              label: prioridade,
              tone: event.priority == 'HIGH'
                  ? OrbitTone.warning
                  : OrbitTone.danger,
            ),
    );
  }
}
