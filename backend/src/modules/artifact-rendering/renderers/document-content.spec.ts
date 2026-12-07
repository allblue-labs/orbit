import { ArtifactPremiumPdfRenderer } from './pdf/artifact-premium-pdf.renderer';
import { ArtifactPdfRenderer } from './pdf/artifact-pdf.renderer';
import { ArtifactHtmlRenderer } from './html/artifact-html.renderer';
import { documentContent } from './document-content';
import type { RenderInput } from './artifact-renderer';
import { pdfText, pdfTextByPage } from '../../../../test/support/pdf-text';

const equipment = {
  id: 'private-equipment-id',
  name: 'Split Freeze',
  manufacturer: 'LG',
  model: 'LG 18K',
  location: 'Sala 20',
  identifier: 'EQP-000001',
  serialNumber: '892389d',
};
function input(type = 'PMOC'): RenderInput {
  const context = {
    sourceType: 'PMOC_EQUIPMENT_EXECUTION',
    sourceEntityId: 'private-physical-id',
    plan: {
      id: 'private-plan-id',
      code: 'PMOC-002',
      name: 'Manutenção Corretiva',
    },
    cycle: { id: 'private-cycle-id', dueOn: '2026-11-27', sequenceNumber: 2 },
    maintenance: { total: 12, sequence: 2 },
    performedAt: '2026-10-27T21:55:00.606Z',
    executionNotes: 'Filtro limpo e equipamento testado.',
    customer: { id: 'private-customer-id', name: 'Cliente do PMOC' },
    serviceLocation: {
      id: 'private-address-id',
      label: 'Unidade Norte',
      street: 'Rua das Acácias',
      number: '150',
      city: 'Recife',
      stateCode: 'PE',
    },
    scope: { description: 'Manutenção do sistema de climatização do térreo.' },
    serviceTypes: ['Higienização de serpentinas', 'Troca de filtros'],
    equipment,
    procedureAnswers: { '0:0': true, '0:1': false },
    fieldTechnician: { id: 'private-user-id', displayName: 'Técnico de campo' },
    auxiliaries: [
      { id: 'private-assistant-id', displayName: 'Auxiliar presente' },
    ],
    technicalResponsible: {
      userId: 'private-rt-id',
      displayName: 'Responsável técnico',
      signature: {
        id: 'private-signature-id',
        sha256: 'private-signature-hash',
        storageObjectId: 'private-storage-id',
      },
      credential: {
        credentialType: 'CREA',
        credentialNumber: '12345',
        credentialRegion: 'PE',
      },
    },
    procedure: { Evaporadora: ['Limpar filtro', 'Verificar dreno'] },
  };
  return {
    execution: {
      id: 'execution',
      code: 'PMOC-EXEC-002',
      title: 'Manutenção do equipamento',
      status: 'COMPLETED',
    },
    snapshot: {
      id: 'snapshot',
      templateKey: 'generated',
      templateName: 'Relatório',
      templateVersion: 1,
      artifactType: type,
      structureHash: 'hash',
    },
    sections: [
      type === 'PMOC'
        ? {
            id: 'pmoc_context',
            title: 'Execução PMOC por equipamento',
            type: 'FORM',
            order: 1,
            fields: Object.entries(context)
              .filter(([key]) => key !== 'procedure')
              .map(([id, value], index) => ({
                id,
                label: id,
                type: 'TEXT',
                order: index,
                required: true,
                hidden: false,
                value,
              })),
          }
        : {
            id: 'informacoes_adicionais',
            title: 'Informações adicionais',
            order: 1,
            type: 'FORM',
            fields: [
              {
                id: 'equipamentos_extra',
                label: 'Equipamentos',
                type: 'TEXT',
                order: 1,
                required: false,
                hidden: false,
                value: [equipment],
              },
              {
                id: 'texto_livre',
                label: 'Recomendação',
                type: 'TEXT',
                order: 2,
                required: false,
                hidden: false,
                value: 'Retorno para inspeção em 48 horas.',
              },
            ],
          },
    ],
    signatures: [],
    evidence: [],
    branding: { organizationName: 'Empresa', primaryColor: '#234567' },
    layout: {},
    metadata: type === 'PMOC' ? context : {},
    correlationId: 'correlation',
    generatedAt: new Date('2026-10-27T22:00:00Z'),
  };
}
const renderers = [
  new ArtifactPremiumPdfRenderer(),
  new ArtifactPdfRenderer(),
  new ArtifactHtmlRenderer(),
];
const technician = {
  slotId: 'field_technician',
  label: 'Técnico em Campo',
  signerRole: 'FIELD_TECHNICIAN',
  signerName: 'Rui Oliveira',
  signedAt: '2026-10-27T22:00:00Z',
  required: true,
  order: 1,
};
const acknowledgement = {
  slotId: 'customer',
  label: 'Assinatura de recebimento',
  signerRole: 'CUSTOMER',
  signerName: 'Ana Pereira',
  signedAt: '2026-10-27T22:00:00Z',
  required: false,
  order: 2,
};

