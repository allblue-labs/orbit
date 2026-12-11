/// O checklist do atendimento.
///
/// Os itens, o progresso e a obrigatoriedade vêm do servidor. Ao avançar, o
/// checklist é **concluído**, e o servidor recusa a conclusão com item
/// obrigatório em branco. Por isso a mesma regra roda aqui antes do envio
/// ([missingRequiredItems]): o técnico vê o que falta na hora, no próprio
/// campo, em vez de um "Não sincronizou" depois.
///
/// Cada tipo tem o seu campo: sim/não vira caixa de marcar, escolha vira
/// opções tocáveis (nunca texto livre — a resposta precisa ser uma das
/// opções), número e texto viram campo de digitação.
///
/// Foto **não** é item de checklist: é evidência, registrada na etapa de
/// Evidências. Um item de foto vindo de checklist antigo não é exibido nem
/// conta para o que falta.
///
/// A identidade de cada item é o ID do backend, nunca o rótulo ou a posição:
/// dois itens podem se chamar igual, e a ordem pode mudar.
library;

import 'package:flutter/material.dart';

import '../../../../core/contracts/field_operation_contracts.dart';
import '../../../../core/design/orbit_primitives.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../../../core/widgets/section_states.dart';

typedef ChecklistAnswer =
    void Function(String checklistId, String itemId, Object? answer);

/// A mesma noção de "em branco" do servidor (`null`, texto vazio, lista
/// vazia), mais texto só com espaços — que o técnico não vê como resposta.
bool isBlankAnswer(Object? value) =>
    value == null ||
    (value is String && value.trim().isEmpty) ||
    (value is List && value.isEmpty);

/// Foto é evidência, com etapa própria — nunca item de checklist.
bool isChecklistPhoto(FieldOperationChecklistItemContract item) =>
    item.type.toUpperCase() == 'PHOTO';

/// Os itens que o checklist mostra: todos, menos foto.
List<FieldOperationChecklistItemContract> visibleChecklistItems(
  FieldOperationChecklistContract checklist,
) => [
  for (final item in checklist.items)
    if (!isChecklistPhoto(item)) item,
];

/// Os itens obrigatórios ainda sem resposta, na ordem do checklist.
List<FieldOperationChecklistItemContract> missingRequiredItems(
  FieldOperationChecklistContract checklist,
  Map<String, dynamic> answers,
) => [
  for (final item in visibleChecklistItems(checklist))
    if (item.required && isBlankAnswer(answers[item.id])) item,
];

class ExecutionChecklist extends StatefulWidget {
  const ExecutionChecklist({
    super.key,
    required this.checklists,
    required this.enabled,
    required this.onAnswer,
    this.onConfirm,
    this.onSave,
    this.pendingIds = const {},
    this.optional = false,
    this.footer,
  });

  final List<FieldOperationChecklistContract> checklists;

  /// `false` quando o servidor não publica `UPDATE_CHECKLIST` ou há comando
  /// em voo.
  final bool enabled;
  final ChecklistAnswer onAnswer;
  final ValueChanged<String>? onConfirm;
  final Future<bool> Function(String, Map<String, dynamic>)? onSave;
  final Set<String> pendingIds;
  final bool optional;
  final Widget? footer;
  @override
  State<ExecutionChecklist> createState() => ExecutionChecklistState();
}

class ExecutionChecklistState extends State<ExecutionChecklist> {
  final Map<String, Map<String, dynamic>> _drafts = {};
  final Set<String> _included = {};
  bool _saving = false;
  String? _error;

  /// Depois de uma tentativa de avançar com obrigatório em branco, os campos
  /// que faltam ficam destacados até serem respondidos.
  bool _showMissing = false;
  Map<String, dynamic> _answers(FieldOperationChecklistContract checklist) =>
      _drafts.putIfAbsent(checklist.id, () => checklist.defaultAnswers);

