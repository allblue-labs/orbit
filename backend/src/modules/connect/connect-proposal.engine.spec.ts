import {
  evaluateProposal,
  proposalContentHash,
} from './connect-proposal.engine';
import type { StructuredProposalV1 } from './connect-proposal.contracts';

const now = new Date('2026-12-21T12:00:00.000Z');
const base: StructuredProposalV1 = {
  kind: 'SERVICE_QUOTE',
  title: 'Higienização de 2 splits',
  items: [
    {
      kind: 'SERVICE',
      description: 'Higienização',
      quantity: 2,
      unitPrice: '180.00',
    },
  ],
  validUntil: '2026-12-28T12:00:00.000Z',
};

describe('motor de propostas (CN-05)', () => {
  it('calcula linha, subtotal, taxa, desconto e total em centavos exatos', () => {
    const result = evaluateProposal(
      {
        ...base,
        items: [
          // 1,5 × 10,05 = 15,075 → 15,08 (meio para cima)
          {
            kind: 'MATERIAL',
            description: 'Gás',
            quantity: '1.5',
            unitPrice: '10.05',
          },
          // 0,333 × 0,15 = 0,04995 → 0,05
          {
            kind: 'MATERIAL',
            description: 'Fita',
            quantity: '0,333',
            unitPrice: '0.15',
          },
          {
            kind: 'SERVICE',
            description: 'Instalação',
            quantity: 1,
            unitPrice: 450,
            discount: '50.00',
          },
          {
            kind: 'FEE',
            description: 'Deslocamento',
            quantity: 1,
            unitPrice: '35.00',
          },
        ],
        discount: '15.13',
      },
      undefined,
      now,
    );
    expect(result.valid).toBe(true);
    expect(result.sendable).toBe(true);
    expect(result.proposal.items.map((item) => item.total)).toEqual([
      '15.08',
      '0.05',
      '400.00',
      '35.00',
    ]);
    expect(result.proposal.items[1]!.quantity).toBe('0.333');
    expect(result.proposal.totals).toEqual({
      subtotal: '415.13',
      feesTotal: '35.00',
      discount: '15.13',
      total: '435.00',
    });
  });

  it('não arredonda o que o autor digitou: aponta a precisão', () => {
    const result = evaluateProposal(
      {
        ...base,
        items: [
          {
            kind: 'SERVICE',
            description: 'x',
            quantity: '1.2345',
            unitPrice: '9.999',
          },
        ],
      },
      undefined,
      now,
    );
    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => [issue.field, issue.code])).toEqual(
      expect.arrayContaining([
        ['items.0.quantity', 'PRECISION'],
        ['items.0.unitPrice', 'PRECISION'],
      ]),
    );
  });

  it('desconto maior que o valor e total acima do teto são recusados', () => {
    const over = evaluateProposal(
      { ...base, discount: '360.01' },
      undefined,
      now,
    );
    expect(over.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'discount', code: 'OUT_OF_RANGE' }),
      ]),
    );
    const huge = evaluateProposal(
      {
        ...base,
        items: [
          {
            kind: 'SERVICE',
            description: 'x',
            quantity: 99999,
            unitPrice: '999999.99',
          },
        ],
      },
      undefined,
      now,
    );
    expect(huge.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'total', code: 'OUT_OF_RANGE' }),
      ]),
    );
  });

  it('rascunho incompleto é válido, mas não pode ser enviado', () => {
    const result = evaluateProposal(
      { kind: 'SERVICE_QUOTE', title: 'Rascunho', items: [] },
      undefined,
      now,
    );
    expect(result.valid).toBe(true);
    expect(result.sendable).toBe(false);
    expect(result.sendIssues.map((issue) => issue.field)).toEqual(
      expect.arrayContaining(['items', 'validUntil']),
    );
  });

  it('validade curta demais impede o envio; longa demais é inválida', () => {
    const short = evaluateProposal(
      { ...base, validUntil: '2026-12-21T20:00:00.000Z' },
      undefined,
      now,
    );
    expect(short.sendable).toBe(false);
    const long = evaluateProposal(
      { ...base, validUntil: '2027-06-01T00:00:00.000Z' },
      undefined,
      now,
    );
    expect(long.valid).toBe(false);
  });

  it('visita técnica pode ser gratuita; orçamento de serviço não', () => {
    const free = {
      ...base,
      items: [
        {
          kind: 'VISIT' as const,
          description: 'Visita',
          quantity: 1,
          unitPrice: 0,
        },
      ],
    };
    expect(
      evaluateProposal({ ...free, kind: 'TECHNICAL_VISIT' }, undefined, now)
        .sendable,
    ).toBe(true);
    expect(evaluateProposal(free, undefined, now).sendable).toBe(false);
  });

  it('remove caracteres invisíveis e normaliza a unidade', () => {
    const result = evaluateProposal(
      {
        ...base,
        title: '  Orçamento\u200b  ',
        items: [
          {
            kind: 'SERVICE',
            description: 'Item\u0007',
            unit: 'h',
            quantity: 1,
            unitPrice: 1,
          },
        ],
      },
      undefined,
      now,
    );
    expect(result.proposal.title).toBe('Orçamento');
    expect(result.proposal.items[0]).toMatchObject({
      description: 'Item',
      unit: 'H',
    });
  });

  it('hash do conteúdo é determinístico e muda com qualquer valor', () => {
    const a = evaluateProposal(base, undefined, now).proposal;
    const b = evaluateProposal({ ...base }, undefined, now).proposal;
    const context = { recipientId: 'r', version: 1 };
    expect(proposalContentHash(a, context)).toBe(
      proposalContentHash(b, context),
    );
    const c = evaluateProposal(
      {
        ...base,
        items: [{ ...base.items[0]!, unitPrice: '180.01' }],
      },
      undefined,
      now,
    ).proposal;
    expect(proposalContentHash(c, context)).not.toBe(
      proposalContentHash(a, context),
    );
    expect(proposalContentHash(a, { ...context, version: 2 })).not.toBe(
      proposalContentHash(a, context),
    );
  });
});
