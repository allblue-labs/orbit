/// Contratos de PMOC na área do cliente.
///
/// Duas listas: o que aguarda a assinatura do cliente e o que já foi assinado,
/// pronto para baixar. A solicitação nasce quando a empresa envia o contrato
/// para assinatura — o mesmo envio que gera o link — e o cliente assina por
/// aqui, já identificado pela sessão, sem depender do link.
library;

import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_signature_pad.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../application/portal_providers.dart';
import '../application/portal_session.dart';
import '../data/portal_contracts.dart';
import 'portal_common.dart';
import 'portal_widgets.dart';
import '../../../core/location/signature_evidence.dart';

class PortalContractsPage extends ConsumerWidget {
  const PortalContractsPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final contratos = ref.watch(portalContractsProvider);

    return RefreshIndicator(
      onRefresh: () async {
        ref.invalidate(portalContractsProvider);
        await ref.read(portalContractsProvider.future);
      },
      child: ListView(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.gutter,
          OrbitSpacing.md,
          OrbitSpacing.gutter,
          OrbitSpacing.xl,
        ),
        children: [
          contratos.when(
            loading: () => const SectionLoading(lines: 4),
            error: (error, _) => SectionError(
              error: error,
              onRetry: () => ref.invalidate(portalContractsProvider),
            ),
            data: (dados) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                OrbitSection(
                  title: 'Aguardando sua assinatura',
                  count: dados.pending.length,
                  child: dados.pending.isEmpty
                      ? const SectionEmpty(
                          icon: Icons.task_alt_outlined,
                          message:
                              'Nenhum contrato aguardando. Quando a empresa enviar um contrato para você assinar, ele aparece aqui.',
                        )
                      : PortalCardList(
                          children: [
                            for (final contrato in dados.pending)
                              _ContractCard(contract: contrato),
                          ],
                        ),
                ),
                const SizedBox(height: OrbitSpacing.lg),
                OrbitSection(
                  title: 'Contratos assinados',
                  count: dados.signed.length,
                  child: dados.signed.isEmpty
                      ? const SectionEmpty(
                          icon: Icons.handshake_outlined,
                          message:
                              'Os contratos que você assinar ficam aqui, prontos para baixar.',
                        )
                      : PortalCardList(
                          children: [
                            for (final contrato in dados.signed)
                              _ContractCard(contract: contrato),
                          ],
                        ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// O aviso da tela inicial: há contrato esperando o cliente.
class PortalPendingContractsBanner extends ConsumerWidget {
  const PortalPendingContractsBanner({super.key, required this.onOpen});

  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final pendentes =
        ref.watch(portalContractsProvider).valueOrNull?.pending.length ?? 0;
    if (pendentes == 0) return const SizedBox.shrink();
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
      child: PortalCard(
        onTap: onOpen,
        child: Row(
          children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(
                color: palette.warningSoft,
                borderRadius: OrbitRadius.field,
              ),
              child: Icon(Icons.draw_outlined, color: palette.warning),
            ),
            const SizedBox(width: OrbitSpacing.ms),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    pendentes == 1
                        ? '1 contrato aguardando sua assinatura'
                        : '$pendentes contratos aguardando sua assinatura',
                    style: OrbitType.itemTitle.copyWith(color: palette.ink),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'Leia e assine pelo app, em poucos toques.',
                    style: OrbitType.caption.copyWith(color: palette.inkMuted),
                  ),
                ],
              ),
            ),
            Icon(Icons.chevron_right_rounded, color: palette.inkSubtle),
          ],
        ),
      ),
    );
  }
}

String _fileName(PortalContract contract) => contract.isPending
    ? 'contrato-${contract.planCode}.pdf'
    : 'contrato-${contract.planCode}-assinado.pdf';

Future<void> _openPdf(
  BuildContext context,
  WidgetRef ref,
  PortalContract contract,
) => openPortalPdf(
  context,
  ref,
  download: () =>
      ref.read(portalRepositoryProvider).contractDocument(contract.id),
  fileName: _fileName(contract),
  subject: 'Contrato ${contract.planCode}',
);