  Future<bool> saveDraft() async {
    if (_saving) return false;
    final pending = widget.checklists
        .where(
          (item) =>
              item.status == 'IN_PROGRESS' &&
              !widget.pendingIds.contains(item.id) &&
              (!widget.optional || _included.contains(item.id)),
        )
        .toList();
    if (pending.isEmpty) return true;
    if (!widget.enabled) return false;
    final drafts = {
      for (final item in pending)
        item.id: Map<String, dynamic>.of(_answers(item)),
    };
    if (widget.onSave != null) {
      final missing = [
        for (final checklist in pending)
          ...missingRequiredItems(checklist, drafts[checklist.id]!),
      ];
      if (missing.isNotEmpty) {
        setState(() {
          _showMissing = true;
          _error = missing.length == 1
              ? 'Responda o item obrigatório antes de avançar: ${missing.single.label}.'
              : 'Responda os ${missing.length} itens obrigatórios antes de avançar: '
                    '${missing.map((item) => item.label).join(', ')}.';
        });
        return false;
      }
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      for (final item in pending) {
        final saved = widget.onSave != null
            ? await widget.onSave!(item.id, drafts[item.id]!)
            : widget.onConfirm != null;
        if (widget.onSave == null && saved) {
          widget.onConfirm!(item.id);
        }
        if (!saved) {
          if (mounted) {
            setState(
              () => _error =
                  'Não foi possível salvar o checklist. Confira o aviso e tente avançar novamente.',
            );
          }
          return false;
        }
      }
      return true;
    } on Object {
      if (mounted) {
        setState(
          () => _error =
              'Não foi possível salvar o checklist. Tente avançar novamente.',
        );
      }
      return false;
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Obrigatórios em branco nos checklists ainda em andamento.
  List<FieldOperationChecklistItemContract> pendingMissing(
    List<FieldOperationChecklistContract> checklists,
  ) => [
    for (final checklist in checklists)
      if (checklist.status == 'IN_PROGRESS' &&
          (!widget.optional || _included.contains(checklist.id)))
        ...missingRequiredItems(checklist, _answers(checklist)),
  ];

  @override
  void didUpdateWidget(ExecutionChecklist oldWidget) {
    super.didUpdateWidget(oldWidget);
    for (final checklist in widget.checklists) {
      final previous = oldWidget.checklists
          .where((item) => item.id == checklist.id)
          .firstOrNull;
      if (checklist.status != 'IN_PROGRESS' ||
          previous?.version != checklist.version) {
        _drafts.remove(checklist.id);
      }
    }
  }

  /// Com serviço secundário, os checklists do primário vêm antes e cada um
  /// diz a que serviço pertence; sem ele, nada muda na tela.
  bool get _hasSecondary => widget.checklists.any((item) => item.isSecondary);

  List<FieldOperationChecklistContract> get _ordered => [
    ...widget.checklists.where((item) => !item.isSecondary),
    ...widget.checklists.where((item) => item.isSecondary),
  ];

  String _title(FieldOperationChecklistContract checklist) {
    if (!_hasSecondary) return checklist.name;
    final service = checklist.isSecondary
        ? 'Serviço secundário'
        : 'Serviço primário';
    return '$service · ${checklist.name}';
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        if (_error != null)
          Padding(
            padding: const EdgeInsets.all(OrbitSpacing.gutter),
            child: Text(_error!, style: TextStyle(color: context.orbit.danger)),
          ),
        if (_saving) const LinearProgressIndicator(),
        for (final checklist in _ordered)
          _section(
            checklist,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                /// Contagem é leitura, não autorização.
                Text(
                  '${widget.onSave == null ? visibleChecklistItems(checklist).where((item) => item.isAnswered).length : visibleChecklistItems(checklist).where((item) => _answers(checklist)[item.id] != null).length}'
                  ' de ${visibleChecklistItems(checklist).length} itens',
                  style: const TextStyle(
                    fontSize: 12,
                    color: OrbitColors.textSecondary,
                  ),
                ),
                const SizedBox(height: OrbitSpacing.sm),
                for (final entry in _items(checklist))
                  if (entry is String)
                    Padding(
                      padding: const EdgeInsets.only(top: OrbitSpacing.md),
                      child: Text(
                        entry,
                        style: Theme.of(context).textTheme.titleSmall,
                      ),
                    )
                  else if (entry
                      case final FieldOperationChecklistItemContract item)
                    _ChecklistTile(
                      missing:
                          _showMissing &&
                          widget.onSave != null &&
                          checklist.status == 'IN_PROGRESS' &&
                          item.required &&
                          isBlankAnswer(_answers(checklist)[item.id]),
                      key: ValueKey(
                        '${checklist.id}:${checklist.version}:${item.id}',
                      ),
                      item: item,
                      enabled:
                          widget.enabled &&
                          !_saving &&
                          checklist.status == 'IN_PROGRESS' &&
                          !widget.pendingIds.contains(checklist.id),
                      currentAnswer: widget.onSave == null
                          ? item.answer
                          : _answers(checklist)[item.id],
                      onChanged: (answer) {
                        if (widget.onSave != null) {
                          setState(() {
                            if (widget.optional) _included.add(checklist.id);
                            _answers(checklist)[item.id] = answer;
                            if (_showMissing &&
                                pendingMissing(widget.checklists).isEmpty) {
                              _showMissing = false;
                              _error = null;
                            }
                          });
                        } else {
                          widget.onAnswer(checklist.id, item.id, answer);
                        }
                      },
                    ),
                if ((widget.onSave != null || widget.onConfirm != null) &&
                    checklist.status == 'IN_PROGRESS') ...[
                  const SizedBox(height: OrbitSpacing.sm),
                  const Text(
                    'Os itens de marcar vêm marcados: desmarque o que não foi realizado. '
                    'Os itens com * são obrigatórios. Suas respostas serão salvas ao avançar.',
                  ),
                ],
                if (widget.optional &&
                    !_included.contains(checklist.id) &&
                    checklist.status == 'IN_PROGRESS' &&
                    !widget.pendingIds.contains(checklist.id))
                  TextButton(
                    onPressed: widget.enabled && !_saving
                        ? () => setState(() => _included.add(checklist.id))
                        : null,
                    child: const Text('Usar estas respostas'),
                  ),
                if (widget.optional &&
                    _included.contains(checklist.id) &&
                    checklist.status == 'IN_PROGRESS' &&
                    !widget.pendingIds.contains(checklist.id))
                  TextButton(
                    onPressed: widget.enabled && !_saving
                        ? () => setState(() {
                            _included.remove(checklist.id);
                            _error = null;
                          })
                        : null,
                    child: const Text('Não preencher agora'),
                  ),
              ],
            ),
          ),
        if (widget.footer case final footer?) footer,
      ],
    );
  }

  Iterable<Object> _items(FieldOperationChecklistContract checklist) sync* {
    final items = visibleChecklistItems(checklist);
    if (!widget.optional || !items.any((item) => item.additional)) {
      yield* items;
      return;
    }
    if (items.any((item) => !item.additional)) {
      yield 'Itens do modelo';
      yield* items.where((item) => !item.additional);
    }
    yield 'Itens adicionados ao atendimento';
    yield* items.where((item) => item.additional);
  }

  Widget _section(
    FieldOperationChecklistContract checklist, {
    required Widget child,
  }) {
    if (!widget.optional) {
      return SectionBlock(title: _title(checklist), child: child);
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
      child: OrbitCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.fact_check_outlined, color: context.orbit.accent),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  child: Text(
                    _title(checklist),
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ),
              ],
            ),
            const SizedBox(height: OrbitSpacing.sm),
            child,
          ],
        ),
      ),
    );
  }
}

