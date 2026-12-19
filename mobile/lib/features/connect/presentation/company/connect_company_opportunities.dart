/// Oportunidades recebidas pelo Orbit Connect, na Área do proprietário
/// (CN-03).
///
/// A empresa lê o serviço, os detalhes, a descrição, as fotos e a região
/// aproximada, e registra ciência ou recusa. Não é CRM: nada vira cliente,
/// orçamento ou OS sozinho, e o consumidor não é identificado nesta etapa.
///
/// CN-04: cada oportunidade tem a sua conversa com o consumidor, aberta a
/// partir do detalhe; a solicitação fica visível no topo da conversa.
library;

import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/providers.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../../authentication/domain/session.dart';
import '../../../owner/data/owner_repository.dart';
import '../../../owner/presentation/owner_controls.dart' show ownerError;
import '../../data/connect_company_repository.dart';
import '../../data/connect_conversation_repository.dart';
import '../../data/connect_request_repository.dart' show newIdempotencyKey;
import '../conversation/connect_conversation_screen.dart';
import 'connect_company_proposals.dart';

const _filters = <(String?, String)>[
  (null, 'Todas'),
  ('DELIVERED', 'Novas'),
  ('ACKNOWLEDGED', 'Em análise'),
  ('DECLINED', 'Recusadas'),
  ('EXPIRED', 'Sem resposta'),
  ('CANCELLED', 'Canceladas'),
];

const _declineReasons = <(String, String)>[
  ('OUTSIDE_AREA', 'Fora da área de atendimento'),
  ('NO_CAPACITY', 'Sem agenda no momento'),
  ('SERVICE_NOT_PROVIDED', 'Serviço não realizado'),
  ('INSUFFICIENT_INFORMATION', 'Informações insuficientes'),
  ('OTHER', 'Outro motivo'),
];

final _opportunitiesProvider = FutureProvider.autoDispose
    .family<({List<OwnerRow> items, String? nextCursor}), String?>(
      (ref, status) => ref
          .watch(connectCompanyRepositoryProvider)
          .opportunities(status: status),
    );

final _opportunityProvider = FutureProvider.autoDispose
    .family<OwnerRow, String>(
      (ref, id) => ref.watch(connectCompanyRepositoryProvider).opportunity(id),
    );

final _photoProvider = FutureProvider.autoDispose.family<Uint8List, String>(
  (ref, path) async => Uint8List.fromList(
    await ref.watch(connectCompanyRepositoryProvider).photo(path),
  ),
);

class ConnectCompanyOpportunitiesScreen extends ConsumerStatefulWidget {
  const ConnectCompanyOpportunitiesScreen({super.key});

  @override
  ConsumerState<ConnectCompanyOpportunitiesScreen> createState() =>
      _OpportunitiesState();
}

class _OpportunitiesState
    extends ConsumerState<ConnectCompanyOpportunitiesScreen> {
  String? status;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final page = ref.watch(_opportunitiesProvider(status));
    // Não lidas por oportunidade (uma conversa por destinatário).
    final unread = {
      for (final c
          in ref.watch(companyConversationsProvider).valueOrNull?.items ??
              const [])
        c.recipientId: c.unreadCount,
    };
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Oportunidades')),
      body: RefreshIndicator(
        onRefresh: () async => ref
          ..invalidate(_opportunitiesProvider(status))
          ..invalidate(companyConversationsProvider),
        child: ListView(
          padding: const EdgeInsets.all(OrbitSpacing.gutter),
          children: [
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  for (final filter in _filters)
                    Padding(
                      padding: const EdgeInsets.only(right: OrbitSpacing.xs),
                      child: ChoiceChip(
                        label: Text(filter.$2),
                        selected: status == filter.$1,
                        onSelected: (_) => setState(() => status = filter.$1),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: OrbitSpacing.md),
            ...page.when(
              loading: () => const [
                Padding(
                  padding: EdgeInsets.all(OrbitSpacing.xl),
                  child: Center(child: CircularProgressIndicator()),
                ),
              ],
              error: (error, _) => [
                _Message(
                  text: ownerError(error),
                  action: 'Tentar novamente',
                  onAction: () =>
                      ref.invalidate(_opportunitiesProvider(status)),
                ),
              ],
              data: (value) => value.items.isEmpty
                  ? const [
                      _Message(
                        text:
                            'Nenhuma oportunidade aqui. Pedidos chegam quando '
                            'o perfil está publicado e aceitando solicitações.',
                      ),
                    ]
                  : [
                      for (final item in value.items)
                        Padding(
                          padding: const EdgeInsets.only(
                            bottom: OrbitSpacing.sm,
                          ),
                          child: _OpportunityTile(
                            item: item,
                            unreadMessages: unread[item['id']] ?? 0,
                            onTap: () async {
                              await Navigator.of(context).push<void>(
                                MaterialPageRoute(
                                  builder: (_) => ConnectOpportunityScreen(
                                    id: item['id'] as String,
                                  ),
                                ),
                              );
                              ref
                                ..invalidate(_opportunitiesProvider(status))
                                ..invalidate(companyConversationsProvider);
                            },
                          ),
                        ),
                    ],
            ),
          ],
        ),
      ),
    );
  }
}

