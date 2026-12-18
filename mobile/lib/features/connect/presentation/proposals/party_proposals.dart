/// Propostas e contratação no app público (CN-05).
///
/// O consumidor recebe, consulta e negocia como visitante: vê a versão
/// vigente de cada empresa, o histórico, pede ajuste pela conversa ou
/// recusa. Contratar exige conta (código por e-mail) e confirmação
/// explícita de proposta, empresa, valor, condições e do envio do contato.
/// Depois, acompanha o atendimento pela contratação.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/contracts/connect_proposal_contracts.dart';
import '../../../../core/contracts/party_contracts.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/presentation/orbit_format.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/connect_availability.dart';
import '../../application/party_controller.dart';
import '../../data/connect_conversation_repository.dart';
import '../../data/connect_proposal_repository.dart';
import '../../data/connect_request_repository.dart' show newIdempotencyKey;
import '../connect_shell.dart';
import '../connect_tabs.dart' show ConnectAccountSheet;

/// Propostas ligadas no servidor?
bool connectProposalsOn(WidgetRef ref) {
  final availability = ref.watch(connectAvailabilityProvider);
  return availability is ConnectEnabled && availability.config.proposals;
}

Future<void> openPartyProposal(
  BuildContext context,
  WidgetRef ref,
  String proposalId,
) async {
  await Navigator.of(context, rootNavigator: true).push<void>(
    MaterialPageRoute(
      builder: (_) =>
          ConnectThemeScope(child: PartyProposalScreen(id: proposalId)),
    ),
  );
  ref
    ..invalidate(partyProposalsProvider)
    ..invalidate(partyContractsProvider)
    ..invalidate(partyConversationsProvider);
}

/// Bloco "Propostas" (aba Pedidos ou detalhe da solicitação): a versão
/// vigente de cada empresa e a contratação, se houver.
class PartyProposalList extends ConsumerWidget {
  const PartyProposalList({this.requestId, super.key});
  final String? requestId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!connectProposalsOn(ref)) return const SizedBox.shrink();
    final palette = context.orbit;
    final proposals =
        ref.watch(partyProposalsProvider(requestId)).valueOrNull ?? const [];
    final contracts =
        ref.watch(partyContractsProvider(requestId)).valueOrNull ?? const [];
    final current = [
      for (final proposal in proposals)
        if (proposal.current) proposal,
    ];
    if (current.isEmpty && contracts.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final contract in contracts)
          Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
            child: PartyContractCard(contract: contract),
          ),
        if (current.isNotEmpty) ...[
          Text(
            current.length == 1 ? 'Proposta' : 'Propostas',
            style: OrbitType.sectionTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          for (final proposal in current)
            Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
              child: _ProposalTile(
                proposal: proposal,
                showRequest: requestId == null,
                onTap: () => openPartyProposal(context, ref, proposal.id),
              ),
            ),
        ],
        const SizedBox(height: OrbitSpacing.sm),
      ],
    );
  }
}

class _ProposalTile extends StatelessWidget {
  const _ProposalTile({
    required this.proposal,
    required this.onTap,
    required this.showRequest,
  });
  final ConnectProposal proposal;
  final VoidCallback onTap;
  final bool showRequest;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final highlight = proposal.acceptable;
    return Material(
      color: palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: highlight ? palette.accent : palette.border),
      ),
      child: InkWell(
        key: Key('proposal-tile-${proposal.id}'),
        borderRadius: OrbitRadius.card,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: Row(
            children: [
              Icon(Icons.request_quote_outlined, color: palette.accent),
              const SizedBox(width: OrbitSpacing.ms),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      proposal.companyLabel,
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                    Text(
                      [
                        if (showRequest) proposal.requestCode,
                        'Versão ${proposal.version}',
                        proposal.statusLabel,
                      ].join(' · '),
                      style: OrbitType.caption.copyWith(
                        color: palette.inkSubtle,
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                formatBrl(proposal.totals.total),
                style: OrbitType.itemTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(width: OrbitSpacing.xs),
              Icon(Icons.chevron_right, color: palette.inkSubtle),
            ],
          ),
        ),
      ),
    );
  }
}

