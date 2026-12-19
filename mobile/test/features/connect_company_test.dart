/// CN-02 — Orbit Connect na Área do proprietário.
///
/// Adesão voluntária, publicação bloqueada enquanto falta algo, chave de
/// idempotência estável na nova tentativa e o editor geográfico: base sem
/// endereço, GPS só com precisão de até 100 m e raio marcado no mapa.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/location/location_service.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/data/connect_company_repository.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_geo.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_screen.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/owner/data/owner_repository.dart';

OwnerRow _profile({
  String status = 'DRAFT',
  List<String> missing = const [],
  bool eligible = true,
}) => {
  'id': 'p1',
  'status': status,
  'version': 4,
  'displayName': 'Frio Recife',
  'logoUrl': null,
  'brandColor': '#0E7C86',
  'services': <Object?>[],
  'certifications': <Object?>[],
  'locations': <Object?>[],
  'coverage': <Object?>[],
  'coverageSummary': <Object?>[],
  'hasUnpublishedChanges': status != 'DRAFT',
  'visibility': {
    'visible': status == 'PUBLISHED' && eligible,
    'reason': 'NOT_PUBLISHED',
  },
  'completeness': {'ready': missing.isEmpty, 'missing': missing},
  'eligibility': {
    'eligible': eligible,
    'reasons': eligible ? <String>[] : ['PLAN_EXCLUDES_CONNECT'],
  },
};

class _Repo implements ConnectCompanyRepository {
  _Repo({this.profileRow, this.eligible = true});

  OwnerRow? profileRow;
  final bool eligible;
  final transitions = <(String, int, String?)>[];
  int failTransitions = 0;
  List<OwnerRow>? savedLocations;
  List<OwnerRow>? savedCoverage;

  @override
  Future<OwnerRow> eligibility() async => {
    'eligible': eligible,
    'reasons': eligible ? <String>[] : ['PLAN_EXCLUDES_CONNECT'],
    'profile': profileRow == null ? null : {'id': 'p1'},
  };

  @override
  Future<OwnerRow> profile() async => profileRow!;

  @override
  Future<OwnerRow> join() async =>
      profileRow = _profile(missing: ['description', 'services']);

  @override
  Future<OwnerRow> transition(
    String action,
    int version, {
    String? idempotencyKey,
  }) async {
    transitions.add((action, version, idempotencyKey));
    if (failTransitions-- > 0) throw Exception('rede');
    return profileRow = _profile(status: 'PUBLISHED');
  }

  @override
  Future<OwnerRow> locations(int version, List<OwnerRow> locations) async {
    savedLocations = locations;
    return _profile();
  }

  @override
  Future<OwnerRow> coverage(int version, List<OwnerRow> areas) async {
    savedCoverage = areas;
    return _profile();
  }

  @override
  Future<List<OwnerRow>> regions() async => [];

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Gps implements LocationService {
  _Gps(this.accuracy);
  final double accuracy;
  @override
  Future<LocationResult> currentPosition() async => LocationAvailable(
    GeoPoint(latitude: -8.06, longitude: -34.88, accuracy: accuracy),
  );
}

class _Map implements ConnectMapController {
  List<Map<String, Object?>> areas = const [];
  List<MapPoint> marks = const [];
  ({double latitude, double longitude, double zoom})? camera;
  @override
  Future<void> moveTo(
    double latitude,
    double longitude, {
    double zoom = 12,
  }) async => camera = (latitude: latitude, longitude: longitude, zoom: zoom);
  @override
  Future<void> setBottomInset(double inset) async {}
  @override
  Future<void> showPoints(List<MapPoint> points) async {}
  @override
  Future<void> showAreas(
    List<Map<String, Object?>> geometries, {
    List<MapPoint> marks = const [],
  }) async {
    areas = geometries;
    this.marks = marks;
  }

