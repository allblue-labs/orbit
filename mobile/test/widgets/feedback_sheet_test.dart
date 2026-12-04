import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/profile/presentation/feedback_sheet.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

void main() {
  late List<RequestOptions> enviados;

  Widget host(WidgetTester tester) {
    tester.view.physicalSize = const Size(1200, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    enviados = [];
    Future<ResponseBody> responder(RequestOptions options) async {
      enviados.add(options);
      return jsonResponse({'id': 'f1', 'status': 'RECEIVED'}, status: 201);
    }

    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = ScriptedAdapter(responder),
      retryDio: Dio()..httpClientAdapter = ScriptedAdapter(responder),
    );
    return ProviderScope(
      overrides: [apiClientProvider.overrideWithValue(client)],
      child: MaterialApp(
        theme: OrbitTheme.light(),
        home: const Scaffold(body: FeedbackSheet()),
      ),
    );
  }

  setUp(() {
    PackageInfo.setMockInitialValues(
      appName: 'Orbit',
      packageName: 'com.allbluelabs.orbit',
      version: '1.0.1',
      buildNumber: '4',
      buildSignature: '',
    );
  });

  testWidgets('problema sem gravidade não é enviado', (tester) async {
    await tester.pumpWidget(host(tester));
    await tester.enterText(
      find.byKey(const Key('feedback.title')),
      'Erro ao concluir',
    );
    await tester.enterText(
      find.byKey(const Key('feedback.description')),
      'O botão concluir não responde.',
    );
    await tester.ensureVisible(find.byKey(const Key('feedback.submit')));
    await tester.tap(find.byKey(const Key('feedback.submit')));
    await tester.pumpAndSettle();
    expect(find.text('Diga o quanto o problema atrapalha.'), findsOneWidget);
    expect(enviados, isEmpty);
  });

  testWidgets('uma sugestão vai para /feedback com a versão do app', (
    tester,
  ) async {
    await tester.pumpWidget(host(tester));
    await tester.tap(find.byKey(const Key('feedback.category.SUGGESTION')));
    await tester.pump();
    expect(find.byKey(const Key('feedback.severity')), findsNothing);
    await tester.enterText(
      find.byKey(const Key('feedback.title')),
      'Filtro por técnico',
    );
    await tester.enterText(
      find.byKey(const Key('feedback.description')),
      'Seria ótimo filtrar a agenda por técnico.',
    );
    await tester.ensureVisible(find.byKey(const Key('feedback.submit')));
    await tester.tap(find.byKey(const Key('feedback.submit')));
    await tester.pumpAndSettle();

    expect(enviados, hasLength(1));
    expect(enviados.single.method, 'POST');
    expect(enviados.single.path, endsWith('/feedback'));
    final corpo = enviados.single.data is String
        ? jsonDecode(enviados.single.data as String)
        : enviados.single.data as Map<String, dynamic>;
    expect(corpo, {
      'category': 'SUGGESTION',
      'area': 'MOBILE_APP',
      'title': 'Filtro por técnico',
      'description': 'Seria ótimo filtrar a agenda por técnico.',
      'client': 'MOBILE',
      'appVersion': '1.0.1+4',
      'allowContact': true,
    });
  });
}
