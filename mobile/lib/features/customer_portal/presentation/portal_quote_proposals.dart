import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_signature_pad.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/location/signature_evidence.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../application/portal_providers.dart';
import '../application/portal_session.dart';
import '../data/portal_contracts.dart';
import 'portal_common.dart';
import 'portal_widgets.dart';

class PortalPendingQuoteSection extends ConsumerWidget {
  const PortalPendingQuoteSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return ref
        .watch(portalQuoteProposalsProvider)
        .when(
          loading: () => const SectionLoading(lines: 2),
          error: (error, _) => Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
            child: SectionError(
              error: error,
              onRetry: () => ref.invalidate(portalQuoteProposalsProvider),
            ),
          ),
          data: (proposals) {
            if (proposals.pending.isEmpty) return const SizedBox.shrink();
            final palette = context.orbit;
            return Container(
              margin: const EdgeInsets.only(bottom: OrbitSpacing.lg),
              padding: const EdgeInsets.all(OrbitSpacing.md),
              decoration: BoxDecoration(
                color: palette.warningSoft,
                borderRadius: OrbitRadius.field,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const PortalBlockTitle('Aguardando assinatura'),
                  PortalCardList(
                    children: [
                      for (final proposal in proposals.pending)
                        PortalQuoteDocumentCard(proposal: proposal),
                    ],
                  ),
                ],
              ),
            );
          },
        );
  }
}

class PortalPendingQuoteBanner extends ConsumerWidget {
  const PortalPendingQuoteBanner({super.key, required this.onOpen});
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final count =
        ref.watch(portalQuoteProposalsProvider).valueOrNull?.pending.length ??
        0;
    if (count == 0) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
      child: PortalCard(
        onTap: onOpen,
        child: Row(
          children: [
            const PortalIconTile(
              icon: Icons.draw_outlined,
              tone: OrbitTone.warning,
            ),
            const SizedBox(width: OrbitSpacing.ms),
            Expanded(
              child: Text(
                count == 1
                    ? '1 orçamento aguardando sua assinatura'
                    : '$count orçamentos aguardando sua assinatura',
                style: OrbitType.itemTitle,
              ),
            ),
            const Icon(Icons.chevron_right_rounded),
          ],
        ),
      ),
    );
  }
}

Future<void> _openProposal(
  BuildContext context,
  WidgetRef ref,
  PortalQuoteProposal proposal,
) => openPortalPdf(
  context,
  ref,
  download: () async {
    try {
      return await ref
          .read(portalRepositoryProvider)
          .quoteDocument(proposal.id);
    } on OrbitException catch (error) {
      if (context.mounted && error.code == 'QUOTE_PROPOSAL_UNAVAILABLE') {
        ref.invalidate(portalQuoteProposalsProvider);
      }
      rethrow;
    }
  },
  fileName:
      'orcamento-${proposal.code}${proposal.signedAt == null ? '' : '-assinado'}.pdf',
  subject: 'Orçamento ${proposal.code}',
  preview: proposal.signedAt == null,
);

class PortalQuoteDocumentCard extends ConsumerWidget {
  const PortalQuoteDocumentCard({super.key, required this.proposal});

  final PortalQuoteProposal proposal;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final signed = proposal.signedAt != null;
    return PortalCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _ProposalSummary(proposal: proposal),
          const SizedBox(height: OrbitSpacing.md),
          if (signed)
            OutlinedButton.icon(
              onPressed: () => _openProposal(context, ref, proposal),
              icon: const Icon(Icons.picture_as_pdf_outlined),
              label: const Text('Abrir PDF assinado'),
            )
          else
            FilledButton.tonalIcon(
              onPressed: () => Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) => _QuoteSignScreen(proposal: proposal),
                ),
              ),
              icon: const Icon(Icons.draw_outlined),
              label: const Text('Revisar proposta'),
            ),
        ],
      ),
    );
  }
}

class _ProposalSummary extends StatelessWidget {
  const _ProposalSummary({required this.proposal});