/// Acompanhamento da contratação.
class PartyContractCard extends StatelessWidget {
  const PartyContractCard({required this.contract, super.key});
  final ConnectContract contract;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      key: Key('contract-${contract.id}'),
      padding: const EdgeInsets.all(OrbitSpacing.md),
      decoration: BoxDecoration(
        color: palette.successSoft,
        border: Border.all(color: palette.success),
        borderRadius: OrbitRadius.card,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.verified_outlined, color: palette.success),
              const SizedBox(width: OrbitSpacing.sm),
              Expanded(
                child: Text(
                  'Contratado · ${contract.companyLabel}',
                  style: OrbitType.itemTitle.copyWith(color: palette.ink),
                ),
              ),
              Text(
                formatBrl(contract.total),
                style: OrbitType.itemTitle.copyWith(color: palette.ink),
              ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            '${contract.stageLabel} · ${contract.proposalTitle} (versão ${contract.proposalVersion})',
            style: OrbitType.body.copyWith(color: palette.inkMuted),
          ),
          if (contract.scheduledFor != null)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.xs),
              child: Text(
                'Atendimento agendado para ${OrbitFormat.dateHourOf(contract.scheduledFor)}',
                style: OrbitType.body.copyWith(color: palette.ink),
              ),
            ),
          const SizedBox(height: OrbitSpacing.sm),
          for (final event in contract.events.reversed.take(4))
            Text(
              '${OrbitFormat.dateHourOf(event.createdAt)} · ${event.label}',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
        ],
      ),
    );
  }
}

/// Detalhe comercial de uma versão; abrir marca como visualizada.
class PartyProposalScreen extends ConsumerStatefulWidget {
  const PartyProposalScreen({required this.id, super.key});
  final String id;

  @override
  ConsumerState<PartyProposalScreen> createState() =>
      _PartyProposalScreenState();
}

class _PartyProposalScreenState extends ConsumerState<PartyProposalScreen> {
  late Future<ConnectProposal> _load = _fetch();
  late String _id = widget.id;

  Future<ConnectProposal> _fetch() =>
      ref.read(partyProposalRepositoryProvider).partyDetail(_id);

  void _open(String id) => setState(() {
    _id = id;
    _load = _fetch();
  });

