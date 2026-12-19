import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/network/party_client.dart';
import 'package:orbit_operator/core/security/app_attestation.dart';

import '../support/scripted_adapter.dart';

class _Store implements PartyCredentialStore {
  String? value;
  @override
  Future<void> clear() async => value = null;
  @override
  Future<String?> readRefresh() async => value;
  @override
  Future<void> writeRefresh(String value) async => this.value = value;
}

class _Attestation implements AppAttestation {
  _Attestation(this.evidence);
  final AttestationEvidence? evidence;
  final nonces = <String>[];
  @override
  Future<AttestationEvidence?> attest(String nonce) async {
    nonces.add(nonce);
    return evidence;
  }
}

const _nonce = 'n0nce_n0nce_n0nce_n0nce_n0nce_n0nce_n0nce_1';

Map<String, dynamic> _session() => {
  'success': true,
  'data': {
    'accessToken': 'access',
    'refreshToken': 'pr_${'a' * 64}',
    'tokenType': 'Bearer',
    'expiresIn': 900,
    'refreshExpiresAt': '2027-06-15T00:00:00.000Z',
    'party': {'id': '0193f1a0-0000-7000-8000-000000000001', 'kind': 'GUEST'},
    'assurance': 'LOW',
  },
};

({PartyClient client, ScriptedAdapter adapter}) _client(
  AppAttestation attestation, {
  required bool available,
}) {
  final adapter = ScriptedAdapter((options) async {
    if (options.path == '/party/attestation/challenges') {
      return jsonResponse({
        'success': true,
        'data': {
          'challengeId': '0193f1a0-0000-7000-8000-0000000000aa',
          'nonce': _nonce,
          'expiresAt': '2026-12-17T12:05:00.000Z',
          'attestationAvailable': available,
        },
      }, status: 201);
    }
    return jsonResponse(_session(), status: 201);
  });
  final dio = Dio(BaseOptions(baseUrl: 'https://api.test/api/v1'))
    ..httpClientAdapter = adapter;
  return (
    client: PartyClient(
      dio: dio,
      store: _Store(),
      platform: 'ANDROID',
      attestation: attestation,
    ),
    adapter: adapter,
  );
}

Map<String, dynamic> _guestBody(ScriptedAdapter adapter) {
  final request = adapter.requests.singleWhere(
    (options) => options.path == '/party/sessions/guest',
  );
  final data = request.data;
  return (data is String ? jsonDecode(data) : data) as Map<String, dynamic>;
}

void main() {
  test(
    'com verificador no servidor, envia a prova ligada ao desafio',
    () async {
      final attestation = _Attestation(
        const AttestationEvidence.playIntegrity('play-token'),
      );
      final (:client, :adapter) = _client(attestation, available: true);
      await client.ensureSession();
      expect(attestation.nonces, [_nonce]);
      expect(_guestBody(adapter), {
        'platform': 'ANDROID',
        'challengeId': '0193f1a0-0000-7000-8000-0000000000aa',
        'nonce': _nonce,
        'attestation': {'provider': 'PLAY_INTEGRITY', 'token': 'play-token'},
      });
    },
  );

  test('sem verificador no servidor, nem chama a plataforma', () async {
    final attestation = _Attestation(
      const AttestationEvidence.playIntegrity('unused'),
    );
    final (:client, :adapter) = _client(attestation, available: false);
    await client.ensureSession();
    expect(attestation.nonces, isEmpty);
    expect(_guestBody(adapter), {'platform': 'ANDROID'});
  });

  test(
    'sem prova da plataforma, segue sem atestação — nada inventado',
    () async {
      final (:client, :adapter) = _client(_Attestation(null), available: true);
      await client.ensureSession();
      expect(_guestBody(adapter), {'platform': 'ANDROID'});
    },
  );

  group('PlatformAppAttestation', () {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('orbit/app_attestation');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    tearDown(() => messenger.setMockMethodCallHandler(channel, null));

    test('iOS: App Attest devolve keyId e objeto de atestação', () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'appAttest');
        expect(call.arguments, {'nonce': _nonce});
        return {'keyId': 'a2V5', 'attestation': 'YXR0'};
      });
      final evidence = await const PlatformAppAttestation(
        platform: TargetPlatform.iOS,
      ).attest(_nonce);
      expect(evidence?.toJson(), {
        'provider': 'APP_ATTEST',
        'token': 'YXR0',
        'keyId': 'a2V5',
      });
    });

    test('falha da plataforma (simulador, sem suporte) vira null', () async {
      messenger.setMockMethodCallHandler(
        channel,
        (call) async => throw PlatformException(code: 'UNSUPPORTED'),
      );
      expect(
        await const PlatformAppAttestation(
          platform: TargetPlatform.iOS,
        ).attest(_nonce),
        isNull,
      );
      expect(
        await const PlatformAppAttestation(
          platform: TargetPlatform.android,
        ).attest(_nonce),
        isNull,
      );
    });
  });
}
