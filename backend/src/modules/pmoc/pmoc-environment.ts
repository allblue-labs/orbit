/**
 * Identidade estável dos ambientes climatizados de um plano.
 *
 * Os ambientes (Anexo I da Portaria GM/MS nº 3.523/1998, item 4) vivem no JSON
 * `technicalDocumentation.environments`. Sem um `id`, nenhum outro registro —
 * uma medição de qualidade do ar, por exemplo — consegue apontar para um
 * ambiente: o índice muda quando alguém reordena, e o nome muda quando alguém
 * corrige um erro de digitação.
 *
 * O servidor é a autoridade do `id`. O cliente pode reenviá-lo (Web e Flutter
 * reenviam), mas não precisa: um ambiente sem `id` que tenha o mesmo nome de um
 * ambiente anterior herda o `id` dele, para que uma edição feita por um cliente
 * antigo não desligue as medições já registradas. `id` desconhecido é tratado
 * como ambiente novo — o cliente não cria identidade.
 */
import { randomUUID } from 'node:crypto';
import type { PmocTechnicalDocumentation } from './pmoc.read-models';

type Environment = NonNullable<
  PmocTechnicalDocumentation['environments']
>[number];

const chave = (nome: string) => nome.trim().toLocaleLowerCase('pt-BR');

export function withEnvironmentIds(
  incoming: PmocTechnicalDocumentation | undefined,
  previous: unknown,
  newId: () => string = randomUUID,
): PmocTechnicalDocumentation | undefined {
  if (!incoming?.environments) return incoming;

  const anteriores = previousEnvironments(previous);
  const porId = new Map(anteriores.map((item) => [item.id, item]));
  const usados = new Set<string>();

  const environments = incoming.environments.map((item): Environment => {
    const candidato =
      typeof item.id === 'string' && porId.has(item.id) && !usados.has(item.id)
        ? item.id
        : anteriores.find(
            (anterior) =>
              !usados.has(anterior.id) &&
              chave(anterior.name) === chave(item.name),
          )?.id;
    const id = candidato ?? newId();
    usados.add(id);
    return { ...item, id };
  });

  return { ...incoming, environments };
}

/** Os ambientes já gravados que têm `id` — os únicos que podem ser herdados. */
export function previousEnvironments(
  documentation: unknown,
): { id: string; name: string }[] {
  if (!documentation || typeof documentation !== 'object') return [];
  const lista = (documentation as { environments?: unknown }).environments;
  if (!Array.isArray(lista)) return [];
  return lista.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const { id, name } = item as { id?: unknown; name?: unknown };
    return typeof id === 'string' && typeof name === 'string'
      ? [{ id, name }]
      : [];
  });
}
