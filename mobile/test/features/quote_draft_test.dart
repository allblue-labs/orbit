/// O rascunho de orçamento, antes de virar orçamento.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/features/customers/data/customer_write_repository.dart';

void main() {
  test('o total de uma linha é quantidade vezes preço', () {
    const linha = QuoteLine(
      description: 'Compressor scroll 5TR',
      quantity: 2,
      unitPrice: 1850.50,
    );
    expect(linha.total, 3701.0);
  });

  test('quantidade fracionária não perde centavo no total', () {
    /// Hora técnica é cobrada em fração. Arredondar a quantidade antes de
    /// multiplicar mudaria o valor do orçamento.
    const linha = QuoteLine(
      description: 'Hora técnica',
      quantity: 1.5,
      unitPrice: 220,
    );
    expect(linha.total, 330.0);
  });

  test('preço zero é válido; é uma cortesia, não um erro', () {
    const linha = QuoteLine(
      description: 'Visita de diagnóstico',
      quantity: 1,
      unitPrice: 0,
    );
    expect(linha.total, 0);
  });

  test('arredonda meio centavo por linha antes de somar, como o backend', () {
    const line = QuoteLine(
      description: 'Serviço fracionado',
      quantity: 0.29,
      unitPrice: 0.50,
    );
    expect(line.total, 0.15);
    expect(QuoteLine.subtotal([line, line]), 0.30);
  });
}
