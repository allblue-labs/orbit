/// CN-01 — shell público do Orbit Connect.
///
/// Cobre o que pode quebrar o app de quem já usa o Orbit: a decisão de rota
/// com o Connect desligado, pendente e ligado; a leitura da flag do servidor;
/// e os estados da tela Explorar sem depender da view nativa da Mapbox.
/// O mapa real **não** é validado aqui — isso exige token e aparelho.
library;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/contracts/party_contracts.dart';
import 'package:orbit_operator/core/location/location_service.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/routing/orbit_router.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/authentication/application/auth_controller.dart';
import 'package:orbit_operator/features/authentication/data/auth_repository.dart';
import 'package:orbit_operator/features/authentication/domain/session.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/application/party_controller.dart';
import 'package:orbit_operator/features/connect/data/connect_areas.dart';
import 'package:orbit_operator/core/network/connect_config_source.dart';
import 'package:orbit_operator/core/network/party_client.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/connect/presentation/connect_shell.dart';
import 'package:orbit_operator/features/connect/presentation/connect_tabs.dart';
import 'package:orbit_operator/features/connect/presentation/explore_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/fakes.dart';

const _config = ConnectConfig(
  lightStyle: 'mapbox://styles/mapbox/light-v11',
  darkStyle: 'mapbox://styles/mapbox/dark-v11',
  identity: true,
  discovery: false,
  requests: false,
  termsVersion: '2026-11-28.1',
  privacyVersion: '2026-11-28.1',
);

class _Source implements ConnectConfigSource {
  _Source(this.result);
  final Future<ConnectConfig?> Function() result;
  int calls = 0;
  @override
  Future<ConnectConfig?> fetch() {
    calls++;
    return result();
  }
}

class _Auth extends AuthController {
  _Auth(OrbitApiClient client)
    : super(
        repository: AuthRepository(
          client: client,
          storage: InMemoryTokenStorage(),
        ),
        authenticator: client.authenticator,
      ) {
    state = const AuthUnauthenticated();
  }
}

class _MemoryStore implements PartyCredentialStore {
  @override
  Future<void> clear() async {}
  @override
  Future<String?> readRefresh() async => null;
  @override
  Future<void> writeRefresh(String value) async {}
}

class _FakeMap implements ConnectMapController {
  final moves = <(double, double)>[];
  @override
  Future<void> moveTo(
    double latitude,
    double longitude, {
    double zoom = 12,
  }) async => moves.add((latitude, longitude));
  @override
  Future<void> setBottomInset(double inset) async {}
  @override
  Future<void> showPoints(List<MapPoint> points) async {}
  @override
  Future<void> showAreas(
    List<Map<String, Object?>> geometries, {
    List<MapPoint> marks = const [],
  }) async {}
  @override
  Future<void> showUserLocation(bool enabled) async {}
}

/// Substitui a view nativa: avisa "pronto" uma única vez, como o SDK.
class _FakeMapWidget extends StatefulWidget {
  const _FakeMapWidget({required this.styleUri, required this.onReady});
  final String styleUri;
  final VoidCallback onReady;
  @override
  State<_FakeMapWidget> createState() => _FakeMapWidgetState();
}

class _FakeMapWidgetState extends State<_FakeMapWidget> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => widget.onReady());
  }

  @override
  Widget build(BuildContext context) => ColoredBox(
    key: const Key('fake-map'),
    color: Colors.blueGrey,
    child: Text(widget.styleUri),
  );
}

class _DeniedLocation implements LocationService {
  @override
  Future<LocationResult> currentPosition() async => const LocationUnavailable(
    LocationUnavailableReason.permissionDeniedForever,
  );
}

