# Relatório de conclusão — CN-05

Orçamentos, negociação e contratação no Orbit Connect. A empresa responde a
uma solicitação com uma proposta estruturada e versionada. O consumidor
recebe, consulta e negocia sem cadastro. Para contratar, cria a conta e
confirma explicitamente. Só então a empresa contratada recebe o contato e
o endereço exatos, e pode registrar tudo no ERP do Orbit sem lançamento
financeiro. O contrato implementado está em
[22](22-cn05-proposals-contract.md).

O que **não** foi feito:

- deploy, merge ou uso do staging compartilhado (o incidente da migração
  do Toolkit continua aberto);
- qualquer alteração em `main`, `staging`, produção, Nexus, Toolkit ou no
  worktree do Codex;
- pagamentos;
- início do CN-06.

## 1. Estado Git

- Branch `feat/cn-05-orcamentos`, criada de `integration/connect` em
  `71511318` (merge do CN-04).
- Commits:

  | Commit | Conteúdo |
  |---|---|
  | `248f49c8` | Backend: migração, funções definer, RLS, motor de preços, contratos versionados, serviço, controladores, conversão ERP, worker de expiração, permissões, erros públicos e e2e |
  | `8d24b38b` | Portal web: painel de propostas, composição com pré-visualização, histórico, retirada, contratação e conversão ERP na oportunidade |
  | `7386e9b5` | App: propostas, negociação e contratação para o consumidor; bloco de propostas e contratação na área profissional |
  | o commit deste relatório | Correções encontradas na homologação (§6), roteiro e teste de integração da homologação, evidências, OpenAPI e documentos 22 e 23 |

- `origin/integration/connect` continua em `71511318`.
- `origin/staging` (`223b3c41`, que contém o deploy revertido do Toolkit)
  **não** foi trazido para a linha de integração.
- O push da branch não dispara deploy: o CI só faz builds locais, e o
  deploy de staging é manual.
- Volta para `integration/connect` por PR, após a avaliação:
  `https://github.com/allblue-labs/orbit/compare/integration/connect...feat/cn-05-orcamentos`.

## 2. Funcionalidades

### Consumidor (app público; visitante ou conta)

- **Pedidos** e **detalhe da solicitação** ganham o bloco "Proposta(s)":
  - mostra a versão vigente de cada empresa, com total e situação;
  - mostra o cartão da contratação, quando houver.
- **Detalhe comercial**:
  - empresa, título, tipo e versão;
  - itens com quantidade × valor e desconto;
  - subtotal, desconto com motivo, taxas e total;
  - pagamento, formas, parcelas, validade, início, disponibilidade, duração,
    garantia, materiais, observações e limitações;
  - versões anteriores e histórico de eventos.

  Abrir o detalhe registra a visualização.
- **Pedir ajuste**: a mensagem vai pela conversa do CN-04, ligada à versão,
  com chave idempotente. A empresa responde com uma nova versão; nada
  automático.
- **Recusar** com motivo e nota privados. A empresa vê só "recusada".
- **Contratar**:
  - o visitante só encontra a exigência de conta aqui, e confirma o e-mail
    por código, sem senha;
  - pedido, propostas e conversa continuam com ele depois da conversão;
  - com a conta, informa nome, telefone e endereço do atendimento e marca
    duas confirmações explícitas: a contratação (empresa, valor e condições)
    e o envio do contato;
  - a retentativa reaproveita a mesma chave;
  - a tela avisa que nenhum pagamento é feito pelo app.
- **Confirmação e acompanhamento**:
  - cartão "Contratado", com etapa, data agendada e eventos;
  - a solicitação aparece como "Contratada" e deixa de oferecer
    cancelamento.
- Temas claro e escuro.

### Empresa (portal web e área profissional do app)

- Bloco **Propostas** na oportunidade:
  - criar proposta ou nova versão (copiando a anterior);
  - um rascunho por destinatário;
  - versões enviadas com situação e validade;
  - aviso de "ajuste pedido";
  - retirada.
- **Composição**:
  - tipo, título e resumo;
  - itens (serviço, mão de obra, material, visita, taxa);
  - desconto, condições, formas de pagamento, validade, disponibilidade,
    garantia, materiais, observações e limitações.

  A pré-visualização é calculada pelo servidor (o cliente não calcula
  totais) e mostra pendências por campo.
