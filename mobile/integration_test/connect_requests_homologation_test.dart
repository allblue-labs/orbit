// Homologação do CN-03 em simulador ou emulador, contra um backend local
// descartável com empresas publicadas e solicitações reais.
//
// Rodado por `scripts/homologate-connect-requests.mjs`, que sobe banco, API e
// portal, publica os perfis e cria solicitações de visitantes pela API,
// alterna Light/Dark e captura cada `SHOT:` como evidência. O token da Mapbox
// entra só por --dart-define.
//
// Única troca: o seletor de fotos do sistema (UI nativa, fora do alcance do
// flutter_test) devolve uma foto gerada aqui. Redução, upload, sessão de
// visitante, envio e leitura da empresa são os do app, contra a API real.
// ignore_for_file: avoid_print
library;

import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker_platform_interface/image_picker_platform_interface.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/data/connect_request_repository.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_opportunities.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/connect/presentation/connect_profile_view.dart';
import 'package:orbit_operator/features/connect/presentation/connect_shell.dart';
import 'package:orbit_operator/features/connect/presentation/requests/connect_request_wizard.dart';
import 'package:orbit_operator/features/connect/presentation/requests/connect_requests_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _owner = String.fromEnvironment('ORBIT_OWNER_EMAIL');
const _password = String.fromEnvironment('ORBIT_OWNER_PASSWORD');
const _slug = String.fromEnvironment('ORBIT_CONNECT_SLUG');

/// Solicitação criada pela API (com foto) antes do app abrir.
const _seeded = String.fromEnvironment('ORBIT_OPPORTUNITY_CODE');

/// Ponto do atendimento marcado no mapa (Boa Viagem, dentro da cobertura).
const _site = (latitude: -8.1205, longitude: -34.9018);

/// Protocolo da solicitação que o consumidor envia pelo app.
String? _created;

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

/// Só dentro do assistente (o perfil atrás repete nomes de serviço).
Finder wizard(Finder finder) =>
    find.descendant(of: find.byType(ConnectRequestWizard), matching: finder);

Future<void> tapIn(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder.first);
  await settle(tester, 1);
  await tester.tap(finder.first);
  await settle(tester, 1);
}

Future<void> next(WidgetTester tester) =>
    tapIn(tester, wizard(find.widgetWithText(FilledButton, 'Continuar')));

void hideKeyboard() => FocusManager.instance.primaryFocus?.unfocus();

/// "Galeria" devolve esta foto: um split pingando, desenhado aqui.
class _GeneratedPhoto extends ImagePickerPlatform {
  @override
  Future<XFile?> getImageFromSource({
    required ImageSource source,
    ImagePickerOptions options = const ImagePickerOptions(),
  }) async {
    final image = img.Image(width: 1200, height: 900);
    img.fill(image, color: img.ColorRgb8(226, 220, 208));
    img.fillRect(
      image,
      x1: 0,
      y1: 760,
      x2: 1199,
      y2: 899,
      color: img.ColorRgb8(176, 156, 128),
    );
    img.fillRect(
      image,
      x1: 180,
      y1: 180,
      x2: 1020,
      y2: 450,
      radius: 40,
      color: img.ColorRgb8(250, 250, 248),
    );
    img.fillRect(
      image,
      x1: 230,
      y1: 370,
      x2: 970,
      y2: 400,
      radius: 14,
      color: img.ColorRgb8(224, 223, 219),
    );
    img.fillCircle(
      image,
      x: 960,
      y: 240,
      radius: 11,
      color: img.ColorRgb8(63, 179, 127),
    );
    for (final x in [380, 540, 720]) {
      img.fillCircle(
        image,
        x: x,
        y: 520 + x % 7 * 12,
        radius: 16,
        color: img.ColorRgb8(106, 169, 216),
      );
    }
    final bytes = Uint8List.fromList(img.encodeJpg(image, quality: 85));
    return XFile.fromData(bytes, mimeType: 'image/jpeg', name: 'split.jpg');
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() => initializeDateFormatting('pt_BR'));

