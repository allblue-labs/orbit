/// Entregar o PDF já baixado e conferido à pessoa: salvar onde ela escolher
/// ou abrir no visualizador do sistema.
///
/// ## Por que não basta "baixar"
///
/// O download grava numa pasta temporária do próprio app — invisível no app
/// Arquivos (iOS) e no gerenciador de arquivos (Android). Dizer "baixado" a
/// partir dali prometia um arquivo que a pessoa nunca encontrava. Agora:
///
/// - **Baixar** abre o "Salvar como" do sistema (Android: criar documento;
///   iOS: Salvar em Arquivos) e só diz "salvo" depois que a pessoa escolhe o
///   lugar. Nenhuma permissão de armazenamento é pedida.
/// - **Visualizar** abre o PDF no visualizador do sistema.
library;

import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:open_filex/open_filex.dart';

import '../../../core/errors/orbit_exception.dart';
import 'document_downloader.dart';

/// A extensão que o "Salvar como" oferece: a do nome do arquivo (`zip` no
/// dossiê do PMOC), ou `pdf` quando o nome não traz uma.
String deliveryExtension(String fileName) {
  final match = RegExp(r'\.([A-Za-z0-9]{1,5})$').firstMatch(fileName);
  return match?.group(1)?.toLowerCase() ?? 'pdf';
}

/// O desfecho, já como a fase que as telas mostram.
class DeliveryResult {
  const DeliveryResult(this.phase, {this.error});

  final DownloadPhase phase;
  final Object? error;
}

abstract interface class DocumentDelivery {
  /// Abre o seletor do sistema para a pessoa escolher onde salvar.
  Future<DeliveryResult> saveAs({
    required String path,
    required String fileName,
  });

  /// Abre o PDF no visualizador do sistema.
  Future<DeliveryResult> open(String path);
}

class SystemDocumentDelivery implements DocumentDelivery {
  const SystemDocumentDelivery();

  @override
  Future<DeliveryResult> saveAs({
    required String path,
    required String fileName,
  }) async {
    try {
      final bytes = await File(path).readAsBytes();
      final destino = await FilePicker.platform.saveFile(
        dialogTitle: 'Salvar documento',
        fileName: fileName,
        type: FileType.custom,
        allowedExtensions: [deliveryExtension(fileName)],
        bytes: bytes,
      );
      return DeliveryResult(
        destino == null ? DownloadPhase.saveCancelled : DownloadPhase.saved,
      );
    } on Object {
      return const DeliveryResult(
        DownloadPhase.error,
        error: OrbitException(
          kind: OrbitErrorKind.parse,
          publicMessage:
              'Não foi possível salvar o documento. Tente de novo ou use Compartilhar.',
          code: 'DOCUMENT_SAVE_FAILED',
        ),
      );
    }
  }

  @override
  Future<DeliveryResult> open(String path) async {
    final resultado = await OpenFilex.open(path, type: 'application/pdf');
    if (resultado.type == ResultType.done) {
      return const DeliveryResult(DownloadPhase.opened);
    }
    return DeliveryResult(
      DownloadPhase.error,
      error: OrbitException(
        kind: OrbitErrorKind.parse,
        publicMessage: resultado.type == ResultType.noAppToOpen
            ? 'Nenhum app para abrir PDF neste aparelho. Use Baixar ou Compartilhar.'
            : 'Não foi possível abrir o documento. Use Baixar ou Compartilhar.',
        code: 'DOCUMENT_OPEN_FAILED',
      ),
    );
  }
}
