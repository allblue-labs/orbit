/// O texto que acompanha o relatório quando ele é compartilhado.
///
/// A folha do sistema leva o PDF **e** este texto: no WhatsApp ele chega como
/// legenda do arquivo, no e-mail como corpo. É o mesmo texto de conclusão do
/// painel web (`whatsapp-message.ts`), para o cliente receber a mesma
/// mensagem venha ela do escritório ou do campo.
library;

import 'package:intl/intl.dart';

final _quando = DateFormat("EEEE, dd/MM/y 'às' HH:mm", 'pt_BR');

String? _linha(String rotulo, String? valor) {
  final texto = valor?.trim();
  return texto == null || texto.isEmpty ? null : '*$rotulo:* $texto';
}

String _saudacao(String? cliente, String? empresa) {
  final nome = cliente?.trim();
  final de = empresa?.trim();
  return [
    nome == null || nome.isEmpty ? 'Olá! Tudo bem?' : 'Olá, $nome! Tudo bem?',
    if (de != null && de.isNotEmpty) 'Aqui é da *$de*.',
  ].join(' ');
}

/// Atendimento concluído, com o relatório em anexo.
String completedShareCaption({
  String? organizationName,
  String? customerName,
  required String title,
  String? kindLabel,
  String? reference,
  DateTime? completedAt,
  String? technicianName,
  List<String> assets = const [],
}) {
  final detalhes = [
    _linha('Serviço', title),
    _linha('Tipo', kindLabel),
    _linha('Ordem de serviço', reference),
    _linha(
      'Concluído em',
      completedAt == null ? null : _quando.format(completedAt.toLocal()),
    ),
    _linha('Técnico', technicianName),
    _linha('Equipamentos', assets.isEmpty ? null : assets.join(', ')),
  ].whereType<String>();
  return [
    _saudacao(customerName, organizationName),
    'Seu atendimento foi concluído:',
    detalhes.join('\n'),
    'Segue em anexo o relatório do atendimento (PDF).',
    'Obrigado pela confiança! Qualquer dúvida, é só responder esta mensagem.',
  ].join('\n\n');
}

/// Um documento qualquer da lista, com o pouco que ela sabe dele.
String documentShareCaption({
  String? organizationName,
  String? customerName,
  required String label,
}) => [
  _saudacao(customerName, organizationName),
  'Segue em anexo: *${label.trim()}* (PDF).',
  'Qualquer dúvida, é só responder esta mensagem.',
].join('\n\n');
