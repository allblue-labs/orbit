import {
  AIR_QUALITY_REPORT_VERSION,
  isCurrentReport,
  localDate,
  reportCode,
  reportFacts,
  reportResponses,
  reportSections,
  reportTitle,
  type AirQualityReportSource,
  type ReportTemplateSection,
} from './pmoc-air-quality-report';
import type { PmocAirQualityAssessmentReadModel } from './pmoc-air-quality.read-models';

/** As seções do template oficial que importam aqui. */
const SECOES: ReportTemplateSection[] = [
  {
    id: 'identificacao',
    fields: [
      { id: 'cliente', type: 'TEXT' },
      { id: 'documento', type: 'TEXT' },
      { id: 'endereco', type: 'TEXT' },
      { id: 'data', type: 'DATE' },
    ],
  },
  {
    id: 'ambiente',
    fields: [
      { id: 'local', type: 'TEXT' },
      { id: 'area', type: 'DECIMAL', unit: 'm²' },
      { id: 'ocupacao', type: 'NUMBER', unit: 'pessoas' },
      { id: 'equipamento_medicao', type: 'TEXT' },
    ],
  },
  {
    id: 'parametros',
    fields: [
      { id: 'temperatura', type: 'DECIMAL', unit: '°C' },
      { id: 'umidade', type: 'DECIMAL', unit: '%' },
      { id: 'co2', type: 'DECIMAL', unit: 'ppm' },
      { id: 'fungos', type: 'DECIMAL', unit: 'UFC/m³' },
    ],
  },
];

type Medicao = PmocAirQualityAssessmentReadModel['measurements'][number];
const medicao = (over: Partial<Medicao>): Medicao => ({
  id: 'm',
  environmentId: 'env-1',
  environmentName: 'Recepção',
  samplingPoint: null,
  parameter: 'CO2',
  parameterLabel: 'Dióxido de carbono (CO₂)',
  value: 800,
  unit: 'ppm',
  method: 'Leitura direta com sensor infravermelho (NDIR)',
  limit: null,
  outcome: 'NO_REFERENCE',
  requiresAction: false,
  correctiveActions: [],
  ...over,
});

function fonte(measurements: Medicao[]): AirQualityReportSource {
  return {
    assessment: {
      id: '0193a5b0-1111-7222-8333-444455556666',
      planId: 'p',
      collectedAt: '2026-12-05T02:30:00.000Z',
      collector: { userId: null, name: 'Lab Ar Limpo' },
      laboratoryName: 'Lab Ar Limpo',
      laboratoryAccreditation: 'CRL 0001',
      reportNumber: 'LAU-22',
      referenceStandard: null,
      notes: null,
      status: 'RECORDED',
      voided: null,
      createdBy: null,
      createdAt: '2026-12-05T10:00:00.000Z',
      report: null,
      measurements,
      attachments: [],
    },
    plan: { code: 'PMOC-0007', name: 'Clínica Centro' },
    customer: { name: 'Clínica Boa Saúde', document: '12345678000199' },
    address: 'Rua A, 10 · Recife',
    environments: [
      {
        id: 'env-1',
        name: 'Recepção',
        areaM2: 40,
        fixedOccupants: 2,
        floatingOccupants: 8,
      },
      { id: 'env-2', name: 'Sala 2', areaM2: 20.5, fixedOccupants: 1 },
    ],
    timezone: 'America/Recife',
  };
}

const valor = (r: ReturnType<typeof reportResponses>, id: string) =>
  r.find((x) => x.fieldId === id);

