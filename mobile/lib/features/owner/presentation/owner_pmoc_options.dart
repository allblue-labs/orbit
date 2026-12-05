/// Opções prontas dos formulários do PMOC.
///
/// O servidor guarda texto nesses campos, mas quase sempre a resposta é uma
/// entre poucas conhecidas. O formulário oferece a lista e só abre texto livre
/// para o que ficar de fora. A Web (`pmoc-form-options.ts`) usa as mesmas
/// frases: um plano editado em um lado aparece marcado do mesmo jeito no outro.
library;

import '../data/owner_repository.dart';

/// Uso do ambiente climatizado — vai para `environments[].activity`.
const pmocEnvironmentActivities = [
  'Escritório',
  'Recepção ou atendimento ao público',
  'Sala de reunião',
  'Consultório ou sala de exame',
  'Sala de aula ou treinamento',
  'Loja ou área de vendas',
  'Restaurante ou refeitório',
  'Cozinha',
  'Academia',
  'Auditório',
  'Quarto ou dormitório',
  'Laboratório',
  'Sala de servidores ou equipamentos',
  'Depósito ou almoxarifado',
];

/// Valor do seletor de uso quando a resposta não está na lista.
const pmocOtherActivity = '__other__';

/// Tipos de serviço do plano — vão para `serviceTypes`, um por item.
const pmocServiceTypes = [
  'Manutenção preventiva',
  'Limpeza e higienização dos equipamentos',
  'Limpeza ou troca de filtros',
  'Inspeção e limpeza de dutos',
  'Avaliação da qualidade do ar interior',
  'Manutenção corretiva',
];

/// Orientações para falha e emergência — vão para `emergencyProcedures`, uma
/// por linha.
const pmocEmergencyGuidance = [
  'Em caso de falha, desligue o equipamento e chame a equipe de manutenção.',
  'Se houver vazamento de água ou de gás refrigerante, desligue o equipamento, afaste as pessoas e areje o local.',
  'Se houver cheiro de queimado ou fumaça, desligue o disjuntor do equipamento e acione a brigada ou os bombeiros.',
  'Com o sistema parado, abra portas e janelas para renovar o ar do ambiente.',
  'Não religue o equipamento antes da liberação da equipe técnica.',
];

/// Texto de várias linhas → itens; linhas vazias somem.
List<String> pmocLines(String? text) => (text ?? '')
    .split(RegExp(r'\r?\n'))
    .map((line) => line.trim())
    .where((line) => line.isNotEmpty)
    .toList();

/// Separa valores guardados entre opções conhecidas (na ordem da lista) e o
/// resto (na ordem guardada).
({List<String> known, List<String> other}) pmocSplitKnown(
  List<String> options,
  Iterable<String> values,
) {
  final clean = values.map((value) => value.trim()).where((v) => v.isNotEmpty);
  return (
    known: options.where(clean.contains).toList(),
    other: clean.where((value) => !options.contains(value)).toList(),
  );
}

/// Opções como linhas do seletor múltiplo (`id` e `name` iguais ao texto).
List<OwnerRow> pmocOptionRows(Iterable<String> options) => [
  for (final option in options) {'id': option, 'name': option},
];

/// Linhas escolhidas no seletor → textos, na ordem da lista de opções.
List<String> pmocChosen(List<String> options, Object? rows) {
  final chosen = ownerRows(rows)
      .map((row) => row['id'])
      .whereType<String>()
      .toSet();
  return options.where(chosen.contains).toList();
}

/// Marcadas + texto livre → uma lista sem repetição.
List<String> pmocMerge(List<String> chosen, String? other) =>
    {...chosen, ...pmocLines(other)}.toList();

/// Uso gravado → escolha do seletor e texto de "Outro uso".
({String choice, String? other}) pmocActivityDraft(String? activity) {
  final text = activity?.trim() ?? '';
  if (text.isEmpty) return (choice: '', other: null);
  return pmocEnvironmentActivities.contains(text)
      ? (choice: text, other: null)
      : (choice: pmocOtherActivity, other: text);
}
