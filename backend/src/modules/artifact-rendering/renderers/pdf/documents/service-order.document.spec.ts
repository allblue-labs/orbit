/**
 * A OS premium, no que dá para afirmar sobre bytes de PDF.
 *
 * É o documento mais emitido e o mais contestado, então o que se testa aqui é
 * o que a contestação alcança: a equipe inteira impressa (e não um nome só), a
 * observação junto à solicitação, e os códigos de enum do
 * banco que não podem chegar ao cliente.
 */
import { ArtifactPremiumPdfRenderer } from '../artifact-premium-pdf.renderer';
import type { RenderInput } from '../../artifact-renderer';
import { PNG } from 'pngjs';
import { pdfText, pdfPageCount } from '../../../../../../test/support/pdf-text';

function entrada(
  options: {
    artifactType?: string;
    equipamentos?: number;
    operacao?: Record<string, unknown>;
    sections?: RenderInput['sections'];
  } = {},
): RenderInput {
  return {
    execution: {
      id: 'exec-os',
      code: 'OS-000072',
      title: 'Ar-condicionado do quarto sem gelar',
      status: 'COMPLETED',
      completedAt: '2026-09-25T15:25:00.000Z',
    },
    snapshot: {
      id: 'snap-os',
      templateKey: 'ORBIT_ORDEM_SERVICO',
      templateName: 'Ordem de Serviço',
      templateVersion: 5,
      artifactType: options.artifactType ?? 'ORDEM_SERVICO',
      structureHash: 'h',
    },
    sections: options.sections ?? [
      {
        id: 'servico',
        title: 'Serviço',
        order: 1,
        type: 'FORM',
        fields: [
          {
            id: 'descricao',
            label: 'Descrição do serviço solicitado',
            type: 'LONG_TEXT',
            order: 1,
            required: true,
            hidden: false,
            value: 'Unidade do quarto liga e não refrigera.',
          },
        ],
      },
      {
        id: 'execucao',
        title: 'Execução',
        order: 2,
        type: 'FORM',
        fields: [
          {
            id: 'procedimentos',
            label: 'Procedimentos realizados',
            type: 'LONG_TEXT',
            order: 1,
            required: true,
            hidden: false,
            value: 'Desobstrução do dreno e recarga de gás.',
          },
          {
            id: 'materiais',
            label: 'Materiais aplicados',
            type: 'LONG_TEXT',
            order: 2,
            required: false,
            hidden: false,
            value: '400 g de R-410A',
          },
          {
            id: 'pendencias',
            label: 'Pendências',
            type: 'LONG_TEXT',
            order: 3,
            required: false,
            hidden: false,
            value: 'Isolamento da suíte deve ser substituído.',
          },
        ],
      },
      {
        id: 'medicoes',
        title: 'Medições',
        order: 3,
        type: 'FORM',
        fields: [
          {
            id: 'garantia',
            label: 'Garantia do serviço até',
            type: 'DATE',
            order: 1,
            required: false,
            hidden: false,
            value: '2026-12-25',
          },
        ],
      },
    ],
    signatures: [
      {
        slotId: 'cliente',
        label: 'Responsável pelo cliente',
        signerRole: 'CUSTOMER',
        required: true,
        order: 1,
        signerName: 'Darlan Simplício',
        signedAt: '2026-09-25T15:25:00.000Z',
      },
    ],
    branding: { primaryColor: '#1B4DB1' },
    layout: {},
    metadata: {
      documentContext: {
        emitter: { tradeName: 'Clima Norte' },
        customer: { name: 'Darlan Simplício', document: 'CPF 892.839.828-38' },
        operation: options.operacao ?? {
          code: 'OP-000072',
          kind: 'CORRECTIVE',
          priority: 'HIGH',
          duration: '3 h 15 min',
          openedAt: '24/09/2026, 19:20',
          startedAt: '25/09/2026, 09:10',
          completedAt: '25/09/2026, 12:25',
          fieldTechnician: 'Eduardo Silva',
          startedBy: 'Eduardo Silva',
          completedBy: 'Eduardo Silva',
          auxiliaryTechnicians: ['Rafael Nunes', 'Tiago Moreira'],
        },
        equipment: Array.from(
          { length: options.equipamentos ?? 2 },
          (_, indice) => ({
            sector: `Ambiente ${indice + 1}`,
            name: 'Split Hi-Wall',
            manufacturer: 'Electrolux',
            model: `EL-${indice}`,
            identifier: `TAG-${indice}`,
            capacity: '12.000 BTU/h',
          }),
        ),
      },
    },
    correlationId: 'corr-os',
    generatedAt: new Date('2026-09-25T18:00:00.000Z'),
  };
}