  final PortalQuoteProposal proposal;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final signedAt = proposal.signedAt;
    final expiresAt = proposal.expiresAt;
    final signed = signedAt != null;
    final tone = signed ? OrbitTone.success : OrbitTone.warning;
    final format = OrbitFormat.of(context);
    final amount = num.tryParse(proposal.total);
    final total = proposal.currency == 'BRL'
        ? OrbitFormat.currency(amount)
        : amount == null
        ? '—'
        : NumberFormat.simpleCurrency(
            locale: 'pt_BR',
            name: proposal.currency,
          ).format(amount);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            PortalIconTile(icon: Icons.request_quote_outlined, tone: tone),
            const SizedBox(width: OrbitSpacing.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    proposal.title.isEmpty ? 'Orçamento' : proposal.title,
                    style: OrbitType.itemTitle.copyWith(color: palette.ink),
                  ),
                  Text(
                    [
                      proposal.code,
                      if (proposal.emitterName.isNotEmpty) proposal.emitterName,
                    ].join(' · '),
                    style: OrbitType.caption.copyWith(color: palette.inkMuted),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: OrbitSpacing.sm),
        Wrap(
          spacing: OrbitSpacing.sm,
          runSpacing: OrbitSpacing.xs,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              total,
              style: OrbitType.itemTitle.copyWith(color: palette.ink),
            ),
            OrbitStatusBadge(
              label: signed ? 'Aprovado e assinado' : 'Pendente',
              tone: tone,
            ),
          ],
        ),
        if (signedAt != null || expiresAt != null) ...[
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            signedAt != null
                ? 'Assinado em ${format.shortDateTimeOf(signedAt)}${proposal.signerName == null ? '' : ' por ${proposal.signerName}'}'
                : 'Disponível para assinar até ${format.shortDateTimeOf(expiresAt!)}',
            style: OrbitType.caption.copyWith(color: palette.inkMuted),
          ),
        ],
      ],
    );
  }
}

class _QuoteSignScreen extends ConsumerStatefulWidget {
  const _QuoteSignScreen({required this.proposal});

  final PortalQuoteProposal proposal;

  @override
  ConsumerState<_QuoteSignScreen> createState() => _QuoteSignScreenState();
}

class _QuoteResponseDialog extends StatelessWidget {
  _QuoteResponseDialog({required this.changes, required this.name});

  final bool changes;
  final String name;
  final _form = GlobalKey<FormState>();

  @override
  Widget build(BuildContext context) {
    var signer = name;
    var reason = '';
    return AlertDialog(
      scrollable: true,
      title: Text(changes ? 'Pedir alterações' : 'Recusar orçamento'),
      content: Form(
        key: _form,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              changes
                  ? 'Descreva o que a empresa deve revisar antes de reenviar a proposta.'
                  : 'Sua resposta será enviada à empresa com o motivo informado.',
            ),
            const SizedBox(height: OrbitSpacing.md),
            TextFormField(
              initialValue: name,
              maxLength: 180,
              decoration: const InputDecoration(
                labelText: 'Seu nome',
                counterText: '',
              ),
              validator: (value) =>
                  (value ?? '').trim().length < 3 ? 'Informe seu nome.' : null,
              onSaved: (value) => signer = value!.trim(),
            ),
            const SizedBox(height: OrbitSpacing.sm),
            TextFormField(
              minLines: 3,
              maxLines: 5,
              maxLength: 2000,
              decoration: InputDecoration(
                labelText: changes
                    ? 'O que precisa mudar?'
                    : 'Motivo da recusa',
                alignLabelWithHint: true,
              ),
              validator: (value) => (value ?? '').trim().length < 5
                  ? 'Descreva o motivo (ao menos 5 caracteres).'
                  : null,
              onSaved: (value) => reason = value!.trim(),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Voltar'),
        ),
        FilledButton(
          style: changes
              ? null
              : FilledButton.styleFrom(backgroundColor: context.orbit.danger),
          onPressed: () {
            if (!_form.currentState!.validate()) return;
            _form.currentState!.save();
            Navigator.pop(context, (name: signer, reason: reason));
          },
          child: Text(changes ? 'Enviar pedido' : 'Confirmar recusa'),
        ),
      ],
    );
  }
}

