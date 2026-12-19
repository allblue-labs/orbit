/// Edição geográfica do perfil no app (CN-02): pontos comerciais e áreas de
/// atendimento sobre o mapa do Connect.
///
/// Coordenadas só nascem de dois jeitos: toque no mapa (`MAP_PIN`) ou GPS do
/// aparelho com permissão concedida e precisão de até 100 m (`DEVICE_GPS`).
/// Não há busca de endereço, geocodificação nem POI externo. O servidor
/// (PostGIS) valida geometria, limites e o recorte do Brasil; o app só
/// desenha o rascunho. A base de atendimento nunca tem endereço gravado e
/// nunca aparece exata no mapa público.
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/providers.dart';
import '../../../../core/location/location_service.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../../owner/data/owner_repository.dart';
import '../../../owner/presentation/owner_style.dart';
import '../../application/connect_availability.dart';
import '../../data/connect_areas.dart';
import '../../data/connect_company_repository.dart';
import '../connect_map.dart';
import 'connect_company_forms.dart' show ConnectSaving;

typedef _LatLng = ({double latitude, double longitude});

/// O mapa do editor, numa faixa fixa acima da lista.
class _EditorMap extends ConsumerWidget {
  const _EditorMap({
    required this.center,
    required this.zoom,
    required this.onReady,
    required this.onTap,
  });

  final _LatLng center;
  final double zoom;
  final void Function(ConnectMapController controller) onReady;
  final void Function(double latitude, double longitude) onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    if (!ref.watch(connectMapConfiguredProvider)) {
      return ColoredBox(
        color: palette.surfaceSunken,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(OrbitSpacing.lg),
            child: Text(
              'Mapa indisponível neste aparelho. Use o GPS para posicionar '
              'pontos e escolha regiões pela lista.',
              textAlign: TextAlign.center,
              style: OrbitType.body.copyWith(color: palette.inkSubtle),
            ),
          ),
        ),
      );
    }
    final availability = ref.watch(connectAvailabilityProvider);
    final dark = MediaQuery.platformBrightnessOf(context) == Brightness.dark;
    final style = switch (availability) {
      ConnectEnabled(:final config) =>
        dark ? config.darkStyle : config.lightStyle,
      _ =>
        dark
            ? 'mapbox://styles/mapbox/dark-v11'
            : 'mapbox://styles/mapbox/light-v11',
    };
    return ref.watch(connectMapBuilderProvider)(
      styleUri: style,
      latitude: center.latitude,
      longitude: center.longitude,
      zoom: zoom,
      onReady: onReady,
      onUnavailable: () {},
      events: ConnectMapEvents(onMapTap: onTap),
    );
  }
}

/// Centro inicial: o primeiro ponto conhecido do perfil, senão o Brasil.
({_LatLng center, double zoom}) _initialView(OwnerRow profile) {
  for (final location in ownerRows(profile['locations'])) {
    final lat = location['latitude'];
    final lng = location['longitude'];
    if (lat is num && lng is num) {
      return (
        center: (latitude: lat.toDouble(), longitude: lng.toDouble()),
        zoom: 11,
      );
    }
  }
  for (final area in ownerRows(profile['coverage'])) {
    final center = ownerRow(area['center']);
    if (center['latitude'] is num && center['longitude'] is num) {
      return (
        center: (
          latitude: (center['latitude'] as num).toDouble(),
          longitude: (center['longitude'] as num).toDouble(),
        ),
        zoom: 9,
      );
    }
  }
  return (
    center: (
      latitude: connectDefaultArea.latitude,
      longitude: connectDefaultArea.longitude,
    ),
    zoom: 3.4,
  );
}

Widget _editorBody(
  BuildContext context, {
  required Widget map,
  required List<Widget> children,
}) {
  final height = MediaQuery.sizeOf(context).height;
  return Column(
    children: [
      SizedBox(height: height * 0.4, child: map),
      Expanded(
        child: SafeArea(
          top: false,
          child: ListView(
            padding: const EdgeInsets.all(OrbitSpacing.gutter),
            children: children,
          ),
        ),
      ),
    ],
  );
}