describe.each(['SERVICE_ORDER', 'RVT', 'PMOC'])(
  '%s com ciência sem assinatura',
  (type) => {
    it.each(renderers)(
      '$id preserva o técnico e exibe somente a observação de quem recebeu',
      async (renderer) => {
        const report = {
          ...input(type),
          signatures: [technician, acknowledgement],
        };
        const prepared = documentContent(report);
        expect(prepared.signatures).toEqual([technician]);
        expect(report.signatures).toHaveLength(2);
        const text = await textOf(renderer, report);
        expect(text).toContain('Atendimento recebido por Ana Pereira.');
        expect(text).toContain('Rui Oliveira');
        expect(text).not.toContain(acknowledgement.label);
      },
    );
  },
);

it.each(renderers)(
  '$id leva a prova de origem para a nota de recebimento sem assinatura',
  async (renderer) => {
    const report = {
      ...input('SERVICE_ORDER'),
      signatures: [
        technician,
        {
          ...acknowledgement,
          identityLines: [
            'Coletada no aparelho do técnico Rui Oliveira',
            'IP 189.40.12.7 · Aparelho A1B2C3D4 (iOS)',
          ],
        },
      ],
    };
    const text = await textOf(renderer, report);
    expect(text).toContain('Atendimento recebido por Ana Pereira.');
    expect(text).toContain('IP 189.40.12.7');
  },
);

