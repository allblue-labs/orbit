import { Prisma } from '@prisma/client';
import { ValidationException } from '../../exceptions';
import type {
  OperationServiceItemDto,
  OperationServiceSlot,
} from './dto/operation.dto';

/** O serviço do catálogo, como a OS precisa dele para virar item. */
export interface ServiceCatalogEntry {
  id: string;
  name: string;
  unit: string;
  salePrice: Prisma.Decimal | null;
  kind: string;
  status: string;
  businessUnitId: string | null;
}

/** Um item que a OS já tem — o que já foi combinado continua valendo. */
export interface ExistingServiceItem {
  catalogItemId: string | null;
  description: string;
  unit: string;
  unitPrice: Prisma.Decimal;
}

export interface ServiceItemRow {
  serviceSlot: OperationServiceSlot;
  catalogItemId: string | null;
  description: string;
  unit: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  position: number;
}

/**
 * Transforma o que o formulário mandou nas linhas que a OS grava, e soma.
 *
 * Serviço do catálogo: descrição e unidade são copiadas do cadastro; o preço
 * também, quando não vem um negociado. Só entra serviço (`SERVICE`) ativo e
 * da unidade da OS (ou de todas as unidades). Um item que a OS **já tinha**
 * continua aceito mesmo que o cadastro tenha sido desativado depois: editar o
 * título da OS não pode obrigar a refazer o que já foi combinado.
 *
 * Avulso: descrição e preço são obrigatórios.
 *
 * O total é arredondado a centavos linha a linha — é o que o documento mostra
 * em cada linha, e a soma precisa bater com elas.
 */
export function buildServiceItems(
  input: readonly OperationServiceItemDto[],
  options: {
    catalog: ReadonlyMap<string, ServiceCatalogEntry>;
    existing: readonly ExistingServiceItem[];
    hasSecondary: boolean;
    businessUnitId: string;
  },
): { rows: ServiceItemRow[]; total: Prisma.Decimal } {
  const jaTinha = new Map(
    options.existing
      .filter((item) => item.catalogItemId)
      .map((item) => [item.catalogItemId!, item]),
  );
  const posicoes: Record<OperationServiceSlot, number> = {
    PRIMARY: 0,
    SECONDARY: 0,
  };
  let total = new Prisma.Decimal(0);
  const rows = input.map((item): ServiceItemRow => {
    if (item.slot === 'SECONDARY' && !options.hasSecondary)
      throw new ValidationException(
        'Adicione o serviço secundário antes de incluir itens nele.',
      );
    const quantity = new Prisma.Decimal(item.quantity);
    let row: Omit<ServiceItemRow, 'position' | 'serviceSlot' | 'quantity'>;
    if (item.catalogItemId) {
      const cadastro = options.catalog.get(item.catalogItemId);
      const anterior = jaTinha.get(item.catalogItemId);
      const valido =
        cadastro &&
        cadastro.kind === 'SERVICE' &&
        cadastro.status === 'ACTIVE' &&
        (!cadastro.businessUnitId ||
          cadastro.businessUnitId === options.businessUnitId);
      if (!valido && !anterior)
        throw new ValidationException(
          'Um dos serviços escolhidos não está disponível no catálogo desta unidade.',
        );
      const preco =
        item.unitPrice ??
        (valido ? cadastro.salePrice : null) ??
        anterior?.unitPrice ??
        null;
      if (preco === null)
        throw new ValidationException(
          'Informe o valor do serviço: ele não tem preço de venda no catálogo.',
        );
      row = {
        catalogItemId: item.catalogItemId,
        description: (valido ? cadastro.name : anterior!.description).trim(),
        unit: valido ? cadastro.unit : anterior!.unit,
        unitPrice: new Prisma.Decimal(preco),
      };
    } else {
      const descricao = item.description?.trim();
      if (!descricao)
        throw new ValidationException('Descreva o serviço avulso.');
      if (item.unitPrice === undefined)
        throw new ValidationException('Informe o valor do serviço avulso.');
      row = {
        catalogItemId: null,
        description: descricao,
        unit: 'UN',
        unitPrice: new Prisma.Decimal(item.unitPrice),
      };
    }
    total = total.add(
      quantity
        .mul(row.unitPrice)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    );
    return {
      ...row,
      serviceSlot: item.slot,
      quantity,
      position: posicoes[item.slot]++,
    };
  });
  if (total.greaterThan('999999999999.99'))
    throw new ValidationException(
      'O total dos serviços passa do valor máximo de uma OS.',
    );
  return { rows, total };
}

/** O valor de uma linha, como o documento e a tela mostram. */
export function serviceItemTotal(item: {
  quantity: { toString(): string };
  unitPrice: { toString(): string };
}): string {
  return new Prisma.Decimal(item.quantity.toString())
    .mul(item.unitPrice.toString())
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    .toFixed(2);
}
