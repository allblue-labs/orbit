import { correctionChanges, readCorrections } from './pmoc-report-return';

const procedure = { Evaporadora: ['Limpar filtros', 'Verificar dreno'] };

describe('devolução do relatório · correções', () => {
  it('registra só o que mudou, como o relatório imprime', () => {
    const changes = correctionChanges({
      procedure,
      beforeResults: {
        '0:0': { status: 'PERFORMED' },
        '0:1': { status: 'PERFORMED' },
      },
      beforeAnswers: {},
      afterResults: {
        '0:0': { status: 'PERFORMED' },
        '0:1': { status: 'NOT_PERFORMED', reason: 'Peça em falta' },
      },
      beforeNotes: 'ok',
      afterNotes: undefined,
    });
    expect(changes).toEqual([
      {
        field: 'procedureResult',
        group: 'Evaporadora',
        item: 'Verificar dreno',
        before: 'Realizado',
        after: 'Não realizado · Peça em falta',
      },
    ]);
  });

  it('lê a resposta legada como estava no relatório devolvido', () => {
    const changes = correctionChanges({
      procedure,
      beforeResults: {},
      beforeAnswers: { '0:0': true, '0:1': false },
      afterResults: {
        '0:0': { status: 'PERFORMED' },
        '0:1': { status: 'NOT_APPLICABLE', reason: 'Sem dreno' },
      },
      beforeNotes: null,
      afterNotes: undefined,
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      before: 'Não realizado',
      after: 'Não aplicável · Sem dreno',
    });
  });

  it('observação: espaço em branco não é mudança; limpar é', () => {
    const base = {
      procedure,
      beforeResults: {},
      beforeAnswers: {},
      afterResults: undefined,
    };
    expect(
      correctionChanges({ ...base, beforeNotes: 'ok', afterNotes: ' ok ' }),
    ).toEqual([]);
    expect(
      correctionChanges({ ...base, beforeNotes: 'ok', afterNotes: null }),
    ).toEqual([{ field: 'notes', before: 'ok', after: null }]);
  });

  it('descarta entradas gravadas fora do formato', () => {
    expect(readCorrections(null)).toEqual([]);
    expect(
      readCorrections([{ at: 'x', changes: [] }, { at: 1 }, 'lixo']),
    ).toEqual([{ at: 'x', changes: [] }]);
  });
});
