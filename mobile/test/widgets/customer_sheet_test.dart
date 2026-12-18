/// A ficha do cliente e o cadastro de cliente.
///
/// O que se cobra aqui: a ficha mostra os equipamentos do cliente e abre a
/// ficha de cada um, com o histórico pelo id; o histórico respeita a
/// permissão; o cadastro valida e envia CPF/CNPJ e observações.
library;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/contracts/mobile_field_contracts.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/presentation/brazilian_document.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/customers/presentation/customer_sheet.dart';
import 'package:orbit_operator/features/customers/presentation/new_customer_sheet.dart';

import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

class Backend {
  final requests = <RequestOptions>[];
  Future<ResponseBody> handle(RequestOptions request) async {
    requests.add(request);
    if (request.path.endsWith('/customers/customer-1/equipment')) {
      return jsonResponse(
        envelope({
          'items': [
            {
              'id': 'asset-1',
              'name': 'Split recepção',
              'category': 'Split',
              'manufacturer': 'Daikin',
              'model': 'FTX 12000',
              'serialNumber': 'SN-778',
              'location': 'Recepção',
            },
          ],
        }),
      );
    }
    if (request.path == '/assets/asset-1/service-history') {
      return jsonResponse(
        envelope({
          'data': [
            {
              'id': 'op-1',
              'code': 'AT-0001',
              'serviceOrderCode': 'OS-0042',
              'title': 'Limpeza preventiva',
              'type': 'MAINTENANCE',
              'completedAt': '2026-11-10T14:00:00.000Z',
              'technicianName': 'Ana Técnica',
              'description': 'Filtros lavados.',
              'observations': ['Dreno desobstruído.'],
            },
          ],
          'meta': {'page': 1, 'limit': 10, 'total': 1, 'totalPages': 1},
        }),
      );
    }
    if (request.path == '/customers') {
      return jsonResponse(envelope({'id': 'customer-new'}));
    }
    return jsonResponse(envelope(<String, Object>{}));
  }
}

const customer = MobileFieldCustomerContract(
  id: 'customer-1',
  name: 'Clínica das Acácias',
  legalName: 'Clínica das Acácias Ltda',
  documentNumber: '11222333000181',
  status: 'ACTIVE',
  openCount: 2,
  completedCount: 7,
);

