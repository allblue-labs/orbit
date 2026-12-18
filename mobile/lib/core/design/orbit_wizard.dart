/// Um roteiro de etapas.
///
/// ## Por que etapas, e não um rolo
///
/// A execução de um atendimento era uma tela só, com sete seções empilhadas.
/// Quem está de pé numa casa de máquinas, de luva, com o celular numa mão,
/// rolava para achar o checklist, rolava de volta para a evidência, e não tinha
/// como saber se faltava alguma coisa antes de concluir. O roteiro responde
/// duas perguntas que o rolo não respondia: **onde eu estou** e **o que falta**.
///
/// ## O que ele não decide
///
/// Nada de domínio. O roteiro não sabe se o atendimento pode ser concluído nem o
/// que torna uma etapa completa: quem chama declara [OrbitWizardStep.complete] e
/// [OrbitWizardStep.lockedReason] a partir do que o **servidor** publicou —
/// `allowedActions`, `blockers`, `eligible`. Uma regra escrita aqui viraria a
/// segunda máquina de estados, a que diverge da do backend na primeira mudança.
///
/// ## Nenhuma etapa é pulada
///
/// Havia um `enabled` que decidia se a etapa era **alcançável**, e avançar saltava
/// por cima das desabilitadas. O efeito em campo: um atendimento sem checklist pulava
/// a etapa 2 — de Preparação para Evidências —, e quem executava via "Etapa 1 de 6"
/// virar "Etapa 3 de 6" sem nunca saber o que havia na 2. Nos dois roteiros do app
/// isso acontecia por omissão, porque a condição mais comum em campo é justamente a
/// que desabilitava: sem checklist previsto, sem execução aberta ainda.
///
/// Pior: as etapas já traziam a explicação pronta no próprio conteúdo — "Sem checklist
/// previsto" — e ela nunca aparecia, porque a etapa era inalcançável.
///
/// Agora toda etapa é alcançável, e o que antes a desabilitava virou
/// [OrbitWizardStep.lockedReason]: a etapa abre, e no lugar do conteúdo mostra **por
/// que** ainda não há o que fazer ali. O tipo é `String?` e não `bool` de propósito —
/// não há como travar uma etapa sem dizer o motivo.
///
/// Avançar e voltar são **navegação**, não transição de domínio: nenhum comando
/// é enviado ao mudar de etapa, e sair no meio não perde nada — o que foi
/// registrado já foi registrado, pelo journal de comandos.
///
/// ## Altura inteira, rolagem só no conteúdo
///
/// O roteiro ocupa **todo** o espaço que o hospedeiro reserva para ele. O
/// cabeçalho (onde estou) e a barra de ações (o que faço agora) ficam fixos;
/// só o conteúdo da etapa rola, e só quando passa da altura.
///
/// Antes o roteiro era uma coluna solta dentro da rolagem de quem o
/// hospedava: a altura seguia o conteúdo da etapa atual — numa folha, ela
/// pulava a cada passo — e os botões desciam junto com o formulário, fora da
/// tela no primeiro checklist longo. Hospedeiros dão altura limitada ao
/// roteiro (um `Expanded`, o corpo de um `Scaffold`, uma folha de altura
/// fixa) e passam por [OrbitWizard.leading] o que antes empilhavam acima dele.
///
/// Sem altura limitada (um hospedeiro antigo, dentro de outra rolagem), o
/// roteiro cai no empilhado, com o mesmo visual.
library;

import 'package:flutter/material.dart';
import 'orbit_motion.dart';

import '../theme/orbit_theme.dart';
import 'orbit_primitives.dart';
import 'orbit_sheet.dart';

/// Uma etapa do roteiro.
class OrbitWizardStep {
  const OrbitWizardStep({
    required this.title,
    required this.child,
    this.hint,
    this.complete = false,
    this.lockedReason,
    this.forward,
    this.terminal = false,
    this.hideForward = false,
  });

  /// O nome da etapa, como a pessoa a chamaria.
  final String title;

  /// Uma linha dizendo o que se faz aqui. Some quando não há o que dizer.
  final String? hint;

  final Widget child;

  /// Se a etapa já foi cumprida. **Declarado por quem chama**, a partir do
  /// que o servidor publicou.
  final bool complete;

