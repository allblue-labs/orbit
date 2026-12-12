import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/widgets/section_states.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../../customers/application/customer_write_providers.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart' show ownerString;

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

  Future<void> _openPdf() async {
    if (_opening) return;
    setState(() => _opening = true);
    final owner = ref.read(ownerRepositoryProvider);
    final quote = ref.read(mobileQuoteRepositoryProvider);
    final delivery = ref.read(documentDeliveryProvider);
    final downloader = DocumentDownloader(
      repository: ref.read(artifactRepositoryProvider),
      files: ref.read(documentFileStoreProvider),
    );
    final pmoc = widget.kind == OwnerNotificationRecordKind.pmocContract;
    final id = widget.recordId;
    try {
      await for (final state in downloader.fetchBytes(
        load: () => pmoc ? owner.pmocContractPdf(id) : quote.download(id),
        fileName: pmoc ? 'contrato-pmoc.pdf' : 'orcamento.pdf',
      )) {
        if (!mounted) return;
        if (state.error != null) throw state.error!;
        if (state.path case final path?) {
          final result = await delivery.open(path);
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
      appBar: AppBar(title: Text(widget.kind.title)),
      body: ListView(
        padding: const EdgeInsets.all(16),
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
              SectionBlock(
                title: pmoc
                    ? ownerString(row, 'name') ?? 'Plano de PMOC'
                    : 'Resposta mais recente',
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (pmoc) ...[
                      if (ownerString(row, 'code') case final code?) Text(code),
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
                      if (ownerString(row, 'signerName') case final name?)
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
              )
            else
              const Text('Nenhuma resposta disponível.'),
            FilledButton.icon(
              onPressed: _opening ? null : _openPdf,
              icon: const Icon(Icons.picture_as_pdf_outlined),
              label: Text(
                _opening
                    ? 'Abrindo…'
                    : pmoc
                    ? 'Abrir contrato'
                    : 'Abrir orçamento',
              ),
            ),
          ],
        ],
      ),
    );
  }
}
