/// CN-02 — diretório público do Connect no app.
///
/// Cobre a leitura dos contratos públicos (lista positiva), a busca por área
/// visível na Explorar, o resumo do ponto, o perfil detalhado sem ação
/// simulada e os estados vazio, "aproxime o mapa" e falha — sem a view
/// nativa da Mapbox.
library;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/contracts/connect_directory_contracts.dart';
import 'package:orbit_operator/core/contracts/party_contracts.dart';
import 'package:orbit_operator/core/network/connect_directory_source.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/network/party_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/authentication/application/auth_controller.dart';
import 'package:orbit_operator/features/authentication/data/auth_repository.dart';
import 'package:orbit_operator/features/authentication/domain/session.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/application/connect_directory.dart';
import 'package:orbit_operator/features/connect/application/party_controller.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/connect/presentation/connect_profile_view.dart';
import 'package:orbit_operator/features/connect/presentation/explore_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/fakes.dart';

const _config = ConnectConfig(
  lightStyle: 'mapbox://styles/mapbox/light-v11',
  darkStyle: 'mapbox://styles/mapbox/dark-v11',
  identity: true,
  discovery: true,
  requests: false,
  termsVersion: '2026-11-28.1',
  privacyVersion: '2026-11-28.1',
);

Map<String, Object?> _feature(String slug, String name, {String? display}) => {
  'type': 'Feature',
  'geometry': {
    'type': 'Point',
    'coordinates': [-34.9, -8.05],
  },
  'properties': {
    'slug': slug,
    'name': name,
    'display': display ?? 'APPROXIMATE',
    'headline': 'Climatização para residências',
    'logoUrl': null,
    'brandColor': '#0E7C86',
    'specialties': [
      {'code': 'RESIDENTIAL_AC', 'label': 'Climatização residencial'},
    ],
    'serviceCount': 3,
    'acceptingRequests': true,
    'hasStorefront': false,
  },
};

final _profileJson = <String, Object?>{
  'slug': 'frio-recife',
  'displayName': 'Frio Recife',
  'headline': 'Climatização para residências',
  'description': 'Instalação e higienização de splits em Recife e região.',
  'logoUrl': null,
  'brandColor': '#0E7C86',
  'segments': [
    {'code': 'RESIDENTIAL', 'label': 'Residências'},
  ],
  'specialties': [
    {'code': 'RESIDENTIAL_AC', 'label': 'Climatização residencial'},
  ],
  'serviceMode': 'ON_SITE',
  'acceptingRequests': true,
  'businessHours': {
    'weekly': [
      {'day': 'MON', 'opens': '08:00', 'closes': '18:00'},
    ],
    'emergency24h': true,
    'note': null,
  },
  'services': [
    {
      'serviceCode': 'AC_CLEANING',
      'label': 'Higienização de ar-condicionado',
      'category': {'code': 'CLEANING', 'label': 'Higienização'},
      'equipmentTypes': [
        {'code': 'SPLIT_HI_WALL', 'label': 'Split hi-wall'},
      ],
      'description': null,
      'conditions': 'Material à parte',
      'commercialMode': {'code': 'STARTING_AT', 'label': 'A partir de'},
      'priceFromCents': 15000,
    },
  ],
  'certifications': [
    {
      'kind': {'code': 'NR35', 'label': 'NR-35 — trabalho em altura'},
      'title': 'NR-35',
      'issuer': 'SENAI',
      'validUntil': null,
      'verification': 'DECLARED',
    },
  ],
  'storefronts': <Object?>[],
  'areas': [
    {
      'kind': 'RADIUS',
      'label': 'Grande Recife',
      'radiusKm': 15,
      'regionName': null,
    },
  ],
  'points': <Object?>[],
  'coverage': {'type': 'Point', 'coordinates': <Object?>[]},
  'publishedAt': '2026-12-17T12:00:00.000Z',
};

class _Directory implements ConnectDirectorySource {
  _Directory({this.features = const [], this.failure});
  final List<Map<String, Object?>> features;
  final Object? failure;
  final queries = <(String, String?)>[];

