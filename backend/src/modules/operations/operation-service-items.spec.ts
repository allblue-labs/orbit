import { Prisma } from '@prisma/client';
import {
  buildServiceItems,
  serviceItemTotal,
  type ServiceCatalogEntry,
} from './operation-service-items';

const UNIDADE = 'unit-1';
const limpeza: ServiceCatalogEntry = {
  id: 'srv-limpeza',
  name: 'Limpeza de split',
  unit: 'UN',
  salePrice: new Prisma.Decimal('150.00'),
  kind: 'SERVICE',
  status: 'ACTIVE',
  businessUnitId: null,
};
const catalogo = (...itens: ServiceCatalogEntry[]) =>
  new Map(itens.map((item) => [item.id, item]));

describe('itens dos serviços da OS', () => {
  it('do catálogo: copia nome, unidade e preço; soma quantidade × preço', () => {
    const { rows, total } = buildServiceItems(
      [{ slot: 'PRIMARY', catalogItemId: limpeza.id, quantity: 2 }],
      {
        catalog: catalogo(limpeza),
        existing: [],
        hasSecondary: false,
        businessUnitId: UNIDADE,
      },
    );
    expect(rows).toEqual([
      expect.objectContaining({
        serviceSlot: 'PRIMARY',
        catalogItemId: limpeza.id,
        description: 'Limpeza de split',
        unit: 'UN',
        position: 0,
      }),
    ]);
    expect(rows[0]!.unitPrice.toFixed(2)).toBe('150.00');
    expect(total.toFixed(2)).toBe('300.00');
  });

  it('preço negociado vale sobre o do catálogo; avulso entra com o seu', () => {
    const { rows, total } = buildServiceItems(
      [
        {
          slot: 'PRIMARY',
          catalogItemId: limpeza.id,
          quantity: 1,
          unitPrice: 120,
        },
        {
          slot: 'SECONDARY',
          description: '  Troca de capacitor ',
          quantity: 1.5,
          unitPrice: 33.33,
        },
      ],
      {
        catalog: catalogo(limpeza),
        existing: [],
        hasSecondary: true,
        businessUnitId: UNIDADE,
      },
    );
    expect(rows[1]).toMatchObject({
      serviceSlot: 'SECONDARY',
      catalogItemId: null,
      description: 'Troca de capacitor',
      position: 0,
    });
    // 120 + round(1.5 × 33.33 = 49.995) = 120 + 50.00
    expect(total.toFixed(2)).toBe('170.00');
  });

  it('recusa item no secundário quando a OS não tem secundário', () => {
    expect(() =>
      buildServiceItems(
        [{ slot: 'SECONDARY', description: 'X', quantity: 1, unitPrice: 1 }],
        {
          catalog: catalogo(),
          existing: [],
          hasSecondary: false,
          businessUnitId: UNIDADE,
        },
      ),
    ).toThrow('serviço secundário');
  });

  it('recusa produto, item inativo ou de outra unidade — a não ser que a OS já o tivesse', () => {
    const opcoes = (item: ServiceCatalogEntry) => ({
      catalog: catalogo(item),
      existing: [],
      hasSecondary: false,
      businessUnitId: UNIDADE,
    });
    const pedido = [
      { slot: 'PRIMARY' as const, catalogItemId: limpeza.id, quantity: 1 },
    ];
    for (const invalido of [
      { ...limpeza, kind: 'PRODUCT' },
      { ...limpeza, status: 'INACTIVE' },
      { ...limpeza, businessUnitId: 'outra' },
    ])
      expect(() => buildServiceItems(pedido, opcoes(invalido))).toThrow(
        'catálogo',
      );

    const { rows } = buildServiceItems(pedido, {
      ...opcoes({ ...limpeza, status: 'INACTIVE' }),
      existing: [
        {
          catalogItemId: limpeza.id,
          description: 'Limpeza (nome antigo)',
          unit: 'UN',
          unitPrice: new Prisma.Decimal('140'),
        },
      ],
    });
    expect(rows[0]).toMatchObject({ description: 'Limpeza (nome antigo)' });
    expect(rows[0]!.unitPrice.toFixed(2)).toBe('140.00');
  });

  it('avulso exige descrição e valor; catálogo sem preço exige valor', () => {
    const opcoes = {
      catalog: catalogo({ ...limpeza, salePrice: null }),
      existing: [],
      hasSecondary: false,
      businessUnitId: UNIDADE,
    };
    expect(() =>
      buildServiceItems(
        [{ slot: 'PRIMARY', description: ' ', quantity: 1, unitPrice: 1 }],
        opcoes,
      ),
    ).toThrow('Descreva');
    expect(() =>
      buildServiceItems(
        [{ slot: 'PRIMARY', description: 'Visita', quantity: 1 }],
        opcoes,
      ),
    ).toThrow('valor');
    expect(() =>
      buildServiceItems(
        [{ slot: 'PRIMARY', catalogItemId: limpeza.id, quantity: 1 }],
        opcoes,
      ),
    ).toThrow('preço de venda');
  });

  it('total da linha em centavos', () => {
    expect(serviceItemTotal({ quantity: '3', unitPrice: '10.005' })).toBe(
      '30.02',
    );
  });
});
