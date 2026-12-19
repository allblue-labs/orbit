/// Propostas e contratação na área profissional do app (CN-05).
///
/// A empresa compõe o rascunho, vê os totais calculados pelo servidor,
/// envia, retira e emite novas versões. Contratada, vê o contato liberado,
/// agenda, conclui e converte em cliente, orçamento e OS do Orbit — sob
/// pedido e sem lançamento financeiro definitivo.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/providers.dart';
import '../../../../core/contracts/connect_proposal_contracts.dart';
import '../../../../core/presentation/orbit_format.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../../authentication/domain/session.dart';
import '../../../owner/presentation/owner_controls.dart' show ownerError;
import '../../data/connect_proposal_repository.dart';

bool _can(WidgetRef ref, String permission) {
  final auth = ref.watch(authControllerProvider);
  return auth is AuthAuthenticated && auth.session.hasPermission(permission);
}

/// Bloco "Propostas" no detalhe da oportunidade.
class CompanyProposalsSection extends ConsumerStatefulWidget {
  const CompanyProposalsSection({
    required this.opportunityId,
    required this.opportunityOpen,
    super.key,
  });
  final String opportunityId;
  final bool opportunityOpen;

  @override
  ConsumerState<CompanyProposalsSection> createState() =>
      _CompanyProposalsSectionState();
}

class _CompanyProposalsSectionState
    extends ConsumerState<CompanyProposalsSection> {
  bool _busy = false;

  void _refresh() => ref
    ..invalidate(companyProposalsProvider(widget.opportunityId))
    ..invalidate(companyContractsProvider(widget.opportunityId));

  Future<void> _run(Future<void> Function() work, String done) async {
    setState(() => _busy = true);
    try {
      await work();
      _refresh();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
    } on Object catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _compose(ConnectProposal draft) async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => CompanyProposalComposerScreen(proposal: draft),
      ),
    );
    _refresh();
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final proposals = ref.watch(companyProposalsProvider(widget.opportunityId));
    final contracts =
        ref.watch(companyContractsProvider(widget.opportunityId)).valueOrNull ??
        const <ConnectContract>[];
    final canPropose = _can(ref, 'connect.proposal.manage');
    // Etapa desligada no servidor (404) ou sem acesso: o bloco não aparece.
    if (proposals.hasError && !proposals.hasValue) {
      return const SizedBox.shrink();
    }
    final items = proposals.valueOrNull ?? const <ConnectProposal>[];
    final draft = items.where((p) => p.status == ProposalStatus.draft);
    final sent = items.where((p) => p.status != ProposalStatus.draft).toList();
    final contract = contracts.firstOrNull;
    return Column(
      key: const Key('company-proposals'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'Propostas',
          style: OrbitType.itemTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        if (contract != null) ...[
          CompanyContractCard(contract: contract, onChanged: _refresh),
          const SizedBox(height: OrbitSpacing.sm),
        ],
        if (draft.isNotEmpty && canPropose)
          Material(
            color: palette.surface,
            shape: RoundedRectangleBorder(
              borderRadius: OrbitRadius.card,
              side: BorderSide(color: palette.accent),
            ),
            child: ListTile(
              key: const Key('proposal-draft'),
              leading: Icon(Icons.edit_document, color: palette.accent),
              title: Text('Rascunho · versão ${draft.first.version}'),
              subtitle: Text(
                draft.first.sendIssues.isEmpty
                    ? 'Pronto para enviar · ${formatBrl(draft.first.totals.total)}'
                    : draft.first.sendIssues.first.message,
              ),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _compose(draft.first),
            ),
          )
        else if (canPropose && widget.opportunityOpen && contract == null)
          OutlinedButton.icon(
            key: const Key('proposal-create'),
            onPressed: _busy
                ? null
                : () async {
                    setState(() => _busy = true);
                    try {
                      final created = await ref
                          .read(companyProposalRepositoryProvider)
                          .createDraft(
                            widget.opportunityId,
                            fromLatest: sent.isNotEmpty,
                          );
                      if (mounted) await _compose(created);
                    } on Object catch (error) {
                      if (!context.mounted) return;
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text(ownerError(error))),
                      );
                    } finally {
                      if (mounted) setState(() => _busy = false);
                    }
                  },
            icon: const Icon(Icons.request_quote_outlined),
            label: Text(sent.isEmpty ? 'Criar proposta' : 'Nova versão'),
          ),
        for (final proposal in sent)
          Padding(
            padding: const EdgeInsets.only(top: OrbitSpacing.sm),
            child: Container(
              padding: const EdgeInsets.all(OrbitSpacing.ms),
              decoration: BoxDecoration(
                color: palette.surface,
                border: Border.all(
                  color: proposal.current
                      ? palette.borderStrong
                      : palette.border,
                ),
                borderRadius: OrbitRadius.card,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Versão ${proposal.version} · ${proposal.statusLabel}',
                          style: OrbitType.itemTitle.copyWith(
                            color: palette.ink,
                          ),
                        ),
                      ),
                      Text(
                        formatBrl(proposal.totals.total),
                        style: OrbitType.itemTitle.copyWith(color: palette.ink),
                      ),
                    ],
                  ),
                  Text(
                    [
                      proposal.kindLabel,
                      if (proposal.validUntil != null)
                        'válida até ${OrbitFormat.dateHourOf(proposal.validUntil)}',
                    ].join(' · '),
                    style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                  ),
                  if (proposal.adjustmentRequestedAt != null && proposal.live)
                    Padding(
                      padding: const EdgeInsets.only(top: OrbitSpacing.xs),
                      child: Text(
                        'O consumidor pediu ajustes pela conversa. Responda com uma nova versão.',
                        style: OrbitType.caption.copyWith(
                          color: palette.warning,
                        ),
                      ),
                    ),
                  if (proposal.declineReason != null)
                    Padding(
                      padding: const EdgeInsets.only(top: OrbitSpacing.xs),
                      child: Text(
                        proposal.declineReason == 'ANOTHER_PROPOSAL_ACCEPTED'
                            ? 'O consumidor contratou outra proposta.'
                            : 'O consumidor recusou esta versão.',
                        style: OrbitType.caption.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                    ),
                  if (canPropose && proposal.live)
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        key: Key('proposal-withdraw-${proposal.version}'),
                        onPressed: _busy
                            ? null
                            : () => _run(
                                () => ref
                                    .read(companyProposalRepositoryProvider)
                                    .withdraw(proposal.id),
                                'Proposta retirada. O consumidor foi avisado.',
                              ),
                        icon: const Icon(Icons.undo),
                        label: const Text('Retirar'),
                      ),
                    ),
                ],
              ),
            ),
          ),
        if (items.isEmpty && contract == null && proposals.hasValue)
          Padding(
            padding: const EdgeInsets.only(top: OrbitSpacing.xs),
            child: Text(
              'Componha itens, condições e validade; o Orbit calcula os '
              'totais e o consumidor recebe pelo app.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          ),
      ],
    );
  }
}

