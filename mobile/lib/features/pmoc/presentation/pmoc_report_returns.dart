import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/pmoc_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';
import '../application/pmoc_providers.dart';

/// Relatórios de PMOC que o RT devolveu para correção, nas execuções do
/// técnico logado. A execução continua concluída: corrigem-se os resultados do
/// roteiro e a observação, e o reenvio gera nova revisão para o RT.
final pmocReportReturnsProvider =
    FutureProvider.autoDispose<List<PmocOpenReportReturnContract>>(
      (ref) => ref.watch(pmocRepositoryProvider).openReportReturns(),
    );

class PmocReportReturns extends ConsumerWidget {
  const PmocReportReturns({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    if (session == null || !session.hasCapability('pmoc.read')) {
      return const SizedBox.shrink();
    }
    final returns = ref.watch(pmocReportReturnsProvider).valueOrNull;
    if (returns == null || returns.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Icon(
          Icons.assignment_return_outlined,
          color: context.orbit.warning,
        ),
        title: const Text('Relatórios devolvidos para correção'),
        subtitle: Text(
          returns.length == 1
              ? '1 relatório aguarda sua correção'
              : '${returns.length} relatórios aguardam sua correção',
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => showModalBottomSheet<void>(
          context: context,
          useSafeArea: true,
          showDragHandle: true,
          isScrollControlled: true,
          builder: (_) => FractionallySizedBox(
            heightFactor: 0.75,
            child: ListView(
              padding: const EdgeInsets.all(OrbitSpacing.gutter),
              children: [
                for (final item in returns)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('${item.assetName} — ${item.planName}'),
                    subtitle: Text(item.reason, maxLines: 2),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => showModalBottomSheet<bool>(
                      context: context,
                      useSafeArea: true,
                      showDragHandle: true,
                      isScrollControlled: true,
                      builder: (_) => PmocReportCorrection(item: item),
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

/// O formulário de correção e reenvio de um relatório devolvido.
class PmocReportCorrection extends ConsumerStatefulWidget {
  const PmocReportCorrection({super.key, required this.item});
  final PmocOpenReportReturnContract item;

  @override
  ConsumerState<PmocReportCorrection> createState() =>
      _PmocReportCorrectionState();
}

class _PmocReportCorrectionState extends ConsumerState<PmocReportCorrection> {
  PmocExecutionPreparationContract? _preparation;
  Map<String, PmocProcedureResult> _original = const {};
  Map<String, PmocProcedureResult> _results = {};
  final _notes = TextEditingController();
  final _response = TextEditingController();
  String _originalNotes = '';
  bool _busy = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _notes.dispose();
    _response.dispose();
    super.dispose();
  }

  Future<void> _load() => _run(() async {
    final preparation = await ref
        .read(pmocRepositoryProvider)
        .preparation(
          planId: widget.item.planId,
          cycleId: widget.item.cycleId,
          assetId: widget.item.assetId,
        );
    final execution = preparation.existingExecution;
    final original = pmocCorrectionStart(execution);
    if (!mounted) return;
    setState(() {
      _preparation = preparation;
      _original = original;
      _results = {...original};
      _originalNotes = execution?.notes ?? '';
      _notes.text = _originalNotes;
    });
  });

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (error) {
      if (mounted) {
        setState(() => _error = OrbitException.publicCopyForAny(error));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  List<String> get _keys => [
    for (final (g, grupo) in (_preparation?.procedureGroups ?? []).indexed)
      for (var i = 0; i < grupo.items.length; i++) '$g:$i',
  ];

  Future<void> _save() async {
    final plan = pmocCorrectionPlan(
      keys: _keys,
      original: _original,
      results: _results,
      originalNotes: _originalNotes,
      notes: _notes.text,
    );
    if (plan.problem case final problem?) {
      setState(() => _error = problem);
      return;
    }
    await _run(() async {
      await ref
          .read(pmocRepositoryProvider)
          .correctReturnedReport(
            widget.item.executionId,
            results: plan.results,
            notes: plan.notes,
            clearNotes: plan.clearNotes,
          );
      if (!mounted) return;
      setState(() {
        _original = {..._results};
        _originalNotes = _notes.text.trim();
      });
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Correção registrada.')));
    });
  }

  Future<void> _resubmit() => _run(() async {
    await ref
        .read(pmocRepositoryProvider)
        .resubmitReport(widget.item.executionId, _response.text);
    if (!mounted) return;
    ref.invalidate(pmocReportReturnsProvider);
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('Relatório reenviado ao responsável técnico.'),
      ),
    );
    Navigator.pop(context, true);
  });

  @override
  Widget build(BuildContext context) {
    final grupos = _preparation?.procedureGroups ?? const [];
    return FractionallySizedBox(
      heightFactor: 0.9,
      child: ListView(
        padding: const EdgeInsets.all(OrbitSpacing.gutter),
        children: [
          Text(
            'Corrigir relatório — ${widget.item.assetName}',
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Text(
            'Motivo do RT${widget.item.returnedByName == null ? '' : ' (${widget.item.returnedByName})'}: ${widget.item.reason}',
          ),
          const SizedBox(height: OrbitSpacing.md),
          if (_busy) const LinearProgressIndicator(),
          if (_error case final message?)
            Text(message, style: TextStyle(color: context.orbit.danger)),
          for (final (g, grupo) in grupos.indexed) ...[
            Text(grupo.group, style: OrbitType.label),
            for (var i = 0; i < grupo.items.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
                child: _ResultField(
                  label: grupo.items[i],
                  result: _results['$g:$i'],
                  onChange: (value) =>
                      setState(() => _results = {..._results, '$g:$i': value}),
                ),
              ),
          ],
          TextField(
            controller: _notes,
            maxLines: 3,
            maxLength: 1000,
            decoration: const InputDecoration(labelText: 'Observação'),
          ),
          OutlinedButton(
            onPressed: _busy ? null : _save,
            child: const Text('Salvar correção'),
          ),
          const Divider(height: OrbitSpacing.xl),
          TextField(
            controller: _response,
            maxLines: 2,
            maxLength: 1000,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(
              labelText: 'Resposta ao responsável técnico',
            ),
          ),
          FilledButton.icon(
            onPressed: _busy || _response.text.trim().length < 3
                ? null
                : _resubmit,
            icon: const Icon(Icons.send_outlined),
            label: const Text('Reenviar ao RT'),
          ),
        ],
      ),
    );
  }
}

class _ResultField extends StatelessWidget {
  const _ResultField({
    required this.label,
    required this.onChange,
    this.result,
  });

  final String label;
  final PmocProcedureResult? result;
  final ValueChanged<PmocProcedureResult> onChange;

  @override
  Widget build(BuildContext context) {
    final current = result;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DropdownButtonFormField<PmocProcedureStatus>(
          isExpanded: true,
          initialValue: current?.status,
          decoration: InputDecoration(labelText: label),
          hint: const Text('Pendente'),
          items: [
            for (final status in PmocProcedureStatus.values)
              DropdownMenuItem(value: status, child: Text(status.label)),
          ],
          onChanged: (status) {
            if (status != null) {
              onChange(PmocProcedureResult(status, reason: current?.reason));
            }
          },
        ),
        if (current != null && current.status != PmocProcedureStatus.performed)
          TextFormField(
            initialValue: current.reason,
            maxLength: 500,
            decoration: const InputDecoration(
              labelText: 'Justificativa obrigatória',
            ),
            onChanged: (value) =>
                onChange(PmocProcedureResult(current.status, reason: value)),
          ),
      ],
    );
  }
}

/// O ponto de partida: o que o RT leu. Legado "sim" vira Realizado; "não"
/// fica em branco, porque o resultado atual exige justificativa.
Map<String, PmocProcedureResult> pmocCorrectionStart(
  PmocEquipmentExecutionContract? execution,
) {
  if (execution == null) return const {};
  if (execution.procedureResults.isNotEmpty) {
    return {...execution.procedureResults};
  }
  return {
    for (final entry in execution.procedureAnswers.entries)
      if (entry.value)
        entry.key: const PmocProcedureResult(PmocProcedureStatus.performed),
  };
}

/// O que enviar na correção, ou a frase que explica por que ainda não.
({
  Map<String, PmocProcedureResult>? results,
  String? notes,
  bool clearNotes,
  String? problem,
})
pmocCorrectionPlan({
  required List<String> keys,
  required Map<String, PmocProcedureResult> original,
  required Map<String, PmocProcedureResult> results,
  required String originalNotes,
  required String notes,
}) {
  bool same(PmocProcedureResult? a, PmocProcedureResult? b) =>
      a?.status == b?.status &&
      (a?.reason ?? '').trim() == (b?.reason ?? '').trim();
  final changed = keys.any((key) => !same(original[key], results[key]));
  Map<String, PmocProcedureResult>? send;
  if (changed) {
    if (keys.any((key) => results[key] == null)) {
      return (
        results: null,
        notes: null,
        clearNotes: false,
        problem: 'Informe o resultado de todas as atividades do roteiro.',
      );
    }
    if (keys.any((key) => !results[key]!.isComplete)) {
      return (
        results: null,
        notes: null,
        clearNotes: false,
        problem: 'Justifique as atividades não realizadas ou não aplicáveis.',
      );
    }
    send = {for (final key in keys) key: results[key]!};
  }
  final novo = notes.trim();
  final notesChanged = novo != originalNotes.trim();
  if (send == null && !notesChanged) {
    return (
      results: null,
      notes: null,
      clearNotes: false,
      problem: 'Nada mudou em relação ao relatório devolvido.',
    );
  }
  return (
    results: send,
    notes: notesChanged && novo.isNotEmpty ? novo : null,
    clearNotes: notesChanged && novo.isEmpty,
    problem: null,
  );
}
