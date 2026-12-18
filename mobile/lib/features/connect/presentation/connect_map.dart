/// O mapa do Connect — o único arquivo que fala com o SDK da Mapbox.
///
/// ## Inicialização sob demanda
///
/// O token público é entregue ao SDK só quando um mapa do Connect é montado
/// pela primeira vez: a aba Explorar ou, na Área do proprietário, o editor de
/// localização e áreas do perfil comercial (CN-02). O resto do workspace
/// profissional não cria `MapWidget` e, portanto, não carrega estilo, tiles
/// nem conta usuário ativo mensal na Mapbox.
///
/// ## Limites de uso
///
/// A Mapbox desenha e interage — só isso. Nenhuma busca de endereço,
/// geocodificação, rota ou POI externo é chamada daqui. Os pontos vêm de uma
/// fonte GeoJSON nossa — os perfis publicados do Connect (CN-02) — já com
/// cluster. As áreas de atendimento desenhadas pela empresa vêm de outra
/// fonte nossa. Nenhum dado do usuário vai para a Mapbox além do tile.
/// Logo e atribuição ficam ligados, como o SDK exige; só a margem muda para
/// não ficarem sob a barra flutuante.
library;

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mapbox_maps_flutter/mapbox_maps_flutter.dart';

import '../../../core/theme/orbit_theme.dart';
import '../application/connect_availability.dart';

class MapPoint {
  const MapPoint({
    required this.id,
    required this.latitude,
    required this.longitude,
    this.label,
  });
  final String id;
  final double latitude;
  final double longitude;
  final String? label;
}

/// Área visível do mapa (graus WGS84).
class MapBounds {
  const MapBounds({
    required this.minLatitude,
    required this.minLongitude,
    required this.maxLatitude,
    required this.maxLongitude,
    required this.zoom,
  });
  final double minLatitude;
  final double minLongitude;
  final double maxLatitude;
  final double maxLongitude;
  final double zoom;

  /// `minLng,minLat,maxLng,maxLat`, como a API do Connect espera.
  String get bbox => [
    minLongitude,
    minLatitude,
    maxLongitude,
    maxLatitude,
  ].map((value) => value.toStringAsFixed(5)).join(',');
}

/// Eventos que a tela quer ouvir. Todos opcionais.
class ConnectMapEvents {
  const ConnectMapEvents({this.onCameraIdle, this.onPointTap, this.onMapTap});

  /// A câmera parou: hora de buscar os perfis da área visível.
  final void Function(MapBounds bounds)? onCameraIdle;

  /// Toque num ponto nosso (não em cluster): recebe o `id` do [MapPoint].
  final void Function(String id)? onPointTap;

  /// Toque fora dos pontos: usado pelo editor de localização e cobertura.
  final void Function(double latitude, double longitude)? onMapTap;
}

/// O que as telas podem pedir ao mapa, sem conhecer o SDK.
abstract interface class ConnectMapController {
  Future<void> moveTo(double latitude, double longitude, {double zoom});
  Future<void> showPoints(List<MapPoint> points);

  /// Áreas (GeoJSON Polygon/MultiPolygon) e marcas de edição (vértices,
  /// pino). Fonte separada dos pontos públicos.
  Future<void> showAreas(
    List<Map<String, Object?>> geometries, {
    List<MapPoint> marks,
  });
  Future<void> showUserLocation(bool enabled);
  Future<void> setBottomInset(double inset);
}

typedef ConnectMapBuilder =
    Widget Function({
      required String styleUri,
      required double latitude,
      required double longitude,
      required double zoom,
      required void Function(ConnectMapController controller) onReady,
      required VoidCallback onUnavailable,
      ConnectMapEvents events,
    });

/// Trocável em teste: widget tests não têm a view nativa da Mapbox.
final connectMapBuilderProvider = Provider<ConnectMapBuilder>(
  (ref) => MapboxConnectMap.builder,
);

/// `false` quando o build não tem token público: a tela mostra o estado
/// "mapa indisponível" com navegação manual, em vez de um mapa quebrado.
final connectMapConfiguredProvider = Provider<bool>(
  (ref) => hasUsableMapboxToken,
);

class MapboxConnectMap extends StatefulWidget {
  const MapboxConnectMap({
    super.key,
    required this.styleUri,
    required this.latitude,
    required this.longitude,
    required this.zoom,
    required this.onReady,
    required this.onUnavailable,
    this.events = const ConnectMapEvents(),
  });

  static Widget builder({
    required String styleUri,
    required double latitude,
    required double longitude,
    required double zoom,
    required void Function(ConnectMapController controller) onReady,
    required VoidCallback onUnavailable,
    ConnectMapEvents events = const ConnectMapEvents(),
  }) => MapboxConnectMap(
    styleUri: styleUri,
    latitude: latitude,
    longitude: longitude,
    zoom: zoom,
    onReady: onReady,
    onUnavailable: onUnavailable,
    events: events,
  );

  final String styleUri;
  final double latitude;
  final double longitude;
  final double zoom;
  final void Function(ConnectMapController controller) onReady;
  final VoidCallback onUnavailable;
  final ConnectMapEvents events;

