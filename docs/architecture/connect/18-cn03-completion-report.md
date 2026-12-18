# Relatório de conclusão — CN-03

Solicitações diretas de serviço pelo consumidor e oportunidades recebidas
pelas empresas no Orbit Connect. O contrato implementado está em
[17](17-cn03-service-requests-contract.md). Este relatório registra o que
foi entregue, como foi comprovado e o que fica pendente.

Sem deploy, sem merge em `staging` ou `main`, sem alteração em produção,
Nexus ou no worktree do Codex. O CN-04 não foi iniciado.

## 1. Estado Git

- Branch `feat/cn-03-solicitacoes-diretas`, criada de `integration/connect`
  em `171b39c9` (CN-02 + `origin/staging` + infra do PostgreSQL + primeiros
  passos do portal), conforme a estratégia do doc
  [16](16-integration-and-independent-releases.md).
- Commits:
  - `ef3f11d7` — backend: migração, funções definer, serviço, controladores,
    worker, permissões, rate limit e e2e;
  - `eb30c283` — portal web: aba Oportunidades;
  - `d2edff91` — app: assistente de solicitação, aba Pedidos e oportunidades
    na Área do proprietário;
  - o commit deste relatório — homologação visual, correções encontradas
    nela, OpenAPI e documentação.
- `origin/staging` (`83f9f44f`) não andou durante o CN-03 e está contido.
  `origin/integration/connect` continua em `171b39c9`.
- A branch volta para `integration/connect` por PR (não aberto aqui). O
  CN-04 parte da linha de integração depois desse merge.

## 2. Funcionalidades

### Consumidor (app, sem cadastro)

- Ação **Solicitar serviço** fixa no perfil público, só quando a flag está
  ligada, a empresa aceita solicitações e tem serviços publicados; senão, a
  barra explica por que não dá para pedir.
- Assistente em bottom sheet, sete passos: serviço e equipamento (com
  quantidade) → perguntas da categoria (obrigatórias travam o avanço) →
  descrição com aviso de privacidade → fotos opcionais (até 4, reduzidas no
  aparelho) → local (pino no mapa ou GPS ≤ 100 m, bairro e cidade em texto,
  sem rua) → revisão → protocolo.
- Retomada sem duplicar: rascunho criado uma vez e envio com chave de
  idempotência fixa; se a rede cai no envio, a nova tentativa reaproveita as
  duas chaves.
- Aba **Pedidos**: estados reais (flag desligada, carregando, sem conexão,
  erro, vazio, lista). Detalhe com situação, detalhes, fotos, histórico,
  enviar rascunho e cancelar com confirmação.
- Light e Dark nas superfícies públicas do Connect (shell, perfil, pedidos,
  assistente), por meio de `ConnectThemeScope` + `OrbitTheme.connectDark()`.
  O app profissional continua só no claro.

### Empresa (web e app)

- Web, `/connect` → aba **Oportunidades** (padrão para quem tem
  `connect.request.read`): filtros por situação e serviço, paginação por
  cursor, detalhe com descrição, perguntas respondidas, região aproximada,
  fotos protegidas (blob autenticado), prazo de resposta e histórico; ações
  **Registrar ciência** e **Recusar** (motivo + observação).
- App, Área do proprietário → Orbit Connect → **Oportunidades**: mesma
  leitura e ações, com chips de situação.
- Nenhum CRM: não há conversa, orçamento, atribuição nem ordem de serviço.

### Regional

Modelo, contrato e rascunho existem; o envio responde
`CONNECT_REGIONAL_UNAVAILABLE` (403) enquanto
`CONNECT_REGIONAL_REQUESTS_ENABLED` está desligada (até o CN-07). Sem
destinatário, a solicitação nunca aparece como entregue.

## 3. Modelo de dados e migrações

