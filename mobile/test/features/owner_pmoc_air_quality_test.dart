import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/design/orbit_primitives.dart';
import 'package:orbit_operator/features/owner/presentation/owner_pmoc_air_quality.dart';

void main() {
  group('qualidade do ar no app do proprietário', () {
    test('o resultado vem do servidor; sem limite, sem juízo', () {
      expect(airQualityOutcome('WITHIN').tone, OrbitTone.success);
      expect(airQualityOutcome('OUTSIDE').label, 'Fora da referência');
      expect(airQualityOutcome('NO_REFERENCE').label, 'Sem referência');
      expect(airQualityOutcome(null).tone, OrbitTone.neutral);
    });

    test('valor e limite no formato brasileiro, com a unidade do laudo', () {
      expect(airQualityValue(1180, 'ppm'), '1.180 ppm');
      expect(airQualityValue(52.5, '%'), '52,5 %');
      expect(airQualityValue(0.1234, ''), '0,1234');
      expect(airQualityLimit({'min': 40, 'max': 65}, '%'), '40 – 65 %');
      expect(airQualityLimit({'min': null, 'max': 1000}, 'ppm'), '≤ 1.000 ppm');
      expect(airQualityLimit({'min': 10, 'max': null}, '°C'), '≥ 10 °C');
      expect(airQualityLimit(null, 'ppm'), '');
    });

    test('a linha da medição reúne ambiente, valor, limite e resultado', () {
      expect(
        airQualityMeasurementLine({
          'environmentName': 'Recepção',
          'parameterLabel': 'Dióxido de carbono (CO₂)',
          'value': 1180,
          'unit': 'ppm',
          'limit': {'min': null, 'max': 1000, 'reference': 'Critério do RT'},
          'outcome': 'OUTSIDE',
        }),
        'Recepção · Dióxido de carbono (CO₂) · 1.180 ppm · limite ≤ 1.000 ppm · Fora da referência',
      );
      expect(
        airQualityMeasurementLine({
          'environmentName': 'Copa',
          'parameterLabel': 'Umidade relativa',
          'value': 48,
          'unit': '%',
          'limit': null,
          'outcome': 'NO_REFERENCE',
        }),
        'Copa · Umidade relativa · 48 % · Sem referência',
      );
    });
  });
}
