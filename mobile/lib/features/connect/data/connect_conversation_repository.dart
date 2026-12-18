/// Conversas do Orbit Connect (CN-04), dos dois lados.
///
/// O consumidor fala pelo cliente do Party (visitante ou conta); a empresa,
/// pelo cliente de gestão móvel do proprietário. As rotas e as regras são do
/// servidor — RLS, permissão `connect.request.*`, elegibilidade comercial e
/// estado da oportunidade. O app não decide quem vê o quê.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/contracts/connect_conversation_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/network/party_client.dart';
import '../../owner/data/owner_repository.dart';
import '../application/party_controller.dart';
import 'connect_request_repository.dart' show prepareRequestPhoto;

/// O que cada lado sabe fazer na rede. Pequeno de propósito: testes trocam
/// por um falso sem servidor.
abstract interface class ConversationTransport {
  bool get asCompany;
  Future<Map<String, dynamic>> get(String path, [Map<String, Object?>? query]);
  Future<Map<String, dynamic>> post(
    String path,
    Map<String, Object?> body, {
    String? idempotencyKey,
  });
  Future<Uint8List> bytes(String path);
}

class PartyConversationTransport implements ConversationTransport {
  const PartyConversationTransport(this._client);
  final PartyClient _client;

  @override
  bool get asCompany => false;

  @override
  Future<Map<String, dynamic>> get(
    String path, [
    Map<String, Object?>? query,
  ]) => _client.send('GET', path, query: query);

  @override
  Future<Map<String, dynamic>> post(
    String path,
    Map<String, Object?> body, {
    String? idempotencyKey,
  }) => _client.send('POST', path, data: body, idempotencyKey: idempotencyKey);

  @override
  Future<Uint8List> bytes(String path) => _client.bytes(path);
}

class CompanyConversationTransport implements ConversationTransport {
  const CompanyConversationTransport(this._owner);
  final OwnerRepository _owner;

  @override
  bool get asCompany => true;

  @override
  Future<Map<String, dynamic>> get(String path, [Map<String, Object?>? query]) {
    final entries = [
      for (final entry in (query ?? const {}).entries)
        if (entry.value != null)
          '${entry.key}=${Uri.encodeQueryComponent('${entry.value}')}',
    ];
    return _owner.read(entries.isEmpty ? path : '$path?${entries.join('&')}');
  }

  @override
  Future<Map<String, dynamic>> post(
    String path,
    Map<String, Object?> body, {
    String? idempotencyKey,
  }) => _owner.write(
    'POST',
    path,
    input: body,
    headers: idempotencyKey == null
        ? null
        : {'Idempotency-Key': idempotencyKey},
  );

  @override
  Future<Uint8List> bytes(String path) async =>
      Uint8List.fromList(await _owner.managementBytes('/api/v1$path'));
}

/// Arquivo escolhido, já no formato da API (data URI).
class OutgoingFile {
  const OutgoingFile({
    required this.dataUri,
    required this.fileName,
    required this.byteSize,
  });

  final String dataUri;
  final String fileName;
  final int byteSize;
}

/// Limite de entrada da API (bytes decodificados).
const conversationMaxFileBytes = 700000;

/// Foto (reduzida se preciso, como no CN-03) ou PDF dentro do limite.
OutgoingFile prepareConversationFile(Uint8List bytes, String fileName) {
  final isPdf =
      bytes.length > 4 && String.fromCharCodes(bytes.sublist(0, 5)) == '%PDF-';
  if (isPdf) {
    if (bytes.length > conversationMaxFileBytes) {
      throw const OrbitException(
        kind: OrbitErrorKind.parse,
        publicMessage: 'O PDF passa de 700 KB. Envie um arquivo menor.',
        code: 'CONNECT_ATTACHMENT_INVALID',
      );
    }
    return OutgoingFile(
      dataUri: 'data:application/pdf;base64,${base64Encode(bytes)}',
      fileName: fileName,
      byteSize: bytes.length,
    );
  }
  final photo = prepareRequestPhoto(bytes);
  return OutgoingFile(
    dataUri: 'data:${photo.mimeType};base64,${base64Encode(photo.bytes)}',
    fileName: fileName,
    byteSize: photo.bytes.length,
  );
}

