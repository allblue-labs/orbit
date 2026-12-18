/// Escrita do cadastro de clientes. Orçamentos usam o fluxo comercial de campo.
library;

import '../../../core/network/orbit_api_client.dart';

class CustomerWriteRepository {
  const CustomerWriteRepository({required OrbitApiClient client})
    : _client = client;

  final OrbitApiClient _client;

  /// Cadastra os dados básicos e inclui o endereço somente quando escolhido.
  Future<String> createCustomer({
    required String type,
    required String legalName,
    String? tradeName,
    String? email,
    String? phone,
    String? documentNumber,
    String? notes,
    Map<String, String>? address,
  }) async {
    final documento = documentNumber?.replaceAll(RegExp(r'\D'), '') ?? '';
    final data = await _client.post<Map<String, dynamic>>(
      '/customers',
      body: {
        'type': type,
        'legalName': legalName.trim(),
        if (tradeName != null && tradeName.trim().isNotEmpty)
          'tradeName': tradeName.trim(),
        if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
        if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
        if (documento.isNotEmpty) ...{
          'documentType': documento.length == 11 ? 'CPF' : 'CNPJ',
          'documentNumber': documento,
        },
        if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
        if (address != null && address.isNotEmpty) 'address': address,
      },
    );
    return data['id'] as String? ?? '';
  }
}

/// Uma linha do orçamento.
class QuoteLine {
  const QuoteLine({
    required this.description,
    required this.quantity,
    required this.unitPrice,
    this.unit,
    this.catalogItemId,
  });

  final String description;
  final double quantity;
  final double unitPrice;
  final String? unit;
  final String? catalogItemId;

  // O backend arredonda cada linha antes da soma. Calcule em milésimos de
  // unidade e centavos para que um meio centavo não se perca no double.
  BigInt get _totalCents {
    final quantityMillis = BigInt.from((quantity * 1000).round());
    final priceCents = BigInt.from((unitPrice * 100).round());
    return (quantityMillis * priceCents + BigInt.from(500)) ~/
        BigInt.from(1000);
  }

  double get total => _totalCents.toDouble() / 100;

  static double subtotal(Iterable<QuoteLine> lines) =>
      lines
          .fold(BigInt.zero, (sum, line) => sum + line._totalCents)
          .toDouble() /
      100;
}
