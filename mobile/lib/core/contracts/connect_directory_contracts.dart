/// Contratos públicos do diretório do Orbit Connect (CN-02).
///
/// Espelham `GET /v1/connect/discovery/viewport` e
/// `GET /v1/connect/profiles/{slug}` (OpenAPI `party-connect-v1`). São
/// listas positivas: o app lê só os campos abaixo, e o servidor nunca manda
/// contato privado, documento, endereço de base nem posição de técnico.
library;

/// Código da taxonomia com o rótulo vigente.
class ConnectCoded {
  const ConnectCoded(this.code, this.label);

  factory ConnectCoded.fromJson(Object? json) {
    final map = _map(json);
    final code = _str(map['code']) ?? '';
    return ConnectCoded(code, _str(map['label']) ?? code);
  }

  final String code;
  final String label;
}

/// Um marcador do mapa: perfil publicado e elegível na área visível.
class ConnectMarker {
  const ConnectMarker({
    required this.slug,
    required this.name,
    required this.display,
    required this.latitude,
    required this.longitude,
    required this.headline,
    required this.logoUrl,
    required this.brandColor,
    required this.specialties,
    required this.serviceCount,
    required this.acceptingRequests,
    required this.hasStorefront,
  });

  /// `null` quando o item não tem a forma de um marcador.
  static ConnectMarker? fromFeature(Object? json) {
    final feature = _map(json);
    final geometry = _map(feature['geometry']);
    final properties = _map(feature['properties']);
    final coordinates = geometry['coordinates'];
    final slug = _str(properties['slug']);
    if (geometry['type'] != 'Point' ||
        coordinates is! List ||
        coordinates.length < 2 ||
        slug == null) {
      return null;
    }
    final longitude = _num(coordinates[0]);
    final latitude = _num(coordinates[1]);
    if (latitude == null || longitude == null) return null;
    return ConnectMarker(
      slug: slug,
      name: _str(properties['name']) ?? '',
      display: _str(properties['display']) ?? 'AREA',
      latitude: latitude,
      longitude: longitude,
      headline: _str(properties['headline']),
      logoUrl: _str(properties['logoUrl']),
      brandColor: _str(properties['brandColor']),
      specialties: _list(
        properties['specialties'],
      ).map(ConnectCoded.fromJson).toList(),
      serviceCount: _num(properties['serviceCount'])?.toInt() ?? 0,
      acceptingRequests: properties['acceptingRequests'] == true,
      hasStorefront: properties['hasStorefront'] == true,
    );
  }

  final String slug;
  final String name;

  /// `EXACT` (loja), `APPROXIMATE` (base em grade) ou `AREA` (só cobertura).
  final String display;
  final double latitude;
  final double longitude;
  final String? headline;
  final String? logoUrl;
  final String? brandColor;
  final List<ConnectCoded> specialties;
  final int serviceCount;
  final bool acceptingRequests;
  final bool hasStorefront;
}

class ConnectViewport {
  const ConnectViewport(this.markers, {this.truncated = false});

  factory ConnectViewport.fromJson(Object? json) {
    final map = _map(json);
    final markers = [
      for (final feature in _list(map['features']))
        ?ConnectMarker.fromFeature(feature),
    ];
    return ConnectViewport(markers, truncated: map['truncated'] == true);
  }

  final List<ConnectMarker> markers;
  final bool truncated;

  /// Um marcador por empresa, na ordem do servidor.
  List<ConnectMarker> get companies {
    final seen = <String>{};
    return [
      for (final marker in markers)
        if (seen.add(marker.slug)) marker,
    ];
  }
}

class ConnectHours {
  const ConnectHours({
    required this.weekly,
    required this.emergency24h,
    this.note,
  });

  factory ConnectHours.fromJson(Object? json) {
    final map = _map(json);
    return ConnectHours(
      weekly: [
        for (final entry in _list(map['weekly']))
          (
            day: _str(_map(entry)['day']) ?? '',
            opens: _str(_map(entry)['opens']) ?? '',
            closes: _str(_map(entry)['closes']) ?? '',
          ),
      ],
      emergency24h: map['emergency24h'] == true,
      note: _str(map['note']),
    );
  }

  final List<({String day, String opens, String closes})> weekly;
  final bool emergency24h;
  final String? note;

  Map<String, Object?> toJson() => {
    'weekly': [
      for (final entry in weekly)
        {'day': entry.day, 'opens': entry.opens, 'closes': entry.closes},
    ],
    'emergency24h': emergency24h,
    if (note != null && note!.isNotEmpty) 'note': note,
  };
}

class ConnectPublicService {
  const ConnectPublicService({
    required this.code,
    required this.label,
    required this.category,
    required this.equipmentTypes,
    required this.description,
    required this.conditions,
    required this.commercialMode,
    required this.priceFromCents,
  });

  factory ConnectPublicService.fromJson(Object? json) {
    final map = _map(json);
    final code = _str(map['serviceCode']) ?? '';
    final category = map['category'];
    return ConnectPublicService(
      code: code,
      label: _str(map['label']) ?? code,
      category: category == null ? null : ConnectCoded.fromJson(category),
      equipmentTypes: _list(
        map['equipmentTypes'],
      ).map(ConnectCoded.fromJson).toList(),
      description: _str(map['description']),
      conditions: _str(map['conditions']),
      commercialMode: ConnectCoded.fromJson(map['commercialMode']),
      priceFromCents: _num(map['priceFromCents'])?.toInt(),
    );
  }

  final String code;
  final String label;
  final ConnectCoded? category;
  final List<ConnectCoded> equipmentTypes;
  final String? description;
  final String? conditions;
  final ConnectCoded commercialMode;
  final int? priceFromCents;
}