  void _reload() => setState(() {
    _load = _fetch();
  });

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Proposta')),
      body: FutureBuilder<ConnectProposal>(
        future: _load,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            final error = snapshot.error;
            return _Message(
              text: error is OrbitException
                  ? error.publicMessage
                  : 'Não foi possível abrir a proposta.',
              onRetry: _reload,
            );
          }
          final proposal = snapshot.data;
          if (proposal == null) {
            return const Center(child: CircularProgressIndicator());
          }
          final versions =
              ref
                  .watch(partyProposalsProvider(proposal.requestId))
                  .valueOrNull ??
              const <ConnectProposal>[];
          final history = [
            for (final other in versions)
              if (other.opportunityId == proposal.opportunityId) other,
          ];
          return ListView(
            padding: const EdgeInsets.fromLTRB(
              OrbitSpacing.md,
              OrbitSpacing.md,
              OrbitSpacing.md,
              OrbitSpacing.xl2,
            ),
            children: [
              ProposalSummary(proposal: proposal),
              const SizedBox(height: OrbitSpacing.md),
              if (proposal.acceptable) ...[
                FilledButton.icon(
                  key: const Key('proposal-accept'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(52),
                  ),
                  onPressed: () async {
                    final done = await Navigator.of(context).push<bool>(
                      MaterialPageRoute(
                        builder: (_) => ConnectThemeScope(
                          child: ProposalAcceptScreen(proposal: proposal),
                        ),
                      ),
                    );
                    if (done == true) _reload();
                  },
                  icon: const Icon(Icons.handshake_outlined),
                  label: const Text('Contratar esta proposta'),
                ),
                const SizedBox(height: OrbitSpacing.sm),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        key: const Key('proposal-adjust'),
                        onPressed: () async {
                          final changed = await _adjust(context, proposal);
                          if (changed) _reload();
                        },
                        icon: const Icon(Icons.edit_note),
                        label: const Text('Pedir ajuste'),
                      ),
                    ),
                    const SizedBox(width: OrbitSpacing.sm),
                    Expanded(
                      child: OutlinedButton.icon(
                        key: const Key('proposal-decline'),
                        onPressed: () async {
                          final changed = await _decline(context, proposal);
                          if (changed) _reload();
                        },
                        icon: const Icon(Icons.close),
                        label: const Text('Recusar'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: OrbitSpacing.xs),
                Text(
                  'Pedir ajuste envia sua mensagem na conversa com a empresa, '
                  'que responde com uma nova versão.',
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
              ] else if (!proposal.current)
                _Notice(
                  text:
                      'Existe uma versão mais nova desta proposta. As anteriores '
                      'ficam no histórico só para consulta.',
                ),
              if (history.length > 1) ...[
                const SizedBox(height: OrbitSpacing.lg),
                Text(
                  'Versões',
                  style: OrbitType.sectionTitle.copyWith(color: palette.ink),
                ),
                const SizedBox(height: OrbitSpacing.sm),
                for (final version in history)
                  ListTile(
                    key: Key('proposal-version-${version.version}'),
                    contentPadding: EdgeInsets.zero,
                    selected: version.id == proposal.id,
                    title: Text(
                      'Versão ${version.version} · ${version.statusLabel}',
                    ),
                    subtitle: version.sentAt == null
                        ? null
                        : Text(
                            'Enviada ${OrbitFormat.dateHourOf(version.sentAt)}',
                          ),
                    trailing: Text(formatBrl(version.totals.total)),
                    onTap: version.id == proposal.id
                        ? null
                        : () => _open(version.id),
                  ),
              ],
              if (proposal.events.isNotEmpty) ...[
                const SizedBox(height: OrbitSpacing.lg),
                Text(
                  'Histórico',
                  style: OrbitType.sectionTitle.copyWith(color: palette.ink),
                ),
                const SizedBox(height: OrbitSpacing.xs),
                for (final event in proposal.events)
                  Text(
                    '${OrbitFormat.dateHourOf(event.createdAt)} · ${event.label}',
                    style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                  ),
              ],
            ],
          );
        },
      ),
    );
  }

  Future<bool> _adjust(BuildContext context, ConnectProposal proposal) async {
    final text = TextEditingController();
    final key = newIdempotencyKey();
    final sent = await showModalBottomSheet<bool>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => _ActionSheet(
        title: 'Pedir ajuste',
        hint: 'O que você gostaria de mudar na proposta?',
        action: 'Enviar pedido',
        field: TextField(
          key: const Key('proposal-adjust-text'),
          controller: text,
          maxLines: 4,
          maxLength: 1500,
          decoration: const InputDecoration(
            labelText: 'Sua mensagem para a empresa',
          ),
        ),
        run: () async {
          if (text.text.trim().isEmpty) {
            throw const OrbitException(
              kind: OrbitErrorKind.parse,
              publicMessage: 'Escreva o que precisa mudar.',
              code: 'CONNECT_MESSAGE_INVALID',
            );
          }
          await ref
              .read(partyProposalRepositoryProvider)
              .requestAdjustment(
                proposal.id,
                body: text.text,
                idempotencyKey: key,
              );
        },
      ),
    );
    text.dispose();
    return sent == true;
  }

  Future<bool> _decline(BuildContext context, ConnectProposal proposal) async {
    var reason = 'PRICE';
    final note = TextEditingController();
    final done = await showModalBottomSheet<bool>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => StatefulBuilder(
        builder: (context, setSheet) => _ActionSheet(
          title: 'Recusar proposta',
          hint:
              'A empresa vê apenas que a proposta foi recusada; o motivo ajuda '
              'você a organizar seus pedidos.',
          action: 'Recusar',
          danger: true,
          field: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              RadioGroup<String>(
                groupValue: reason,
                onChanged: (value) => setSheet(() => reason = value!),
                child: Column(
                  children: [
                    for (final entry in proposalDeclineReasons.entries)
                      RadioListTile<String>(
                        key: Key('decline-${entry.key}'),
                        contentPadding: EdgeInsets.zero,
                        value: entry.key,
                        title: Text(entry.value),
                      ),
                  ],
                ),
              ),
              TextField(
                controller: note,
                maxLength: 500,
                decoration: const InputDecoration(
                  labelText: 'Observação (opcional)',
                ),
              ),
            ],
          ),
          run: () => ref
              .read(partyProposalRepositoryProvider)
              .decline(proposal.id, reason: reason, note: note.text),
        ),
      ),
    );
    note.dispose();
    return done == true;
  }
}

