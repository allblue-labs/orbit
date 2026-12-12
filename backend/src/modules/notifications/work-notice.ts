/** O que aconteceu com o trabalho de um aviso `WORK_ASSIGNED`.
 *
 * Todos usam o mesmo tipo de aviso — é a preferência "trabalho atribuído" que o
 * técnico liga ou desliga no app. Ausente é `ASSIGNED`: os avisos anteriores a
 * este campo continuam válidos. */
export type WorkNoticeChange =
  'ASSIGNED' | 'UPDATED' | 'CANCELLED' | 'UNASSIGNED';

export const WORK_NOTICE_CHANGES: readonly WorkNoticeChange[] = [
  'ASSIGNED',
  'UPDATED',
  'CANCELLED',
  'UNASSIGNED',
];

export function isWorkNoticeChange(value: unknown): value is WorkNoticeChange {
  return WORK_NOTICE_CHANGES.includes(value as WorkNoticeChange);
}

/** Cancelado ou retirado: o técnico não tem mais acesso ao trabalho, então o
 * aviso não reconfere a atribuição nem abre o item — leva à caixa de avisos. */
export function workNoticeWithdrawn(change: unknown): boolean {
  return change === 'CANCELLED' || change === 'UNASSIGNED';
}