class _ItemDraft {
  _ItemDraft({
    this.kind = 'SERVICE',
    String description = '',
    String unit = 'UN',
    String quantity = '1',
    String unitPrice = '',
  }) : description = TextEditingController(text: description),
       unit = TextEditingController(text: unit),
       quantity = TextEditingController(text: quantity),
       unitPrice = TextEditingController(text: unitPrice);

  String kind;
  final TextEditingController description;
  final TextEditingController unit;
  final TextEditingController quantity;
  final TextEditingController unitPrice;

  void dispose() {
    description.dispose();
    unit.dispose();
    quantity.dispose();
    unitPrice.dispose();
  }

  Map<String, Object?> toJson() => {
    'kind': kind,
    'description': description.text.trim(),
    'unit': unit.text.trim().isEmpty ? 'UN' : unit.text.trim(),
    'quantity': quantity.text.trim().replaceAll(',', '.'),
    'unitPrice': unitPrice.text.trim().replaceAll(',', '.'),
  };
}

/// Composição do rascunho com pré-visualização do servidor.
class CompanyProposalComposerScreen extends ConsumerStatefulWidget {
  const CompanyProposalComposerScreen({required this.proposal, super.key});
  final ConnectProposal proposal;

  @override
  ConsumerState<CompanyProposalComposerScreen> createState() =>
      _CompanyProposalComposerScreenState();
}

