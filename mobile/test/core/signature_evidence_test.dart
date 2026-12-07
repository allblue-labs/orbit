import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/location/signature_evidence.dart';

class _Probe implements SignatureLocationProbe {
  _Probe(this.reading, {this.placeName});

  final SignatureLocationReading reading;
  final String? placeName;

  @override
  Future<SignatureLocationReading> read() async => reading;

  @override
  Future<String?> place(double latitude, double longitude) async => placeName;
}

SignatureEvidenceCollector _collector(
  SignatureLocationReading reading, {
  String? place,
  Future<String?> Function()? deviceId,
}) => SignatureEvidenceCollector(
  probe: _Probe(reading, placeName: place),
  deviceId: deviceId ?? () async => 'a1b2c3d4e5f60718',
  platform: 'ios',
  appVersion: () async => '1.4.0+52',
);

void main() {
  test('com a posição, leva aparelho, coordenada, precisão e bairro', () async {
    final evidence = await _collector(
      SignatureLocationCaptured(
        SignaturePosition(
          latitude: -8.1192,
          longitude: -34.9047,
          accuracyM: 14.6,
          capturedAt: DateTime.utc(2026, 12, 6, 15),
        ),
      ),
      place: 'Boa Viagem, Recife/PE',
    ).collect();

    expect(evidence, {
      'device': {
        'id': 'a1b2c3d4e5f60718',
        'platform': 'ios',
        'appVersion': '1.4.0+52',
      },
      'location': {
        'status': 'CAPTURED',
        'latitude': -8.1192,
        'longitude': -34.9047,
        'accuracyM': 15,
        'capturedAt': '2026-12-06T15:00:00.000Z',
        'place': 'Boa Viagem, Recife/PE',
      },
    });
  });

  test('permissão negada vira status, e a assinatura segue', () async {
    final evidence = await _collector(
      const SignatureLocationDenied(),
    ).collect();
    expect(evidence['location'], {'status': 'DENIED'});
  });

  test('falha ao ler o aparelho não derruba a coleta', () async {
    final evidence = await _collector(
      const SignatureLocationUnavailable(),
      deviceId: () async => throw StateError('sem preferências'),
    ).collect();
    expect(evidence.containsKey('device'), isFalse);
    expect(evidence['location'], {'status': 'UNAVAILABLE'});
  });

  test('formata bairro, cidade e UF com o que houver', () {
    expect(
      formatPlace(neighbourhood: 'Boa Viagem', city: 'Recife', state: 'PE'),
      'Boa Viagem, Recife/PE',
    );
    expect(formatPlace(city: 'Recife', state: 'PE'), 'Recife/PE');
    expect(formatPlace(neighbourhood: 'Recife', city: 'Recife'), 'Recife');
    expect(formatPlace(neighbourhood: ' ', city: null), isNull);
  });
}