- **Contratação**:
  - nome, telefone, e-mail e endereço do consumidor;
  - agendar, concluir ou cancelar;
  - **converter no Orbit**: cliente (reaproveitado por e-mail ou telefone),
    orçamento aprovado e, opcionalmente, OS.

  A conversão tem links para cada registro e mostra o aviso de que
  nenhuma cobrança é criada.
- O portal não tem mapa nem jornada pública.
- Permissões:
  - `connect.proposal.manage` para compor, enviar, retirar e mudar a etapa;
  - `connect.contract.convert` para converter.

## 3. Modelo de dados e migração

Migração `20261221100000_cn05_connect_proposals`.

- Tabelas: `connect_proposals` (uma linha por versão),
  `connect_proposal_items`, `connect_proposal_events`, `connect_contracts`,
  `connect_contract_contacts`, `connect_contract_events` e
  `connect_erp_links`, mais `connect_messages.proposal_id`.
- Dinheiro em `numeric(14,2)` e quantidade em `numeric(14,3)`. Um CHECK no
  banco garante o total de cada linha.
- Todas as tabelas têm `FORCE ROW LEVEL SECURITY`.
- Gatilhos garantem:
  - versão enviada imutável;
  - itens imutáveis fora do rascunho;
  - destinatário contratado protegido.
- Funções `SECURITY DEFINER` (dono `orbit_connect_definer`), com grants no
  script de runtime: enviar, visualizar, retirar, recusar, ajuste, aceitar,
  expirar e etapa do contrato.
- Mudanças em funções do CN-03:
  - `app_connect_request_cancel` e `app_connect_request_expire` respeitam a
    contratação ativa;
  - o primeiro envio registra a ciência implícita na mesma transação.
- Mesclagem do Party move tudo para o sobrevivente. A eliminação anonimiza
  o contato e cancela o contrato ativo.
- Permissões novas propagadas para planos, snapshots de assinatura (atual e
  pendente) e para o papel ADMINISTRATOR, onde já existe
  `connect.request.read`. Isso inclui Essencial e o teste de 15 dias.

## 4. APIs e contratos

- OpenAPI regenerado:
  [`openapi/party-connect-v1.openapi.json`](openapi/party-connect-v1.openapi.json)
  (71 caminhos).
- Rotas, códigos de erro e permissões: contrato §8.
- Contratos versionados para IA futura, sem LLM e sem envio automático:
  - `orbit.connect.commercial-context` v1;
  - `orbit.connect.pricing-policy` v1;
  - `orbit.connect.structured-proposal` v1;
  - proveniência em cada versão (`source`, `policyVersion`,
    `engineVersion`).
- O motor é determinístico (decimal, `HALF_UP` por linha, em centavos).
- Flag `CONNECT_PROPOSALS_ENABLED`, que depende das conversas. Aparece como
  `features.proposals` no `/connect/config`. Desligada, não há rotas e os
  apps escondem os blocos.
- Leitura da solicitação ganhou `contracted`. O estado do CN-03 continua
  SUBMITTED; o rótulo passa a "Contratada".

## 5. Validação com API e banco reais

### 5.1 e2e do backend (`npm run test:e2e`, banco isolado com todas as migrações)

`connect-proposals`: 8 cenários, todos passando.

1. Do visitante à contratação.
2. Aceites concorrentes.
3. Expirada, retirada e empresa inelegível.
4. Várias empresas e isolamento de preços entre concorrentes.
5. Proteção de dados.
6. Conversão do Party.
7. Privacidade da recusa.
8. ERP idempotente com reaproveitamento de cliente.

### 5.2 Homologação ponta a ponta (`scripts/homologate-connect-proposals.mjs`)

O roteiro sobe banco, API e portal locais e descartáveis. Nada fala com
staging ou produção, e o token da Mapbox entra só por `--dart-define`,
mascarado.

Único atalho: o ambiente local não tem provedor de e-mail. O desafio de
conta é registrado pela própria função do banco com um código conhecido, e
a conclusão usa a rota real (`POST /party/accounts/complete`); no app, usa
`PartyController.confirmCode`. A entrega do código por e-mail está
coberta no e2e.

Conferências pela API real:

| # | Conferência | Resultado |
|---|---|---|
| 1 | Oportunidade chega à empresa | ok |
| 2 | Contexto comercial versionado para IA (`orbit.connect.commercial-context` v1), sem LLM | ok |
| 3 | Pré-visualização calculada no servidor: 1,5 × 10,05 = 15,08 (HALF_UP) | total R$ 285,00 |
| 4 | Versão 1 enviada e imutável | total R$ 285,00 |
| 5 | Visitante vê a proposta vigente sem cadastro | ok |
| 6 | Abrir a proposta registra a visualização | VIEWED |
| 7 | Pedido de ajuste idempotente pela mesma chave | ok |
| 8 | O ajuste vira uma única mensagem da conversa, ligada à versão 1; o envio tem linha informativa | ok |
| 9 | Versão 2 enviada com o ajuste | total R$ 265,00 |
| 10 | Versão 1 fica substituída | SUPERSEDED |
| 11 | Visitante não contrata | 403 `CONNECT_ACCOUNT_REQUIRED` |
| 12 | Visitante vira conta | `ATTACHED`, mesmo Party |
| 13 | Pedido e propostas preservados após a conversão | ok |
| 14 | Versão substituída não é aceita | 409 `CONNECT_PROPOSAL_SUPERSEDED` |
| 15 | Sem confirmação explícita não há contrato | 400 `CONNECT_CONTACT_INVALID` |
| 16 | Dois aceites simultâneos (chaves diferentes) geram um contrato | 200 e 409 |
| 17 | Reenvio do aceite com a mesma chave devolve o mesmo contrato | `replayed: true` |
| 18 | Empresa contratada recebe nome, telefone, e-mail e endereço | ok |
| 19 | Outra unidade não lê o contrato | 404 |
| 20 | Outra unidade não lê os preços da proposta | 404 |
| 21 | Outro visitante não vê contratos nem propostas alheias | 404 |
| 22 | Sem sessão | 401 |
| 23 | Nova versão depois da contratação é recusada | `CONNECT_OPPORTUNITY_CONTRACTED` |
| 24 | Duas conversões ERP simultâneas | 200 e 409 `CONNECT_ERP_CONVERSION_IN_PROGRESS` |
| 25 | Conversão ERP repetida devolve o mesmo cliente, orçamento e OS | ok |
| 26 | Orçamento do ERP aprovado com o mesmo total da versão contratada | APPROVED, R$ 265,00 |
| 27 | Proposta retirada não é aceita | 409 `CONNECT_PROPOSAL_WITHDRAWN` |

No app, contra a mesma API:

1. O visitante recebe, consulta e pede ajuste.
2. A empresa compõe e envia a versão 2 na área profissional.
3. O visitante é levado à conta ao contratar e conclui a conversão
   (`attached`).
4. Confirma explicitamente e contrata.
5. A empresa vê o contato e converte no ERP.
6. O consumidor acompanha pelo pedido.

Os cenários de expiração e de empresa inelegível ficam no e2e, porque
exigem mexer no relógio e no billing do banco.

### 5.3 Evidências visuais ([`evidence/cn-05/`](evidence/cn-05/))

- App, iPhone 17 (simulador iOS):

  | Captura | O que mostra |
  |---|---|
  | `50` | Pedidos com a proposta recebida |
  | `51`/`52` | Detalhe comercial, claro e escuro |
  | `53` | Pedido de ajuste |
  | `54` | Versão 2 com histórico |
  | `55`/`56` | Contratar como visitante: convite à conta e código por e-mail |
  | `57` | Dados e confirmações explícitas |
  | `58`/`59` | Contratação confirmada, claro e escuro |
  | `60` | Empresa vê o ajuste pedido |
  | `61` | Composição da versão 2 com pré-visualização do servidor |
  | `62` | Versão 2 enviada |
  | `63` | Contratado, com o contato liberado |
  | `64` | Convertido no ERP |
  | `65` | Pedidos com o acompanhamento |

- Portal, claro e escuro:

  | Captura | O que mostra |
  |---|---|
  | `web-20` | Versões e ajuste numa visita técnica |
  | `web-21` | Composição com pré-visualização |
  | `web-22` | Contratado, com contato, agenda, ERP e conversa com as linhas informativas |

## 6. Defeitos encontrados na homologação e corrigidos