Future<void> host(
  WidgetTester tester,
  Backend backend, {
  bool sheet = true,
  List<String> permissions = const ['*'],
}) async {
  tester.view.physicalSize = const Size(390, 900);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final client = OrbitApiClient.create(
    environment: OrbitEnvironment.fromDefines(),
    storage: InMemoryTokenStorage(),
    logger: const OrbitLogger(isProduction: true),
    dio: Dio()..httpClientAdapter = ScriptedAdapter(backend.handle),
    retryDio: Dio()..httpClientAdapter = ScriptedAdapter(backend.handle),
  );
  final router = GoRouter(
    routes: [
      GoRoute(
        path: '/',
        builder: (_, _) => Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => sheet
                  ? showCustomerSheet(context, customer)
                  : showNewCustomerSheet(context),
              child: const Text('Abrir'),
            ),
          ),
        ),
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        apiClientProvider.overrideWithValue(client),
        sessionProvider.overrideWith(
          (_) => sessionFrom(permissions: permissions, roles: ['MANAGER']),
        ),
      ],
      child: MaterialApp.router(
        theme: OrbitTheme.light(),
        routerConfig: router,
        locale: const Locale('pt', 'BR'),
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        supportedLocales: const [Locale('pt', 'BR')],
      ),
    ),
  );
  await tester.tap(find.text('Abrir'));
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() => initializeDateFormatting('pt_BR'));

  group('ficha do cliente', () {
    testWidgets('mostra documento, números e as ações organizadas', (
      tester,
    ) async {
      await host(tester, Backend());
      expect(
        find.text('Clínica das Acácias Ltda\n11.222.333/0001-81'),
        findsOneWidget,
      );
      expect(find.bySemanticsLabel('Em aberto: 2'), findsOneWidget);
      expect(find.bySemanticsLabel('Concluídos: 7'), findsOneWidget);
      for (final acao in [
        'Histórico',
        'Ver documentos',
        'Abrir orçamento',
        'Acesso do cliente',
      ]) {
        expect(find.text(acao), findsOneWidget);
      }
      expect(find.text('Iniciar um atendimento'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('lista os equipamentos e abre detalhes com histórico', (
      tester,
    ) async {
      final backend = Backend();
      await host(tester, backend);
      expect(find.text('Split recepção'), findsOneWidget);
      expect(find.text('Daikin · FTX 12000 · Recepção'), findsOneWidget);

      await tap(tester, find.text('Split recepção'));
      expect(find.text('SN-778'), findsOneWidget);
      expect(find.text('Limpeza preventiva'), findsOneWidget);
      expect(find.text('OS-0042 · Ana Técnica'), findsOneWidget);
      expect(find.text('Dreno desobstruído.'), findsOneWidget);
      expect(
        backend.requests.map((r) => r.path),
        contains('/assets/asset-1/service-history'),
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('sem permissão de histórico, mostra aviso e não consulta', (
      tester,
    ) async {
      final backend = Backend();
      await host(tester, backend, permissions: ['customers.read']);
      await tap(tester, find.text('Split recepção'));
      expect(
        find.text('Seu perfil não tem acesso ao histórico de equipamentos.'),
        findsOneWidget,
      );
      expect(
        backend.requests.where((r) => r.path.contains('service-history')),
        isEmpty,
      );
    });

    testWidgets('a folha ocupa a altura reservada mesmo com pouco conteúdo', (
      tester,
    ) async {
      await host(tester, Backend());
      final folha = tester.getRect(find.byType(BottomSheet));
      expect(folha.height, greaterThan(900 * 0.85));
    });
  });

  group('cadastro de cliente', () {
    Finder campo(String rotulo) => find.widgetWithText(TextField, rotulo);

    testWidgets('CNPJ inválido bloqueia o cadastro', (tester) async {
      await host(tester, Backend(), sheet: false);
      await tester.enterText(campo('Razão social'), 'Empresa nova');
      await tester.enterText(
        find.byKey(const ValueKey('customer.document')),
        '11222333000100',
      );
      await tester.pump();
      expect(find.text('CNPJ inválido.'), findsOneWidget);
      final cadastrar = find.widgetWithText(FilledButton, 'Cadastrar');
      expect(tester.widget<FilledButton>(cadastrar).onPressed, isNull);
    });

    testWidgets('pessoa física envia CPF e observações', (tester) async {
      final backend = Backend();
      await host(tester, backend, sheet: false);
      await tap(tester, find.text('Pessoa'));
      await tester.enterText(campo('Nome completo'), 'Maria Cliente');
      await tester.enterText(
        find.byKey(const ValueKey('customer.document')),
        '52998224725',
      );
      await tester.enterText(
        campo('Observações (opcional)'),
        'Portaria pelo lado.',
      );
      await tester.pump();
      expect(find.text('529.982.247-25'), findsOneWidget);
      await tap(tester, find.widgetWithText(FilledButton, 'Cadastrar'));
      final body =
          backend.requests.singleWhere((r) => r.path == '/customers').data
              as Map;
      expect(body, containsPair('type', 'INDIVIDUAL'));
      expect(body, containsPair('documentType', 'CPF'));
      expect(body, containsPair('documentNumber', '52998224725'));
      expect(body, containsPair('notes', 'Portaria pelo lado.'));
    });
  });

  test('validação de documento segue a regra do servidor', () {
    expect(isValidCnpj('11.222.333/0001-81'), isTrue);
    expect(isValidCnpj('11222333000100'), isFalse);
    expect(isValidCnpj('00000000000000'), isFalse);
    expect(isValidCpf('529.982.247-25'), isTrue);
    expect(isValidCpf('11111111111'), isFalse);
    expect(formatBrazilianDocument('52998224725'), '529.982.247-25');
    expect(formatBrazilianDocument('123'), '123');
  });
}
