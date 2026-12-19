# Relatório de conclusão — CN-04

Conversas contextuais entre consumidor e empresa no Orbit Connect: uma
conversa por destinatário de solicitação, isolada por empresa e por unidade.
O contrato implementado está em [20](20-cn04-conversations-contract.md).

Sem deploy, sem merge, sem uso do staging compartilhado (incidente da
migração do Toolkit em aberto), sem alteração em `main`, `staging`,
produção, Nexus ou no worktree do Codex. O CN-05 não foi iniciado.

## 1. Estado Git

- Branch `feat/cn-04-conversas`, criada de `integration/connect` em
  `7e533f53` (merge do CN-03).
- Commits:
  - `9f33b5c0` — backend: migração, funções definer, RLS, serviço,
    controladores, worker de avisos, arquivos, termos do prestador e e2e;
  - `1a7e4431` — portal web: painel de conversa na oportunidade, não lidas
    e categoria de notificação;
  - o commit deste relatório — app (consumidor e área profissional), avisos
    push do consumidor, flag `features.conversations` no `/connect/config`,
    homologação, correções encontradas nela, OpenAPI e documentos 20 e 21.
- `origin/integration/connect` continua em `7e533f53`. `origin/staging`
  (`223b3c41`, que contém o deploy revertido) **não** foi trazido para a
  linha de integração enquanto o incidente estiver aberto.
- O push da branch não dispara deploy: `.github/workflows/ci.yml` só faz
  builds Docker locais, sem push de registro nem credenciais de nuvem; o
  deploy de staging é manual.
- Volta para `integration/connect` por PR, após avaliação:
  `https://github.com/allblue-labs/orbit/compare/integration/connect...feat/cn-04-conversas`.

## 2. Funcionalidades

### Consumidor (app, visitante ou conta)

- Aba **Pedidos**: seção "Conversas" acima das solicitações, com empresa,
  serviço, protocolo, situação e contador de não lidas.
- Detalhe da solicitação: "Conversa com a empresa".
- Tela de conversa:
  - histórico paginado (rolar para cima carrega as anteriores);
  - consulta incremental (`after=seq`) a cada 5 s com a conversa aberta,
    60 s em somente leitura, nenhuma depois de encerrada; pausa com o app
    em segundo plano;
  - sem rede: faixa "reconectando" e espera crescente de 4 s até 60 s;
  - mensagem pendente com "Tentar de novo" (mesma chave de idempotência,
    sem duplicar) e "Descartar";
  - tiques de enviada e lida;
  - aviso de privacidade e lembrete ao digitar telefone, e-mail ou CPF;
  - anexos: câmera, galeria ou PDF (foto reduzida a ≤ 700 KB);
  - denúncia com motivo;
  - somente leitura: campo de envio some e o motivo aparece.
- Avisos push: o aparelho é registrado ao abrir uma conversa (não ao abrir o
  app) e removido ao sair da sessão. O texto é genérico, sem conteúdo. O
  toque só abre a conversa se o aviso for do Party da sessão atual
  (`/pedidos/conversas/:id`).

### Empresa (portal web e Área do proprietário no app)

- Lista de oportunidades com "N mensagens novas".
- Detalhe com o painel/cartão "Conversa com o consumidor"; no app, o
  contexto da solicitação (descrição, detalhes, região) fica recolhível
  dentro da conversa.
- Responder exige `connect.request.respond`; quem só tem
  `connect.request.read` lê sem campo de envio.
