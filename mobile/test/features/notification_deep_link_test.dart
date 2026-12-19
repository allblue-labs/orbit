/// A tradução do destino publicado pelo servidor.
library;

import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/routing/orbit_router.dart';
import 'package:orbit_operator/features/notifications/domain/deep_link.dart';

void main() {
  test('toque só pode abrir destino do destinatário e tenant autenticados', () {
    final tap = PushTap.parse(
      jsonEncode({
        'notificationId': 'notice',
        'deepLink': '/field/sync',
        'organizationId': 'tenant-a',
        'recipientUserId': 'user-a',
      }),
    )!;
    expect(tap.matches(userId: 'user-a', tenantId: 'tenant-a'), isTrue);
    expect(tap.matches(userId: 'user-b', tenantId: 'tenant-a'), isFalse);
    expect(tap.matches(userId: 'user-a', tenantId: 'tenant-b'), isFalse);
    expect(tap.matches(userId: 'user-a', tenantId: null), isFalse);
    expect(PushTap.parse('/field/sync'), isNull);
    expect(PushTap.parse('{"deepLink":"/field/sync"}'), isNull);
  });
  test('destinos não podem injetar query, fragmento ou navegação relativa', () {
    for (final path in [
      '/field/work-items/../admin',
      '/field/work-items/id?x=1',
      '/field/work-items/id#other',
      '/field/artifacts/',
    ]) {
      expect(routeForDeepLink(path), isNull);
    }
  });
  test('atendimento atribuído abre o item de trabalho', () {
    expect(
      routeForDeepLink('/field/work-items/OPERATION:abc-123'),
      OrbitRoutes.workItemDetail('SERVICE_OPERATION:abc-123'),
    );
  });

  test('documento disponível abre o artefato da notificação', () {
    expect(
      routeForDeepLink('/field/artifacts/abc-123'),
      OrbitRoutes.document('abc-123'),
    );
  });

  test('pendência de sincronização abre o centro de sincronização', () {
    expect(routeForDeepLink('/field/sync'), OrbitRoutes.syncCenter);
  });

  test('destino desconhecido não vira palpite', () {
    /// Um tipo novo de aviso chega antes de o aplicativo conhecê-lo. Abrir a
    /// tela errada parece defeito; devolver nada deixa quem chamou levar a
    /// pessoa para a caixa de avisos, que é sempre uma resposta correta.
    expect(routeForDeepLink('/field/algo-que-ainda-nao-existe'), isNull);
    expect(routeForDeepLink('/field/work-items/'), isNull);
    expect(routeForDeepLink('/admin/usuarios'), isNull);
    expect(routeForDeepLink(''), isNull);
    expect(routeForDeepLink(null), isNull);
  });

  test('lê o destino de dentro do payload', () {
    expect(
      routeForNotificationPayload(const {
        'version': 1,
        'deepLink': '/field/sync',
      }),
      OrbitRoutes.syncCenter,
    );
    expect(routeForNotificationPayload(const {}), isNull);
  });

  test(
    'avisos antigos de aceite abrem o contrato e a resposta do orçamento',
    () {
      expect(
        routeForNotificationPayload(const {
          'entityType': 'pmoc-plan',
          'entityId': 'plan-id',
          'acceptanceLinkId': 'signature-id',
        }),
        OrbitRoutes.ownerPmocContract('plan-id'),
      );
      expect(
        routeForNotificationPayload(const {
          'entityType': 'quote',
          'entityId': 'quote-id',
          'decision': 'REQUEST_CHANGES',
        }),
        OrbitRoutes.ownerQuoteResponse('quote-id'),
      );
      expect(
        routeForNotificationPayload(const {
          'entityType': 'operation',
          'entityId': 'os-id',
        }),
        OrbitRoutes.workItemDetail('SERVICE_OPERATION:os-id'),
      );
      expect(
        routeForNotificationPayload(const {
          'entityType': 'pmoc-plan',
          'entityId': '../outro?parametro=1',
        }),
        isNull,
      );
      expect(
        routeForNotificationPayload(const {'effectiveAt': '2026-12-10'}),
        isNull,
      );
    },
  );

  test('oportunidade do Connect abre pelo push e pela caixa de avisos', () {
    const id = '019a0000-0000-7000-8000-000000000001';
    expect(
      routeForDeepLink('/field/connect/opportunities/$id'),
      OrbitRoutes.ownerConnectOpportunity(id),
    );
    expect(
      routeForNotificationPayload(const {
        'kind': 'CONNECT_REQUEST_RECEIVED',
        'entityType': 'connect-opportunity',
        'entityId': id,
      }),
      OrbitRoutes.ownerConnectOpportunity(id),
    );
    // Só um id: qualquer outra coisa cai na caixa de avisos.
    expect(
      routeForDeepLink('/field/connect/opportunities/../../perfil'),
      isNull,
    );
    expect(routeForDeepLink('/field/connect/opportunities/abc'), isNull);
  });
}
