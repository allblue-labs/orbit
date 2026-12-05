import { withEnvironmentIds } from './pmoc-environment';

const ids = () => {
  let n = 0;
  return () => `novo-${++n}`;
};

describe('withEnvironmentIds', () => {
  const anterior = {
    environments: [
      { id: 'a', name: 'Recepção' },
      { id: 'b', name: 'Sala de reunião' },
    ],
  };

  it('dá id a todo ambiente de um plano novo', () => {
    const resultado = withEnvironmentIds(
      { environments: [{ name: 'Recepção' }, { name: 'Copa' }] },
      null,
      ids(),
    );
    expect(resultado?.environments?.map((e) => e.id)).toEqual([
      'novo-1',
      'novo-2',
    ]);
  });

  it('mantém o id reenviado pelo cliente, mesmo com o nome corrigido', () => {
    const resultado = withEnvironmentIds(
      { environments: [{ id: 'b', name: 'Sala de reuniões' }] },
      anterior,
      ids(),
    );
    expect(resultado?.environments).toEqual([
      { id: 'b', name: 'Sala de reuniões' },
    ]);
  });

  it('sem id, herda o do ambiente de mesmo nome (cliente antigo)', () => {
    const resultado = withEnvironmentIds(
      {
        environments: [
          { name: 'sala de reunião ', areaM2: 30 },
          { name: 'Recepção' },
        ],
      },
      anterior,
      ids(),
    );
    expect(resultado?.environments?.map((e) => e.id)).toEqual(['b', 'a']);
    expect(resultado?.environments?.[0]?.areaM2).toBe(30);
  });

  it('não aceita id inventado pelo cliente nem id repetido', () => {
    const resultado = withEnvironmentIds(
      {
        environments: [
          { id: '00000000-0000-4000-8000-000000000000', name: 'Depósito' },
          { id: 'a', name: 'Recepção' },
          { id: 'a', name: 'Recepção 2' },
        ],
      },
      anterior,
      ids(),
    );
    expect(resultado?.environments?.map((e) => e.id)).toEqual([
      'novo-1',
      'a',
      'novo-2',
    ]);
  });

  it('preserva a documentação sem ambientes como veio', () => {
    expect(
      withEnvironmentIds({ establishmentName: 'Ed. Aurora' }, anterior),
    ).toEqual({ establishmentName: 'Ed. Aurora' });
    expect(withEnvironmentIds(undefined, anterior)).toBeUndefined();
  });
});
