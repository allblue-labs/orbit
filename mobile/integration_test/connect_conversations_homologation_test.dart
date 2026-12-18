// Homologação do CN-04 em simulador ou emulador, contra um backend local
// descartável com empresas publicadas.
//
// Rodado por `scripts/homologate-connect-conversations.mjs`. Um visitante
// (sessão Party criada pelo próprio app) envia uma solicitação direta; a
// empresa, com a sessão do proprietário no mesmo app, responde. O teste
// percorre as duas pontas — Pedidos → conversa do consumidor, Área do
// proprietário → oportunidade → conversa — e termina com a recusa, que deixa
// a conversa somente leitura. Light/Dark e cada `SHOT:` viram evidência.
//
// Nada é simulado: sessões, envio, leitura e contadores são os da API real.
// ignore_for_file: avoid_print
library;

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
import 'package:orbit_operator/features/connect/data/connect_company_repository.dart';
import 'package:orbit_operator/features/connect/data/connect_conversation_repository.dart';
import 'package:orbit_operator/features/connect/data/connect_request_repository.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_opportunities.dart';
import 'package:orbit_operator/features/connect/presentation/connect_shell.dart';
import 'package:orbit_operator/features/connect/presentation/requests/connect_requests_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _owner = String.fromEnvironment('ORBIT_OWNER_EMAIL');
const _password = String.fromEnvironment('ORBIT_OWNER_PASSWORD');
const _slug = String.fromEnvironment('ORBIT_CONNECT_SLUG');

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

Future<void> tapIn(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder.first);
  await settle(tester, 1);
  await tester.tap(finder.first);
  await settle(tester, 1);
}

void hideKeyboard() => FocusManager.instance.primaryFocus?.unfocus();

