/// Atendimento em campo: execução, confirmação e entrega automática do relatório.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/contracts/field_operation_contracts.dart';
import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_wizard.dart';
import '../../../core/design/orbit_loading.dart';
import '../../../core/presentation/field_registry.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../../../core/contracts/mobile_evidence_contracts.dart';
import '../../../core/contracts/mobile_field_artifact_contracts.dart';
import '../../../core/contracts/mobile_offline_sync_contracts.dart';
import '../../../core/routing/orbit_router.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/data/document_name.dart';
import '../../artifact/presentation/widgets/document_section.dart';
import '../../documents/application/share_caption.dart';
import '../../../app/providers.dart' show sessionProvider;
import '../../evidence/application/pending_capture.dart';
import '../../evidence/presentation/widgets/evidence_section.dart';
import '../../sync/data/command_journal.dart';
import '../../sync/presentation/widgets/pending_badge.dart';
import '../application/attendance_resume.dart';
import '../application/execution_controller.dart';
import 'widgets/attendance_result.dart';
import 'widgets/execution_checklist.dart';
import 'widgets/execution_signing.dart';
import 'widgets/attendance_work_record.dart';
import 'widgets/attendance_wizard.dart';
import 'work_item_detail_screen.dart';

class OperationExecutionScreen extends ConsumerStatefulWidget {
  const OperationExecutionScreen({
    super.key,
    required this.operationId,
    this.rvtExecutionId,
    this.startOnOpen = true,
  });

  final String operationId;
  final String? rvtExecutionId;
  final bool startOnOpen;

  @override
  ConsumerState<OperationExecutionScreen> createState() =>
      _OperationExecutionScreenState();
}