class _ContractCard extends ConsumerWidget {
  const _ContractCard({required this.contract});

  final PortalContract contract;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final vigencia = contract.endsOn == null
        ? 'A partir de ${portalDate(contract.startsOn)}'
        : '${portalDate(contract.startsOn)} a ${portalDate(contract.endsOn)}';

    return PortalCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      contract.planName.isEmpty
                          ? 'Contrato de PMOC'
                          : contract.planName,
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      [
                        'PMOC ${contract.planCode}',
                        if (contract.emitterName.isNotEmpty)
                          contract.emitterName,
                      ].join(' · '),
                      style: OrbitType.caption.copyWith(
                        color: palette.inkMuted,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: OrbitSpacing.sm),
              OrbitStatusBadge(
                label: contract.isPending
                    ? 'Aguardando'
                    : contract.superseded
                    ? 'Versão anterior'
                    : 'Assinado',
                tone: contract.isPending
                    ? OrbitTone.warning
                    : contract.superseded
                    ? OrbitTone.neutral
                    : OrbitTone.success,
              ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.ms),
          _Fact(icon: Icons.event_outlined, text: 'Vigência: $vigencia'),
          if (contract.frequency.isNotEmpty)
            _Fact(
              icon: Icons.autorenew_rounded,
              text: 'Manutenção: ${contract.frequency}',
            ),
          if (contract.coveredEquipment > 0)
            _Fact(
              icon: Icons.ac_unit_rounded,
              text: contract.coveredEquipment == 1
                  ? '1 equipamento coberto'
                  : '${contract.coveredEquipment} equipamentos cobertos',
            ),
          if (contract.isPending)
            _Fact(
              icon: Icons.schedule_rounded,
              text: 'Assine até ${portalDate(contract.expiresAt)}',
            )
          else
            _Fact(
              icon: Icons.verified_outlined,
              text:
                  'Assinado em ${portalDateTime(contract.signedAt)}'
                  '${contract.signerName == null ? '' : ' por ${contract.signerName}'}',
            ),
          if (contract.superseded)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.xs),
              child: Text(
                'O plano mudou depois desta assinatura. Este é o registro do '
                'que foi assinado naquela versão.',
                style: OrbitType.caption.copyWith(color: palette.inkMuted),
              ),
            ),
          const SizedBox(height: OrbitSpacing.md),
          if (contract.isPending)
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _openPdf(context, ref, contract),
                    icon: const Icon(Icons.description_outlined),
                    label: const Text('Ler contrato'),
                  ),
                ),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  child: FilledButton.icon(
                    key: Key('portal.contract.sign.${contract.id}'),
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        fullscreenDialog: true,
                        builder: (_) =>
                            PortalContractSignScreen(contract: contract),
                      ),
                    ),
                    icon: const Icon(Icons.draw_outlined),
                    label: const Text('Assinar'),
                  ),
                ),
              ],
            )
          else
            OutlinedButton.icon(
              onPressed: () => _openPdf(context, ref, contract),
              icon: const Icon(Icons.download_rounded),
              label: const Text('Baixar contrato assinado'),
            ),
        ],
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(top: OrbitSpacing.xs),
      child: Row(
        children: [
          Icon(icon, size: 16, color: palette.inkSubtle),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: OrbitType.caption.copyWith(color: palette.inkMuted),
            ),
          ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Assinar                                                             */
/* ------------------------------------------------------------------ */

class PortalContractSignScreen extends ConsumerStatefulWidget {
  const PortalContractSignScreen({super.key, required this.contract});

  final PortalContract contract;

  @override
  ConsumerState<PortalContractSignScreen> createState() =>
      _PortalContractSignScreenState();
}

class _PortalContractSignScreenState
    extends ConsumerState<PortalContractSignScreen> {
  final _form = GlobalKey<FormState>();
  late final TextEditingController _name;
  final _document = TextEditingController();
  final _pad = OrbitSignatureController();

  bool _read = false;
  bool _accepted = false;
  bool _sending = false;

  /// `true` = usar a assinatura guardada no perfil; `false` = desenhar agora.
  bool? _useStored;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(
      text: ref.read(portalMeProvider)?.displayName ?? '',
    );
  }

  @override
  void dispose() {
    _name.dispose();
    _document.dispose();
    _pad.dispose();
    super.dispose();
  }

  Future<void> _readContract() async {
    await _openPdf(context, ref, widget.contract);
    if (mounted) setState(() => _read = true);
  }

  void _say(String message) => ScaffoldMessenger.maybeOf(
    context,
  )?.showSnackBar(SnackBar(content: Text(message)));

  Future<void> _submit(bool hasStored) async {
    if (_sending) return;
    if (!(_form.currentState?.validate() ?? false)) return;
    if (!_accepted) {
      _say('Marque que leu o contrato e concorda com ele.');
      return;
    }
    final useStored = _useStored ?? hasStored;
    final contractId = widget.contract.id;
    final signerName = _name.text.trim();
    final signerDocument = _document.text.trim();
    setState(() => _sending = true);
    try {
      final draft = useStored ? null : await _pad.exportar();
      if (!mounted) return;
      if (!useStored && draft == null) {
        _say('Desenhe a sua assinatura no quadro.');
        return;
      }
      final evidence = await ref
          .read(signatureEvidenceCollectorProvider)
          .collect();
      if (!mounted || widget.contract.id != contractId) return;
      final repository = ref.read(portalRepositoryProvider);
      final Uint8List? png = useStored
          ? await repository.storedSignature()
          : draft;
      if (!mounted || widget.contract.id != contractId) return;
      if (png == null) {
        _say(
          useStored
              ? 'Não foi possível usar a assinatura guardada. Desenhe a assinatura.'
              : 'Desenhe a sua assinatura no quadro.',
        );
        if (useStored && mounted) setState(() => _useStored = false);
        return;
      }

      final result = await repository.signContract(
        contractId,
        signerName: signerName,
        signerDocument: signerDocument,
        signaturePng: png,
        evidence: evidence,
      );
      if (!mounted || widget.contract.id != contractId) return;
      ref
        ..invalidate(portalContractsProvider)
        ..invalidate(portalSummaryProvider);
      if (!mounted) return;
      if (!result.signed) {
        await showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Não foi possível assinar'),
            content: Text(result.reason ?? ''),
            actions: [
              FilledButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Entendi'),
              ),
            ],
          ),
        );
        if (mounted) Navigator.of(context).pop();
        return;
      }
      Navigator.of(context).pop();
      _say('Contrato assinado. Ele já está em "Contratos assinados".');
    } on Object catch (error) {
      if (!mounted || widget.contract.id != contractId) return;
      _say(
        OrbitException.publicCopyForAny(
          error,
          prefixo: 'Não foi possível assinar o contrato.',
        ),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final contract = widget.contract;
    final profile = ref.watch(portalProfileProvider);
    final hasStored = profile.valueOrNull?.signature.available ?? false;
    final useStored = _useStored ?? hasStored;

    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Assinar contrato')),
      body: Form(
        key: _form,
        child: ListView(
          padding: const EdgeInsets.all(OrbitSpacing.gutter),
          children: [
            PortalCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    contract.planName.isEmpty
                        ? 'Contrato de PMOC'
                        : contract.planName,
                    style: OrbitType.itemTitle.copyWith(color: palette.ink),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    [
                      'PMOC ${contract.planCode}',
                      if (contract.emitterName.isNotEmpty) contract.emitterName,
                    ].join(' · '),
                    style: OrbitType.caption.copyWith(color: palette.inkMuted),
                  ),
                  if (contract.technicalResponsible != null)
                    _Fact(
                      icon: Icons.engineering_outlined,
                      text:
                          'Responsável técnico: ${contract.technicalResponsible}',
                    ),
                  const SizedBox(height: OrbitSpacing.md),
                  OutlinedButton.icon(
                    key: const Key('portal.contract.read'),
                    onPressed: _sending ? null : _readContract,
                    icon: Icon(
                      _read
                          ? Icons.check_circle_outline_rounded
                          : Icons.description_outlined,
                    ),
                    label: Text(
                      _read ? 'Ler o contrato de novo' : 'Ler o contrato (PDF)',
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: OrbitSpacing.lg),
            const PortalBlockTitle('Quem assina'),
            TextFormField(
              key: const Key('portal.contract.name'),
              controller: _name,
              textCapitalization: TextCapitalization.words,
              textInputAction: TextInputAction.next,
              decoration: const InputDecoration(labelText: 'Nome completo'),
              validator: (value) => (value ?? '').trim().length < 3
                  ? 'Informe o nome de quem assina.'
                  : null,
            ),
            const SizedBox(height: OrbitSpacing.sm),
            TextFormField(
              controller: _document,
              keyboardType: TextInputType.number,
              textInputAction: TextInputAction.done,
              decoration: const InputDecoration(
                labelText: 'CPF ou CNPJ (opcional)',
              ),
            ),
            const SizedBox(height: OrbitSpacing.lg),
            const PortalBlockTitle('Assinatura'),
            if (hasStored)
              SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(
                    value: true,
                    label: Text('Usar a guardada'),
                    icon: Icon(Icons.bookmark_outline_rounded),
                  ),
                  ButtonSegment(
                    value: false,
                    label: Text('Desenhar agora'),
                    icon: Icon(Icons.draw_outlined),
                  ),
                ],
                selected: {useStored},
                onSelectionChanged: _sending
                    ? null
                    : (value) => setState(() => _useStored = value.first),
              ),
            const SizedBox(height: OrbitSpacing.sm),
            if (useStored && hasStored)
              _StoredSignature(url: profile.valueOrNull?.signature.url)
            else ...[
              OrbitSignaturePad(
                controller: _pad,
                hint: 'Assine neste espaço',
                enabled: !_sending,
              ),
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: _sending ? null : _pad.limpar,
                  child: const Text('Limpar'),
                ),
              ),
            ],
            const SizedBox(height: OrbitSpacing.md),
            CheckboxListTile(
              key: const Key('portal.contract.accept'),
              value: _accepted,
              onChanged: _sending
                  ? null
                  : (value) => setState(() => _accepted = value ?? false),
              controlAffinity: ListTileControlAffinity.leading,
              contentPadding: EdgeInsets.zero,
              title: Text(
                'Li o contrato e concordo com o plano de manutenção, a '
                'cobertura e as condições descritas.',
                style: OrbitType.body.copyWith(color: palette.ink),
              ),
            ),
            const SizedBox(height: OrbitSpacing.md),
            FilledButton(
              key: const Key('portal.contract.submit'),
              onPressed: _sending ? null : () => _submit(hasStored),
              style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
              child: Text(_sending ? 'Assinando…' : 'Assinar contrato'),
            ),
            const SizedBox(height: OrbitSpacing.sm),
            Text(
              'A assinatura é registrada com data, hora, IP e o aparelho '
              'usado. Também pedimos sua localização (opcional) para comprovar '
              'a origem. O contrato assinado fica disponível para baixar aqui '
              'no app.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }
}

/// A assinatura guardada no perfil, como vai sair no contrato.
class _StoredSignature extends StatelessWidget {
  const _StoredSignature({required this.url});

  final String? url;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      height: 140,
      padding: const EdgeInsets.all(OrbitSpacing.sm),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: OrbitRadius.card,
        border: Border.all(color: palette.border),
      ),
      child: url == null
          ? const SizedBox.shrink()
          : Image.network(
              url!,
              fit: BoxFit.contain,
              semanticLabel: 'Sua assinatura guardada',
              errorBuilder: (context, _, _) => Center(
                child: Text(
                  'A assinatura guardada será usada.',
                  style: OrbitType.caption.copyWith(color: palette.inkMuted),
                ),
              ),
            ),
    );
  }
}
