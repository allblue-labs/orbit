/// O atendimento de um equipamento de PMOC, em campo.
///
/// ## Só a execução
///
/// Este roteiro **não** configura plano: não escolhe cliente, periodicidade,
/// cobertura nem Responsável Técnico. Isso é contrato, e contrato se configura na
/// web, com calma, por quem responde por ele. Aqui se executa o que já foi
/// configurado — e é por isso que o primeiro passo mostra o contexto em vez de
/// pedir dados.
///
/// ## Quem atende
///
/// Não há escolha de técnico: quem atende é quem está com o celular na mão. O
/// servidor escala o próprio ator e recusa quando o plano não lhe foi atribuído —
/// escalar outra pessoa é decisão de quem organiza o trabalho, e tem outra porta.
///
/// ## Os passos vêm do servidor
///
/// `allowedActions` decide onde a pessoa está: `START` → abrir, `COMPLETE` →
/// roteiro e registro, nada disso → relatório. A tela não deduz de `status`, e
/// avançar de passo não envia comando nenhum.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:timezone/timezone.dart' as tz;

import '../../../app/providers.dart' show sessionProvider;
import '../../../core/contracts/mobile_evidence_contracts.dart';
import '../../../core/contracts/pmoc_contracts.dart';
import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_wizard.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/routing/orbit_router.dart';
import '../../../core/theme/orbit_theme.dart';
import 'pmoc_procedure_checklist.dart';
import '../../../core/widgets/section_states.dart';
import '../../artifact/data/document_name.dart';
import '../../evidence/presentation/widgets/evidence_section.dart';
import '../application/pmoc_attendance_controller.dart';
import '../../field/application/attendance_resume.dart';
import '../../field/application/execution_controller.dart';
import '../../field/presentation/widgets/attendance_wizard.dart';
import '../../field/presentation/widgets/attendance_result.dart';
import '../../field/presentation/widgets/attendance_work_record.dart';
import '../../signature/presentation/customer_acknowledgement_screen.dart';
import 'pmoc_document_section.dart';
import 'pmoc_labels.dart';

class PmocAttendanceScreen extends ConsumerStatefulWidget {
  const PmocAttendanceScreen({
    super.key,
    required this.planId,
    required this.cycleId,
    required this.assetId,
  });

  final String planId;
  final String cycleId;
  final String assetId;

  @override
  ConsumerState<PmocAttendanceScreen> createState() =>
      _PmocAttendanceScreenState();
}

class _PmocAttendanceScreenState extends ConsumerState<PmocAttendanceScreen> {
  final Map<String, PmocProcedureResult> _answers = {};
  DateTime? _performedAt;
  String? _executionId;

  /// A pessoa percorreu o roteiro. **Não** é dado do servidor — é confirmação de
  /// quem estava lá, e existe para que registrar a manutenção seja um ato
  /// deliberado e não o terceiro toque seguido.
  bool _roteiroConferido = false;

  PmocAttendanceTarget get _target => PmocAttendanceTarget(
    planId: widget.planId,
    cycleId: widget.cycleId,
    assetId: widget.assetId,
  );

  /// A etapa em que o roteiro deve (re)abrir, e o que a etapa do roteiro tinha
  /// de preenchido.
  ///
  /// No Android, abrir a câmera para a evidência pode fazer o sistema encerrar
  /// o app. As respostas do roteiro e a data de realização só vão ao servidor
  /// quando a pessoa avança, e as fotos ficam **na mesma etapa**: sem isto, ela
  /// voltava ao atendimento com o roteiro em branco. Ver `attendance_resume`.
  int? _step;
  Map<String, Object?>? _pendingDraft;
  Timer? _saveDraft;

  /// Guardado no `initState`: o `dispose` não pode mais ler `ref`.
  late final AttendanceResumeStore _resume;

  String get _attendanceKey => pmocAttendanceKey(
    planId: widget.planId,
    cycleId: widget.cycleId,
    assetId: widget.assetId,
  );