({Color fg, Color bg}) _tone(BuildContext context, Object? status) {
  final palette = context.orbit;
  return switch (status) {
    'DELIVERED' => (fg: palette.accent, bg: palette.accentSoft),
    'ACKNOWLEDGED' => (fg: palette.success, bg: palette.successSoft),
    'EXPIRED' => (fg: palette.warning, bg: palette.warningSoft),
    _ => (fg: palette.inkSubtle, bg: palette.surfaceSunken),
  };
}

String _when(Object? iso) {
  final at = iso is String ? DateTime.tryParse(iso)?.toLocal() : null;
  if (at == null) return '';
  String two(int value) => value.toString().padLeft(2, '0');
  return '${two(at.day)}/${two(at.month)} ${two(at.hour)}:${two(at.minute)}';
}

class _OpportunityTile extends StatelessWidget {
  const _OpportunityTile({
    required this.item,
    required this.onTap,
    this.unreadMessages = 0,
  });
  final OwnerRow item;
  final VoidCallback onTap;
  final int unreadMessages;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final request = ownerRow(item['request']);
    final service = ownerRow(request['service']);
    final tone = _tone(context, item['status']);
    final unread = item['viewedAt'] == null && item['status'] == 'DELIVERED';
    return Material(
      color: palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: unread ? palette.accent : palette.border),
      ),
      child: InkWell(
        borderRadius: OrbitRadius.card,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      service['label'] as String? ?? '',
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: OrbitSpacing.sm,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: tone.bg,
                      borderRadius: OrbitRadius.pill,
                    ),
                    child: Text(
                      item['statusLabel'] as String? ?? '',
                      style: OrbitType.caption.copyWith(color: tone.fg),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 2),
              Text(
                [
                  request['code'],
                  _when(item['receivedAt']),
                  ?request['localityLabel'],
                ].join(' · '),
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
              if (unreadMessages > 0) ...[
                const SizedBox(height: OrbitSpacing.xs),
                Row(
                  children: [
                    Icon(
                      Icons.chat_bubble_outline,
                      size: 14,
                      color: palette.accent,
                    ),
                    const SizedBox(width: 4),
                    Text(
                      unreadMessages == 1
                          ? '1 mensagem nova'
                          : '$unreadMessages mensagens novas',
                      style: OrbitType.caption.copyWith(color: palette.accent),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Uma oportunidade. Também é o destino do aviso de nova solicitação: o id
/// vem do link, e o detalhe vem da API, que recusa outra organização ou
/// permissão revogada.
class ConnectOpportunityScreen extends ConsumerStatefulWidget {
  const ConnectOpportunityScreen({required this.id, super.key});
  final String id;

  @override
  ConsumerState<ConnectOpportunityScreen> createState() =>
      _ConnectOpportunityScreenState();
}

class _ConnectOpportunityScreenState
    extends ConsumerState<ConnectOpportunityScreen> {
  bool busy = false;
  String? ackKey;
  String? declineKey;

  Future<void> _run(Future<OwnerRow> Function() action, String done) async {
    setState(() => busy = true);
    try {
      await action();
      ref.invalidate(_opportunityProvider(widget.id));
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
    } on Object catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _decline(OwnerRow item) async {
    final choice = await showModalBottomSheet<(String, String?)>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      useSafeArea: true,
      backgroundColor: context.orbit.surface,
      builder: (_) => const _DeclineSheet(),
    );
    if (choice == null || !mounted) return;
    declineKey ??= newIdempotencyKey();
    await _run(
      () => ref
          .read(connectCompanyRepositoryProvider)
          .decline(
            widget.id,
            item['version'] as int,
            choice.$1,
            choice.$2,
            declineKey!,
          ),
      'Recusa registrada. O consumidor foi informado.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final value = ref.watch(_opportunityProvider(widget.id));
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Oportunidade')),
      body: value.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => _Message(
          text: ownerError(error),
          action: 'Tentar novamente',
          onAction: () => ref.invalidate(_opportunityProvider(widget.id)),
        ),
        data: (item) {
          final request = ownerRow(item['request']);
          final service = ownerRow(request['service']);
          final equipment = ownerRow(request['equipment']);
          final approx = ownerRow(request['approxLocation']);
          final actions = (item['allowedActions'] as List? ?? const [])
              .cast<Object?>();
          final tone = _tone(context, item['status']);
          return ListView(
            padding: const EdgeInsets.all(OrbitSpacing.gutter),
            children: [
              Text(
                '${request['code']} · ${item['consumerLabel']}',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
              const SizedBox(height: 2),
              Text(
                service['label'] as String? ?? '',
                style: OrbitType.screenTitle.copyWith(color: palette.ink),
              ),
              if (equipment.isNotEmpty)
                Text(
                  '${equipment['label']} · ${request['equipmentCount'] ?? 1} unid.',
                  style: OrbitType.body.copyWith(color: palette.inkMuted),
                ),
              const SizedBox(height: OrbitSpacing.md),
              Container(
                padding: const EdgeInsets.all(OrbitSpacing.md),
                decoration: BoxDecoration(
                  color: tone.bg,
                  borderRadius: OrbitRadius.card,
                ),
                child: Text(
                  actions.isEmpty
                      ? item['statusLabel'] as String? ?? ''
                      : '${item['statusLabel']} · responder até '
                            '${_when(item['respondBy'])}',
                  style: OrbitType.itemTitle.copyWith(color: palette.ink),
                ),
              ),
              const SizedBox(height: OrbitSpacing.md),
              _ConversationCard(opportunityId: widget.id, item: item),
              const SizedBox(height: OrbitSpacing.md),
              CompanyProposalsSection(
                opportunityId: widget.id,
                opportunityOpen: const [
                  'DELIVERED',
                  'ACKNOWLEDGED',
                ].contains(item['status']),
              ),
              const SizedBox(height: OrbitSpacing.md),
              if (request['description'] is String)
                _Block(
                  'Descrição do consumidor',
                  request['description'] as String,
                )
              else
                Text(
                  'A descrição e as fotos deixam de ficar disponíveis quando '
                  'a oportunidade é encerrada.',
                  style: OrbitType.body.copyWith(color: palette.inkSubtle),
                ),
              for (final line in ownerRows(request['detailLines']))
                _Block(line['label'] as String, line['value'] as String),
              if (request['localityLabel'] is String)
                _Block(
                  'Região',
                  '${request['localityLabel']}'
                      '${approx.isEmpty ? '' : ' · localização aproximada (~1 km)'}',
                ),
              if (ownerRows(item['attachments']).isNotEmpty) ...[
                const SizedBox(height: OrbitSpacing.sm),
                Wrap(
                  spacing: OrbitSpacing.sm,
                  runSpacing: OrbitSpacing.sm,
                  children: [
                    for (final photo in ownerRows(item['attachments']))
                      _Photo(path: photo['contentPath'] as String),
                  ],
                ),
              ],
              if (actions.isNotEmpty) ...[
                const SizedBox(height: OrbitSpacing.lg),
                if (actions.contains('ACKNOWLEDGE'))
                  FilledButton.icon(
                    onPressed: busy
                        ? null
                        : () {
                            ackKey ??= newIdempotencyKey();
                            _run(
                              () => ref
                                  .read(connectCompanyRepositoryProvider)
                                  .acknowledge(
                                    widget.id,
                                    item['version'] as int,
                                    ackKey!,
                                  ),
                              'Ciência registrada. O consumidor vê que a empresa '
                              'está analisando.',
                            );
                          },
                    icon: const Icon(Icons.check_circle_outline),
                    label: const Text('Registrar ciência'),
                  ),
                if (actions.contains('DECLINE')) ...[
                  const SizedBox(height: OrbitSpacing.sm),
                  OutlinedButton.icon(
                    onPressed: busy ? null : () => _decline(item),
                    icon: const Icon(Icons.block_outlined),
                    label: const Text('Recusar'),
                  ),
                ],
                const SizedBox(height: OrbitSpacing.sm),
                Text(
                  'Responder pela conversa ou enviar uma proposta também '
                  'registra ciência.',
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
              ],
              const SizedBox(height: OrbitSpacing.lg),
              Text(
                'Histórico',
                style: OrbitType.itemTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: OrbitSpacing.sm),
              for (final entry in ownerRows(item['history']))
                _Block(_when(entry['at']), entry['label'] as String),
            ],
          );
        },
      ),
    );
  }
}

class _DeclineSheet extends StatefulWidget {
  const _DeclineSheet();

  @override
  State<_DeclineSheet> createState() => _DeclineSheetState();
}

class _DeclineSheetState extends State<_DeclineSheet> {
  String reason = 'NO_CAPACITY';
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        OrbitSpacing.md,
        0,
        OrbitSpacing.md,
        MediaQuery.viewInsetsOf(context).bottom + OrbitSpacing.md,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Recusar solicitação',
            style: OrbitType.screenTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            'O consumidor verá o motivo e a observação.',
            style: OrbitType.body.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: OrbitSpacing.md),
          Wrap(
            spacing: OrbitSpacing.xs,
            runSpacing: OrbitSpacing.xs,
            children: [
              for (final option in _declineReasons)
                ChoiceChip(
                  label: Text(option.$2),
                  selected: reason == option.$1,
                  onSelected: (_) => setState(() => reason = option.$1),
                ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.md),
          TextField(
            controller: _note,
            maxLength: 500,
            maxLines: 3,
            decoration: const InputDecoration(
              labelText: 'Observação (opcional)',
              helperText: 'Sem dados pessoais ou contatos.',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          FilledButton(
            onPressed: () => Navigator.of(context).pop((reason, _note.text)),
            child: const Text('Recusar'),
          ),
        ],
      ),
    );
  }
}

class _Photo extends ConsumerWidget {
  const _Photo({required this.path});
  final String path;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    return ClipRRect(
      borderRadius: OrbitRadius.card,
      child: SizedBox.square(
        dimension: 96,
        child: ref
            .watch(_photoProvider(path))
            .when(
              data: (bytes) => Image.memory(bytes, fit: BoxFit.cover),
              loading: () => ColoredBox(color: palette.surfaceSunken),
              error: (_, _) => ColoredBox(
                color: palette.surfaceSunken,
                child: Icon(
                  Icons.broken_image_outlined,
                  color: palette.inkSubtle,
                ),
              ),
            ),
      ),
    );
  }
}

class _Block extends StatelessWidget {
  const _Block(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          Text(value, style: OrbitType.body.copyWith(color: palette.ink)),
        ],
      ),
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.text, this.action, this.onAction});
  final String text;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.all(OrbitSpacing.xl),
      child: Column(
        children: [
          Text(
            text,
            textAlign: TextAlign.center,
            style: OrbitType.body.copyWith(color: palette.inkSubtle),
          ),
          if (action != null) ...[
            const SizedBox(height: OrbitSpacing.md),
            OutlinedButton(onPressed: onAction, child: Text(action!)),
          ],
        ],
      ),
    );
  }
}

