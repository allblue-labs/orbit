// Homologação do CN-05 em simulador ou emulador, contra um backend local
// descartável com empresas publicadas.
//
// Rodado por `scripts/homologate-connect-proposals.mjs`. Um visitante (sessão
// Party criada pelo próprio app) pede um serviço; a empresa, com a sessão do
// proprietário no mesmo app, envia a proposta. O consumidor consulta, pede
// ajuste pela conversa, a empresa compõe a versão 2 na área profissional, o
// consumidor é levado à conta só ao contratar, confirma explicitamente e a
// empresa vê o contato e converte em cliente, orçamento e OS.
//
// Único atalho: sem provedor de e-mail local, o teste pede ao roteiro
// (`ACCOUNT:`) que registre o desafio com um código conhecido; a conclusão
// da conta é a do app (`PartyController.confirmCode`) contra a API real.
// ignore_for_file: avoid_print
library;

import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/contracts/connect_conversation_contracts.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/application/conversation_controller.dart';
import 'package:orbit_operator/features/connect/application/party_controller.dart';
import 'package:orbit_operator/features/connect/data/connect_conversation_repository.dart';
import 'package:orbit_operator/features/connect/data/connect_proposal_repository.dart';
import 'package:orbit_operator/features/connect/data/connect_request_repository.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_opportunities.dart';
import 'package:orbit_operator/features/connect/presentation/connect_shell.dart';
import 'package:orbit_operator/features/connect/presentation/proposals/party_proposals.dart';
import 'package:orbit_operator/features/connect/presentation/requests/connect_requests_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _owner = String.fromEnvironment('ORBIT_OWNER_EMAIL');
const _password = String.fromEnvironment('ORBIT_OWNER_PASSWORD');
const _slug = String.fromEnvironment('ORBIT_CONNECT_SLUG');

/// O mesmo código que o roteiro registra (só no banco descartável).
const _accountCode = '246813';