  @override
  State<MapboxConnectMap> createState() => _MapboxConnectMapState();
}

class _MapboxConnectMapState extends State<MapboxConnectMap> {
  static bool _tokenInstalled = false;
  MapboxMap? _map;

  @override
  void initState() {
    super.initState();
    if (!_tokenInstalled) {
      MapboxOptions.setAccessToken(mapboxPublicToken);
      _tokenInstalled = true;
    }
  }

  /// O `MapWidget` só lê `styleUri` ao nascer. Quando o tema do sistema ou a
  /// preferência de mapa muda com a aba aberta, o estilo é trocado aqui; o
  /// `onStyleLoaded` reinstala a fonte GeoJSON e chama `onReady` de novo.
  @override
  void didUpdateWidget(MapboxConnectMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.styleUri != widget.styleUri) {
      _map?.loadStyleURI(widget.styleUri);
    }
  }

  @override
  Widget build(BuildContext context) {
    return MapWidget(
      key: const ValueKey('orbit-connect-map'),
      styleUri: widget.styleUri,
      viewport: CameraViewportState(
        center: Point(coordinates: Position(widget.longitude, widget.latitude)),
        zoom: widget.zoom,
      ),
      onMapCreated: _created,
      onStyleLoadedListener: (_) => _installOwnLayers(),
      onMapLoadErrorListener: (_) => widget.onUnavailable(),
      onMapIdleListener: (_) => _idle(),
    );
  }

  void _created(MapboxMap map) {
    _map = map;
    map.addInteraction(TapInteraction.onMap(_tapped));
  }

  Future<void> _idle() async {
    final map = _map;
    final listener = widget.events.onCameraIdle;
    if (map == null || listener == null) return;
    try {
      final camera = await map.getCameraState();
      final bounds = await map.coordinateBoundsForCamera(
        camera.toCameraOptions(),
      );
      if (!mounted || bounds.infiniteBounds) return;
      final sw = bounds.southwest.coordinates;
      final ne = bounds.northeast.coordinates;
      listener(
        MapBounds(
          minLatitude: sw.lat.toDouble(),
          minLongitude: sw.lng.toDouble(),
          maxLatitude: ne.lat.toDouble(),
          maxLongitude: ne.lng.toDouble(),
          zoom: camera.zoom,
        ),
      );
    } on Object {
      // Câmera em transição: o próximo idle tenta de novo.
    }
  }

  /// Cluster aproxima; ponto abre o resumo; fora deles, toque livre.
  Future<void> _tapped(MapContentGestureContext context) async {
    final map = _map;
    if (map == null) return;
    final events = widget.events;
    try {
      final hits = await map.queryRenderedFeatures(
        RenderedQueryGeometry.fromScreenCoordinate(context.touchPosition),
        RenderedQueryOptions(layerIds: ['orbit-clusters', 'orbit-points']),
      );
      for (final hit in hits) {
        final feature = hit?.queriedFeature.feature;
        final properties = feature?['properties'];
        if (properties is! Map) continue;
        if (properties['cluster'] == true ||
            properties.containsKey('point_count')) {
          final camera = await map.getCameraState();
          await map.flyTo(
            CameraOptions(center: context.point, zoom: camera.zoom + 2),
            MapAnimationOptions(duration: 600),
          );
          return;
        }
        final ref = properties['ref'];
        if (ref is String && events.onPointTap != null) {
          events.onPointTap!(ref);
          return;
        }
      }
    } on Object {
      // Consulta falhou: trata como toque livre.
    }
    final position = context.point.coordinates;
    events.onMapTap?.call(position.lat.toDouble(), position.lng.toDouble());
  }

  Future<void> _installOwnLayers() async {
    final map = _map;
    if (map == null) return;
    try {
      // Os ornamentos não vão para cima: só ganham margem inferior.
      await map.scaleBar.updateSettings(ScaleBarSettings(enabled: false));
      await map.compass.updateSettings(CompassSettings(marginTop: 120));
      if (!await map.styleSourceExists(_MapboxController.sourceId)) {
        await map.addSource(
          GeoJsonSource(
            id: _MapboxController.sourceId,
            data: _MapboxController.emptyCollection,
            cluster: true,
            clusterRadius: 48,
            clusterMaxZoom: 14,
          ),
        );
        final brand = OrbitColors.brand.toARGB32();
        await map.addLayer(
          CircleLayer(
            id: 'orbit-clusters',
            sourceId: _MapboxController.sourceId,
            filter: const ['has', 'point_count'],
            circleColor: brand,
            circleRadius: 18,
            circleStrokeColor: Colors.white.toARGB32(),
            circleStrokeWidth: 3,
            // Estilos com iluminação 3D (Orbit Dark) escurecem camadas sem
            // emissão: os pontos perdiam a cor da marca e o contorno.
            circleEmissiveStrength: 1,
          ),
        );
        await map.addLayer(
          SymbolLayer(
            id: 'orbit-cluster-count',
            sourceId: _MapboxController.sourceId,
            filter: const ['has', 'point_count'],
            textField: '{point_count_abbreviated}',
            textSize: 12,
            textColor: Colors.white.toARGB32(),
            textEmissiveStrength: 1,
          ),
        );
        await map.addLayer(
          CircleLayer(
            id: 'orbit-points',
            sourceId: _MapboxController.sourceId,
            filter: const [
              '!',
              ['has', 'point_count'],
            ],
            circleColor: brand,
            circleRadius: 7,
            circleStrokeColor: Colors.white.toARGB32(),
            circleStrokeWidth: 3,
            // Estilos com iluminação 3D (Orbit Dark) escurecem camadas sem
            // emissão: os pontos perdiam a cor da marca e o contorno.
            circleEmissiveStrength: 1,
          ),
        );
      }
      if (!await map.styleSourceExists(_MapboxController.areaSourceId)) {
        final brand = OrbitColors.brand.toARGB32();
        await map.addSource(
          GeoJsonSource(
            id: _MapboxController.areaSourceId,
            data: _MapboxController.emptyCollection,
          ),
        );
        await map.addSource(
          GeoJsonSource(
            id: _MapboxController.markSourceId,
            data: _MapboxController.emptyCollection,
          ),
        );
        // Abaixo dos pontos públicos: a área é contexto, o ponto é alvo.
        await map.addLayer(
          FillLayer(
            id: 'orbit-areas-fill',
            sourceId: _MapboxController.areaSourceId,
            fillColor: brand,
            fillOpacity: 0.14,
            fillEmissiveStrength: 1,
          ),
          LayerPosition(below: 'orbit-clusters'),
        );
        await map.addLayer(
          LineLayer(
            id: 'orbit-areas-line',
            sourceId: _MapboxController.areaSourceId,
            lineColor: brand,
            lineWidth: 2,
            lineEmissiveStrength: 1,
          ),
          LayerPosition(below: 'orbit-clusters'),
        );
        await map.addLayer(
          CircleLayer(
            id: 'orbit-marks',
            sourceId: _MapboxController.markSourceId,
            circleColor: Colors.white.toARGB32(),
            circleRadius: 6,
            circleStrokeColor: brand,
            circleStrokeWidth: 3,
            circleEmissiveStrength: 1,
          ),
        );
      }
      if (mounted) widget.onReady(_MapboxController(map));
    } on Object {
      if (mounted) widget.onUnavailable();
    }
  }
}

