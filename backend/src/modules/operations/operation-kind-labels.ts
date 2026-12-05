import type { OperationKind } from '../../contracts/literals';

/**
 * O tipo do atendimento, em português — o que o técnico e o cliente leem.
 *
 * `OperationKind` é `string` para o compilador (o `literal` do contrato não
 * preserva os valores), então um tipo novo **não** quebra a compilação aqui:
 * acrescente o rótulo junto com o valor.
 */
export const OPERATION_KIND_LABELS: Readonly<Record<OperationKind, string>> = {
  INSTALLATION: 'Instalação',
  UNINSTALLATION: 'Desinstalação',
  MAINTENANCE: 'Manutenção',
  INSPECTION: 'Inspeção',
  DELIVERY: 'Entrega',
  OTHER: 'Outro',
};

export const operationKindLabel = (kind: string): string =>
  OPERATION_KIND_LABELS[kind] ?? kind;
