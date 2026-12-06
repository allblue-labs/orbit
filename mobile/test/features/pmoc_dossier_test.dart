import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/features/artifact/application/document_delivery.dart';
import 'package:orbit_operator/features/pmoc/presentation/pmoc_dossier.dart';

void main() {
  group('dossiê do PMOC — período', () {
    final hoje = DateTime(2026, 12, 5, 15, 30);

    test('sugere os últimos doze meses até hoje', () {
      final range = pmocDossierDefaultRange(hoje);
      expect(pmocDay(range.start), '2025-12-06');
      expect(pmocDay(range.end), '2026-12-05');
    });

    test('recusa fim no futuro e mais de cinco anos', () {
      expect(
        pmocDossierRangeProblem(pmocDossierDefaultRange(hoje), hoje),
        isNull,
      );
      expect(
        pmocDossierRangeProblem(
          DateTimeRange(start: DateTime(2026), end: DateTime(2026, 12, 6)),
          hoje,
        ),
        contains('futuro'),
      );
      expect(
        pmocDossierRangeProblem(
          DateTimeRange(start: DateTime(2020), end: DateTime(2026, 12, 5)),
          hoje,
        ),
        contains('cinco anos'),
      );
    });
  });

  test('o "Salvar como" oferece a extensão do arquivo', () {
    expect(
      deliveryExtension('dossie-PMOC-1-2026-01-01-a-2026-12-05.zip'),
      'zip',
    );
    expect(deliveryExtension('relatorio.PDF'), 'pdf');
    expect(deliveryExtension('sem-extensao'), 'pdf');
  });
}