class ConnectPublicCertification {
  const ConnectPublicCertification({
    required this.kind,
    required this.title,
    required this.issuer,
    required this.validUntil,
    required this.verified,
  });

  factory ConnectPublicCertification.fromJson(Object? json) {
    final map = _map(json);
    return ConnectPublicCertification(
      kind: ConnectCoded.fromJson(map['kind']),
      title: _str(map['title']) ?? '',
      issuer: _str(map['issuer']),
      validUntil: _str(map['validUntil']),
      verified: map['verification'] == 'VERIFIED',
    );
  }

  final ConnectCoded kind;
  final String title;
  final String? issuer;
  final String? validUntil;

  /// Só a plataforma verifica. Tudo o mais é declarado pela empresa.
  final bool verified;
}

class ConnectPublicProfile {
  const ConnectPublicProfile({
    required this.slug,
    required this.displayName,
    required this.headline,
    required this.description,
    required this.logoUrl,
    required this.brandColor,
    required this.segments,
    required this.specialties,
    required this.serviceMode,
    required this.acceptingRequests,
    required this.hours,
    required this.services,
    required this.certifications,
    required this.storefronts,
    required this.areas,
    required this.coverage,
  });

  factory ConnectPublicProfile.fromJson(Object? json) {
    final map = _map(json);
    final coverage = _map(map['coverage']);
    return ConnectPublicProfile(
      slug: _str(map['slug']) ?? '',
      displayName: _str(map['displayName']) ?? '',
      headline: _str(map['headline']),
      description: _str(map['description']),
      logoUrl: _str(map['logoUrl']),
      brandColor: _str(map['brandColor']),
      segments: _list(map['segments']).map(ConnectCoded.fromJson).toList(),
      specialties: _list(
        map['specialties'],
      ).map(ConnectCoded.fromJson).toList(),
      serviceMode: _str(map['serviceMode']) ?? 'ON_SITE',
      acceptingRequests: map['acceptingRequests'] == true,
      hours: ConnectHours.fromJson(map['businessHours']),
      services: _list(
        map['services'],
      ).map(ConnectPublicService.fromJson).toList(),
      certifications: _list(
        map['certifications'],
      ).map(ConnectPublicCertification.fromJson).toList(),
      storefronts: [
        for (final entry in _list(map['storefronts']))
          (
            label: _str(_map(entry)['label']) ?? '',
            address: _str(_map(entry)['address']),
          ),
      ],
      areas: [
        for (final entry in _list(map['areas']))
          (
            kind: _str(_map(entry)['kind']) ?? 'POLYGON',
            label: _str(_map(entry)['label']) ?? '',
            radiusKm: _num(_map(entry)['radiusKm']),
            regionName: _str(_map(entry)['regionName']),
          ),
      ],
      coverage:
          coverage['type'] == 'Polygon' || coverage['type'] == 'MultiPolygon'
          ? {'type': coverage['type'], 'coordinates': coverage['coordinates']}
          : null,
    );
  }

  final String slug;
  final String displayName;
  final String? headline;
  final String? description;
  final String? logoUrl;
  final String? brandColor;
  final List<ConnectCoded> segments;
  final List<ConnectCoded> specialties;

  /// `ON_SITE`, `STOREFRONT` ou `BOTH`.
  final String serviceMode;
  final bool acceptingRequests;
  final ConnectHours hours;
  final List<ConnectPublicService> services;
  final List<ConnectPublicCertification> certifications;
  final List<({String label, String? address})> storefronts;
  final List<
    ({String kind, String label, double? radiusKm, String? regionName})
  >
  areas;

  /// Cobertura pública simplificada (GeoJSON), já generalizada pelo servidor.
  final Map<String, Object?>? coverage;
}

const connectWeekdayLabels = {
  'MON': 'Segunda',
  'TUE': 'Terça',
  'WED': 'Quarta',
  'THU': 'Quinta',
  'FRI': 'Sexta',
  'SAT': 'Sábado',
  'SUN': 'Domingo',
};

String connectServiceModeLabel(String mode) => switch (mode) {
  'STOREFRONT' => 'Atende na loja',
  'BOTH' => 'Loja e atendimento no local',
  _ => 'Atende no local do cliente',
};

String connectAreaLabel(
  ({String kind, String label, double? radiusKm, String? regionName}) area,
) => switch (area.kind) {
  'RADIUS' => '${area.label} · raio de ${_km(area.radiusKm)} km',
  'REGION' => '${area.label} · ${area.regionName ?? 'região'}',
  _ => '${area.label} · área desenhada no mapa',
};

String _km(double? value) => value == null
    ? '—'
    : value == value.roundToDouble()
    ? value.toInt().toString()
    : value.toStringAsFixed(1).replaceAll('.', ',');

/// `R$ 150,00`, sem depender de `intl` só por isso.
String connectMoney(int cents) {
  final reais = (cents ~/ 100).toString();
  final buffer = StringBuffer();
  for (var index = 0; index < reais.length; index++) {
    if (index > 0 && (reais.length - index) % 3 == 0) buffer.write('.');
    buffer.write(reais[index]);
  }
  return 'R\$ $buffer,${(cents % 100).toString().padLeft(2, '0')}';
}

Map<String, Object?> _map(Object? value) =>
    value is Map ? value.cast<String, Object?>() : const {};
List<Object?> _list(Object? value) => value is List ? value : const [];
String? _str(Object? value) =>
    value is String && value.trim().isNotEmpty ? value : null;
double? _num(Object? value) => value is num
    ? value.toDouble()
    : value is String
    ? double.tryParse(value)
    : null;
