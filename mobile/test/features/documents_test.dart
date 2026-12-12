/// A tela de Documentos: o recorte, o agrupamento e o nome do arquivo.
///
/// Estes três respondem a perguntas que a captura não responde: se o filtro
/// vira query no servidor, se dois documentos do mesmo dia caem no mesmo
/// grupo, e se o arquivo que chega ao cliente tem nome legível.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/contracts/mobile_field_contracts.dart';
import 'package:orbit_operator/core/presentation/orbit_format.dart';
import 'package:orbit_operator/core/time/orbit_timezone.dart';
import 'package:orbit_operator/features/documents/application/documents_providers.dart';
import 'package:orbit_operator/features/documents/data/documents_repository.dart';
import 'package:orbit_operator/features/documents/presentation/document_open_sheet.dart';
import 'package:orbit_operator/features/documents/presentation/documents_screen.dart';

MobileRecentDocumentContract documento({
  String id = 'a1',
  String tipo = 'SERVICE_ORDER',
  String rotulo = 'Ordem de serviço 2026-0148',
  String? cliente = 'Clínica Vida',
  DateTime? criadoEm,
}) => MobileRecentDocumentContract(
  artifactId: id,
  documentType: tipo,
  label: rotulo,
  customerName: cliente,
  createdAt: criadoEm ?? DateTime(2026, 9, 8, 14),
  state: MobileDocumentState.available,
);

void main() {
  group('nome do arquivo', () {
    test('acento vira a letra sem acento, nunca hífen', () {
      /// O defeito que isto tranca: "serviço" virava "servi-o" e "Clínica"
      /// virava "cl-nica" — a palavra quebrada no meio, no WhatsApp do
      /// cliente.
      expect(
        documentFileName(documento()),
        'ordem-de-servico-2026-0148-clinica-vida.pdf',
      );
    });

    test('travessão e pontuação viram um hífen só', () {
      expect(
        documentFileName(
          documento(rotulo: 'PMOC — ciclo mensal', cliente: 'São João / Ltda.'),
        ),
        'pmoc-ciclo-mensal-sao-joao-ltda.pdf',
      );
    });

    test('sem cliente, o rótulo basta', () {
      expect(
        documentFileName(documento(rotulo: 'RVT', cliente: null)),
        'rvt.pdf',
      );
    });

    test('um rótulo sem nenhum caractere aproveitável ainda tem nome', () {
      expect(
        documentFileName(documento(rotulo: '///', cliente: null)),
        'documento.pdf',
      );
    });
  });

  group('rótulo do dia', () {
    // O rótulo segue o fuso da empresa, não o da máquina que roda o teste:
    // os instantes vão em UTC e o fuso fica fixo em Recife (UTC-3).
    final recife = OrbitDateTimeFormat(
      OrbitTimezone.resolve(const ['America/Recife']),
    );
    final agora = DateTime.utc(2026, 9, 8, 12); // 09h em Recife
    String rotulo(DateTime instante) =>
        rotuloDoDia(instante, agora: agora, format: recife);

    test('hoje e ontem, porque é assim que se pensa a data em campo', () {
      expect(rotulo(DateTime.utc(2026, 9, 9, 2)), 'Hoje'); // 23h do dia 8
      expect(rotulo(DateTime.utc(2026, 9, 7, 4)), 'Ontem'); // 01h do dia 7
    });

    test('o mesmo dia dá o mesmo rótulo — é o que junta o grupo', () {
      expect(
        rotulo(DateTime.utc(2026, 9, 4, 11)), // 08h do dia 4
        rotulo(DateTime.utc(2026, 9, 5, 1)), // 22h do dia 4
      );
    });

    test('o ano só aparece quando não é o corrente', () {
      expect(rotulo(DateTime.utc(2026, 9, 4, 15)), '4 de setembro');
      expect(rotulo(DateTime.utc(2025, 12, 30, 15)), '30 de dezembro de 2025');
    });
  });

  group('recorte', () {
    test('a busca não conta como filtro ativo — ela tem campo próprio', () {
      const recorte = DocumentQuery(search: 'shopping');
      expect(recorte.activeCount, 0);
    });

    test('tipo e período contam', () {
      final recorte = DocumentQuery(
        filter: DocumentFilter.rvt,
        from: DateTime(2026, 9, 1),
        to: DateTime(2026, 9, 30),
      );
      expect(recorte.activeCount, 2);
    });

    test('limpar a busca não leva o período junto', () {
      final recorte = DocumentQuery(
        search: 'shopping',
        from: DateTime(2026, 9, 1),
      ).copyWith(clearSearch: true);
      expect(recorte.search, isNull);
      expect(recorte.from, DateTime(2026, 9, 1));
    });
  });

  group('junção de páginas', () {
    test('a mesma página duas vezes não duplica', () {
      final primeira = [documento(id: 'a1'), documento(id: 'a2')];
      expect(mergeDocuments(primeira, primeira).length, 2);
    });

    test('a ordem do servidor é preservada', () {
      final juntas = mergeDocuments(
        [documento(id: 'a1')],
        [documento(id: 'a2'), documento(id: 'a3')],
      );
      expect(juntas.map((d) => d.artifactId), ['a1', 'a2', 'a3']);
    });
  });
}
