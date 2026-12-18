/// Solicitações de serviço do consumidor no Orbit Connect (CN-03).
///
/// Tudo passa pelo cliente do Party (sessão de visitante ou conta): o
/// consumidor cria, acompanha e cancela sem cadastro. Cada escrita que pode
/// ser repetida por falha de rede leva uma chave de idempotência gerada uma
/// vez por intenção — repetir com a mesma chave devolve o resultado já
/// gravado no servidor, nunca uma segunda solicitação.
library;

import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image/image.dart' as img;

import '../../../core/contracts/connect_request_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/network/party_client.dart';
import '../application/party_controller.dart';

/// Chave nova por intenção (criar, enviar, cancelar).
String newIdempotencyKey() {
  final random = Random.secure();
  return List.generate(
    16,
    (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
  ).join();
}

/// Rascunho montado pelo assistente antes de criar no servidor.
class ConnectRequestDraft {
  ConnectRequestDraft({required this.targetSlug, required this.serviceCode});

  final String targetSlug;
  String serviceCode;
  String? equipmentType;
  int equipmentCount = 1;
  final Map<String, Object?> details = {};
  String description = '';
  String locality = '';
  RequestSite? site;

  Map<String, Object?> toCreateJson() => {
    'mode': 'DIRECT',
    'targetSlug': targetSlug,
    ..._fields(),
    if (site != null) 'site': site!.toJson(),
  };

  Map<String, Object?> _fields() => {
    'serviceCode': serviceCode,
    'equipmentType': ?equipmentType,
    'equipmentCount': equipmentCount,
    'description': description.trim(),
    'details': details,
    if (locality.trim().isNotEmpty) 'localityLabel': locality.trim(),
  };
}

class ConnectRequestRepository {
  ConnectRequestRepository(this._client);

  final PartyClient _client;

  Future<ConnectRequestForms> forms() async => ConnectRequestForms.fromJson(
    await _client.fetchPublic('/connect/request-forms'),
  );

  /// Lista do aparelho. Sem sessão ainda: nenhuma solicitação (não cria
  /// visitante só para olhar a aba).
  Future<ConnectRequestPage> list({String? cursor}) async {
    if (!await _client.hasSession()) {
      return const ConnectRequestPage(items: [], nextCursor: null);
    }
    try {
      return ConnectRequestPage.fromJson(
        await _client.send(
          'GET',
          '/connect/requests',
          query: {'cursor': ?cursor, 'limit': 20},
        ),
      );
    } on OrbitException catch (error) {
      if (error.isUnauthorized) {
        return const ConnectRequestPage(items: [], nextCursor: null);
      }
      rethrow;
    }
  }

  Future<ConnectServiceRequest> get(String id) async =>
      ConnectServiceRequest.fromJson(
        await _client.send('GET', '/connect/requests/$id'),
      );

  /// Cria o rascunho (abre a sessão de visitante se preciso).
  Future<ConnectServiceRequest> create(
    ConnectRequestDraft draft,
    String idempotencyKey,
  ) async => ConnectServiceRequest.fromJson(
    await _client.send(
      'POST',
      '/connect/requests',
      data: draft.toCreateJson(),
      idempotencyKey: idempotencyKey,
      ensure: true,
    ),
  );

  Future<ConnectServiceRequest> addPhoto(
    ConnectServiceRequest request,
    Uint8List bytes,
  ) async {
    final prepared = prepareRequestPhoto(bytes);
    return ConnectServiceRequest.fromJson(
      await _client.send(
        'POST',
        '/connect/requests/${request.id}/attachments',
        data: {
          'expectedVersion': request.version,
          'dataUri':
              'data:${prepared.mimeType};base64,${base64Encode(prepared.bytes)}',
        },
      ),
    );
  }

  Future<ConnectServiceRequest> submit(
    ConnectServiceRequest request,
    String idempotencyKey,
  ) async => ConnectServiceRequest.fromJson(
    await _client.send(
      'POST',
      '/connect/requests/${request.id}/submit',
      data: {'expectedVersion': request.version},
      idempotencyKey: idempotencyKey,
    ),
  );

  Future<ConnectServiceRequest> cancel(
    ConnectServiceRequest request,
    String idempotencyKey,
  ) async => ConnectServiceRequest.fromJson(
    await _client.send(
      'POST',
      '/connect/requests/${request.id}/cancel',
      data: {'expectedVersion': request.version},
      idempotencyKey: idempotencyKey,
    ),
  );

  /// Foto privada: a API devolve o binário só para o dono da solicitação.
  Future<Uint8List> photo(RequestAttachment attachment) => _client.bytes(
    attachment.contentPath.replaceFirst(RegExp(r'^/api/v1'), ''),
  );
}

/// Foto pronta para envio: tipo pelos bytes (não pela extensão) e tamanho
/// que cabe no limite da API (~700 KB). O servidor ainda reprocessa e
/// remove EXIF/GPS; aqui só garantimos que o envio não falhe por tamanho.
({Uint8List bytes, String mimeType}) prepareRequestPhoto(Uint8List bytes) {
  const limit = 700 * 1024;
  final mime = sniffImageMime(bytes);
  if (mime != null && bytes.length <= limit) {
    return (bytes: bytes, mimeType: mime);
  }
  final decoded = img.decodeImage(bytes);
  if (decoded == null) {
    throw const OrbitException(
      kind: OrbitErrorKind.parse,
      publicMessage: 'Não foi possível ler esta foto. Escolha outra.',
      code: 'CONNECT_REQUEST_ATTACHMENT_INVALID',
    );
  }
  var image = decoded;
  var quality = 82;
  var encoded = Uint8List(0);
  for (var attempt = 0; attempt < 4; attempt++) {
    if (image.width > 1600 || image.height > 1600) {
      image = img.copyResize(
        image,
        width: image.width >= image.height ? 1600 : null,
        height: image.height > image.width ? 1600 : null,
      );
    }
    encoded = Uint8List.fromList(img.encodeJpg(image, quality: quality));
    if (encoded.length <= limit) break;
    quality -= 12;
    image = img.copyResize(image, width: (image.width * 0.8).round());
  }
  return (bytes: encoded, mimeType: 'image/jpeg');
}

/// JPEG, PNG, WebP ou HEIC pelos primeiros bytes; `null` se não reconhecer.
String? sniffImageMime(Uint8List bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF) {
    return 'image/jpeg';
  }
  if (bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E) {
    return 'image/png';
  }
  final riff = String.fromCharCodes(bytes.sublist(0, 4));
  final webp = String.fromCharCodes(bytes.sublist(8, 12));
  if (riff == 'RIFF' && webp == 'WEBP') return 'image/webp';
  final box = String.fromCharCodes(bytes.sublist(4, 12));
  if (box == 'ftypheic' || box == 'ftypheix' || box == 'ftypmif1') {
    return 'image/heic';
  }
  return null;
}

final connectRequestRepositoryProvider = Provider<ConnectRequestRepository>(
  (ref) => ConnectRequestRepository(ref.watch(partyClientProvider)),
);

final connectRequestFormsProvider = FutureProvider<ConnectRequestForms>(
  (ref) => ref.watch(connectRequestRepositoryProvider).forms(),
);

/// Pedidos do aparelho (primeira página). Recarrega ao mudar o Party.
final connectRequestsProvider = FutureProvider.autoDispose<ConnectRequestPage>((
  ref,
) {
  ref.watch(partyControllerProvider);
  return ref.watch(connectRequestRepositoryProvider).list();
});

final connectRequestProvider = FutureProvider.autoDispose
    .family<ConnectServiceRequest, String>(
      (ref, id) => ref.watch(connectRequestRepositoryProvider).get(id),
    );

/// Foto privada por caminho (cache enquanto a tela está aberta).
final connectRequestPhotoProvider = FutureProvider.autoDispose
    .family<Uint8List, String>(
      (ref, contentPath) => ref
          .watch(connectRequestRepositoryProvider)
          .photo(
            RequestAttachment(id: '', position: 0, contentPath: contentPath),
          ),
    );