describe('Ordem de Serviço premium', () => {
  const renderer = new ArtifactPremiumPdfRenderer();

  it('imprime a equipe inteira, e não só o responsável', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('Eduardo Silva');
    /* O modelo do setor imprime um nome só; uma equipe de três aparecendo
       como uma é o que gera discussão sobre hora de mão de obra. */
    expect(texto).toContain('Rafael Nunes');
    expect(texto).toContain('Tiago Moreira');
  });

  it('traduz natureza, prioridade e situação para o cliente', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('Corretiva');
    expect(texto).toContain('Alta');
    expect(texto).toContain('Concluída');
    for (const codigo of ['CORRECTIVE', 'HIGH', 'COMPLETED']) {
      expect(texto).not.toContain(codigo);
    }
    for (const [kind, rotulo] of [
      ['INSTALLATION', 'Instalação'],
      ['UNINSTALLATION', 'Desinstalação'],
      ['MAINTENANCE', 'Manutenção'],
      ['INSPECTION', 'Inspeção'],
      ['DELIVERY', 'Entrega'],
      ['OTHER', 'Outro'],
    ]) {
      for (const noFormulario of [false, true]) {
        const input = entrada({ operacao: { kind } });
        const sections = noFormulario
          ? input.sections.map((section, index) =>
              index === 0
                ? {
                    ...section,
                    fields: [
                      ...section.fields,
                      {
                        id: 'tipo_servico',
                        label: 'Tipo de serviço',
                        type: 'SELECT',
                        order: 2,
                        required: false,
                        hidden: false,
                        value: kind,
                      },
                    ],
                  }
                : section,
            )
          : input.sections;
        const pdf = pdfText(
          (await renderer.render({ ...input, sections })).bytes,
        );
        expect(pdf).toContain(rotulo);
        expect(pdf).not.toContain(kind);
      }
    }
  });

  it('com serviço secundário, imprime os dois serviços, cada um no seu endereço', async () => {
    const input = entrada({
      operacao: {
        code: 'OP-000072',
        kind: 'UNINSTALLATION',
        sector: 'Sala 1',
        secondaryService: {
          kind: 'INSTALLATION',
          address: 'Loja Centro · Rua Nova, 45 · Centro · Recife/PE',
          sector: 'Recepção',
        },
      },
    });
    const ctx = input.metadata.documentContext as Record<string, unknown>;
    ctx.customer = {
      name: 'Darlan Simplício',
      address: 'Matriz · Rua Velha, 10 · Boa Vista · Recife/PE',
    };
    const texto = pdfText((await renderer.render(input)).bytes);

    expect(texto).toContain('Serviços da ordem');
    expect(texto).toContain('Primário');
    expect(texto).toContain('Secundário');
    expect(texto).toContain('Desinstalação + Instalação');
    expect(texto).toContain('Rua Velha, 10');
    expect(texto).toContain('Rua Nova, 45');
    expect(texto).toContain('Recepção');
    expect(texto).not.toContain('UNINSTALLATION');
  });

  it('imprime os itens de cada serviço, com valor e a soma', async () => {
    const input = entrada({
      operacao: {
        code: 'OP-000073',
        kind: 'UNINSTALLATION',
        secondaryService: { kind: 'INSTALLATION' },
        serviceItems: [
          {
            slot: 'PRIMARY',
            description: 'Desinstalação de split 12k',
            quantity: '2',
            unit: 'UN',
            unitPrice: 'R$ 150,00',
            total: 'R$ 300,00',
          },
          {
            slot: 'SECONDARY',
            description: 'Instalação de suporte',
            quantity: '1',
            unit: 'UN',
            unitPrice: 'R$ 75,50',
            total: 'R$ 75,50',
          },
        ],
        serviceItemsTotal: 'R$ 375,50',
      },
    });
    const texto = pdfText((await renderer.render(input)).bytes);

    expect(texto).toContain('Itens dos serviços');
    expect(texto).toContain('Desinstalação de split 12k');
    expect(texto).toContain('Instalação de suporte');
    expect(texto).toContain('R$ 375,50');
  });

  it('com dois serviços, o checklist sai com o serviço no título, mesmo sendo um só', async () => {
    const input = entrada({
      operacao: {
        code: 'OP-000074',
        kind: 'UNINSTALLATION',
        secondaryService: { kind: 'INSTALLATION' },
      },
    });
    const sections = [
      ...input.sections,
      {
        id: 'checklist-1',
        title: 'Serviço secundário · Instalação — Instalação de split',
        order: 9,
        type: 'CHECKLIST',
        fields: [
          {
            id: 'vacuo',
            label: 'Vácuo feito',
            type: 'BOOLEAN',
            order: 1,
            required: false,
            hidden: false,
            value: true,
          },
        ],
      },
    ];
    const texto = pdfText(
      (await renderer.render({ ...input, sections })).bytes,
    );
    expect(texto).toContain(
      'Serviço secundário · Instalação — Instalação de split',
    );
    expect(texto).toContain('Vácuo feito');
  });

  it('separa as fotos por serviço mesmo sem checklists preenchidos', async () => {
    const input = entrada({
      operacao: {
        kind: 'UNINSTALLATION',
        secondaryService: { kind: 'INSTALLATION' },
      },
    });
    const bytes = PNG.sync.write(new PNG({ width: 1, height: 1 }));
    const foto = (caption: string, serviceSlot: 'PRIMARY' | 'SECONDARY') => ({
      id: serviceSlot,
      kind: 'AFTER',
      fileName: 'evidencia.png',
      mimeType: 'image/png',
      caption,
      serviceSlot,
      bytes,
    });
    const result = await renderer.render({
      ...input,
      evidence: [
        foto('Foto da instalação', 'SECONDARY'),
        foto('Foto da retirada', 'PRIMARY'),
      ],
    });
    const texto = pdfText(result.bytes);
    expect(texto).not.toContain('Checklist da execução');
    expect(texto).toMatch(
      /Serviço primário — Desinstalação[\s\S]*Foto da retirada[\s\S]*Serviço secundário — Instalação[\s\S]*Foto da instalação/,
    );
  });

  it('sem itens, a seção de itens não sai', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);
    expect(texto).not.toContain('Itens dos serviços');
  });

  it('sem serviço secundário, o documento não ganha a seção de serviços', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).not.toContain('Serviços da ordem');
    expect(texto).not.toContain('Secundário');
    expect(texto).not.toContain('SERVIÇOS');
    expect(texto).toContain('TIPO DE SERVIÇO');
  });

  it('separa o que foi pedido do que foi feito', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('Solicitação do cliente');
    expect(texto).toContain('Unidade do quarto liga e não refrigera.');
    expect(texto).toContain('PROCEDIMENTOS REALIZADOS');
    expect(texto).toContain('MATERIAIS APLICADOS');
  });

  it('põe Observações logo após a solicitação e antes dos equipamentos e da execução', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    const execucao = texto.indexOf('PROCEDIMENTOS REALIZADOS');
    const solicitacao = texto.indexOf(
      'Unidade do quarto liga e não refrigera.',
    );
    const observacoes = texto.indexOf('Observações');
    const equipamentos = texto.indexOf('Equipamentos atendidos');
    const pendencia = texto.indexOf('Isolamento da suíte');
    const recebimento = texto.indexOf('Atendimento recebido por');

    expect(execucao).toBeGreaterThan(-1);
    expect(solicitacao).toBeGreaterThan(-1);
    expect(observacoes).toBeGreaterThan(solicitacao);
    expect(pendencia).toBeGreaterThan(observacoes);
    expect(equipamentos).toBeGreaterThan(pendencia);
    expect(execucao).toBeGreaterThan(equipamentos);
    expect(recebimento).toBeGreaterThan(pendencia);
    expect(texto).not.toContain('Pendências e observações');
  });

  it('omite duração e conclusão do atendimento do documento entregue ao cliente', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).not.toContain('3 h 15 min');
    expect(texto).not.toContain('DURAÇÃO DO ATENDIMENTO');
    expect(texto).not.toContain('CONCLUSÃO DO ATENDIMENTO');
    expect(texto).not.toContain('ASSUNTO');
  });

  it('mantém as datas úteis sem imprimir a trilha de etapas do sistema', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);
    expect(texto).not.toContain('Andamento do atendimento');
    expect(texto).not.toContain('POR QUEM');
    expect(texto).toContain('INÍCIO DO ATENDIMENTO');
    expect(texto).not.toContain('CONCLUSÃO DO ATENDIMENTO');
    expect(texto).toContain('25/09/2026, 09:10');
  });

  it('imprime a data de garantia em pt-BR, nunca em ISO', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).toContain('25/12/2026');
    expect(texto).not.toContain('2026-12-25');
  });

  it('distribui a tabela de equipamentos e repete o cabeçalho', async () => {
    const saida = await renderer.render(entrada({ equipamentos: 70 }));
    const texto = pdfText(saida.bytes);

    expect(pdfPageCount(saida.bytes)).toBeGreaterThan(1);
    /* A legenda é do documento, não de uma célula: em minúscula, acima da
       tabela. Concatenada ao cabeçalho da primeira coluna — que foi o defeito
       — ela estourava a largura reservada para a palavra "Item" e
       desalinhava o cabeçalho inteiro na segunda página. */
    expect(texto).toContain('(continuação)');
    expect(texto).not.toContain('ITEM (');
    expect(texto).toContain('EL-69');
  });

  /*
   * A observação do técnico, na OS emitida em campo.
   *
   * O bloco lê `metadata.executionNotes` e sempre saiu vazio em produção: o
   * `metadata` de um documento congelado era só o do template. O técnico
   * escrevia no aplicativo, o texto ficava no histórico da operação, e a folha
   * que o cliente assina saía sem a substância do atendimento.
   */
  it('imprime a observação de quem atendeu', async () => {
    const base = entrada();
    const saida = await renderer.render({
      ...base,
      metadata: {
        ...base.metadata,
        executionNotes: 'Gás recarregado; dreno desobstruído.',
      },
    });

    const texto = pdfText(saida.bytes);

    /* Maiúsculas: é como `noteBlock` escreve o título do bloco. Afirmar a forma
       com acento minúsculo passaria de graça no `not.toContain` do teste
       seguinte — e ele deixaria de provar qualquer coisa. */
    expect(texto).toContain('OBSERVAÇÕES DA EXECUÇÃO');
    expect(texto).toContain('dreno desobstruído');
  });

  it('sem observação, o bloco não aparece só com o título', async () => {
    const texto = pdfText((await renderer.render(entrada())).bytes);

    expect(texto).not.toContain('OBSERVAÇÕES DA EXECUÇÃO');
  });

  it('desenha o mesmo papel para a OS de campo e a do template', async () => {
    const campo = await renderer.render(
      entrada({ artifactType: 'SERVICE_ORDER' }),
    );

    const texto = pdfText(campo.bytes);
    expect(texto).toContain('Ordem de Serviço');
    expect(texto).toContain('Identificação da ordem de serviço');
    expect(texto).not.toContain('Andamento do atendimento');
  });
});