Migração única e aditiva `20261219100000_cn03_connect_service_requests`:
sete tabelas (`connect_requests`, `connect_request_sites`,
`connect_request_recipients`, `connect_request_events`,
`connect_request_attachments`, `connect_request_outbox`,
`connect_storage_tombstones`), RLS forçado em todas, gatilhos que travam
identidade e transições, protocolo `CN-AAAA-NNNNNN`, histórico com `seq`
(ordem total dentro da mesma transação), funções `SECURITY DEFINER` do papel
`orbit_connect_definer` para envio, cancelamento, sincronização, expiração,
outbox e storage, e as funções da Party `app_party_complete_account` (fusão)
e `app_party_erase` (apagamento) redefinidas para cobrir as solicitações. O
doc [09](09-shared-party-identity-contract.md) §6 foi atualizado.

Prisma: modelos novos e `seq` em `ConnectRequestEvent`. Integridade
relacional: 15 FKs novas inventariadas.

## 4. APIs e contratos

- Consumidor: `GET /connect/request-forms` e `/connect/requests` (criar,
  ler, editar, local, fotos, enviar, cancelar), com `Idempotency-Key`
  obrigatória em criar, enviar e cancelar.
- Empresa: `/connect/company/opportunities` (lista, detalhe, foto, ciência,
  recusa), com `connect.request.read` / `connect.request.respond`.
- OpenAPI regenerado a partir dos decorators: 38 caminhos (13 novos);
  nenhum caminho anterior mudou.
- DTOs com validação (`whitelist` + `forbidNonWhitelisted`), contratos Dart
  (`connect_request_contracts.dart`) e tipos TypeScript do portal.

## 5. Evidências visuais reais

Pipeline `scripts/homologate-connect-requests.mjs` (peças comuns em
`scripts/lib/connect-homologation.mjs`, agora também usadas pelo CN-02):
banco descartável da imagem PostgreSQL compartilhada, todas as migrações,
API e portal em modo de produção, flags do CN-03 ligadas e regional
desligado. A extração das peças comuns foi só uma mudança de lugar; o
roteiro do CN-02 não foi reexecutado nesta rodada. Empresas publicadas e solicitações de visitantes criadas **só pela
API pública**. Nada fala com staging ou produção. Token da Mapbox só por
`--dart-define`, mascarado na saída.

Conferência do próprio pipeline (saída da execução):

```
regional: envio → 403 CONNECT_REGIONAL_UNAVAILABLE
caixa da empresa: CN-2026-000004=CANCELLED, CN-2026-000003=DECLINED,
                  CN-2026-000002=ACKNOWLEDGED, CN-2026-000001=DELIVERED
```

Pasta [`evidence/cn-03/`](evidence/cn-03/). App no simulador **iPhone 17
(iOS 27.2)**, mapa Mapbox real; portal no Chromium 1440×960.

| Arquivo | O que comprova |
|---|---|
| `01-perfil-solicitar-servico` | Perfil público publicado com a ação fixa "Solicitar serviço" |
| `02-assistente-servico` | Bottom sheet: serviços do catálogo publicado, equipamento e quantidade |
| `03-assistente-detalhes` | Perguntas da categoria vindas do servidor (obrigatórias e opcionais) |
| `04-assistente-descricao-privacidade` | Aviso de privacidade antes da descrição |
| `05-assistente-foto` | Foto anexada (reduzida no aparelho) |
| `06-assistente-local-aproximado` | Pino no mapa, texto "a empresa vê só o bairro e ~1 km", bairro sem rua |
| `07-assistente-revisao` | Revisão antes do envio |
| `08-assistente-protocolo` | "Entregue a Clima Boa Viagem", protocolo `CN-2026-000006`, prazo de 72 h |
| `09-pedido-detalhe` · `10-pedido-historico` | Detalhe do consumidor com situação, fotos e histórico |
| `11-pedido-confirmar-cancelamento` | Confirmação antes de cancelar |
| `12-pedidos-lista` | Aba Pedidos com a solicitação real |
| `13-pedidos-lista-dark` · `14-pedido-detalhe-dark` · `15-perfil-dark` · `16-assistente-dark` | Mesmas telas no Dark (aparência do simulador) |
| `20-empresa-oportunidades` | Área do proprietário: as cinco oportunidades nos quatro estados |
| `21-empresa-oportunidade-detalhe` · `22-empresa-oportunidade-fotos-historico` | Consumidor anônimo, região aproximada, foto protegida, histórico |
| `23-empresa-em-analise` | Depois de "Registrar ciência": "Em análise", com prazo |
| `24-empresa-recusa-motivo` | Recusa com motivo e observação |
| `web-01-oportunidades-lista` | Portal: aba Oportunidades com Nova/Em análise/Recusada/Cancelada pelo consumidor |
| `web-02-oportunidade-detalhe-foto` | Detalhe com perguntas, região ~1,1 km, foto protegida, ações e histórico |
| `web-03-recusa-motivo` | Diálogo de recusa |
| `web-04-filtro-recusadas` | Filtro por situação |

