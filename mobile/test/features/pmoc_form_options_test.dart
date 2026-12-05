import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/features/owner/presentation/owner_pmoc_options.dart';

void main() {
  test(
    'tipos de serviço: os da lista voltam marcados e o resto fica livre',
    () {
      final split = pmocSplitKnown(pmocServiceTypes, [
        'Torre de resfriamento',
        'Manutenção corretiva',
        'Manutenção preventiva',
      ]);
      expect(split.known, ['Manutenção preventiva', 'Manutenção corretiva']);
      expect(split.other, ['Torre de resfriamento']);
      expect(
        pmocMerge(split.known, 'Torre de resfriamento\n\nManutenção corretiva'),
        [
          'Manutenção preventiva',
          'Manutenção corretiva',
          'Torre de resfriamento',
        ],
      );
    },
  );

  test('seletor múltiplo devolve as escolhas na ordem da lista', () {
    final rows = pmocOptionRows([
      pmocEmergencyGuidance[2],
      pmocEmergencyGuidance[0],
    ]);
    expect(pmocChosen(pmocEmergencyGuidance, rows), [
      pmocEmergencyGuidance[0],
      pmocEmergencyGuidance[2],
    ]);
  });

  test('uso do ambiente: opção conhecida ou «Outro uso» com o texto', () {
    expect(pmocActivityDraft('Sala de reunião'), (
      choice: 'Sala de reunião',
      other: null,
    ));
    expect(pmocActivityDraft('Ateliê de costura'), (
      choice: pmocOtherActivity,
      other: 'Ateliê de costura',
    ));
    expect(pmocActivityDraft(null), (choice: '', other: null));
  });

  test(
    'frases iguais às da Web, para o plano abrir marcado nos dois lados',
    () {
      final web = File('../frontend/src/components/pmoc/pmoc-form-options.ts');
      if (!web.existsSync()) {
        markTestSkipped('sem o código da Web ao lado');
        return;
      }
      final source = web.readAsStringSync();
      for (final phrase in [
        ...pmocEnvironmentActivities,
        ...pmocServiceTypes,
        ...pmocEmergencyGuidance,
      ]) {
        expect(source, contains('"$phrase"'), reason: phrase);
      }
    },
  );
}