  /// Por que ainda não há o que fazer nesta etapa, quando é o caso.
  ///
  /// `null` é a etapa normal. Preenchido, a etapa continua **alcançável** e mostra
  /// esta frase no lugar do conteúdo: o conteúdo pode ser interativo, e deixá-lo
  /// operável antes da hora é o que o travamento existe para evitar.
  ///
  /// A frase é lida por quem está em campo, então diz o que falta acontecer — "abra o
  /// atendimento para registrar o roteiro" —, e não o estado interno que faltou.
  final String? lockedReason;

  bool get isLocked => lockedReason != null;

  /// O que o controle de avanço faz **nesta** etapa, quando não é só navegar.
  ///
  /// `null` é o normal: o botão diz `Avançar · <próxima>` e muda de etapa.
  /// Preenchido, ele passa a executar a ação do domínio — e continua sendo o
  /// mesmo botão, no mesmo lugar.
  ///
  /// É isto que mantém **um** controle para frente por etapa. Antes a ação do
  /// domínio vinha num botão próprio, ao lado do avanço: na Preparação a tela
  /// mostrava "Iniciar atendimento" e "Avançar · Execução" juntos, sem nada
  /// dizendo qual vinha primeiro.
  final OrbitWizardForward? forward;
  final bool terminal;
  final bool hideForward;
}

/// A ação do domínio que ocupa o lugar do avanço numa etapa.
class OrbitWizardForward {
  const OrbitWizardForward({
    required this.label,
    required this.onPressed,
    this.enabled = true,
    this.pending = false,

    /// Avança sozinho depois de a ação dar certo.
    ///
    /// É o que faz "Iniciar atendimento" levar à etapa seguinte sem um segundo
    /// toque: começar e seguir são o mesmo gesto para quem está em campo.
    this.advanceOnSuccess = false,
  });

  final String label;
  final Future<void> Function() onPressed;
  final bool enabled;

  /// A ação está em voo. O controle não aceita outro toque.
  final bool pending;
  final bool advanceOnSuccess;
}

class OrbitWizard extends StatefulWidget {
  const OrbitWizard({
    super.key,
    required this.steps,
    this.initialStep = 0,
    this.onStepChanged,
    this.onBeforeStepChanged,
    this.footer,
    this.leading = const [],
    this.onRefresh,
    this.scrollController,
    this.contentPadding = EdgeInsets.zero,
    this.preserveStepState = false,
  });

  final List<OrbitWizardStep> steps;
  final int initialStep;
  final ValueChanged<int>? onStepChanged;
  final Future<bool> Function(int current, int destination)?
  onBeforeStepChanged;

  /// O que fica abaixo do conteúdo, dentro da rolagem — um erro da etapa,
  /// uma observação que vale para todas.
  final Widget? footer;

  /// Acima do conteúdo, dentro da rolagem: avisos que valem para o roteiro
  /// inteiro (conflito, pendências de sincronização, impedimentos).
  final List<Widget> leading;

  /// Puxar para atualizar, quando o hospedeiro recarrega dados do servidor.
  final Future<void> Function()? onRefresh;

  /// Para o hospedeiro rolar o conteúdo (ao mostrar um erro no topo, por
  /// exemplo). Sem ele, o roteiro usa o próprio.
  final ScrollController? scrollController;

  /// Margem do conteúdo de cada etapa; cabeçalho e navegação têm margens próprias.
  final EdgeInsetsGeometry contentPadding;
  final bool preserveStepState;

  @override
  State<OrbitWizard> createState() => OrbitWizardState();
}

class OrbitWizardState extends State<OrbitWizard> {
  final Set<int> _visited = {};
  bool _navigating = false;
  late int _atual = widget.initialStep.clamp(0, widget.steps.length - 1);
  ScrollController? _ownScroll;

  ScrollController get _scroll =>
      widget.scrollController ?? (_ownScroll ??= ScrollController());

  @override
  void didUpdateWidget(OrbitWizard oldWidget) {
    super.didUpdateWidget(oldWidget);

    /// A lista de etapas pode encolher entre reconstruções — uma etapa que
    /// deixou de existir não pode deixar o índice apontando para o vazio.
    if (_atual >= widget.steps.length) {
      _atual = widget.steps.length - 1;
    }
  }

  @override
  void dispose() {
    _ownScroll?.dispose();
    super.dispose();
  }