/// Resumo comercial: empresa, itens, totais e condições.
class ProposalSummary extends StatelessWidget {
  const ProposalSummary({required this.proposal, super.key});
  final ConnectProposal proposal;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final lines = <(String, String)>[
      if (proposal.paymentTerms != null) ('Pagamento', proposal.paymentTerms!),
      if (proposal.paymentMethods.isNotEmpty)
        (
          'Formas',
          [
                for (final method in proposal.paymentMethods)
                  paymentMethodLabels[method] ?? method,
              ].join(', ') +
              (proposal.maxInstallments != null
                  ? ' · até ${proposal.maxInstallments}x'
                  : ''),
        ),
      if (proposal.validUntil != null)
        ('Válida até', OrbitFormat.dateHourOf(proposal.validUntil)),
      if (proposal.earliestStartDate != null)
        ('Início a partir de', _civil(proposal.earliestStartDate!)),
      if (proposal.availabilityNote != null)
        ('Disponibilidade', proposal.availabilityNote!),
      if (proposal.estimatedDuration != null)
        ('Duração estimada', proposal.estimatedDuration!),
      if (proposal.warrantyDays != null)
        (
          'Garantia',
          '${proposal.warrantyDays} dias'
              '${proposal.warrantyTerms != null ? ' · ${proposal.warrantyTerms}' : ''}',
        ),
      (
        'Materiais',
        '${proposal.materialsIncluded ? 'Inclusos' : 'Não inclusos'}'
            '${proposal.materialsNote != null ? ' · ${proposal.materialsNote}' : ''}',
      ),
      if (proposal.notes != null) ('Observações', proposal.notes!),
      if (proposal.limitations != null) ('Limitações', proposal.limitations!),
    ];
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.md),
      decoration: BoxDecoration(
        color: palette.surface,
        border: Border.all(color: palette.border),
        borderRadius: OrbitRadius.card,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            proposal.companyLabel,
            style: OrbitType.eyebrow.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            proposal.title,
            style: OrbitType.sectionTitle.copyWith(color: palette.ink),
          ),
          Text(
            '${proposal.kindLabel} · versão ${proposal.version} · ${proposal.statusLabel}',
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          if (proposal.summary != null) ...[
            const SizedBox(height: OrbitSpacing.sm),
            Text(
              proposal.summary!,
              style: OrbitType.body.copyWith(color: palette.inkMuted),
            ),
          ],
          const SizedBox(height: OrbitSpacing.md),
          for (final item in proposal.items)
            Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          item.description,
                          style: OrbitType.body.copyWith(color: palette.ink),
                        ),
                        Text(
                          '${formatQuantity(item.quantity)} ${item.unit} × ${formatBrl(item.unitPrice)}'
                          '${item.discount != '0.00' ? ' − ${formatBrl(item.discount)}' : ''}',
                          style: OrbitType.caption.copyWith(
                            color: palette.inkSubtle,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Text(
                    formatBrl(item.total),
                    style: OrbitType.body.copyWith(color: palette.ink),
                  ),
                ],
              ),
            ),
          Divider(color: palette.border),
          _TotalLine('Subtotal', proposal.totals.subtotal),
          if (proposal.totals.discount != '0.00')
            _TotalLine(
              proposal.discountReason == null
                  ? 'Desconto'
                  : 'Desconto (${proposal.discountReason})',
              proposal.totals.discount,
              negative: true,
            ),
          if (proposal.totals.feesTotal != '0.00')
            _TotalLine('Taxas', proposal.totals.feesTotal),
          _TotalLine('Total', proposal.totals.total, strong: true),
          const SizedBox(height: OrbitSpacing.md),
          for (final (label, value) in lines)
            Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: '$label: ',
                      style: OrbitType.caption.copyWith(
                        color: palette.inkSubtle,
                      ),
                    ),
                    TextSpan(
                      text: value,
                      style: OrbitType.body.copyWith(color: palette.ink),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  static String _civil(String iso) {
    final parts = iso.split('-');
    return parts.length == 3 ? '${parts[2]}/${parts[1]}/${parts[0]}' : iso;
  }
}