  testWidgets(
    'consumidor sem cadastro: perfil → assistente → protocolo → Pedidos',
    (tester) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.clear();
      ImagePickerPlatform.instance = _GeneratedPhoto();
      await appearance(tester, 'light');

      ConnectMapController? pinMap;
      ConnectMapEvents? pinEvents;
      Widget capture({
        required String styleUri,
        required double latitude,
        required double longitude,
        required double zoom,
        required void Function(ConnectMapController controller) onReady,
        required VoidCallback onUnavailable,
        ConnectMapEvents events = const ConnectMapEvents(),
      }) => MapboxConnectMap.builder(
        styleUri: styleUri,
        latitude: latitude,
        longitude: longitude,
        zoom: zoom,
        onReady: (controller) {
          onReady(controller);
          pinMap = controller;
        },
        onUnavailable: onUnavailable,
        events: pinEvents = events,
      );
      final container = ProviderContainer(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(preferences),
          connectMapBuilderProvider.overrideWithValue(capture),
        ],
      );
      addTearDown(container.dispose);
      Future<void> show(Widget home) => tester.pumpWidget(
        UncontrolledProviderScope(
          key: UniqueKey(),
          container: container,
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: ConnectThemeScope(child: home),
          ),
        ),
      );

      await show(const ConnectProfileScreen(slug: _slug));
      await until(tester, find.text('Solicitar serviço'));
      await shot(tester, '01-perfil-solicitar-servico');

      await tester.tap(find.text('Solicitar serviço'));
      await until(tester, find.text('Qual serviço?'));
      await tapIn(tester, wizard(find.text('Higienização de ar-condicionado')));
      await tapIn(tester, wizard(find.byTooltip('Mais')));
      await shot(tester, '02-assistente-servico');
      await next(tester);

      await until(tester, find.text('Sobre o serviço'));
      for (final option in [
        'Residência',
        'Nesta semana',
        'Manhã',
        'Há mais de 1 ano',
      ]) {
        await tapIn(tester, wizard(find.text(option)));
      }
      await tester.drag(wizard(find.byType(ListView)), const Offset(0, 1200));
      await shot(tester, '03-assistente-detalhes');
      await next(tester);

      await until(tester, find.text('Descreva o que precisa'));
      await tester.enterText(
        wizard(find.byType(TextField)),
        'O split da sala parou de gelar e pinga água na parede. '
        'Prefiro atendimento pela manhã, em dia de semana.',
      );
      hideKeyboard();
      await shot(tester, '04-assistente-descricao-privacidade');
      await next(tester);

      await until(tester, find.text('Fotos (opcional)'));
      await tapIn(tester, wizard(find.text('Galeria')));
      await until(tester, wizard(find.byType(Image)));
      await shot(tester, '05-assistente-foto');
      await next(tester);

      await until(tester, find.text('Onde será o atendimento'));
      for (var i = 0; i < 300 && pinMap == null; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(pinMap, isNotNull, reason: 'mapa do local não carregou');
      await pinMap!.moveTo(_site.latitude, _site.longitude, zoom: 14);
      await settle(tester, 4);
      // No iOS o toque sintético não chega à view nativa da Mapbox: entrega o
      // mesmo evento que o toque nativo entrega (`onMapTap`).
      await tester.tapAt(
        tester.getCenter(
          wizard(find.byKey(const ValueKey('orbit-connect-map'))),
        ),
      );
      await settle(tester, 2);
      if (find.text('Local marcado no mapa.').evaluate().isEmpty) {
        print('PINO: via onMapTap');
        pinEvents!.onMapTap!(_site.latitude, _site.longitude);
      }
      await until(tester, find.text('Local marcado no mapa.'));
      await tester.enterText(
        wizard(find.byType(TextField)),
        'Boa Viagem, Recife',
      );
      hideKeyboard();
      await shot(tester, '06-assistente-local-aproximado');
      await next(tester);

      await until(tester, find.text('Revise antes de enviar'));
      await shot(tester, '07-assistente-revisao');
      await tapIn(tester, wizard(find.text('Enviar solicitação')));
      await until(tester, find.textContaining('Protocolo CN-'), seconds: 60);
      // O protocolo é selecionável (EditableText), para o consumidor copiar.
      final protocol = tester.widget(
        find.textContaining('Protocolo CN-').first,
      );
      _created = switch (protocol) {
        Text(:final data) => data!,
        EditableText(:final controller) => controller.text,
        _ => throw StateError('protocolo ilegível'),
      }.replaceFirst('Protocolo ', '');
      print('PROTOCOLO:$_created');
      await shot(tester, '08-assistente-protocolo');

      await tester.tap(find.text('Concluir'));
      await until(tester, find.textContaining(_created!));
      await shot(tester, '09-pedido-detalhe');
      await tester.drag(find.byType(ListView).last, const Offset(0, -900));
      await shot(tester, '10-pedido-historico');
      await tapIn(tester, find.text('Cancelar solicitação'));
      await until(tester, find.text('Cancelar solicitação?'));
      await shot(tester, '11-pedido-confirmar-cancelamento');
      await tester.tap(find.text('Voltar'));
      await settle(tester, 1);

      container.invalidate(connectRequestsProvider);
      await show(const RequestsScreen());
      await until(tester, find.textContaining(_created!));
      await shot(tester, '12-pedidos-lista');

      await appearance(tester, 'dark');
      await shot(tester, '13-pedidos-lista-dark');
      await tester.tap(find.textContaining(_created!).first);
      await until(tester, find.text('Solicitação'));
      await shot(tester, '14-pedido-detalhe-dark');

      await show(const ConnectProfileScreen(slug: _slug));
      await until(tester, find.text('Solicitar serviço'));
      await shot(tester, '15-perfil-dark');
      await tester.tap(find.text('Solicitar serviço'));
      await until(tester, find.text('Qual serviço?'));
      await shot(tester, '16-assistente-dark');
      await tapIn(tester, wizard(find.text('Cancelar')));
      await appearance(tester, 'light');
      expect(
        container.read(connectAvailabilityProvider),
        isA<ConnectEnabled>(),
      );
    },
    skip: !hasUsableMapboxToken || _slug == '',
    timeout: const Timeout(Duration(minutes: 8)),
  );

  testWidgets(
    'empresa: oportunidade recebida, ciência e recusa na Área do proprietário',
    (tester) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.clear();
      await appearance(tester, 'light');
      final container = ProviderContainer(
        overrides: [sharedPreferencesProvider.overrideWithValue(preferences)],
      );
      addTearDown(container.dispose);
      await container
          .read(authControllerProvider.notifier)
          .login(email: _owner, password: _password);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const ConnectCompanyOpportunitiesScreen(),
          ),
        ),
      );
      final mine = _created ?? _seeded;
      await until(tester, find.textContaining(mine));
      await shot(tester, '20-empresa-oportunidades');

      await tester.tap(find.textContaining(mine).first);
      await until(tester, find.text('Registrar ciência'));
      await until(tester, find.byType(Image));
      await shot(tester, '21-empresa-oportunidade-detalhe');
      await tester.drag(find.byType(ListView).last, const Offset(0, -700));
      await shot(tester, '22-empresa-oportunidade-fotos-historico');
      await tapIn(tester, find.text('Registrar ciência'));
      await until(tester, find.text('Ciência registrada'));
      await tester.drag(find.byType(ListView).last, const Offset(0, 1500));
      await until(tester, find.textContaining('Em análise'));
      await shot(tester, '23-empresa-em-analise');
      await tester.pageBack();
      await settle(tester, 2);

      await tester.tap(find.textContaining(_seeded).first);
      await until(tester, find.text('Recusar'));
      await tapIn(tester, find.text('Recusar'));
      await until(tester, find.text('Recusar solicitação'));
      await tapIn(tester, find.text('Sem agenda no momento'));
      await shot(tester, '24-empresa-recusa-motivo');
    },
    skip: _owner == '' || _password == '' || _seeded == '',
    timeout: const Timeout(Duration(minutes: 6)),
  );
}
