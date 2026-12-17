/// O mapa do Connect — o único arquivo que fala com o SDK da Mapbox.
///
/// ## Inicialização sob demanda
///
/// O token público é entregue ao SDK só quando a aba Explorar monta o mapa
/// pela primeira vez. O workspace profissional não importa este arquivo, não
/// cria `MapWidget` e, portanto, não carrega estilo, tiles nem conta usuário
/// ativo mensal na Mapbox.
///
/// ## Limites de uso
///
/// A Mapbox desenha e interage — só isso. Nenhuma busca de endereço,
/// geocodificação, rota ou POI externo é chamada daqui. Os pontos vêm de uma
/// fonte GeoJSON nossa (vazia até o CN-02 publicar perfis), já com cluster.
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

/// O que a tela Explorar pode pedir ao mapa, sem conhecer o SDK.
abstract interface class ConnectMapController {
  Future<void> moveTo(double latitude, double longitude, {double zoom});
  Future<void> showPoints(List<MapPoint> points);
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
  });

  static Widget builder({
    required String styleUri,
    required double latitude,
    required double longitude,
    required double zoom,
    required void Function(ConnectMapController controller) onReady,
    required VoidCallback onUnavailable,
  }) => MapboxConnectMap(
    styleUri: styleUri,
    latitude: latitude,
    longitude: longitude,
    zoom: zoom,
    onReady: onReady,
    onUnavailable: onUnavailable,
  );

  final String styleUri;
  final double latitude;
  final double longitude;
  final double zoom;
  final void Function(ConnectMapController controller) onReady;
  final VoidCallback onUnavailable;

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
      onMapCreated: (map) => _map = map,
      onStyleLoadedListener: (_) => _installOwnLayers(),
      onMapLoadErrorListener: (_) => widget.onUnavailable(),
    );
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
              'properties': {'label': point.label},
              'geometry': {
                'type': 'Point',
                'coordinates': [point.longitude, point.latitude],
              },
            },
        ],
      }),
    );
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
