/// De onde o aviso veio, para onde o aplicativo vai.
///
/// ## Por que existe uma tradução
///
/// O servidor publica um destino canônico no `payload` da notificação —
/// `/field/work-items/OPERATION:123`, `/field/artifacts/456`, `/field/sync`.
/// Ele é estável e não conhece as rotas desta tela: `/trabalho/...`,
/// `/documentos`, `/perfil/sincronizacao`. São dois vocabulários, e é bom que
/// sejam: renomear uma rota do aplicativo não pode invalidar avisos que já
/// foram entregues ao aparelho de alguém.
///
/// Esta função é a costura entre os dois, e é o único lugar que conhece as
/// duas pontas.
///
/// ## O que ela faz quando não sabe
///
/// Devolve `null`, e quem chamou leva a pessoa para a caixa de avisos. Um
/// destino adivinhado é pior que a lista: abre a tela errada e dá a impressão
/// de que o aplicativo está quebrado, quando só chegou um tipo novo de aviso.
library;

import 'dart:convert';
import '../../../core/routing/orbit_router.dart';

String? routeForDeepLink(String? deepLink) {
  if (deepLink == null || deepLink.isEmpty) return null;
  if (!deepLink.startsWith('/field/')) return null;

  final resto = deepLink.substring('/field/'.length);

  if (resto == 'sync') return OrbitRoutes.syncCenter;

  if (resto.startsWith('work-items/')) {
    var id = resto.substring('work-items/'.length);
    if (id.startsWith('OPERATION:')) {
      id = 'SERVICE_OPERATION:${id.substring('OPERATION:'.length)}';
    }
    return !RegExp(r'^[A-Za-z0-9:_-]{1,200}$').hasMatch(id)
        ? null
        : OrbitRoutes.workItemDetail(id);
  }

  // Oportunidade do Orbit Connect: só o id viaja; a tela lê o detalhe da API.
  final opportunity = RegExp(
    r'^connect/opportunities/([0-9a-fA-F-]{36})$',
  ).firstMatch(resto);
  if (opportunity != null) {
    return OrbitRoutes.ownerConnectOpportunity(opportunity.group(1)!);
  }

  final document = RegExp(
    r'^artifacts/([A-Za-z0-9_-]{1,120})$',
  ).firstMatch(resto);
  if (document != null) return OrbitRoutes.document(document.group(1)!);

  return null;
}

/// Alguns produtores registram a entidade, sem um caminho de navegação.
String? routeForNotificationPayload(Map<String, dynamic> payload) {
  final link = payload['deepLink'];
  final route = routeForDeepLink(link is String ? link : null);
  if (route != null) return route;
  final id = payload['entityId'];
  if (id is! String || !RegExp(r'^[A-Za-z0-9_-]{1,120}$').hasMatch(id)) {
    return null;
  }
  return switch (payload['entityType']) {
    'pmoc-plan' => OrbitRoutes.ownerPmocContract(id),
    'quote' => OrbitRoutes.ownerQuoteResponse(id),
    'connect-opportunity' => OrbitRoutes.ownerConnectOpportunity(id),
    'operation' => OrbitRoutes.workItemDetail('SERVICE_OPERATION:$id'),
    _ => null,
  };
}

/// A push is only a routing hint. Taps for another login/tenant are discarded;
/// the destination still reads its details from the authenticated API.
class PushTap {
  const PushTap(this.deepLink, this.organizationId, this.recipientUserId);
  final String deepLink;
  final String organizationId;
  final String recipientUserId;

  static PushTap? parse(String event) {
    if (event.length > 4096) return null;
    try {
      final data = jsonDecode(event);
      if (data is! Map<String, dynamic>) return null;
      for (final key in [
        'notificationId',
        'deepLink',
        'organizationId',
        'recipientUserId',
      ]) {
        if (data[key] is! String || (data[key] as String).isEmpty) return null;
      }
      return PushTap(
        data['deepLink'] as String,
        data['organizationId'] as String,
        data['recipientUserId'] as String,
      );
    } on FormatException {
      return null;
    }
  }

  bool matches({required String userId, required String? tenantId}) =>
      recipientUserId == userId && organizationId == tenantId;
}
