import type { Prisma } from '@prisma/client';
import { ValidationException } from '../../exceptions';
import { checklistDefaults } from './checklist-defaults';

/** O modelo, como a execução precisa dele. */
export interface ChecklistTemplateSource {
  id: string;
  key: string;
  name: string;
  version: number;
  items: Prisma.JsonValue;
}

/**
 * O que uma execução nova grava: o snapshot (itens do modelo + extras), as
 * respostas iniciais e o progresso.
 *
 * Mora fora do serviço porque o atendimento avulso também abre checklist, na
 * mesma transação em que cria a OS, e as duas portas precisam montar o mesmo
 * snapshot.
 */
export function checklistExecutionSeed(
  template: ChecklistTemplateSource,
  additionalItems: readonly unknown[] = [],
) {
  const items = [
    ...((Array.isArray(template.items)
      ? template.items
      : []) as Prisma.InputJsonValue[]),
    ...(additionalItems as Prisma.InputJsonValue[]),
  ];
  const keys = items.map((item) =>
    String((item as { key: string }).key)
      .trim()
      .toLowerCase(),
  );
  if (new Set(keys).size !== keys.length)
    throw new ValidationException(
      'Os itens adicionais não podem repetir uma chave do checklist.',
    );
  const answers = checklistDefaults(items);
  return {
    templateId: template.id,
    templateVersion: template.version,
    /**
     * O snapshot é o que a execução responde — e o que o documento cita.
     *
     * Os itens extras entram aqui, ao lado dos herdados, e o modelo do
     * dono da organização segue intacto: um atendimento que pediu uma
     * verificação a mais não reescreve o padrão dos próximos.
     */
    templateSnapshot: {
      key: template.key,
      name: template.name,
      version: template.version,
      items,
      ...(additionalItems.length
        ? {
            additionalItemKeys: items
              .slice(-additionalItems.length)
              .map((item) => (item as { key: string }).key),
          }
        : {}),
    },
    answers,
    progress: items.length
      ? Math.round((Object.keys(answers).length / items.length) * 100)
      : 100,
  };
}
