/// Avisos de conversa para o consumidor (CN-04).
///
/// O push é só um sinal: "você recebeu uma resposta". Texto genérico, sem o
/// conteúdo da mensagem, nem na tela bloqueada. O toque abre a conversa,
/// que lê tudo da API com a sessão do Party.
///
/// A permissão é pedida quando a pessoa abre uma conversa — não ao abrir o
/// app. Sem permissão, a conversa funciona igual (polling na tela).
library;

import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/push/push_channel.dart';
import '../../../core/storage/device_identity.dart';
import '../../notifications/application/push_providers.dart';
import 'connect_availability.dart';
import 'party_controller.dart';

/// Público dos avisos do consumidor, no `data` do push.
const connectPartyPushAudience = 'CONNECT_PARTY';

/// Rota da conversa no app público (`/connect/conversations/<id>` no
/// vocabulário do servidor).
String connectConversationRoute(String conversationId) =>
    '/pedidos/conversas/${Uri.encodeComponent(conversationId)}';

/// Toque num aviso do consumidor, já validado.
class PartyPushTap {
  const PartyPushTap({required this.partyId, required this.conversationId});
  final String partyId;
  final String conversationId;

  /// `null` para qualquer outro aviso (inclusive os profissionais).
  static PartyPushTap? parse(String event) {
    if (event.length > 4096) return null;
    try {
      final data = jsonDecode(event);
      if (data is! Map || data['audience'] != connectPartyPushAudience) {
        return null;
      }
      final partyId = data['recipientUserId'];
      final link = data['deepLink'];
      if (partyId is! String || link is! String) return null;
      final match = RegExp(
        r'^/connect/conversations/([0-9a-fA-F-]{36})$',
      ).firstMatch(link);
      if (match == null) return null;
      return PartyPushTap(partyId: partyId, conversationId: match.group(1)!);
    } on FormatException {
      return null;
    }
  }
}

class ConnectPartyPush {
  ConnectPartyPush(this._ref);
  final Ref _ref;
  String? _registeredToken;

  Future<String> _instance() async =>
      'connect:${await deviceInstanceId(_ref.read(sharedPreferencesProvider))}';

  /// Registra (ou atualiza) o aparelho do Party. Silencioso em qualquer
  /// falha: aviso é conveniência, não requisito.
  Future<void> ensureRegistered() async {
    try {
      final availability = _ref.read(connectAvailabilityProvider);
      if (availability is! ConnectEnabled ||
          !availability.config.conversations) {
        return;
      }
      final client = _ref.read(partyClientProvider);
      if (!await client.hasSession()) return;
      final PushTokenSource source = _ref.read(pushTokenSourceProvider);
      if (!await source.requestPermission()) return;
      final token = await source.token();
      if (token == null || token.length < 20 || token == _registeredToken) {
        return;
      }
      await client.send(
        'PUT',
        '/connect/devices',
        data: {
          'deviceInstanceId': await _instance(),
          'platform': Platform.isIOS ? 'IOS' : 'ANDROID',
          'token': token,
        },
      );
      _registeredToken = token;
    } on Object {
      // Fica para a próxima conversa aberta.
    }
  }

  /// Ao sair da sessão do Party, o aparelho deixa de receber os avisos.
  Future<void> unregister() async {
    try {
      final client = _ref.read(partyClientProvider);
      if (!await client.hasSession()) return;
      await client.send(
        'DELETE',
        '/connect/devices/${Uri.encodeComponent(await _instance())}',
      );
    } on Object {
      // Sem sessão ou sem rede: o servidor desativa o token inválido depois.
    } finally {
      _registeredToken = null;
    }
  }
}

final connectPartyPushProvider = Provider<ConnectPartyPush>(
  ConnectPartyPush.new,
);
