/// Ver, baixar e compartilhar um PDF a partir da Área do proprietário.
///
/// O mesmo caminho dos documentos de campo: o arquivo é baixado e conferido
/// antes, e só então vai para o visualizador, para o "Salvar como" ou para a
/// folha de compartilhamento do sistema. Quem chama diz só de onde vêm os
/// bytes (contrato do PMOC, relatório de execução, documento da OS).
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart' show sessionProvider;
import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../../documents/application/document_sharing.dart';
import '../../documents/application/documents_providers.dart';
import '../../documents/application/share_caption.dart';
import 'owner_style.dart';

enum OwnerDocumentAction {
  view('Visualizar', Icons.visibility_outlined, 'Abrir o PDF no aparelho'),
  save('Baixar', Icons.download_outlined, 'Salvar no lugar que você escolher'),
  share('Compartilhar', Icons.ios_share, 'WhatsApp, e-mail e outros apps');

  const OwnerDocumentAction(this.label, this.icon, this.description);
  final String label;
  final IconData icon;
  final String description;
}

/// As três ações, como botões, para uma tela que já mostra o documento.
class OwnerDocumentButtons extends StatefulWidget {
  const OwnerDocumentButtons({
    super.key,
    required this.title,
    required this.fileName,
    required this.fetch,
  });

  final String title;
  final String fileName;
  final Stream<DownloadState> Function(DocumentDownloader downloader) fetch;

  @override
  State<OwnerDocumentButtons> createState() => _OwnerDocumentButtonsState();
}

class _OwnerDocumentButtonsState extends State<OwnerDocumentButtons> {
  OwnerDocumentAction? _running;

  Future<void> _run(OwnerDocumentAction action) async {
    if (_running != null) return;
    setState(() => _running = action);
    try {
      await ownerDeliverDocument(
        context,
        action,
        title: widget.title,
        fileName: widget.fileName,
        fetch: widget.fetch,
      );
    } finally {
      if (mounted) setState(() => _running = null);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final action in OwnerDocumentAction.values) ...[
        if (action != OwnerDocumentAction.view)
          const SizedBox(height: OrbitSpacing.sm),
        (action == OwnerDocumentAction.view
            ? FilledButton.icon
            : OutlinedButton.icon)(
          key: Key('owner-document-${action.name}'),
          onPressed: _running == null ? () => _run(action) : null,
          icon: _running == action
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : Icon(action.icon),
          label: Text(action.label),
        ),
      ],
    ],
  );
}

/// Uma folha com as três ações, para abrir a partir de uma lista.
Future<void> ownerDocumentSheet(
  BuildContext context, {
  required String title,
  String? subtitle,
  required String fileName,
  required Stream<DownloadState> Function(DocumentDownloader downloader) fetch,
}) async {
  final action = await showModalBottomSheet<OwnerDocumentAction>(
    context: context,
    useSafeArea: true,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.gutter,
          0,
          OrbitSpacing.gutter,
          OrbitSpacing.lg,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            OwnerSheetHeader(
              icon: Icons.picture_as_pdf_outlined,
              eyebrow: 'Documento',
              title: title,
              subtitle: subtitle,
            ),
            const SizedBox(height: OrbitSpacing.lg),
            OwnerTileGroup(
              children: [
                for (final action in OwnerDocumentAction.values)
                  OwnerTile(
                    key: Key('owner-document-${action.name}'),
                    icon: action.icon,
                    label: action.label,
                    description: action.description,
                    onTap: () => Navigator.pop(sheet, action),
                  ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
  if (action == null || !context.mounted) return;
  await ownerDeliverDocument(
    context,
    action,
    title: title,
    fileName: fileName,
    fetch: fetch,
  );
}

/// Baixa, confere e entrega o PDF do jeito escolhido.
Future<void> ownerDeliverDocument(
  BuildContext context,
  OwnerDocumentAction action, {
  required String title,
  required String fileName,
  required Stream<DownloadState> Function(DocumentDownloader downloader) fetch,
}) async {
  final container = ProviderScope.containerOf(context, listen: false);
  final messenger = ScaffoldMessenger.maybeOf(context);
  void say(String text) {
    messenger
      ?..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  /* De onde a folha do sistema sai: o iPad exige o retângulo. */
  final box = context.findRenderObject();
  final origin = box is RenderBox && box.hasSize
      ? box.localToGlobal(Offset.zero) & box.size
      : null;

  final files = container.read(documentFileStoreProvider);
  final downloader = DocumentDownloader(
    repository: container.read(artifactRepositoryProvider),
    files: files,
  );
  String? path;
  try {
    await for (final state in fetch(downloader)) {
      if (state.phase == DownloadPhase.error) {
        say(
          OrbitException.publicCopyForAny(
            state.error,
            prefixo: 'Não foi possível baixar o documento.',
          ),
        );
        return;
      }
      if (state.phase == DownloadPhase.availableLocally) path = state.path;
    }
  } on Object catch (error) {
    say(
      OrbitException.publicCopyForAny(
        error,
        prefixo: 'Não foi possível baixar o documento.',
      ),
    );
    return;
  }
  if (path == null) {
    say('Não foi possível baixar o documento.');
    return;
  }

  final delivery = container.read(documentDeliveryProvider);
  switch (action) {
    case OwnerDocumentAction.view:
      final result = await delivery.open(path);
      if (result.error != null) {
        say(OrbitException.publicCopyForAny(result.error));
      }
    case OwnerDocumentAction.save:
      final result = await delivery.saveAs(path: path, fileName: fileName);
      await files.delete(path);
      say(switch (result.phase) {
        DownloadPhase.saved => 'Documento salvo no local escolhido.',
        DownloadPhase.saveCancelled =>
          'Nenhum local escolhido: o documento não foi salvo.',
        _ => OrbitException.publicCopyForAny(result.error),
      });
    case OwnerDocumentAction.share:
      await for (final state
          in container
              .read(documentSharingProvider)
              .shareDownloaded(
                download: Stream.value(
                  DownloadState(
                    phase: DownloadPhase.availableLocally,
                    path: path,
                  ),
                ),
                subject: title,
                text: documentShareCaption(
                  organizationName: container
                      .read(sessionProvider)
                      ?.organization
                      ?.displayName,
                  label: title,
                ),
                origin: origin,
              )) {
        if (state.phase == SharePhase.error) {
          say(OrbitException.publicCopyForAny(state.error));
        }
      }
  }
}