  @override
  Future<ConnectViewport> viewport(String bbox, {String? service}) async {
    queries.add((bbox, service));
    if (failure != null) throw failure!;
    return ConnectViewport.fromJson({
      'type': 'FeatureCollection',
      'features': features,
      'truncated': false,
    });
  }

  @override
  Future<ConnectPublicProfile?> profile(String slug) async =>
      slug == 'frio-recife'
      ? ConnectPublicProfile.fromJson(_profileJson)
      : null;
}

class _Map implements ConnectMapController {
  List<MapPoint> points = const [];
  @override
  Future<void> moveTo(
    double latitude,
    double longitude, {
    double zoom = 12,
  }) async {}
  @override
  Future<void> setBottomInset(double inset) async {}
  @override
  Future<void> showPoints(List<MapPoint> points) async => this.points = points;
  @override
  Future<void> showAreas(
    List<Map<String, Object?>> geometries, {
    List<MapPoint> marks = const [],
  }) async {}
  @override
  Future<void> showUserLocation(bool enabled) async {}
}

/// Mapa falso: fica pronto e para a câmera na área pedida, como o SDK.
class _MapWidget extends StatefulWidget {
  const _MapWidget({
    required this.onReady,
    required this.events,
    required this.bounds,
  });
  final VoidCallback onReady;
  final ConnectMapEvents events;
  final MapBounds bounds;

  @override
  State<_MapWidget> createState() => _MapWidgetState();
}

class _MapWidgetState extends State<_MapWidget> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      widget.onReady();
      widget.events.onCameraIdle?.call(widget.bounds);
    });
  }

  @override
  Widget build(BuildContext context) =>
      const ColoredBox(color: Colors.blueGrey);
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

const _recife = MapBounds(
  minLatitude: -8.2,
  minLongitude: -35.1,
  maxLatitude: -7.9,
  maxLongitude: -34.8,
  zoom: 11,
);