  Future<void> _ir(int destino) async {
    if (_navigating || destino < 0 || destino >= widget.steps.length) return;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() => _navigating = true);
    try {
      final allowed =
          await widget.onBeforeStepChanged?.call(_atual, destino) ?? true;
      if (!mounted || !allowed) return;
      setState(() => _atual = destino);
      widget.onStepChanged?.call(destino);

      /// Etapa nova começa do topo: continuar na altura em que a anterior
      /// estava escondia o título e o começo do formulário.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _scroll.hasClients) _scroll.jumpTo(0);
      });
    } finally {
      if (mounted) setState(() => _navigating = false);
    }
  }

  Future<void> goToStep(int index) => _ir(index);

  /// A etapa seguinte, ou `null` na última.
  ///
  /// Sempre a vizinha — nenhuma busca por "a próxima alcançável". Era essa busca que
  /// pulava etapas, e com ela "Avançar" deixava de significar "a próxima".
  int? get _proxima => _atual + 1 < widget.steps.length ? _atual + 1 : null;

  int? get _anterior => _atual > 0 ? _atual - 1 : null;

  /// O que o controle de avanço é nesta etapa.
  ///
  /// `null` só na última etapa sem ação declarada — aí não há para onde ir nem
  /// o que fazer, e um botão morto é pior que nenhum.
  _Avanco? _avanco(OrbitWizardStep etapa, int? proxima) {
    if (etapa.hideForward) return null;
    if (etapa.forward case final OrbitWizardForward acao) {
      return _Avanco(
        rotulo: acao.label,
        habilitado: acao.enabled && !acao.pending,
        pendente: acao.pending,
        ehAcao: true,
        tocar: () async {
          FocusManager.instance.primaryFocus?.unfocus();
          /*
           * "On success" é literal: a ação que falha não avança.
           *
           * Antes o roteiro seguia para a próxima etapa sempre que a ação
           * terminava — inclusive recusada —, e a pessoa caía numa etapa travada
           * dizendo "abra o atendimento antes", depois de ter tocado justamente
           * em abrir. Quem declara a ação é quem mostra o erro dela; aqui só se
           * decide não avançar.
           */
          try {
            await acao.onPressed();
          } on Object {
            return;
          }
          /* Avança só se ainda estamos montados e há para onde: a ação pode ter
             mudado a lista de etapas. */
          if (acao.advanceOnSuccess && mounted && proxima != null) {
            _ir(proxima);
          }
        },
      );
    }
    if (proxima == null) return null;
    return _Avanco(
      rotulo: 'Avançar · ${widget.steps[proxima].title}',
      habilitado: true,
      pendente: false,
      ehAcao: false,
      tocar: () async => _ir(proxima),
    );
  }

  Widget _content(OrbitWizardStep step) {
    if (step.lockedReason case final String reason) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
        child: OrbitEmptyState(
          icon: Icons.lock_clock_outlined,
          title: 'Ainda não é a hora desta etapa',
          description: reason,
        ),
      );
    }
    return Padding(padding: widget.contentPadding, child: step.child);
  }

  List<OrbitStepMark> get _marks => [
    for (final (index, step) in widget.steps.indexed)
      index == _atual
          ? OrbitStepMark.current
          : step.complete
          ? OrbitStepMark.done
          : step.isLocked
          ? OrbitStepMark.locked
          : index < _atual
          ? OrbitStepMark.visited
          : OrbitStepMark.upcoming,
  ];

  Future<void> _mostrarEtapas() async {
    final destino = await showOrbitStepsOverview(
      context,
      titles: [for (final step in widget.steps) step.title],
      marks: _marks,
      completed: [for (final step in widget.steps) step.complete],
    );
    if (destino != null && destino != _atual) await _ir(destino);
  }

  @override
  Widget build(BuildContext context) {
    _visited.add(_atual);
    final etapa = widget.steps[_atual];
    final proxima = _proxima;
    final anterior = etapa.terminal ? null : _anterior;
    final avanco = _avanco(etapa, proxima);

    final cabecalho = OrbitWizardHeader(
      current: _atual,
      total: widget.steps.length,
      title: etapa.title,
      hint: etapa.hint,
      marks: _marks,
      onShowSteps: etapa.terminal || widget.steps.length < 2
          ? null
          : _mostrarEtapas,
    );

    final conteudo = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final aviso in widget.leading) ...[
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
            child: aviso,
          ),
          const SizedBox(height: OrbitSpacing.md),
        ],

        /// Travada mostra o motivo; não o conteúdo.
        ///
        /// Trocar e não apenas avisar: o conteúdo é interativo — checklist, captura de
        /// evidência, campo de observação —, e deixá-lo operável antes da hora é o que
        /// o travamento existe para evitar.
        if (widget.preserveStepState) ...[
          for (var index = 0; index < widget.steps.length; index++)
            if (_visited.contains(index))
              Offstage(
                key: ValueKey(index),
                offstage: index != _atual,
                child: TickerMode(
                  enabled: index == _atual,
                  child: OrbitReveal(
                    active: index == _atual,
                    child: _content(widget.steps[index]),
                  ),
                ),
              ),
        ] else
          OrbitReveal(key: ValueKey(_atual), child: _content(etapa)),

        if (widget.footer case final Widget rodape) ...[
          const SizedBox(height: OrbitSpacing.md),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
            child: rodape,
          ),
        ],
      ],
    );

    final barra = OrbitWizardBar(
      onBack: anterior == null || _navigating ? null : () => _ir(anterior),
      showBack: anterior != null,
      forwardLabel: avanco?.rotulo,
      onForward: avanco != null && avanco.habilitado && !_navigating
          ? avanco.tocar
          : null,
      forwardIsAction: avanco?.ehAcao ?? false,
      pending: avanco?.pendente ?? false,
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        if (!constraints.hasBoundedHeight) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              cabecalho,
              const SizedBox(height: OrbitSpacing.md),
              conteudo,
              const SizedBox(height: OrbitSpacing.lg),
              barra,
            ],
          );
        }
        Widget rolagem = SingleChildScrollView(
          controller: _scroll,
          physics: widget.onRefresh == null
              ? null
              : const AlwaysScrollableScrollPhysics(),
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: const EdgeInsets.only(
            top: OrbitSpacing.md,
            bottom: OrbitSpacing.xl,
          ),
          child: conteudo,
        );
        if (widget.onRefresh case final atualizar?) {
          rolagem = RefreshIndicator(onRefresh: atualizar, child: rolagem);
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            cabecalho,
            Expanded(child: rolagem),
            barra,
          ],
        );
      },
    );
  }
}