  String get _scopeKey {
    final session = ref.read(sessionProvider);
    return attendanceScopeKey(
      userId: session?.user.id,
      organizationId: session?.organizationId,
      businessUnitId: session?.businessUnitId,
    );
  }

  @override
  void initState() {
    super.initState();
    _resume = ref.read(attendanceResumeStoreProvider);
    final point = _resume.read();
    if (point != null &&
        point.scopeKey == _scopeKey &&
        point.isFor(_attendanceKey)) {
      _step = point.step;
      _pendingDraft = point.draft;
    }
  }

  /// Sair da tela é sair do atendimento: o ponto só sobra quando o app morre
  /// sem passar por aqui.
  @override
  void dispose() {
    _saveDraft?.cancel();
    unawaited(_resume.clear(attendanceKey: _attendanceKey));
    super.dispose();
  }

  void _onStepChanged(int step) {
    _step = step;
    _remember();
  }

  /// Agrupa as gravações: um campo numérico digitado não vira uma escrita
  /// por tecla.
  void _remember() {
    _saveDraft?.cancel();
    _saveDraft = Timer(const Duration(milliseconds: 400), _writeResumePoint);
  }

  void _writeResumePoint() {
    if (!mounted) return;
    final executionId = _executionId;
    unawaited(
      _resume.save(
        AttendanceResumePoint(
          scopeKey: _scopeKey,
          attendanceKey: _attendanceKey,
          route: OrbitRoutes.pmocAttendance(
            planId: widget.planId,
            cycleId: widget.cycleId,
            assetId: widget.assetId,
          ),
          step: _step ?? 0,
          savedAt: DateTime.now(),
          draft: executionId == null
              ? null
              : {
                  'executionId': executionId,
                  'answers': {
                    for (final entry in _answers.entries)
                      entry.key: entry.value.toJson(),
                  },
                  if (_performedAt case final performedAt?)
                    'performedAt': performedAt.toUtc().toIso8601String(),
                },
        ),
      ),
    );
  }