class _OperationExecutionScreenState
    extends ConsumerState<OperationExecutionScreen> {
  bool _preparing = true;
  int _entrySequence = 0;

  /// A etapa em que o roteiro deve (re)abrir.
  ///
  /// Vem do ponto de retomada quando o sistema encerrou o app no meio deste
  /// atendimento — no Android, abrir a câmera basta para isso. Depois, segue a
  /// etapa atual: se o roteiro for remontado por qualquer motivo, volta para
  /// onde a pessoa estava, e não para o checklist.
  int? _step;
  int? _legacyEvidenceLayout;

  /// Guardado no `initState`: o `dispose` não pode mais ler `ref`.
  late final AttendanceResumeStore _resume;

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
    _step = _resumedStep();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _prepare();
    });
  }

  String _keyOf(OperationExecutionScreen screen) => operationAttendanceKey(
    screen.operationId,
    rvtExecutionId: screen.rvtExecutionId,
  );

  int? _resumedStep() {
    _legacyEvidenceLayout = null;
    if (!widget.startOnOpen) return null;
    final point = _resume.read();
    if (point == null ||
        point.scopeKey != _scopeKey ||
        !point.isFor(_keyOf(widget))) {
      return null;
    }
    if (widget.rvtExecutionId == null &&
        point.draft?['evidenceInChecklist'] != true) {
      _legacyEvidenceLayout = point.draft?['combinedEvidenceStep'] == true
          ? 2
          : 1;
    }
    return point.step;
  }

  @override
  void didUpdateWidget(OperationExecutionScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.operationId != widget.operationId) {
      unawaited(_resume.clear(attendanceKey: _keyOf(oldWidget)));
      _step = _resumedStep();
      _prepare();
    }
  }

  /// Sair da tela é sair do atendimento: o ponto só deve sobrar quando o
  /// app morre sem passar por aqui.
  @override
  void dispose() {
    unawaited(_resume.clear(attendanceKey: _keyOf(widget)));
    super.dispose();
  }

  void _remember(int step) {
    _step = step;
    if (!widget.startOnOpen) return;
    unawaited(
      _resume.save(
        AttendanceResumePoint(
          scopeKey: _scopeKey,
          attendanceKey: _keyOf(widget),
          route: OrbitRoutes.operationExecution(
            widget.operationId,
            rvtExecutionId: widget.rvtExecutionId,
          ),
          step: step,
          savedAt: DateTime.now(),
          draft: widget.rvtExecutionId == null
              ? const {'evidenceInChecklist': true}
              : null,
        ),
      ),
    );
  }

  Future<void> _prepare() async {
    final sequence = ++_entrySequence;
    setState(() => _preparing = true);
    final controller = ref.read(
      executionControllerProvider(widget.operationId).notifier,
    );
    if (widget.startOnOpen) {
      await controller.prepareForAttendance();
    } else {
      await controller.load();
    }
    if (mounted && sequence == _entrySequence) {
      final operation = ref
          .read(executionControllerProvider(widget.operationId))
          .preparation
          ?.operation;
      if (_legacyEvidenceLayout case final layout? when operation != null) {
        final step = _step ?? 0;
        if (!operation.hasSecondaryService) {
          _step = step == 0 ? 0 : step - 1;
        } else if (layout == 1) {
          _step = step < 4 ? step ~/ 2 : step - 2;
        } else {
          final pending = ref.read(pendingCaptureStoreProvider).read();
          final target = FieldEvidenceTargetRef(
            type: FieldEvidenceTarget.operation,
            id: widget.operationId,
          );
          _step = switch (step) {
            0 || 1 => step,
            2 => pending?.isFor(target, 'PRIMARY') == true ? 0 : 1,
            _ => step - 1,
          };
        }
        _legacyEvidenceLayout = null;
      }
      setState(() => _preparing = false);
      // Marca a entrada no roteiro já na primeira etapa: o app pode morrer
      // antes de a pessoa trocar de etapa.
      if (_legacyEvidenceLayout == null) _remember(_step ?? 0);
    }
  }

  @override
  Widget build(BuildContext context) {
    final operationId = widget.operationId;
    final rvtExecutionId = widget.rvtExecutionId;
    final state = ref.watch(executionControllerProvider(operationId));
    final controller = ref.read(
      executionControllerProvider(operationId).notifier,
    );

    // Links antigos consultam a ficha atual. Só um início explícito pode
    // registrar START; consultar um atendimento agendado não o inicia.
    if (!_preparing &&
        !widget.startOnOpen &&
        state.preparation != null &&
        !const {
          'COMPLETED',
          'CANCELLED',
        }.contains(state.preparation!.operation.status)) {
      return WorkItemDetailScreen(workItemId: 'SERVICE_OPERATION:$operationId');
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(rvtExecutionId == null ? 'Atendimento' : 'Visita técnica'),
        actions: [
          /// A saída, nomeada.
          ///
          /// A seta do sistema já voltava, mas quem está de luva no meio de um
          /// roteiro de seis etapas não lê seta como "posso sair daqui". Sair
          /// não desfaz nada: cada registro já foi enviado quando foi feito, e
          /// o atendimento continua onde está.
          TextButton(
            onPressed: () => Navigator.of(context).maybePop(),
            child: const Text('Sair'),
          ),
        ],
      ),
      body: _preparing
          ? const OrbitLoadingState(
              title: 'Preparando atendimento',
              message:
                  'Confirmando o início do atendimento. Aguarde um instante.',
            )
          : switch (state.phase) {
              ExecutionPhase.loading => const OrbitLoadingState(
                title: 'Carregando atendimento',
                message: 'Buscando os dados para continuar.',
              ),
              ExecutionPhase.error when state.preparation == null => ListView(
                padding: const EdgeInsets.all(OrbitSpacing.gutter),
                children: [
                  SectionError(error: state.error!, onRetry: _prepare),
                ],
              ),
              _ when state.allows(FieldOperationAllowedAction.start) => ListView(
                padding: const EdgeInsets.all(OrbitSpacing.gutter),
                children: [
                  if (state.error != null)
                    SectionError(error: state.error!, onRetry: _prepare)
                  else
                    SectionBlock(
                      title: 'Início do atendimento pendente',
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'O início precisa ser confirmado antes de preencher e concluir o atendimento. Confira sua conexão.',
                          ),
                          const SizedBox(height: OrbitSpacing.md),
                          FilledButton(
                            onPressed: _prepare,
                            child: const Text('Tentar novamente'),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
              _ => _Body(
                state: state,
                controller: controller,
                operationId: operationId,
                rvtExecutionId: rvtExecutionId,
                resumeStep: _step,
                onStepChanged: _remember,
              ),
            },
    );
  }
}

/// As ações de cada etapa continuam autorizadas pelo servidor.
class _Body extends StatelessWidget {
  const _Body({
    required this.state,
    required this.controller,
    required this.operationId,
    this.rvtExecutionId,
    this.resumeStep,
    this.onStepChanged,
  });

  final ExecutionState state;
  final ExecutionController controller;
  final String operationId;
  final String? rvtExecutionId;
  final int? resumeStep;
  final ValueChanged<int>? onStepChanged;

  @override
  Widget build(BuildContext context) {
    final preparation = state.preparation!;
    final checklists = rvtExecutionId == null
        ? preparation.checklist
              .where((checklist) => visibleChecklistItems(checklist).isNotEmpty)
              .toList()
        : preparation.checklist;

    final evidenceTarget = FieldEvidenceTargetRef(
      type: rvtExecutionId == null
          ? FieldEvidenceTarget.operation
          : FieldEvidenceTarget.rvtExecution,
      id: rvtExecutionId ?? operationId,
    );
    final podeFotografar = state.allows(
      FieldOperationAllowedAction.addEvidence,
    );

    /// Cada serviço mantém seu checklist e suas fotos, reunidas numa etapa.
    final operacao = preparation.operation;
    final doisServicos = rvtExecutionId == null && operacao.hasSecondaryService;

    OrbitWizardStep etapaChecklist(
      List<FieldOperationChecklistContract> listas, {
      required String titulo,
      required String vazio,
      Widget? evidencias,
    }) => OrbitWizardStep(
      title: titulo,
      hint: listas.isEmpty && evidencias != null
          ? 'Registre fotos do serviço, se necessário.'
          : 'Responda o checklist previsto para este atendimento.',
      complete: listas.every((lista) => lista.status != 'IN_PROGRESS'),
      child: listas.isEmpty
          ? evidencias ??
                OrbitEmptyState(
                  icon: Icons.checklist_outlined,
                  title: 'Sem checklist previsto',
                  description: vazio,
                )
          : ExecutionChecklist(
              checklists: listas,
              optional: evidencias != null,
              footer: evidencias,
              enabled:
                  state.allows(FieldOperationAllowedAction.updateChecklist) &&
                  !state.isBusy,
              onSave: controller.saveChecklist,
              pendingIds: {
                for (final command in state.pendingCommands)
                  if (command.envelope.commandType ==
                          OfflineCommandType.operationChecklistUpdate &&
                      !command.isBlocking)
                    command.envelope.payload['checklistId'] as String,
              },
              onAnswer: (checklistId, itemId, answer) =>
                  controller.answerChecklistItem(
                    checklistId: checklistId,
                    itemId: itemId,
                    answer: answer,
                  ),
            ),
    );

    /// A seção só oferece captura quando o servidor publica `ADD_EVIDENCE`.
    /// Quem pode anexar é decisão dele; sem permissão, a seção diz o porquê.
    EvidenceSection secaoEvidencias({required String titulo, String? slot}) =>
        EvidenceSection(
          target: evidenceTarget,
          serviceSlot: slot,
          title: titulo,
          canCapture: podeFotografar,
          showDisabledCapture: rvtExecutionId == null,
          blockedReason: podeFotografar
              ? null
              : 'Só o técnico responsável ou um auxiliar deste atendimento '
                    'registra fotos, com o atendimento aberto ou em andamento.',
        );

    final primario = operacao.serviceType ?? 'Serviço primário';
    final secundario = operacao.secondaryServiceType ?? 'Serviço secundário';
    final listasPrimarias = checklists
        .where((item) => !item.isSecondary)
        .toList();
    final listasSecundarias = checklists
        .where((item) => item.isSecondary)
        .toList();
    final etapas = <OrbitWizardStep>[
      if (doisServicos) ...[
        etapaChecklist(
          listasPrimarias,
          titulo:
              '${listasPrimarias.isEmpty ? 'Evidências' : 'Checklists'} · $primario',
          vazio: 'O serviço primário não tem itens a responder.',
          evidencias: secaoEvidencias(titulo: 'Evidências', slot: 'PRIMARY'),
        ),
        etapaChecklist(
          listasSecundarias,
          titulo:
              '${listasSecundarias.isEmpty ? 'Evidências' : 'Checklists'} · $secundario',
          vazio: 'O serviço secundário não tem itens a responder.',
          evidencias: secaoEvidencias(titulo: 'Evidências', slot: 'SECONDARY'),
        ),
      ] else ...[
        etapaChecklist(
          checklists,
          titulo: rvtExecutionId != null
              ? 'Checklist da visita'
              : checklists.isEmpty
              ? 'Evidências'
              : 'Checklists',
          vazio: 'Este atendimento não tem itens a responder.',
          evidencias: rvtExecutionId == null
              ? secaoEvidencias(titulo: 'Evidências')
              : null,
        ),
      ],
      if (rvtExecutionId != null)
        OrbitWizardStep(
          title: 'Evidências',
          hint: 'Registre o que comprova o serviço feito.',
          child: secaoEvidencias(titulo: 'Evidências'),
        ),

      OrbitWizardStep(
        title: 'Serviço realizado',
        hint:
            'Registre o que foi feito e os materiais utilizados, se necessário.',
        child: AttendanceWorkRecord(operationId: operationId),
      ),

      OrbitWizardStep(
        title: 'Confirmação',
        lockedReason:
            rvtExecutionId != null &&
                checklists.any((item) => item.status == 'IN_PROGRESS')
            ? 'Confirme os checklists antes de apresentar o resumo ao cliente.'
            : null,
        hint: 'Assinatura profissional, aceite do cliente e documento.',
        child: ExecutionSigningSections(
          operationId: operationId,
          preparation: preparation,
        ),
      ),

      OrbitWizardStep(
        title: 'Conclusão',
        hint: 'Resumo técnico e relatório do atendimento.',
        complete: preparation.operation.completedAt != null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AttendanceTechnicalSummary(
              operationId: operationId,
              code:
                  preparation.operation.serviceOrderCode ??
                  preparation.operation.code,
              technician: preparation.responsibleFieldTechnician?.name,
              completedAt: preparation.operation.completedAt,
            ),
            if (preparation.operation.completedAt != null)
              Consumer(
                builder: (context, ref, _) => DocumentSection(
                  automatic: true,
                  source: ArtifactSourceRef(
                    type: rvtExecutionId == null
                        ? FieldArtifactSourceType.operation
                        : FieldArtifactSourceType.rvtExecution,
                    id: rvtExecutionId ?? operationId,
                  ),
                  fileName: documentFileNameOf([
                    preparation.operation.serviceOrderCode ??
                        preparation.operation.code,
                    preparation.customer?.name ?? '',
                  ]),
                  subject: [
                    rvtExecutionId == null
                        ? 'Ordem de Serviço'
                        : 'Visita técnica',
                    preparation.operation.serviceOrderCode ??
                        preparation.operation.code,
                    preparation.customer?.name,
                  ].whereType<String>().join(' · '),
                  // Vai com o PDF: a legenda no WhatsApp, o corpo no e-mail.
                  shareText: completedShareCaption(
                    organizationName: ref
                        .watch(sessionProvider)
                        ?.organization
                        ?.displayName,
                    customerName: preparation.customer?.name,
                    title: preparation.operation.title,
                    reference:
                        preparation.operation.serviceOrderCode ??
                        preparation.operation.code,
                    completedAt: preparation.operation.completedAt,
                    technicianName:
                        preparation.responsibleFieldTechnician?.name,
                    assets: [
                      for (final item in preparation.equipment) item.name,
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    ];
    final confirmacao = etapas.indexWhere(
      (etapa) => etapa.child is ExecutionSigningSections,
    );

    return RefreshIndicator(
      /// Não recarrega por cima de um comando em voo: o resultado dele é que
      /// define o estado seguinte.
      onRefresh: () async => state.isBusy ? null : controller.load(),
      child: ListView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.only(bottom: OrbitSpacing.xl),
        children: [
          if (state.phase == ExecutionPhase.conflict)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.md,
                OrbitSpacing.md,
                OrbitSpacing.md,
                0,
              ),
              child: _ConflictBanner(
                onRefresh: controller.refreshAfterConflict,
              ),
            ),

          if (state.phase == ExecutionPhase.error && state.error != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.md,
                OrbitSpacing.md,
                OrbitSpacing.md,
                0,
              ),
              child: SectionError(
                error: state.error!,
                onRetry: controller.load,
              ),
            ),

          /// O que a etapa Preparação carregava e ainda importa.
          ///
          /// A etapa saiu: a tela de detalhe **é** a preparação, e organizada.
          /// Repeti-la aqui era mostrar duas vezes o mesmo resumo e, pior, um
          /// segundo "Iniciar atendimento" depois de a pessoa já ter iniciado.
          ///
          /// O que não podia sumir junto são os impedimentos e o que ainda não
          /// chegou ao servidor: os dois mudam o que a pessoa pode fazer agora,
          /// e valem para o roteiro inteiro, não para uma etapa.
          if (state.pendingCommands.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.md,
                OrbitSpacing.md,
                OrbitSpacing.md,
                0,
              ),
              child: _PendingIntentions(
                commands: state.pendingCommands,
                onOpenSyncCenter: () => context.push(OrbitRoutes.syncCenter),
              ),
            ),

          if (!preparation.eligible && preparation.blockers.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.md,
                OrbitSpacing.md,
                OrbitSpacing.md,
                0,
              ),
              child: _Blockers(blockers: preparation.blockers),
            ),

          AttendanceWizard(
            steps: etapas,
            evidenceTarget: evidenceTarget,
            confirmationStep: confirmacao,
            operationId: operationId,
            completed: preparation.operation.completedAt != null,
            initialStep: preparation.operation.completedAt != null
                ? confirmacao + 1
                // Retomar nunca passa da confirmação: além dela só se chega
                // com o aceite do cliente.
                : (resumeStep ?? 0).clamp(0, confirmacao < 0 ? 0 : confirmacao),
            onStepChanged: onStepChanged,
            onComplete: () => controller.finishAfterConfirmation(
              rvtExecutionId: rvtExecutionId,
            ),
          ),
        ],
      ),
    );
  }
}

