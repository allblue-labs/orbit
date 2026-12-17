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
/// A consulta acontece na abertura e sempre que o app volta ao primeiro
/// plano. Sem rede, vale a última configuração lida há no máximo
/// [ConnectAvailabilityController.cacheTtl]; depois disso o shell fica
/// desligado até o servidor responder. Nunca se liga o shell por suposição.
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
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
    DateTime Function()? clock,
  }) : _source = source,
       _preferences = preferences,
       _clock = clock ?? DateTime.now,
       super(buildEnabled ? const ConnectPending() : const ConnectDisabled()) {
    if (buildEnabled) unawaited(refresh());
  }

  /// Estado fixo, sem consulta — para testes e pré-visualização.
  ConnectAvailabilityController.fixed(super.state)
    : _source = null,
      _preferences = null,
      _clock = DateTime.now;

  static const cacheKey = 'orbit.connect.config.v2';
  static const _legacyCacheKey = 'orbit.connect.config.v1';

  /// Quanto tempo a última configuração vale sem conseguir falar com o
  /// servidor. Limita o alcance de um aparelho offline depois de um desligamento.
  static const cacheTtl = Duration(hours: 72);

  final ConnectConfigSource? _source;
  final SharedPreferences? _preferences;
  final DateTime Function() _clock;

  Future<void> refresh() async {
    final source = _source;
    if (source == null) {
      state = const ConnectDisabled();
      return;
    }
    await _preferences?.remove(_legacyCacheKey);
    try {
      final config = await source.fetch().timeout(const Duration(seconds: 4));
      if (!mounted) return;
      if (config == null) {
        await _preferences?.remove(cacheKey);
        state = const ConnectDisabled();
        return;
      }
      await _preferences?.setString(
        cacheKey,
        jsonEncode({
          'savedAt': _clock().toUtc().toIso8601String(),
          'config': config.toJson(),
        }),
      );
      state = ConnectEnabled(config);
    } on Object {
      if (!mounted) return;
      final cached = _cachedConfig();
      // Uma falha passageira não derruba um shell já aberto; sem nada
      // válido em memória ou em cache, fica desligado.
      if (cached != null) {
        state = ConnectEnabled(cached);
      } else if (state is! ConnectEnabled) {
        state = const ConnectDisabled();
      }
    }
  }

  ConnectConfig? _cachedConfig() {
    final raw = _preferences?.getString(cacheKey);
    if (raw == null) return null;
    try {
      final entry = (jsonDecode(raw) as Map).cast<String, dynamic>();
      final savedAt = DateTime.parse(entry['savedAt'] as String);
      if (_clock().toUtc().difference(savedAt) > cacheTtl) return null;
      return ConnectConfig.fromJson(
        (entry['config'] as Map).cast<String, dynamic>(),
      );
    } on Object {
      return null;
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
      final controller = ConnectAvailabilityController(
        buildEnabled: true,
        source: HttpConnectConfigSource.create(environment.apiBaseUrl),
        preferences: ref.watch(sharedPreferencesProvider),
      );
      // Desligar no servidor vale na próxima volta ao app, sem reinício.
      final lifecycle = AppLifecycleListener(
        onResume: () => unawaited(controller.refresh()),
      );
      ref.onDispose(lifecycle.dispose);
      return controller;
    });

/// O mapa do Connect precisa de um token público (pk.*) por ambiente. Nunca
/// um token secreto: o app é distribuído, e tudo nele é público.
const mapboxPublicToken = String.fromEnvironment('MAPBOX_ACCESS_TOKEN');

bool get hasUsableMapboxToken => mapboxPublicToken.startsWith('pk.');
