/**
 * O relatório de qualidade do ar.
 *
 * A linha que este teste guarda: o documento mostra o que foi medido e não
 * apresenta referência que o responsável técnico não declarou. Os limites da
 * RE nº 9/2003 (revogada pela RDC nº 886/2024) não podem voltar à tabela.
 */
import { ArtifactPremiumPdfRenderer } from '../artifact-premium-pdf.renderer';
import type { RenderInput } from '../../artifact-renderer';
import { pdfText } from '../../../../../../test/support/pdf-text';

function entrada(
  medicoes: Record<string, unknown> = {
    temperatura: 24.2,
    umidade: 71,
    co2: 1340,
    velocidade_ar: 0.12,
    particulas: 62,
    fungos: undefined,
  },
): RenderInput {
  const unidades: Record<string, string> = {
    temperatura: '°C',
    umidade: '%',
    co2: 'ppm',
    velocidade_ar: 'm/s',
    particulas: 'µg/m³',
    fungos: 'UFC/m³',
  };

  return {
    execution: {
      id: 'e',
      code: 'QAR-000007',
      title: 'Análise da qualidade do ar',
      status: 'COMPLETED',
    },
    snapshot: {
      id: 's',
      templateKey: 'ORBIT_QUALIDADE_AR',
      templateName: 'Relatório de Análise da Qualidade do Ar',
      templateVersion: 3,
      artifactType: 'QUALIDADE_AR',
      structureHash: 'h',
    },
    sections: [
      {
        id: 'ambiente',
        title: 'Ambiente avaliado',
        order: 1,
        type: 'FORM',
        fields: [
          {
            id: 'local',
            label: 'Local',
            type: 'TEXT',
            order: 1,
            required: true,
            hidden: false,
            value: 'Pavimento 3',
          },
          {
            id: 'area',
            label: 'Área',
            type: 'DECIMAL',
            order: 2,
            required: false,
            hidden: false,
            value: 412.5,
            unit: 'm²',
          },
        ],
      },
      {
        id: 'parametros',
        title: 'Parâmetros medidos',
        order: 2,
        type: 'FORM',
        fields: Object.entries(medicoes).map(([id, value], indice) => ({
          id,
          label: id,
          type: 'DECIMAL',
          order: indice + 1,
          required: false,
          hidden: false,
          value,
          unit: unidades[id],
        })),
      },
      {
        id: 'parecer',
        title: 'Parecer',
        order: 3,
        type: 'FORM',
        fields: [
          {
            id: 'parecer',
            label: 'Parecer técnico',
            type: 'LONG_TEXT',
            order: 1,
            required: true,
            hidden: false,
            value: 'Renovação de ar insuficiente para a ocupação observada.',
          },
        ],
      },
    ],
    signatures: [
      {
        slotId: 'rt',
        label: 'Responsável técnico',
        signerRole: 'TECHNICAL_MANAGER',
        required: true,
        order: 1,
        signerName: 'Helena Braga',
        professionalCredential: 'CREA-PE 1234543434',
      },
    ],
    branding: { primaryColor: '#1B4DB1' },
    layout: {},
    metadata: {
      documentContext: {
        emitter: { tradeName: 'Clima Norte' },
        customer: { name: 'Edifício Aurora' },
        operation: { code: 'OP-000092' },
      },
    },
    correlationId: 'c',
    generatedAt: new Date('2026-09-25T19:00:00.000Z'),
  };
}