class _CompanyProposalComposerScreenState
    extends ConsumerState<CompanyProposalComposerScreen> {
  late String _kind = widget.proposal.kind;
  late final _title = TextEditingController(text: widget.proposal.title);
  late final _summary = TextEditingController(text: widget.proposal.summary);
  late final _discount = TextEditingController(
    text: widget.proposal.totals.discount == '0.00'
        ? ''
        : widget.proposal.totals.discount,
  );
  late final _payment = TextEditingController(
    text: widget.proposal.paymentTerms,
  );
  late final _availability = TextEditingController(
    text: widget.proposal.availabilityNote,
  );
  late final _warranty = TextEditingController(
    text: widget.proposal.warrantyDays?.toString() ?? '',
  );
  late final _notes = TextEditingController(text: widget.proposal.notes);
  late final _limitations = TextEditingController(
    text: widget.proposal.limitations,
  );
  late final Set<String> _methods = {...widget.proposal.paymentMethods};
  late bool _materials = widget.proposal.materialsIncluded;
  late int _validityDays = 7;
  late final List<_ItemDraft> _items = [
    for (final item in widget.proposal.items)
      _ItemDraft(
        kind: item.kind,
        description: item.description,
        unit: item.unit,
        quantity: formatQuantity(item.quantity).replaceAll(',', '.'),
        unitPrice: item.unitPrice,
      ),
  ];
  late int _rowVersion = widget.proposal.rowVersion;
  ProposalPreview? _preview;
  Timer? _debounce;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (_items.isEmpty) _items.add(_ItemDraft());
    WidgetsBinding.instance.addPostFrameCallback((_) => _schedulePreview());
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final controller in [
      _title,
      _summary,
      _discount,
      _payment,
      _availability,
      _warranty,
      _notes,
      _limitations,
    ]) {
      controller.dispose();
    }
    for (final item in _items) {
      item.dispose();
    }
    super.dispose();
  }

  String? _text(TextEditingController controller) =>
      controller.text.trim().isEmpty ? null : controller.text.trim();

  Map<String, Object?> _content() => {
    'kind': _kind,
    'title': _title.text.trim(),
    'summary': _text(_summary),
    'items': [for (final item in _items) item.toJson()],
    'discount': _text(_discount)?.replaceAll(',', '.'),
    'paymentTerms': _text(_payment),
    'paymentMethods': _methods.toList(),
    'validUntil': DateTime.now()
        .add(Duration(days: _validityDays))
        .toUtc()
        .toIso8601String(),
    'availabilityNote': _text(_availability),
    'warrantyDays': int.tryParse(_warranty.text.trim()),
    'materialsIncluded': _materials,
    'notes': _text(_notes),
    'limitations': _text(_limitations),
  };

  void _schedulePreview() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () async {
      try {
        final preview = await ref
            .read(companyProposalRepositoryProvider)
            .preview(_content());
        if (mounted) setState(() => _preview = preview);
      } on Object {
        // Pré-visualização é auxiliar; o envio confere de novo.
      }
    });
  }

  Future<bool> _save() async {
    final saved = await ref
        .read(companyProposalRepositoryProvider)
        .updateDraft(
          widget.proposal.id,
          expectedRowVersion: _rowVersion,
          content: _content(),
        );
    _rowVersion = saved.rowVersion;
    return true;
  }

  Future<void> _act({required bool send}) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _save();
      if (send) {
        await ref
            .read(companyProposalRepositoryProvider)
            .sendProposal(widget.proposal.id);
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            send
                ? 'Proposta enviada. O consumidor recebe o aviso no app.'
                : 'Rascunho salvo.',
          ),
        ),
      );
      if (send) Navigator.of(context).pop();
    } on Object catch (error) {
      if (mounted) setState(() => _error = ownerError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final preview = _preview;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(
        title: Text('Proposta · versão ${widget.proposal.version}'),
        actions: [
          IconButton(
            tooltip: 'Descartar rascunho',
            onPressed: _busy
                ? null
                : () async {
                    await ref
                        .read(companyProposalRepositoryProvider)
                        .deleteDraft(widget.proposal.id);
                    if (context.mounted) Navigator.of(context).pop();
                  },
            icon: const Icon(Icons.delete_outline),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.md,
          OrbitSpacing.md,
          OrbitSpacing.md,
          OrbitSpacing.xl3,
        ),
        children: [
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'SERVICE_QUOTE', label: Text('Orçamento')),
              ButtonSegment(
                value: 'TECHNICAL_VISIT',
                label: Text('Visita técnica'),
              ),
            ],
            selected: {_kind},
            onSelectionChanged: (value) {
              setState(() => _kind = value.first);
              _schedulePreview();
            },
          ),
          const SizedBox(height: OrbitSpacing.sm),
          TextField(
            key: const Key('composer-title'),
            controller: _title,
            maxLength: 120,
            decoration: const InputDecoration(labelText: 'Título'),
            onChanged: (_) => _schedulePreview(),
          ),
          TextField(
            controller: _summary,
            maxLines: 2,
            maxLength: 1000,
            decoration: const InputDecoration(labelText: 'Resumo'),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Text(
            'Itens',
            style: OrbitType.itemTitle.copyWith(color: palette.ink),
          ),
          for (final (index, item) in _items.indexed)
            Container(
              key: Key('composer-item-$index'),
              margin: const EdgeInsets.only(top: OrbitSpacing.sm),
              padding: const EdgeInsets.all(OrbitSpacing.sm),
              decoration: BoxDecoration(
                color: palette.surfaceMuted,
                borderRadius: OrbitRadius.card,
              ),
              child: Column(
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          initialValue: item.kind,
                          decoration: const InputDecoration(labelText: 'Tipo'),
                          items: [
                            for (final entry in proposalItemKinds.entries)
                              DropdownMenuItem(
                                value: entry.key,
                                child: Text(entry.value),
                              ),
                          ],
                          onChanged: (value) {
                            setState(() => item.kind = value ?? 'SERVICE');
                            _schedulePreview();
                          },
                        ),
                      ),
                      IconButton(
                        tooltip: 'Remover item',
                        onPressed: _items.length == 1
                            ? null
                            : () {
                                setState(
                                  () => _items.removeAt(index).dispose(),
                                );
                                _schedulePreview();
                              },
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  TextField(
                    key: Key('composer-item-$index-description'),
                    controller: item.description,
                    maxLength: 240,
                    decoration: const InputDecoration(labelText: 'Descrição'),
                    onChanged: (_) => _schedulePreview(),
                  ),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: Key('composer-item-$index-quantity'),
                          controller: item.quantity,
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                          ),
                          decoration: const InputDecoration(labelText: 'Qtd.'),
                          onChanged: (_) => _schedulePreview(),
                        ),
                      ),
                      const SizedBox(width: OrbitSpacing.sm),
                      SizedBox(
                        width: 64,
                        child: TextField(
                          controller: item.unit,
                          maxLength: 12,
                          decoration: const InputDecoration(
                            labelText: 'Un.',
                            counterText: '',
                          ),
                        ),
                      ),
                      const SizedBox(width: OrbitSpacing.sm),
                      Expanded(
                        flex: 2,
                        child: TextField(
                          key: Key('composer-item-$index-price'),
                          controller: item.unitPrice,
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                          ),
                          decoration: const InputDecoration(
                            labelText: 'Valor unitário (R\$)',
                          ),
                          onChanged: (_) => _schedulePreview(),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              key: const Key('composer-add-item'),
              onPressed: () {
                setState(() => _items.add(_ItemDraft()));
                _schedulePreview();
              },
              icon: const Icon(Icons.add),
              label: const Text('Adicionar item'),
            ),
          ),
          TextField(
            controller: _discount,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(
              labelText: 'Desconto geral (R\$)',
            ),
            onChanged: (_) => _schedulePreview(),
          ),
          TextField(
            key: const Key('composer-payment'),
            controller: _payment,
            maxLength: 500,
            decoration: const InputDecoration(
              labelText: 'Condições de pagamento',
            ),
          ),
          Wrap(
            spacing: OrbitSpacing.xs,
            children: [
              for (final entry in paymentMethodLabels.entries)
                FilterChip(
                  label: Text(entry.value),
                  selected: _methods.contains(entry.key),
                  onSelected: (on) => setState(
                    () => on
                        ? _methods.add(entry.key)
                        : _methods.remove(entry.key),
                  ),
                ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Text(
            'Validade',
            style: OrbitType.label.copyWith(color: palette.inkMuted),
          ),
          Wrap(
            spacing: OrbitSpacing.xs,
            children: [
              for (final days in const [3, 7, 15, 30])
                ChoiceChip(
                  label: Text('$days dias'),
                  selected: _validityDays == days,
                  onSelected: (_) {
                    setState(() => _validityDays = days);
                    _schedulePreview();
                  },
                ),
            ],
          ),
          TextField(
            controller: _availability,
            maxLength: 240,
            decoration: const InputDecoration(
              labelText: 'Disponibilidade (ex.: manhãs, a partir de segunda)',
            ),
          ),
          TextField(
            controller: _warranty,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'Garantia (dias)'),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _materials,
            onChanged: (value) => setState(() => _materials = value),
            title: const Text('Materiais inclusos'),
          ),
          TextField(
            controller: _notes,
            maxLines: 2,
            maxLength: 1000,
            decoration: const InputDecoration(labelText: 'Observações'),
          ),
          TextField(
            controller: _limitations,
            maxLines: 2,
            maxLength: 1000,
            decoration: const InputDecoration(labelText: 'Limitações'),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Container(
            key: const Key('composer-preview'),
            padding: const EdgeInsets.all(OrbitSpacing.ms),
            decoration: BoxDecoration(
              color: palette.surfaceMuted,
              borderRadius: OrbitRadius.card,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Pré-visualização (calculada pelo Orbit)',
                  style: OrbitType.label.copyWith(color: palette.inkMuted),
                ),
                if (preview != null) ...[
                  _Line('Subtotal', preview.totals.subtotal),
                  if (preview.totals.discount != '0.00')
                    _Line('Desconto', preview.totals.discount, negative: true),
                  if (preview.totals.feesTotal != '0.00')
                    _Line('Taxas', preview.totals.feesTotal),
                  _Line('Total', preview.totals.total, strong: true),
                  for (final issue in preview.issues.take(4))
                    Text(
                      '• ${issue.message}',
                      style: OrbitType.caption.copyWith(color: palette.warning),
                    ),
                ],
              ],
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.sm),
              child: Text(
                _error!,
                style: OrbitType.body.copyWith(color: palette.danger),
              ),
            ),
          const SizedBox(height: OrbitSpacing.md),
          FilledButton.icon(
            key: const Key('composer-send'),
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(52),
            ),
            onPressed: _busy || !(preview?.sendable ?? false)
                ? null
                : () => _act(send: true),
            icon: const Icon(Icons.send),
            label: const Text('Enviar ao consumidor'),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          OutlinedButton(
            onPressed: _busy ? null : () => _act(send: false),
            child: const Text('Salvar rascunho'),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Text(
            'Enviada, a versão não muda mais: ajustes viram uma nova versão.',
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
        ],
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line(
    this.label,
    this.value, {
    this.strong = false,
    this.negative = false,
  });
  final String label;
  final String value;
  final bool strong;
  final bool negative;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final style = (strong ? OrbitType.itemTitle : OrbitType.body).copyWith(
      color: palette.ink,
    );
    return Row(
      children: [
        Expanded(child: Text(label, style: style)),
        Text(
          '${negative ? '− ' : ''}${formatBrl(value)}',
          key: strong ? const Key('composer-total') : null,
          style: style,
        ),
      ],
    );
  }
}

