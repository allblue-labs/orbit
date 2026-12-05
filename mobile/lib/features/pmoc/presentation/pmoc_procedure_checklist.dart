/// O roteiro do PMOC como lista de inspeção.
///
/// Cada atividade é uma linha da lista com um seletor segmentado de três
/// respostas — Realizado, Não realizado, N/A —, o padrão dos apps de inspeção:
/// a resposta fica visível sem abrir nada, e as três opções têm o mesmo peso
/// visual. As exceções pedem justificativa, que aparece ali mesmo.
library;

import 'package:flutter/material.dart';

import '../../../core/contracts/pmoc_contracts.dart';
import '../../../core/theme/orbit_theme.dart';

/// O rótulo curto de cada resposta, para caber numa linha do celular.
String pmocProcedureShortLabel(PmocProcedureStatus status) => switch (status) {
  PmocProcedureStatus.performed => 'Realizado',
  PmocProcedureStatus.notPerformed => 'Não realizado',
  PmocProcedureStatus.notApplicable => 'N/A',
};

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
    final excecao = status != null && status != PmocProcedureStatus.performed;

    /// Só uma opção fica selecionada por vez, então a cor dela pode ser a
    /// da resposta escolhida.
    final (Color fundo, Color tinta) = switch (status) {
      PmocProcedureStatus.performed => (palette.successSoft, palette.success),
      PmocProcedureStatus.notPerformed => (
        palette.warningSoft,
        palette.warning,
      ),
      PmocProcedureStatus.notApplicable ||
      null => (palette.surfaceSunken, palette.ink),
    };

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: OrbitSpacing.ms),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(label, style: OrbitType.body.copyWith(color: palette.ink)),
          const SizedBox(height: OrbitSpacing.sm),
          SegmentedButton<PmocProcedureStatus>(
            segments: [
              for (final opcao in PmocProcedureStatus.values)
                ButtonSegment(
                  value: opcao,
                  label: Text(
                    pmocProcedureShortLabel(opcao),
                    maxLines: 1,
                    overflow: TextOverflow.fade,
                    softWrap: false,
                  ),
                  tooltip: opcao.label,
                ),
            ],
            selected: {?status},
            emptySelectionAllowed: true,
            showSelectedIcon: false,
            onSelectionChanged: onChange == null
                ? null
                : (escolha) => onChange!(
                    escolha.isEmpty
                        ? null
                        : PmocProcedureResult(
                            escolha.single,
                            reason:
                                escolha.single != PmocProcedureStatus.performed
                                ? result?.reason
                                : null,
                          ),
                  ),
            style: ButtonStyle(
              visualDensity: VisualDensity.compact,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              padding: const WidgetStatePropertyAll(
                EdgeInsets.symmetric(horizontal: OrbitSpacing.sm),
              ),
              textStyle: WidgetStatePropertyAll(
                OrbitType.caption.copyWith(fontWeight: FontWeight.w600),
              ),
              backgroundColor: WidgetStateProperty.resolveWith(
                (s) =>
                    s.contains(WidgetState.selected) ? fundo : palette.surface,
              ),
              foregroundColor: WidgetStateProperty.resolveWith((s) {
                if (s.contains(WidgetState.disabled)) {
                  return palette.inkDisabled;
                }
                return s.contains(WidgetState.selected)
                    ? tinta
                    : palette.inkMuted;
              }),
              side: WidgetStatePropertyAll(
                BorderSide(color: palette.border, width: 0.75),
              ),
            ),
          ),
          if (excecao) ...[
            const SizedBox(height: OrbitSpacing.ms),
            TextFormField(
              key: ValueKey(status),
              enabled: onChange != null,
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
                isDense: true,
              ),
              onChanged: (value) =>
                  onChange?.call(PmocProcedureResult(status, reason: value)),
            ),
          ],
        ],
      ),
    );
  }
}