- A primeira mensagem registra a ciência (implícita); o rodapé avisa.
- Depois de recusa, cancelamento ou expiração: somente leitura e o conteúdo
  do consumidor deixa de ser visível ("N mensagens do consumidor deixaram
  de ficar visíveis").

## 3. Modelo de dados e migração

`20261220100000_cn04_connect_conversations`: nove tabelas com RLS forçada,
funções `SECURITY DEFINER` (envio, leitura, denúncia, encerramento,
retenção, fila de avisos, aparelhos), gatilhos de criação e de passagem a
somente leitura, e redefinição de `app_party_complete_account` (fusão
preserva conversas) e `app_party_erase` (encerra com `PARTY_ERASED`).
Detalhes em [20 §2–§4](20-cn04-conversations-contract.md).

## 4. APIs e contratos

- 18 rotas novas (Party e empresa), OpenAPI regenerado
  (`openapi/party-connect-v1.openapi.json`, 54 caminhos).
- `GET /connect/config` ganhou `features.conversations`.
- Contrato v1 em todos os modelos de leitura; evento comercial v1 sem texto,
  nome, contato ou localização, pronto para consumidores futuros (sem
  agentes de IA no CN-04).

## 5. Homologação (ambiente local isolado)

`scripts/homologate-connect-conversations.mjs` sobe banco descartável, API e
portal em modo de produção na máquina local — nada fala com staging ou
produção. Token da Mapbox só por `--dart-define`, mascarado no log.

Verificações pela API (todas aprovadas):

| Verificação | Resultado |
|---|---|
| Conversa criada com a solicitação, aberta | ok |
| Primeira mensagem da empresa registra ciência | ok (`ACKNOWLEDGED`) |
| Consumidor vê não lidas | ok (2: entrega + mensagem) |
| Reenvio com a mesma chave | mesma mensagem, `replayed: true` |
| Paginação por `seq` e intervalo de 5 s | ok |
| Outro visitante abre a conversa | 404 |
| Outro visitante lista | 0 conversas |
| Sem sessão | 401 |
| Atendente de outra unidade abre / lista | 404 / ausente |
| Sessão de visitante na rota da empresa | 401 |
| Envio depois da recusa | 409 `CONNECT_CONVERSATION_READ_ONLY` |
| Empresa depois da recusa | sem conteúdo do consumidor (2 ocultas), consulta a cada 60 s |
| Consumidor depois da recusa | histórico completo |

Evidências em [`evidence/cn-04/`](evidence/cn-04/):

| Arquivo | O que mostra |
|---|---|
| `30-pedidos-conversa-nao-lida` | Pedidos com a conversa e o contador |
| `31-conversa-consumidor` | Conversa aberta pelo consumidor |
| `32-conversa-aviso-contato` | Lembrete ao digitar telefone |
| `33-conversa-consumidor-respondeu` | Resposta enviada pelo app |
| `34-conversa-consumidor-dark` | Tema escuro |
| `35` / `36-conversa-somente-leitura(-dark)` | Depois da recusa, claro e escuro |
| `40-empresa-oportunidades-mensagem-nova` | Área do proprietário com contador |
| `41-empresa-oportunidade-cartao-conversa` | Cartão da conversa no detalhe |
| `42` / `43-empresa-conversa(-contexto)` | Conversa da empresa e contexto da solicitação |
| `44-empresa-respondeu` | Resposta da empresa, tiques de lida |
| `web-10` … `web-15` | Portal: lista com mensagens novas, conversa (claro/escuro), lembrete de contato, resposta, denúncia, somente leitura (claro/escuro) |

Simulador iOS (iPhone 17, iOS 27.2), integração `integration_test/connect_conversations_homologation_test.dart`:
sessão de visitante criada pelo app, sessão do proprietário no mesmo app,
API real — nada simulado.

## 6. Defeitos encontrados na homologação e corrigidos

1. **Lista de conversas do consumidor nunca aparecia no app.** O transporte
   do Party repassava filtros nulos ao Dio, que enviava `requestId=` vazio;
   a validação de UUID devolvia 400. Corrigido no repositório (chaves nulas
   omitidas para os dois transportes) e coberto por teste unitário. O
   transporte falso dos testes de widget não reproduzia o problema — só a
   API real.
2. Plurais "nova(s) mensagem(ns)" e "mensagem(ns)" no portal e no app.
3. Rótulo de acessibilidade "1 mensagens não lidas".

## 7. Segurança e privacidade

- RLS forçada em todas as tabelas; a empresa só enxerga conversas da sua
  organização **e** das unidades a que o usuário tem acesso.
- Acesso cruzado responde 404 (não 403), sem permitir sondar ids.
- Conteúdo do consumidor some para a empresa fora do estado aberto, pela
  própria política do banco.
- Push sem conteúdo; o toque é validado contra o Party da sessão.
- Anexos privados: imagem convertida para WebP sem metadados; PDF refeito;
  download com `nosniff`, CSP de sandbox e `no-store`.
- Eventos comerciais sem dados pessoais.

## 8. Testes

| Conjunto | Resultado |
|---|---|
| e2e backend `connect-conversations`, `connect-requests`, `party-identity`, `connect-profiles` | 45/45 |
| e2e `runtime-role`, `global-privilege-provenance`, `rls`, `relational-integrity` | aprovados (18 FKs novas no inventário) |
| Unitários backend (Connect, Party, erros públicos) | aprovados |
| Portal web (vitest: Connect, notificações, lib) | 182/182; `tsc` e `eslint` limpos |
| App: `test/features` + `test/core` | 732/732; `flutter analyze` limpo |
| App: `connect_conversations_test.dart` (novo) | 17/17 |
| App: suíte completa | 1574 aprovados, 4 falhas **pré-existentes** (ver §9) |
| Homologação no simulador | aprovada |

## 9. Pendências e riscos

- **B-06 (termos do prestador)** — bloqueado. O mecanismo versionado está
  pronto (versão + SHA-256, histórico imutável), mas nenhuma versão foi
  publicada e o aceite não é exigido (`CONNECT_PROVIDER_TERMS_REQUIRED=false`).
- **B-05 (direito comercial)** — decisão comercial em aberto. Conversas não
  são medidas nem limitadas por plano; os limites atuais são antiabuso.
- ~~Linhas de sistema contam como não lidas para quem causou o evento~~ —
  **corrigido antes da integração** (coluna `actor_side` na linha de
  sistema; entrega e cancelamento não contam para o consumidor, recusa não
  conta para a empresa; e2e cobre os três casos e o filtro "só não lidas").
- **Migração do Toolkit**: a branch contém `20261218020000_toolkit_retrieval`
  (veio pela linha de integração), a mesma que falhou no staging. Ela aplica
  sem erro no banco local descartável. A migração do CN-04 vem depois dela,
  então o release do Connect depende da correção do incidente do Toolkit.
- **Falhas pré-existentes no app** (iguais no commit base `1a7e4431`, sem
  relação com o CN-04): três capturas em
  `test/screenshots/portal_capture_test.dart` e um caso em
  `test/widgets/customer_commercial_flow_test.dart`.
- Push real do consumidor não foi homologado em aparelho físico (o
  simulador iOS não recebe FCM). A entrega está coberta no e2e com o
  provedor substituído, e o toque, em teste unitário.
- Build de staging e instalação no iPhone físico ficam para depois do
  incidente e da aprovação.

## 10. Prontidão

Pronto para avaliação. Depois da aprovação: PR para `integration/connect`;
o CN-05 só começa a partir da linha de integração com o CN-04.