/// Contexto do atendimento: quem, onde, o quê, e quem executou.
/// O que impede executar, na frase do servidor.
class _Blockers extends StatelessWidget {
  const _Blockers({required this.blockers});

  final List<String> blockers;

  @override
  Widget build(BuildContext context) => SectionBlock(
    title: 'Ainda não é possível iniciar',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final blocker in blockers)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text(
              executionBlockerLabel(blocker),
              style: const TextStyle(fontSize: 13, color: OrbitColors.warning),
            ),
          ),
      ],
    ),
  );
}

class _ConflictBanner extends StatelessWidget {
  const _ConflictBanner({required this.onRefresh});

  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
    padding: const EdgeInsets.all(OrbitSpacing.gutter),
    decoration: BoxDecoration(
      color: OrbitColors.warning.withValues(alpha: 0.12),
      borderRadius: OrbitRadius.field,
    ),
    child: Row(
      children: [
        const Expanded(
          child: Text(
            'Os dados foram alterados. Atualize e tente novamente.',
            style: TextStyle(fontSize: 13, color: OrbitColors.textPrimary),
          ),
        ),
        TextButton(onPressed: onRefresh, child: const Text('Atualizar')),
      ],
    ),
  );
}

/// As intenções deste atendimento que o servidor ainda não confirmou.
///
/// Cada uma aparece pelo que é, em português, e nunca como conclusão. O ponto
/// da faixa é justamente impedir que "registrei" seja lido como "está feito".
class _PendingIntentions extends StatelessWidget {
  const _PendingIntentions({
    required this.commands,
    required this.onOpenSyncCenter,
  });

