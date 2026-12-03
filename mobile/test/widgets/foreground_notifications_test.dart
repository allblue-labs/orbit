import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/push/push_channel.dart';
import 'package:orbit_operator/core/routing/orbit_router.dart';
import 'package:orbit_operator/features/documents/presentation/notified_document_screen.dart';
import 'package:orbit_operator/features/notifications/application/push_providers.dart';
import 'package:orbit_operator/features/notifications/presentation/foreground_notifications.dart';
import 'package:orbit_operator/features/profile/application/notification_settings_providers.dart';
import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

void main() {
  setUpAll(() => initializeDateFormatting('pt_BR'));

  testWidgets('Ver abre o relatório certo a partir do atendimento concluído', (
    tester,
  ) async {
    const id = '01a183d7-9645-781d-8201-79843ddd8995';
    var reportReady = false;
    String? requestedId;
    final adapter = ScriptedAdapter((options) async {
      if (options.path.endsWith('/mobile/field/documents')) {
        requestedId = options.queryParameters['artifactId'] as String?;
        return jsonResponse({
          'success': true,
          'data': {
            'data': [
              {
                'artifactId': id,
                'documentType': 'RVT',
                'label': 'Relatório de Visita Técnica',
                'customerName': 'Cliente do relatório',
                'createdAt': '2026-12-01T10:00:00Z',
                'state': 'AVAILABLE',
              },
            ],
          },
        });
      }
      return jsonResponse({
        'success': true,
        'data': {
          'unread': reportReady ? 1 : 0,
          'data': [
            if (reportReady)
              {
                'id': 'report-notice',
                'type': 'ARTIFACT_AVAILABLE',
                'title': 'Relatório pronto',
                'createdAt': DateTime.now().toUtc().toIso8601String(),
                'payload': {'deepLink': '/field/artifacts/$id'},
              },
          ],
        },
      });
    });
    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    );
    final root = GlobalKey<NavigatorState>();
    final router = GoRouter(
      navigatorKey: root,
      initialLocation: '${OrbitRoutes.workQueue}/concluido',
      routes: [
        GoRoute(
          path: '${OrbitRoutes.documents}/:artifactId',
          parentNavigatorKey: root,
          builder: (_, state) => NotifiedDocumentScreen(
            artifactId: state.pathParameters['artifactId']!,
          ),
        ),
        ShellRoute(
          builder: (_, _, child) => child,
          routes: [
            GoRoute(
              path: OrbitRoutes.workQueue,
              builder: (_, _) => const Scaffold(body: Text('Atendimentos')),
              routes: [
                GoRoute(
                  path: 'concluido',
                  parentNavigatorKey: root,
                  builder: (_, _) =>
                      const Scaffold(body: Text('Atendimento concluído')),
                ),
              ],
            ),
            GoRoute(
              path: OrbitRoutes.documents,
              builder: (_, _) =>
                  const Scaffold(body: Text('Todos os documentos')),
            ),
          ],
        ),
      ],
    );
    final container = ProviderContainer(
      overrides: [
        apiClientProvider.overrideWithValue(client),
        readCacheProvider.overrideWithValue(InMemoryReadCache()),
        sessionProvider.overrideWithValue(
          sessionFrom(permissions: ['notifications.read']),
        ),
        routerProvider.overrideWithValue(router),
        pushTokenSourceProvider.overrideWithValue(
          const SilentPushTokenSource(),
        ),
        notificationPreferencesProvider.overrideWith((ref) async => {}),
      ],
    );
    addTearDown(router.dispose);
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp.router(
          routerConfig: router,
          scaffoldMessengerKey: container.read(
            notificationMessengerKeyProvider,
          ),
          builder: (_, child) => ForegroundNotifications(child: child!),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Atendimento concluído'), findsOneWidget);

    reportReady = true;
    await tester.pump(const Duration(seconds: 12));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Ver'));
    await tester.pumpAndSettle();

    expect(requestedId, id);
    expect(find.text('Atendimento concluído'), findsNothing);
    expect(find.text('Cliente do relatório'), findsWidgets);
    expect(find.text('Compartilhar documento'), findsOneWidget);

    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    expect(find.text('Atendimento concluído'), findsOneWidget);

    router.go(OrbitRoutes.document(id));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    expect(find.text('Todos os documentos'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'novo atendimento aparece no app aberto e parar o widget interrompe o monitor',
    (tester) async {
      var requests = 0;
      var hasNewAssignment = false;
      late DateTime createdAt;
      Future<ResponseBody> handle(RequestOptions options) async {
        requests++;
        return jsonResponse({
          'success': true,
          'data': {
            'unread': hasNewAssignment ? 1 : 0,
            'data': [
              if (hasNewAssignment)
                {
                  'id': 'notice-1',
                  'type': 'WORK_ASSIGNED',
                  'title': 'Novo atendimento atribuído',
                  'body':
                      'Abra o Orbit para consultar os detalhes atualizados.',
                  'createdAt': createdAt.toIso8601String(),
                },
            ],
          },
        });
      }

      final client = OrbitApiClient.create(
        environment: OrbitEnvironment.fromDefines(),
        storage: InMemoryTokenStorage(),
        logger: const OrbitLogger(isProduction: true),
        dio: Dio()..httpClientAdapter = ScriptedAdapter(handle),
        retryDio: Dio()..httpClientAdapter = ScriptedAdapter(handle),
      );
      final container = ProviderContainer(
        overrides: [
          apiClientProvider.overrideWithValue(client),
          readCacheProvider.overrideWithValue(InMemoryReadCache()),
          sessionProvider.overrideWithValue(
            sessionFrom(
              permissions: ['notifications.read'],
              roles: ['FIELD_TECHNICIAN'],
            ),
          ),
          pushTokenSourceProvider.overrideWithValue(
            const SilentPushTokenSource(),
          ),
          notificationPreferencesProvider.overrideWith((ref) async => {}),
        ],
      );
      addTearDown(container.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            scaffoldMessengerKey: container.read(
              notificationMessengerKeyProvider,
            ),
            builder: (_, child) => ForegroundNotifications(child: child!),
            home: const Scaffold(body: Text('Atendimento aberto')),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(requests, 1);
      expect(find.text('Novo atendimento atribuído'), findsNothing);
      createdAt = DateTime.now().toUtc();
      hasNewAssignment = true;
      await tester.pump(const Duration(seconds: 12));
      await tester.pumpAndSettle();
      expect(find.text('Novo atendimento atribuído'), findsOneWidget);
      expect(find.text('Ver'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      final stoppedAt = requests;
      await tester.pump(const Duration(seconds: 24));
      expect(requests, stoppedAt);
      expect(tester.takeException(), isNull);
    },
  );
}