/// Contratação vista pela empresa contratada.
class CompanyContractCard extends ConsumerStatefulWidget {
  const CompanyContractCard({
    required this.contract,
    required this.onChanged,
    super.key,
  });
  final ConnectContract contract;
  final VoidCallback onChanged;

  @override
  ConsumerState<CompanyContractCard> createState() =>
      _CompanyContractCardState();
}

class _CompanyContractCardState extends ConsumerState<CompanyContractCard> {
  bool _busy = false;
  bool _withOperation = true;

  Future<void> _run(Future<void> Function() work, String done) async {
    setState(() => _busy = true);
    try {
      await work();
      widget.onChanged();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
    } on Object catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _schedule() async {
    final now = DateTime.now();
    final day = await showDatePicker(
      context: context,
      firstDate: now,
      lastDate: now.add(const Duration(days: 120)),
      initialDate: now.add(const Duration(days: 1)),
    );
    if (day == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: const TimeOfDay(hour: 9, minute: 0),
    );
    if (time == null) return;
    final when = DateTime(day.year, day.month, day.day, time.hour, time.minute);
    await _run(
      () => ref
          .read(companyProposalRepositoryProvider)
          .stage(widget.contract.id, action: 'SCHEDULE', scheduledFor: when),
      'Atendimento agendado. O consumidor foi avisado.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final contract = widget.contract;
    final contact = contract.contact;
    final canManage = _can(ref, 'connect.proposal.manage');
    final canConvert = _can(ref, 'connect.contract.convert');
    // Material (não Container decorado): o SwitchListTile de dentro pinta
    // tinta e fundo no Material mais próximo.
    return Material(
      key: const Key('company-contract'),
      color: palette.successSoft,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: palette.success),
      ),
      child: Padding(
        padding: const EdgeInsets.all(OrbitSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.verified_outlined, color: palette.success),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  child: Text(
                    'Contratado · versão ${contract.proposalVersion}',
                    style: OrbitType.itemTitle.copyWith(color: palette.ink),
                  ),
                ),
                Text(
                  formatBrl(contract.total),
                  style: OrbitType.itemTitle.copyWith(color: palette.ink),
                ),
              ],
            ),
            Text(
              '${contract.stageLabel} · aceito ${OrbitFormat.dateHourOf(contract.acceptedAt)}',
              style: OrbitType.caption.copyWith(color: palette.inkMuted),
            ),
            if (contact != null && !contact.redacted) ...[
              const SizedBox(height: OrbitSpacing.sm),
              Text(
                contact.fullName ?? '',
                style: OrbitType.body.copyWith(color: palette.ink),
              ),
              Text(
                [contact.phone, contact.email].whereType<String>().join(' · '),
                style: OrbitType.body.copyWith(color: palette.inkMuted),
              ),
              Text(
                contact.addressLine,
                style: OrbitType.body.copyWith(color: palette.inkMuted),
              ),
            ],
            if (contract.scheduledFor != null)
              Padding(
                padding: const EdgeInsets.only(top: OrbitSpacing.xs),
                child: Text(
                  'Agendado para ${OrbitFormat.dateHourOf(contract.scheduledFor)}',
                  style: OrbitType.body.copyWith(color: palette.ink),
                ),
              ),
            if (canManage && contract.active)
              Wrap(
                spacing: OrbitSpacing.xs,
                children: [
                  TextButton.icon(
                    onPressed: _busy ? null : _schedule,
                    icon: const Icon(Icons.event),
                    label: const Text('Agendar'),
                  ),
                  TextButton.icon(
                    onPressed: _busy
                        ? null
                        : () => _run(
                            () => ref
                                .read(companyProposalRepositoryProvider)
                                .stage(contract.id, action: 'COMPLETE'),
                            'Atendimento concluído.',
                          ),
                    icon: const Icon(Icons.task_alt),
                    label: const Text('Concluir'),
                  ),
                ],
              ),
            const Divider(),
            if (contract.converted)
              Text(
                [
                  'Registrado no Orbit',
                  if (contract.erpCustomerReused) 'cliente já cadastrado',
                  'orçamento aprovado',
                  if (contract.erpOperationId != null) 'OS criada',
                ].join(' · '),
                key: const Key('contract-erp-done'),
                style: OrbitType.body.copyWith(color: palette.ink),
              )
            else if (canConvert && contract.active) ...[
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _withOperation,
                onChanged: (value) => setState(() => _withOperation = value),
                title: const Text('Criar também a ordem de serviço'),
              ),
              FilledButton.icon(
                key: const Key('contract-convert'),
                onPressed: _busy
                    ? null
                    : () => _run(
                        () => ref
                            .read(companyProposalRepositoryProvider)
                            .convert(
                              contract.id,
                              createOperation: _withOperation,
                            ),
                        'Registrado no Orbit: cliente e orçamento aprovado.',
                      ),
                icon: const Icon(Icons.account_tree_outlined),
                label: const Text('Converter em cliente e orçamento'),
              ),
              Text(
                'Reaproveita o cliente com o mesmo e-mail ou telefone. Nenhuma '
                'cobrança ou pagamento é criado.',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