/// Como uma etapa aparece no progresso.
enum OrbitStepMark { done, visited, current, upcoming, locked }

/// Onde estou: "Etapa 2 de 5", o progresso segmentado, o título e a dica.
///
/// Público para os roteiros que não usam [OrbitWizard] (o chamado do portal,
/// a venda do proprietário, os primeiros passos) terem a mesma cara.
class OrbitWizardHeader extends StatelessWidget {
  const OrbitWizardHeader({
    super.key,
    required this.current,
    required this.total,
    required this.title,
    this.hint,
    this.marks,
    this.onShowSteps,
    this.eyebrow,
    this.boxed = true,
  });

  final int current;
  final int total;
  final String title;
  final String? hint;

  /// O estado de cada etapa; sem ele, antes da atual é feita e depois falta.
  final List<OrbitStepMark>? marks;

  /// Abre a lista de etapas.
  final VoidCallback? onShowSteps;

  /// Troca "Etapa x de y" por outra legenda.
  final String? eyebrow;

  /// Superfície com filete embaixo (roteiro de tela cheia). Falso, só o
  /// conteúdo — para cabeçalhos dentro de folhas, que já têm moldura.
  final bool boxed;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final estados =
        marks ??
        [
          for (var i = 0; i < total; i++)
            i < current
                ? OrbitStepMark.done
                : i == current
                ? OrbitStepMark.current
                : OrbitStepMark.upcoming,
        ];
    final miolo = Padding(
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.gutter,
        OrbitSpacing.ms,
        OrbitSpacing.sm,
        OrbitSpacing.md,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  eyebrow ?? 'Etapa ${current + 1} de $total',
                  style: OrbitType.eyebrow.copyWith(
                    color: palette.accentStrong,
                  ),
                ),
              ),
              if (onShowSteps case final abrir?)
                TextButton.icon(
                  onPressed: abrir,
                  style: TextButton.styleFrom(
                    minimumSize: const Size(0, 32),
                    padding: const EdgeInsets.symmetric(
                      horizontal: OrbitSpacing.sm,
                    ),
                    foregroundColor: palette.inkMuted,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    textStyle: OrbitType.label,
                  ),
                  icon: const Icon(Icons.checklist_rounded, size: 16),
                  label: const Text('Ver etapas'),
                )
              else
                const SizedBox(height: 32),
            ],
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Padding(
            padding: const EdgeInsets.only(right: OrbitSpacing.sm),
            child: OrbitSegmentedProgress(marks: estados),
          ),
          const SizedBox(height: OrbitSpacing.md),
          Padding(
            padding: const EdgeInsets.only(right: OrbitSpacing.sm),
            child: Text(
              title,
              style: OrbitType.screenTitle.copyWith(
                color: palette.ink,
                fontSize: 20,
              ),
            ),
          ),
          if (hint case final dica?) ...[
            const SizedBox(height: OrbitSpacing.xs),
            Padding(
              padding: const EdgeInsets.only(right: OrbitSpacing.sm),
              child: Text(
                dica,
                style: OrbitType.body.copyWith(color: palette.inkMuted),
              ),
            ),
          ],
        ],
      ),
    );
    if (!boxed) return miolo;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: palette.surface,
        border: Border(bottom: BorderSide(color: palette.border)),
      ),
      child: miolo,
    );
  }
}