it('mantém a assinatura do cliente quando a imagem foi coletada', () => {
  const signed = { ...acknowledgement, signatureImage: Buffer.from([1]) };
  const report = { ...input('RVT'), signatures: [technician, signed] };
  expect(documentContent(report)).toBe(report);
});
async function textOf(
  renderer: (typeof renderers)[number],
  source: RenderInput,
) {
  const output = await renderer.render(source);
  return output.format === 'HTML'
    ? output.bytes.toString('utf8')
    : pdfText(output.bytes);
}
describe('generated PMOC context is presented as a maintenance report', () => {
  it.each(renderers)(
    '$id prints human-readable facts and recorded unit checklist answers',
    async (renderer) => {
      const text = await textOf(renderer, input());
      for (const expected of [
        'PMOC-002',
        'Cliente do PMOC',
        'Split Freeze',
        'LG 18K',
        '892389d',
        'Sala 20',
        '2 de 12',
        '27/11/2026',
        '27/10/2026',
        '18:55',
        'Filtro limpo',
        'Rua das Acácias, 150',
        'Manutenção do sistema de climatização do térreo.',
        'Higienização de serpentinas, Troca de filtros',
        'Limpar filtro',
        'Verificar dreno',
        'Realizado',
        'Não realizado',
        'Auxiliar presente',
        '12345',
      ])
        expect(text).toContain(expected);
      expect(text).toMatch(/Local do atendimento/i);
      expect(text).toMatch(/Escopo/i);
      expect(text).toMatch(/Tipos de serviço/i);
      expect(text).not.toMatch(
        /private-|SOURCETYPE|SOURCEENTITYID|PMOC_EQUIPMENT_EXECUTION|procedureAnswers|PROCEDUREANSWERS|\{"|\[object Object\]/,
      );
      expect(text).not.toContain('2026-10-27T21:55');
    },
  );
  it.each(renderers)(
    '$id recovers PMOC details present only in snapshot metadata',
    async (renderer) => {
      const source = input();
      const generated = source.sections[0]!;
      const text = await textOf(renderer, {
        ...source,
        metadata: {
          ...source.metadata,
          serviceLocation: { address: 'Torre B, sala técnica 12' },
        },
        sections: [
          {
            ...generated,
            fields: generated.fields
              .filter((field) => field.id !== 'serviceTypes')
              .map((field) =>
                field.id === 'serviceLocation'
                  ? { ...field, value: null }
                  : field,
              ),
          },
        ],
      });
      expect(text).toContain('Torre B, sala técnica 12');
      expect(text).toContain('Higienização de serpentinas, Troca de filtros');
    },
  );
  it('exibe os rótulos de plano legado e identifica a origem do local', () => {
    const source = input();
    const generated = source.sections[0]!;
    const report = documentContent({
      ...source,
      metadata: {
        ...source.metadata,
        serviceLocation: null,
        scope: {},
        serviceTypes: [],
      },
      sections: [
        {
          ...generated,
          fields: generated.fields.filter(
            (field) =>
              !['serviceLocation', 'scope', 'serviceTypes'].includes(field.id),
          ),
        },
      ],
    });
    expect(report.sections[0]!.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'serviceLocation',
          value: 'Local cadastrado no equipamento: Sala 20',
        }),
        expect.objectContaining({
          id: 'scope',
          value: 'Não informado no plano',
        }),
        expect.objectContaining({
          id: 'serviceTypes',
          value: 'Não informado no plano',
        }),
      ]),
    );
  });

  it.each(renderers)(
    '$id shows the performed date instead of the opening time and prints equipment once',
    async (renderer) => {
      const report = input();
      const text = await textOf(renderer, {
        ...report,
        execution: {
          ...report.execution,
          startedAt: '2026-10-27T21:07:00Z',
          completedAt: '2026-10-27T22:09:00Z',
        },
      });
      expect(text).toMatch(/realizada em/i);
      expect(text).toContain('18:55');
      expect(text).not.toContain('18:07');
      expect(text).not.toContain('19:09');
      expect(text.match(/Split Freeze/g)).toHaveLength(1);
    },
  );

  it.each(renderers)(
    '$id publishes justifications without exposing internal result codes',
    async (renderer) => {
      const report = input();
      const text = await textOf(renderer, {
        ...report,
        metadata: {
          ...report.metadata,
          procedureResults: {
            '0:0': { status: 'NOT_PERFORMED', reason: 'Filtro indisponível.' },
            '0:1': { status: 'NOT_APPLICABLE', reason: 'Sem dreno instalado.' },
          },
        },
      });
      expect(text).toContain('Não realizado');
      expect(text).toContain('Filtro indisponível.');
      expect(text).toContain('Não aplicável');
      expect(text).toContain('Sem dreno instalado.');
      expect(text).not.toMatch(/NOT_PERFORMED|NOT_APPLICABLE|procedureResults/);
    },
  );
  it('keeps the equipment execution title beside its content even when there are several pages', async () => {
    const report = input();
    const section = report.sections[0]!;
    const result = await new ArtifactPremiumPdfRenderer().render({
      ...report,
      sections: [
        {
          ...section,
          fields: [
            {
              id: 'scope',
              label: 'Escopo',
              type: 'TEXT',
              order: -1,
              required: false,
              hidden: false,
              value: 'Primeira informação desta seção',
            },
            ...section.fields,
            ...Array.from({ length: 22 }, (_, n) => ({
              id: `field_${n}`,
              label: `Campo ${n}`,
              type: 'TEXT',
              order: 100 + n,
              required: false,
              hidden: false,
              value: `Medição ${n}. ${'Valor registrado durante a execução. '.repeat(7)}`,
            })),
          ],
        },
      ],
    });
    const pages = pdfTextByPage(result.bytes);
    expect(pages.find((page) => page.includes(section.title))).toContain(
      'Primeira informação desta seção',
    );
    expect(pages.join('')).toContain('Medição 21');
  });

  it('changes presentation without modifying frozen answers or inventing checklist confirmations', () => {
    const source = input();
    const original = JSON.stringify(source);
    const prepared = documentContent(source);
    expect(JSON.stringify(source)).toBe(original);
    expect(documentContent(prepared)).toEqual(prepared);
    const missing = {
      ...source,
      sections: source.sections.map((section) => ({
        ...section,
        fields: section.fields.filter(
          (field) => field.id !== 'procedureAnswers',
        ),
      })),
      metadata: { ...source.metadata, procedureAnswers: {} },
    };
    expect(
      documentContent(missing)
        .sections.filter((section) => section.type === 'CHECKLIST')
        .flatMap((section) => section.fields)
        .every((field) => field.value === 'Não informado'),
    ).toBe(true);
  });
});

describe.each([
  'SERVICE_ORDER',
  'ORDEM_SERVICO',
  'RVT',
  'RELATORIO_VISITA',
  'RELATORIO_TECNICO',
  'QUALIDADE_AR',
  'RECIBO',
  'CUSTOM_REPORT',
])('%s structured answers in every renderer', (type) => {
  it.each(renderers)(
    '$id keeps equipment information and business notes without JSON',
    async (renderer) => {
      const text = await textOf(renderer, input(type));
      expect(text).toContain('Split Freeze');
      expect(text).toContain('LG 18K');
      expect(text).toContain('892389d');
      expect(text).toContain('Retorno para inspeção em 48 horas.');
      expect(text).not.toMatch(/private-equipment-id|\{"|\[object Object\]/);
    },
  );
});