void main() {
  group('connectRouteDecision', () {
    test('desligado: rotas públicas não abrem e nada mais muda', () {
      for (final path in ConnectRoutes.all) {
        expect(
          connectRouteDecision(
            connect: const ConnectDisabled(),
            teamSignedIn: false,
            location: path,
          )?.target,
          OrbitRoutes.login,
        );
        expect(
          connectRouteDecision(
            connect: const ConnectDisabled(),
            teamSignedIn: true,
            location: path,
          )?.target,
          OrbitRoutes.home,
        );
      }
      for (final path in [
        OrbitRoutes.splash,
        OrbitRoutes.login,
        OrbitRoutes.home,
        '/clientes',
      ]) {
        expect(
          connectRouteDecision(
            connect: const ConnectDisabled(),
            teamSignedIn: false,
            location: path,
          ),
          isNull,
        );
      }
    });

    test(
      'pendente: sem sessão espera na splash; com sessão segue para o workspace',
      () {
        expect(
          connectRouteDecision(
            connect: const ConnectPending(),
            teamSignedIn: false,
            location: OrbitRoutes.login,
          )?.target,
          OrbitRoutes.splash,
        );
        expect(
          connectRouteDecision(
            connect: const ConnectPending(),
            teamSignedIn: true,
            location: OrbitRoutes.splash,
          ),
          isNull,
        );
      },
    );

    test(
      'ligado: sem sessão abre no mapa; login e workspace seguem como antes',
      () {
        const on = ConnectEnabled(_config);
        expect(
          connectRouteDecision(
            connect: on,
            teamSignedIn: false,
            location: OrbitRoutes.splash,
          )?.target,
          ConnectRoutes.explore,
        );
        expect(
          connectRouteDecision(
            connect: on,
            teamSignedIn: false,
            location: ConnectRoutes.toolkit,
          )?.target,
          isNull,
        );
        expect(
          connectRouteDecision(
            connect: on,
            teamSignedIn: false,
            location: OrbitRoutes.login,
          ),
          isNull,
        );
        // A sessão profissional restaurada não passa pelo mapa.
        expect(
          connectRouteDecision(
            connect: on,
            teamSignedIn: true,
            location: OrbitRoutes.splash,
          ),
          isNull,
        );
        // `/clientes` (equipe) não é rota pública só por começar parecido.
        expect(isConnectPublicPath('/contas'), isFalse);
        expect(isConnectPublicPath('/conta'), isTrue);
      },
    );
  });

  group('ConnectAvailabilityController', () {
    setUp(() => SharedPreferences.setMockInitialValues({}));

    test('sem a flag de build não consulta o servidor', () async {
      final source = _Source(() async => _config);
      final controller = ConnectAvailabilityController(
        buildEnabled: false,
        source: source,
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.state, isA<ConnectDisabled>());
      expect(source.calls, 0);
    });

    test(
      '404 desliga, 200 liga e guarda; sem rede usa a última configuração',
      () async {
        final preferences = await SharedPreferences.getInstance();
        final off = ConnectAvailabilityController(
          buildEnabled: true,
          source: _Source(() async => null),
          preferences: preferences,
        );
        await Future<void>.delayed(Duration.zero);
        expect(off.state, isA<ConnectDisabled>());

        final on = ConnectAvailabilityController(
          buildEnabled: true,
          source: _Source(() async => _config),
          preferences: preferences,
        );
        await Future<void>.delayed(Duration.zero);
        expect(on.state, isA<ConnectEnabled>());

        final offline = ConnectAvailabilityController(
          buildEnabled: true,
          source: _Source(
            () async => throw DioException(requestOptions: RequestOptions()),
          ),
          preferences: preferences,
        );
        await Future<void>.delayed(Duration.zero);
        expect(
          (offline.state as ConnectEnabled).config.darkStyle,
          _config.darkStyle,
        );
      },
    );

    test(
      'kill switch: shell ligado recolhe quando o servidor passa a responder 404',
      () async {
        var serverOn = true;
        final controller = ConnectAvailabilityController(
          buildEnabled: true,
          source: _Source(() async => serverOn ? _config : null),
          preferences: await SharedPreferences.getInstance(),
        );
        await Future<void>.delayed(Duration.zero);
        expect(controller.state, isA<ConnectEnabled>());
        serverOn = false;
        // O mesmo refresh que roda quando o app volta ao primeiro plano.
        await controller.refresh();
        expect(controller.state, isA<ConnectDisabled>());
        // E o cache foi apagado: offline depois disso, continua desligado.
        final offline = ConnectAvailabilityController(
          buildEnabled: true,
          source: _Source(() async => throw StateError('offline')),
          preferences: await SharedPreferences.getInstance(),
        );
        await Future<void>.delayed(Duration.zero);
        expect(offline.state, isA<ConnectDisabled>());
      },
    );

    test(
      'cache offline expira: depois de 72 h sem servidor, desliga',
      () async {
        final preferences = await SharedPreferences.getInstance();
        var now = DateTime.utc(2026, 12, 17, 12);
        ConnectAvailabilityController(
          buildEnabled: true,
          source: _Source(() async => _config),
          preferences: preferences,
          clock: () => now,
        );
        await Future<void>.delayed(Duration.zero);
        ConnectAvailabilityController offlineAt(DateTime moment) {
          now = moment;
          return ConnectAvailabilityController(
            buildEnabled: true,
            source: _Source(() async => throw StateError('offline')),
            preferences: preferences,
            clock: () => now,
          );
        }

        final recent = offlineAt(DateTime.utc(2026, 12, 19, 12));
        await Future<void>.delayed(Duration.zero);
        expect(recent.state, isA<ConnectEnabled>());
        final stale = offlineAt(DateTime.utc(2026, 12, 20, 13));
        await Future<void>.delayed(Duration.zero);
        expect(stale.state, isA<ConnectDisabled>());
      },
    );

    test('sem rede e sem cache, continua desligado', () async {
      final controller = ConnectAvailabilityController(
        buildEnabled: true,
        source: _Source(() async => throw StateError('offline')),
        preferences: await SharedPreferences.getInstance(),
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.state, isA<ConnectDisabled>());
    });

    test('estilo fora do domínio da Mapbox é recusado', () {
      final config = ConnectConfig.fromJson({
        'map': {
          'styles': {
            'light': 'https://evil.example/style.json',
            'dark': 'mapbox://styles/a/b',
          },
        },
      });
      expect(config.lightStyle, 'mapbox://styles/mapbox/light-v11');
      expect(config.darkStyle, 'mapbox://styles/a/b');
    });
  });

  test('a busca manual de cidade é local e ignora acento', () {
    expect(
      searchConnectAreas('sao').map((a) => a.code),
      containsAll(['sao-paulo-sp', 'sao-luis-ma']),
    );
    expect(searchConnectAreas('PE').single.code, 'recife-pe');
    expect(searchConnectAreas('pessoa').single.code, 'joao-pessoa-pb');
  });

  group('telas', () {
    late SharedPreferences preferences;
    late OrbitApiClient api;

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      preferences = await SharedPreferences.getInstance();
      api = OrbitApiClient.create(
        environment: OrbitEnvironment.fromDefines(),
        storage: InMemoryTokenStorage(),
        logger: const OrbitLogger(isProduction: true),
      );
    });

    Future<void> pump(
      WidgetTester tester,
      Widget child, {
      bool mapConfigured = true,
      LocationService? location,
      _FakeMap? map,
    }) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            sharedPreferencesProvider.overrideWithValue(preferences),
            authControllerProvider.overrideWith((_) => _Auth(api)),
            connectAvailabilityProvider.overrideWith(
              (_) => ConnectAvailabilityController.fixed(
                const ConnectEnabled(_config),
              ),
            ),
            partyClientProvider.overrideWithValue(
              PartyClient(
                dio: Dio(),
                store: _MemoryStore(),
                platform: 'ANDROID',
              ),
            ),
            connectMapConfiguredProvider.overrideWithValue(mapConfigured),
            if (location != null)
              locationServiceProvider.overrideWithValue(location),
            connectMapBuilderProvider.overrideWithValue(
              ({
                required styleUri,
                required latitude,
                required longitude,
                required zoom,
                required onReady,
                required onUnavailable,
                events = const ConnectMapEvents(),
              }) => _FakeMapWidget(
                styleUri: styleUri,
                onReady: () => onReady(map ?? _FakeMap()),
              ),
            ),
          ],
          child: MaterialApp(theme: OrbitTheme.light(), home: child),
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets(
      'Explorar: mapa, acesso profissional e o vazio honesto da região',
      (tester) async {
        await pump(tester, const ExploreScreen());
        expect(find.byKey(const Key('fake-map')), findsOneWidget);
        expect(find.text('mapbox://styles/mapbox/light-v11'), findsOneWidget);
        expect(find.text('Sou profissional'), findsOneWidget);
        // O vazio fica no corpo da folha, acima da barra: aparece ao rolar.
        await tester.scrollUntilVisible(
          find.text('Nenhuma empresa publicada por aqui ainda'),
          120,
          scrollable: find.byType(Scrollable).last,
        );
        expect(
          find.text('Nenhuma empresa publicada por aqui ainda'),
          findsOneWidget,
        );
        expect(find.text('Carregando o mapa…'), findsNothing);
      },
    );

    testWidgets(
      'Explorar: recolhida, a folha mantém título e localização acima da barra',
      (tester) async {
        tester.view.physicalSize = const Size(1206, 2622); // iPhone 17
        tester.view.devicePixelRatio = 3;
        tester.view.padding = const FakeViewPadding(bottom: 102);
        addTearDown(tester.view.reset);
        await pump(tester, const ExploreScreen());
        await tester.fling(
          find.text('Serviços por perto'),
          const Offset(0, 600),
          2000,
        );
        await tester.pumpAndSettle();
        final navTop = 874 - 34 - connectNavigationReserve;
        for (final finder in [
          find.text('Serviços por perto'),
          find.byTooltip('Usar minha localização'),
          find.text('Escolher cidade'),
        ]) {
          expect(
            tester.getRect(finder).bottom,
            lessThanOrEqualTo(navTop),
            reason: '$finder ficou sob a barra flutuante',
          );
        }
      },
    );

    testWidgets(
      'Explorar sem token: mapa indisponível, navegação manual segue',
      (tester) async {
        await pump(tester, const ExploreScreen(), mapConfigured: false);
        expect(find.byKey(const Key('fake-map')), findsNothing);
        expect(find.text('Mapa indisponível no momento'), findsOneWidget);
        await tester.scrollUntilVisible(
          find.text('Explorar outra cidade'),
          120,
          scrollable: find.byType(Scrollable).last,
        );
        expect(find.text('Explorar outra cidade'), findsOneWidget);
      },
    );

    testWidgets(
      'Explorar: localização negada oferece ajustes; cidade move o mapa',
      (tester) async {
        final map = _FakeMap();
        await pump(
          tester,
          const ExploreScreen(),
          location: _DeniedLocation(),
          map: map,
        );
        await tester.tap(find.byTooltip('Usar minha localização'));
        await tester.pumpAndSettle();
        expect(find.text('Sem acesso à localização'), findsOneWidget);
        expect(find.text('Abrir ajustes'), findsOneWidget);

        await tester.tap(find.text('Escolher cidade'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).last, 'recif');
        await tester.pumpAndSettle();
        await tester.tap(find.text('Recife'));
        await tester.pumpAndSettle();
        expect(map.moves.last, (
          connectAreaByCode('recife-pe')!.latitude,
          connectAreaByCode('recife-pe')!.longitude,
        ));
        expect(preferences.getString('orbit.connect.area'), 'recife-pe');
      },
    );

    testWidgets('Toolkit: só vitrine, com os dois caminhos comerciais', (
      tester,
    ) async {
      await pump(tester, const ToolkitScreen());
      await tester.scrollUntilVisible(find.text('Já sou cliente Orbit'), 200);
      expect(find.text('Experimentar grátis por 15 dias'), findsOneWidget);
      expect(find.text('Já sou cliente Orbit'), findsOneWidget);
      expect(
        orbitTrialSignupUri.toString(),
        'https://portal-orbit.com.br/cadastro',
      );
    });

    testWidgets('Conta: visitante sem sessão, acesso profissional à vista', (
      tester,
    ) async {
      await pump(tester, const AccountScreen());
      expect(find.text('Entrar como profissional'), findsOneWidget);
      expect(find.text('Você está navegando como visitante'), findsOneWidget);
    });
  });
}