class _TotalLine extends StatelessWidget {
  const _TotalLine(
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
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: Row(
        children: [
          Expanded(child: Text(label, style: style)),
          Text(
            '${negative ? '− ' : ''}${formatBrl(value)}',
            key: strong ? const Key('proposal-total') : null,
            style: style,
          ),
        ],
      ),
    );
  }
}

/// Contratação: conta (se visitante), contato e endereço, confirmação.
class ProposalAcceptScreen extends ConsumerStatefulWidget {
  const ProposalAcceptScreen({required this.proposal, super.key});
  final ConnectProposal proposal;

  @override
  ConsumerState<ProposalAcceptScreen> createState() =>
      _ProposalAcceptScreenState();
}

class _ProposalAcceptScreenState extends ConsumerState<ProposalAcceptScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _street = TextEditingController();
  final _number = TextEditingController();
  final _complement = TextEditingController();
  final _district = TextEditingController();
  final _city = TextEditingController();
  final _state = TextEditingController();
  final _postal = TextEditingController();
  final _key = newIdempotencyKey();
  bool _confirmed = false;
  bool _share = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final controller in [
      _name,
      _phone,
      _street,
      _number,
      _complement,
      _district,
      _city,
      _state,
      _postal,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _accept() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await ref
          .read(partyProposalRepositoryProvider)
          .accept(
            widget.proposal.id,
            contentHash: widget.proposal.contentHash ?? '',
            idempotencyKey: _key,
            contact: ContractContactInput(
              fullName: _name.text,
              phone: _phone.text,
              street: _street.text,
              number: _number.text,
              complement: _complement.text,
              district: _district.text,
              city: _city.text,
              state: _state.text,
              postalCode: _postal.text,
            ),
          );
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(
        MaterialPageRoute<bool>(
          builder: (_) => ConnectThemeScope(
            child: ContractConfirmationScreen(contract: result.contract),
          ),
        ),
        result: true,
      );
    } on OrbitException catch (error) {
      if (mounted) setState(() => _error = error.publicMessage);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final party = ref.watch(partyControllerProvider);
    final account = party is PartyActive && party.me.kind == PartyKind.account;
    final availability = ref.watch(connectAvailabilityProvider);
    final proposal = widget.proposal;
    String? required(String? value) =>
        value == null || value.trim().isEmpty ? 'Obrigatório' : null;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Contratar')),
      body: Form(
        key: _form,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            OrbitSpacing.md,
            OrbitSpacing.md,
            OrbitSpacing.md,
            OrbitSpacing.xl2,
          ),
          children: [
            Container(
              padding: const EdgeInsets.all(OrbitSpacing.md),
              decoration: BoxDecoration(
                color: palette.surface,
                border: Border.all(color: palette.border),
                borderRadius: OrbitRadius.card,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    proposal.companyLabel,
                    style: OrbitType.eyebrow.copyWith(color: palette.inkSubtle),
                  ),
                  Text(
                    proposal.title,
                    style: OrbitType.itemTitle.copyWith(color: palette.ink),
                  ),
                  const SizedBox(height: OrbitSpacing.xs),
                  Text(
                    formatBrl(proposal.totals.total),
                    key: const Key('accept-total'),
                    style: OrbitType.metric.copyWith(color: palette.ink),
                  ),
                  if (proposal.paymentTerms != null)
                    Text(
                      proposal.paymentTerms!,
                      style: OrbitType.body.copyWith(color: palette.inkMuted),
                    ),
                  if (proposal.validUntil != null)
                    Text(
                      'Proposta válida até ${OrbitFormat.dateHourOf(proposal.validUntil)} · versão ${proposal.version}',
                      style: OrbitType.caption.copyWith(
                        color: palette.inkSubtle,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: OrbitSpacing.md),
            if (!account) ...[
              _Notice(
                text:
                    'Para contratar, confirme seu e-mail. Seus pedidos, '
                    'propostas e conversas continuam com você na conta.',
              ),
              const SizedBox(height: OrbitSpacing.sm),
              FilledButton.icon(
                key: const Key('accept-account'),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                ),
                onPressed: availability is! ConnectEnabled
                    ? null
                    : () => showModalBottomSheet<void>(
                        context: context,
                        useRootNavigator: true,
                        isScrollControlled: true,
                        showDragHandle: true,
                        builder: (_) => ConnectAccountSheet(
                          config: availability.config,
                          reason:
                              'Contratar exige uma conta. Você recebe um código por e-mail; sem senha.',
                        ),
                      ),
                icon: const Icon(Icons.mail_outline),
                label: const Text('Confirmar e-mail para contratar'),
              ),
            ] else ...[
              Text(
                'Dados para a empresa',
                style: OrbitType.sectionTitle.copyWith(color: palette.ink),
              ),
              Text(
                'Só a empresa contratada recebe seu nome, telefone e o '
                'endereço do atendimento — e só depois da confirmação.',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
              const SizedBox(height: OrbitSpacing.sm),
              TextFormField(
                key: const Key('accept-name'),
                controller: _name,
                textCapitalization: TextCapitalization.words,
                autofillHints: const [AutofillHints.name],
                decoration: const InputDecoration(labelText: 'Nome completo'),
                validator: required,
              ),
              TextFormField(
                key: const Key('accept-phone'),
                controller: _phone,
                keyboardType: TextInputType.phone,
                autofillHints: const [AutofillHints.telephoneNumber],
                decoration: const InputDecoration(labelText: 'Telefone'),
                validator: required,
              ),
              TextFormField(
                key: const Key('accept-street'),
                controller: _street,
                autofillHints: const [AutofillHints.streetAddressLine1],
                decoration: const InputDecoration(labelText: 'Rua'),
                validator: required,
              ),
              Row(
                children: [
                  Expanded(
                    child: TextFormField(
                      key: const Key('accept-number'),
                      controller: _number,
                      decoration: const InputDecoration(labelText: 'Número'),
                      validator: required,
                    ),
                  ),
                  const SizedBox(width: OrbitSpacing.sm),
                  Expanded(
                    flex: 2,
                    child: TextFormField(
                      controller: _complement,
                      decoration: const InputDecoration(
                        labelText: 'Complemento',
                      ),
                    ),
                  ),
                ],
              ),
              TextFormField(
                key: const Key('accept-district'),
                controller: _district,
                decoration: const InputDecoration(labelText: 'Bairro'),
                validator: required,
              ),
              Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: TextFormField(
                      key: const Key('accept-city'),
                      controller: _city,
                      decoration: const InputDecoration(labelText: 'Cidade'),
                      validator: required,
                    ),
                  ),
                  const SizedBox(width: OrbitSpacing.sm),
                  Expanded(
                    child: TextFormField(
                      key: const Key('accept-state'),
                      controller: _state,
                      maxLength: 2,
                      textCapitalization: TextCapitalization.characters,
                      decoration: const InputDecoration(
                        labelText: 'UF',
                        counterText: '',
                      ),
                      validator: (value) =>
                          RegExp(r'^[A-Za-z]{2}$').hasMatch(value ?? '')
                          ? null
                          : 'UF',
                    ),
                  ),
                ],
              ),
              TextFormField(
                key: const Key('accept-postal'),
                controller: _postal,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'CEP'),
                validator: (value) =>
                    RegExp(r'^\d{5}-?\d{3}$').hasMatch(value?.trim() ?? '')
                    ? null
                    : 'CEP com 8 dígitos',
              ),
              const SizedBox(height: OrbitSpacing.sm),
              CheckboxListTile(
                key: const Key('accept-confirm'),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _confirmed,
                onChanged: (value) =>
                    setState(() => _confirmed = value ?? false),
                title: Text(
                  'Confirmo a contratação de ${proposal.companyLabel} por '
                  '${formatBrl(proposal.totals.total)}, nas condições desta proposta.',
                ),
              ),
              CheckboxListTile(
                key: const Key('accept-share'),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _share,
                onChanged: (value) => setState(() => _share = value ?? false),
                title: const Text(
                  'Autorizo enviar meu nome, telefone, e-mail e endereço a esta empresa.',
                ),
              ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
                  child: Text(
                    _error!,
                    key: const Key('accept-error'),
                    style: OrbitType.body.copyWith(color: palette.danger),
                  ),
                ),
              FilledButton(
                key: const Key('accept-submit'),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                ),
                onPressed: _busy || !_confirmed || !_share ? null : _accept,
                child: _busy
                    ? const SizedBox.square(
                        dimension: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Confirmar contratação'),
              ),
              const SizedBox(height: OrbitSpacing.xs),
              Text(
                'Nenhum pagamento é feito pelo app: valores e forma de '
                'pagamento seguem o combinado com a empresa.',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class ContractConfirmationScreen extends StatelessWidget {
  const ContractConfirmationScreen({required this.contract, super.key});
  final ConnectContract contract;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Contratação')),
      body: ListView(
        padding: const EdgeInsets.all(OrbitSpacing.md),
        children: [
          Icon(Icons.check_circle, color: palette.success, size: 56),
          const SizedBox(height: OrbitSpacing.sm),
          Text(
            'Contratação confirmada',
            key: const Key('contract-confirmed'),
            textAlign: TextAlign.center,
            style: OrbitType.screenTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            '${contract.companyLabel} recebeu seus dados e vai combinar o '
            'atendimento. Acompanhe pelo pedido ${contract.requestCode}.',
            textAlign: TextAlign.center,
            style: OrbitType.body.copyWith(color: palette.inkMuted),
          ),
          const SizedBox(height: OrbitSpacing.lg),
          PartyContractCard(contract: contract),
          const SizedBox(height: OrbitSpacing.lg),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Voltar ao pedido'),
          ),
        ],
      ),
    );
  }
}

