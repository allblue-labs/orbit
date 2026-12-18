/// CPF e CNPJ: dígitos, validação e exibição.
///
/// A mesma regra do servidor (`backend/src/utils/brazilian-document.ts`):
/// validar aqui só adianta o aviso — quem decide continua sendo o servidor.
library;

String documentDigits(String value) => value.replaceAll(RegExp(r'\D'), '');

bool isValidCpf(String value) {
  final cpf = documentDigits(value);
  if (cpf.length != 11 || RegExp(r'^(\d)\1+$').hasMatch(cpf)) return false;
  int check(int length) {
    var sum = 0;
    for (var index = 0; index < length; index++) {
      sum += int.parse(cpf[index]) * (length + 1 - index);
    }
    final result = (sum * 10) % 11;
    return result == 10 ? 0 : result;
  }

  return check(9) == int.parse(cpf[9]) && check(10) == int.parse(cpf[10]);
}

bool isValidCnpj(String value) {
  final cnpj = documentDigits(value);
  if (cnpj.length != 14 || RegExp(r'^(\d)\1+$').hasMatch(cnpj)) return false;
  int calculate(int length) {
    final weights = length == 12
        ? const [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : const [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    var sum = 0;
    for (var index = 0; index < length; index++) {
      sum += int.parse(cnpj[index]) * weights[index];
    }
    final remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  }

  return calculate(12) == int.parse(cnpj[12]) &&
      calculate(13) == int.parse(cnpj[13]);
}

/// `12345678000190` → `12.345.678/0001-90`; `12345678909` → `123.456.789-09`.
///
/// O que não tem 11 nem 14 dígitos volta como veio: um documento estrangeiro
/// ou incompleto não ganha uma pontuação inventada.
String formatBrazilianDocument(String? value) {
  if (value == null) return '';
  final d = documentDigits(value);
  if (d.length == 11) {
    return '${d.substring(0, 3)}.${d.substring(3, 6)}.${d.substring(6, 9)}'
        '-${d.substring(9)}';
  }
  if (d.length == 14) {
    return '${d.substring(0, 2)}.${d.substring(2, 5)}.${d.substring(5, 8)}'
        '/${d.substring(8, 12)}-${d.substring(12)}';
  }
  return value.trim();
}
