// Homologação do mapa real do Connect (CN-01.A).
//
// Roda só em simulador/aparelho, com token público e estilos de homologação:
//
//   mobile/tool/homologate-connect-map.sh <simulador> <pasta-de-evidências>
//
// O script sobe um /connect/config local com os estilos Orbit Light e Orbit
// Dark, concede a localização simulada e captura cada `SHOT:` como evidência.
//
// Duas partes: o app inteiro, guiado só pela interface (tema, cidade manual,
// localização, folha recolhida sob a barra), e a tela Explorar real com o
// mapa real recebendo fixtures GeoJSON. A segunda existe porque a sessão cria
// o próprio ProviderContainer e o teste não alcança o controlador do mapa
// dentro do app inteiro. Nenhum dado de produção, nenhum perfil real.
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/contracts/party_contracts.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/connect/presentation/explore_screen.dart';
import 'package:orbit_operator/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Três bairros de Recife com profissionais fictícios agrupados e alguns
/// pontos soltos — o suficiente para ver cluster, contagem e ponto isolado.
List<MapPoint> recifeFixtures() {
  const centers = [
    ('boa-viagem', -8.1194, -34.9006, 24),
    ('casa-forte', -8.0343, -34.9180, 14),
    ('olinda', -8.0089, -34.8553, 9),
  ];
  final points = <MapPoint>[];
  for (final (name, latitude, longitude, count) in centers) {
    for (var i = 0; i < count; i++) {
      final angle = i * 2.399963; // ângulo áureo: espalha sem sobrepor
      final radius = 0.0009 * math.sqrt(i + 1);
      points.add(
        MapPoint(
          id: '$name-$i',
          latitude: latitude + radius * math.sin(angle),
          longitude: longitude + radius * math.cos(angle),
          label: 'Fixture $name $i',
        ),
      );
    }
  }
  const loose = [
    (-8.0631, -34.8711),
    (-8.0476, -34.9310),
    (-8.1580, -34.9180),
    (-8.0870, -34.9550),
  ];
  for (final (i, (latitude, longitude)) in loose.indexed) {
    points.add(
      MapPoint(id: 'solto-$i', latitude: latitude, longitude: longitude),
    );
  }
  return points;
}

Future<void> settle(WidgetTester tester, [double seconds = 3]) async {
  for (var i = 0; i < seconds * 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

/// O script do host tira o print ao ver a linha; o teste espera o print.
Future<void> shot(WidgetTester tester, String name) async {
  await settle(tester, 4);
  // ignore: avoid_print
  print('SHOT:$name');
  await Future<void>.delayed(const Duration(seconds: 3));
}

/// Pede ao host para trocar a aparência do simulador.
Future<void> appearance(WidgetTester tester, String mode) async {
  // ignore: avoid_print
  print('APPEARANCE:$mode');
  await Future<void>.delayed(const Duration(seconds: 3));
  await settle(tester, 2);
}

const _lightStyle = String.fromEnvironment('CONNECT_MAPBOX_STYLE_LIGHT');
const _darkStyle = String.fromEnvironment('CONNECT_MAPBOX_STYLE_DARK');

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() => initializeDateFormatting('pt_BR'));

  testWidgets(
    'app inteiro: Orbit Light e Dark, cidade manual e folha recolhida',
    (tester) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.clear();
      await appearance(tester, 'light');
      await tester.pumpWidget(
        ProviderScope(
          overrides: [sharedPreferencesProvider.overrideWithValue(preferences)],
          child: const OrbitOperatorApp(),
        ),
      );
      await settle(tester, 10);
      expect(find.byKey(const ValueKey('orbit-connect-map')), findsOneWidget);
      await shot(tester, '01-app-light-inicial');

      // Posicionamento manual, sem pedir localização.
      await tester.tap(find.text('Escolher cidade').first);
      await settle(tester, 1);
      await tester.enterText(find.byType(TextField).last, 'Recife');
      await settle(tester, 1);
      await tester.tap(find.textContaining('Recife').last);
      await shot(tester, '02-app-light-cidade-manual');

      // Orbit Dark: o tema do sistema muda com a aba aberta.
      await appearance(tester, 'dark');
      await shot(tester, '03-app-dark-cidade-manual');

      // Folha recolhida: o conteúdo para acima da barra flutuante.
      await tester.fling(
        find.text('Serviços por perto'),
        const Offset(0, 600),
        1500,
      );
      await shot(tester, '04-app-dark-folha-recolhida');
      await appearance(tester, 'light');
      await shot(tester, '05-app-light-folha-recolhida');
    },
    skip: !hasUsableMapboxToken,
    timeout: const Timeout(Duration(minutes: 5)),
  );

  testWidgets(
    'Explorar real: GeoJSON com cluster em Light e Dark; localização sob demanda',
    (tester) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.clear();
      await appearance(tester, 'light');
      final config = ConnectConfig.fromJson({
        'map': {
          'styles': {'light': _lightStyle, 'dark': _darkStyle},
        },
      });
      expect(config.lightStyle, _lightStyle);
      expect(config.darkStyle, _darkStyle);

      ConnectMapController? map;
      var ready = 0;
      var unavailable = false;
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
          ready++;
        },
        onUnavailable: () {
          unavailable = true;
          onUnavailable();
        },
        events: events,
      );
      Future<void> waitReady(int count) async {
        for (var i = 0; i < 300 && ready < count && !unavailable; i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
        expect(unavailable, isFalse, reason: 'estilo ou token recusado');
        expect(ready, greaterThanOrEqualTo(count), reason: 'mapa não carregou');
      }

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            sharedPreferencesProvider.overrideWithValue(preferences),
            connectAvailabilityProvider.overrideWith(
              (_) =>
                  ConnectAvailabilityController.fixed(ConnectEnabled(config)),
            ),
            connectMapBuilderProvider.overrideWithValue(capture),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const ExploreScreen(),
          ),
        ),
      );
      await waitReady(1);

      final fixtures = recifeFixtures();
      await map!.showPoints(fixtures);
      await map!.moveTo(-8.07, -34.90, zoom: 11.2);
      await shot(tester, '06-geojson-light-clusters');
      await map!.moveTo(-8.1194, -34.9006, zoom: 15.2);
      await shot(tester, '07-geojson-light-pontos');

      await appearance(tester, 'dark');
      await waitReady(2);
      await map!.showPoints(fixtures);
      await map!.moveTo(-8.07, -34.90, zoom: 11.2);
      await shot(tester, '08-geojson-dark-clusters');
      await map!.moveTo(-8.1194, -34.9006, zoom: 15.2);
      await shot(tester, '09-geojson-dark-pontos');
      await appearance(tester, 'light');

      // Localização opcional, por último: o sistema só pergunta depois do
      // toque. Conceder e ver o ponto azul fica para o aparelho real — o
      // diálogo do iOS não é tocável pelo simctl e o emulador Android (API
      // 37) não entrega posição nova ao app.
      await tester.tap(find.byTooltip('Usar minha localização'));
      await shot(tester, '10-pedido-de-localizacao');
    },
    skip: !hasUsableMapboxToken || _lightStyle == '' || _darkStyle == '',
    timeout: const Timeout(Duration(minutes: 5)),
  );
}
