import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/features/documents/application/share_caption.dart';

void main() {
  setUpAll(() => initializeDateFormatting('pt_BR'));

  test('a legenda de conclusão traz os dados e cita o PDF anexo', () {
    final texto = completedShareCaption(
      organizationName: 'Clima Norte',
      customerName: 'Clínica Sol',
      title: 'Manutenção preventiva',
      reference: 'OS-000087',
      completedAt: DateTime.utc(2026, 12, 10, 19, 30),
      technicianName: 'Eduardo',
      assets: const ['Split sala 1', 'Split recepção'],
    );
    expect(
      texto,
      startsWith('Olá, Clínica Sol! Tudo bem? Aqui é da *Clima Norte*.'),
    );
    expect(texto, contains('*Ordem de serviço:* OS-000087'));
    expect(texto, contains('*Equipamentos:* Split sala 1, Split recepção'));
    expect(texto, contains('*Concluído em:* '));
    expect(
      texto,
      contains('Segue em anexo o relatório do atendimento (PDF).'),
    );
    expect(texto, isNot(contains('Tipo')));
  });

  test('sem cliente nem empresa, a saudação continua de pé', () {
    final texto = documentShareCaption(label: 'Relatório de PMOC');
    expect(texto, startsWith('Olá! Tudo bem?'));
    expect(texto, contains('Segue em anexo: *Relatório de PMOC* (PDF).'));
  });
}
