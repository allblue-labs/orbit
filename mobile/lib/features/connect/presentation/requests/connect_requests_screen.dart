/// Aba "Pedidos" do Connect (CN-03): as solicitações deste aparelho (ou da
/// conta), com detalhe, histórico e cancelamento.
///
/// Estados reais: carregando, sem conexão, erro, vazio e "ainda não
/// disponível" (flag do servidor). As conversas com as empresas (CN-04)
/// aparecem acima dos pedidos e no detalhe de cada um; orçamento e contrato
/// chegam nas próximas etapas.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/contracts/connect_request_contracts.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/connect_availability.dart';
import '../../data/connect_conversation_repository.dart';
import '../../data/connect_request_repository.dart';
import '../connect_shell.dart';
import '../conversation/party_conversations.dart';
import '../proposals/party_proposals.dart';
import '../../data/connect_proposal_repository.dart';

class RequestsScreen extends ConsumerWidget {
  const RequestsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final availability = ref.watch(connectAvailabilityProvider);
    final enabled =
        availability is ConnectEnabled && availability.config.requests;
    final page = enabled ? ref.watch(connectRequestsProvider) : null;
    return Scaffold(
      backgroundColor: palette.background,
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: () async {
            if (enabled) {
              ref
                ..invalidate(connectRequestsProvider)
                ..invalidate(partyConversationsProvider)
                ..invalidate(partyProposalsProvider)
                ..invalidate(partyContractsProvider);
            }
          },
          child: ListView(
            padding: const EdgeInsets.fromLTRB(
              OrbitSpacing.md,
              OrbitSpacing.lg,
              OrbitSpacing.md,
              connectNavigationReserve + OrbitSpacing.lg,
            ),
            children: [
              Text(
                'Pedidos',
                style: OrbitType.screenTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: OrbitSpacing.lg),
              if (enabled) const PartyProposalList(),
              if (enabled) const PartyConversationList(),
              if (!enabled)
                const _Empty(
                  icon: Icons.receipt_long_outlined,
                  title: 'Pedidos ainda não estão disponíveis',
                  text:
                      'Quando as solicitações forem liberadas na sua região, '
                      'você poderá pedir serviços às empresas do mapa por aqui.',
                )
              else
                ...page!.when(
                  loading: () => const [
                    Padding(
                      padding: EdgeInsets.all(OrbitSpacing.xl),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                  ],
                  error: (error, _) => [
                    _Empty(
                      icon: Icons.cloud_off_outlined,
                      title: error is OrbitException && error.isOffline
                          ? 'Sem conexão'
                          : 'Não foi possível carregar',
                      text: error is OrbitException && error.isOffline
                          ? 'Seus pedidos aparecem aqui quando a internet voltar.'
                          : 'Tente novamente em instantes.',
                      action: 'Tentar novamente',
                      onAction: () => ref.invalidate(connectRequestsProvider),
                    ),
                  ],
                  data: (value) => value.items.isEmpty
                      ? [
                          _Empty(
                            icon: Icons.receipt_long_outlined,
                            title: 'Nenhum pedido ainda',
                            text:
                                'Escolha uma empresa no mapa e toque em '
                                '"Solicitar serviço". Não precisa criar conta.',
                            action: 'Explorar o mapa',
                            onAction: () => context.go(ConnectRoutes.explore),
                          ),
                        ]
                      : [
                          for (final item in value.items)
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: OrbitSpacing.sm,
                              ),
                              child: _RequestTile(request: item),
                            ),
                        ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Cor do selo por situação; "entregue" só quando houve empresa.
({Color fg, Color bg}) _tone(BuildContext context, ConnectServiceRequest r) {
  final palette = context.orbit;
  return switch (r.status) {
    RequestStatus.submitted =>
      r.recipients.any((x) => x.status == 'ACKNOWLEDGED')
          ? (fg: palette.success, bg: palette.successSoft)
          : (fg: palette.accent, bg: palette.accentSoft),
    RequestStatus.draft => (fg: palette.warning, bg: palette.warningSoft),
    _ => (fg: palette.inkSubtle, bg: palette.surfaceSunken),
  };
}

String _headline(ConnectServiceRequest request) {
  final recipient = request.recipients.isEmpty
      ? null
      : request.recipients.first;
  if (request.contracted) return 'Contratada — acompanhe o atendimento';
  return switch (request.status) {
    RequestStatus.draft => 'Rascunho — ainda não enviado',
    RequestStatus.submitted when recipient != null => recipient.statusLabel,
    RequestStatus.submitted => 'Aguardando distribuição',
    RequestStatus.closed when request.closeReason == 'RECIPIENT_DECLINED' =>
      'A empresa não pode atender',
    RequestStatus.closed => 'Encerrada sem resposta da empresa',
    RequestStatus.cancelled => 'Cancelada',
    RequestStatus.expired => 'Expirada',
    RequestStatus.unknown => request.statusLabel,
  };
}

class _RequestTile extends StatelessWidget {
  const _RequestTile({required this.request});
  final ConnectServiceRequest request;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final tone = _tone(context, request);
    return Material(
      color: palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: palette.border),
      ),
      child: InkWell(
        borderRadius: OrbitRadius.card,
        onTap: () => openConnectRequest(context, request.id),
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      request.service.label,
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
                      request.statusLabel,
                      style: OrbitType.caption.copyWith(color: tone.fg),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 2),
              Text(
                [
                  request.targetName ?? 'Pedido regional',
                  request.code,
                ].join(' · '),
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
              const SizedBox(height: OrbitSpacing.xs),
              Text(
                _headline(request),
                style: OrbitType.body.copyWith(color: palette.inkMuted),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Future<void> openConnectRequest(BuildContext context, String id) =>
    Navigator.of(context, rootNavigator: true).push<void>(
      MaterialPageRoute(
        builder: (_) =>
            ConnectThemeScope(child: ConnectRequestDetailScreen(id: id)),
      ),
    );

class ConnectRequestDetailScreen extends ConsumerStatefulWidget {
  const ConnectRequestDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<ConnectRequestDetailScreen> createState() =>
      _ConnectRequestDetailScreenState();
}

class _ConnectRequestDetailScreenState
    extends ConsumerState<ConnectRequestDetailScreen> {
  bool cancelling = false;

  /// Uma chave por intenção de cancelar: repetir após falha não duplica.
  String? cancelKey;
  String? submitKey;
  bool submitting = false;

  /// Retomar um rascunho (ex.: a rede caiu antes do envio).
  Future<void> _submit(ConnectServiceRequest request) async {
    setState(() => submitting = true);
    submitKey ??= newIdempotencyKey();
    try {
      await ref
          .read(connectRequestRepositoryProvider)
          .submit(request, submitKey!);
      ref
        ..invalidate(connectRequestProvider(widget.id))
        ..invalidate(connectRequestsProvider);
    } on OrbitException catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            error.isOffline
                ? 'Sem conexão. Tente enviar quando a internet voltar.'
                : error.publicMessage,
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => submitting = false);
    }
  }

  Future<void> _cancel(ConnectServiceRequest request) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Cancelar solicitação?'),
        content: Text(
          request.status == RequestStatus.submitted
              ? 'A empresa será avisada de que você cancelou. Não dá para '
                    'reabrir depois; se precisar, faça um novo pedido.'
              : 'O rascunho será descartado.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialog).pop(false),
            child: const Text('Voltar'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialog).pop(true),
            child: const Text('Cancelar solicitação'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => cancelling = true);
    cancelKey ??= newIdempotencyKey();
    try {
      await ref
          .read(connectRequestRepositoryProvider)
          .cancel(request, cancelKey!);
      ref
        ..invalidate(connectRequestProvider(widget.id))
        ..invalidate(connectRequestsProvider);
    } on OrbitException catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(error.publicMessage)));
    } finally {
      if (mounted) setState(() => cancelling = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final value = ref.watch(connectRequestProvider(widget.id));
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Solicitação')),
      body: value.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => _Empty(
          icon: Icons.cloud_off_outlined,
          title: error is OrbitException && error.isOffline
              ? 'Sem conexão'
              : 'Não foi possível abrir',
          text: error is OrbitException && !error.isOffline
              ? error.publicMessage
              : 'Tente novamente quando a internet voltar.',
          action: 'Tentar novamente',
          onAction: () => ref.invalidate(connectRequestProvider(widget.id)),
        ),
        data: (request) => ListView(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          children: [
            Text(
              request.service.label,
              style: OrbitType.screenTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: 2),
            SelectableText(
              'Protocolo ${request.code}',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
            const SizedBox(height: OrbitSpacing.md),
            _StatusCard(request: request),
            const SizedBox(height: OrbitSpacing.md),
            if (request.status != RequestStatus.draft)
              PartyProposalList(requestId: request.id),
            if (request.status != RequestStatus.draft)
              PartyConversationList(
                requestId: request.id,
                title: 'Conversa com a empresa',
              ),
            _Section(
              title: 'O que você pediu',
              children: [
                if (request.targetName != null)
                  _Line('Empresa', request.targetName!),
                if (request.equipment != null)
                  _Line(
                    'Equipamento',
                    '${request.equipment!.label} · '
                        '${request.equipmentCount ?? 1} unid.',
                  ),
                for (final line in request.detailLines)
                  _Line(line.label, line.value),
                if (request.description.isNotEmpty)
                  _Line('Descrição', request.description),
                if (request.localityLabel != null)
                  _Line('Local', request.localityLabel!),
              ],
            ),
            if (request.attachments.isNotEmpty)
              _Section(
                title: 'Fotos',
                children: [
                  Wrap(
                    spacing: OrbitSpacing.sm,
                    runSpacing: OrbitSpacing.sm,
                    children: [
                      for (final photo in request.attachments)
                        _PrivatePhoto(attachment: photo),
                    ],
                  ),
                ],
              ),
            if (request.history.isNotEmpty)
              _Section(
                title: 'Histórico',
                children: [
                  for (final entry in request.history)
                    _Line(_when(entry.at), entry.label),
                ],
              ),
            if (request.canSubmit) ...[
              const SizedBox(height: OrbitSpacing.lg),
              FilledButton.icon(
                onPressed: submitting ? null : () => _submit(request),
                icon: submitting
                    ? const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.send_outlined),
                label: const Text('Enviar solicitação'),
              ),
            ],
            if (request.canCancel) ...[
              const SizedBox(height: OrbitSpacing.sm),
              OutlinedButton.icon(
                onPressed: cancelling ? null : () => _cancel(request),
                icon: cancelling
                    ? const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.cancel_outlined),
                label: const Text('Cancelar solicitação'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: palette.danger,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

String _when(DateTime at) {
  String two(int value) => value.toString().padLeft(2, '0');
  return '${two(at.day)}/${two(at.month)} ${two(at.hour)}:${two(at.minute)}';
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({required this.request});
  final ConnectServiceRequest request;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final tone = _tone(context, request);
    final recipient = request.recipients.isEmpty
        ? null
        : request.recipients.first;
    final note = switch (request.status) {
      RequestStatus.submitted when recipient?.status == 'DELIVERED' =>
        recipient?.respondBy == null
            ? null
            : 'A empresa tem até ${_when(recipient!.respondBy!)} para responder.',
      RequestStatus.submitted when recipient == null =>
        'Ainda não foi entregue a nenhuma empresa.',
      RequestStatus.closed when request.closeReason == 'RECIPIENT_DECLINED' =>
        recipient?.declineNote ?? 'Você pode procurar outra empresa no mapa.',
      RequestStatus.closed =>
        'A empresa não respondeu a tempo. Você pode procurar outra empresa.',
      _ => null,
    };
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.md),
      decoration: BoxDecoration(color: tone.bg, borderRadius: OrbitRadius.card),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            _headline(request),
            style: OrbitType.itemTitle.copyWith(color: palette.ink),
          ),
          if (note != null) ...[
            const SizedBox(height: 2),
            Text(note, style: OrbitType.body.copyWith(color: palette.inkMuted)),
          ],
        ],
      ),
    );
  }
}

class _PrivatePhoto extends ConsumerWidget {
  const _PrivatePhoto({required this.attachment});
  final RequestAttachment attachment;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final photo = ref.watch(
      connectRequestPhotoProvider(attachment.contentPath),
    );
    return ClipRRect(
      borderRadius: OrbitRadius.card,
      child: SizedBox.square(
        dimension: 96,
        child: photo.when(
          data: (bytes) => Image.memory(bytes, fit: BoxFit.cover),
          loading: () => ColoredBox(
            color: palette.surfaceSunken,
            child: const Center(
              child: SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            ),
          ),
          error: (_, _) => ColoredBox(
            color: palette.surfaceSunken,
            child: Icon(Icons.broken_image_outlined, color: palette.inkSubtle),
          ),
        ),
      ),
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(top: OrbitSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: OrbitType.itemTitle.copyWith(color: palette.ink)),
          const SizedBox(height: OrbitSpacing.sm),
          ...children,
        ],
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line(this.label, this.value);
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

class _Empty extends StatelessWidget {
  const _Empty({
    required this.icon,
    required this.title,
    required this.text,
    this.action,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String text;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.lg),
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: OrbitRadius.card,
        border: Border.all(color: palette.border),
      ),
      child: Column(
        children: [
          Container(
            width: 64,
            height: 64,
            decoration: BoxDecoration(
              color: palette.accentSoft,
              shape: BoxShape.circle,
            ),
            child: Icon(icon, color: palette.accent, size: 28),
          ),
          const SizedBox(height: OrbitSpacing.md),
          Text(
            title,
            textAlign: TextAlign.center,
            style: OrbitType.itemTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            text,
            textAlign: TextAlign.center,
            style: OrbitType.body.copyWith(color: palette.inkSubtle),
          ),
          if (action != null) ...[
            const SizedBox(height: OrbitSpacing.lg),
            OutlinedButton(onPressed: onAction, child: Text(action!)),
          ],
        ],
      ),
    );
  }
}
