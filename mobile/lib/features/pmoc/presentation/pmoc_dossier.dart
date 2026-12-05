/// Dossiê da instalação para fiscalização, pedido pelo app.
///
/// O mesmo ZIP da web: plano, relatórios emitidos no período (os PDFs
/// originais, com SHA-256), qualidade do ar, devoluções do RT e o LEIA-ME com
/// o que falta. O app pede o período, acompanha a geração e abre o "Salvar
/// como" do sistema — o arquivo temporário é apagado em seguida.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../application/pmoc_providers.dart';

/// Período máximo, o mesmo do servidor.
const pmocDossierMaxDays = 5 * 366;

String pmocDay(DateTime day) =>
    '${day.year.toString().padLeft(4, '0')}-'
    '${day.month.toString().padLeft(2, '0')}-'
    '${day.day.toString().padLeft(2, '0')}';

/// Sugestão inicial: os últimos doze meses até hoje.
DateTimeRange pmocDossierDefaultRange(DateTime today) {
  final end = DateTime(today.year, today.month, today.day);
  return DateTimeRange(
    start: DateTime(end.year - 1, end.month, end.day + 1),
    end: end,
  );
}

/// Motivo da recusa, ou `null` quando o período pode ser pedido.
String? pmocDossierRangeProblem(DateTimeRange range, DateTime today) {
  final end = DateTime(today.year, today.month, today.day);
  if (range.end.isAfter(end)) return 'O período não pode terminar no futuro.';
  if (range.end.difference(range.start).inDays + 1 > pmocDossierMaxDays) {
    return 'O período máximo de um dossiê é de cinco anos.';
  }
  return null;
}

class PmocDossierButton extends ConsumerStatefulWidget {
  const PmocDossierButton({super.key, required this.planId});

  final String planId;

  @override
  ConsumerState<PmocDossierButton> createState() => _PmocDossierButtonState();
}

class _PmocDossierButtonState extends ConsumerState<PmocDossierButton> {
  bool _busy = false;

  void _say(String message) => ScaffoldMessenger.maybeOf(
    context,
  )?.showSnackBar(SnackBar(content: Text(message)));

  Future<void> _request() async {
    final today = DateTime.now();
    final range = await showDateRangePicker(
      context: context,
      firstDate: DateTime(today.year - 10),
      lastDate: DateTime(today.year, today.month, today.day),
      initialDateRange: pmocDossierDefaultRange(today),
      helpText: 'Período do dossiê',
      saveText: 'Gerar',
    );
    if (!mounted || range == null) return;
    final problem = pmocDossierRangeProblem(range, today);
    if (problem != null) return _say(problem);

    setState(() => _busy = true);
    final files = ref.read(documentFileStoreProvider);
    final delivery = ref.read(documentDeliveryProvider);
    try {
      final dossier = await ref
          .read(pmocRepositoryProvider)
          .exportDossier(
            widget.planId,
            from: pmocDay(range.start),
            to: pmocDay(range.end),
          );
      final path = await files.write(dossier.fileName, dossier.bytes);
      try {
        final saved = await delivery.saveAs(
          path: path,
          fileName: dossier.fileName,
        );
        if (!mounted) return;
        switch (saved.phase) {
          case DownloadPhase.saved:
            _say('Dossiê salvo.');
          case DownloadPhase.error:
            _say(OrbitException.publicCopyForAny(saved.error));
          default:
            break;
        }
      } finally {
        await files.delete(path);
      }
    } catch (error) {
      if (mounted) _say(OrbitException.publicCopyForAny(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    if (session == null ||
        !session.hasPermission('pmoc.read') ||
        !session.hasCapability('pmoc.read')) {
      return const SizedBox.shrink();
    }
    return OutlinedButton.icon(
      onPressed: _busy ? null : _request,
      icon: _busy
          ? const SizedBox.square(
              dimension: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.folder_zip_outlined),
      label: Text(_busy ? 'Montando dossiê…' : 'Dossiê para fiscalização'),
    );
  }
}
