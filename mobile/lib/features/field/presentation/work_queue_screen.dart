/// A fila de trabalho.
///
/// A lista operacional do profissional, **na ordem do servidor**: em
/// andamento, atrasados, hoje, próximos, sem data. O app não reordena e não
/// reagrupa de forma que altere a prioridade — os títulos de seção existem
/// apenas onde a própria ordem já mudou de faixa.
///
/// A paginação é por cursor do backend. Repetir a mesma página não duplica
/// item: a junção é por ID canônico.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:go_router/go_router.dart';

import '../../../app/providers.dart';
import '../../../core/design/orbit_primitives.dart';
import '../../../core/contracts/mobile_field_contracts.dart';
import '../../../core/presentation/field_registry.dart';
import '../../../core/routing/orbit_router.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../../owner/data/owner_repository.dart';
import '../../owner/presentation/owner_recurring.dart';
import '../../owner/presentation/owner_tools.dart';
import '../application/field_providers.dart';
import 'widgets/work_item_row.dart';
import 'widgets/work_item_sheet.dart';
import 'widgets/work_queue_filters.dart';

class WorkQueueScreen extends ConsumerStatefulWidget {
  const WorkQueueScreen({super.key});

  @override
  ConsumerState<WorkQueueScreen> createState() => _WorkQueueScreenState();
}

class _WorkQueueScreenState extends ConsumerState<WorkQueueScreen> {
  final _scroll = ScrollController();

