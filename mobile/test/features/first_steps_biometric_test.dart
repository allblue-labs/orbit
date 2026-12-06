import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/security/biometric_vault.dart';
import 'package:orbit_operator/features/authentication/application/biometric_login.dart';
import 'package:orbit_operator/features/onboarding/application/first_steps.dart';

import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

class _Vault implements BiometricVault {
  _Vault(this.value);
  BiometricCredential? value;

  @override
  Future<BiometricCredential?> read(BiometricAudience audience) async => value;
  @override
  Future<void> write(BiometricAudience a, BiometricCredential v) async =>
      value = v;
  @override
  Future<void> clear(BiometricAudience audience) async => value = null;
}

ProviderContainer _container({
  required BiometricCredential? stored,
  required List<String> mine,
}) {
  Future<ResponseBody> handler(RequestOptions options) async {
    if (options.uri.path.endsWith('/identity/me/biometrics')) {
      return jsonResponse({
        'success': true,
        'data': [
          for (final id in mine)
            {
              'id': id,
              'kind': 'DEVICE_KEY',
              'label': 'iPhone',
              'createdAt': '2026-12-04T17:58:02.394Z',
              'lastUsedAt': null,
            },
        ],
      });
    }
    return jsonResponse({'success': true, 'data': const {}});
  }

  final client = OrbitApiClient.create(
    environment: OrbitEnvironment.fromDefines(),
    storage: InMemoryTokenStorage(),
    logger: const OrbitLogger(isProduction: true),
    dio: Dio()..httpClientAdapter = ScriptedAdapter(handler),
    retryDio: Dio()..httpClientAdapter = ScriptedAdapter(handler),
  );
  final container = ProviderContainer(
    overrides: [
      apiClientProvider.overrideWithValue(client),
      biometricVaultProvider.overrideWithValue(_Vault(stored)),
    ],
  );
  addTearDown(container.dispose);
  return container;
}

const _credential = BiometricCredential(credentialId: 'c-dono', keyId: 'k1');

Future<bool> _read(ProviderContainer c, AutoDisposeFutureProvider<bool> p) {
  final sub = c.listen(p, (_, __) {});
  addTearDown(sub.close);
  return c.read(p.future);
}

void main() {
  test('a biometria do aparelho é desta conta', () async {
    final c = _container(stored: _credential, mine: ['c-dono']);
    expect(await _read(c, biometricEnabledForMeProvider), isTrue);
    expect(await _read(c, biometricOfAnotherUserProvider), isFalse);
  });

  test(
    'técnico num aparelho onde o dono ativou: não conta como configurada',
    () async {
      final c = _container(stored: _credential, mine: const []);
      expect(await _read(c, biometricEnabledForMeProvider), isFalse);
      expect(await _read(c, biometricOfAnotherUserProvider), isTrue);
    },
  );

  test('aparelho sem biometria ativada', () async {
    final c = _container(stored: null, mine: const []);
    expect(await _read(c, biometricEnabledForMeProvider), isFalse);
    expect(await _read(c, biometricOfAnotherUserProvider), isFalse);
  });
}