/// Entrada da conversa com o consumidor, com as não lidas.
class _ConversationCard extends ConsumerWidget {
  const _ConversationCard({required this.opportunityId, required this.item});
  final String opportunityId;
  final OwnerRow item;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final unread =
        ref
            .watch(companyConversationsProvider)
            .valueOrNull
            ?.items
            .where((c) => c.recipientId == opportunityId)
            .firstOrNull
            ?.unreadCount ??
        0;
    final auth = ref.watch(authControllerProvider);
    final canSend =
        auth is AuthAuthenticated &&
        auth.session.hasPermission('connect.request.respond');
    return Material(
      color: palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: unread > 0 ? palette.accent : palette.border),
      ),
      child: ListTile(
        key: const Key('opportunity-conversation'),
        leading: Icon(Icons.chat_bubble_outline, color: palette.accent),
        title: const Text('Conversa com o consumidor'),
        subtitle: Text(
          unread > 0
              ? (unread == 1 ? '1 mensagem nova' : '$unread mensagens novas')
              : 'Tire dúvidas sem pedir dados pessoais desnecessários.',
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () async {
          final repository = ref.read(companyConversationRepositoryProvider);
          await Navigator.of(context).push<void>(
            MaterialPageRoute(
              builder: (_) => ConnectConversationScreen(
                repository: repository,
                canSend: canSend,
                load: () => repository.byOpportunity(opportunityId),
                contextBuilder: (_, _) => _RequestContext(item: item),
              ),
            ),
          );
          ref
            ..invalidate(companyConversationsProvider)
            ..invalidate(_opportunityProvider(opportunityId));
        },
      ),
    );
  }
}

/// A solicitação, à vista enquanto a empresa conversa.
class _RequestContext extends StatelessWidget {
  const _RequestContext({required this.item});
  final OwnerRow item;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final request = ownerRow(item['request']);
    final service = ownerRow(request['service']);
    return Card(
      margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      color: palette.surface,
      child: ExpansionTile(
        key: const Key('conversation-request-context'),
        title: Text(
          service['label'] as String? ?? 'Solicitação',
          style: OrbitType.itemTitle.copyWith(color: palette.ink),
        ),
        subtitle: Text(
          '${request['code']} · ${item['statusLabel'] ?? ''}',
          style: OrbitType.caption.copyWith(color: palette.inkSubtle),
        ),
        childrenPadding: const EdgeInsets.fromLTRB(
          OrbitSpacing.md,
          0,
          OrbitSpacing.md,
          OrbitSpacing.md,
        ),
        expandedCrossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (request['description'] is String)
            _Block('Descrição do consumidor', request['description'] as String),
          for (final line in ownerRows(request['detailLines']))
            _Block(line['label'] as String, line['value'] as String),
          if (request['localityLabel'] is String)
            _Block('Região', request['localityLabel'] as String),
        ],
      ),
    );
  }
}