class _ChecklistTile extends StatelessWidget {
  const _ChecklistTile({
    super.key,
    required this.item,
    required this.enabled,
    required this.onChanged,
    required this.currentAnswer,
    this.missing = false,
  });

  final FieldOperationChecklistItemContract item;
  final Object? currentAnswer;
  final bool enabled;
  final ValueChanged<Object?> onChanged;

  /// Obrigatório em branco depois de uma tentativa de avançar.
  final bool missing;

  String get _label => item.required ? '${item.label} *' : item.label;

  @override
  Widget build(BuildContext context) {
    if (item.type.toUpperCase() == 'SELECT') return _choice(context);
    if (!item.isCheck) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: TextFormField(
          key: ValueKey(item.id),
          initialValue: currentAnswer?.toString(),
          keyboardType: item.type == 'NUMBER'
              ? const TextInputType.numberWithOptions(
                  decimal: true,
                  signed: true,
                )
              : TextInputType.text,
          enabled: enabled,
          decoration: InputDecoration(
            labelText: _label,
            errorText: missing ? 'Obrigatório' : null,
          ),
          onChanged: (value) => onChanged(
            item.type == 'NUMBER'
                ? num.tryParse(value.replaceAll(',', '.'))
                : value,
          ),
        ),
      );
    }
    final checked = currentAnswer == true || currentAnswer == null;

    /// O leitor de tela anuncia o item e o estado como **um** nó:
    /// "Filtro limpo, obrigatório, marcado". Sem `container` e sem excluir a
    /// semântica interna, o rótulo e o estado do `Checkbox` viram nós
    /// separados e a leitura sai partida.
    return Semantics(
      container: true,
      checked: checked,
      enabled: enabled,
      onTap: enabled ? () => onChanged(!checked) : null,
      label: '${item.label}${item.required ? ', obrigatório' : ''}',
      excludeSemantics: true,
      child: InkWell(
        onTap: enabled ? () => onChanged(!checked) : null,
        borderRadius: OrbitRadius.field,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              /// Alvo grande: em campo o toque é com luva.
              SizedBox(
                width: 48,
                height: 48,
                child: Checkbox(
                  value: checked,
                  onChanged: enabled
                      ? (value) => onChanged(value ?? false)
                      : null,
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Text(
                    item.required ? '${item.label} *' : item.label,
                    style: const TextStyle(
                      fontSize: 14,
                      color: OrbitColors.textPrimary,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Escolha: as opções do roteiro, tocáveis. Tocar de novo na escolhida
  /// limpa a resposta — o técnico pode voltar atrás.
  Widget _choice(BuildContext context) {
    final orbit = context.orbit;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            _label,
            style: const TextStyle(
              fontSize: 14,
              color: OrbitColors.textPrimary,
            ),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: OrbitSpacing.sm,
            runSpacing: OrbitSpacing.sm,
            children: [
              for (final option in item.options)
                ChoiceChip(
                  key: ValueKey('${item.id}:$option'),
                  label: Text(option),
                  selected: currentAnswer == option,
                  onSelected: enabled
                      ? (selected) => onChanged(selected ? option : null)
                      : null,
                ),
            ],
          ),
          if (missing)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                'Escolha uma opção',
                style: TextStyle(fontSize: 12, color: orbit.danger),
              ),
            ),
        ],
      ),
    );
  }
}
