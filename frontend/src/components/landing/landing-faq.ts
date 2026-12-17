/**
 * Perguntas frequentes da landing.
 *
 * Servem a quem chega pela busca com uma dúvida concreta ("software para
 * empresa de ar-condicionado", "app de ordem de serviço offline", "sistema de
 * PMOC") e respondem no vocabulário dessa busca. O mesmo texto alimenta os
 * dados estruturados `FAQPage` em `@/lib/seo`: a resposta marcada para o
 * Google precisa ser a que a página mostra.
 *
 * Só o que o produto faz hoje. Sem números, sem "conforme a norma" e sem
 * prazos de avaliação — esses mudam e moram na página de planos.
 */
export const LANDING_FAQ = [
  {
    pergunta: "O Orbit serve para empresa de refrigeração e climatização?",
    resposta:
      "Sim. O Orbit é um software de gestão feito para prestadoras de serviços de refrigeração, climatização e ar-condicionado (HVAC-R): instalação, manutenção preventiva e corretiva, PMOC e visitas técnicas recorrentes, com clientes e equipamentos no mesmo cadastro.",
  },
  {
    pergunta: "Como o Orbit ajuda a manter o PMOC dos clientes em dia?",
    resposta:
      "O plano de manutenção vira rotina: as visitas do período já nascem na agenda, o técnico executa com checklist no aplicativo e cada atendimento fica registrado com fotos, assinatura e documento pronto para apresentar ao cliente e à fiscalização.",
  },
  {
    pergunta: "O aplicativo do técnico funciona sem internet?",
    resposta:
      "Sim. O aplicativo funciona offline e sincroniza quando o sinal volta, sem perder foto, medição nem assinatura — pensado para casa de máquinas, câmara fria e telhado.",
  },
  {
    pergunta: "Dá para emitir ordem de serviço, orçamento e relatório técnico?",
    resposta:
      "Sim. A ordem de serviço vai do chamado à assinatura do cliente, o orçamento é enviado para conferência e aprovação, e o relatório em PDF sai do que foi feito em campo, sem redigitar.",
  },
  {
    pergunta: "Quanto custa o Orbit?",
    resposta:
      "Há planos para operações de tamanhos diferentes, com cobrança mensal, semestral ou anual. Todos incluem a operação completa; os valores e limites de cada um estão na página de planos.",
  },
] as const;
