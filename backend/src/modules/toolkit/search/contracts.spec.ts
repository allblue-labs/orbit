import { fold, literal, resolveState, fuse } from './contracts';
import { vector } from './encoder';
it('não expande sufixos, curingas ou códigos curtos', () => {
  expect(fold(' AHTR14AC*# ')).toBe('ahtr14ac*#');
  for (const query of ['E1', 'CH01', 'AHTR14AC*#', 'AX-BR', 'LW2422IVSM(208V)'])
    expect(literal({ query })).toBe(true);
  expect(literal({ query: 'compressor', kind: 'COMPONENT' })).toBe(true);
});
it('não confirma sugestões nem colisões de identidade', () => {
  const row = {
    manufacturer: 'M',
    market: 'BR',
    model: null,
    variant: null,
    firmware: null,
    kind: 'MODEL',
    conditions: 'BR',
  };
  const query = { query: 'X', manufacturer: 'M', market: 'BR' };
  expect(
    resolveState(fuse({ exact: ['a', 'b'] }), [row, row], query).state,
  ).toBe('CONFLICT');
  expect(resolveState(fuse({ semantic: ['a'] }), [row], query).state).toBe(
    'NEEDS_INPUT',
  );
  expect(fuse({ fts: ['a', 'b'], semantic: ['b', 'c'] })[0]?.id).toBe('b');
});
it('recusa vetores inválidos', () => {
  for (const v of [
    [1],
    Array<number>(384).fill(0),
    Array<number>(384).fill(NaN),
  ])
    expect(() => vector(v)).toThrow();
});