class _MapboxController implements ConnectMapController {
  _MapboxController(this._map);
  final MapboxMap _map;

  static const sourceId = 'orbit-connect-points';
  static const areaSourceId = 'orbit-connect-areas';
  static const markSourceId = 'orbit-connect-marks';
  static const emptyCollection = '{"type":"FeatureCollection","features":[]}';

  @override
  Future<void> moveTo(double latitude, double longitude, {double zoom = 12}) =>
      _map.flyTo(
        CameraOptions(
          center: Point(coordinates: Position(longitude, latitude)),
          zoom: zoom,
        ),
        MapAnimationOptions(duration: 900),
      );

  @override
  Future<void> showPoints(List<MapPoint> points) async {
    final source = await _map.getSource(sourceId);
    if (source is! GeoJsonSource) return;
    await source.updateGeoJSON(
      jsonEncode({
        'type': 'FeatureCollection',
        'features': [
          for (final point in points)
            {
              'type': 'Feature',
              'id': point.id,
              'properties': {'ref': point.id, 'label': point.label},
              'geometry': {
                'type': 'Point',
                'coordinates': [point.longitude, point.latitude],
              },
            },
        ],
      }),
    );
  }

  @override
  Future<void> showAreas(
    List<Map<String, Object?>> geometries, {
    List<MapPoint> marks = const [],
  }) async {
    final areas = await _map.getSource(areaSourceId);
    if (areas is GeoJsonSource) {
      await areas.updateGeoJSON(
        jsonEncode({
          'type': 'FeatureCollection',
          'features': [
            for (final geometry in geometries)
              {'type': 'Feature', 'properties': {}, 'geometry': geometry},
          ],
        }),
      );
    }
    final points = await _map.getSource(markSourceId);
    if (points is GeoJsonSource) {
      await points.updateGeoJSON(
        jsonEncode({
          'type': 'FeatureCollection',
          'features': [
            for (final mark in marks)
              {
                'type': 'Feature',
                'properties': {'ref': mark.id},
                'geometry': {
                  'type': 'Point',
                  'coordinates': [mark.longitude, mark.latitude],
                },
              },
          ],
        }),
      );
    }
  }

  /// O ponto azul do SDK. Só é ligado depois que o sistema concedeu a
  /// permissão; o Orbit não guarda a posição.
  @override
  Future<void> showUserLocation(bool enabled) => _map.location.updateSettings(
    LocationComponentSettings(enabled: enabled, pulsingEnabled: enabled),
  );

  @override
  Future<void> setBottomInset(double inset) async {
    await _map.logo.updateSettings(LogoSettings(marginBottom: inset));
    await _map.attribution.updateSettings(
      AttributionSettings(marginBottom: inset),
    );
  }
}