class _ActionSheet extends StatefulWidget {
  const _ActionSheet({
    required this.title,
    required this.hint,
    required this.action,
    required this.field,
    required this.run,
    this.danger = false,
  });
  final String title;
  final String hint;
  final String action;
  final Widget field;
  final Future<void> Function() run;
  final bool danger;

  @override
  State<_ActionSheet> createState() => _ActionSheetState();
}

class _ActionSheetState extends State<_ActionSheet> {
  bool _busy = false;
  String? _error;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        OrbitSpacing.md,
        0,
        OrbitSpacing.md,
        MediaQuery.viewInsetsOf(context).bottom + OrbitSpacing.lg,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.title,
              style: OrbitType.sectionTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.xs),
            Text(
              widget.hint,
              style: OrbitType.body.copyWith(color: palette.inkSubtle),
            ),
            const SizedBox(height: OrbitSpacing.sm),
            widget.field,
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
                child: Text(
                  _error!,
                  style: OrbitType.body.copyWith(color: palette.danger),
                ),
              ),
            FilledButton(
              key: const Key('sheet-submit'),
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(48),
                backgroundColor: widget.danger ? palette.danger : null,
              ),
              onPressed: _busy
                  ? null
                  : () async {
                      setState(() {
                        _busy = true;
                        _error = null;
                      });
                      try {
                        await widget.run();
                        if (context.mounted) Navigator.of(context).pop(true);
                      } on OrbitException catch (error) {
                        if (mounted) {
                          setState(() => _error = error.publicMessage);
                        }
                      } finally {
                        if (mounted) setState(() => _busy = false);
                      }
                    },
              child: Text(widget.action),
            ),
          ],
        ),
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.ms),
      decoration: BoxDecoration(
        color: palette.accentSoft,
        borderRadius: OrbitRadius.card,
      ),
      child: Text(text, style: OrbitType.body.copyWith(color: palette.ink)),
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.text, required this.onRetry});
  final String text;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(OrbitSpacing.lg),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              text,
              textAlign: TextAlign.center,
              style: OrbitType.body.copyWith(color: palette.inkMuted),
            ),
            const SizedBox(height: OrbitSpacing.sm),
            OutlinedButton(
              onPressed: onRetry,
              child: const Text('Tentar de novo'),
            ),
          ],
        ),
      ),
    );
  }
}