Correções feitas a partir da homologação: a aba Oportunidades do portal
fechava o detalhe só ao trocar de página, e agora o fecha também ao mudar o
filtro (antes mostrava um item fora do filtro).

Únicas substituições no teste de integração, e por quê:

- o seletor de fotos do sistema (UI nativa, fora do alcance do
  `flutter_test`) devolve uma foto gerada no teste; redução, envio,
  reprocessamento e leitura pela empresa são os reais;
- no iOS o toque sintético não chega à view nativa da Mapbox; o pino é
  entregue pelo mesmo evento `onMapTap` que o toque nativo dispara (como no
  CN-02 com `onPointTap`).

As fotos são desenhos sintéticos (split pingando), sem dado pessoal.

## 6. Segurança e privacidade

- A empresa nunca recebe o ponto exato: só a célula de ~1,1 km e o bairro
  digitado pelo consumidor; identidade exibida como "Consumidor do Orbit
  Connect". Sem contato, endereço ou geocodificação.
- Oportunidade inativa (recusada, expirada, cancelada) perde descrição,
  região e fotos para a empresa (foto responde 404).
- Fotos: tipo conferido pelos bytes, EXIF/GPS removidos, WebP no bucket
  privado, `private, no-store` + `nosniff`.
- RLS por consumidor e por organização + unidade, comprovado no e2e com o
  pool do runtime; escrita entre zonas só por funções definer sem
  `BYPASSRLS`.
- RBAC com duas permissões novas; ações exigem a capacidade do plano e
  elegibilidade ao vivo (assinatura suspensa → 402/403).
- Limites por visitante (rascunhos, abertas, envios por dia por nível de
  atestação) e rate limit HTTP por IP + credencial.
- Toda transição vira evento auditado com ator e chave de idempotência.

## 7. Testes

| Suíte | Resultado |
|---|---|
| Backend e2e (harness, banco descartável, runtime role): `connect-requests` (11 casos), `connect-profiles`, `party-identity`, `runtime-role`, `relational-integrity`, `database-extensions`, `global-privilege-provenance`, `tenant-suspension` | 8 suítes, 100/100 |
| Backend unitários (erros públicos, rate limit, connect, organizações, catálogo de planos) | 169/169 |
| Backend `typecheck` + ESLint dos arquivos tocados | sem erros |
| Portal: `tsc`, ESLint, vitest `connect.service.test.ts` | sem erros; 5/5 |
| App: `flutter analyze` (app inteiro) | sem problemas |
| App: testes do Connect (shell, diretório, empresa, solicitações) | 45/45 (inclui o monitor de conectividade) |
| App: homologação em simulador (`connect_requests_homologation_test.dart`) | 2/2 (consumidor e empresa), 21 capturas |

Casos priorizados pelo brief e onde estão:

- autorização e isolamento — e2e "isola consumidores e empresas (API e RLS
  do runtime)" e "fotos: … só enquanto a oportunidade está ativa";
- fusão — "conversão em conta preserva as solicitações (inclusive de outro
  aparelho)";
- idempotência — criação, envio, ciência, recusa e cancelamento repetidos;
  no app, nova tentativa após cair a rede sem duplicar;
- elegibilidade — "ciência exige elegibilidade e versão" e revalidação no
  envio (fora da cobertura, versão, completude, duplicada);
- transições — gatilhos + "cancelamento … sem reabrir", "prazos" e
  "apagar os dados do consumidor".

Falha preexistente, fora do CN-03: `portal_capture_test.dart` (3 casos)
falha igual em `origin/staging` intocado.

## 8. Pendências e riscos

- Envio regional e distribuição: CN-07. A flag deve continuar desligada.
- ~~`details` de erro não saem no payload público~~ — resolvido no
  fechamento (§10).
