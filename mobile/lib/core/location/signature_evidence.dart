/// A prova de origem que acompanha uma assinatura do cliente.
///
/// Vai junto do aceite (no celular do técnico) e da assinatura de contrato
/// (no app do cliente): o identificador desta instalação do app, a
/// plataforma, a versão e — se a permissão existir — onde o aparelho estava,
/// com bairro e cidade resolvidos pelo geocodificador do próprio sistema.
///
/// O IP e o horário o servidor apura sozinho. Nada aqui bloqueia a
/// assinatura: localização negada, desligada ou lenta vira um status, e o
/// documento diz qual foi.
library;

import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/widgets.dart' show Locale;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geocoding/geocoding.dart' as geocoding;
import 'package:geolocator/geolocator.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../../features/sync/application/sync_providers.dart';

/// Uma leitura de posição, com o que o documento imprime.
class SignaturePosition {
  const SignaturePosition({
    required this.latitude,
    required this.longitude,
    required this.accuracyM,
    required this.capturedAt,
  });

  final double latitude;
  final double longitude;
  final double? accuracyM;
  final DateTime capturedAt;
}

sealed class SignatureLocationReading {
  const SignatureLocationReading();
}

class SignatureLocationCaptured extends SignatureLocationReading {
  const SignatureLocationCaptured(this.position);
  final SignaturePosition position;
}

class SignatureLocationDenied extends SignatureLocationReading {
  const SignatureLocationDenied();
}

class SignatureLocationUnavailable extends SignatureLocationReading {
  const SignatureLocationUnavailable();
}

/// O acesso ao GPS e ao geocodificador, separado para os testes.
abstract interface class SignatureLocationProbe {
  Future<SignatureLocationReading> read();

  /// "Bairro, Cidade/UF", ou `null` se o sistema não resolver.
  Future<String?> place(double latitude, double longitude);
}

/// O diálogo do sistema gera um falso retorno ao primeiro plano. Enquanto ele
/// está aberto, o envio iniciado pelo usuário é dono da continuação.
class SignatureLocationPrompt {
  int _open = 0;

  bool get isOpen => _open > 0;

  Future<LocationPermission> run(
    Future<LocationPermission> Function() request,
  ) async {
    _open++;
    try {
      return await request();
    } finally {
      _open--;
    }
  }
}

final signatureLocationPromptProvider = Provider<SignatureLocationPrompt>(
  (_) => SignatureLocationPrompt(),
);

class DeviceSignatureLocationProbe implements SignatureLocationProbe {
  const DeviceSignatureLocationProbe(this.prompt);

  final SignatureLocationPrompt prompt;

  @override
  Future<SignatureLocationReading> read() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        return const SignatureLocationUnavailable();
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await prompt.run(Geolocator.requestPermission);
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        return const SignatureLocationDenied();
      }
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
      return SignatureLocationCaptured(
        SignaturePosition(
          latitude: position.latitude,
          longitude: position.longitude,
          accuracyM: position.accuracy.isFinite ? position.accuracy : null,
          capturedAt: position.timestamp.toUtc(),
        ),
      );
    } on Object {
      return const SignatureLocationUnavailable();
    }
  }

  @override
  Future<String?> place(double latitude, double longitude) async {
    try {
      final marks = await geocoding.Geocoding(locale: const Locale('pt', 'BR'))
          .placemarkFromCoordinates(latitude, longitude)
          .timeout(const Duration(seconds: 4));
      if (marks.isEmpty) return null;
      return formatPlace(
        neighbourhood: marks.first.subLocality,
        city: marks.first.locality ?? marks.first.subAdministrativeArea,
        state: marks.first.administrativeArea,
      );
    } on Object {
      return null;
    }
  }
}

/// "Boa Viagem, Recife/PE" — o que houver, na ordem.
String? formatPlace({String? neighbourhood, String? city, String? state}) {
  String? clean(String? value) {
    final trimmed = value?.trim();
    return trimmed == null || trimmed.isEmpty ? null : trimmed;
  }

  final bairro = clean(neighbourhood);
  final cidade = clean(city);
  final uf = clean(state);
  final cidadeUf = [cidade, uf].whereType<String>().join('/');
  final parts = [
    if (bairro != null && bairro != cidade) bairro,
    if (cidadeUf.isNotEmpty) cidadeUf,
  ];
  if (parts.isEmpty) return null;
  final joined = parts.join(', ');
  return joined.length > 120 ? joined.substring(0, 120) : joined;
}

/// Monta o `evidence` que a API espera.
class SignatureEvidenceCollector {
  SignatureEvidenceCollector({
    required this.probe,
    required this.deviceId,
    required this.platform,
    required this.appVersion,
  });

  final SignatureLocationProbe probe;
  final Future<String?> Function() deviceId;
  final String platform;
  final Future<String?> Function() appVersion;

  Future<Map<String, Object?>> collect() async {
    final id = await _safe(deviceId);
    final version = await _safe(appVersion);
    final reading = await probe.read();
    final location = switch (reading) {
      SignatureLocationCaptured(:final position) => <String, Object?>{
        'status': 'CAPTURED',
        'latitude': position.latitude,
        'longitude': position.longitude,
        'accuracyM': position.accuracyM?.round(),
        'capturedAt': position.capturedAt.toIso8601String(),
        'place': await probe.place(position.latitude, position.longitude),
      },
      SignatureLocationDenied() => const <String, Object?>{'status': 'DENIED'},
      SignatureLocationUnavailable() => const <String, Object?>{
        'status': 'UNAVAILABLE',
      },
    };
    return {
      if (id != null && id.isNotEmpty)
        'device': {'id': id, 'platform': platform, 'appVersion': version},
      'location': location,
    };
  }

  static Future<String?> _safe(Future<String?> Function() read) async {
    try {
      return await read();
    } on Object {
      return null;
    }
  }
}

final signatureEvidenceCollectorProvider = Provider<SignatureEvidenceCollector>(
  (ref) => SignatureEvidenceCollector(
    probe: DeviceSignatureLocationProbe(
      ref.watch(signatureLocationPromptProvider),
    ),
    deviceId: () => ref.read(deviceInstanceIdProvider.future),
    platform: Platform.isIOS
        ? 'ios'
        : Platform.isAndroid
        ? 'android'
        : Platform.operatingSystem,
    appVersion: () async {
      final info = await PackageInfo.fromPlatform();
      return '${info.version}+${info.buildNumber}';
    },
  ),
);
