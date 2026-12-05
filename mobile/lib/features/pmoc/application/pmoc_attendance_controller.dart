/// Estado do atendimento de um equipamento de PMOC.
///
/// ## O que este arquivo não decide
///
/// Se pode abrir, se pode concluir, se o plano é do técnico. Nada disso é
/// calculado aqui: `eligibility` e `allowedActions` chegam prontos da preparação,
/// e a recusa de autoridade chega como erro do servidor. Uma regra escrita aqui
/// viraria a segunda máquina de estados — a que diverge da do backend na primeira
/// mudança.
///
/// ## O passo vem da resposta, não do toque
///
/// Depois de abrir, a preparação volta com `COMPLETE` liberado; depois de
/// concluir, com `VIEW`. Recarregá-la após cada comando mantém a tela e o domínio
/// no mesmo estado — inclusive quando alguém atende o mesmo equipamento pela web
/// ao mesmo tempo.
///
/// ## Rede direta, e a tela diz isso
///
/// O atendimento avulso passa pelo journal de comandos e funciona sem sinal. O
/// PMOC não: o protocolo offline só conhece comandos de operação, e o servidor
/// recusa o que não conhece. Então aqui o erro de rede é erro, e a tela o mostra
/// em vez de prometer que guardou — prometer o que não se cumpre é pior que
/// recusar.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/contracts/pmoc_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../data/pmoc_repository.dart';
import 'pmoc_providers.dart';

/// Em que ponto a tela está.
///
/// Um estado nomeado em vez de booleanos: `carregando && !erro && enviando` é o
/// tipo de combinação que passa a existir sem ninguém decidir que deveria.
enum PmocAttendancePhase { loading, ready, sending, error }

/// Qual comando está em voo — para desabilitar exatamente o botão certo.
enum PmocAttendanceCommand { start, save, complete, issue }

/// O equipamento que está sendo atendido.
class PmocAttendanceTarget {
  const PmocAttendanceTarget({
    required this.planId,
    required this.cycleId,
    required this.assetId,
  });

  final String planId;
  final String cycleId;
  final String assetId;

  @override
  bool operator ==(Object other) =>
      other is PmocAttendanceTarget &&
      other.planId == planId &&
      other.cycleId == cycleId &&
      other.assetId == assetId;

  @override
  int get hashCode => Object.hash(planId, cycleId, assetId);
}

class PmocAttendanceState {
  const PmocAttendanceState({
    required this.phase,
    this.preparation,
    this.error,
    this.pending,
    this.cycleCompleted = false,
  });

  final PmocAttendancePhase phase;
  final PmocExecutionPreparationContract? preparation;
  final Object? error;
  final PmocAttendanceCommand? pending;

  /// O ciclo fechou com esta conclusão — informação do servidor, não contagem
  /// local: outra pessoa pode ter atendido o último equipamento em paralelo.
  final bool cycleCompleted;

  bool get isBusy => phase == PmocAttendancePhase.sending;

  PmocEquipmentExecutionContract? get execution =>
      preparation?.existingExecution;

  /// O que o servidor permite agora. Sem preparação, nada.
  List<String> get allowedActions => preparation?.allowedActions ?? const [];

  bool allows(String action) => allowedActions.contains(action);

  /// O atendimento terminou por completo: concluído **e** com documento.
  ///
  /// Sem o documento o trabalho existe e a prova de conformidade não — e é a
  /// prova que o cliente guarda para a fiscalização.
  bool get isFinished {
    final atual = execution;
    return atual != null &&
        atual.status == PmocEquipmentExecutionStatus.completed &&
        atual.artifactExecution != null;
  }

  PmocAttendanceState copyWith({
    PmocAttendancePhase? phase,
    PmocExecutionPreparationContract? preparation,
    Object? error,
    PmocAttendanceCommand? pending,
    bool? cycleCompleted,
    bool clearError = false,
    bool clearPending = false,
  }) => PmocAttendanceState(
    phase: phase ?? this.phase,
    preparation: preparation ?? this.preparation,
    error: clearError ? null : (error ?? this.error),
    pending: clearPending ? null : (pending ?? this.pending),
    cycleCompleted: cycleCompleted ?? this.cycleCompleted,
  );
}

class PmocAttendanceController extends StateNotifier<PmocAttendanceState> {
  PmocAttendanceController({
    required PmocRepository repository,
    required this.target,
  }) : _repository = repository,
       super(const PmocAttendanceState(phase: PmocAttendancePhase.loading)) {
    load();
  }

  final PmocRepository _repository;
  final PmocAttendanceTarget target;