  final List<PendingCommand> commands;
  final VoidCallback onOpenSyncCenter;

  @override
  Widget build(BuildContext context) {
    final blocked = commands.where((value) => value.isBlocking).toList();
    final waiting = commands.where((value) => !value.isBlocking).toList();

    return SectionBlock(
      title: 'Registrado neste aparelho',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final command in waiting)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),

              /// `Wrap` e não `Row`: com escala de texto grande, rótulo e selo
              /// não cabem lado a lado e precisam quebrar em vez de estourar.
              child: Wrap(
                spacing: OrbitSpacing.sm,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    pendingCommandLabel(
                      offlineCommandTypeWire(command.envelope.commandType),
                    ),
                    style: const TextStyle(fontSize: 13),
                  ),
                  const PendingBadge(),
                ],
              ),
            ),

          for (final command in blocked)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: OrbitSpacing.sm,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        pendingCommandLabel(
                          offlineCommandTypeWire(command.envelope.commandType),
                        ),
                        style: const TextStyle(fontSize: 13),
                      ),
                      const BlockedBadge(label: 'Não sincronizou'),
                    ],
                  ),
                  Text(
                    syncBlockedLabel(
                      conflictCode: switch (command.receipt?.conflict?.code) {
                        final code? => offlineConflictCodeWire(code),
                        null => null,
                      },
                      errorCode: command.receipt?.error?.code,
                    ),
                    style: const TextStyle(
                      fontSize: 12,
                      color: OrbitColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),

          const SizedBox(height: OrbitSpacing.sm),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: onOpenSyncCenter,
              child: const Text('Ver sincronização'),
            ),
          ),
        ],
      ),
    );
  }
}