  /// O rascunho só vale para a mesma execução: se o servidor trocou de
  /// execução, o que havia na tela era de outra.
  void _applyPendingDraft(String executionId) {
    final draft = _pendingDraft;
    _pendingDraft = null;
    if (draft == null || draft['executionId'] != executionId) return;
    if (draft['answers'] case final Map answers) {
      for (final entry in answers.entries) {
        final result = PmocProcedureResult.fromJson(entry.value);
        if (entry.key is String && result != null) {
          _answers[entry.key as String] = result;
        }
      }
    }
    if (draft['performedAt'] case final String performedAt) {
      _performedAt = DateTime.tryParse(performedAt)?.toLocal() ?? _performedAt;
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(pmocAttendanceControllerProvider(_target));
    final controller = ref.read(
      pmocAttendanceControllerProvider(_target).notifier,
    );

    final execution = state.execution;
    if (execution != null && _executionId != execution.id) {
      _executionId = execution.id;
      _roteiroConferido = false;
      _answers
        ..clear()
        ..addAll(execution.procedureResults);
      _performedAt = execution.performedAt;
      _applyPendingDraft(execution.id);
      _remember();
    }
    return Scaffold(
      backgroundColor: context.orbit.background,
      appBar: AppBar(
        title: const Text('Atendimento de PMOC'),
        actions: [
          if (execution?.status == PmocEquipmentExecutionStatus.completed)
            TextButton(
              onPressed: () => context.go(OrbitRoutes.home),
              child: const Text('Sair'),
            ),
        ],
      ),
      body: switch (state.phase) {
        PmocAttendancePhase.loading => const Padding(
          padding: EdgeInsets.all(OrbitSpacing.gutter),
          child: SectionLoading(lines: 6),
        ),
        PmocAttendancePhase.error when state.preparation == null => ListView(
          padding: const EdgeInsets.all(OrbitSpacing.gutter),
          children: [
            SectionError(error: state.error!, onRetry: controller.load),
          ],
        ),
        _ => _Body(
          state: state,
          controller: controller,
          answers: _answers,
          performedAt: _performedAt,
          onPerformedAt: (value) {
            setState(() => _performedAt = value);
            _remember();
          },
          onAnswer: (key, value) {
            setState(() {
              if (value == null) {
                _answers.remove(key);
              } else {
                _answers[key] = value;
              }
              _roteiroConferido = false;
            });
            _remember();
          },
          reviewed: _roteiroConferido,
          onReviewed: (value) => setState(() => _roteiroConferido = value),
          resumeStep: _step,
          onStepChanged: _onStepChanged,
        ),
      },
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({
    required this.state,
    required this.controller,
    required this.answers,
    required this.onAnswer,
    required this.reviewed,
    required this.onReviewed,
    required this.performedAt,
    required this.onPerformedAt,
    this.resumeStep,
    this.onStepChanged,
  });

  final PmocAttendanceState state;
  final PmocAttendanceController controller;
  final Map<String, PmocProcedureResult> answers;
  final void Function(String, PmocProcedureResult?) onAnswer;
  final bool reviewed;
  final ValueChanged<bool> onReviewed;
  final DateTime? performedAt;
  final ValueChanged<DateTime> onPerformedAt;
  final int? resumeStep;
  final ValueChanged<int>? onStepChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final preparation = state.preparation!;
    final execution = state.execution;
    final podeAbrir = state.allows('START');
    final podeConcluir = state.allows('COMPLETE');
    final operationId = execution?.operation?['id'] as String?;
    Future<bool> save({String? notes}) async {
      final saved = await controller.saveWork(results: answers, notes: notes);
      if (saved && operationId != null) {
        await ref
            .read(executionControllerProvider(operationId).notifier)
            .load();
      }
      return saved;
    }

    final hasCompleteProcedure = preparation.procedureGroups.indexed.every((
      entry,
    ) {
      final (group, procedure) = entry;
      return procedure.items.indexed.every(
        (item) => pmocProcedureAnswered(
          answers['$group:${item.$1}'],
          procedure.fieldAt(item.$1),
        ),
      );
    });
    final hasValidDate =
        performedAt != null &&
        !performedAt!.isAfter(DateTime.now().add(const Duration(minutes: 1)));

    final etapas = <OrbitWizardStep>[
      OrbitWizardStep(
        title: 'Contexto',
        hint: 'Confira o contrato, o equipamento e o prazo antes de abrir.',

        /// Cumprida quando o atendimento já foi aberto — e "aberto" é o que o
        /// servidor diz, não o que a tela lembra de ter pedido.
        complete: execution != null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Summary(preparation: preparation, execution: execution),
            if (!preparation.eligibility.ready &&
                preparation.eligibility.blockedReasons.isNotEmpty)
              _Blockers(reasons: preparation.eligibility.blockedReasons),
          ],
        ),

        /// O início, quando ainda falta — no lugar do "Avançar".
        ///
        /// Havia aqui um botão "Abrir atendimento" solto, abaixo do contexto,
        /// e ele era o **terceiro** verbo de começo que o técnico via: a folha
        /// dizia "Abrir atendimento", o detalhe dizia "Iniciar o Atendimento",
        /// e só este de fato abria. Agora quem chega pela fila já entra com o
        /// atendimento aberto (`enterPmocAttendance`), e esta etapa abre
        /// cumprida.
        ///
        /// O controle fica para quem chega por outro caminho sem ter iniciado:
        /// é o avanço da etapa — um só botão, "Iniciar atendimento" —, e ao
        /// dar certo segue para o roteiro.
        forward: podeAbrir
            ? OrbitWizardForward(
                label: state.pending == PmocAttendanceCommand.start
                    ? 'Iniciando…'
                    : 'Iniciar atendimento',
                enabled: !state.isBusy,
                pending: state.pending == PmocAttendanceCommand.start,
                advanceOnSuccess: true,
                onPressed: controller.startOrThrow,
              )
            : null,
      ),

      OrbitWizardStep(
        title: 'Roteiro',
        hint: 'Percorra os itens previstos no plano e registre as evidências.',

        /// Travada antes de abrir: sem execução não há a que anexar evidência.
        ///
        /// Era `enabled: execution != null`, e o roteiro pulava a etapa — então todo
        /// atendimento de PMOC ainda não aberto, que é todo atendimento ao chegar
        /// nesta tela, saltava a etapa 2. A pessoa via "Etapa 1 de 4" virar
        /// "Etapa 3 de 4" e nenhuma pista do que havia no meio.
        lockedReason: execution != null
            ? null
            : 'Abra o atendimento na etapa anterior para percorrer o roteiro.',
        complete: reviewed,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Procedure(
              preparation: preparation,
              execution: execution,
              answers: answers,
              onAnswer: onAnswer,
              enabled: podeConcluir && !state.isBusy,
              canCapture: state.allows('ADD_EVIDENCE'),
            ),
            if (podeConcluir)
              _PerformedAt(value: performedAt, onChange: onPerformedAt),
          ],
        ),
      ),