/// No dispositivo, depois de o teclado fechar, o `enterText` às vezes não
/// chega ao campo; o texto é conferido no controlador antes de seguir.
Future<void> type(WidgetTester tester, String text) async {
  final field = find.byKey(const Key('conversation-input'));
  await tester.showKeyboard(field);
  await tester.enterText(field, text);
  await settle(tester, 1);
  final controller = tester.widget<TextField>(field).controller;
  if (controller != null && controller.text != text) {
    controller.text = text;
    await settle(tester, 1);
  }
  expect(tester.widget<TextField>(field).controller?.text, text);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() => initializeDateFormatting('pt_BR'));

  testWidgets(
    'consumidor e empresa conversam; recusa deixa a conversa só leitura',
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

      // A flag do servidor chega antes de qualquer tela.
      for (var i = 0; i < 100; i++) {
        final value = container.read(connectAvailabilityProvider);
        if (value is ConnectEnabled) break;
        await tester.pump(const Duration(milliseconds: 100));
      }
      final availability = container.read(connectAvailabilityProvider);
      expect(availability, isA<ConnectEnabled>());
      expect((availability as ConnectEnabled).config.conversations, isTrue);

      // 1) Visitante envia uma solicitação direta (sessão criada pelo app).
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
          'details': {
            'propertyType': 'RESIDENTIAL',
            'urgency': 'THIS_WEEK',
            'preferredPeriod': 'MORNING',
            'lastService': 'OVER_12_MONTHS',
          },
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
      print('PROTOCOLO:$code');

      // 2) A empresa (proprietário, no mesmo app) manda a primeira mensagem:
      //    registra a ciência implícita.
      await container
          .read(authControllerProvider.notifier)
          .login(email: _owner, password: _password);
      final company = container.read(companyConversationRepositoryProvider);
      ConversationSummary? summary;
      for (var i = 0; i < 20 && summary == null; i++) {
        final page = await company.list();
        summary = page.items
            .where((item) => item.request.code == code)
            .firstOrNull;
        if (summary == null) {
          await Future<void>.delayed(const Duration(milliseconds: 500));
        }
      }
      expect(summary, isNotNull, reason: 'conversa não chegou à empresa');
      await company.send(
        summary!.id,
        clientKey: newMessageKey(),
        body:
            'Olá! Aqui é da Clima Recife. Consigo ir amanhã às 9h para '
            'avaliar os dois splits. O acesso é pela portaria principal?',
      );

      // 3) Consumidor: Pedidos mostra a conversa com mensagem nova.
      container
        ..invalidate(partyConversationsProvider)
        ..invalidate(connectRequestsProvider);
      await show(const RequestsScreen());
      await until(tester, find.text('Conversas'));
      await until(tester, find.bySemanticsLabel(RegExp(r'não lidas?$')));
      await shot(tester, '30-pedidos-conversa-nao-lida');

      await tapIn(tester, find.textContaining(code).first);
      await until(tester, find.textContaining('Consigo ir amanhã'));
      await shot(tester, '31-conversa-consumidor');

      await type(tester, 'meu celular é 81 99999-1234');
      await until(tester, find.textContaining('Parece um telefone'));
      hideKeyboard();
      await shot(tester, '32-conversa-aviso-contato');

      await type(
        tester,
        'Bom dia! Sim, pela portaria principal. Amanhã às 9h está ótimo.',
      );
      await tapIn(tester, find.byKey(const Key('conversation-send')));
      await until(tester, find.textContaining('Amanhã às 9h está ótimo'));
      hideKeyboard();
      await shot(tester, '33-conversa-consumidor-respondeu');

      await appearance(tester, 'dark');
      await shot(tester, '34-conversa-consumidor-dark');
      await appearance(tester, 'light');

      // 4) Empresa: oportunidade com contador, cartão e conversa.
      container.invalidate(companyConversationsProvider);
      await show(const ConnectCompanyOpportunitiesScreen(), connect: false);
      await until(tester, find.textContaining(code));
      await until(tester, find.textContaining('mensage'));
      await shot(tester, '40-empresa-oportunidades-mensagem-nova');

      await tapIn(tester, find.textContaining(code).first);
      await until(tester, find.byKey(const Key('opportunity-conversation')));
      await tester.ensureVisible(
        find.byKey(const Key('opportunity-conversation')),
      );
      await shot(tester, '41-empresa-oportunidade-cartao-conversa');

      await tapIn(tester, find.byKey(const Key('opportunity-conversation')));
      await until(tester, find.textContaining('Amanhã às 9h está ótimo'));
      await shot(tester, '42-empresa-conversa');
      await tapIn(
        tester,
        find.byKey(const Key('conversation-request-context')),
      );
      await shot(tester, '43-empresa-conversa-contexto');

      await type(tester, 'Combinado. Até amanhã!');
      await tapIn(tester, find.byKey(const Key('conversation-send')));
      await until(tester, find.text('Combinado. Até amanhã!'));
      hideKeyboard();
      await shot(tester, '44-empresa-respondeu');

      // 5) Recusa: a conversa vira somente leitura para as duas pontas.
      final companyRepo = container.read(connectCompanyRepositoryProvider);
      final opportunity = await companyRepo.opportunity(summary.recipientId);
      await companyRepo.decline(
        summary.recipientId,
        opportunity['version'] as int,
        'NO_CAPACITY',
        'Agenda cheia nesta semana.',
        newMessageKey(),
      );
      container.invalidate(partyConversationsProvider);
      await show(const RequestsScreen());
      await until(tester, find.textContaining(code));
      await tapIn(tester, find.textContaining(code).first);
      await until(tester, find.textContaining('somente leitura'));
      expect(find.byKey(const Key('conversation-input')), findsNothing);
      await shot(tester, '35-conversa-somente-leitura');
      await appearance(tester, 'dark');
      await shot(tester, '36-conversa-somente-leitura-dark');
      await appearance(tester, 'light');

      // A empresa perde o conteúdo do consumidor; vê só o que ela mesma
      // escreveu e o aviso de mensagens ocultas.
      final after = await company.messages(summary.id);
      expect(after.conversation.status, ConversationStatus.readOnly);
      expect(after.items.where((m) => !m.mine && !m.isSystem), isEmpty);
      print(
        'EMPRESA-APOS-RECUSA: ocultas=${after.conversation.hiddenMessageCount}',
      );
    },
    skip: _owner == '' || _password == '' || _slug == '',
    timeout: const Timeout(Duration(minutes: 8)),
  );
}