Future<void> settle(WidgetTester tester, [double seconds = 3]) async {
  for (var i = 0; i < seconds * 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<void> shot(WidgetTester tester, String name) async {
  await settle(tester, 3);
  print('SHOT:$name');
  await Future<void>.delayed(const Duration(seconds: 3));
}

Future<void> appearance(WidgetTester tester, String mode) async {
  print('APPEARANCE:$mode');
  await Future<void>.delayed(const Duration(seconds: 3));
  await settle(tester, 2);
}

Future<void> until(
  WidgetTester tester,
  Finder finder, {
  int seconds = 30,
}) async {
  for (var i = 0; i < seconds * 10 && finder.evaluate().isEmpty; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  if (finder.evaluate().isEmpty) {
    print('SHOT:falha-${DateTime.now().millisecondsSinceEpoch}');
    await Future<void>.delayed(const Duration(seconds: 3));
  }
  expect(finder, findsWidgets);
}

/// Lista preguiçosa: rola a primeira área rolável até o item existir.
Future<void> reveal(WidgetTester tester, Finder finder) async {
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      250,
      scrollable: find.byType(Scrollable).first,
      maxScrolls: 80,
    );
  }
  await tester.ensureVisible(finder.first);
  await settle(tester, 1);
}

Future<void> tapIn(WidgetTester tester, Finder finder) async {
  await reveal(tester, finder);
  await tester.tap(finder.first);
  await settle(tester, 1);
}

void hideKeyboard() => FocusManager.instance.primaryFocus?.unfocus();

/// No dispositivo o `enterText` às vezes não chega ao campo; confere no
/// controlador antes de seguir.
Future<void> typeInto(WidgetTester tester, Finder field, String text) async {
  await reveal(tester, field);
  await tester.showKeyboard(field);
  await tester.enterText(field, text);
  await settle(tester, 1);
  final editable = find.descendant(
    of: field,
    matching: find.byType(EditableText),
  );
  final controller = tester.widget<EditableText>(editable.first).controller;
  if (controller.text != text) {
    controller.text = text;
    await settle(tester, 1);
  }
  expect(controller.text, text);
}

/// UUID v7 (milissegundos + aleatório), como os ids do Orbit.
String uuidV7() {
  final random = Random.secure();
  final ms = DateTime.now().millisecondsSinceEpoch;
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  for (var i = 0; i < 6; i++) {
    bytes[i] = (ms >> (8 * (5 - i))) & 0xff;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

Map<String, Object?> content({String price = '250.00', String? notes}) => {
  'kind': 'SERVICE_QUOTE',
  'title': 'Higienização completa de 2 splits',
  'summary':
      'Limpeza com bomba de alta pressão, bactericida e revisão elétrica '
      'dos dois aparelhos.',
  'items': [
    {
      'kind': 'SERVICE',
      'description': 'Higienização split 12 mil BTU',
      'unit': 'UN',
      'quantity': '2',
      'unitPrice': price,
    },
    {
      'kind': 'MATERIAL',
      'description': 'Bactericida',
      'unit': 'L',
      'quantity': '1.5',
      'unitPrice': '10.05',
    },
    {
      'kind': 'FEE',
      'description': 'Deslocamento',
      'unit': 'UN',
      'quantity': '1',
      'unitPrice': '35.00',
    },
  ],
  'discount': '15.08',
  'discountReason': 'Primeiro atendimento',
  'paymentTerms': '50% na aprovação e 50% na conclusão',
  'paymentMethods': ['PIX', 'CREDIT_CARD'],
  'maxInstallments': 3,
  'validUntil': DateTime.now()
      .add(const Duration(days: 7))
      .toUtc()
      .toIso8601String(),
  'availabilityNote': 'Manhãs de segunda a sexta',
  'estimatedDuration': '3 horas',
  'warrantyDays': 90,
  'materialsIncluded': true,
  'notes': ?notes,
  'limitations': 'Não inclui troca de peças.',
};

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() => initializeDateFormatting('pt_BR'));

  testWidgets(
    'proposta, ajuste, nova versão, conta na contratação e conversão ERP',
    (tester) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.clear();
      await appearance(tester, 'light');
      final container = ProviderContainer(
        overrides: [sharedPreferencesProvider.overrideWithValue(preferences)],
      );
      addTearDown(container.dispose);
      Future<void> show(Widget home, {bool connect = true}) =>
          tester.pumpWidget(
            UncontrolledProviderScope(
              key: UniqueKey(),
              container: container,
              child: MaterialApp(
                theme: OrbitTheme.light(),
                home: connect ? ConnectThemeScope(child: home) : home,
              ),
            ),
          );

      for (var i = 0; i < 100; i++) {
        if (container.read(connectAvailabilityProvider) is ConnectEnabled) {
          break;
        }
        await tester.pump(const Duration(milliseconds: 100));
      }
      final availability = container.read(connectAvailabilityProvider);
      expect(availability, isA<ConnectEnabled>());
      final config = (availability as ConnectEnabled).config;
      expect(config.proposals, isTrue);

      // 1) Visitante pede o serviço (sessão criada pelo app).
      final party = container.read(partyClientProvider);
      final draft = await party.send(
        'POST',
        '/connect/requests',
        data: {
          'mode': 'DIRECT',
          'targetSlug': _slug,
          'serviceCode': 'AC_CLEANING',
          'equipmentType': 'SPLIT_HI_WALL',
          'equipmentCount': 2,
          'description':
              'Os dois splits do apartamento pingam água na parede e têm '
              'cheiro forte ao ligar. Prefiro atendimento pela manhã.',
          'details': {'propertyType': 'RESIDENTIAL', 'urgency': 'THIS_WEEK'},
          'localityLabel': 'Boa Viagem, Recife',
          'site': {
            'latitude': -8.1205,
            'longitude': -34.9018,
            'source': 'MAP_PIN',
          },
        },
        idempotencyKey: newMessageKey(),
        ensure: true,
      );
      final submitted = await party.send(
        'POST',
        '/connect/requests/${draft['id']}/submit',
        data: {'expectedVersion': draft['version']},
        idempotencyKey: newMessageKey(),
      );
      final code = submitted['code'] as String;
      final requestId = submitted['id'] as String;
      print('PROTOCOLO:$code');

      // 2) A empresa envia a versão 1 (proprietário, no mesmo app).
      await container
          .read(authControllerProvider.notifier)
          .login(email: _owner, password: _password);
      final conversations = container.read(
        companyConversationRepositoryProvider,
      );
      ConversationSummary? summary;
      for (var i = 0; i < 20 && summary == null; i++) {
        final page = await conversations.list();
        summary = page.items
            .where((item) => item.request.code == code)
            .firstOrNull;
        if (summary == null) {
          await Future<void>.delayed(const Duration(milliseconds: 500));
        }
      }
      expect(summary, isNotNull, reason: 'oportunidade não chegou à empresa');
      final opportunityId = summary!.recipientId;
      final company = container.read(companyProposalRepositoryProvider);
      final created = await company.createDraft(opportunityId);
      final filled = await company.updateDraft(
        created.id,
        expectedRowVersion: created.rowVersion,
        content: content(),
      );
      final v1 = await company.sendProposal(filled.id);
      print('V1:${v1.totals.total}');

      // 3) Consumidor: Pedidos mostra a proposta; detalhe comercial.
      container
        ..invalidate(partyProposalsProvider)
        ..invalidate(partyContractsProvider)
        ..invalidate(connectRequestsProvider);
      await show(const RequestsScreen());
      await until(tester, find.byKey(Key('proposal-tile-${v1.id}')));
      await shot(tester, '50-pedidos-proposta-recebida');

      await tapIn(tester, find.byKey(Key('proposal-tile-${v1.id}')));
      await until(tester, find.byKey(const Key('proposal-total')));
      await shot(tester, '51-proposta-detalhe');
      await appearance(tester, 'dark');
      await shot(tester, '52-proposta-detalhe-dark');
      await appearance(tester, 'light');

      // 4) Pedido de ajuste pela conversa.
      await tapIn(tester, find.byKey(const Key('proposal-adjust')));
      await typeInto(
        tester,
        find.byKey(const Key('proposal-adjust-text')),
        'Consegue incluir a limpeza da condensadora no mesmo valor?',
      );
      hideKeyboard();
      await shot(tester, '53-pedir-ajuste');
      await tapIn(tester, find.byKey(const Key('sheet-submit')));
      await settle(tester, 2);

      // 5) Empresa: vê o ajuste e compõe a versão 2 na área profissional.
      container.invalidate(companyProposalsProvider);
      await show(ConnectOpportunityScreen(id: opportunityId), connect: false);
      await until(tester, find.byKey(const Key('company-proposals')));
      await reveal(tester, find.byKey(const Key('company-proposals')));
      await until(tester, find.textContaining('pediu ajustes'));
      await shot(tester, '60-empresa-propostas-ajuste-pedido');

      await tapIn(tester, find.byKey(const Key('proposal-create')));
      await until(tester, find.byKey(const Key('composer-title')));
      await typeInto(
        tester,
        find.byKey(const Key('composer-item-0-price')),
        '240.00',
      );
      hideKeyboard();
      await settle(tester, 2);
      await reveal(tester, find.byKey(const Key('composer-total')));
      await shot(tester, '61-empresa-composicao-pre-visualizacao');
      await tapIn(tester, find.byKey(const Key('composer-send')));
      await until(tester, find.byKey(const Key('company-proposals')));
      await reveal(tester, find.byKey(const Key('company-proposals')));
      await shot(tester, '62-empresa-versao-2-enviada');

      // 6) Consumidor: versão 2 com histórico; contratar pede conta.
      final proposals = await container
          .read(partyProposalRepositoryProvider)
          .partyList(requestId: requestId);
      final v2 = proposals.firstWhere((p) => p.current);
      expect(v2.version, 2);
      container.invalidate(partyProposalsProvider);
      await show(PartyProposalScreen(id: v2.id));
      await until(tester, find.byKey(const Key('proposal-total')));
      await reveal(tester, find.byKey(const Key('proposal-version-1')));
      await shot(tester, '54-proposta-versao-2-historico');

      await show(PartyProposalScreen(id: v2.id));
      await until(tester, find.byKey(const Key('proposal-accept')));
      await tapIn(tester, find.byKey(const Key('proposal-accept')));
      await until(tester, find.byKey(const Key('accept-account')));
      await shot(tester, '55-contratar-visitante');
      await tapIn(tester, find.byKey(const Key('accept-account')));
      await until(tester, find.textContaining('Contratar exige uma conta'));
      await shot(tester, '56-contratar-conta-por-codigo');
      await tester.tapAt(const Offset(20, 80));
      await settle(tester, 2);

      // 7) Conta: o roteiro registra o desafio; o app conclui pela API real.
      final state = container.read(partyControllerProvider);
      expect(state, isA<PartyActive>());
      final partyId = (state as PartyActive).me.id;
      final challengeId = uuidV7();
      final email = 'ana.${challengeId.substring(24)}@orbit.local';
      print('ACCOUNT:$challengeId:$partyId:$email');
      Object? lastError;
      for (var i = 0; i < 15; i++) {
        await Future<void>.delayed(const Duration(seconds: 2));
        try {
          final outcome = await container
              .read(partyControllerProvider.notifier)
              .confirmCode(
                challengeId: challengeId,
                code: _accountCode,
                config: config,
              );
          print('CONTA:${outcome.name}');
          lastError = null;
          break;
        } on Object catch (error) {
          lastError = error;
        }
      }
      expect(lastError, isNull, reason: 'conta não concluída: $lastError');
      await settle(tester, 2);

      // 8) Contratação: dados, confirmação explícita e consentimento.
      await until(tester, find.byKey(const Key('accept-name')));
      for (final (key, value) in const [
        ('accept-name', 'Ana Beatriz Souza'),
        ('accept-phone', '81999990000'),
        ('accept-street', 'Rua dos Navegantes'),
        ('accept-number', '1200'),
        ('accept-district', 'Boa Viagem'),
        ('accept-city', 'Recife'),
        ('accept-state', 'PE'),
        ('accept-postal', '51021-010'),
      ]) {
        await typeInto(tester, find.byKey(Key(key)), value);
      }
      hideKeyboard();
      await tapIn(tester, find.byKey(const Key('accept-confirm')));
      await tapIn(tester, find.byKey(const Key('accept-share')));
      await reveal(tester, find.byKey(const Key('accept-submit')));
      await shot(tester, '57-contratar-confirmacao');
      await tapIn(tester, find.byKey(const Key('accept-submit')));
      await until(tester, find.byKey(const Key('contract-confirmed')));
      await shot(tester, '58-contratacao-confirmada');
      await appearance(tester, 'dark');
      await shot(tester, '59-contratacao-confirmada-dark');
      await appearance(tester, 'light');

      // 9) Empresa: contato liberado e conversão ERP.
      container
        ..invalidate(companyProposalsProvider)
        ..invalidate(companyContractsProvider);
      await show(ConnectOpportunityScreen(id: opportunityId), connect: false);
      await until(tester, find.byKey(const Key('company-contract')));
      await reveal(tester, find.byKey(const Key('company-contract')));
      await until(tester, find.text('Ana Beatriz Souza'));
      await shot(tester, '63-empresa-contratado-contato');
      await tapIn(tester, find.byKey(const Key('contract-convert')));
      await until(tester, find.byKey(const Key('contract-erp-done')));
      await reveal(tester, find.byKey(const Key('contract-erp-done')));
      await shot(tester, '64-empresa-convertido-erp');

      // 10) Consumidor acompanha pelo pedido.
      container
        ..invalidate(partyProposalsProvider)
        ..invalidate(partyContractsProvider)
        ..invalidate(connectRequestsProvider);
      await show(const RequestsScreen());
      await until(tester, find.textContaining('Contratado'));
      await shot(tester, '65-pedidos-acompanhamento');
    },
    skip: _owner == '' || _password == '' || _slug == '',
    timeout: const Timeout(Duration(minutes: 10)),
  );
}
