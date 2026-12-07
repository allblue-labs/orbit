import {
  pmocProcedure,
  pmocProcedureFields,
  pmocProcedureOutcome,
  pmocProcedureResults,
  validatePmocProcedureResults,
} from './pmoc-procedure';

/* O modelo de checklist como está cadastrado em staging. */
const units = [
  {
    unit: {
      name: 'Split Hi-Wall',
      checklistTemplate: {
        items: [
          {
            key: 'filtro',
            type: 'BOOLEAN',
            label: 'Limpeza do filtro',
            required: true,
          },
          {
            key: 'tensao',
            type: 'NUMBER',
            label: 'Tensão de alimentação (V)',
            required: false,
          },
          {
            key: 'corrente',
            type: 'NUMBER',
            label: 'Corrente (A)',
            required: true,
          },
          {
            key: 'vazamento',
            type: 'SELECT',
            label: 'Sinais de vazamento de fluido refrigerante',
            options: ['Nenhum', 'Suspeita', 'Confirmado'],
            required: true,
          },
          {
            key: 'obs',
            type: 'TEXT',
            label: 'Condição do gabinete',
            required: true,
          },
          {
            key: 'vazio',
            type: 'SELECT',
            label: 'Seleção sem opções',
            options: [],
          },
        ],
      },
    },
  },
];

describe('roteiro do PMOC com itens tipados', () => {
  /* O snapshot congela só os rótulos, como em produção. */
  const procedure = pmocProcedure(null, units);
  const fields = pmocProcedureFields(procedure, { units });

  it('recupera o tipo de cada item pelo grupo e rótulo', () => {
    expect(fields).toEqual({
      '0:0': { type: 'CHECK', required: true },
      '0:1': { type: 'NUMBER', required: false },
      '0:2': { type: 'NUMBER', required: true },
      '0:3': {
        type: 'SELECT',
        options: ['Nenhum', 'Suspeita', 'Confirmado'],
        required: true,
      },
      '0:4': { type: 'TEXT', required: true },
      /* Seleção sem opções não tem como ser respondida: vira de marcar. */
      '0:5': { type: 'CHECK', required: true },
    });
    /* Roteiro livre do plano, sem modelo: tudo de marcar, como sempre. */
    expect(
      pmocProcedureFields(pmocProcedure({ Geral: ['Limpar dreno'] }), {
        planProcedure: { Geral: ['Limpar dreno'] },
      }),
    ).toEqual({ '0:0': { type: 'CHECK', required: true } });
  });

  it('exige medição, texto e opção válidos; o opcional pode ficar em branco', () => {
    const results = validatePmocProcedureResults(
      procedure,
      {
        '0:0': { status: 'PERFORMED' },
        '0:2': { status: 'PERFORMED', value: '12,5' },
        '0:3': { status: 'PERFORMED', value: 'Nenhum' },
        '0:4': { status: 'PERFORMED', value: '  Sem corrosão ' },
        '0:5': { status: 'NOT_APPLICABLE', reason: 'Sem o item' },
      },
      fields,
    );
    expect(results).toEqual({
      '0:0': { status: 'PERFORMED' },
      '0:2': { status: 'PERFORMED', value: 12.5 },
      '0:3': { status: 'PERFORMED', value: 'Nenhum' },
      '0:4': { status: 'PERFORMED', value: 'Sem corrosão' },
      '0:5': { status: 'NOT_APPLICABLE', reason: 'Sem o item' },
    });

    const base = {
      '0:0': { status: 'PERFORMED' },
      '0:2': { status: 'PERFORMED', value: 220 },
      '0:3': { status: 'PERFORMED', value: 'Nenhum' },
      '0:4': { status: 'PERFORMED', value: 'Ok' },
      '0:5': { status: 'PERFORMED' },
    };
    for (const broken of [
      { '0:2': { status: 'PERFORMED' } },
      { '0:2': { status: 'PERFORMED', value: 'abc' } },
      { '0:3': { status: 'PERFORMED', value: 'Talvez' } },
      { '0:4': { status: 'PERFORMED', value: '   ' } },
      { '0:2': { status: 'NOT_PERFORMED' } },
      { '0:2': undefined },
    ])
      expect(() =>
        validatePmocProcedureResults(procedure, { ...base, ...broken }, fields),
      ).toThrow('Registre o resultado');
    /* Medição não realizada com justificativa é uma resposta válida. */
    expect(
      validatePmocProcedureResults(
        procedure,
        {
          ...base,
          '0:2': { status: 'NOT_PERFORMED', reason: 'Alicate em falta' },
        },
        fields,
      )['0:2'],
    ).toEqual({ status: 'NOT_PERFORMED', reason: 'Alicate em falta' });
  });

  it('imprime o valor registrado e lê de volta o que foi gravado', () => {
    expect(
      pmocProcedureOutcome({ status: 'PERFORMED', value: 1234.5 }, undefined),
    ).toBe('1.234,5');
    expect(
      pmocProcedureOutcome(
        { status: 'PERFORMED', value: 'Suspeita' },
        undefined,
      ),
    ).toBe('Suspeita');
    expect(pmocProcedureOutcome({ status: 'PERFORMED' }, undefined)).toBe(
      'Realizado',
    );
    expect(
      pmocProcedureResults({
        pmocProcedureResults: {
          '0:2': { status: 'PERFORMED', value: 12.5 },
          '0:0': { status: 'PERFORMED' },
        },
      }),
    ).toEqual({
      '0:2': { status: 'PERFORMED', value: 12.5 },
      '0:0': { status: 'PERFORMED' },
    });
  });
});
