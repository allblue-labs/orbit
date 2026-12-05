import {
  activityKey,
  effectiveRule,
  lastPerformedByActivity,
  readProcedureSchedule,
  scheduleProcedure,
  type FrequencyRule,
} from './pmoc-activity-frequency';
import { executionPmocProcedure } from './pmoc-procedure';

const executionProcedureOf = (
  snapshot: unknown,
  procedure: unknown,
  schedule: unknown,
) => executionPmocProcedure(snapshot, procedure, [], schedule);

const regra = (
  activity: [string, string],
  everyCycles: number,
  coverageId: string | null = null,
): FrequencyRule => ({
  id: `r-${activity[1]}-${coverageId ?? 'plano'}`,
  coverageId,
  activityKey: activityKey(...activity),
  everyCycles,
  technicalBasis: 'Manual do fabricante',
});

const ROTEIRO = { Evaporadora: ['Limpar filtros', 'Limpar bandeja'] };

describe('periodicidade por atividade · regras puras', () => {
  it('a identidade ignora acento, caixa e espaços', () => {
    expect(activityKey(' Evaporadora ', 'Limpar  Bandeja')).toBe(
      activityKey('evaporadora', 'limpar bandeja'),
    );
    expect(activityKey('Condensação', 'Limpar')).toBe(
      activityKey('Condensacao', 'limpar'),
    );
  });

  it('o equipamento manda sobre o plano', () => {
    const regras = [
      regra(['Evaporadora', 'Limpar bandeja'], 3),
      regra(['Evaporadora', 'Limpar bandeja'], 1, 'cov-2'),
    ];
    const chave = activityKey('Evaporadora', 'Limpar bandeja');
    expect(effectiveRule(regras, 'cov-1', chave)?.everyCycles).toBe(3);
    expect(effectiveRule(regras, 'cov-2', chave)?.everyCycles).toBe(1);
    expect(
      effectiveRule(regras, 'cov-1', activityKey('Evaporadora', 'x')),
    ).toBeNull();
  });

  it('só conta como realizada a atividade com resultado PERFORMED ou resposta legada true', () => {
    const ultimo = lastPerformedByActivity([
      {
        cycleSequence: 1,
        procedureSnapshot: ROTEIRO,
        operationData: {
          pmocProcedureResults: {
            '0:0': { status: 'PERFORMED' },
            '0:1': { status: 'NOT_PERFORMED', reason: 'Sem acesso' },
          },
        },
      },
      {
        cycleSequence: 2,
        procedureSnapshot: ROTEIRO,
        operationData: { pmocChecklistAnswers: { '0:1': true } },
      },
    ]);
    expect(ultimo.get(activityKey('Evaporadora', 'Limpar filtros'))).toBe(1);
    expect(ultimo.get(activityKey('Evaporadora', 'Limpar bandeja'))).toBe(2);
  });

  it('adia enquanto não passam N ciclos; volta no ciclo devido', () => {
    const regras = [regra(['Evaporadora', 'Limpar bandeja'], 3)];
    const historico = [
      {
        cycleSequence: 1,
        procedureSnapshot: ROTEIRO,
        operationData: {
          pmocProcedureResults: {
            '0:0': { status: 'PERFORMED' },
            '0:1': { status: 'PERFORMED' },
          },
        },
      },
    ];
    const no = (ciclo: number) =>
      scheduleProcedure({
        procedure: ROTEIRO,
        rules: regras,
        coverageId: 'cov-1',
        cycleSequence: ciclo,
        history: historico,
      });

    expect(no(2).snapshot).toEqual({ Evaporadora: ['Limpar filtros'] });
    expect(no(2).schedule.deferred).toEqual([
      expect.objectContaining({
        label: 'Limpar bandeja',
        everyCycles: 3,
        lastPerformedCycle: 1,
        dueAtCycle: 4,
        technicalBasis: 'Manual do fabricante',
      }),
    ]);
    expect(no(3).schedule.deferred).toHaveLength(1);
    expect(no(4).snapshot).toEqual(ROTEIRO);
    expect(no(4).schedule.deferred).toEqual([]);
  });

  it('nunca realizada é devida; não realizada não zera a contagem', () => {
    const regras = [regra(['Evaporadora', 'Limpar bandeja'], 6)];
    const naoFeita = scheduleProcedure({
      procedure: ROTEIRO,
      rules: regras,
      coverageId: 'cov-1',
      cycleSequence: 2,
      history: [
        {
          cycleSequence: 1,
          procedureSnapshot: ROTEIRO,
          operationData: {
            pmocProcedureResults: {
              '0:0': { status: 'PERFORMED' },
              '0:1': { status: 'NOT_APPLICABLE', reason: 'Sem bandeja' },
            },
          },
        },
      ],
    });
    expect(naoFeita.snapshot).toEqual(ROTEIRO);
  });

  it('todas adiadas: snapshot vazio continua sendo a decisão', () => {
    const regras = [
      regra(['Evaporadora', 'Limpar filtros'], 2),
      regra(['Evaporadora', 'Limpar bandeja'], 2),
    ];
    const planejado = scheduleProcedure({
      procedure: ROTEIRO,
      rules: regras,
      coverageId: 'cov-1',
      cycleSequence: 2,
      history: [
        {
          cycleSequence: 1,
          procedureSnapshot: ROTEIRO,
          operationData: {
            pmocProcedureResults: {
              '0:0': { status: 'PERFORMED' },
              '0:1': { status: 'PERFORMED' },
            },
          },
        },
      ],
    });
    expect(planejado.snapshot).toEqual({});
    /* A leitura do atendimento não volta ao roteiro completo. */
    expect(
      executionProcedureOf(planejado.snapshot, ROTEIRO, planejado.schedule),
    ).toEqual({});
    /* Sem agenda (execução antiga), o snapshot vazio ainda cai no plano. */
    expect(executionProcedureOf({}, ROTEIRO, null)).toEqual(ROTEIRO);
  });

  it('lê só a agenda no formato gravado', () => {
    expect(readProcedureSchedule(null)).toBeNull();
    expect(readProcedureSchedule({ version: 2 })).toBeNull();
    expect(
      readProcedureSchedule({
        version: 1,
        cycleSequence: 1,
        required: [],
        deferred: [],
      }),
    ).toMatchObject({ version: 1 });
  });
});
