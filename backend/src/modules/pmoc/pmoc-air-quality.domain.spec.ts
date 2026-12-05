import { ValidationException } from '../../exceptions';
import {
  assertCollectedAt,
  assertLimit,
  outcomeOf,
  parameterLabel,
  planEnvironments,
  summaryOf,
} from './pmoc-air-quality.domain';
import type {
  PmocAirQualityAssessmentReadModel,
  PmocAirQualityMeasurementReadModel,
} from './pmoc-air-quality.read-models';

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationException);
    return ((error as ValidationException).getResponse() as { code: string })
      .code;
  }
  return undefined;
};

describe('qualidade do ar · regras puras', () => {
  it('sem limite declarado, não há juízo: NO_REFERENCE', () => {
    expect(outcomeOf(5000, null)).toBe('NO_REFERENCE');
  });

  it('compara só com o que o RT declarou, bordas inclusivas', () => {
    const faixa = { min: 40, max: 65 };
    expect(outcomeOf(40, faixa)).toBe('WITHIN');
    expect(outcomeOf(65, faixa)).toBe('WITHIN');
    expect(outcomeOf(39.9999, faixa)).toBe('OUTSIDE');
    expect(outcomeOf(65.0001, faixa)).toBe('OUTSIDE');
    expect(outcomeOf(9999, { min: 10, max: null })).toBe('WITHIN');
    expect(outcomeOf(-5, { min: null, max: 1 })).toBe('WITHIN');
  });

  it('limite exige valor e referência, e mínimo ≤ máximo', () => {
    expect(codeOf(() => assertLimit({ reference: 'NBR 16401-3' }))).toBe(
      'PMOC_AIR_QUALITY_LIMIT_INVALID',
    );
    expect(
      codeOf(() => assertLimit({ min: 2, max: 1, reference: 'NBR 16401-3' })),
    ).toBe('PMOC_AIR_QUALITY_LIMIT_INVALID');
    expect(codeOf(() => assertLimit({ max: 1, reference: '   ' }))).toBe(
      'PMOC_AIR_QUALITY_LIMIT_INVALID',
    );
    expect(
      codeOf(() => assertLimit({ max: 1000, reference: 'Critério do RT' })),
    ).toBeUndefined();
  });

  it('OTHER precisa de nome; os demais usam o rótulo do catálogo', () => {
    expect(codeOf(() => parameterLabel('OTHER', ' '))).toBe(
      'PMOC_AIR_QUALITY_PARAMETER_LABEL_REQUIRED',
    );
    expect(parameterLabel('OTHER', 'Formaldeído')).toBe('Formaldeído');
    expect(parameterLabel('CO2', undefined)).toBe('Dióxido de carbono (CO₂)');
  });

  it('coleta no futuro é recusada, com tolerância de relógio', () => {
    const agora = new Date('2026-12-05T12:00:00Z');
    expect(
      codeOf(() => assertCollectedAt(new Date('2026-12-05T12:04:00Z'), agora)),
    ).toBeUndefined();
    expect(
      codeOf(() => assertCollectedAt(new Date('2026-12-05T12:06:00Z'), agora)),
    ).toBe('PMOC_AIR_QUALITY_COLLECTED_AT_INVALID');
    expect(codeOf(() => assertCollectedAt(new Date('x'), agora))).toBe(
      'PMOC_AIR_QUALITY_COLLECTED_AT_INVALID',
    );
  });

  it('só ambientes com identidade entram na lista do plano', () => {
    expect(
      planEnvironments({
        environments: [
          { id: 'a', name: 'Recepção' },
          { name: 'Sem id (legado)' },
          null,
        ],
      }),
    ).toEqual([{ id: 'a', name: 'Recepção' }]);
    expect(planEnvironments(null)).toEqual([]);
  });

  it('o resumo ignora avaliações anuladas', () => {
    const medicao = (
      outcome: PmocAirQualityMeasurementReadModel['outcome'],
      acoes: PmocAirQualityMeasurementReadModel['correctiveActions'] = [],
    ) =>
      ({
        outcome,
        requiresAction: outcome === 'OUTSIDE' && acoes.length === 0,
        correctiveActions: acoes,
      }) as PmocAirQualityMeasurementReadModel;
    const acao = (status: 'OPEN' | 'RESOLVED', overdue: boolean) =>
      ({
        status,
        overdue,
      }) as PmocAirQualityMeasurementReadModel['correctiveActions'][number];
    const avaliacao = (
      status: 'RECORDED' | 'VOIDED',
      collectedAt: string,
      measurements: PmocAirQualityMeasurementReadModel[],
    ) =>
      ({
        status,
        collectedAt,
        measurements,
      }) as PmocAirQualityAssessmentReadModel;

    expect(
      summaryOf([
        avaliacao('RECORDED', '2026-10-01T10:00:00.000Z', [
          medicao('OUTSIDE'),
          medicao('OUTSIDE', [acao('OPEN', true)]),
          medicao('NO_REFERENCE'),
          medicao('WITHIN'),
        ]),
        avaliacao('RECORDED', '2026-11-01T10:00:00.000Z', [
          medicao('OUTSIDE', [acao('RESOLVED', false)]),
        ]),
        avaliacao('VOIDED', '2026-12-01T10:00:00.000Z', [medicao('OUTSIDE')]),
      ]),
    ).toEqual({
      assessments: 2,
      lastCollectedAt: '2026-11-01T10:00:00.000Z',
      measurementsOutside: 3,
      measurementsWithoutReference: 1,
      openActions: 1,
      overdueActions: 1,
      outsideWithoutAction: 1,
    });
  });
});
