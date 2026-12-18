import { eligible } from './toolkit.access';
import { validateRevision } from './toolkit.rules';
import type { RevisionDto } from './toolkit.dto';
import { planDefinition } from '../subscription-plans/catalog/plan-registry';
import { PlanCapability } from '../subscription-plans/catalog/plan-catalog.types';

describe('TK-01: acesso profissional', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  const end = new Date('2026-01-31T00:00:00Z');
  it('respeita o intervalo efetivo sem renovar o trial do billing', () => {
    expect(
      eligible('TRIALING', start, end, false, new Date('2026-01-15T23:59:59Z')),
    ).toBe(true);
    expect(
      eligible('TRIALING', start, end, true, new Date('2026-01-16T00:00:00Z')),
    ).toBe(true);
    expect(eligible('TRIALING', start, start, true, start)).toBe(false);
    expect(eligible('TRIALING', null, end, true, start)).toBe(false);
  });
  it('exige capacidade na assinatura ativa e inclui Essencial', () => {
    expect(
      eligible(
        'ACTIVE',
        null,
        null,
        planDefinition('ESSENTIAL').capabilities.includes(
          PlanCapability.TOOLKIT,
        ),
        start,
      ),
    ).toBe(true);
    expect(eligible('ACTIVE', null, null, false, start)).toBe(false);
  });
  it.each([
    'SUSPENDED',
    'EXPIRED',
    'CANCELED',
    'PENDING_PAYMENT',
    'UNKNOWN',
    'GRACE_PERIOD',
    'PAST_DUE',
  ])('nega %s', (status) =>
    expect(eligible(status, start, end, true, start)).toBe(false),
  );
});
describe('TK-01: afirmações tipadas', () => {
  const values = {
    identifier: '0001-A',
    namespace: 'fixture',
    market: 'BR',
    designation: 'Teste',
    conditions: 'A',
    parentId: 'a',
    targetId: 'b',
  };
  const input: RevisionDto = {
    kind: 'COMPATIBILITY',
    ...values,
    suffix: '',
    previousVersion: 0,
    reason: 'teste',
    assertions: Object.entries(values).map(([field, original]) => ({
      field,
      original,
      normalized: original,
      transformation: 'identity',
      evidenceId: 'fixture',
    })),
  };
  it('exige aresta direta e evidência por campo', () => {
    expect(validateRevision(input, 'VARIANT', 'SENSOR').conflict).toBe(false);
    expect(() => validateRevision(input, 'SENSOR', 'VARIANT')).toThrow();
    expect(() =>
      validateRevision(
        { ...input, assertions: input.assertions.slice(1) },
        'VARIANT',
        'SENSOR',
      ),
    ).toThrow();
  });
  it('não consolida evidências divergentes', () => {
    expect(
      validateRevision(
        {
          ...input,
          assertions: [
            ...input.assertions,
            {
              ...input.assertions[0]!,
              normalized: '0001-B',
              evidenceId: 'second',
            },
          ],
        },
        'MODEL',
        'COMPRESSOR',
      ).conflict,
    ).toBe(true);
  });
});