| Defeito | Correção |
|---|---|
| `_reload` do detalhe devolvia `Future` dentro do `setState` (assert do Flutter) | Corrigido; coberto pelo teste de widget |
| Depois da contratação, "Recusar" (empresa) e "Cancelar" (consumidor) continuavam oferecidos. O banco já recusava com `CONNECT_OPPORTUNITY_CONTRACTED`, mas a ação não deveria aparecer | `allowedActions` passa a considerar a contratação ativa; e2e cobre |
| A solicitação contratada ainda aparecia como "Enviada · a empresa está analisando" | Campo `contracted` e rótulo "Contratada" no servidor; o app mostra "Contratada — acompanhe o atendimento" |
| No cartão de contratação da empresa (app), o `SwitchListTile` "Criar também a OS" ficava num `Container` com fundo, e o Flutter acusava tinta invisível | O cartão passou a ser um `Material` com a mesma aparência; homologação repetida sem exceções |

## 7. Segurança e proteção de dados

- **Isolamento**:
  - RLS por organização e unidade na empresa, e por Party no consumidor;
  - concorrentes não veem preços uns dos outros e sabem só que não foram
    escolhidos;
  - acesso alheio devolve 404, e as rotas Party e de gestão não se
    misturam.
- **Contato e endereço**:
  - existem apenas depois do aceite;
  - vão apenas para a empresa contratada;
  - exigem consentimento versionado (`connect.contract-contact.v1`);
  - antes disso, só a localidade aproximada do CN-03 circula.
- **Aceite**:
  - transacional e idempotente;
  - serializado pela trava da solicitação;
  - confere o hash do conteúdo visto, o estado, a validade e a
    elegibilidade da empresa;
  - permite um contrato ativo por solicitação.
- **ERP**:
  - reserva com prazo, sem duplicar;
  - o orçamento aprovado gera só a previsão pendente que o ERP já tinha;
  - não cria cobrança, pagamento nem lançamento definitivo.
- **Termos do prestador**: o mecanismo versionado continua. Nada é
  publicado enquanto o texto não for aprovado (B-06), e a liberação pública
  segue bloqueada por isso.

## 8. Testes

| Conjunto | Resultado |
|---|---|
| Backend e2e `connect-proposals` + `connect-requests` | 19/19 |
| Backend e2e `connect-conversations` | 13/13 |
| Backend e2e de regressão (`connect-profiles`, `relational-integrity`, `party-identity`, com `connect-requests` e `connect-conversations`), na entrega do backend | 56/56 |
| Backend unitários (connect, party, organizations, subscription-plans, public-errors) | 351 |
| Motor de preços | 8/8 |
| Backend `tsc` e eslint nos arquivos tocados | Sem erros |
| Web `tsc` e eslint | Sem erros |
| Web vitest | 903 testes em 108 arquivos |
| Flutter `flutter analyze` (app inteiro) | Sem problemas |
| Flutter `connect_proposals_test` | 12 testes |
| Flutter connect e core (proposals, requests, conversations, company, shell, directory, `test/core`), após as correções | 251 |

Falhas pré-existentes e alheias, inalteradas:

- 3 em `test/screenshots/portal_capture_test.dart`;
- 1 em `test/widgets/customer_commercial_flow_test.dart`.

## 9. Pendências e riscos

- **B-06 — termos do prestador**: sem texto aprovado não há liberação
  pública. Ligar `CONNECT_PROVIDER_TERMS_REQUIRED` depois da publicação.
- **B-17 e bloqueios jurídicos**: preservados. Nada aqui os contorna.
- **E-mail do código de conta**: depende do SES configurado no ambiente.
  Localmente o roteiro registra o desafio direto no banco (§5.2).
- **Pagamentos**: fora do escopo. A tela avisa que o pagamento é combinado
  com a empresa.
- **Envio regional** (várias empresas para uma solicitação): o modelo, o
  RLS e o aceite estão prontos e testados no e2e com dois destinatários. A
  submissão regional continua desligada até o CN-07.
- **Expiração**: é feita pelo worker das conversas, com a flag ligada. Sem
  o worker, a leitura e o aceite já tratam a validade vencida.
- **Staging**: a validação em staging fica para depois do incidente do
  Toolkit e da release independente do Connect.

## 10. Prontidão

O CN-05 está completo na branch, validado com API e banco reais, com
evidências do portal e do app. Aguarda avaliação; nenhum merge foi feito e
o CN-06 não foi iniciado.