AppBar _editorBar(String title, bool saving, VoidCallback onSave) => AppBar(
  title: Text(title),
  actions: [
    Padding(
      padding: const EdgeInsets.only(right: OrbitSpacing.sm),
      child: saving
          ? const Center(
              child: SizedBox.square(
                dimension: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            )
          : TextButton(onPressed: onSave, child: const Text('Salvar')),
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Pontos comerciais                                                   */
/* ------------------------------------------------------------------ */

class _LocationDraft {
  _LocationDraft(OwnerRow row)
    : kind = row['kind'] as String? ?? 'STOREFRONT',
      label = TextEditingController(text: row['label'] as String? ?? ''),
      address = TextEditingController(
        text: row['addressText'] as String? ?? '',
      ),
      publicDisplay =
          row['publicDisplay'] as String? ??
          (row['kind'] == 'SERVICE_BASE' ? 'APPROXIMATE' : 'EXACT'),
      point = row['latitude'] is num && row['longitude'] is num
          ? (
              latitude: (row['latitude'] as num).toDouble(),
              longitude: (row['longitude'] as num).toDouble(),
            )
          : null,
      source = row['source'] as String? ?? 'MAP_PIN',
      accuracy = (row['accuracyM'] as num?)?.toDouble();

  final String kind;
  final TextEditingController label;
  final TextEditingController address;
  String publicDisplay;
  _LatLng? point;
  String source;
  double? accuracy;

  bool get storefront => kind == 'STOREFRONT';

  OwnerRow toJson() => {
    'kind': kind,
    'label': label.text.trim(),
    'publicDisplay': storefront ? 'EXACT' : publicDisplay,
    'latitude': point!.latitude,
    'longitude': point!.longitude,
    'source': source,
    if (source == 'DEVICE_GPS') 'accuracyM': accuracy,
    // Base de atendimento nunca leva endereço.
    'addressText': storefront ? address.text.trim() : null,
  };

  void dispose() {
    label.dispose();
    address.dispose();
  }
}

class ConnectLocationsEditor extends ConsumerStatefulWidget {
  const ConnectLocationsEditor({super.key, required this.profile});
  final OwnerRow profile;

  @override
  ConsumerState<ConnectLocationsEditor> createState() =>
      _ConnectLocationsEditorState();
}

class _ConnectLocationsEditorState extends ConsumerState<ConnectLocationsEditor>
    with ConnectSaving {
  late final List<_LocationDraft> _items = ownerRows(
    widget.profile['locations'],
  ).map(_LocationDraft.new).toList();
  late final _view = _initialView(widget.profile);
  ConnectMapController? _map;
  int? _selected;
  bool _locating = false;

  @override
  void initState() {
    super.initState();
    if (_items.isNotEmpty) _selected = 0;
  }

  @override
  void dispose() {
    for (final item in _items) {
      item.dispose();
    }
    super.dispose();
  }

  void _draw() {
    _map?.showAreas(
      const [],
      marks: [
        for (final (index, item) in _items.indexed)
          if (item.point != null)
            MapPoint(
              id: 'location-$index',
              latitude: item.point!.latitude,
              longitude: item.point!.longitude,
            ),
      ],
    );
  }

  void _tap(double latitude, double longitude) {
    final index = _selected;
    if (index == null || index >= _items.length) return;
    setState(() {
      _items[index]
        ..point = (latitude: latitude, longitude: longitude)
        ..source = 'MAP_PIN'
        ..accuracy = null;
    });
    _draw();
  }

  Future<void> _gps(_LocationDraft item) async {
    setState(() => _locating = true);
    final result = await ref.read(locationServiceProvider).currentPosition();
    if (!mounted) return;
    setState(() => _locating = false);
    switch (result) {
      case LocationAvailable(:final point):
        final accuracy = point.accuracy;
        if (accuracy == null || accuracy > 100) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                accuracy == null
                    ? 'O GPS não informou a precisão. Toque no mapa para '
                          'posicionar.'
                    : 'Precisão do GPS de ${accuracy.round()} m. Para '
                          'publicar, é preciso até 100 m — toque no mapa.',
              ),
            ),
          );
          return;
        }
        setState(() {
          item
            ..point = (latitude: point.latitude, longitude: point.longitude)
            ..source = 'DEVICE_GPS'
            ..accuracy = accuracy;
        });
        _draw();
        await _map?.moveTo(point.latitude, point.longitude, zoom: 15);
      case LocationUnavailable():
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Sem acesso à localização. Toque no mapa para posicionar.',
            ),
          ),
        );
    }
  }

  void _add(String kind) {
    setState(() {
      _items.add(
        _LocationDraft({
          'kind': kind,
          'label': kind == 'STOREFRONT' ? 'Loja' : 'Base de atendimento',
        }),
      );
      _selected = _items.length - 1;
    });
  }

  void _submit() {
    for (final item in _items) {
      if (item.point == null) {
        _warn('Posicione "${item.label.text}" no mapa ou pelo GPS.');
        return;
      }
      if (item.label.text.trim().isEmpty) {
        _warn('Dê um nome a cada ponto.');
        return;
      }
      if (item.storefront && item.address.text.trim().length < 5) {
        _warn('Informe o endereço público da loja.');
        return;
      }
    }
    save(
      () => repo.locations(
        widget.profile['version'] as int,
        _items.map((item) => item.toJson()).toList(),
      ),
    );
  }

  void _warn(String text) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: _editorBar('Localização comercial', saving, _submit),
      body: _editorBody(
        context,
        map: _EditorMap(
          center: _view.center,
          zoom: _view.zoom,
          onReady: (controller) {
            _map = controller;
            _draw();
          },
          onTap: _tap,
        ),
        children: [
          const OwnerNote(
            icon: Icons.privacy_tip_outlined,
            text:
                'Loja: endereço e ponto exatos ficam públicos. Base de '
                'atendimento: nunca aparece exata — no máximo uma região '
                'aproximada.',
          ),
          for (final (index, item) in _items.indexed)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.md),
              child: OwnerSurface(
                onTap: () => setState(() => _selected = index),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(
                          item.storefront
                              ? Icons.storefront_outlined
                              : Icons.home_work_outlined,
                          color: _selected == index
                              ? palette.accent
                              : palette.inkMuted,
                        ),
                        const SizedBox(width: OrbitSpacing.sm),
                        Expanded(
                          child: Text(
                            item.storefront
                                ? 'Loja (pública)'
                                : 'Base de atendimento (privada)',
                            style: OrbitType.label.copyWith(color: palette.ink),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Remover',
                          onPressed: () {
                            setState(() {
                              _items.removeAt(index).dispose();
                              _selected = _items.isEmpty ? null : 0;
                            });
                            _draw();
                          },
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                    TextField(
                      controller: item.label,
                      maxLength: 80,
                      decoration: const InputDecoration(labelText: 'Nome'),
                    ),
                    if (item.storefront)
                      TextField(
                        controller: item.address,
                        maxLength: 240,
                        decoration: const InputDecoration(
                          labelText: 'Endereço público da loja',
                          helperText:
                              'Digitado por você; não é buscado em serviço '
                              'externo.',
                        ),
                      )
                    else
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Mostrar região aproximada no mapa'),
                        subtitle: const Text(
                          'Desligado, o ponto serve só para cálculo interno.',
                        ),
                        value: item.publicDisplay == 'APPROXIMATE',
                        onChanged: (on) => setState(
                          () => item.publicDisplay = on
                              ? 'APPROXIMATE'
                              : 'HIDDEN',
                        ),
                      ),
                    Text(
                      item.point == null
                          ? (_selected == index
                                ? 'Toque no mapa para posicionar.'
                                : 'Sem posição.')
                          : item.source == 'DEVICE_GPS'
                          ? 'Posição do GPS (±${item.accuracy?.round()} m)'
                          : 'Posição marcada no mapa',
                      style: OrbitType.caption.copyWith(
                        color: item.point == null
                            ? palette.warning
                            : palette.inkSubtle,
                      ),
                    ),
                    const SizedBox(height: OrbitSpacing.xs),
                    Wrap(
                      spacing: OrbitSpacing.sm,
                      children: [
                        TextButton.icon(
                          onPressed: () => setState(() => _selected = index),
                          icon: const Icon(Icons.touch_app_outlined),
                          label: const Text('Marcar no mapa'),
                        ),
                        TextButton.icon(
                          onPressed: _locating ? null : () => _gps(item),
                          icon: const Icon(Icons.my_location),
                          label: const Text('Usar GPS'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: OrbitSpacing.md),
          if (_items.length < 5)
            Wrap(
              spacing: OrbitSpacing.sm,
              runSpacing: OrbitSpacing.sm,
              children: [
                OutlinedButton.icon(
                  onPressed: () => _add('STOREFRONT'),
                  icon: const Icon(Icons.storefront_outlined),
                  label: const Text('Adicionar loja'),
                ),
                OutlinedButton.icon(
                  onPressed: () => _add('SERVICE_BASE'),
                  icon: const Icon(Icons.home_work_outlined),
                  label: const Text('Adicionar base'),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Áreas de atendimento                                                */
/* ------------------------------------------------------------------ */

class _AreaDraft {
  _AreaDraft(OwnerRow row)
    : kind = row['kind'] as String? ?? 'RADIUS',
      label = TextEditingController(text: row['label'] as String? ?? ''),
      center = _point(row['center']),
      radiusKm = (row['radiusKm'] as num?)?.toDouble() ?? 10,
      regionCode = row['regionCode'] as String?,
      regionName = row['regionName'] as String?,
      polygon = _polygonOf(row),
      serverGeometry = row['geometry'] is Map
          ? ownerRow(row['geometry'])
          : null;

  final String kind;
  final TextEditingController label;
  _LatLng? center;
  double radiusKm;
  String? regionCode;
  String? regionName;
  final List<_LatLng> polygon;

  /// Geometria que o servidor calculou ao salvar (região de referência).
  OwnerRow? serverGeometry;

  static _LatLng? _point(Object? value) {
    final map = ownerRow(value);
    final lat = map['latitude'];
    final lng = map['longitude'];
    return lat is num && lng is num
        ? (latitude: lat.toDouble(), longitude: lng.toDouble())
        : null;
  }

  /// Polígono salvo volta como GeoJSON: o anel externo vira vértices.
  static List<_LatLng> _polygonOf(OwnerRow row) {
    if (row['kind'] != 'POLYGON') return [];
    final geometry = ownerRow(row['geometry']);
    Object? ring;
    final coordinates = geometry['coordinates'];
    if (geometry['type'] == 'Polygon' && coordinates is List) {
      ring = coordinates.firstOrNull;
    } else if (geometry['type'] == 'MultiPolygon' && coordinates is List) {
      final first = coordinates.firstOrNull;
      ring = first is List ? first.firstOrNull : null;
    }
    if (ring is! List) return [];
    final points = [
      for (final pair in ring)
        if (pair is List && pair.length >= 2)
          (
            latitude: (pair[1] as num).toDouble(),
            longitude: (pair[0] as num).toDouble(),
          ),
    ];
    // O anel GeoJSON repete o primeiro ponto no fim.
    if (points.length > 1 && points.first == points.last) points.removeLast();
    return points;
  }

  /// Desenho do rascunho, em GeoJSON.
  Map<String, Object?>? get geometry => switch (kind) {
    'RADIUS' when center != null => {
      'type': 'Polygon',
      'coordinates': [_circle(center!, radiusKm)],
    },
    'POLYGON' when polygon.length >= 3 => {
      'type': 'Polygon',
      'coordinates': [
        [
          for (final point in [...polygon, polygon.first])
            [point.longitude, point.latitude],
        ],
      ],
    },
    'REGION' => serverGeometry,
    _ => null,
  };

  OwnerRow toJson() => {
    'kind': kind,
    'label': label.text.trim(),
    if (kind == 'RADIUS') ...{
      'center': {'latitude': center!.latitude, 'longitude': center!.longitude},
      'radiusKm': radiusKm,
    },
    if (kind == 'REGION') 'regionCode': regionCode,
    if (kind == 'POLYGON')
      'polygon': [
        for (final point in polygon)
          {'latitude': point.latitude, 'longitude': point.longitude},
      ],
  };

  String? get problem => switch (kind) {
    _ when label.text.trim().isEmpty => 'Dê um nome a cada área.',
    'RADIUS' when center == null => 'Marque o centro de "${label.text}".',
    'REGION' when regionCode == null => 'Escolha a região de "${label.text}".',
    'POLYGON' when polygon.length < 3 =>
      'Desenhe ao menos 3 pontos em "${label.text}".',
    _ => null,
  };

  void dispose() => label.dispose();
}

/// Enquadramento que mostra todas as áreas inteiras, com folga, num mapa
/// de mais ou menos [width] x [height] pontos. `null` sem coordenadas.
({_LatLng center, double zoom})? _frame(
  Iterable<Map<String, Object?>> geometries, {
  double width = 390,
  double height = 340,
}) {
  double? minLat, maxLat, minLng, maxLng;
  void visit(Object? node) {
    if (node is List && node.length >= 2 && node[0] is num && node[1] is num) {
      final lng = (node[0] as num).toDouble();
      final lat = (node[1] as num).toDouble();
      minLat = math.min(minLat ?? lat, lat);
      maxLat = math.max(maxLat ?? lat, lat);
      minLng = math.min(minLng ?? lng, lng);
      maxLng = math.max(maxLng ?? lng, lng);
    } else if (node is List) {
      node.forEach(visit);
    }
  }

  for (final geometry in geometries) {
    visit(geometry['coordinates']);
  }
  if (minLat == null) return null;
  final center = (
    latitude: (minLat! + maxLat!) / 2,
    longitude: (minLng! + maxLng!) / 2,
  );
  // Mercator: 512 pontos por volta do mundo no zoom 0; folga de 25%.
  final cos = math.cos(center.latitude * math.pi / 180).abs().clamp(0.2, 1.0);
  final spanLng = math.max(maxLng! - minLng!, 0.01) * 1.25;
  final spanLat = math.max(maxLat! - minLat!, 0.01) * 1.25 / cos;
  double fit(double points, double span) =>
      math.log(points * 360 / (512 * span)) / math.ln2;
  final zoom = math.min(fit(width, spanLng), fit(height, spanLat));
  return (center: center, zoom: zoom.clamp(3.0, 15.0).toDouble());
}

/// Círculo aproximado (48 lados) só para desenho; o servidor gera o real.
List<List<double>> _circle(_LatLng center, double radiusKm) {
  const earth = 6371.0;
  final lat = center.latitude * math.pi / 180;
  final lng = center.longitude * math.pi / 180;
  final distance = radiusKm / earth;
  return [
    for (var step = 0; step <= 48; step++)
      () {
        final bearing = 2 * math.pi * step / 48;
        final lat2 = math.asin(
          math.sin(lat) * math.cos(distance) +
              math.cos(lat) * math.sin(distance) * math.cos(bearing),
        );
        final lng2 =
            lng +
            math.atan2(
              math.sin(bearing) * math.sin(distance) * math.cos(lat),
              math.cos(distance) - math.sin(lat) * math.sin(lat2),
            );
        return [lng2 * 180 / math.pi, lat2 * 180 / math.pi];
      }(),
  ];
}

class ConnectCoverageEditor extends ConsumerStatefulWidget {
  const ConnectCoverageEditor({super.key, required this.profile});
  final OwnerRow profile;

  @override
  ConsumerState<ConnectCoverageEditor> createState() =>
      _ConnectCoverageEditorState();
}

class _ConnectCoverageEditorState extends ConsumerState<ConnectCoverageEditor>
    with ConnectSaving {
  late final List<_AreaDraft> _items = ownerRows(
    widget.profile['coverage'],
  ).map(_AreaDraft.new).toList();
  late final _view = _initialView(widget.profile);
  ConnectMapController? _map;
  int? _selected;

  @override
  void initState() {
    super.initState();
    if (_items.isNotEmpty) _selected = 0;
  }

  @override
  void dispose() {
    for (final item in _items) {
      item.dispose();
    }
    super.dispose();
  }

  _LatLng? get _firstLocation {
    for (final location in ownerRows(widget.profile['locations'])) {
      final lat = location['latitude'];
      final lng = location['longitude'];
      if (lat is num && lng is num) {
        return (latitude: lat.toDouble(), longitude: lng.toDouble());
      }
    }
    return null;
  }

  void _draw() {
    final selected = _selected;
    _map?.showAreas(
      [for (final item in _items) ?item.geometry],
      marks: [
        for (final (index, item) in _items.indexed)
          if (item.kind == 'RADIUS' && item.center != null)
            MapPoint(
              id: 'center-$index',
              latitude: item.center!.latitude,
              longitude: item.center!.longitude,
            )
          else if (item.kind == 'POLYGON' && index == selected)
            for (final (vertex, point) in item.polygon.indexed)
              MapPoint(
                id: 'vertex-$index-$vertex',
                latitude: point.latitude,
                longitude: point.longitude,
              ),
      ],
    );
  }

  void _tap(double latitude, double longitude) {
    final index = _selected;
    if (index == null || index >= _items.length) return;
    final item = _items[index];
    setState(() {
      switch (item.kind) {
        case 'RADIUS':
          item.center = (latitude: latitude, longitude: longitude);
        case 'POLYGON' when item.polygon.length < 200:
          item.polygon.add((latitude: latitude, longitude: longitude));
      }
    });
    _draw();
  }

  Future<void> _add(String kind) async {
    final draft = _AreaDraft({
      'kind': kind,
      'label': switch (kind) {
        'RADIUS' => 'Raio de atendimento',
        'REGION' => 'Região',
        _ => 'Área desenhada',
      },
    });
    if (kind == 'RADIUS') draft.center = _firstLocation;
    if (kind == 'REGION' && !await _pickRegion(draft)) {
      draft.dispose();
      return;
    }
    setState(() {
      _items.add(draft);
      _selected = _items.length - 1;
    });
    _draw();
  }

  Future<bool> _pickRegion(_AreaDraft draft) async {
    final regions = await ref.read(connectRegionsProvider.future);
    if (!mounted) return false;
    final region = await showModalBottomSheet<OwnerRow>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) => SizedBox(
        height: MediaQuery.sizeOf(sheet).height * 0.7,
        child: ListView(
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
              child: Text(
                'Regiões de referência (aproximadas). O desenho exato vem do '
                'servidor ao salvar.',
                style: OrbitType.caption.copyWith(color: sheet.orbit.inkSubtle),
              ),
            ),
            for (final row in regions)
              ListTile(
                leading: const Icon(Icons.location_city_outlined),
                title: Text('${row['name']}'),
                subtitle: Text('${row['stateCode']}'),
                onTap: () => Navigator.of(sheet).pop(row),
              ),
          ],
        ),
      ),
    );
    if (region == null) return false;
    draft
      ..regionCode = region['code'] as String?
      ..regionName = region['name'] as String?
      ..serverGeometry = null;
    draft.label.text = region['name'] as String? ?? draft.label.text;
    final lat = region['latitude'];
    final lng = region['longitude'];
    if (lat is num && lng is num) {
      await _map?.moveTo(lat.toDouble(), lng.toDouble(), zoom: 9);
    }
    return true;
  }

  void _submit() {
    for (final item in _items) {
      final problem = item.problem;
      if (problem != null) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(problem)));
        return;
      }
    }
    save(
      () => repo.coverage(
        widget.profile['version'] as int,
        _items.map((item) => item.toJson()).toList(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final mapReady = ref.watch(connectMapConfiguredProvider);
    return Scaffold(
      backgroundColor: palette.background,
      appBar: _editorBar('Áreas de atendimento', saving, _submit),
      body: _editorBody(
        context,
        map: _EditorMap(
          center: _view.center,
          zoom: _view.zoom,
          onReady: (controller) {
            _map = controller;
            _draw();
            final frame = _frame([for (final item in _items) ?item.geometry]);
            if (frame != null) {
              controller.moveTo(
                frame.center.latitude,
                frame.center.longitude,
                zoom: frame.zoom,
              );
            }
          },
          onTap: _tap,
        ),
        children: [
          const OwnerNote(
            text:
                'O público vê a área de forma simplificada, nunca o seu ponto '
                'de partida. Cada área pode ter até 20.000 km².',
          ),
          for (final (index, item) in _items.indexed)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.md),
              child: OwnerSurface(
                onTap: () {
                  setState(() => _selected = index);
                  _draw();
                },
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(
                          switch (item.kind) {
                            'RADIUS' => Icons.radar_outlined,
                            'REGION' => Icons.location_city_outlined,
                            _ => Icons.polyline_outlined,
                          },
                          color: _selected == index
                              ? palette.accent
                              : palette.inkMuted,
                        ),
                        const SizedBox(width: OrbitSpacing.sm),
                        Expanded(
                          child: Text(switch (item.kind) {
                            'RADIUS' => 'Raio',
                            'REGION' =>
                              'Região: ${item.regionName ?? item.regionCode ?? '—'}',
                            _ => 'Área desenhada',
                          }, style: OrbitType.label.copyWith(color: palette.ink)),
                        ),
                        IconButton(
                          tooltip: 'Remover',
                          onPressed: () {
                            setState(() {
                              _items.removeAt(index).dispose();
                              _selected = _items.isEmpty ? null : 0;
                            });
                            _draw();
                          },
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                    TextField(
                      controller: item.label,
                      maxLength: 80,
                      decoration: const InputDecoration(
                        labelText: 'Nome da área',
                      ),
                    ),
                    if (item.kind == 'RADIUS') ...[
                      Text(
                        item.center == null
                            ? 'Toque no mapa para marcar o centro.'
                            : 'Raio de ${item.radiusKm.round()} km',
                        style: OrbitType.caption.copyWith(
                          color: item.center == null
                              ? palette.warning
                              : palette.inkSubtle,
                        ),
                      ),
                      Slider(
                        min: 1,
                        max: 150,
                        divisions: 149,
                        value: item.radiusKm.clamp(1, 150),
                        label: '${item.radiusKm.round()} km',
                        onChanged: (value) {
                          setState(() => item.radiusKm = value.roundToDouble());
                          _draw();
                        },
                      ),
                      if (_firstLocation != null)
                        TextButton.icon(
                          onPressed: () {
                            setState(() => item.center = _firstLocation);
                            _draw();
                          },
                          icon: const Icon(Icons.storefront_outlined),
                          label: const Text('Centralizar no ponto comercial'),
                        ),
                    ],
                    if (item.kind == 'REGION')
                      TextButton.icon(
                        onPressed: () async {
                          if (await _pickRegion(item) && mounted) {
                            setState(() {});
                            _draw();
                          }
                        },
                        icon: const Icon(Icons.swap_horiz),
                        label: const Text('Trocar região'),
                      ),
                    if (item.kind == 'POLYGON') ...[
                      Text(
                        _selected == index
                            ? '${item.polygon.length} ponto(s). Toque no mapa '
                                  'para acrescentar vértices.'
                            : '${item.polygon.length} ponto(s). Toque aqui '
                                  'para editar.',
                        style: OrbitType.caption.copyWith(
                          color: item.polygon.length < 3
                              ? palette.warning
                              : palette.inkSubtle,
                        ),
                      ),
                      Wrap(
                        spacing: OrbitSpacing.sm,
                        children: [
                          TextButton.icon(
                            onPressed: item.polygon.isEmpty
                                ? null
                                : () {
                                    setState(() => item.polygon.removeLast());
                                    _draw();
                                  },
                            icon: const Icon(Icons.undo),
                            label: const Text('Desfazer ponto'),
                          ),
                          TextButton.icon(
                            onPressed: item.polygon.isEmpty
                                ? null
                                : () {
                                    setState(item.polygon.clear);
                                    _draw();
                                  },
                            icon: const Icon(Icons.clear),
                            label: const Text('Limpar'),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          const SizedBox(height: OrbitSpacing.md),
          if (_items.length < 10)
            Wrap(
              spacing: OrbitSpacing.sm,
              runSpacing: OrbitSpacing.sm,
              children: [
                OutlinedButton.icon(
                  onPressed: () => _add('RADIUS'),
                  icon: const Icon(Icons.radar_outlined),
                  label: const Text('Raio'),
                ),
                OutlinedButton.icon(
                  onPressed: () => _add('REGION'),
                  icon: const Icon(Icons.location_city_outlined),
                  label: const Text('Região'),
                ),
                if (mapReady)
                  OutlinedButton.icon(
                    onPressed: () => _add('POLYGON'),
                    icon: const Icon(Icons.polyline_outlined),
                    label: const Text('Desenhar área'),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}
