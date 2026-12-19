import { HttpStatus } from '@nestjs/common';
import {
  PUBLIC_ERROR_CODES,
  type PublicErrorCode,
} from './public-error.read-models';

export interface PublicErrorDefinition {
  readonly code: PublicErrorCode;
  readonly status: number;
  readonly message: string;
}

const entries = [
  [
    'EMAIL_VERIFICATION_REQUIRED',
    HttpStatus.UNAUTHORIZED,
    'Confirme seu e-mail para liberar o acesso ao Orbit. Abra o link recebido ou solicite um novo e-mail de confirmação.',
  ],
  [
    'ORGANIZATION_REACTIVATION_REQUIRES_SUBSCRIPTION',
    HttpStatus.CONFLICT,
    'Regularize a contratação da organização antes de reativá-la.',
  ],
  [
    'ORGANIZATION_SUSPENDED',
    HttpStatus.FORBIDDEN,
    'A organização está suspensa. Entre em contato com o responsável.',
  ],
  [
    'ORGANIZATION_UNAVAILABLE',
    HttpStatus.FORBIDDEN,
    'A organização não está disponível para operações. Entre em contato com o responsável.',
  ],
  ['VALIDATION_ERROR', HttpStatus.BAD_REQUEST, 'Revise os campos informados.'],
  [
    'PARTY_SESSION_INVALID',
    HttpStatus.UNAUTHORIZED,
    'Sua sessão expirou. Continue explorando normalmente.',
  ],
  [
    'PARTY_ATTESTATION_REQUIRED',
    HttpStatus.FORBIDDEN,
    'Não foi possível confirmar a integridade deste aplicativo. Atualize o app e tente novamente.',
  ],
  [
    'PARTY_ACCOUNT_CONFLICT',
    HttpStatus.CONFLICT,
    'Esta conta já está vinculada a outro e-mail.',
  ],
  [
    'PARTY_ACCOUNT_CODE_INVALID',
    HttpStatus.BAD_REQUEST,
    'Código inválido. Confira o código enviado para o seu e-mail.',
  ],
  [
    'PARTY_ACCOUNT_CODE_EXPIRED',
    HttpStatus.BAD_REQUEST,
    'O código expirou. Solicite um novo código.',
  ],
  [
    'PARTY_ACCOUNT_UNAVAILABLE',
    HttpStatus.SERVICE_UNAVAILABLE,
    'A criação de conta está temporariamente indisponível. Continue explorando e tente mais tarde.',
  ],
  [
    'PARTY_LEGAL_VERSION_OUTDATED',
    HttpStatus.BAD_REQUEST,
    'Aceite a versão atual dos Termos de Uso e da Política de Privacidade.',
  ],
  [
    'CONNECT_PROFILE_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Este perfil não está disponível no Orbit Connect.',
  ],
  [
    'CONNECT_PROFILE_UNAVAILABLE',
    HttpStatus.FORBIDDEN,
    'Este perfil não está disponível no Orbit Connect no momento.',
  ],
  [
    'CONNECT_PROFILE_INCOMPLETE',
    HttpStatus.BAD_REQUEST,
    'Complete o perfil antes de publicar: descrição, especialidades, serviços, horários e áreas de atendimento.',
  ],
  [
    'CONNECT_VERSION_CONFLICT',
    HttpStatus.CONFLICT,
    'O perfil foi alterado em outra tela. Recarregue para ver a versão mais recente.',
  ],
  [
    'CONNECT_NOT_ELIGIBLE',
    HttpStatus.FORBIDDEN,
    'A assinatura atual não permite publicar no Orbit Connect.',
  ],
  [
    'CONNECT_UNIT_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Você não tem acesso ao perfil desta unidade.',
  ],
  [
    'CONNECT_LOCATION_INVALID',
    HttpStatus.BAD_REQUEST,
    'Confira a localização: o ponto ou a área precisa estar no Brasil, formar uma área válida e respeitar os limites de tamanho e de precisão.',
  ],
  [
    'CONNECT_TAXONOMY_INVALID',
    HttpStatus.BAD_REQUEST,
    'Escolha opções da lista do Orbit Connect.',
  ],
  [
    'CONNECT_SLUG_TAKEN',
    HttpStatus.CONFLICT,
    'Este endereço público já está em uso. Escolha outro.',
  ],
  [
    'CONNECT_SLUG_LOCKED',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'O endereço público não muda depois da primeira publicação.',
  ],
  [
    'CONNECT_TRANSITION_INVALID',
    HttpStatus.CONFLICT,
    'Esta ação não está disponível no estado atual do perfil.',
  ],
  [
    'CONNECT_VIEWPORT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Não foi possível ler a área do mapa.',
  ],
  [
    'CONNECT_VIEWPORT_TOO_LARGE',
    HttpStatus.BAD_REQUEST,
    'Aproxime o mapa para ver as empresas.',
  ],
  [
    'CONNECT_REQUEST_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Solicitação não encontrada.',
  ],
  [
    'CONNECT_REQUEST_VERSION_CONFLICT',
    HttpStatus.CONFLICT,
    'A solicitação foi alterada em outra tela. Atualize para ver a versão mais recente.',
  ],
  [
    'CONNECT_REQUEST_TRANSITION_INVALID',
    HttpStatus.CONFLICT,
    'Esta ação não está disponível no estado atual da solicitação.',
  ],
  [
    'CONNECT_REQUEST_INCOMPLETE',
    HttpStatus.BAD_REQUEST,
    'Complete a solicitação antes de enviar: serviço, descrição, local no mapa e bairro ou cidade.',
  ],
  [
    'CONNECT_REQUEST_OUTSIDE_COVERAGE',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta empresa não atende o local informado. Escolha outra empresa ou ajuste o local.',
  ],
  [
    'CONNECT_REQUEST_SERVICE_NOT_OFFERED',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta empresa não oferece o serviço ou o equipamento escolhido.',
  ],
  [
    'CONNECT_REQUEST_NOT_ACCEPTING',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta empresa não está recebendo solicitações no momento.',
  ],
  [
    'CONNECT_REQUEST_LIMIT_REACHED',
    HttpStatus.TOO_MANY_REQUESTS,
    'Você atingiu o limite de solicitações por enquanto. Acompanhe as que já enviou ou tente mais tarde.',
  ],
  [
    'CONNECT_REQUEST_DUPLICATE_OPEN',
    HttpStatus.CONFLICT,
    'Você já tem uma solicitação aberta para esta empresa. Acompanhe-a na aba Pedidos.',
  ],
  [
    'CONNECT_REQUEST_ATTACHMENT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Envie até 4 fotos válidas (JPEG, PNG, WebP ou HEIC).',
  ],
  [
    'CONNECT_REGIONAL_UNAVAILABLE',
    HttpStatus.FORBIDDEN,
    'O pedido para várias empresas da região ainda não está disponível. Escolha uma empresa no mapa.',
  ],
  [
    'CONNECT_CONVERSATION_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Conversa não encontrada.',
  ],
  [
    'CONNECT_CONVERSATION_READ_ONLY',
    HttpStatus.CONFLICT,
    'Esta conversa está somente para leitura.',
  ],
  [
    'CONNECT_MESSAGE_INVALID',
    HttpStatus.BAD_REQUEST,
    'Confira a mensagem: até 2.000 caracteres e poucos links.',
  ],
  [
    'CONNECT_MESSAGE_RATE_LIMITED',
    HttpStatus.TOO_MANY_REQUESTS,
    'Muitas mensagens em pouco tempo. Aguarde um pouco para enviar de novo.',
  ],
  [
    'CONNECT_MESSAGE_AWAITING_REPLY',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Aguarde a resposta da empresa antes de enviar mais mensagens.',
  ],
  [
    'CONNECT_ATTACHMENT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Envie uma imagem (JPEG, PNG, WebP ou HEIC) ou um PDF sem senha, de até 700 KB e 20 páginas.',
  ],
  [
    'CONNECT_ATTACHMENT_LIMIT_REACHED',
    HttpStatus.TOO_MANY_REQUESTS,
    'Limite diário de anexos desta conversa atingido.',
  ],
  [
    'CONNECT_REPORT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Escolha um motivo e, se quiser, uma mensagem da outra parte desta conversa.',
  ],
  [
    'CONNECT_PROVIDER_TERMS_REQUIRED',
    HttpStatus.FORBIDDEN,
    'Aceite os termos do prestador do Orbit Connect para continuar.',
  ],
  [
    'CONNECT_PROVIDER_TERMS_NOT_PUBLISHED',
    HttpStatus.CONFLICT,
    'Os termos do prestador ainda não foram publicados.',
  ],
  [
    'CONNECT_PROVIDER_TERMS_VERSION_INVALID',
    HttpStatus.CONFLICT,
    'Esta versão dos termos não é a vigente. Atualize a página.',
  ],
  [
    'CONNECT_PROPOSAL_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Proposta não encontrada.',
  ],
  [
    'CONNECT_PROPOSAL_INVALID',
    HttpStatus.BAD_REQUEST,
    'Revise os campos destacados da proposta.',
  ],
  [
    'CONNECT_PROPOSAL_NOT_SENDABLE',
    HttpStatus.CONFLICT,
    'A proposta ainda não pode ser enviada. Revise os campos destacados.',
  ],
  [
    'CONNECT_PROPOSAL_NOT_EDITABLE',
    HttpStatus.CONFLICT,
    'Esta versão já foi enviada e não pode mais ser alterada. Crie uma nova versão.',
  ],
  [
    'CONNECT_PROPOSAL_STALE',
    HttpStatus.CONFLICT,
    'A proposta mudou desde que você abriu. Atualize e confira de novo.',
  ],
  [
    'CONNECT_PROPOSAL_EXPIRED',
    HttpStatus.CONFLICT,
    'Esta proposta passou da validade. Peça uma nova versão à empresa.',
  ],
  [
    'CONNECT_PROPOSAL_SUPERSEDED',
    HttpStatus.CONFLICT,
    'Existe uma versão mais nova desta proposta.',
  ],
  [
    'CONNECT_PROPOSAL_WITHDRAWN',
    HttpStatus.CONFLICT,
    'A empresa retirou esta proposta.',
  ],
  [
    'CONNECT_PROPOSAL_NOT_LIVE',
    HttpStatus.CONFLICT,
    'Esta proposta não está mais aberta.',
  ],
  [
    'CONNECT_OPPORTUNITY_CLOSED',
    HttpStatus.CONFLICT,
    'Esta solicitação não está mais aberta.',
  ],
  [
    'CONNECT_OPPORTUNITY_CONTRACTED',
    HttpStatus.CONFLICT,
    'Esta solicitação já foi contratada.',
  ],
  [
    'CONNECT_ACCOUNT_REQUIRED',
    HttpStatus.FORBIDDEN,
    'Para contratar, confirme seu e-mail e crie sua conta.',
  ],
  [
    'CONNECT_COMPANY_INELIGIBLE',
    HttpStatus.CONFLICT,
    'A empresa não pode receber contratações pelo Connect no momento.',
  ],
  [
    'CONNECT_CONTRACT_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Contratação não encontrada.',
  ],
  [
    'CONNECT_CONTRACT_NOT_ACTIVE',
    HttpStatus.CONFLICT,
    'Esta contratação não está mais ativa.',
  ],
  [
    'CONNECT_CONTACT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Revise os dados de contato e o endereço.',
  ],
  [
    'CONNECT_ERP_CONVERSION_IN_PROGRESS',
    HttpStatus.CONFLICT,
    'Outra conversão desta contratação está em andamento. Aguarde alguns instantes.',
  ],
  [
    'SALE_STOCK_INSUFFICIENT',
    HttpStatus.CONFLICT,
    'O estoque de um dos produtos mudou. Confira as quantidades disponíveis nesta unidade e tente novamente.',
  ],
  [
    'SALE_PAYMENT_TOTAL_MISMATCH',
    HttpStatus.BAD_REQUEST,
    'A soma dos pagamentos deve ser igual ao total da venda.',
  ],
  [
    'SALE_CONFIRMATION_CHANGED',
    HttpStatus.CONFLICT,
    'A confirmação já foi usada com outros dados. Feche o formulário e consulte a lista de vendas.',
  ],
  [
    'SALE_RECEIPT_DATE_INVALID',
    HttpStatus.BAD_REQUEST,
    'A data do recebimento deve ser hoje ou uma data anterior.',
  ],
  [
    'PUBLIC_CONTACT_CONFLICT',
    HttpStatus.CONFLICT,
    'A mensagem foi alterada durante uma tentativa anterior. Recarregue o formulário e envie novamente.',
  ],
  [
    'PUBLIC_CONTACT_UNAVAILABLE',
    HttpStatus.SERVICE_UNAVAILABLE,
    'O formulário está temporariamente indisponível. Tente novamente mais tarde.',
  ],
  [
    'PASSWORD_RESET_INVALID',
    HttpStatus.BAD_REQUEST,
    'Este link de recuperação é inválido, expirou ou já foi utilizado. Solicite um novo link.',
  ],
  [
    'MOBILE_PUSH_UPGRADE_REQUIRED',
    HttpStatus.BAD_REQUEST,
    'Atualize o Orbit para ativar os avisos neste aparelho.',
  ],
  [
    'UNAUTHORIZED',
    HttpStatus.UNAUTHORIZED,
    'Sua sessão não é válida ou expirou.',
  ],
  /*
   * Credencial errada não é sessão expirada.
   *
   * As duas saíam como `UNAUTHORIZED`, com a mensagem "Sua sessão não é válida ou
   * expirou" — dita a quem está na tela de login, onde ninguém tem sessão. Quem
   * errou a senha lia que o problema era a sessão e ficava limpando cookie; quem
   * tinha sessão velha lia a mesma frase e trocava a senha. Nenhuma das duas
   * pessoas sabia o que fazer.
   *
   * Não vaza nada: a frase não diz se o e-mail existe.
   */
  [
    'INVALID_CREDENTIALS',
    HttpStatus.UNAUTHORIZED,
    'E-mail ou senha incorretos.',
  ],
  /*
   * A trava por tentativas tem mensagem própria, e isto é uma escolha.
   *
   * Dizer "aguarde" confirma que a conta existe — informação que a frase
   * anterior não dá. A alternativa é pior: com "e-mail ou senha incorretos", uma
   * pessoa travada continua digitando a senha certa e recebendo erro, sem
   * nenhuma pista de que só precisa esperar. Quem controla a força bruta aqui é o
   * limite de tentativas, não a ambiguidade da mensagem.
   */
  [
    'ACCOUNT_LOCKED',
    HttpStatus.UNAUTHORIZED,
    'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.',
  ],
  [
    'MFA_REQUIRED',
    HttpStatus.UNAUTHORIZED,
    'Informe o código do seu autenticador.',
  ],
  /*
   * Código errado é diferente de credencial errada.
   *
   * Sem este código, o TOTP inválido saía como `UNAUTHORIZED` — "sua sessão não
   * é válida ou expirou", numa tela onde ninguém tem sessão ainda. A pessoa lia
   * que o problema era a senha e trocava a senha.
   *
   * Não vaza nada: quem chega aqui já provou a senha.
   */
  [
    'MFA_INVALID',
    HttpStatus.UNAUTHORIZED,
    'O código do autenticador não confere. Tente o próximo código.',
  ],
  [
    'BIOMETRIC_INVALID',
    HttpStatus.UNAUTHORIZED,
    'Biometria não reconhecida. Entre com a senha.',
  ],
  [
    'BIOMETRIC_CHALLENGE_EXPIRED',
    HttpStatus.UNAUTHORIZED,
    'A confirmação expirou. Tente de novo.',
  ],
  [
    'BIOMETRIC_REGISTRATION_INVALID',
    HttpStatus.BAD_REQUEST,
    'Não foi possível confirmar a biometria deste aparelho.',
  ],
  [
    'FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Você não tem permissão para realizar esta ação.',
  ],
  [
    'SECURITY_CONFIRMATION_REQUIRED',
    HttpStatus.FORBIDDEN,
    'Confirme sua identidade para concluir esta ação.',
  ],
  [
    'SECURITY_PASSWORD_INVALID',
    HttpStatus.FORBIDDEN,
    'Confira a senha atual e tente novamente.',
  ],
  [
    'SECURITY_MFA_INVALID',
    HttpStatus.FORBIDDEN,
    'Informe um código válido do aplicativo autenticador.',
  ],
  [
    'ATTENDANCE_NOT_ASSIGNED',
    HttpStatus.FORBIDDEN,
    'Esta ação é reservada ao técnico atribuído ao atendimento. Se precisar executá-la, peça ao responsável pela organização para conferir a atribuição.',
  ],
  [
    'PMOC_ACTION_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Seu acesso não permite esta ação no PMOC. Se precisar realizá-la, peça ao responsável pela organização para revisar suas permissões.',
  ],
  [
    'PMOC_TECHNICAL_REVIEW_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Somente o responsável técnico desta execução pode revisar e aprovar o relatório.',
  ],
  [
    'PMOC_TECHNICAL_REVIEW_PENDING',
    HttpStatus.CONFLICT,
    'Aguarde a aprovação do responsável técnico para emitir o relatório de PMOC.',
  ],
  [
    'PMOC_REPORT_MANAGED',
    HttpStatus.CONFLICT,
    'Gerencie este relatório a partir da execução do PMOC.',
  ],
  [
    'PMOC_REVIEW_CREDENTIAL_REQUIRED',
    HttpStatus.CONFLICT,
    'Cadastre um registro profissional ativo e compatível com a ART ou o TRT para aprovar o relatório.',
  ],
  [
    'PMOC_REVIEW_SIGNATURE_REQUIRED',
    HttpStatus.CONFLICT,
    'Cadastre uma assinatura ativa em Minha Conta antes de aprovar o relatório.',
  ],
  [
    'PMOC_ATTENDANCE_UNAVAILABLE',
    HttpStatus.CONFLICT,
    'Não é possível iniciar este atendimento. Atualize a página e confira se o PMOC está ativo e o ciclo está em aberto.',
  ],
  [
    'PMOC_EQUIPMENT_INACTIVE',
    HttpStatus.CONFLICT,
    'O equipamento está inativo. Peça ao responsável pela organização para revisar o cadastro antes de iniciar.',
  ],
  [
    'PMOC_TECHNICAL_RESPONSIBLE_REQUIRED',
    HttpStatus.BAD_REQUEST,
    'Defina um Responsável Técnico habilitado na unidade deste PMOC. Confira o cadastro em Equipe e edite o plano.',
  ],
  [
    'PMOC_AIR_QUALITY_PARAMETER_LABEL_REQUIRED',
    HttpStatus.BAD_REQUEST,
    'Informe o nome do parâmetro medido.',
  ],
  [
    'PMOC_AIR_QUALITY_LIMIT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Revise o limite: informe o mínimo, o máximo ou os dois, e a referência técnica que o sustenta.',
  ],
  [
    'PMOC_AIR_QUALITY_COLLECTED_AT_INVALID',
    HttpStatus.BAD_REQUEST,
    'Revise a data da coleta. Ela não pode estar no futuro.',
  ],
  [
    'PMOC_AIR_QUALITY_ENVIRONMENT_UNKNOWN',
    HttpStatus.BAD_REQUEST,
    'O ambiente informado não está cadastrado neste PMOC. Atualize a documentação técnica do plano e tente de novo.',
  ],
  [
    'PMOC_AIR_QUALITY_LIMIT_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Somente o responsável técnico do PMOC pode definir limites de qualidade do ar.',
  ],
  [
    'PMOC_AIR_QUALITY_ASSESSMENT_VOIDED',
    HttpStatus.CONFLICT,
    'Esta avaliação foi anulada e não aceita alterações.',
  ],
  [
    'PMOC_AIR_QUALITY_ACTION_RESOLVED',
    HttpStatus.CONFLICT,
    'Esta ação corretiva já foi encerrada.',
  ],
  [
    'PMOC_AIR_QUALITY_VERIFICATION_INVALID',
    HttpStatus.BAD_REQUEST,
    'A verificação precisa ser uma avaliação válida deste PMOC, coletada depois da medição corrigida.',
  ],
  [
    'PMOC_AIR_QUALITY_COLLECTOR_REQUIRED',
    HttpStatus.BAD_REQUEST,
    'Informe quem fez a coleta.',
  ],
  [
    'PMOC_AIR_QUALITY_MEMBER_UNKNOWN',
    HttpStatus.BAD_REQUEST,
    'A pessoa informada não faz parte da equipe desta organização.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_MISSING',
    HttpStatus.CONFLICT,
    'Prepare o laudo desta avaliação antes de aprová-lo.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_OUTDATED',
    HttpStatus.CONFLICT,
    'Este laudo foi preparado no modelo anterior. Atualize-o com a avaliação antes de aprovar.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_APPROVED',
    HttpStatus.CONFLICT,
    'Este laudo já foi aprovado pelo responsável técnico e não pode ser refeito.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Somente o responsável técnico do plano, ou o proprietário com a responsabilidade técnica ativa, aprova o laudo de qualidade do ar.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_INCOMPLETE',
    HttpStatus.CONFLICT,
    'Escreva o parecer técnico (e os demais campos obrigatórios) antes de aprovar o laudo.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_NOT_APPROVED',
    HttpStatus.CONFLICT,
    'O PDF do laudo é emitido depois da aprovação do responsável técnico.',
  ],
  [
    'PMOC_AIR_QUALITY_REPORT_MANAGED',
    HttpStatus.CONFLICT,
    'O andamento deste laudo é controlado na avaliação de qualidade do ar do PMOC: o responsável técnico aprova e emite por lá.',
  ],
  [
    'PMOC_ACTIVITY_FREQUENCY_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Somente o responsável técnico do PMOC pode definir a periodicidade das atividades.',
  ],
  [
    'PMOC_ACTIVITY_UNKNOWN',
    HttpStatus.BAD_REQUEST,
    'Esta atividade não está no roteiro atual do plano. Atualize a página e escolha uma atividade da lista.',
  ],
  [
    'PMOC_ACTIVITY_COVERAGE_UNKNOWN',
    HttpStatus.BAD_REQUEST,
    'O equipamento informado não está coberto por este plano.',
  ],
  [
    'PMOC_ACTIVITY_FREQUENCY_REVOKED',
    HttpStatus.CONFLICT,
    'Esta periodicidade já foi revogada. Atualize a página para ver a vigente.',
  ],
  [
    'PMOC_REPORT_NOT_UNDER_REVIEW',
    HttpStatus.CONFLICT,
    'Este relatório não está aguardando aprovação técnica. Atualize a tela.',
  ],
  [
    'PMOC_REPORT_NOT_RETURNED',
    HttpStatus.CONFLICT,
    'Este relatório não está devolvido para correção. Atualize a tela.',
  ],
  [
    'PMOC_REPORT_CORRECTION_EMPTY',
    HttpStatus.BAD_REQUEST,
    'Nada mudou em relação ao relatório devolvido.',
  ],
  [
    'PMOC_REPORT_CORRECTION_FORBIDDEN',
    HttpStatus.FORBIDDEN,
    'Somente o técnico escalado ou o proprietário corrige o relatório devolvido.',
  ],
  [
    'PMOC_REPORT_RETURNED',
    HttpStatus.CONFLICT,
    'Este relatório foi devolvido para correção e não pode ser emitido.',
  ],
  [
    'PMOC_DOSSIER_PERIOD_INVALID',
    HttpStatus.BAD_REQUEST,
    'Período inválido para o dossiê: use datas reais, até hoje e no máximo cinco anos.',
  ],
  [
    'OPERATION_PERIOD_EMPTY',
    HttpStatus.BAD_REQUEST,
    'Nenhuma ordem de serviço concluída neste período.',
  ],
  [
    'PREVENTIVE_CHECKLIST_NOT_GENERAL',
    HttpStatus.BAD_REQUEST,
    'Desmarque Checklist geral. Adicione este roteiro de manutenção preventiva manualmente quando ele se aplicar à OS.',
  ],
  [
    'QUOTE_PROPOSAL_UNAVAILABLE',
    HttpStatus.CONFLICT,
    'Esta proposta expirou ou foi substituída. Volte a Documentos no app ou peça o link atualizado.',
  ],
  [
    'QUOTE_DOCUMENT_INTEGRITY',
    HttpStatus.CONFLICT,
    'Não foi possível verificar a integridade deste orçamento. Solicite o documento à empresa.',
  ],
  /**
   * A credencial está certa; o lugar é que não.
   *
   * Precisa de código próprio porque a tela reage diferente: um `FORBIDDEN`
   * genérico na entrada faz a pessoa tentar a senha de novo, e a senha não tem
   * nada de errado. A mensagem diz onde a conta funciona, que é a única coisa
   * útil a fazer — e não vaza nada, porque quem a lê já se autenticou.
   */
  [
    'SURFACE_NOT_ALLOWED',
    HttpStatus.FORBIDDEN,
    'Esta conta é do aplicativo Orbit de campo e não acessa o painel web.',
  ],
  /**
   * O período acabou; a permissão nunca foi o problema.
   *
   * Código próprio para que a tela ofereça a ação que resolve — escolher um
   * plano — em vez de mandar a pessoa procurar um administrador.
   */
  [
    'SUBSCRIPTION_EXPIRED',
    HttpStatus.PAYMENT_REQUIRED,
    'Sua assinatura está vencida. Escolha um plano para voltar a usar o Orbit.',
  ],
  [
    'SUBSCRIPTION_PAYMENT_REQUIRED',
    HttpStatus.PAYMENT_REQUIRED,
    'Conclua o pagamento do plano para liberar o acesso ao Orbit.',
  ],
  [
    'ENTITY_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'O recurso solicitado não foi encontrado.',
  ],
  [
    'CONFLICT',
    HttpStatus.CONFLICT,
    'Não foi possível concluir por causa de um conflito nos dados.',
  ],
  [
    'RESOURCE_VERSION_CONFLICT',
    HttpStatus.CONFLICT,
    'Os dados foram alterados. Atualize e tente novamente.',
  ],
  [
    'OPERATION_COMPLETED_RESCHEDULE',
    HttpStatus.CONFLICT,
    'Uma operação concluída não pode ser reagendada. O proprietário pode reabri-la em Alterar status.',
  ],
  [
    'SCHEDULING_CONFLICT',
    HttpStatus.CONFLICT,
    'Há um conflito na agenda da equipe ou dos recursos selecionados. Verifique também os intervalos de até 10 minutos e confirme se deseja agendar mesmo assim.',
  ],
  [
    'REGISTRATION_DOCUMENT_ALREADY_EXISTS',
    HttpStatus.CONFLICT,
    'Este CPF ou CNPJ já está vinculado a uma conta do Orbit. Entre na conta existente para continuar a assinatura ou cadastrar outras organizações, conforme os limites do plano. Se precisar de ajuda para recuperar o acesso, contate o suporte.',
  ],
  [
    'REGISTRATION_CHALLENGE_FAILED',
    HttpStatus.FORBIDDEN,
    'Não foi possível verificar a proteção do cadastro. Tente novamente.',
  ],
  [
    'REGISTRATION_EMAIL_DISPOSABLE',
    HttpStatus.BAD_REQUEST,
    'Use um e-mail permanente para receber o link de confirmação.',
  ],
  [
    'REGISTRATION_EMAIL_DOMAIN_INVALID',
    HttpStatus.BAD_REQUEST,
    'Não foi possível validar o domínio deste e-mail. Confira o endereço e tente novamente.',
  ],
  [
    'REGISTRATION_EMAIL_ALREADY_EXISTS',
    HttpStatus.CONFLICT,
    'Este e-mail já está cadastrado no Orbit. Entre na sua conta ou recupere a senha. Para uma nova conta com outro CPF ou CNPJ, informe outro e-mail.',
  ],
  [
    'REGISTRATION_ORGANIZATION_NAME_UNAVAILABLE',
    HttpStatus.CONFLICT,
    'Já existe uma conta com este nome de organização. Informe outro nome para continuar; a razão social pode ser mantida.',
  ],
  [
    'REGISTRATION_CONFLICT',
    HttpStatus.CONFLICT,
    'Um dado deste cadastro já está em uso. Se você já possui uma conta, entre para continuar a assinatura. Caso contrário, contate o suporte para identificar o cadastro existente.',
  ],
  [
    'REGISTRATION_USE_EXISTING_ACCOUNT',
    HttpStatus.CONFLICT,
    'Cadastre outras organizações em Configurações > Organização na sua conta existente, conforme os limites da assinatura.',
  ],
  [
    'LEGAL_DOCUMENT_VERSION_MISMATCH',
    HttpStatus.CONFLICT,
    'Os documentos legais foram atualizados durante o cadastro. Atualize a página, leia a versão vigente e aceite novamente para continuar.',
  ],
  [
    'BUSINESS_UNIT_NAME_ALREADY_EXISTS',
    HttpStatus.CONFLICT,
    'Já existe uma organização com este nome na sua conta. Informe um nome fantasia diferente para identificá-la; o CPF ou CNPJ pode ser o mesmo.',
  ],
  [
    'STALE_VERSION',
    HttpStatus.CONFLICT,
    'Os dados foram alterados. Atualize e tente novamente.',
  ],
  [
    'IDEMPOTENCY_MISMATCH',
    HttpStatus.CONFLICT,
    'Esta ação já foi enviada com outros dados. Atualize a tela e tente novamente.',
  ],
  [
    'BUSINESS_RULE_VIOLATION',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Não foi possível concluir esta ação.',
  ],
  [
    'REQUEST_REJECTED',
    HttpStatus.BAD_REQUEST,
    'Não foi possível processar a solicitação.',
  ],
  [
    'RATE_LIMITED',
    HttpStatus.TOO_MANY_REQUESTS,
    'Muitas tentativas. Aguarde e tente novamente.',
  ],
  [
    'CUSTOMER_DOCUMENT_ALREADY_EXISTS',
    HttpStatus.CONFLICT,
    'Já existe um cliente cadastrado com este CPF ou CNPJ.',
  ],
  [
    'CUSTOMER_PRIMARY_CONTACT_ALREADY_EXISTS',
    HttpStatus.CONFLICT,
    'Este cliente já possui um contato principal.',
  ],
  [
    'WALK_IN_CUSTOMER_DOCUMENT_EXISTS',
    HttpStatus.CONFLICT,
    'Já existe um cliente com este CPF ou CNPJ. Volte à etapa Origem, escolha “Criar para cliente existente” e selecione o cadastro. Se ele estiver inativo, solicite a reativação ao responsável.',
  ],
  [
    'WALK_IN_ASSET_IDENTIFIER_EXISTS',
    HttpStatus.CONFLICT,
    'Já existe um equipamento com este identificador. Volte à etapa Equipamentos e selecione o equipamento cadastrado ou corrija o identificador informado.',
  ],
  [
    'WALK_IN_ASSET_SERIAL_EXISTS',
    HttpStatus.CONFLICT,
    'Já existe um equipamento com este número de série. Volte à etapa Equipamentos e selecione o equipamento cadastrado ou corrija o número de série informado.',
  ],
  [
    'WALK_IN_CONFLICT',
    HttpStatus.CONFLICT,
    'Não foi possível abrir o atendimento porque um dos dados já está em uso. Confira o CPF ou CNPJ do cliente e os identificadores dos equipamentos antes de tentar novamente.',
  ],
  [
    'PORTAL_INVITATION_INVALID',
    HttpStatus.CONFLICT,
    'O convite não é válido ou expirou.',
  ],
  [
    'PORTAL_RESET_INVALID',
    HttpStatus.CONFLICT,
    'O link de recuperação não é válido ou expirou.',
  ],
  [
    'SERVICE_REQUEST_NOT_EDITABLE',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Este chamado já foi analisado pela equipe e não pode mais ser editado. Envie uma mensagem no chamado.',
  ],
  [
    'SERVICE_REQUEST_CLOSED',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Este chamado está encerrado. Abra um novo chamado se precisar.',
  ],
  [
    'PORTAL_ACCESS_EXISTS',
    HttpStatus.CONFLICT,
    'Este cliente já tem um acesso. Gere uma nova senha ou desative o acesso atual.',
  ],
  [
    'PORTAL_EMAIL_TAKEN',
    HttpStatus.CONFLICT,
    'Este endereço já está em uso por outro cliente ou por alguém da equipe. Escolha outro nome de acesso.',
  ],
  [
    'PORTAL_ACCESS_LOCAL_PART_INVALID',
    HttpStatus.BAD_REQUEST,
    'Informe um nome de acesso com letras ou números.',
  ],
  [
    'PORTAL_EMAIL_DELIVERY_UNAVAILABLE',
    HttpStatus.CONFLICT,
    'O envio de e-mail do portal não está disponível. O acesso do cliente é criado pelo responsável, com senha temporária.',
  ],
  [
    'ARTIFACT_EXECUTION_INCOMPLETE',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Conclua os campos e as assinaturas obrigatórias antes de continuar.',
  ],
  [
    'ARTIFACT_EXECUTION_NOT_EDITABLE',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta execução de artefato não pode mais ser editada.',
  ],
  [
    'INVALID_ARTIFACT_EXECUTION_TRANSITION',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta mudança de status não é permitida para a execução de artefato.',
  ],
  [
    'RENDERER_NOT_SUPPORTED',
    HttpStatus.BAD_REQUEST,
    'O formato de documento solicitado não está disponível.',
  ],
  [
    'SIGNATURE_MISSING',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'A assinatura profissional necessária ainda não está disponível.',
  ],
  [
    'SERVICE_REQUEST_NOT_CANCELLABLE',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Este Chamado não pode mais ser cancelado.',
  ],
  [
    'SERVICE_REQUEST_INVALID_TRANSITION',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta mudança de status não é permitida para o Chamado.',
  ],
  [
    'SERVICE_REQUEST_CONVERSION_NOT_ALLOWED',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Este Chamado não pode ser convertido em Operação.',
  ],
  [
    'SERVICE_REQUEST_ALREADY_CONVERTED',
    HttpStatus.CONFLICT,
    'Este Chamado já possui uma Operação vinculada.',
  ],
  [
    'CANCELLATION_NOT_ALLOWED',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Este Chamado não pode mais ser cancelado.',
  ],
  [
    'INVALID_STATUS_TRANSITION',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Esta mudança de status não é permitida para o Chamado.',
  ],
  [
    'CONVERSION_NOT_ALLOWED',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Este Chamado não pode ser convertido em Operação.',
  ],
  [
    'REQUEST_ALREADY_CONVERTED',
    HttpStatus.CONFLICT,
    'Este Chamado já possui uma Operação vinculada.',
  ],
  [
    'BUSINESS_UNIT_SCOPE_MISMATCH',
    HttpStatus.CONFLICT,
    'A unidade informada não pertence ao escopo deste Chamado.',
  ],
  [
    // 403: a organização não contratou a área. Não é falta de permissão da
    // pessoa, e a copy não nomeia a capacidade interna.
    'PLAN_CAPABILITY_NOT_AVAILABLE',
    HttpStatus.FORBIDDEN,
    'Seu plano não inclui este recurso.',
  ],
  [
    // 409: teto de quantidade simultânea. A copy fala do que a pessoa vê —
    // usuários, unidades, clientes —, jamais do nome interno do recurso.
    'PLAN_LIMIT_REACHED',
    HttpStatus.CONFLICT,
    'Seu plano atingiu o limite disponível para este item.',
  ],
  [
    'PLAN_USAGE_LIMIT_REACHED',
    HttpStatus.CONFLICT,
    'Seu plano atingiu o limite mensal deste recurso.',
  ],
  [
    // 500: catálogo mal configurado é defeito nosso, e falha fechada. Nunca
    // libera recurso por omissão.
    'PLAN_CONFIGURATION_INVALID',
    HttpStatus.INTERNAL_SERVER_ERROR,
    'Não foi possível concluir a solicitação.',
  ],
  [
    // 404: a organização não tem assinatura. Não é ausência de recurso pedido,
    // é ausência de contrato — e a copy fala do que a pessoa reconhece.
    'SUBSCRIPTION_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Não encontramos uma assinatura para esta organização.',
  ],
  [
    'SUBSCRIPTION_NOT_ACTIVE',
    HttpStatus.FORBIDDEN,
    'A assinatura da sua organização não está ativa.',
  ],
  [
    'SUBSCRIPTION_INVALID_TRANSITION',
    HttpStatus.CONFLICT,
    'Esta mudança não é possível para a assinatura no estado atual.',
  ],
  [
    'PLAN_CHANGE_NOT_ALLOWED',
    HttpStatus.CONFLICT,
    'Não é possível trocar de plano agora.',
  ],
  [
    // 409 e deliberadamente vaga: dizer *por que* transformaria a resposta num
    // oráculo para descobrir quem já testou o Orbit a partir de um CNPJ.
    'TRIAL_NOT_ELIGIBLE',
    HttpStatus.CONFLICT,
    'Este período de teste não está disponível.',
  ],
  [
    // 503: a cobrança não está ligada neste ambiente. É indisponibilidade de
    // funcionalidade, não defeito — a tela precisa saber disso sem ver um erro.
    'BILLING_NOT_CONFIGURED',
    HttpStatus.SERVICE_UNAVAILABLE,
    'A cobrança não está disponível no momento.',
  ],
  [
    // 500: configuração nossa inválida. Falha fechada, e a copy não nomeia
    // preço, identificador nem provedor.
    'BILLING_CONFIGURATION_INVALID',
    HttpStatus.INTERNAL_SERVER_ERROR,
    'Não foi possível concluir a solicitação.',
  ],
  [
    'BILLING_CUSTOMER_NOT_AVAILABLE',
    HttpStatus.CONFLICT,
    'Ainda não foi possível preparar a cobrança da sua organização.',
  ],
  [
    'BILLING_CHECKOUT_NOT_ALLOWED',
    HttpStatus.CONFLICT,
    'Não é possível iniciar a contratação agora.',
  ],
  [
    // 503: o provedor não respondeu. Não é pagamento recusado, e a copy não
    // sugere que seja — o acesso de quem está em dia continua valendo.
    'BILLING_PROVIDER_UNAVAILABLE',
    HttpStatus.SERVICE_UNAVAILABLE,
    'A cobrança está indisponível no momento. Tente novamente em instantes.',
  ],
  [
    'BILLING_WEBHOOK_INVALID',
    HttpStatus.BAD_REQUEST,
    'Revise os campos informados.',
  ],
  [
    'EVIDENCE_LIMIT_REACHED',
    HttpStatus.CONFLICT,
    'O limite de evidências desta execução foi atingido.',
  ],
  [
    'UPLOAD_EXPIRED',
    HttpStatus.CONFLICT,
    'O prazo para envio do arquivo expirou. Inicie um novo envio.',
  ],
  ['FILE_INVALID', HttpStatus.BAD_REQUEST, 'O arquivo informado não é válido.'],
  [
    'FILE_TOO_LARGE',
    HttpStatus.BAD_REQUEST,
    'O arquivo excede o tamanho permitido.',
  ],
  [
    'PAYLOAD_TOO_LARGE',
    HttpStatus.PAYLOAD_TOO_LARGE,
    'O arquivo excede o tamanho permitido.',
  ],
  [
    'STORAGE_SIGNATURE_INVALID',
    HttpStatus.FORBIDDEN,
    'O link do arquivo não é válido ou expirou.',
  ],
  [
    'INTERNAL_ERROR',
    HttpStatus.INTERNAL_SERVER_ERROR,
    'Não foi possível concluir a solicitação.',
  ],
  [
    'INTERNAL_SERVER_ERROR',
    HttpStatus.INTERNAL_SERVER_ERROR,
    'Não foi possível concluir a solicitação.',
  ],
  [
    'SERVICE_UNAVAILABLE',
    HttpStatus.SERVICE_UNAVAILABLE,
    'O serviço está temporariamente indisponível. Tente novamente.',
  ],
] as const satisfies readonly (readonly [PublicErrorCode, number, string])[];

function buildCatalog(): ReadonlyMap<PublicErrorCode, PublicErrorDefinition> {
  const catalog = new Map<PublicErrorCode, PublicErrorDefinition>();
  for (const [code, status, message] of entries) {
    if (catalog.has(code))
      throw new Error(`Duplicate public error code: ${code}`);
    catalog.set(code, Object.freeze({ code, status, message }));
  }
  const missing = PUBLIC_ERROR_CODES.filter((code) => !catalog.has(code));
  if (missing.length > 0) {
    throw new Error(`Missing public error definitions: ${missing.join(', ')}`);
  }
  return catalog;
}

export const PUBLIC_ERROR_CATALOG = buildCatalog();

export function publicErrorDefinition(
  code: PublicErrorCode,
): PublicErrorDefinition {
  return PUBLIC_ERROR_CATALOG.get(code)!;
}
