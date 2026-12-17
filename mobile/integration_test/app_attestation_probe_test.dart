// Sonda da ponte nativa de atestação (CN-01.A), em simulador/emulador ou
// aparelho:
//
//   flutter test integration_test/app_attestation_probe_test.dart -d <device>
//
// Chama a ponte real com um nonce no formato do servidor e imprime o
// resultado (`ATTESTATION_PROBE:`). Sem configuração externa (projeto Google
// Cloud vinculado ao Play Console; capability App Attest), o esperado é um
// erro estruturado e `null` no cliente — nunca uma atestação simulada.
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:orbit_operator/core/security/app_attestation.dart';

const _nonce = 'cn01a-probe-nonce_0123456789abcdefghijklmno';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  test('a ponte nativa responde sem travar e sem inventar prova', () async {
    expect(_nonce.length, 43);
    const channel = MethodChannel('orbit/app_attestation');
    final method = switch (defaultTargetPlatform) {
      TargetPlatform.android => 'playIntegrity',
      TargetPlatform.iOS => 'appAttest',
      _ => null,
    };
    if (method == null) return;
    String outcome;
    try {
      final value = await channel.invokeMethod<Object?>(method, {
        'nonce': _nonce,
      });
      outcome = 'OK:${value.runtimeType}';
    } on PlatformException catch (error) {
      outcome = 'ERROR:${error.code}:${error.message ?? '-'}';
    }
    // ignore: avoid_print
    print('ATTESTATION_PROBE:$method:$outcome');

    // Formato inválido é recusado pela própria ponte, antes do SDK.
    await expectLater(
      channel.invokeMethod<Object?>(method, {'nonce': 'curto'}),
      throwsA(
        isA<PlatformException>().having((e) => e.code, 'code', 'INVALID'),
      ),
    );

    final evidence = await const PlatformAppAttestation().attest(_nonce);
    if (outcome.startsWith('ERROR')) expect(evidence, isNull);
    if (evidence != null) expect(evidence.toJson()['token'], isNotEmpty);
  });
}