      OrbitWizardStep(
        title: 'Serviço realizado',
        hint: 'Observações e materiais são opcionais.',
        lockedReason: operationId == null
            ? 'Abra o atendimento para registrar o serviço.'
            : null,
        child: operationId == null
            ? const SizedBox.shrink()
            : AttendanceWorkRecord(
                key: ValueKey(operationId),
                operationId: operationId,
                enabled: podeConcluir,
                initialNotes: execution?.notes,
                onSaveNotes: (notes) => save(notes: notes),
              ),
      ),
      OrbitWizardStep(
        title: 'Confirmação',
        hint: 'Apresente ao cliente o resumo e registre o aceite neste espaço.',
        lockedReason: operationId == null || (!reviewed && podeConcluir)
            ? 'Avance pela etapa de roteiro antes de coletar a confirmação do cliente.'
            : null,
        child: operationId == null
            ? const SizedBox.shrink()
            : CustomerAcknowledgementScreen(
                key: ValueKey(operationId),
                operationId: operationId,
                embedded: true,
              ),
      ),
      OrbitWizardStep(
        title: 'Conclusão',
        hint: 'Resumo técnico e relatório da manutenção.',
        complete: execution?.status == PmocEquipmentExecutionStatus.completed,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (operationId != null)
              AttendanceTechnicalSummary(
                operationId: operationId,
                code: preparation.planCode,
                technician: execution?.responsibleFieldTechnicianName,
                completedAt: execution?.completedAt,
              ),
            if (execution?.status == PmocEquipmentExecutionStatus.completed)
              _Report(state: state, controller: controller),
          ],
        ),
      ),
    ];

    return RefreshIndicator(
      /// Não recarrega por cima de um comando em voo: a resposta dele é que
      /// define o passo seguinte.
      onRefresh: () async => state.isBusy ? null : controller.load(),
      child: ListView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.only(bottom: OrbitSpacing.xl),
        children: [
          if (state.error != null &&
              execution?.status != PmocEquipmentExecutionStatus.completed)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.md,
                OrbitSpacing.md,
                OrbitSpacing.md,
                0,
              ),

              /// O erro fica **na tela**, e não num aviso que passa: a recusa de
              /// atribuição é uma frase que a pessoa precisa ler até o fim para
              /// saber o que fazer — pedir a atribuição, não tentar de novo.
              child: SectionError(
                error: state.error!,
                onRetry: controller.load,
              ),
            ),

          /// O passo inicial é o do servidor: quem reabre a tela com o
          /// atendimento em andamento cai no roteiro, não no contexto.
          AttendanceWizard(
            operationId: operationId,
            evidenceTarget: execution == null
                ? null
                : FieldEvidenceTargetRef(
                    type: FieldEvidenceTarget.pmocEquipmentExecution,
                    id: execution.id,
                  ),
            onBeforeStepChanged: (from, to) async {
              if (from <= 1 && to > 1 && podeConcluir) {
                if (!hasCompleteProcedure || !hasValidDate) {
                  final message = !hasCompleteProcedure
                      ? 'Registre o resultado de cada atividade e justifique as exceções.'
                      : 'Informe uma data e hora de realização que já tenham ocorrido.';
                  ScaffoldMessenger.of(
                    context,
                  ).showSnackBar(SnackBar(content: Text(message)));
                  return false;
                }
                final saved = await save();
                if (saved) onReviewed(true);
                return saved;
              }
              return true;
            },
            confirmationStep: 3,
            completed:
                execution?.status == PmocEquipmentExecutionStatus.completed,
            onComplete: () async {
              if (performedAt == null) return false;
              return controller.finishAfterConfirmation(performedAt!);
            },
            steps: etapas,
            onStepChanged: onStepChanged,
            // Retomada depois de o sistema encerrar o app: volta à etapa em
            // que a pessoa estava, entre o roteiro e a confirmação. Abrir e
            // concluir continuam sendo decisão do servidor.
            initialStep: podeAbrir
                ? 0
                : podeConcluir
                ? (resumeStep ?? 1).clamp(1, 3)
                : execution == null
                ? 0
                : 4,
          ),
        ],
      ),
    );
  }
}