  /// Atendimentos ou o PMOC do Responsável técnico.
  bool _pmoc = false;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
  }

  @override
  void dispose() {
    _scroll.removeListener(_onScroll);
    _scroll.dispose();
    super.dispose();
  }

  /// Pede a próxima página perto do fim. O controlador ignora chamadas
  /// enquanto uma página está no ar, então rolar rápido não pede duas vezes.
  void _onScroll() {
    if (!_scroll.hasClients) return;
    final remaining =
        _scroll.position.maxScrollExtent - _scroll.position.pixels;
    if (remaining < 400) {
      ref.read(workQueueControllerProvider.notifier).loadMore();
    }
  }

  @override
  Widget build(BuildContext context) {
    final queue = ref.watch(workQueueControllerProvider);
    final filter = ref.watch(workQueueFilterProvider);
    final session = ref.watch(sessionProvider);

    /// O avulso tem uma permissão própria para quem atende em campo.
    ///
    /// A permissão é do servidor — o comando a exige de novo. Esconder o botão
    /// de quem ele recusaria evita oferecer um caminho que termina em negativa
    /// depois do formulário inteiro preenchido.
    final podeAbrir = session?.canCreateWalkIn ?? false;

    /* O Responsável técnico não tem Área do proprietário; os PMOCs em que ele
       é o RT aparecem aqui, numa aba — e o servidor só devolve esses. */
    final consultaRt =
        session != null &&
        !session.isOwner &&
        session.hasPermission('pmoc.read');
    final access = consultaRt
        ? ref.watch(ownerAccessProvider).valueOrNull
        : null;
    final rtPmoc = consultaRt && (access?.technicalResponsiblePmoc ?? false);
    if (rtPmoc && _pmoc) {
      return Scaffold(
        backgroundColor: context.orbit.background,
        body: Column(
          children: [
            _Abas(pmoc: true, onChanged: (v) => setState(() => _pmoc = v)),
            Expanded(
              child: ownerPmoc(
                OwnerTools(
                  ref.watch(ownerRepositoryProvider),
                  session,
                  access!,
                  ref.watch(userTimezoneProvider),
                ),
                embedded: true,
              ),
            ),
          ],
        ),
      );
    }

    return Scaffold(
      backgroundColor: context.orbit.background,

      /// A ação que a fila não tinha.
      ///
      /// A lista responde "o que me foi atribuído". Estar na porta de alguém
      /// sem ordem aberta — metade do dia de uma equipe de campo — não tinha
      /// caminho nenhum: o trabalho acontecia e não existia no sistema.
      ///
      /// Flutuante, e não dentro da lista: a lista rola, e uma ação que some ao
      /// rolar é uma ação que ninguém encontra na terceira tela de itens.
      floatingActionButton: podeAbrir
          ? FloatingActionButton.extended(
              onPressed: () => context.push(OrbitRoutes.walkIn()),
              icon: const Icon(Icons.add),
              label: const Text('Iniciar um atendimento'),
            )
          : null,
      body: Column(
        children: [
          if (rtPmoc)
            _Abas(pmoc: false, onChanged: (v) => setState(() => _pmoc = v)),
          WorkQueueFilterBar(
            filter: filter,
            resultCount: queue.valueOrNull?.items.length ?? 0,
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () =>
                  ref.read(workQueueControllerProvider.notifier).load(),
              child: queue.when(
                loading: () => const Padding(
                  padding: EdgeInsets.all(OrbitSpacing.gutter),
                  child: SectionLoading(lines: 6),
                ),
                error: (error, _) => ListView(
                  padding: const EdgeInsets.all(OrbitSpacing.gutter),
                  children: [
                    SectionError(
                      error: error,
                      onRetry: () =>
                          ref.read(workQueueControllerProvider.notifier).load(),
                    ),
                  ],
                ),
                data: (state) => _Queue(
                  state: state,
                  scroll: _scroll,
                  currentUserId: session?.user.id,
                  /* O botão flutuante cobre o fim da lista se ela não reservar
                     a altura dele: o último atendimento ficaria debaixo de
                     "Iniciar um atendimento". */
                  reserveFloatingAction: podeAbrir,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Atendimentos | PMOC, para o Responsável técnico.
class _Abas extends StatelessWidget {
  const _Abas({required this.pmoc, required this.onChanged});

  final bool pmoc;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) => SafeArea(
    bottom: false,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.gutter,
        OrbitSpacing.sm,
        OrbitSpacing.gutter,
        0,
      ),
      child: SizedBox(
        width: double.infinity,
        child: SegmentedButton<bool>(
          key: const Key('work-queue.tabs'),
          showSelectedIcon: false,
          segments: const [
            ButtonSegment(
              value: false,
              label: Text('Atendimentos'),
              icon: Icon(Icons.assignment_outlined),
            ),
            ButtonSegment(
              value: true,
              label: Text('PMOC'),
              icon: Icon(Icons.event_repeat_outlined),
            ),
          ],
          selected: {pmoc},
          onSelectionChanged: (selecao) => onChanged(selecao.first),
        ),
      ),
    ),
  );
}

String _queueGroup(MobileWorkItemContract? item) {
  if (item == null) return '';
  if (item.dueState == MobileDueState.unscheduled &&
      item.unavailabilityReason != null) {
    return 'Indisponíveis';
  }
  return dueStateLabel(item.dueState);
}

class _Queue extends StatelessWidget {
  const _Queue({
    required this.state,
    required this.scroll,
    required this.currentUserId,
    this.reserveFloatingAction = false,
  });

  final WorkQueueState state;
  final ScrollController scroll;
  final String? currentUserId;

  /// Reservar, no fim da lista, a altura do botão flutuante.
  final bool reserveFloatingAction;

  @override
  Widget build(BuildContext context) {
    if (state.items.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(OrbitSpacing.gutter),
        children: const [
          SectionEmpty(
            icon: Icons.inbox_outlined,
            message: 'Nenhum trabalho nesta fila.',
          ),
        ],
      );
    }

    return ListView.builder(
      controller: scroll,
      padding: EdgeInsets.fromLTRB(
        OrbitSpacing.gutter,
        OrbitSpacing.md,
        OrbitSpacing.gutter,
        /* A altura do botão flutuante mais folga, quando ele existe. */
        reserveFloatingAction
            ? OrbitSpacing.xl3 + OrbitSpacing.lg
            : OrbitSpacing.xl,
      ),

      /// +1 pelo rodapé, +1 pelo aviso de lista local quando ele existe.
      itemCount: state.items.length + (state.isOffline ? 2 : 1),
      itemBuilder: (context, rawIndex) {
        if (state.isOffline && rawIndex == 0) return const _OfflineNotice();
        final index = state.isOffline ? rawIndex - 1 : rawIndex;
        if (index == state.items.length) return _Footer(state: state);

        final item = state.items[index];
        final previous = index == 0 ? null : state.items[index - 1];
        final proximo = index + 1 >= state.items.length
            ? null
            : state.items[index + 1];
        final group = _queueGroup(item);
        final abreGrupo = _queueGroup(previous) != group;
        final fechaGrupo = _queueGroup(proximo) != group;

        final palette = context.orbit;

        /// Cada faixa de prazo é um cartão, e as linhas moram dentro dele.
        ///
        /// A lista é construída item a item — para paginar sem montar tudo —,
        /// então o cartão não pode envolver o grupo de fora. O contorno é
        /// desenhado por linha: a primeira arredonda em cima, a última
        /// embaixo. Visualmente é um cartão só, e a linha deixa de flutuar
        /// solta sobre o fundo da página.
        final raio = BorderRadius.vertical(
          top: abreGrupo ? const Radius.circular(16) : Radius.zero,
          bottom: fechaGrupo ? const Radius.circular(16) : Radius.zero,
        );

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            /// Cabeçalho apenas quando a faixa muda — o agrupamento acompanha
            /// a ordem recebida, nunca a reescreve.
            if (abreGrupo)
              Padding(
                padding: EdgeInsets.only(
                  top: index == 0 ? 0 : OrbitSpacing.lg,
                  left: OrbitSpacing.xs,
                  bottom: OrbitSpacing.sm,
                ),
                child: Text(
                  group.toUpperCase(),
                  style: OrbitType.eyebrow.copyWith(color: palette.inkSubtle),
                ),
              ),
            DecoratedBox(
              decoration: BoxDecoration(
                color: palette.surface,
                borderRadius: raio,
                boxShadow: fechaGrupo ? OrbitShadow.card : null,
              ),
              child: ClipRRect(
                borderRadius: raio,
                child: Column(
                  children: [
                    if (!abreGrupo) const OrbitRowDivider(),
                    WorkItemRow(
                      key: ValueKey(item.id),
                      item: item,
                      currentUserId: currentUserId,

                      /// A folha primeiro. Quem percorre a lista está
                      /// decidindo qual abrir, e ir e voltar de uma tela
                      /// inteira por espiada custa a posição na rolagem.
                      onOpen: () => showWorkItemSheet(
                        context,
                        item,
                        currentUserId: currentUserId,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

class _Footer extends ConsumerWidget {
  const _Footer({required this.state});

  final WorkQueueState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (state.error != null) {
      return Padding(
        padding: const EdgeInsets.only(top: OrbitSpacing.md),
        child: SectionError(
          error: state.error!,
          onRetry: () =>
              ref.read(workQueueControllerProvider.notifier).loadMore(),
        ),
      );
    }
    if (state.isLoadingMore) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: OrbitSpacing.lg),
        child: Center(
          child: SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    if (state.hasNextPage) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: OrbitSpacing.md),
        child: Center(
          child: TextButton(
            onPressed: () =>
                ref.read(workQueueControllerProvider.notifier).loadMore(),
            child: const Text('Carregar mais'),
          ),
        ),
      );
    }
    return const SizedBox(height: OrbitSpacing.lg);
  }
}

/// A fila veio do aparelho.
///
/// Dizer isso importa: uma lista sem aviso passa por atual, e um atendimento
/// cancelado há uma hora continuaria parecendo trabalho a fazer.
class _OfflineNotice extends StatelessWidget {
  const _OfflineNotice();

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
    padding: const EdgeInsets.all(OrbitSpacing.sm),
    decoration: BoxDecoration(
      color: OrbitColors.warning.withValues(alpha: 0.12),
      borderRadius: OrbitRadius.card,
    ),
    child: Row(
      children: [
        const Icon(
          Icons.cloud_off_outlined,
          size: 16,
          color: OrbitColors.warning,
        ),
        const SizedBox(width: OrbitSpacing.sm),
        const Expanded(
          child: Text(
            'Sem conexão. Esta é a última lista recebida.',
            style: TextStyle(fontSize: 12, color: OrbitColors.warning),
          ),
        ),
      ],
    ),
  );
}