describe('laudo de qualidade do ar a partir da avaliação', () => {
  it('código, título e data no fuso da unidade', () => {
    const s = fonte([medicao({})]);
    expect(reportCode(s.assessment.id)).toBe('QAI-0193A5B0111172228333');
    /* 02:30 UTC é 23:30 do dia anterior em Recife. */
    expect(localDate(s.assessment.collectedAt, s.timezone)).toBe('2026-12-04');
    expect(reportTitle(s)).toBe(
      'Laudo de qualidade do ar — PMOC-0007 — 04/12/2026',
    );
  });

  it('preenche identificação e ambiente; soma área e ocupação só com dado completo', () => {
    const um = reportResponses(fonte([medicao({})]), SECOES);
    expect(valor(um, 'cliente')?.value).toBe('Clínica Boa Saúde');
    expect(valor(um, 'endereco')?.value).toBe('Rua A, 10 · Recife');
    expect(valor(um, 'data')).toMatchObject({
      sectionId: 'identificacao',
      value: '2026-12-04',
      valueType: 'DATE',
    });
    expect(valor(um, 'local')?.value).toBe('Recepção');
    expect(valor(um, 'area')).toMatchObject({ value: 40, unit: 'm²' });
    expect(valor(um, 'ocupacao')?.value).toBe(10);

    const dois = reportResponses(
      fonte([
        medicao({}),
        medicao({ environmentId: 'env-2', environmentName: 'Sala 2' }),
      ]),
      SECOES,
    );
    expect(valor(dois, 'local')?.value).toBe('Recepção, Sala 2');
    expect(valor(dois, 'area')?.value).toBe(60.5);
    expect(valor(dois, 'ocupacao')?.value).toBe(11);
  });

  it('um valor por parâmetro: único fica como está, vários viram média com nota', () => {
    const r = reportResponses(
      fonte([
        medicao({ value: 800 }),
        medicao({ environmentId: 'env-2', value: 1001 }),
        medicao({ parameter: 'TEMPERATURE', value: 23.4, unit: '°C' }),
        /* Unidade diferente da do campo: fora da média. */
        medicao({ value: 1.9, unit: 'mg/m³' }),
        /* Amostra externa é comparação, não medição do ambiente. */
        medicao({
          parameter: 'FUNGI',
          value: 300,
          unit: 'UFC/m³',
          samplingPoint: 'Ar externo (amostra de comparação)',
        }),
        medicao({ parameter: 'FUNGI', value: 120, unit: 'UFC/m³' }),
      ]),
      SECOES,
    );
    expect(valor(r, 'co2')).toMatchObject({ value: 900.5 });
    expect(valor(r, 'co2')?.notes).toMatch(/Média de 2 medições/);
    expect(valor(r, 'temperatura')).toMatchObject({ value: 23.4, notes: null });
    expect(valor(r, 'fungos')?.value).toBe(120);
    expect(valor(r, 'umidade')).toBeUndefined();
  });

  it('campo que o template não tem é ignorado', () => {
    const r = reportResponses(fonte([medicao({})]), [
      {
        id: 'parametros',
        fields: [{ id: 'co2', type: 'DECIMAL', unit: 'ppm' }],
      },
    ]);
    expect(r.map((x) => x.fieldId)).toEqual(['co2']);
  });

  it('os fatos congelados trazem cada medição, com o limite do RT', () => {
    const f = reportFacts(
      fonte([
        medicao({
          samplingPoint: 'Centro do ambiente',
          limit: {
            min: null,
            max: 1000,
            reference: 'Critério do RT',
            definedBy: null,
            definedAt: '2026-12-05T10:00:00.000Z',
          },
          outcome: 'WITHIN',
        }),
      ]),
    );
    expect(f.laboratory).toEqual({
      name: 'Lab Ar Limpo',
      accreditation: 'CRL 0001',
    });
    expect(f.measurements).toEqual([
      expect.objectContaining({
        environment: 'Recepção',
        samplingPoint: 'Centro do ambiente',
        outdoor: false,
        limit: {
          min: null,
          max: 1000,
          reference: 'Critério do RT',
          definedBy: null,
        },
        outcome: 'WITHIN',
        correctiveActions: [],
      }),
    ]);
    expect(f.version).toBe(AIR_QUALITY_REPORT_VERSION);
  });

  it('ambientes com área, ocupação e pontos; resumo; ações e anexos', () => {
    const acao = {
      id: 'c',
      measurementId: 'm',
      description: 'Ajustar a renovação de ar',
      responsible: { id: 'u', name: 'Ana' },
      dueOn: '2026-12-20',
      status: 'OPEN' as const,
      overdue: false,
      resolution: null,
      resolvedAt: null,
      resolvedBy: null,
      verificationAssessmentId: null,
      createdBy: null,
      createdAt: '2026-12-05T10:00:00.000Z',
    };
    const s = fonte([
      medicao({ samplingPoint: 'Centro', outcome: 'OUTSIDE', value: 1300 }),
      medicao({
        samplingPoint: 'Centro',
        outcome: 'OUTSIDE',
        value: 1250,
        correctiveActions: [acao],
      }),
      medicao({
        environmentId: 'env-2',
        environmentName: 'Sala 2',
        samplingPoint: 'Ar externo',
        outcome: 'WITHIN',
      }),
    ]);
    s.assessment.measurements[0]!.requiresAction = true;
    s.assessment.attachments = [
      {
        id: 'x',
        kind: 'REPORT',
        caption: 'Laudo do laboratório',
        fileName: 'lau-22.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        uploadedBy: null,
        createdAt: '2026-12-05T10:00:00.000Z',
      },
    ];
    const f = reportFacts(s);
    expect(f.environments).toEqual([
      {
        name: 'Recepção',
        areaM2: 40,
        fixedOccupants: 2,
        floatingOccupants: 8,
        samplingPoints: ['Centro'],
      },
      {
        name: 'Sala 2',
        areaM2: 20.5,
        fixedOccupants: 1,
        floatingOccupants: null,
        samplingPoints: ['Ar externo'],
      },
    ]);
    expect(f.measurements[2]!.outdoor).toBe(true);
    expect(f.measurements[1]!.correctiveActions).toEqual([
      expect.objectContaining({
        description: 'Ajustar a renovação de ar',
        responsible: 'Ana',
        dueOn: '2026-12-20',
        status: 'OPEN',
      }),
    ]);
    expect(f.summary).toEqual({
      measurements: 3,
      within: 1,
      outside: 2,
      noReference: 0,
      openActions: 1,
      outsideWithoutAction: 1,
    });
    expect(f.attachments).toEqual([
      {
        kind: 'REPORT',
        fileName: 'lau-22.pdf',
        caption: 'Laudo do laboratório',
      },
    ]);
  });

  it('o formulário do laudo: sem as seções de ambiente e parâmetros, identificação sem endereço obrigatório', () => {
    const secoes = reportSections([
      {
        id: 'identificacao',
        required: true,
        fields: [
          { id: 'cliente', type: 'TEXT', required: true },
          { id: 'endereco', type: 'TEXT', required: true },
          { id: 'data', type: 'DATE', required: true },
        ],
      },
      {
        id: 'ambiente',
        fields: [{ id: 'local', type: 'TEXT', required: true }],
      },
      {
        id: 'parametros',
        fields: [{ id: 'temperatura', type: 'DECIMAL', required: true }],
      },
      {
        id: 'parecer',
        fields: [{ id: 'parecer', type: 'LONG_TEXT', required: true }],
      },
    ]);
    expect(secoes.map((x) => x.id)).toEqual(['identificacao', 'parecer']);
    expect(
      secoes[0]!.fields.map((x) => [
        x.id,
        (x as { required?: boolean }).required,
      ]),
    ).toEqual([
      ['cliente', true],
      ['endereco', false],
      ['data', true],
    ]);
    expect((secoes[1]!.fields[0] as { required?: boolean }).required).toBe(
      true,
    );
  });

  it('reconhece o laudo preparado no modelo anterior', () => {
    expect(isCurrentReport({ pmocAirQuality: { measurements: [] } })).toBe(
      false,
    );
    expect(isCurrentReport({})).toBe(false);
    expect(
      isCurrentReport({
        pmocAirQuality: { version: AIR_QUALITY_REPORT_VERSION },
      }),
    ).toBe(true);
  });
});
