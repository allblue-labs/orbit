// Homologação do CN-02 em simulador ou emulador, contra um backend local
// descartável com perfis publicados de verdade (nenhum dado simulado no app).
//
// Rodado por `scripts/homologate-connect-profiles.mjs`, que sobe banco, API
// e portal, publica os perfis pela API, alterna Light/Dark e captura cada
// `SHOT:` como evidência. O token da Mapbox entra só por --dart-define.
// ignore_for_file: avoid_print
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/application/connect_directory.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_screen.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/connect/presentation/explore_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _owner = String.fromEnvironment('ORBIT_OWNER_EMAIL');
const _password = String.fromEnvironment('ORBIT_OWNER_PASSWORD');

/// Loja publicada (ponto exato) usada para tocar no marcador.
const _storefront = (latitude: -8.1194, longitude: -34.9006);

Future<void> settle(WidgetTester tester, [double seconds = 3]) async {
  for (var i = 0; i < seconds * 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<void> shot(WidgetTester tester, String name) async {
  await settle(tester, 4);
  print('SHOT:$name');
  await Future<void>.delayed(const Duration(seconds: 3));
}

Future<void> appearance(WidgetTester tester, String mode) async {
  print('APPEARANCE:$mode');
  await Future<void>.delayed(const Duration(seconds: 3));
  await settle(tester, 2);
}

/// Rola até o item da lista e toca nele.
Future<void> open(WidgetTester tester, String label) async {
  await tester.ensureVisible(find.text(label));
  await settle(tester, 1);
  await tester.tap(find.text(label));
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
    // Evidência do estado real antes de falhar.
    print('SHOT:falha-${DateTime.now().millisecondsSinceEpoch}');
    await Future<void>.delayed(const Duration(seconds: 3));
  }
  expect(finder, findsWidgets);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() => initializeDateFormatting('pt_BR'));

  testWidgets(
    'Explorar: perfis publicados do banco, resumo e perfil sem cadastro',
    (tester) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.clear();
      await appearance(tester, 'light');
      ConnectMapController? map;
      ConnectMapEvents? mapEvents;
      var generation = 0;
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
          map = controller;
          generation++;
        },
        onUnavailable: onUnavailable,
        events: mapEvents = events,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            sharedPreferencesProvider.overrideWithValue(preferences),
            connectMapBuilderProvider.overrideWithValue(capture),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const ExploreScreen(),
          ),
        ),
      );
      for (var i = 0; i < 300 && map == null; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(map, isNotNull, reason: 'mapa não carregou');
      await shot(tester, '00-explorar-mapa-pronto');

      // Brasil inteiro: largo demais para consultar — o app pede zoom.
      await tester.tap(find.text('Buscar serviços perto de você'));
      await until(tester, find.text('Aproxime o mapa'));
      await shot(tester, '01-explorar-brasil-aproxime');

      // Cidade escolhida à mão; a câmera para e o diretório responde.
      await tester.tap(find.text('Escolher cidade').first);
      await settle(tester, 1);
      await tester.enterText(find.byType(TextField).last, 'Recife');
      await settle(tester, 1);
      await tester.tap(find.textContaining('Recife').last);
      await until(tester, find.textContaining('nesta área'));
      await shot(tester, '02-explorar-recife-lista');

      await tester.fling(
        find.text('Serviços por perto'),
        const Offset(0, 600),
        1500,
      );
      await shot(tester, '03-explorar-recife-mapa');

      // O ponto exato da loja no centro do mapa: toque real no marcador.
      await map!.moveTo(_storefront.latitude, _storefront.longitude, zoom: 15);
      await settle(tester, 4);
      // No iOS o toque sintético do flutter_test não chega à view nativa da
      // Mapbox (UiKitView só recebe toques do UIKit). Tenta o toque real; se
      // o resumo não abrir, entrega o mesmo evento que o toque nativo entrega
      // (`onPointTap` com o slug do marcador), lido da API pública.
      await tester.tapAt(
        tester.getCenter(find.byKey(const ValueKey('orbit-connect-map'))),
      );
      await settle(tester, 3);
      if (find.text('Ver perfil').evaluate().isEmpty) {
        final container = ProviderScope.containerOf(
          tester.element(find.byType(ExploreScreen)),
        );
        final viewport = await container
            .read(connectDirectoryProvider)
            .viewport(
              [
                _storefront.longitude - 0.01,
                _storefront.latitude - 0.01,
                _storefront.longitude + 0.01,
                _storefront.latitude + 0.01,
              ].join(','),
            );
        final marker = viewport.markers.firstWhere(
          (marker) =>
              (marker.latitude - _storefront.latitude).abs() < 1e-4 &&
              (marker.longitude - _storefront.longitude).abs() < 1e-4,
        );
        print('MARCADOR:${marker.name} via onPointTap');
        mapEvents!.onPointTap!(marker.slug);
      }
      await until(tester, find.text('Ver perfil'));
      await shot(tester, '04-resumo-do-ponto');

      await tester.tap(find.text('Ver perfil'));
      await until(tester, find.text('Serviços'));
      await shot(tester, '05-perfil-publico-topo');
      await tester.drag(find.byType(ListView).last, const Offset(0, -700));
      await shot(tester, '06-perfil-publico-areas-certificacoes');
      await tester.pageBack();
      await settle(tester, 2);

      await appearance(tester, 'dark');
      for (var i = 0; i < 300 && generation < 2; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      await map!.moveTo(-8.07, -34.93, zoom: 10.8);
      await shot(tester, '07-explorar-recife-dark');
      await appearance(tester, 'light');
    },
    skip: !hasUsableMapboxToken,
    timeout: const Timeout(Duration(minutes: 6)),
  );

  testWidgets(
    'Área do proprietário: Orbit Connect com dados e geometrias do servidor',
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
            home: const ConnectCompanyScreen(),
          ),
        ),
      );
      await until(tester, find.text('Perfil e marca'));
      await shot(tester, '08-empresa-estado-e-publicacao');

      await tester.drag(find.byType(ListView).first, const Offset(0, -500));
      await settle(tester, 1);
      await shot(tester, '09-empresa-editores');

      await open(tester, 'Áreas de atendimento');
      await settle(tester, 12);
      await shot(tester, '10-empresa-areas-no-mapa');
      await tester.pageBack();
      await settle(tester, 2);

      await open(tester, 'Localização comercial');
      await settle(tester, 12);
      await shot(tester, '11-empresa-localizacao-no-mapa');
      await tester.pageBack();
      await settle(tester, 2);

      await open(tester, 'Catálogo de serviços');
      await settle(tester, 3);
      await shot(tester, '12-empresa-catalogo');
      await tester.pageBack();
      await settle(tester, 2);

      await open(tester, 'Pré-visualização');
      await until(tester, find.text('Serviços'));
      await shot(tester, '13-empresa-pre-visualizacao');
      await tester.pageBack();
      await settle(tester, 2);

      await appearance(tester, 'dark');
      await open(tester, 'Áreas de atendimento');
      await settle(tester, 12);
      await shot(tester, '14-empresa-areas-dark');
      await tester.pageBack();
      await appearance(tester, 'light');
    },
    skip: !hasUsableMapboxToken || _owner == '' || _password == '',
    timeout: const Timeout(Duration(minutes: 6)),
  );
}