/// O progresso em segmentos, um por etapa.
///
/// Uma barra contínua dizia "quanto", mas não "quantas" nem "quais": com um
/// segmento por etapa a pessoa vê o tamanho do roteiro e o que já cumpriu.
class OrbitSegmentedProgress extends StatelessWidget {
  const OrbitSegmentedProgress({super.key, required this.marks});
  final List<OrbitStepMark> marks;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Semantics(
      label:
          'Etapa ${marks.indexOf(OrbitStepMark.current) + 1} de ${marks.length}',
      excludeSemantics: true,
      child: Row(
        children: [
          for (final (index, mark) in marks.indexed) ...[
            if (index > 0) const SizedBox(width: 4),
            Expanded(
              child: AnimatedContainer(
                duration: OrbitMotion.duration,
                curve: Curves.easeOutCubic,
                height: mark == OrbitStepMark.current ? 5 : 4,
                decoration: BoxDecoration(
                  borderRadius: OrbitRadius.pill,
                  color: switch (mark) {
                    OrbitStepMark.current => palette.accent,
                    OrbitStepMark.done => palette.success,
                    OrbitStepMark.visited => palette.accent.withValues(
                      alpha: 0.45,
                    ),
                    OrbitStepMark.locked => palette.surfaceSunken,
                    OrbitStepMark.upcoming => palette.surfaceSunken,
                  },
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// A barra fixa de ações: voltar e **um** controle para frente.
///
/// Tonal quando só navega, cheio quando age: o peso acompanha a consequência.
class OrbitWizardBar extends StatelessWidget {
  const OrbitWizardBar({
    super.key,
    this.onBack,
    this.showBack = true,
    this.backLabel = 'Voltar',
    this.forwardLabel,
    this.onForward,
    this.forwardIsAction = false,
    this.pending = false,
    this.above,
    this.forwardKey,
  });

  /// Chave do controle para frente, para quem o procura (testes, roteiros).
  final Key? forwardKey;

  final VoidCallback? onBack;

  /// Mostra "Voltar" mesmo desabilitado (o mesmo lugar em todas as etapas).
  final bool showBack;
  final String backLabel;

  /// `null` esconde o controle para frente.
  final String? forwardLabel;
  final VoidCallback? onForward;
  final bool forwardIsAction;
  final bool pending;

  /// Acima dos botões, dentro da barra: um aviso que precisa ficar visível
  /// junto da ação (o erro do envio, por exemplo).
  final Widget? above;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final rotulo = forwardLabel;
    return OrbitSheetFooter(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (above case final aviso?) ...[
            aviso,
            const SizedBox(height: OrbitSpacing.ms),
          ],
          Row(
            children: [
              if (showBack)
                OutlinedButton(
                  onPressed: onBack,
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 52),
                    padding: const EdgeInsets.symmetric(
                      horizontal: OrbitSpacing.md,
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.arrow_back_rounded, size: 18),
                      const SizedBox(width: 6),
                      /* Uma linha só: com letra ampliada, "Voltar" quebrava
                         em "Volta / r". */
                      Text(
                        backLabel,
                        maxLines: 1,
                        softWrap: false,
                        overflow: TextOverflow.fade,
                      ),
                    ],
                  ),
                ),
              if (showBack && rotulo != null)
                const SizedBox(width: OrbitSpacing.ms),
              if (rotulo != null)
                Expanded(
                  child: FilledButton(
                    key: forwardKey,
                    onPressed: pending ? null : onForward,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 52),
                      backgroundColor: forwardIsAction
                          ? null
                          : palette.accentSoft,
                      foregroundColor: forwardIsAction
                          ? null
                          : palette.accentStrong,
                      elevation: 0,
                    ),
                    child: pending
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Flexible(
                                child: Text(
                                  rotulo,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              const SizedBox(width: OrbitSpacing.sm),
                              Icon(
                                forwardIsAction
                                    ? Icons.check_rounded
                                    : Icons.arrow_forward_rounded,
                                size: 18,
                              ),
                            ],
                          ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A lista de etapas, para ver o roteiro inteiro e pular para uma delas.
///
/// Devolve o índice escolhido. Pular continua passando pelas mesmas
/// verificações do avanço — quem chama decide com `onBeforeStepChanged`.
Future<int?> showOrbitStepsOverview(
  BuildContext context, {
  required List<String> titles,
  required List<OrbitStepMark> marks,
  List<bool>? completed,
}) {
  return showOrbitSheet<int>(
    context: context,
    builder: (sheet) {
      final palette = sheet.orbit;
      return OrbitSheetScaffold(
        expand: false,
        title: 'Etapas',
        subtitle: '${titles.length} etapas neste roteiro',
        body: ListView.separated(
          shrinkWrap: true,
          padding: const EdgeInsets.symmetric(vertical: OrbitSpacing.sm),
          itemCount: titles.length,
          separatorBuilder: (_, _) =>
              Divider(height: 1, indent: 68, color: palette.border),
          itemBuilder: (_, index) {
            final mark = marks[index];
            final (Color fundo, Color tinta) = switch (mark) {
              OrbitStepMark.current => (palette.accent, palette.surface),
              OrbitStepMark.done => (palette.successSoft, palette.success),
              OrbitStepMark.locked => (
                palette.surfaceMuted,
                palette.inkDisabled,
              ),
              _ => (palette.surfaceMuted, palette.inkMuted),
            };
            return Semantics(
              button: true,
              selected: mark == OrbitStepMark.current,
              label:
                  '${titles[index]}, etapa ${index + 1} de ${titles.length}'
                  '${(completed?[index] ?? mark == OrbitStepMark.done) ? ', concluída' : ''}'
                  '${mark == OrbitStepMark.locked ? ', aguardando' : ''}',
              excludeSemantics: true,
              child: ListTile(
                onTap: () => Navigator.of(sheet).pop(index),
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: OrbitSpacing.ml,
                  vertical: 2,
                ),
                leading: Container(
                  width: 32,
                  height: 32,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: fundo,
                    shape: BoxShape.circle,
                  ),
                  child: switch (mark) {
                    OrbitStepMark.done => Icon(
                      Icons.check_rounded,
                      size: 18,
                      color: tinta,
                    ),
                    OrbitStepMark.locked => Icon(
                      Icons.lock_outline_rounded,
                      size: 16,
                      color: tinta,
                    ),
                    _ => Text(
                      '${index + 1}',
                      style: OrbitType.label.copyWith(
                        color: tinta,
                        fontSize: 13,
                      ),
                    ),
                  },
                ),
                title: Text(
                  titles[index],
                  style: OrbitType.itemTitle.copyWith(
                    color: mark == OrbitStepMark.locked
                        ? palette.inkSubtle
                        : palette.ink,
                  ),
                ),
                subtitle: Text(switch (mark) {
                  OrbitStepMark.current => 'Você está aqui',
                  OrbitStepMark.done => 'Concluída',
                  OrbitStepMark.locked => 'Aguardando',
                  OrbitStepMark.visited => 'Visitada',
                  OrbitStepMark.upcoming => 'A fazer',
                }, style: OrbitType.caption.copyWith(color: palette.inkSubtle)),
                trailing: Icon(
                  Icons.chevron_right_rounded,
                  color: palette.inkDisabled,
                ),
              ),
            );
          },
        ),
      );
    },
  );
}

/// O estado do controle de avanço, resolvido antes de pintar.
class _Avanco {
  const _Avanco({
    required this.rotulo,
    required this.habilitado,
    required this.pendente,
    required this.ehAcao,
    required this.tocar,
  });

  final String rotulo;
  final bool habilitado;
  final bool pendente;

  /// Executa algo no domínio, em vez de só navegar. Decide o peso visual.
  final bool ehAcao;
  final Future<void> Function() tocar;
}