- ~~Quem tem só `connect.request.read` não vê o link `/connect`~~ —
  resolvido no fechamento (§10).
- A área `connect` da gestão móvel continua restrita a proprietário e
  administradores. No app, um atendente que toca no aviso recebe a recusa
  tipada da API, não o detalhe.
- ~~Push sem deep link~~ — resolvido no fechamento (§10).
- Homologação em aparelho físico Android e iOS com atestação real fica para
  o ambiente isolado do doc 16 §5 (não provisionado).
- Bloqueios herdados: B-05 (planos), B-06 (termos do prestador), B-17
  (imagem compartilhada em staging/produção antes de qualquer deploy).

## 9. Prontidão para o CN-04

- Pronto: identidade de visitante com solicitações preservadas na conversão,
  ciclo de vida auditado, destinatário por empresa com prazo, outbox de
  avisos e caixa profissional nos dois canais — a base para conversa e
  orçamento.
- Antes de começar: mergear este PR em `integration/connect`; decidir B-05 e
  B-06; definir se a ciência é pré-requisito do orçamento.
- O CN-04 não foi iniciado.

## 10. Fechamento (ajustes aprovados antes do merge)

**Acesso de quem só lê oportunidades.** O item "Orbit Connect" da barra
lateral usa `anyOf`, uma alternativa nova de `AccessRequirement`:
`connect.profile.read` **ou** `connect.request.read`, cada uma com permissão
e capability. A página `/connect` aceita qualquer das duas permissões
(`WorkspacePage.anyPermission`, que usa `RequirePermission mode="any"`).
Sem o perfil, o workspace mostra só a caixa de oportunidades e não consulta
elegibilidade nem perfil. Também havia uma lacuna anterior: sem
`dashboard.read` o login levava a Operações, e sem `operations.read`
Operações recusava a tela inteira, sem menu. Agora
`entryWithoutDashboard` leva essa pessoa ao Connect.

**Navegação direta pelos avisos.** Há uma entidade `connect-opportunity` no
Entity Registry (`/connect?oportunidade=<id>`) e o detalhe é pré-selecionado
pelo parâmetro, que só aceita UUID. No app, o push leva
`/field/connect/opportunities/<id>` e o aviso leva `entityType/entityId`.
Ambos abrem `ConnectOpportunityScreen`. O sino do portal traduz
`CONNECT_REQUEST_RECEIVED` e `CONNECT_REQUEST_CANCELLED`. Detalhes no
doc 17 §8.

**Erros tipados.** A lista permitida de `details` está no doc 17 §7: campos
do formulário e `retryAfterSeconds` com cabeçalho `Retry-After`. O código
`PARTY_ACCOUNT_UNAVAILABLE` (503) faltava no catálogo e chegava como
`SERVICE_UNAVAILABLE` genérico; um spec agora garante que todo código do
Connect/Party está no catálogo. Os clientes leem os dados tipados com
`ApiError.invalidFields` / `retryAfterSeconds` no portal e
`OrbitException.invalidFields` / `retryAfter` no app. No envio do pedido, o
assistente diz em quanto tempo tentar de novo. OpenAPI regenerado.

**Verificações direcionadas.**

| Alvo | Resultado |
|---|---|
| Backend: mapeador, filtro e aviso (unitários) | 23/23 |
| Backend e2e `connect-requests` (banco descartável) | 11/11 (asserções novas: `details` tipados, `Retry-After`, referência no aviso) |
| Backend e2e `party-identity` | 9/9 |
| Portal: `tsc`, eslint dos arquivos alterados, vitest (acesso, rotas, avisos, erros, guards) | ok; 198 + 87 + 14 |
| App: `flutter analyze`; testes de Connect, deep link, erros e cópia pública | sem avisos; 91/91 |
| `scripts/homologate-connect-requests.mjs` (estendido) | ok: atendente só-leitura recebe 403 no perfil, entra por `/connect`, vê o menu e abre o link direto (`web-05-atendente-link-direto.png`) |
| `scripts/homologate-connect-profiles.mjs` (CN-02, peças comuns) | ok, 7 capturas (reexecutado após a extração) |
