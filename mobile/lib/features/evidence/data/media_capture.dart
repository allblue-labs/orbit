/// De onde o arquivo vem.
///
/// Separa a **origem** (câmera, galeria, seletor de arquivos) do que se faz
/// com os bytes. É injetável para que o teste exercite o fluxo sem plugin — o
/// que se quer provar é a decisão do app, não o seletor do sistema.
///
/// A permissão só é pedida quando a pessoa inicia uma captura. Pedir câmera na
/// abertura do aplicativo treina o usuário a negar.
library;

import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:flutter/services.dart' show PlatformException;
import 'package:image_picker/image_picker.dart';
import 'evidence_image.dart';

/// Um arquivo escolhido, ainda em memória, antes de qualquer decisão.
final class CapturedFile {
  const CapturedFile({
    required this.bytes,
    required this.filename,
    required this.origin,
  });

  final Uint8List bytes;
  final String filename;

  /// Registro de proveniência — vai no envelope como `source`.
  final CaptureOrigin origin;
}

enum CaptureOrigin { camera, gallery, file }

typedef CapturedSelection = ({List<CapturedFile> files, int failed});

Future<CapturedSelection> singleCapture(Future<CapturedFile?> pick) async {
  final file = await pick;
  return (files: [if (file != null) file], failed: 0);
}

const evidenceGalleryBatchLimit = 20;

/// Por que não deu para capturar.
///
/// Permissão negada de vez é diferente de negada agora: a primeira só se
/// resolve nas Configurações do sistema, e a mensagem precisa dizer isso.
enum CaptureProblem { permissionDenied, permissionPermanentlyDenied, failed }

class CaptureException implements Exception {
  const CaptureException(this.problem);
  final CaptureProblem problem;
}

abstract interface class MediaCaptureSource {
  Future<CapturedFile?> takePhoto();
  Future<CapturedSelection> pickImages({required int limit});
  Future<CapturedFile?> pickDocument();
}

class PlatformMediaCaptureSource implements MediaCaptureSource {
  const PlatformMediaCaptureSource();

  @override
  Future<CapturedFile?> takePhoto() async {
    try {
      final picked = await ImagePicker().pickImage(
        source: ImageSource.camera,
        maxWidth: 2400,
        imageQuality: 85,
      );
      return picked == null ? null : await _image(picked, CaptureOrigin.camera);
    } on PlatformException catch (error) {
      throw CaptureException(_problemOf(error));
    } on FormatException {
      throw const CaptureException(CaptureProblem.failed);
    }
  }

  @override
  Future<CapturedSelection> pickImages({required int limit}) async {
    try {
      final picked = await ImagePicker().pickMultiImage(
        maxWidth: 2400,
        imageQuality: 85,
        limit: limit,
        requestFullMetadata: false,
      );
      final images = <CapturedFile>[];
      for (final file in picked.take(limit)) {
        try {
          images.add(await _image(file, CaptureOrigin.gallery));
        } on Exception {
          // Uma imagem ilegível não impede a prévia das demais.
        }
      }
      return (files: images, failed: picked.length - images.length);
    } on PlatformException catch (error) {
      throw CaptureException(_problemOf(error));
    }
  }

  Future<CapturedFile> _image(XFile file, CaptureOrigin origin) =>
      _evidenceImage(file, origin);

  @override
  Future<CapturedFile?> pickDocument() async {
    try {
      final result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['pdf'],
        withData: true,
      );
      final file = result?.files.firstOrNull;
      if (file?.bytes == null) return null;
      return CapturedFile(
        bytes: file!.bytes!,
        filename: file.name,
        origin: CaptureOrigin.file,
      );
    } on PlatformException catch (error) {
      throw CaptureException(_problemOf(error));
    }
  }

  /// O `image_picker` sinaliza permissão negada pelo código do erro; a
  /// distinção entre "negou agora" e "negou de vez" vem daí.
  CaptureProblem _problemOf(PlatformException error) => switch (error.code) {
    'camera_access_denied' ||
    'photo_access_denied' => CaptureProblem.permissionPermanentlyDenied,
    'invalid_image' => CaptureProblem.failed,
    _ => CaptureProblem.failed,
  };
}

Future<CapturedFile> _evidenceImage(XFile file, CaptureOrigin origin) async =>
    CapturedFile(
      bytes: await prepareEvidenceImage(await file.readAsBytes()),
      filename: evidenceJpegName(file.name),
      origin: origin,
    );

/// O que a câmera ou a galeria entregaram enquanto o Orbit estava encerrado.
///
/// Só existe no Android: lá a câmera é outro aplicativo, e o sistema pode
/// encerrar o Orbit enquanto a pessoa fotografa. O `image_picker` guarda o
/// resultado e o devolve **uma vez**, aqui. Em outras plataformas, ou sem nada
/// guardado, a seleção vem vazia.
Future<CapturedSelection> recoverLostImages(CaptureOrigin origin) async {
  const nothing = (files: <CapturedFile>[], failed: 0);
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return nothing;
  final LostDataResponse response;
  try {
    response = await ImagePicker().retrieveLostData();
  } on Object {
    return nothing;
  }
  if (response.isEmpty) return nothing;
  final picked = response.files ?? const <XFile>[];
  final images = <CapturedFile>[];
  for (final file in picked) {
    try {
      images.add(await _evidenceImage(file, origin));
    } on Exception {
      // Uma imagem ilegível não impede as demais.
    }
  }
  final lostWithError = picked.isEmpty && response.exception != null ? 1 : 0;
  return (files: images, failed: picked.length - images.length + lostWithError);
}
