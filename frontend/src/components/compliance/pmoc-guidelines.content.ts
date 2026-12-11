/**
 * «Diretrizes de PMOC do Orbit» — a fonte única do documento.
 *
 * A página pública (`/compliance/pmoc`), o índice e a aba Compliance de
 * Configurações leem daqui. Nada do texto é repetido em outro arquivo.
 *
 * ## Como revisar
 *
 * 1. Conferir o comportamento na versão publicada (código, testes e
 *    `backend/docs/pmoc-v2-execution-model.md`,
 *    `backend/docs/pmoc-auditoria-regulatoria.md`). Só entra recurso que existe.
 * 2. Conferir a vigência de cada referência na fonte oficial e atualizar
 *    `checkedOn` dela.
 * 3. Atualizar `PMOC_GUIDELINES.revisedOn`.
 *
 * O texto é informativo: não muda regra do PMOC, termo contratual nem fluxo de
 * aceite. Não promete certificação, conformidade integral, aprovação por órgão
 * público nem assinatura qualificada. Não fixa limite nem periodicidade.
 */

export type GuidelineBlock =
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "list"; readonly items: readonly string[] }
  | {
      readonly kind: "note";
      readonly title: string;
      readonly text: string;
    }
  | {
      readonly kind: "subsection";
      readonly title: string;
      readonly blocks: readonly GuidelineBlock[];
    };

export interface GuidelineSection {
  /** Âncora estável: links externos apontam para ela. */
  readonly id: string;
  readonly title: string;
  readonly blocks: readonly GuidelineBlock[];
}

export interface OfficialReference {
  readonly title: string;
  readonly status: "vigente" | "historica" | "consultar";
  readonly statusLabel: string;
  readonly description: string;
  /** Só fontes oficiais. */
  readonly links: readonly { readonly label: string; readonly href: string }[];
  /** Data (AAAA-MM-DD) da última conferência na fonte oficial. */
  readonly checkedOn: string;
}

const LEI_13589 =
  "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13589.htm";
const PORTARIA_3523 =
  "https://bvsms.saude.gov.br/bvs/saudelegis/gm/1998/prt3523_28_08_1998.html";
const PORTARIA_3523_ANEXO =
  "https://bvsms.saude.gov.br/bvs/saudelegis/gm/1998/anexo/anexo_prt3523_28_08_1998.pdf";
const RDC_886 =
  "https://anvisalegis.datalegis.net/action/ActionDatalegis.php?acao=abrirTextoAto&tipo=RDC&numeroAto=00000886&seqAto=000&valorAno=2024&orgao=RDC/DC/ANVISA/MS&codTipo=&desItem=&desItemFim=&cod_menu=1696&cod_modulo=134&pesquisa=true";
const ABNT_CATALOGO = "https://www.abntcatalogo.com.br/";