/// O contexto do atendimento: contrato, cliente, equipamento, prazo.
class _Summary extends StatelessWidget {
  const _Summary({required this.preparation, required this.execution});

  final PmocExecutionPreparationContract preparation;
  final PmocEquipmentExecutionContract? execution;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
      child: OrbitCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (preparation.planCode case final String codigo)
              Text(
                codigo,
                style: OrbitType.eyebrow.copyWith(color: palette.inkSubtle),
              ),
            const SizedBox(height: 2),
            Text(
              preparation.equipmentName,
              style: OrbitType.sectionTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.sm),
            Wrap(
              spacing: OrbitSpacing.xs,
              runSpacing: 4,
              children: [
                /// A contagem **deste equipamento**, quando a execução existe.
                /// Antes de abrir não há número: inventá-lo seria afirmar uma
                /// posição que o servidor ainda não reservou.
                if (execution?.sequenceNumber case final int numero)
                  OrbitStatusBadge(
                    label: 'Manutenção $numero',
                    tone: OrbitTone.info,
                  ),
                OrbitStatusBadge(
                  label: 'Vence ${pmocDueLabel(preparation.cycleDueOn)}',
                ),
                if (preparation.cycleSequenceNumber case final int ciclo)
                  OrbitStatusBadge(label: 'Ciclo $ciclo'),
              ],
            ),
            const SizedBox(height: OrbitSpacing.sm),
            _Line(label: 'Contrato', value: preparation.planName),
            _Line(label: 'Cliente', value: preparation.customerName),
            if (preparation.serviceLocation case final String local)
              _Line(label: 'Local', value: local),
            if (preparation.technicalResponsibleName case final String rt)
              _Line(label: 'Responsável Técnico', value: rt),

            /// Quem abriu, quando já foi aberto. É histórico, e é o que explica
            /// para o técnico certo por que ele pode concluir — ou não.
            if (execution?.responsibleFieldTechnicianName
                case final String quem)
              _Line(
                label: 'Atendendo',
                value:
                    '$quem'
                    '${execution?.startedAt == null ? '' : ' · ${OrbitFormat.of(context).dateHourOf(execution!.startedAt)}'}',
              ),
          ],
        ),
      ),
    );
  }
}

/// O roteiro previsto e as evidências.
class _Procedure extends StatelessWidget {
  const _Procedure({
    required this.preparation,
    required this.execution,
    required this.canCapture,
    required this.answers,
    required this.onAnswer,
    required this.enabled,
  });

