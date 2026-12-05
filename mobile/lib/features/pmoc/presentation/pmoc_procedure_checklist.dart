/// O roteiro do PMOC como lista de verificação.
///
/// Quase toda atividade termina "Realizada": por isso um toque na linha marca
/// isso, como numa lista de tarefas. As exceções ("Não realizado", "Não
/// aplicável") ficam a um toque, logo abaixo do texto, e só elas pedem
/// justificativa — que aparece ali mesmo, sem abrir outra tela.
library;

import 'package:flutter/material.dart';

import '../../../core/contracts/pmoc_contracts.dart';
import '../../../core/theme/orbit_theme.dart';

/// Quantas atividades já têm resultado completo, e o total.
class PmocChecklistProgress extends StatelessWidget {
  const PmocChecklistProgress({
    super.key,
    required this.done,
    required this.total,
    this.onMarkAll,
  });

  final int done;
  final int total;

  /// Marca como realizadas as que ainda estão pendentes. Nulo esconde o botão.
  final VoidCallback? onMarkAll;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final completo = total > 0 && done == total;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '$done de $total ${total == 1 ? 'concluída' : 'concluídas'}',
                style: OrbitType.label.copyWith(
                  color: completo ? palette.success : palette.inkMuted,
                ),
              ),
            ),
            if (onMarkAll != null && !completo)
              TextButton.icon(
                onPressed: onMarkAll,
                icon: const Icon(Icons.done_all, size: 18),
                label: const Text('Marcar pendentes como realizadas'),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(
                    horizontal: OrbitSpacing.sm,
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: OrbitSpacing.xs),
        ClipRRect(
          borderRadius: OrbitRadius.pill,
          child: LinearProgressIndicator(
            value: total == 0 ? 0 : done / total,
            minHeight: 4,
            backgroundColor: palette.surfaceSunken,
            color: completo ? palette.success : palette.accent,
          ),
        ),
      ],
    );
  }
}

class PmocProcedureChecklistItem extends StatelessWidget {
  const PmocProcedureChecklistItem({
    super.key,
    required this.label,
    this.result,
    this.onChange,
  });

  final String label;
  final PmocProcedureResult? result;

  /// Nulo desliga a edição. Receber `null` volta a atividade para pendente.
  final ValueChanged<PmocProcedureResult?>? onChange;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final status = result?.status;
    final realizado = status == PmocProcedureStatus.performed;
    final excecao = status != null && !realizado;
    final editavel = onChange != null;

    /// O estado está no círculo e num fundo leve; o contorno é só um fio
    /// neutro. Borda colorida em cada linha pesava a lista inteira.
    final fundo = switch (status) {
      PmocProcedureStatus.performed => palette.successSoft.withValues(
        alpha: 0.55,
      ),
      PmocProcedureStatus.notPerformed => palette.warningSoft.withValues(
        alpha: 0.55,
      ),
      PmocProcedureStatus.notApplicable => palette.surfaceMuted,
      null => palette.surface,
    };

    return AnimatedContainer(
      duration: const Duration(milliseconds: 150),
      decoration: BoxDecoration(
        color: fundo,
        borderRadius: OrbitRadius.card,
        border: Border.all(
          color: palette.border.withValues(alpha: 0.6),
          width: 0.5,
        ),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              borderRadius: OrbitRadius.card,
              onTap: editavel
                  ? () => onChange!(
                      realizado
                          ? null
                          : const PmocProcedureResult(
                              PmocProcedureStatus.performed,
                            ),
                    )
                  : null,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(
                  OrbitSpacing.ms,
                  OrbitSpacing.ms,
                  OrbitSpacing.ms,
                  OrbitSpacing.xs,
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                      checked: realizado,
                      label: realizado ? 'Realizado' : status?.label,
                      child: _Marca(status: status),
                    ),
                    const SizedBox(width: OrbitSpacing.ms),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(
                          label,
                          style: OrbitType.body.copyWith(
                            color: status == PmocProcedureStatus.notApplicable
                                ? palette.inkMuted
                                : palette.ink,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.ms + 26 + OrbitSpacing.sm,
                0,
                OrbitSpacing.ms,
                OrbitSpacing.sm,
              ),
              child: Wrap(
                spacing: OrbitSpacing.xs,
                children: [
                  for (final opcao in const [
                    PmocProcedureStatus.notPerformed,
                    PmocProcedureStatus.notApplicable,
                  ])
                    _Excecao(
                      status: opcao,
                      selected: status == opcao,
                      onTap: editavel
                          ? () => onChange!(
                              status == opcao
                                  ? null
                                  : PmocProcedureResult(
                                      opcao,
                                      reason: excecao ? result?.reason : null,
                                    ),
                            )
                          : null,
                    ),
                ],
              ),
            ),
            if (excecao)
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  OrbitSpacing.ms,
                  0,
                  OrbitSpacing.ms,
                  OrbitSpacing.ms,
                ),
                child: TextFormField(
                  key: ValueKey(status),
                  enabled: editavel,
                  initialValue: result?.reason,
                  maxLength: 500,
                  minLines: 1,
                  maxLines: 4,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    labelText: status == PmocProcedureStatus.notPerformed
                        ? 'Por que não foi realizada?'
                        : 'Por que não se aplica?',
                    helperText: 'Justificativa obrigatória',
                    filled: true,
                    fillColor: palette.surface,
                    isDense: true,
                  ),
                  onChanged: (value) => onChange?.call(
                    PmocProcedureResult(status, reason: value),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// O círculo da esquerda: vazio pendente, check verde realizado, e um sinal
/// discreto para as exceções.
class _Marca extends StatelessWidget {
  const _Marca({required this.status});

  final PmocProcedureStatus? status;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final (Color? cheio, Color borda, IconData? icone) = switch (status) {
      PmocProcedureStatus.performed => (
        palette.success,
        palette.success,
        Icons.check,
      ),
      PmocProcedureStatus.notPerformed => (
        palette.warning,
        palette.warning,
        Icons.close,
      ),
      PmocProcedureStatus.notApplicable => (
        palette.inkSubtle,
        palette.inkSubtle,
        Icons.remove,
      ),
      null => (null, palette.borderStrong, null),
    };
    return AnimatedContainer(
      duration: const Duration(milliseconds: 150),
      width: 26,
      height: 26,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: cheio,
        border: Border.all(color: borda, width: 1.5),
      ),
      child: icone == null
          ? null
          : Icon(icone, size: 16, color: palette.surface),
    );
  }
}

class _Excecao extends StatelessWidget {
  const _Excecao({required this.status, required this.selected, this.onTap});

  final PmocProcedureStatus status;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final cor = status == PmocProcedureStatus.notPerformed
        ? palette.warning
        : palette.inkMuted;
    return ChoiceChip(
      label: Text(status.label),
      selected: selected,
      onSelected: onTap == null ? null : (_) => onTap!(),
      showCheckmark: false,
      visualDensity: VisualDensity.compact,
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
      labelStyle: OrbitType.caption.copyWith(
        color: selected ? palette.surface : palette.inkMuted,
        fontWeight: FontWeight.w600,
      ),
      selectedColor: cor,
      backgroundColor: palette.surface,
      side: BorderSide(
        color: selected ? cor : palette.border.withValues(alpha: 0.7),
        width: 0.5,
      ),
      shape: const RoundedRectangleBorder(borderRadius: OrbitRadius.pill),
    );
  }
}