export const PMOC_GUIDELINES = {
  title: "Diretrizes de PMOC do Orbit",
  summary:
    "Como o Orbit apoia a elaboração, a execução e a rastreabilidade do Plano de Manutenção, Operação e Controle (PMOC) de sistemas de climatização — e o que continua a cargo do contratante e do responsável técnico.",
  /** Data (AAAA-MM-DD) da última revisão do texto. */
  revisedOn: "2026-12-05",
  sections: [
    {
      id: "o-que-e-o-pmoc",
      title: "O que é o PMOC e para que serve este documento",
      blocks: [
        {
          kind: "paragraph",
          text: "A Lei nº 13.589/2018 determina que os edifícios de uso público e coletivo com ambientes de ar interior climatizado artificialmente disponham de um Plano de Manutenção, Operação e Controle (PMOC) dos respectivos sistemas de climatização, com o objetivo de eliminar ou minimizar riscos potenciais à saúde dos ocupantes. A mesma lei exige que os sistemas e seus planos obedeçam a parâmetros de qualidade do ar definidos em regulamentação e nas normas técnicas da ABNT.",
        },
        {
          kind: "paragraph",
          text: "O Anexo I da Portaria GM/MS nº 3.523/1998 traz o modelo de PMOC que o Orbit usa como referência para organizar os registros do plano:",
        },
        {
          kind: "list",
          items: [
            "identificação do ambiente ou conjunto de ambientes;",
            "identificação do proprietário, locatário ou preposto;",
            "identificação do responsável técnico, com registro no conselho de classe e ART;",
            "relação dos ambientes climatizados: tipo de atividade, ocupantes fixos e flutuantes, área climatizada e carga térmica, com a nota de anexar o projeto de instalação;",
            "plano de manutenção e controle: descrição da atividade, periodicidade, data de execução, quem executou e quem aprovou;",
            "recomendações aos usuários em situações de falha do equipamento e outras de emergência.",
          ],
        },
        {
          kind: "paragraph",
          text: "Este documento explica como o Orbit apoia cada uma dessas etapas e deixa claro o que continua sob responsabilidade do contratante e do responsável técnico. Ele descreve a versão do Orbit em uso na data da última revisão. Ele é informativo: não altera as regras do PMOC na plataforma, os Termos de Uso, os contratos firmados nem os fluxos de aceite.",
        },
      ],
    },
    {
      id: "organizacao-do-plano",
      title: "Como o Orbit organiza o plano",
      blocks: [
        {
          kind: "subsection",
          title: "Instalação e contratante",
          blocks: [
            {
              kind: "paragraph",
              text: "Cada PMOC pertence a um cliente e a um endereço de atendimento — a instalação — e fica vinculado a uma unidade da empresa que presta o serviço. O plano registra o nome do estabelecimento e o papel de quem contrata: proprietário, locatário ou preposto.",
            },
          ],
        },
        {
          kind: "subsection",
          title: "Ambientes climatizados",
          blocks: [
            {
              kind: "paragraph",
              text: "A relação de ambientes guarda, para cada um, o nome, o tipo de atividade, os ocupantes fixos e flutuantes, a área e a carga térmica. Cada ambiente recebe um identificador permanente, que se mantém quando o plano é editado. É por ele que as avaliações de qualidade do ar apontam para o ambiente certo ao longo do tempo.",
            },
          ],
        },
        {
          kind: "subsection",
          title: "Equipamentos",
          blocks: [
            {
              kind: "paragraph",
              text: "Os equipamentos cobertos vêm do cadastro de equipamentos da empresa, com identificação, marca, modelo e localização. A cobertura é registrada equipamento por equipamento, e cada um tem a própria manutenção em cada ciclo.",
            },
          ],
        },
        {
          kind: "subsection",
          title: "Documentação do plano",
          blocks: [
            {
              kind: "list",
              items: [
                "roteiro de atividades, organizado por grupo (por exemplo, por tipo de componente);",
                "periodicidade geral do plano e, quando o responsável técnico define, periodicidade própria por atividade e por equipamento, com o registro de quem definiu e quando;",
                "recomendações para falhas e emergências;",
                "referência ao projeto de instalação, em texto. O arquivo do projeto não é anexado ao plano nesta versão;",
                "responsável técnico do plano e, quando informada, a referência à ART ou ao TRT.",
              ],
            },
            {
              kind: "paragraph",
              text: "Com esses dados, o Orbit gera o documento do plano em PDF. A ativação abre o primeiro ciclo, com data de vencimento. Quando o último equipamento do ciclo é concluído, o ciclo é encerrado e o seguinte é aberto.",
            },
          ],
        },
      ],
    },
    {
      id: "execucao-por-equipamento",
      title: "Execução por equipamento",
      blocks: [
        {
          kind: "paragraph",
          text: "Cada equipamento tem a sua execução dentro do ciclo, ligada a uma ordem de serviço. Ao iniciar, o Orbit congela o roteiro e o responsável técnico vigentes. Mudanças posteriores no plano não reescrevem uma manutenção já iniciada.",
        },
        {
          kind: "list",
          items: [
            "Data efetiva: o registro guarda o momento em que a manutenção foi realizada, informado na conclusão, e não a data prevista do ciclo.",
            "Quem realizou: o técnico de campo responsável e os auxiliares. O técnico de campo é uma função distinta do responsável técnico e não recebe a assinatura dele.",
            "Resultado de cada atividade: realizada, não realizada ou não aplicável. As duas últimas exigem justificativa, e a manutenção só é concluída com todas as atividades do roteiro respondidas.",
            "Evidências: fotos e arquivos vinculados à execução (até seis por equipamento), além das observações do técnico.",
          ],
        },
        {
          kind: "paragraph",
          text: "Depois da conclusão, o relatório de execução do equipamento reúne esses dados, o roteiro congelado e as referências às evidências.",
        },
        {
          kind: "subsection",
          title: "Avaliações de qualidade do ar",
          blocks: [
            {
              kind: "paragraph",
              text: "O plano registra as avaliações de qualidade do ar por ambiente: data da coleta, quem coletou, laboratório e número do laudo, ponto de coleta, parâmetro, valor, unidade e método. O laudo e outros arquivos podem ser anexados.",
            },
            {
              kind: "paragraph",
              text: "O Orbit não traz limites embutidos. Um resultado só é comparado com um limite quando o responsável técnico o define e cita a referência técnica que o sustenta. Sem isso, o resultado aparece como «sem referência definida». Um valor fora da referência permite abrir uma ação corretiva com responsável e prazo, acompanhada até o encerramento. Uma avaliação anulada continua no histórico, com o motivo.",
            },
          ],
        },
      ],
    },
    {
      id: "responsabilidade-tecnica",
      title: "Responsabilidade técnica e aprovação do relatório",
      blocks: [
        {
          kind: "subsection",
          title: "Responsável técnico e referência à ART ou ao TRT",
          blocks: [
            {
              kind: "paragraph",
              text: "O plano indica o responsável técnico: um membro da empresa com perfil profissional ativo na unidade, autorizado a assinar PMOC e com assinatura cadastrada no Orbit. Quando a empresa informa, o plano guarda a referência à ART ou ao TRT (tipo e número), que acompanha a execução e o relatório.",
            },
            {
              kind: "note",
              title: "A referência não substitui o registro no conselho",
              text: "O Orbit armazena a referência à ART ou ao TRT informada pela empresa. Ele não emite, não consulta e não valida esse registro junto ao conselho profissional. A conferência do perfil do profissional na plataforma também não substitui a consulta ao conselho.",
            },
          ],
        },
        {
          kind: "subsection",
          title: "Rascunho e relatório final",
          blocks: [
            {
              kind: "paragraph",
              text: "A revisão técnica vem habilitada por padrão nos novos planos. Nesses planos, quando a manutenção é concluída, o relatório fica aguardando aprovação técnica. O responsável técnico confere uma versão de rascunho, que serve só para revisão e não é publicada como documento final.",
            },
            {
              kind: "list",
              items: [
                "Só o responsável técnico registrado na execução pode aprovar. Antes, o Orbit confere a habilitação dele na unidade, o perfil profissional ativo e a assinatura ativa.",
                "A aprovação exige o aceite explícito do responsável técnico de que revisou os dados e as evidências. Ficam registrados o autor, a data, esse aceite, o código de verificação do conteúdo aprovado e a versão da assinatura. Só então o PDF final é gerado.",
                "Em vez de aprovar, o responsável técnico pode devolver o relatório para correção, com o motivo. A correção fica registrada (antes e depois), e o relatório reenviado volta para a aprovação como nova revisão. A revisão devolvida continua no histórico, marcada como sem validade, e o PDF final traz o histórico de revisões.",
              ],
            },
            {
              kind: "paragraph",
              text: "O aceite explícito se aplica aos planos com revisão habilitada. Em planos com a revisão desligada, o relatório é emitido depois do registro de campo, e a assinatura do responsável técnico não é aplicada como se ele tivesse aprovado o documento.",
            },
          ],
        },
        {
          kind: "subsection",
          title: "Assinaturas",
          blocks: [
            {
              kind: "paragraph",
              text: "As assinaturas registradas no Orbit — do responsável técnico e, quando a empresa envia o contrato do plano por link, do contratante — são registros eletrônicos da própria plataforma. Elas não são assinaturas digitais qualificadas com certificado ICP-Brasil.",
            },
          ],
        },
      ],
    },
    {
      id: "rastreabilidade",
      title: "Rastreabilidade e disponibilidade dos registros",
      blocks: [
        {
          kind: "list",
          items: [
            "Linha do tempo do plano: início e conclusão de manutenções, geração de documentos, devoluções para correção, definição de periodicidades e pedidos de dossiê, com autor e data.",
            "Histórico preservado: avaliações anuladas, periodicidades substituídas e devoluções continuam consultáveis. Um PDF emitido não é alterado depois.",
            "Separação por empresa e por unidade: cada empresa vê apenas os próprios registros, e o acesso dentro dela segue as unidades e as permissões de cada pessoa.",
            "Dossiê por instalação e período: um pacote ZIP com o documento do plano, os ciclos, as manutenções, os relatórios emitidos (arquivos originais, conferidos por código de verificação SHA-256), as avaliações de qualidade do ar com laudos e ações corretivas, as devoluções, um índice com o código de verificação de cada arquivo e uma lista do que estiver pendente.",
          ],
        },
        {
          kind: "paragraph",
          text: "O dossiê reúne o que já foi registrado e emitido. Ele não cria um documento técnico novo, e uma manutenção sem relatório emitido aparece nele como pendência, não como concluída.",
        },
      ],
    },
    {
      id: "responsabilidades",
      title: "O que cabe ao contratante e ao responsável técnico",
      blocks: [
        {
          kind: "paragraph",
          text: "O Orbit é uma ferramenta de apoio ao trabalho de quem contrata, executa e responde tecnicamente pelo PMOC. As obrigações legais continuam sendo dessas pessoas.",
        },
        {
          kind: "subsection",
          title: "Contratante (proprietário, locatário ou preposto)",
          blocks: [
            {
              kind: "list",
              items: [
                "Manter um responsável técnico habilitado quando a capacidade dos sistemas exceder 5 TR (60.000 BTU/h), como prevê o art. 6º da Portaria GM/MS nº 3.523/1998.",
                "Manter o PMOC disponível no imóvel e o registro da execução dos procedimentos.",
                "Divulgar os procedimentos e os resultados das atividades aos ocupantes. O Orbit gera os documentos, mas não faz essa divulgação.",
                "Guardar os documentos exigidos pelo prazo aplicável. Depois do encerramento da assinatura, os dados no Orbit seguem a política de retenção dos Termos de Uso, por isso guarde cópias — o dossiê ajuda nisso.",
              ],
            },
          ],
        },
        {
          kind: "subsection",
          title: "Responsável técnico",
          blocks: [
            {
              kind: "list",
              items: [
                "Definir as rotinas: atividades do roteiro, periodicidades e recomendações para falhas e emergências.",
                "Conduzir a avaliação da qualidade do ar: escolher laboratório e métodos, definir os limites aplicáveis e citar a referência técnica de cada um.",
                "Revisar, aprovar ou devolver os relatórios de execução.",
                "Providenciar e manter a ART ou o TRT junto ao conselho profissional.",
              ],
            },
          ],
        },
        {
          kind: "subsection",
          title: "Empresa que executa o serviço",
          blocks: [
            {
              kind: "list",
              items: [
                "Executar o plano como definido e registrar com fidelidade a data, o resultado de cada atividade, as justificativas e as evidências.",
                "Manter atualizados o cadastro de equipamentos, os ambientes e o perfil profissional de quem assina.",
              ],
            },
          ],
        },
        {
          kind: "note",
          title: "O que o Orbit não faz",
          text: "O Orbit não certifica instalações, não garante a conformidade integral de um PMOC, não representa aprovação de órgão público, não emite nem valida ART ou TRT, não define limites de qualidade do ar nem periodicidades, e não oferece assinatura digital qualificada.",
        },
      ],
    },
  ] satisfies readonly GuidelineSection[],
  references: [
    {
      title: "Lei nº 13.589, de 4 de janeiro de 2018",
      status: "vigente",
      statusLabel: "Vigente",
      description:
        "Obriga o PMOC nos edifícios de uso público e coletivo climatizados (art. 1º) e o cumprimento de parâmetros de qualidade do ar (art. 3º). O parágrafo único do art. 3º remete à Resolução RE nº 9/2003 «e posteriores alterações» e às normas técnicas da ABNT.",
      links: [{ label: "Texto na Presidência da República", href: LEI_13589 }],
      checkedOn: "2026-12-05",
    },
    {
      title: "Portaria GM/MS nº 3.523, de 28 de agosto de 1998",
      status: "vigente",
      statusLabel: "Sem revogação registrada",
      description:
        "Regulamento técnico de limpeza e manutenção dos sistemas de climatização. O art. 6º trata do responsável técnico e do PMOC; o Anexo I traz o modelo de PMOC usado como referência neste documento. A base oficial não registra revogação.",
      links: [
        { label: "Texto na Biblioteca Virtual em Saúde", href: PORTARIA_3523 },
        { label: "Anexo I (PDF)", href: PORTARIA_3523_ANEXO },
      ],
      checkedOn: "2026-12-05",
    },
    {
      title: "Resolução RDC Anvisa nº 886, de 10 de julho de 2024",
      status: "vigente",
      statusLabel: "Vigente",
      description:
        "Ato de revisão e consolidação normativa da Anvisa. O art. 3º, inciso XI, revoga a Resolução RE nº 9/2003. Publicada no DOU de 12/07/2024 (Seção 1), com retificação em 25/07/2024.",
      links: [
        { label: "Texto na base de legislação da Anvisa", href: RDC_886 },
      ],
      checkedOn: "2026-12-05",
    },
    {
      title: "Resolução Anvisa RE nº 9, de 16 de janeiro de 2003",
      status: "historica",
      statusLabel: "Revogada — referência histórica",
      description:
        "Resolução da Anvisa sobre qualidade do ar interior em ambientes climatizados, revogada pela RDC nº 886/2024. Aparece aqui apenas porque a Lei nº 13.589/2018 a cita. O Orbit não aplica os valores dela como limites vigentes.",
      links: [],
      checkedOn: "2026-12-05",
    },
    {
      title: "Normas técnicas da ABNT",
      status: "consultar",
      statusLabel: "Confirmar edição na ABNT",
      description:
        "A Lei nº 13.589/2018 remete às normas da ABNT sem indicar números, e a Portaria GM/MS nº 3.523/1998 cita a NBR 13971 na edição de 1997. A edição vigente e o escopo de cada norma devem ser confirmados no catálogo oficial da ABNT pelo responsável técnico. O Orbit não reproduz valores de normas da ABNT.",
      links: [{ label: "Catálogo oficial da ABNT", href: ABNT_CATALOGO }],
      checkedOn: "2026-12-05",
    },
  ] satisfies readonly OfficialReference[],
} as const;

/** O índice: as seções do texto e as referências, na ordem da página. */
export const PMOC_GUIDELINES_INDEX: readonly { id: string; title: string }[] = [
  ...PMOC_GUIDELINES.sections.map(({ id, title }) => ({ id, title })),
  { id: "referencias-oficiais", title: "Referências oficiais" },
];
