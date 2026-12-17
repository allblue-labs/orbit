/// O Orbit Connect público está disponível neste aparelho?
///
/// Duas chaves, as duas desligadas por padrão:
///
/// 1. **Build** — `--dart-define=ORBIT_CONNECT_SHELL=true`. Sem ela o app
///    nem consulta o servidor: o fluxo profissional é exatamente o de antes,
///    e nenhum código do mapa é tocado.
/// 2. **Servidor** — `CONNECT_PUBLIC_ENABLED=true` faz `GET /connect/config`
///    responder 200. Um 404 é "desligado"; desligar no servidor recolhe o
///    shell sem publicar app novo.
///
/// Sem rede, vale a última configuração lida (se houver). Nunca se liga o
/// shell por suposição.
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/party_contracts.dart';
import '../../../core/network/connect_config_source.dart';

const connectShellBuildFlag = bool.fromEnvironment('ORBIT_CONNECT_SHELL');

sealed class ConnectAvailability {
  const ConnectAvailability();
}

final class ConnectPending extends ConnectAvailability {
  const ConnectPending();
}

final class ConnectDisabled extends ConnectAvailability {
  const ConnectDisabled();
}

final class ConnectEnabled extends ConnectAvailability {
  const ConnectEnabled(this.config);
  final ConnectConfig config;
}

class ConnectAvailabilityController extends StateNotifier<ConnectAvailability> {
  ConnectAvailabilityController({
    required bool buildEnabled,
    ConnectConfigSource? source,
    SharedPreferences? preferences,
  }) : _source = source,
       _preferences = preferences,
       super(buildEnabled ? const ConnectPending() : const ConnectDisabled()) {
    if (buildEnabled) unawaited(refresh());
  }

  /// Estado fixo, sem consulta — para testes e pré-visualização.
  ConnectAvailabilityController.fixed(super.state)
    : _source = null,
      _preferences = null;

  static const cacheKey = 'orbit.connect.config.v1';
  final ConnectConfigSource? _source;
  final SharedPreferences? _preferences;

  Future<void> refresh() async {
    final source = _source;
    if (source == null) {
      state = const ConnectDisabled();
      return;
    }
    try {
      final config = await source.fetch().timeout(const Duration(seconds: 4));
      if (!mounted) return;
      if (config == null) {
        await _preferences?.remove(cacheKey);
        state = const ConnectDisabled();
        return;
      }
      await _preferences?.setString(cacheKey, jsonEncode(config.toJson()));
      state = ConnectEnabled(config);
    } on Object {
      if (!mounted) return;
      final cached = _preferences?.getString(cacheKey);
      if (cached == null) {
        state = const ConnectDisabled();
        return;
      }
      try {
        state = ConnectEnabled(
          ConnectConfig.fromJson(
            (jsonDecode(cached) as Map).cast<String, dynamic>(),
          ),
        );
      } on Object {
        state = const ConnectDisabled();
      }
    }
  }
}

final connectAvailabilityProvider =
    StateNotifierProvider<ConnectAvailabilityController, ConnectAvailability>((
      ref,
    ) {
      if (!connectShellBuildFlag) {
        return ConnectAvailabilityController(buildEnabled: false);
      }
      final environment = ref.watch(environmentProvider);
      return ConnectAvailabilityController(
        buildEnabled: true,
        source: HttpConnectConfigSource.create(environment.apiBaseUrl),
        preferences: ref.watch(sharedPreferencesProvider),
      );
    });

/// O mapa do Connect precisa de um token público (pk.*) por ambiente. Nunca
/// um token secreto: o app é distribuído, e tudo nele é público.
const mapboxPublicToken = String.fromEnvironment('MAPBOX_ACCESS_TOKEN');

bool get hasUsableMapboxToken => mapboxPublicToken.startsWith('pk.');
