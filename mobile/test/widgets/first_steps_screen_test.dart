import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/authentication/application/biometric_login.dart';
import 'package:orbit_operator/features/onboarding/application/first_steps.dart';
import 'package:orbit_operator/features/onboarding/presentation/first_steps_screen.dart';
import 'package:orbit_operator/features/onboarding/presentation/first_steps_gate.dart';
import 'package:orbit_operator/features/customer_portal/application/portal_providers.dart';
import 'package:orbit_operator/features/customer_portal/application/portal_session.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_contracts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

const _nada = FirstStepsStatus(
  hasSignature: false,
  hasPhoto: false,
  biometricAvailable: false,
  biometricEnabled: false,
);

void main() {
  testWidgets(
    'primeiro acesso do cliente abre uma vez, após a troca de senha',
    (tester) async {
      SharedPreferences.setMockInitialValues({
        'orbit.first_steps.shown.client-id': true,
      });
      final prefs = await SharedPreferences.getInstance();
      const client = PortalMe(
        identityId: 'client-id',
        displayName: 'Maria Cliente',
        email: 'cliente@example.test',
        organizationName: 'Teste',
        organizationSlug: 'teste',
        customerId: 'customer-id',
        customerName: 'Cliente',
        mustChangePassword: false,
      );
      final identity = StateProvider(
        (_) => client.copyWith(mustChangePassword: true),
      );
      final container = ProviderContainer(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          portalMeProvider.overrideWith((ref) => ref.watch(identity)),
          portalProfileProvider.overrideWith((_) async => PortalProfile.empty),
          customerFirstStepsStatusProvider.overrideWith((_) async => _nada),
          customerFirstStepsBiometricProvider.overrideWith((_) async => false),
        ],
      );
      addTearDown(container.dispose);
      Widget host(int key) => UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          key: ValueKey(key),
          home: const FirstStepsGate(
            audience: BiometricAudience.customer,
            child: Scaffold(body: Text('Portal')),
          ),
        ),
      );
      await tester.pumpWidget(host(0));
      await tester.pumpAndSettle();
      expect(find.byType(FirstStepsScreen), findsNothing);
      container.read(identity.notifier).state = client;
      await tester.pumpWidget(host(1));
      await tester.pumpAndSettle();
      expect(find.text('Boas-vindas ao Orbit, Maria'), findsOneWidget);
      expect(find.text('Contratos e documentos'), findsOneWidget);
      expect(find.text('Atendimento guiado'), findsNothing);
      await tester.tap(find.byKey(const Key('first_steps.next')));
      await tester.pumpAndSettle();
      expect(find.text('Assinatura para contratos'), findsOneWidget);
      await tester.tap(find.byKey(const Key('first_steps.later')));
      await tester.pumpAndSettle();
      expect(
        prefs.getBool('orbit.first_steps.shown.customer.teste.client-id'),
        isTrue,
      );
      await tester.pumpWidget(host(2));
      await tester.pumpAndSettle();
      expect(find.text('Portal'), findsOneWidget);
      expect(find.byType(FirstStepsScreen), findsNothing);
    },
  );

  testWidgets(
    'pular cada etapa chega à conclusão com o que ficou para depois',
    (tester) async {
      await tester.pumpWidget(_host(_nada));
      await tester.tap(find.text('Abrir'));
      await tester.pumpAndSettle();

      expect(find.textContaining('Boas-vindas ao Orbit'), findsOneWidget);
      await tester.tap(find.byKey(const Key('first_steps.next')));
      await tester.pumpAndSettle();

      expect(find.text('Sua assinatura profissional'), findsOneWidget);
      await tester.tap(find.byKey(const Key('first_steps.skip')));
      await tester.pumpAndSettle();

      expect(find.text('Uma foto para o seu perfil'), findsOneWidget);
      await tester.tap(find.byKey(const Key('first_steps.skip')));
      await tester.pumpAndSettle();

      /// Sem biometria no aparelho, a etapa não existe.
      expect(find.text('Entrar com biometria'), findsNothing);
      expect(find.text('Pronto para começar'), findsOneWidget);
      expect(find.text('Depois em Perfil → Assinatura'), findsOneWidget);
      expect(find.text('Depois em Perfil → Meus dados'), findsOneWidget);

      await tester.tap(find.text('Começar a usar o Orbit'));
      await tester.pumpAndSettle();
      expect(find.text('Abrir'), findsOneWidget);
    },
  );

  testWidgets('"Configurar depois" fecha o assistente de qualquer etapa', (
    tester,
  ) async {
    await tester.pumpWidget(_host(_nada));
    await tester.tap(find.text('Abrir'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('first_steps.later')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Boas-vindas ao Orbit'), findsNothing);
    expect(find.text('Abrir'), findsOneWidget);
  });
}

Widget _host(FirstStepsStatus status) {
  Future<ResponseBody> handler(RequestOptions options) async {
    if (options.uri.path.endsWith('/mobile/field/me/signature')) {
      return jsonResponse({
        'success': true,
        'data': {
          'signatureAvailable': false,
          'version': null,
          'updatedAt': null,
          'roles': const <String>[],
          'preview': null,
        },
      });
    }
    if (options.uri.path.endsWith('/identity/me/avatar')) {
      return jsonResponse({
        'success': true,
        'data': {'available': false},
      });
    }
    return jsonResponse({'success': true, 'data': const {}});
  }

  final client = OrbitApiClient.create(
    environment: OrbitEnvironment.fromDefines(),
    storage: InMemoryTokenStorage(),
    logger: const OrbitLogger(isProduction: true),
    dio: Dio()..httpClientAdapter = ScriptedAdapter(handler),
    retryDio: Dio()..httpClientAdapter = ScriptedAdapter(handler),
  );
  return ProviderScope(
    overrides: [
      apiClientProvider.overrideWithValue(client),
      sessionProvider.overrideWithValue(sessionFrom()),
      biometricEnabledProvider.overrideWith((ref, audience) async => false),
    ],
    child: MaterialApp(
      theme: OrbitTheme.light(),
      home: Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: TextButton(
              onPressed: () =>
                  showFirstSteps(context, status: status, onlyPending: true),
              child: const Text('Abrir'),
            ),
          ),
        ),
      ),
    ),
  );
}