  @override
  Future<void> showUserLocation(bool enabled) async {}
}

void main() {
  late _Map map;
  late ConnectMapEvents events;

  Future<void> pump(
    WidgetTester tester,
    Widget home,
    _Repo repo, {
    LocationService? location,
  }) async {
    map = _Map();
    events = const ConnectMapEvents();
    tester.view.physicalSize = const Size(1170, 2532);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          connectCompanyRepositoryProvider.overrideWithValue(repo),
          connectAvailabilityProvider.overrideWith(
            (_) => ConnectAvailabilityController.fixed(const ConnectDisabled()),
          ),
          connectMapConfiguredProvider.overrideWithValue(true),
          if (location != null)
            locationServiceProvider.overrideWithValue(location),
          connectMapBuilderProvider.overrideWithValue(({
            required styleUri,
            required latitude,
            required longitude,
            required zoom,
            required onReady,
            required onUnavailable,
            events = const ConnectMapEvents(),
          }) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              onReady(map);
            });
            return Builder(
              builder: (_) {
                // O teste guarda os eventos para "tocar" no mapa.
                _captured = events;
                return const ColoredBox(color: Colors.blueGrey);
              },
            );
          }),
        ],
        child: MaterialApp(theme: OrbitTheme.light(), home: home),
      ),
    );
    await tester.pumpAndSettle();
    events = _captured;
  }

  testWidgets('adesão voluntária: explica o que é público e cria rascunho', (
    tester,
  ) async {
    final repo = _Repo(eligible: false);
    await pump(tester, const ConnectCompanyScreen(), repo);
    expect(
      find.textContaining('O plano atual não inclui o Orbit Connect.'),
      findsOneWidget,
    );
    expect(find.textContaining('nada fica público'), findsOneWidget);
    await tester.tap(find.text('Aderir e criar rascunho'));
    await tester.pumpAndSettle();
    expect(find.text('Rascunho'), findsOneWidget);
    expect(find.text('Para publicar, falta:'), findsOneWidget);
    expect(find.text('Descrição com pelo menos 30 caracteres'), findsOneWidget);
    final publish = tester.widget<ButtonStyleButton>(
      find.ancestor(
        of: find.text('Publicar'),
        matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
      ),
    );
    expect(publish.onPressed, isNull);
  });

  testWidgets('publicar: nova tentativa reusa a chave de idempotência', (
    tester,
  ) async {
    final repo = _Repo(profileRow: _profile())..failTransitions = 1;
    await pump(tester, const ConnectCompanyScreen(), repo);
    await tester.tap(find.text('Publicar'));
    await tester.pumpAndSettle();
    expect(repo.transitions, hasLength(1));
    await tester.tap(find.text('Publicar'));
    await tester.pumpAndSettle();
    expect(repo.transitions, hasLength(2));
    expect(repo.transitions[0].$3, isNotNull);
    expect(repo.transitions[1].$3, repo.transitions[0].$3);
    expect(find.text('Publicado'), findsOneWidget);
    expect(find.text('Visível no mapa do Orbit Connect'), findsOneWidget);
  });

  testWidgets('pausar pede confirmação', (tester) async {
    final repo = _Repo(profileRow: _profile(status: 'PUBLISHED'));
    await pump(tester, const ConnectCompanyScreen(), repo);
    await tester.tap(find.text('Pausar'));
    await tester.pumpAndSettle();
    expect(find.text('Pausar o perfil?'), findsOneWidget);
    await tester.tap(find.text('Cancelar'));
    await tester.pumpAndSettle();
    expect(repo.transitions, isEmpty);
  });

  testWidgets('base de atendimento: posição pelo mapa e nunca endereço', (
    tester,
  ) async {
    final repo = _Repo(profileRow: _profile());
    await pump(tester, ConnectLocationsEditor(profile: _profile()), repo);
    await tester.tap(find.text('Adicionar base'));
    await tester.pumpAndSettle();
    events.onMapTap!(-8.05, -34.9);
    await tester.pumpAndSettle();
    expect(map.marks, hasLength(1));
    await tester.tap(find.text('Salvar'));
    await tester.pumpAndSettle();
    final saved = repo.savedLocations!.single;
    expect(saved['kind'], 'SERVICE_BASE');
    expect(saved['source'], 'MAP_PIN');
    expect(saved['publicDisplay'], 'APPROXIMATE');
    expect(saved['addressText'], isNull);
    expect(saved.containsKey('accuracyM'), isFalse);
  });

  testWidgets('GPS com precisão acima de 100 m é recusado', (tester) async {
    final repo = _Repo(profileRow: _profile());
    await pump(
      tester,
      ConnectLocationsEditor(profile: _profile()),
      repo,
      location: _Gps(250),
    );
    await tester.tap(find.text('Adicionar base'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Usar GPS'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Usar GPS'));
    await tester.pumpAndSettle();
    expect(find.textContaining('250 m'), findsOneWidget);
    expect(map.marks, isEmpty);
  });

  testWidgets('GPS preciso vira DEVICE_GPS com a precisão', (tester) async {
    final repo = _Repo(profileRow: _profile());
    await pump(
      tester,
      ConnectLocationsEditor(profile: _profile()),
      repo,
      location: _Gps(30),
    );
    await tester.tap(find.text('Adicionar base'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Usar GPS'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Usar GPS'));
    await tester.pumpAndSettle();
    expect(map.marks, hasLength(1));
    await tester.tap(find.text('Salvar'));
    await tester.pumpAndSettle();
    final saved = repo.savedLocations!.single;
    expect(saved['source'], 'DEVICE_GPS');
    expect(saved['accuracyM'], 30);
  });

  testWidgets('raio: centro no mapa, desenho local e payload do servidor', (
    tester,
  ) async {
    final repo = _Repo(profileRow: _profile());
    await pump(tester, ConnectCoverageEditor(profile: _profile()), repo);
    await tester.tap(find.text('Raio'));
    await tester.pumpAndSettle();
    events.onMapTap!(-8.05, -34.9);
    await tester.pumpAndSettle();
    expect(map.areas.single['type'], 'Polygon');
    await tester.tap(find.text('Salvar'));
    await tester.pumpAndSettle();
    final saved = repo.savedCoverage!.single;
    expect(saved['kind'], 'RADIUS');
    expect(saved['radiusKm'], 10);
    expect(saved['center'], {'latitude': -8.05, 'longitude': -34.9});
  });

  testWidgets('áreas salvas: a câmera enquadra o raio inteiro', (tester) async {
    final profile = {
      ..._profile(),
      'coverage': [
        {
          'kind': 'RADIUS',
          'label': 'Zona Sul',
          'center': {'latitude': -8.1194, 'longitude': -34.9006},
          'radiusKm': 12,
        },
      ],
    };
    await pump(tester, ConnectCoverageEditor(profile: profile), _Repo());
    final camera = map.camera!;
    expect(camera.latitude, closeTo(-8.1194, 0.01));
    expect(camera.longitude, closeTo(-34.9006, 0.01));
    // 24 km de diâmetro em ~390 pontos: zoom perto de 9, nunca o 11 que
    // deixava a borda do círculo fora da tela.
    expect(camera.zoom, inInclusiveRange(8.5, 9.8));
  });
}

ConnectMapEvents _captured = const ConnectMapEvents();
