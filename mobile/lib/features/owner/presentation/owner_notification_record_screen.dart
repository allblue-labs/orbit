import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../../customers/application/customer_write_providers.dart';
import '../../documents/application/documents_providers.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart' show ownerString;

enum _PdfAction { open, share, save }

enum OwnerNotificationRecordKind {
  pmocContract('pmoc', 'Contrato'),
  quoteResponse('quotes', 'Resposta do orçamento');

  const OwnerNotificationRecordKind(this.area, this.title);
  final String area;
  final String title;
}

final _recordProvider = FutureProvider.autoDispose
    .family<OwnerRow?, (OwnerNotificationRecordKind, String)>((ref, key) {
      final (kind, id) = key;
      final repository = ref.watch(ownerRepositoryProvider);
      final encoded = Uri.encodeComponent(id);
      return switch (kind) {
        OwnerNotificationRecordKind.pmocContract => repository.read(
          '/pmoc/plans/$encoded',
        ),
        OwnerNotificationRecordKind.quoteResponse => repository.readOptional(
          '/quotes/$encoded/customer-response',
        ),
      };
    });

class OwnerNotificationRecordScreen extends ConsumerStatefulWidget {
  const OwnerNotificationRecordScreen({
    super.key,
    required this.recordId,
    required this.kind,
  });

  final String recordId;
  final OwnerNotificationRecordKind kind;

  @override
  ConsumerState<OwnerNotificationRecordScreen> createState() =>
      _OwnerNotificationRecordScreenState();
}

class _OwnerNotificationRecordScreenState
    extends ConsumerState<OwnerNotificationRecordScreen> {
  bool _opening = false;

  Future<void> _openPdf(_PdfAction action, BuildContext button) async {
    if (_opening) return;
    setState(() => _opening = true);
    final owner = ref.read(ownerRepositoryProvider);
    final quote = ref.read(mobileQuoteRepositoryProvider);
    final delivery = ref.read(documentDeliveryProvider);
    final sharing = ref.read(documentSharingProvider);
    final box = button.findRenderObject();
    final origin = box is RenderBox && box.hasSize
        ? box.localToGlobal(Offset.zero) & box.size
        : null;
    final downloader = DocumentDownloader(
      repository: ref.read(artifactRepositoryProvider),
      files: ref.read(documentFileStoreProvider),
    );
    final pmoc = widget.kind == OwnerNotificationRecordKind.pmocContract;
    final id = widget.recordId;
    try {
      final fileName = pmoc ? 'contrato-pmoc.pdf' : 'orcamento.pdf';
      final download = downloader.fetchBytes(
        load: () => pmoc ? owner.pmocContractPdf(id) : quote.download(id),
        fileName: fileName,
      );
      if (action == _PdfAction.share) {
        await for (final state in sharing.shareDownloaded(
          download: download,
          subject: widget.kind.title,
          origin: origin,
        )) {
          if (state.error != null) throw state.error!;
        }
        return;
      }
      await for (final state in download) {
        if (!mounted) return;
        if (state.error != null) throw state.error!;
        if (state.path case final path?) {
          final result = action == _PdfAction.open
              ? await delivery.open(path)
              : await delivery.saveAs(path: path, fileName: fileName);
          if (action == _PdfAction.save) {
            await downloader.discard(path);
            if (mounted && result.phase == DownloadPhase.saved) {
              ScaffoldMessenger.of(
                context,
              ).showSnackBar(const SnackBar(content: Text('Documento salvo.')));
            }
          }
          if (result.error != null) throw result.error!;
        }
      }
    } on Object catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(OrbitException.publicCopyForAny(error))),
        );
      }
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final key = (widget.kind, widget.recordId);
    final access = ref.watch(ownerAccessProvider);
    final allowed =
        access.valueOrNull?.areas.contains(widget.kind.area) == true;
    final record = allowed ? ref.watch(_recordProvider(key)) : null;
    final pmoc = widget.kind == OwnerNotificationRecordKind.pmocContract;
    final error = access.error ?? record?.error;
    return Scaffold(
      appBar: AppBar(title: Text(pmoc ? 'Contrato PMOC' : widget.kind.title)),
      body: SafeArea(
        top: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 600),
            child: ListView(
              padding: const EdgeInsets.all(OrbitSpacing.lg),
              children: [
                if (error != null)
                  SectionError(
                    error: error,
                    onRetry: () => allowed
                        ? ref.invalidate(_recordProvider(key))
                        : ref.invalidate(ownerAccessProvider),
                  )
                else if (access.isLoading || record?.isLoading == true)
                  const SectionLoading(lines: 3)
                else if (!allowed)
                  const OrbitEmptyState(
                    icon: Icons.lock_outline,
                    title: 'Sem acesso a este registro',
                  )
                else ...[
                  if (record?.valueOrNull case final row?)
                    OrbitCard(
                      child: SectionBlock(
                        title: pmoc
                            ? ownerString(row, 'name') ?? 'Plano de PMOC'
                            : 'Resposta mais recente',
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (pmoc) ...[
                              if (ownerString(row, 'code') case final code?)
                                Text(code),
                              if (ownerString(ownerRow(row['customer']), 'name')
                                  case final customer?)
                                Text(customer),
                            ] else ...[
                              Text(switch (row['decision']) {
                                'APPROVE' => 'Aprovado',
                                'REJECT' => 'Recusado',
                                'REQUEST_CHANGES' => 'Alterações solicitadas',
                                _ => 'Aguardando resposta',
                              }),
                              if (ownerString(row, 'signerName')
                                  case final name?)
                                Text(name),
                              if (DateTime.tryParse(
                                    ownerString(row, 'respondedAt') ?? '',
                                  )
                                  case final date?)
                                Text(OrbitFormat.of(context).dateHourOf(date)),
                              if (ownerString(row, 'reason') case final reason?)
                                Text(reason),
                            ],
                          ],
                        ),
                      ),
                    )
                  else
                    const Text('Nenhuma resposta disponível.'),
                  const SizedBox(height: OrbitSpacing.lg),
                  FilledButton.icon(
                    onPressed: _opening
                        ? null
                        : () => _openPdf(_PdfAction.open, context),
                    icon: const Icon(Icons.picture_as_pdf_outlined),
                    label: const Text('Abrir PDF'),
                  ),
                  const SizedBox(height: OrbitSpacing.sm),
                  for (final (action, label, icon) in const [
                    (_PdfAction.share, 'Compartilhar', Icons.share_outlined),
                    (_PdfAction.save, 'Baixar', Icons.download_outlined),
                  ]) ...[
                    Builder(
                      builder: (button) => OutlinedButton.icon(
                        onPressed: _opening
                            ? null
                            : () => _openPdf(action, button),
                        icon: Icon(icon),
                        label: Text(label),
                      ),
                    ),
                    const SizedBox(height: OrbitSpacing.sm),
                  ],
                  if (_opening)
                    const LinearProgressIndicator(
                      semanticsLabel: 'Carregando PDF',
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
