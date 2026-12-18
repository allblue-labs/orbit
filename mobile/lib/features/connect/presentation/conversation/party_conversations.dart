/// Conversas do consumidor no app público (CN-04).
///
/// Sempre a partir de uma solicitação: a aba Pedidos lista as conversas (uma
/// por empresa) com as não lidas, e o detalhe da solicitação abre a sua.
/// Visitante ou conta, tanto faz — a sessão do Party é a mesma.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/contracts/connect_conversation_contracts.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/connect_availability.dart';
import '../../application/party_push.dart';
import '../../data/connect_conversation_repository.dart';
import '../connect_shell.dart';
import 'connect_conversation_screen.dart';

/// Conversas ligadas no servidor?
bool connectConversationsOn(WidgetRef ref) {
  final availability = ref.watch(connectAvailabilityProvider);
  return availability is ConnectEnabled && availability.config.conversations;
}

/// Abre a conversa do consumidor (tema claro/escuro do Connect).
Future<void> openPartyConversation(
  BuildContext context,
  WidgetRef ref,
  String conversationId,
) async {
  await Navigator.of(context, rootNavigator: true).push<void>(
    MaterialPageRoute(
      builder: (_) =>
          ConnectThemeScope(child: PartyConversationScreen(id: conversationId)),
    ),
  );
  ref.invalidate(partyConversationsProvider);
}

class PartyConversationScreen extends ConsumerStatefulWidget {
  const PartyConversationScreen({required this.id, super.key});
  final String id;

  @override
  ConsumerState<PartyConversationScreen> createState() =>
      _PartyConversationScreenState();
}

class _PartyConversationScreenState
    extends ConsumerState<PartyConversationScreen> {
  @override
  void initState() {
    super.initState();
    // Avisos de resposta: pede permissão no contexto de uma conversa, não
    // na abertura do app. Recusar não impede de conversar.
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => ref.read(connectPartyPushProvider).ensureRegistered(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final repository = ref.watch(partyConversationRepositoryProvider);
    return ConnectConversationScreen(
      repository: repository,
      load: () => repository.detail(widget.id),
      contextBuilder: (context, detail) => _RequestHeader(detail: detail),
    );
  }
}

class _RequestHeader extends StatelessWidget {
  const _RequestHeader({required this.detail});
  final ConversationDetail detail;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      padding: const EdgeInsets.all(OrbitSpacing.ms),
      decoration: BoxDecoration(
        color: palette.surface,
        border: Border.all(color: palette.border),
        borderRadius: OrbitRadius.card,
      ),
      child: Row(
        children: [
          Icon(Icons.receipt_long_outlined, color: palette.inkMuted),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  detail.request.serviceLabel,
                  style: OrbitType.itemTitle.copyWith(color: palette.ink),
                ),
                Text(
                  'Protocolo ${detail.request.code} · ${detail.statusLabel}',
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Bloco "Conversas" (aba Pedidos ou detalhe de uma solicitação).
class PartyConversationList extends ConsumerWidget {
  const PartyConversationList({this.requestId, this.title, super.key});

  /// Só as conversas desta solicitação.
  final String? requestId;
  final String? title;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!connectConversationsOn(ref)) return const SizedBox.shrink();
    final palette = context.orbit;
    final page = ref.watch(partyConversationsProvider(requestId));
    final items = page.valueOrNull?.items ?? const <ConversationSummary>[];
    if (page.hasError && items.isEmpty) {
      return Padding(
        padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
        child: Text(
          'Não foi possível carregar as conversas agora.',
          style: OrbitType.caption.copyWith(color: palette.inkSubtle),
        ),
      );
    }
    if (items.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          title ?? 'Conversas',
          style: OrbitType.sectionTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        for (final item in items)
          Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
            child: _ConversationTile(
              item: item,
              showRequest: requestId == null,
              onTap: () => openPartyConversation(context, ref, item.id),
            ),
          ),
        const SizedBox(height: OrbitSpacing.sm),
      ],
    );
  }
}

class _ConversationTile extends StatelessWidget {
  const _ConversationTile({
    required this.item,
    required this.onTap,
    required this.showRequest,
  });

  final ConversationSummary item;
  final VoidCallback onTap;
  final bool showRequest;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final unread = item.unreadCount;
    return Material(
      color: palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: unread > 0 ? palette.accent : palette.border),
      ),
      child: InkWell(
        borderRadius: OrbitRadius.card,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: Row(
            children: [
              Icon(Icons.chat_bubble_outline, color: palette.accent),
              const SizedBox(width: OrbitSpacing.ms),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.counterpartLabel,
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                    Text(
                      [
                        if (showRequest) item.request.serviceLabel,
                        item.request.code,
                        if (item.status != ConversationStatus.open)
                          item.statusLabel,
                      ].join(' · '),
                      style: OrbitType.caption.copyWith(
                        color: palette.inkSubtle,
                      ),
                    ),
                  ],
                ),
              ),
              if (unread > 0)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: OrbitSpacing.sm,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: palette.accent,
                    borderRadius: OrbitRadius.pill,
                  ),
                  child: Text(
                    '$unread',
                    semanticsLabel: unread == 1
                        ? '1 mensagem não lida'
                        : '$unread mensagens não lidas',
                    style: OrbitType.caption.copyWith(color: Colors.white),
                  ),
                )
              else
                Icon(Icons.chevron_right, color: palette.inkSubtle),
            ],
          ),
        ),
      ),
    );
  }
}