class ConnectConversationRepository {
  const ConnectConversationRepository(this.transport);
  final ConversationTransport transport;

  bool get asCompany => transport.asCompany;

  String get _base =>
      asCompany ? '/connect/company/conversations' : '/connect/conversations';

  Future<ConversationPage> list({
    String? requestId,
    String? cursor,
    int limit = 20,
  }) async => ConversationPage.fromJson(
    // Sem chaves nulas: `requestId=` vazio é recusado pela validação (400).
    await transport.get(_base, {
      'requestId': ?requestId,
      'cursor': ?cursor,
      'limit': limit,
    }),
  );

  /// Empresa: a conversa da oportunidade (destinatário).
  Future<ConversationDetail> byOpportunity(String opportunityId) async =>
      ConversationDetail.fromJson(
        await transport.get(
          '/connect/company/opportunities/$opportunityId/conversation',
        ),
      );

  Future<ConversationDetail> detail(String id) async =>
      ConversationDetail.fromJson(await transport.get('$_base/$id'));

  Future<MessagePage> messages(
    String id, {
    int? after,
    int? before,
    int limit = 30,
  }) async => MessagePage.fromJson(
    await transport.get('$_base/$id/messages', {
      'after': ?after,
      if (after == null) 'before': ?before,
      'limit': limit,
    }),
  );

  /// A chave vem de quem chama e é reutilizada na nova tentativa.
  Future<({ConversationMessage message, bool replayed})> send(
    String id, {
    required String clientKey,
    String? body,
    OutgoingFile? file,
  }) async {
    final response = await transport.post('$_base/$id/messages', {
      if (body != null && body.trim().isNotEmpty) 'body': body.trim(),
      if (file != null)
        'attachment': {'dataUri': file.dataUri, 'fileName': file.fileName},
    }, idempotencyKey: clientKey);
    return (
      message: ConversationMessage.fromJson(response['message']),
      replayed: response['replayed'] == true,
    );
  }

  Future<ConversationDetail> markRead(String id, int seq) async =>
      ConversationDetail.fromJson(
        await transport.post('$_base/$id/read', {'seq': seq}),
      );

  Future<void> report(
    String id, {
    required String reason,
    required String idempotencyKey,
    String? messageId,
    String? note,
  }) => transport.post('$_base/$id/reports', {
    'reason': reason,
    'messageId': ?messageId,
    if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
  }, idempotencyKey: idempotencyKey);

  Future<Uint8List> file(String id, String attachmentId) =>
      transport.bytes('$_base/$id/attachments/$attachmentId');
}

/// Lado do consumidor (Party).
final partyConversationRepositoryProvider =
    Provider<ConnectConversationRepository>(
      (ref) => ConnectConversationRepository(
        PartyConversationTransport(ref.watch(partyClientProvider)),
      ),
    );

/// Lado da empresa (gestão móvel do proprietário).
final companyConversationRepositoryProvider =
    Provider<ConnectConversationRepository>(
      (ref) => ConnectConversationRepository(
        CompanyConversationTransport(ref.watch(ownerRepositoryProvider)),
      ),
    );

/// Conversas do consumidor (todas, ou de uma solicitação). Sem sessão de
/// Party ainda: nenhuma (não cria visitante só para olhar).
final partyConversationsProvider = FutureProvider.autoDispose
    .family<ConversationPage, String?>((ref, requestId) async {
      ref.watch(partyControllerProvider);
      final client = ref.watch(partyClientProvider);
      if (!await client.hasSession()) return ConversationPage.empty;
      try {
        return await ref
            .watch(partyConversationRepositoryProvider)
            .list(requestId: requestId);
      } on OrbitException catch (error) {
        // Recurso desligado (404) ou sessão expirada: lista vazia, sem erro.
        if (error.isUnauthorized || error.isNotFound) {
          return ConversationPage.empty;
        }
        rethrow;
      }
    });

/// Não lidas por oportunidade, para a caixa da empresa.
final companyConversationsProvider =
    FutureProvider.autoDispose<ConversationPage>(
      (ref) => ref.watch(companyConversationRepositoryProvider).list(limit: 50),
    );