void main() {
  group('contratos públicos', () {
    test(
      'marcadores inválidos são ignorados e a lista tem uma por empresa',
      () {
        final viewport = ConnectViewport.fromJson({
          'features': [
            _feature('frio-recife', 'Frio Recife'),
            _feature('frio-recife', 'Frio Recife', display: 'EXACT'),
            {
              'type': 'Feature',
              'geometry': {'type': 'Polygon'},
            },
            {
              'properties': {'slug': 'sem-geometria'},
            },
          ],
          'truncated': true,
        });
        expect(viewport.markers, hasLength(2));
        expect(viewport.companies.map((m) => m.slug), ['frio-recife']);
        expect(viewport.truncated, isTrue);
        expect(
          viewport.markers.first.specialties.single.label,
          'Climatização residencial',
        );
      },
    );

    test('perfil: certificação declarada e só geometria de área', () {
      final profile = ConnectPublicProfile.fromJson(_profileJson);
      expect(profile.certifications.single.verified, isFalse);
      // Um Point no lugar da cobertura não vira desenho.
      expect(profile.coverage, isNull);
      expect(profile.services.single.priceFromCents, 15000);
      expect(connectMoney(15000), r'R$ 150,00');
      expect(connectMoney(123456789), r'R$ 1.234.567,89');
    });

    test('bbox no formato do servidor', () {
      expect(_recife.bbox, '-35.10000,-8.20000,-34.80000,-7.90000');
    });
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

    Future<_Map> pump(
      WidgetTester tester,
      _Directory directory, {
      MapBounds bounds = _recife,
      Widget? home,
    }) async {
      final map = _Map();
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
              PartyClient(dio: Dio(), store: _MemoryStore(), platform: 'IOS'),
            ),
            connectMapConfiguredProvider.overrideWithValue(true),
            connectDirectoryProvider.overrideWithValue(directory),
            connectMapBuilderProvider.overrideWithValue(
              ({
                required styleUri,
                required latitude,
                required longitude,
                required zoom,
                required onReady,
                required onUnavailable,
                events = const ConnectMapEvents(),
              }) => _MapWidget(
                onReady: () => onReady(map),
                events: events,
                bounds: bounds,
              ),
            ),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: home ?? const ExploreScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle(const Duration(milliseconds: 400));
      return map;
    }

    testWidgets('Explorar busca a área visível e mostra as empresas', (
      tester,
    ) async {
      final directory = _Directory(
        features: [_feature('frio-recife', 'Frio Recife')],
      );
      final map = await pump(tester, directory);
      expect(directory.queries.single.$1, _recife.bbox);
      expect(map.points.single.id, 'frio-recife');
      await tester.scrollUntilVisible(
        find.text('1 empresa nesta área'),
        120,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('Frio Recife'), findsOneWidget);
    });

    testWidgets('filtro de serviço vai para o servidor', (tester) async {
      final directory = _Directory(
        features: [_feature('frio-recife', 'Frio Recife')],
      );
      await pump(tester, directory);
      await tester.scrollUntilVisible(
        find.text('Higienização'),
        60,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Higienização'));
      await tester.pumpAndSettle();
      expect(directory.queries.last.$2, 'AC_CLEANING');
    });

    testWidgets('área grande demais pede para aproximar, sem consultar', (
      tester,
    ) async {
      final directory = _Directory();
      await pump(
        tester,
        directory,
        bounds: const MapBounds(
          minLatitude: -34,
          minLongitude: -74,
          maxLatitude: 5,
          maxLongitude: -34,
          zoom: 3,
        ),
      );
      expect(directory.queries, isEmpty);
      await tester.scrollUntilVisible(
        find.text('Aproxime o mapa'),
        120,
        scrollable: find.byType(Scrollable).first,
      );
    });

    testWidgets('sem empresas: o vazio honesto', (tester) async {
      await pump(tester, _Directory());
      await tester.scrollUntilVisible(
        find.text('Nenhuma empresa publicada por aqui ainda'),
        120,
        scrollable: find.byType(Scrollable).first,
      );
    });

    testWidgets('falha de rede: nada inventado, nova tentativa', (
      tester,
    ) async {
      final map = await pump(tester, _Directory(failure: Exception('rede')));
      expect(map.points, isEmpty);
      await tester.scrollUntilVisible(
        find.text('Não foi possível buscar empresas agora'),
        120,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('Tentar novamente'), findsOneWidget);
    });

    testWidgets('perfil público: catálogo, áreas, certificação declarada e '
        'nenhuma ação simulada', (tester) async {
      await pump(
        tester,
        _Directory(),
        home: const ConnectProfileScreen(slug: 'frio-recife'),
      );
      expect(find.text('Frio Recife'), findsOneWidget);
      expect(find.text('Higienização de ar-condicionado'), findsOneWidget);
      expect(find.text(r'A partir de · R$ 150,00'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.textContaining('não verificada pelo Orbit'),
        120,
      );
      expect(find.text('Grande Recife · raio de 15 km'), findsOneWidget);
      for (final forbidden in [
        'orçamento',
        'Orçamento',
        'Solicitar',
        'Contratar',
        'WhatsApp',
        'Ligar',
      ]) {
        expect(find.textContaining(forbidden), findsNothing);
      }
    });

    testWidgets('perfil fora do ar: mesma resposta para qualquer motivo', (
      tester,
    ) async {
      await pump(
        tester,
        _Directory(),
        home: const ConnectProfileScreen(slug: 'pausado'),
      );
      expect(find.text('Perfil indisponível'), findsOneWidget);
    });

    testWidgets('resumo do ponto com o sistema em modo escuro', (tester) async {
      tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
      addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
      final directory = _Directory(
        features: [_feature('frio-recife', 'Frio Recife')],
      );
      await pump(
        tester,
        directory,
        home: Builder(
          builder: (context) => Scaffold(
            body: ConnectMarkerSummary(
              marker: ConnectViewport.fromJson({
                'features': [_feature('frio-recife', 'Frio Recife')],
              }).markers.single,
            ),
          ),
        ),
      );
      expect(
        find.text('Posição aproximada da região atendida.'),
        findsOneWidget,
      );
      expect(find.text('Ver perfil'), findsOneWidget);
      expect(find.text('3 serviços'), findsOneWidget);
    });
  });
}