  Future<void> load() async {
    state = state.copyWith(
      phase: state.preparation == null
          ? PmocAttendancePhase.loading
          : state.phase,
      clearError: true,
    );
    try {
      final preparation = await _repository.preparation(
        planId: target.planId,
        cycleId: target.cycleId,
        assetId: target.assetId,
      );
      if (!mounted) return;
      state = state.copyWith(
        phase: PmocAttendancePhase.ready,
        preparation: preparation,
        clearError: true,
        clearPending: true,
      );
    } catch (error) {
      if (!mounted) return;
      state = state.copyWith(phase: PmocAttendancePhase.error, error: error);
    }
  }

  /// Abre o atendimento deste técnico.
  ///
  /// A recusa por atribuição vem do servidor — 403 com a frase que nomeia a
  /// regra. A tela a mostra como veio; conferir aqui exigiria saber quem está
  /// atribuído, e isso é do plano, não da sessão.
  Future<void> start() => _run(
    PmocAttendanceCommand.start,
    () => _repository.startMine(
      planId: target.planId,
      cycleId: target.cycleId,
      assetId: target.assetId,
    ),
  );

  /// Inicia, e **lança** se não deu certo.
  ///
  /// Para o avanço do roteiro: ele segue para a próxima etapa só quando a ação
  /// termina sem erro, e `start` guarda a recusa no estado em vez de lançá-la.
  /// A recusa continua visível na tela — é o estado que a mostra —; lançar aqui
  /// só impede o roteiro de seguir para uma etapa que ainda não pode abrir.
  Future<void> startOrThrow() async {
    await start();
    if (!mounted) return;
    if (state.error case final Object error) throw error;
    if (state.execution == null) {
      throw const OrbitException(
        kind: OrbitErrorKind.http,
        publicMessage:
            'Não foi possível iniciar o atendimento. Tente novamente.',
        code: 'START_NOT_CONFIRMED',
      );
    }
  }

  Future<bool> saveWork({
    required Map<String, PmocProcedureResult> results,
    String? notes,
  }) async {
    final execution = state.execution;
    if (execution == null || state.isBusy || !state.allows('COMPLETE')) {
      return false;
    }
    await _run(
      PmocAttendanceCommand.save,
      () => _repository.saveWork(
        planId: target.planId,
        cycleId: target.cycleId,
        executionId: execution.id,
        expectedVersion: execution.version,
        results: results,
        notes: notes,
      ),
    );
    return mounted && state.error == null;
  }

  Future<void> complete({required DateTime performedAt, String? notes}) async {
    final atual = state.execution;
    if (atual == null) return;
    await _run(PmocAttendanceCommand.complete, () async {
      final resultado = await _repository.complete(
        planId: target.planId,
        cycleId: target.cycleId,
        executionId: atual.id,
        performedAt: performedAt,
        expectedVersion: atual.version,
        notes: notes,
      );
      /* O fechamento do ciclo é resposta do servidor, e vale mostrar: o técnico
         acabou de fechar o período inteiro daquele contrato. */
      if (mounted) {
        state = state.copyWith(cycleCompleted: resultado.cycleCompleted);
      }
      return resultado;
    });
  }

  Future<bool> finishAfterConfirmation(DateTime performedAt) async {
    if (state.execution?.status == PmocEquipmentExecutionStatus.completed) {
      return true;
    }
    await complete(performedAt: performedAt);
    if (!mounted) return false;
    if (state.error case final Object error) {
      state = state.copyWith(clearError: true);
      throw error;
    }
    if (state.execution?.status == PmocEquipmentExecutionStatus.completed) {
      return true;
    }
    throw const OrbitException(
      kind: OrbitErrorKind.http,
      publicMessage: 'Não foi possível concluir a manutenção. Tente novamente.',
      code: 'COMPLETION_NOT_CONFIRMED',
    );
  }

  Future<void> issueReport() async {
    final atual = state.execution;
    if (atual == null) return;
    await _run(
      PmocAttendanceCommand.issue,
      () => _repository.generateArtifact(atual.id),
    );
  }

  /// Envia, e **relê**.
  ///
  /// A releitura não é conveniência: é o que faz o passo seguinte vir do
  /// servidor. Avançar localmente depois de um comando deixaria a tela
  /// afirmando um estado que só a resposta pode confirmar — e é sobre isso que o
  /// documento legal é emitido.
  Future<void> _run(
    PmocAttendanceCommand command,
    Future<Object?> Function() action,
  ) async {
    if (state.isBusy) return;
    state = state.copyWith(
      phase: PmocAttendancePhase.sending,
      pending: command,
      clearError: true,
    );
    try {
      await action();
      if (!mounted) return;
      await load();
    } catch (error) {
      if (!mounted) return;
      state = state.copyWith(
        phase: PmocAttendancePhase.ready,
        error: error,
        clearPending: true,
      );
    }
  }
}

final pmocAttendanceControllerProvider =
    StateNotifierProvider.family<
      PmocAttendanceController,
      PmocAttendanceState,
      PmocAttendanceTarget
    >(
      (ref, target) => PmocAttendanceController(
        repository: ref.watch(pmocRepositoryProvider),
        target: target,
      ),
    );