  final PmocExecutionPreparationContract preparation;
  final PmocEquipmentExecutionContract? execution;
  final bool canCapture;
  final Map<String, PmocProcedureResult> answers;
  final void Function(String, PmocProcedureResult?) onAnswer;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final grupos = preparation.procedureGroups;
    final adiadas = preparation.deferredActivities;
    final campos = {
      for (var g = 0; g < grupos.length; g++)
        for (var i = 0; i < grupos[g].items.length; i++)
          '$g:$i': grupos[g].fieldAt(i),
    };
    final chaves = campos.keys.toList(growable: false);
    final feitas = chaves
        .where((k) => pmocProcedureAnswered(answers[k], campos[k]!))
        .length;
    /* O atalho só marca o que é de marcar: medição e anotação precisam do
       valor de verdade. */
    final pendentesDeMarcar = chaves
        .where((k) => answers[k] == null && campos[k]!.isCheck)
        .toList(growable: false);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (grupos.isEmpty && adiadas.isNotEmpty)
          const OrbitEmptyState(
            icon: Icons.event_repeat_outlined,
            title: 'Nenhuma atividade vence neste ciclo',
            description:
                'Pela periodicidade definida pelo responsável técnico, as '
                'atividades do roteiro voltam em ciclos seguintes.',
          )
        else if (grupos.isEmpty)
          const OrbitEmptyState(
            icon: Icons.checklist_outlined,
            title: 'Sem roteiro previsto',
            description:
                'Este plano não declarou procedimentos. O relatório sai com o '
                'que você registrar abaixo.',
          )
        else
          SectionBlock(
            title: 'Roteiro do plano',
            subtitle: 'Responda cada atividade. O roteiro é salvo ao avançar.',
            trailing: Text(
              '$feitas/${chaves.length}',
              style: OrbitType.label.copyWith(
                color: feitas == chaves.length
                    ? palette.success
                    : palette.inkMuted,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var g = 0; g < grupos.length; g++) ...[
                  Padding(
                    padding: EdgeInsets.only(
                      top: g == 0 ? 0 : OrbitSpacing.lg,
                      bottom: OrbitSpacing.xs,
                    ),
                    child: Text(
                      grupos[g].group.toUpperCase(),
                      style: OrbitType.eyebrow.copyWith(
                        color: palette.inkSubtle,
                      ),
                    ),
                  ),
                  for (var i = 0; i < grupos[g].items.length; i++) ...[
                    if (i > 0)
                      Divider(height: 1, thickness: 0.5, color: palette.border),
                    PmocProcedureChecklistItem(
                      label: grupos[g].items[i],
                      field: grupos[g].fieldAt(i),
                      result: answers['$g:$i'],
                      onChange: enabled
                          ? (value) => onAnswer('$g:$i', value)
                          : null,
                    ),
                  ],
                ],
                if (enabled && pendentesDeMarcar.isNotEmpty)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: () {
                        for (final k in pendentesDeMarcar) {
                          onAnswer(
                            k,
                            const PmocProcedureResult(
                              PmocProcedureStatus.performed,
                            ),
                          );
                        }
                      },
                      child: const Text('Marcar pendentes como realizadas'),
                    ),
                  ),
              ],
            ),
          ),

        if (adiadas.isNotEmpty)
          SectionBlock(
            title: 'Não exigidas neste ciclo',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final a in adiadas)
                  Padding(
                    padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
                    child: Text(
                      '${a.group} — ${a.label}: a cada ${a.everyCycles} '
                      'ciclos; volta no ciclo ${a.dueAtCycle}.',
                    ),
                  ),
              ],
            ),
          ),

        /// As evidências pertencem à **execução do equipamento**, não à ordem de
        /// serviço: é o alvo que o servidor reconhece, e é por ele que a foto
        /// chega ao relatório daquele aparelho.
        if (execution != null)
          EvidenceSection(
            target: FieldEvidenceTargetRef(
              type: FieldEvidenceTarget.pmocEquipmentExecution,
              id: execution!.id,
            ),
            canCapture: canCapture,
          ),
      ],
    );
  }
}

class _PerformedAt extends StatelessWidget {
  const _PerformedAt({required this.value, required this.onChange});

  final DateTime? value;
  final ValueChanged<DateTime> onChange;