class _QuoteSignScreenState extends ConsumerState<_QuoteSignScreen> {
  final _form = GlobalKey<FormState>();
  final _pad = OrbitSignatureController();
  final _document = TextEditingController();
  late final TextEditingController _name;
  bool _consent = false;
  bool _useStored = false;
  String? _progress;
  String? _error;
  bool get _sending => _progress != null;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(
      text: ref.read(portalMeProvider)?.displayName,
    );
  }

  @override
  void dispose() {
    _name.dispose();
    _document.dispose();
    _pad.dispose();
    super.dispose();
  }

  Future<void> _approve({required bool useStored}) async {
    if (_sending || !_consent || !_form.currentState!.validate()) return;
    FocusManager.instance.primaryFocus?.unfocus();
    final repository = ref.read(portalRepositoryProvider);
    final signerName = _name.text.trim();
    final signerDocument = _document.text.trim();
    setState(() {
      _progress = 'Registrando assinatura…';
      _error = null;
    });
    try {
      final signature = useStored
          ? await repository.storedSignature()
          : await _pad.exportar();
      if (!mounted) return;
      if (signature == null) {
        setState(() {
          _error = useStored
              ? 'A assinatura salva não está disponível. Desenhe uma nova.'
              : 'Desenhe sua assinatura para aprovar.';
          _useStored = false;
        });
        return;
      }
      final evidence = await ref
          .read(signatureEvidenceCollectorProvider)
          .collect();
      if (!mounted || ref.read(portalRepositoryProvider) != repository) return;
      await repository.approveQuote(
        widget.proposal.id,
        signerName: signerName,
        signerDocument: signerDocument,
        signaturePng: signature,
        evidence: evidence,
      );
      if (!mounted || ref.read(portalRepositoryProvider) != repository) return;
      ref.invalidate(portalQuoteProposalsProvider);
      ref.invalidate(portalDocumentsProvider);
      final messages = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      messages.showSnackBar(
        const SnackBar(content: Text('Orçamento aprovado e assinado.')),
      );
    } on Object catch (error) {
      if (!mounted) return;
      ref.invalidate(portalQuoteProposalsProvider);
      setState(() {
        _error = OrbitException.publicCopyForAny(
          error,
          prefixo: 'Não foi possível assinar o orçamento.',
        );
      });
    } finally {
      if (mounted) setState(() => _progress = null);
    }
  }

  Future<void> _respond({required bool changes}) async {
    final response = await showDialog<({String name, String reason})>(
      context: context,
      builder: (_) => _QuoteResponseDialog(changes: changes, name: _name.text),
    );
    if (!mounted || _sending || response == null) return;
    final repository = ref.read(portalRepositoryProvider);
    setState(() {
      _progress = 'Enviando resposta…';
      _error = null;
    });
    try {
      await repository.respondToQuote(
        widget.proposal.id,
        requestChanges: changes,
        signerName: response.name,
        reason: response.reason,
      );
      if (!mounted || ref.read(portalRepositoryProvider) != repository) return;
      ref.invalidate(portalQuoteProposalsProvider);
      ref.invalidate(portalDocumentsProvider);
      final messages = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      messages.showSnackBar(
        SnackBar(
          content: Text(
            changes ? 'Pedido de alterações enviado.' : 'Orçamento recusado.',
          ),
        ),
      );
    } on Object catch (error) {
      if (!mounted) return;
      ref.invalidate(portalQuoteProposalsProvider);
      setState(() => _error = OrbitException.publicCopyForAny(error));
    } finally {
      if (mounted) setState(() => _progress = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final profile = ref.watch(portalProfileProvider).valueOrNull;
    final proposals = ref.watch(portalQuoteProposalsProvider).valueOrNull;
    final isStale =
        !_sending &&
        proposals != null &&
        !proposals.pending.any((proposal) => proposal.id == widget.proposal.id);
    final hasStored = profile?.signature.available ?? false;
    final useStored = hasStored && _useStored;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(
        title: const Text('Revisar orçamento', style: OrbitType.sectionTitle),
      ),
      body: isStale
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(OrbitSpacing.gutter),
                child: OrbitEmptyState(
                  icon: Icons.description_outlined,
                  title: 'Esta proposta não está mais pendente',
                  description:
                      'Volte a Documentos para conferir a versão disponível.',
                  action: OutlinedButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: const Text('Voltar a Documentos'),
                  ),
                ),
              ),
            )
          : SafeArea(
              top: false,
              child: Form(
                key: _form,
                child: ListView(
                  padding: const EdgeInsets.all(OrbitSpacing.gutter),
                  children: [
                    PortalCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _ProposalSummary(proposal: widget.proposal),
                          const SizedBox(height: OrbitSpacing.md),
                          OutlinedButton.icon(
                            onPressed: _sending
                                ? null
                                : () => _openProposal(
                                    context,
                                    ref,
                                    widget.proposal,
                                  ),
                            icon: const Icon(Icons.picture_as_pdf_outlined),
                            label: const Text('Conferir PDF'),
                          ),
                          const SizedBox(height: OrbitSpacing.xs),
                          Wrap(
                            spacing: OrbitSpacing.sm,
                            runSpacing: OrbitSpacing.xs,
                            children: [
                              TextButton.icon(
                                onPressed: _sending
                                    ? null
                                    : () => _respond(changes: true),
                                icon: const Icon(Icons.edit_note_outlined),
                                label: const Text('Pedir alterações'),
                              ),
                              TextButton.icon(
                                onPressed: _sending
                                    ? null
                                    : () => _respond(changes: false),
                                icon: const Icon(Icons.close),
                                label: const Text('Recusar'),
                                style: TextButton.styleFrom(
                                  foregroundColor: palette.danger,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: OrbitSpacing.lg),
                    PortalCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const PortalBlockTitle('Quem assina'),
                          TextFormField(
                            controller: _name,
                            enabled: !_sending,
                            textCapitalization: TextCapitalization.words,
                            textInputAction: TextInputAction.next,
                            maxLength: 180,
                            decoration: const InputDecoration(
                              labelText: 'Nome completo',
                              counterText: '',
                            ),
                            validator: (value) =>
                                (value ?? '').trim().length < 3
                                ? 'Informe o nome de quem assina.'
                                : null,
                          ),
                          const SizedBox(height: OrbitSpacing.sm),
                          TextFormField(
                            controller: _document,
                            enabled: !_sending,
                            maxLength: 40,
                            decoration: const InputDecoration(
                              labelText: 'CPF/CNPJ',
                              helperText: 'Opcional',
                              counterText: '',
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: OrbitSpacing.md),
                    PortalCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const PortalBlockTitle('Aprovar e assinar'),
                          if (hasStored)
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: OrbitSpacing.sm,
                              ),
                              child: Wrap(
                                spacing: OrbitSpacing.sm,
                                runSpacing: OrbitSpacing.xs,
                                children: [
                                  ChoiceChip(
                                    label: const Text('Desenhar assinatura'),
                                    selected: !useStored,
                                    onSelected: _sending
                                        ? null
                                        : (_) => setState(
                                            () => _useStored = false,
                                          ),
                                  ),
                                  ChoiceChip(
                                    label: const Text('Usar assinatura salva'),
                                    selected: useStored,
                                    onSelected: _sending
                                        ? null
                                        : (_) =>
                                              setState(() => _useStored = true),
                                  ),
                                ],
                              ),
                            ),
                          if (useStored)
                            const Text(
                              'A assinatura do seu perfil será aplicada ao orçamento.',
                            ),
                          if (!useStored) ...[
                            OrbitSignaturePad(
                              controller: _pad,
                              enabled: !_sending,
                            ),
                            Align(
                              alignment: Alignment.centerRight,
                              child: TextButton(
                                onPressed: _sending ? null : _pad.limpar,
                                child: const Text('Limpar assinatura'),
                              ),
                            ),
                          ],
                          CheckboxListTile(
                            contentPadding: EdgeInsets.zero,
                            controlAffinity: ListTileControlAffinity.leading,
                            title: const Text(
                              'Li a proposta e autorizo este orçamento.',
                            ),
                            value: _consent,
                            onChanged: _sending
                                ? null
                                : (value) =>
                                      setState(() => _consent = value ?? false),
                          ),
                          Text(
                            'A localização é opcional e serve para registrar a origem da assinatura.',
                            style: OrbitType.caption.copyWith(
                              color: palette.inkMuted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: OrbitSpacing.sm),
                      Semantics(
                        liveRegion: true,
                        child: Text(
                          _error!,
                          style: TextStyle(color: palette.danger),
                        ),
                      ),
                    ],
                    const SizedBox(height: OrbitSpacing.md),
                    FilledButton.icon(
                      onPressed: _sending || !_consent
                          ? null
                          : () => _approve(useStored: useStored),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 52),
                      ),
                      icon: _sending
                          ? const SizedBox.square(
                              dimension: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.draw_outlined),
                      label: Text(_progress ?? 'Assinar e aprovar'),
                    ),
                  ],
                ),
              ),
            ),
    );
  }
}
