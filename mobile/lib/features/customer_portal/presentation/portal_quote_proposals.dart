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

class PortalQuoteProposalsSection extends ConsumerWidget {
  const PortalQuoteProposalsSection({super.key});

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
            if (proposals.pending.isEmpty && proposals.signed.isEmpty) {
              return const SizedBox.shrink();
            }
            return Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (proposals.pending.isNotEmpty) ...[
                    const PortalBlockTitle('Aguardando aprovação'),
                    PortalCardList(
                      children: [
                        for (final proposal in proposals.pending)
                          _ProposalCard(proposal: proposal),
                      ],
                    ),
                  ],
                  if (proposals.signed.isNotEmpty) ...[
                    if (proposals.pending.isNotEmpty)
                      const SizedBox(height: OrbitSpacing.md),
                    const PortalBlockTitle('Orçamentos assinados'),
                    PortalCardList(
                      children: [
                        for (final proposal in proposals.signed)
                          _ProposalCard(proposal: proposal),
                      ],
                    ),
                  ],
                ],
              ),
            );
          },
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
  download: () => ref.read(portalRepositoryProvider).quoteDocument(proposal.id),
  fileName: 'orcamento-${proposal.code}.pdf',
  subject: 'Orçamento ${proposal.code}',
);

class _ProposalCard extends ConsumerWidget {
  const _ProposalCard({required this.proposal});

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
              label: const Text('Revisar e assinar'),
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

class _QuoteSignScreenState extends ConsumerState<_QuoteSignScreen> {
  final _form = GlobalKey<FormState>();
  final _pad = OrbitSignatureController();
  final _document = TextEditingController();
  late final TextEditingController _name;
  bool _consent = false;
  bool _useStored = false;
  bool _sending = false;
  String? _error;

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
      _sending = true;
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
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final profile = ref.watch(portalProfileProvider).valueOrNull;
    final hasStored = profile?.signature.available ?? false;
    final useStored = hasStored && _useStored;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(
        title: const Text('Assinar orçamento', style: OrbitType.sectionTitle),
      ),
      body: SafeArea(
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
                          : () => _openProposal(context, ref, widget.proposal),
                      icon: const Icon(Icons.picture_as_pdf_outlined),
                      label: const Text('Conferir PDF'),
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
                      validator: (value) => (value ?? '').trim().length < 3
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
                    const PortalBlockTitle('Assinatura'),
                    if (hasStored)
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Usar assinatura salva no perfil'),
                        value: useStored,
                        onChanged: _sending
                            ? null
                            : (value) => setState(() => _useStored = value),
                      ),
                    if (!useStored) ...[
                      OrbitSignaturePad(controller: _pad, enabled: !_sending),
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
                  child: Text(_error!, style: TextStyle(color: palette.danger)),
                ),
              ],
              const SizedBox(height: OrbitSpacing.md),
              FilledButton.icon(
                onPressed: _sending || !_consent
                    ? null
                    : () => _approve(useStored: useStored),
                style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
                icon: _sending
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.draw_outlined),
                label: Text(
                  _sending ? 'Registrando assinatura…' : 'Assinar e aprovar',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
