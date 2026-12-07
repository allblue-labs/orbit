/// O roteiro do PMOC como lista de inspeção.
///
/// Cada atividade é uma linha da lista com um seletor segmentado de três
/// respostas — Realizado, Não realizado, N/A —, o padrão dos apps de inspeção:
/// a resposta fica visível sem abrir nada, e as três opções têm o mesmo peso
/// visual. As exceções pedem justificativa, que aparece ali mesmo.
///
/// Itens de medição, anotação e seleção (os do modelo de checklist da
/// unidade) não são de marcar: o técnico digita o número, escreve o que viu ou
/// escolhe a opção — preencher já é "Realizado". "Não realizado" e "N/A"
/// continuam à mão, com justificativa.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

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
    this.field = PmocProcedureField.check,
  });

  final String label;
  final PmocProcedureResult? result;

  /// Como responder: marcar (padrão), medir, anotar ou escolher.
  final PmocProcedureField field;

  /// Nulo desliga a edição. Receber `null` volta a atividade para pendente.
  final ValueChanged<PmocProcedureResult?>? onChange;

  @override
  Widget build(BuildContext context) {
    if (!field.isCheck) {
      return _TypedAnswer(
        label: label,
        field: field,
        result: result,
        onChange: onChange,
      );
    }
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
            _Justification(status: status, result: result, onChange: onChange),
          ],
        ],
      ),
    );
  }
}

/// A justificativa de "Não realizado" ou "N/A", obrigatória.
class _Justification extends StatelessWidget {
  const _Justification({
    required this.status,
    required this.result,
    required this.onChange,
  });

  final PmocProcedureStatus status;
  final PmocProcedureResult? result;
  final ValueChanged<PmocProcedureResult?>? onChange;

  @override
  Widget build(BuildContext context) => TextFormField(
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
  );
}

/// Medição, anotação ou seleção.
class _TypedAnswer extends StatelessWidget {
  const _TypedAnswer({
    required this.label,
    required this.field,
    required this.result,
    required this.onChange,
  });

  final String label;
  final PmocProcedureField field;
  final PmocProcedureResult? result;
  final ValueChanged<PmocProcedureResult?>? onChange;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final status = result?.status;
    final excecao = status != null && status != PmocProcedureStatus.performed;
    final enabled = onChange != null;

    void fill(String? value) => onChange?.call(
      value == null || value.trim().isEmpty
          ? null
          : PmocProcedureResult(PmocProcedureStatus.performed, value: value),
    );

    final Widget entrada = switch (field.type) {
      PmocProcedureFieldType.number => TextFormField(
        key: const ValueKey('medicao'),
        enabled: enabled,
        initialValue: pmocFormatMeasurement(result?.value),
        keyboardType: const TextInputType.numberWithOptions(
          decimal: true,
          signed: true,
        ),
        inputFormatters: [
          FilteringTextInputFormatter.allow(RegExp(r'[0-9.,\-]')),
          LengthLimitingTextInputFormatter(16),
        ],
        decoration: InputDecoration(
          hintText: 'Valor medido',
          isDense: true,
          errorText:
              result?.value != null &&
                  pmocParseMeasurement(result?.value) == null
              ? 'Digite só o número, como 12,5'
              : null,
        ),
        onChanged: fill,
      ),
      PmocProcedureFieldType.text => TextFormField(
        key: const ValueKey('anotacao'),
        enabled: enabled,
        initialValue: result?.value is String ? result!.value! as String : null,
        maxLength: 500,
        minLines: 1,
        maxLines: 4,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(
          hintText: 'Descreva o que encontrou',
          isDense: true,
        ),
        onChanged: fill,
      ),
      PmocProcedureFieldType.select => Wrap(
        spacing: OrbitSpacing.sm,
        runSpacing: OrbitSpacing.xs,
        children: [
          for (final opcao in field.options)
            ChoiceChip(
              label: Text(opcao),
              selected: result?.value == opcao,
              onSelected: enabled
                  ? (marcado) => fill(marcado ? opcao : null)
                  : null,
            ),
        ],
      ),
      PmocProcedureFieldType.check => const SizedBox.shrink(),
    };

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: OrbitSpacing.ms),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text.rich(
            TextSpan(
              text: label,
              children: [
                if (!field.required)
                  TextSpan(
                    text: '  opcional',
                    style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                  ),
              ],
            ),
            style: OrbitType.body.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          if (!excecao) entrada,
          const SizedBox(height: OrbitSpacing.xs),
          Wrap(
            spacing: OrbitSpacing.sm,
            children: [
              for (final opcao in const [
                PmocProcedureStatus.notPerformed,
                PmocProcedureStatus.notApplicable,
              ])
                FilterChip(
                  label: Text(pmocProcedureShortLabel(opcao)),
                  tooltip: opcao.label,
                  selected: status == opcao,
                  showCheckmark: false,
                  visualDensity: VisualDensity.compact,
                  onSelected: enabled
                      ? (marcado) => onChange!(
                          marcado
                              ? PmocProcedureResult(
                                  opcao,
                                  reason: excecao ? result?.reason : null,
                                )
                              : null,
                        )
                      : null,
                ),
            ],
          ),
          if (excecao) ...[
            const SizedBox(height: OrbitSpacing.sm),
            _Justification(status: status, result: result, onChange: onChange),
          ],
        ],
      ),
    );
  }
}