  Future<void> _pick(BuildContext context) async {
    final format = OrbitFormat.of(context);
    final now = format.at(DateTime.now());
    final current = value == null ? now : format.at(value!);
    final day = await showDatePicker(
      context: context,
      initialDate: current,
      firstDate: DateTime(1900),
      lastDate: now,
    );
    if (day == null || !context.mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(current),
    );
    if (time == null || !context.mounted) return;
    onChange(
      tz.TZDateTime(
        format.timezone.location,
        day.year,
        day.month,
        day.day,
        time.hour,
        time.minute,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final format = OrbitFormat.of(context);
    final palette = context.orbit;
    return SectionBlock(
      title: 'Data e hora da realização',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          /// Do tamanho de um campo do formulário, como os outros blocos: era
          /// um botão estreito, com margem extra, e parecia de outra tela.
          InkWell(
            onTap: () => _pick(context),
            borderRadius: OrbitRadius.field,
            child: InputDecorator(
              /// Sempre flutuando: vazio, o rótulo descia para o lugar do
              /// texto e os dois se sobrepunham.
              decoration: const InputDecoration(
                labelText: 'Realizado em',
                floatingLabelBehavior: FloatingLabelBehavior.always,
                prefixIcon: Icon(Icons.event_outlined),
                suffixIcon: Icon(Icons.edit_calendar_outlined),
              ),
              child: Text(
                value == null
                    ? 'Escolher data e hora'
                    : format.shortDateTimeOf(value!),
                style: OrbitType.body.copyWith(
                  color: value == null ? palette.inkSubtle : palette.ink,
                ),
              ),
            ),
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => onChange(DateTime.now()),
              icon: const Icon(Icons.schedule, size: 18),
              label: const Text('Usar data e hora atuais'),
            ),
          ),
        ],
      ),
    );
  }
}

/// A emissão é disparada ao entrar no resultado da manutenção concluída.
class _Report extends StatefulWidget {
  const _Report({required this.state, required this.controller});
  final PmocAttendanceState state;
  final PmocAttendanceController controller;
  @override
  State<_Report> createState() => _ReportState();
}

class _ReportState extends State<_Report> {
  bool _requested = false;
  void _issue() {
    if (_requested) return;
    _requested = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.controller.issueReport();
    });
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final execution = state.execution;
    final preparation = state.preparation;
    if (execution?.artifactExecution?['status'] == 'UNDER_REVIEW') {
      return const SectionBlock(
        title: 'Aguardando aprovação técnica',
        child: Text(
          'A manutenção foi registrada. O relatório fica disponível após a aprovação do responsável técnico em Revisões técnicas de PMOC, na tela Documentos.',
        ),
      );
    }
    if (execution?.artifactExecution?['id'] case final String documentId) {
      return PmocDocumentSection(
        artifactExecutionId: documentId,
        fileName: documentFileNameOf([
          'PMOC',
          preparation?.planCode ?? '',
          preparation?.equipmentName ?? '',
          if (execution?.sequenceNumber case final int number)
            'manutencao-$number',
        ]),
        subject: [
          'Relatório de PMOC',
          preparation?.equipmentName,
          preparation?.customerName,
        ].whereType<String>().join(' · '),
      );
    }
    if (state.error != null) {
      return SectionBlock(
        title: 'Relatório de execução',
        child: SectionError(
          error: state.error!,
          onRetry: () {
            _requested = false;
            _issue();
          },
        ),
      );
    }
    _issue();
    return const SectionBlock(
      title: 'Relatório de execução',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Preparando o relatório automaticamente…'),
          SizedBox(height: OrbitSpacing.sm),
          LinearProgressIndicator(),
        ],
      ),
    );
  }
}

class _Blockers extends StatelessWidget {
  const _Blockers({required this.reasons});

  final List<String> reasons;

  @override
  Widget build(BuildContext context) => SectionBlock(
    title: 'Ainda não é possível abrir',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final reason in reasons)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text(
              pmocBlockedReasonLabel(reason),
              style: OrbitType.body.copyWith(color: context.orbit.warning),
            ),
          ),
      ],
    ),
  );
}

class _Line extends StatelessWidget {
  const _Line({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 4),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: OrbitType.caption.copyWith(color: context.orbit.inkSubtle),
        ),
        Text(value, style: OrbitType.body.copyWith(color: context.orbit.ink)),
      ],
    ),
  );
}
