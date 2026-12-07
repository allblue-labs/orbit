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