describe('Qualidade do ar premium', () => {
  const renderer = new ArtifactPremiumPdfRenderer();

  it('mostra medido e unidade, sem referência nem veredito automático', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('1.340');
    expect(texto).toContain('ppm');
    /* Nenhum limite da RE nº 9/2003 e nenhuma situação calculada. */
    expect(texto).not.toContain('até 1.000');
    expect(texto).not.toContain('VMR');
    expect(texto).not.toContain('envoltória');
  });

  it('resume quantos parâmetros foram medidos e remete ao parecer', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    /* Cinco medidos; fungos não foi. */
    expect(texto).toContain('5 de 6 parâmetros do formulário foram medidos');
    expect(texto).toContain('parecer do responsável');
    const resumo = texto.indexOf('5 de 6 parâmetros');
    const tabela = texto.indexOf('PARÂMETRO');
    expect(resumo).toBeGreaterThan(-1);
    expect(resumo).toBeLessThan(tabela);
  });

  it('marca o parâmetro não medido em vez de omiti-lo', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('Não medido');
  });

  it('nunca afirma conformidade — isso é de quem assina', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto.toLowerCase()).not.toContain('conforme');
    /* O parecer sai como o responsável técnico escreveu. */
    expect(texto).toContain('Renovação de ar insuficiente');
  });

  it('trata a RE nº 9/2003 como revogada e a referência como do RT', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('Lei nº 13.589/2018');
    expect(texto).toContain('RDC nº 886/2024');
    expect(texto).toContain('não é');
    expect(texto).toContain('responsável técnico');
  });

  it('escreve decimais com vírgula, como o resto do documento', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('412,5');
    expect(texto).not.toContain('412.5');
    expect(texto).toContain('0,12');
  });

  describe('laudo emitido a partir da avaliação do PMOC', () => {
    const doPmoc = (): RenderInput => {
      const base = entrada({ co2: 900.5, temperatura: 23.4 });
      return {
        ...base,
        metadata: {
          ...base.metadata,
          pmocAirQuality: {
            assessmentId: 'a',
            plan: { code: 'PMOC-0007', name: 'Clínica Centro' },
            collectedAt: '2026-12-05T13:30:00.000Z',
            timezone: 'America/Recife',
            collectorName: 'Lab Ar Limpo',
            laboratory: { name: 'Lab Ar Limpo', accreditation: 'CRL 0001' },
            reportNumber: 'LAU-22',
            referenceStandard: null,
            notes: null,
            measurements: [
              {
                environment: 'Recepção',
                samplingPoint: 'Centro do ambiente',
                parameter: 'Dióxido de carbono (CO₂)',
                value: 800,
                unit: 'ppm',
                method: 'Sensor NDIR',
                limit: { min: null, max: 1000, reference: 'Critério do RT' },
                outcome: 'WITHIN',
              },
              {
                environment: 'Sala 2',
                samplingPoint: null,
                parameter: 'Dióxido de carbono (CO₂)',
                value: 1001,
                unit: 'ppm',
                method: 'Sensor NDIR',
                limit: null,
                outcome: 'NO_REFERENCE',
              },
            ],
          },
        },
      };
    };

    it('imprime cada medição com ambiente, ponto e o limite do RT — não a média', async () => {
      const texto = pdfText((await renderer.render(doPmoc())).bytes);

      expect(texto).toContain('PMOC-0007');
      expect(texto).toContain('LAU-22');
      expect(texto).toContain('CRL 0001');
      expect(texto).toContain('Recepção');
      expect(texto).toContain('Centro do ambiente');
      expect(texto).toContain('Sala 2');
      expect(texto).toContain('1.001');
      expect(texto).toContain('até 1.000 ppm');
      expect(texto).toContain('Critério do RT');
      expect(texto).toContain('Sem limite');
      expect(texto).toContain('2 medições em 2 ambientes');
      expect(texto).toContain('1 dentro do limite, 1 sem limite declarado');
      expect(texto).toContain('Métodos e equipamentos');
      expect(texto).toContain('Sensor NDIR');
      /* O índice de CO₂ vira dígito: a fonte do PDF não tem subscrito. */
      expect(texto).toContain('(CO2)');
      /* A média do formulário não aparece como se fosse medição. */
      expect(texto).not.toContain('900,5');
      expect(texto).not.toContain('VMR');
    });

    it('ambientes, não conformidades com ação corretiva e anexos', async () => {
      const base = doPmoc();
      const fatos = base.metadata.pmocAirQuality as Record<string, unknown>;
      const entradaV2: RenderInput = {
        ...base,
        metadata: {
          ...base.metadata,
          pmocAirQuality: {
            ...fatos,
            version: 2,
            environments: [
              {
                name: 'Recepção',
                areaM2: 40,
                fixedOccupants: 2,
                floatingOccupants: 8,
                samplingPoints: ['Centro do ambiente'],
              },
            ],
            measurements: [
              {
                environment: 'Recepção',
                samplingPoint: 'Centro do ambiente',
                outdoor: false,
                parameter: 'Dióxido de carbono (CO₂)',
                value: 1350,
                unit: 'ppm',
                method: 'Sensor NDIR',
                limit: {
                  min: null,
                  max: 1000,
                  reference: 'ABNT NBR 16401-3:2008, item 5',
                  definedBy: 'Helena Braga',
                },
                outcome: 'OUTSIDE',
                correctiveActions: [
                  {
                    description: 'Aumentar a vazão de ar externo',
                    responsible: 'Carlos',
                    dueOn: '2026-12-20',
                    status: 'OPEN',
                    overdue: false,
                    resolution: null,
                    resolvedAt: null,
                  },
                ],
              },
              {
                environment: 'Recepção',
                samplingPoint: 'Ar externo',
                outdoor: true,
                parameter: 'Fungos',
                value: 300,
                unit: 'UFC/m³',
                method: 'Impactador',
                limit: null,
                outcome: 'NO_REFERENCE',
                correctiveActions: [],
              },
            ],
            attachments: [
              { kind: 'REPORT', fileName: 'lau-22.pdf', caption: null },
            ],
          },
        },
      };
      const texto = pdfText((await renderer.render(entradaV2)).bytes);
      expect(texto).toContain('Ambientes avaliados');
      expect(texto).toContain('40 m²');
      expect(texto).toContain('2 fixos · 8 flutuantes');
      expect(texto).toContain('1 fora do limite');
      expect(texto).toContain('1 ação corretiva aberta');
      expect(texto).toContain('Ar externo (referência externa)');
      expect(texto).toContain('ABNT NBR 16401-3:2008, item 5');
      expect(texto).toContain('Helena Braga');
      expect(texto).toContain('Não conformidades e ações corretivas');
      expect(texto).toContain('Aumentar a vazão de ar externo');
      expect(texto).toContain('20/12/2026');
      expect(texto).toContain('Documentos anexos à avaliação');
      expect(texto).toContain('lau-22.pdf');
    });

    it('data da medição no fuso da unidade', async () => {
      const texto = pdfText((await renderer.render(doPmoc())).bytes);
      expect(texto).toContain('05/12/2026');
      expect(texto).toContain('10:30');
    });
  });
});
