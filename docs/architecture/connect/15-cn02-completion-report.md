# Relatório de conclusão — CN-02

Presença comercial das empresas no Orbit Connect. O contrato implementado
está em [14](14-cn02-business-profiles-contract.md). Este relatório registra
o que foi entregue, como foi comprovado e o que fica pendente.

Sem deploy, sem merge em `main`, sem alteração em staging, produção, Nexus
ou no worktree do Codex. O CN-03 não foi iniciado.

## 1. Estado Git

- Branch `feat/cn-02-presenca-comercial`, criada a partir de `47e9a24a`
  (`feat/cn-01a-infra-homologacao`). A cadeia é staging → CN-01 → CN-01.A →
  CN-02.
- Commits:
  - `76354049` — backend e portal web;
  - `427cf79d` — app (diretório público e gestão do perfil);
  - o commit deste relatório — homologação visual, correções encontradas
    nela, documentação e evidências.
- `origin/staging` de quando a cadeia começou (`57962e98`) está contida.
- **`origin/staging` andou durante o CN-02.** Agora está em `83f9f44f`, que
  traz o merge do TK-01…TK-05 (PR #118). Esses commits **não** estão na
  cadeia do Connect. Resultado da conferência, feita sem alterar a branch:
  - as migrações do Toolkit (`20261217173000`…`20261218021000`) ordenam
    antes da migração do CN-02 (`20261218100000`), então a ordem continua
    válida;
  - `git merge-tree` aponta um único conflito textual, em
    `backend/prisma/schema.prisma`. Os dois lados acrescentaram modelos no
    fim do arquivo (Party/Connect de um lado, Toolkit do outro); a resolução
    é manter os dois blocos;
  - `plan-catalog.ts`, `app.module.ts` e `provision-database-roles.ts` se
    mesclam sozinhos, mas precisam de revisão semântica (capacidades do
    Toolkit ao lado de `CONNECT_MARKETPLACE`).
  - A atualização da cadeia (staging → CN-01 → CN-01.A → CN-02) ficou para
    decisão: ver §8.

## 2. Funcionalidades

### Empresa (web e app)

- **Adesão voluntária.** Exige elegibilidade e permissão, cria um rascunho e
  nunca publica sozinha. A adesão é idempotente.
- **Perfil e marca:**
  - nome comercial, chamada e descrição;
  - logo (imagem validada) ou iniciais com cor da paleta;
  - especialidades (até 5) e segmentos (até 10), da taxonomia;
  - modo de atendimento: no local, loja ou ambos;
  - chave "recebe novos atendimentos".
- **Catálogo estruturado.** Serviços da taxonomia HVAC-R, tipos de
  equipamento, descrição, condições e modalidade comercial (sob orçamento,
  taxa de visita, a partir de, contrato). Valor só em taxa de visita e "a
  partir de"; o texto deixa claro que orçamento e contratação não acontecem
  no Connect.
- **Certificações declaradas.** Tipo, título, emissor, número e validade,
  com evidência privada (PDF/JPG/PNG ≤ 5 MB). O público vê "Declarada pela
  empresa — não verificada pelo Orbit"; só a plataforma pode marcar uma
  certificação como verificada.
- **Horários.** Um intervalo por dia, emergência 24 h e observação.
- **Ciclo de publicação.** Rascunho → publicado → pausado → despublicado.
  Cada transição é auditada e idempotente, e pausar ou despublicar pede
  confirmação. Editar um perfil publicado mexe só no rascunho, até o
  "Publicar alterações".
- **Pré-visualização e histórico.** O rascunho aparece como o público o
  veria, e o histórico lista publicações, pausas e retomadas.
- **Web (`/connect`, workspace):**
  - adesão, perfil, catálogo, certificações, horários e disponibilidade;
  - estado de publicação, pré-visualização e histórico;
  - áreas descritas **em texto** (ex.: "Zona Sul e Centro: raio de 12 km").
  - Sem mapa e sem descoberta pública, como pede o ADR-015.
- **App (Área do proprietário → Orbit Connect):** tudo o que o web tem,
  mais:
  - **localização comercial**: loja pública com endereço digitado, ou base
    de atendimento aproximada/oculta sem endereço. A posição vem de um
    toque no mapa ou do GPS com precisão ≤ 100 m;
  - **áreas de atendimento**: raio, região de referência ou polígono
    desenhado no mapa Mapbox.

### Público (app, sem cadastro)

- Marcadores vêm do nosso banco, com cluster, e a busca acompanha a área
  visível do mapa. Área ampla demais pede para aproximar o mapa, sem
  consultar o servidor.
- Os filtros rápidos (instalação, higienização, conserto, PMOC,
  refrigeração) filtram de verdade.
- Lista "N empresas nesta área", resumo do ponto num *bottom sheet* e
  perfil completo: serviços, especialidades, onde atende, horários e
  certificações declaradas.
- Estados vazio, erro com "Tentar novamente", área ampla demais e perfil
  indisponível.
- Nenhuma ação falsa: não há solicitar, orçar, contratar, ligar ou
  conversar.

## 3. Modelo de dados e migrações

- Migração aditiva `20261218100000_cn02_connect_business_profiles`.
  Tabelas, índices e regras estão em [14 §2](14-cn02-business-profiles-contract.md).
  Em resumo:
  - rascunho separado da publicação: snapshot imutável `LIVE`, com
    projeção positiva;
  - `geography(…,4326)` com GiST em toda coluna espacial;
  - validação `ST_IsValid` e limite de 20.000 km² por área;
  - auditoria append-only;
  - `FORCE ROW LEVEL SECURITY` por organização e unidade em todas as
    tabelas.
- O PostGIS fica no schema `postgis`, conforme o contrato 12 e a B-17. Não
  há atualização de extensão nem de imagem.
- A taxonomia `2026.12.1` é versionada no código, com códigos estáveis. As
  28 regiões de referência são círculos **aproximados** e assim rotulados.

## 4. APIs e contratos

- **Empresa** (`/connect/company/*`, JWT):
  - permissões `connect.profile.read`, `connect.profile.manage` e
    `connect.profile.location.manage`;
  - a capacidade de plano `CONNECT_MARKETPLACE` é exigida em toda escrita;
  - localização e cobertura **só** por sessão móvel.
- **Público** (`@Public`):
  - taxonomia, regiões, viewport GeoJSON (`bbox` ≤ 25°, ≤ 300 itens,
    `truncated`) e perfil por slug;
  - ETag e `max-age=30`;
  - 404 igual para despublicado, pausado, inelegível ou inexistente.
- Mais 13 códigos de erro no catálogo público, OpenAPI regenerado
  (`openapi/party-connect-v1.openapi.json`) e DTOs do backend, do web
  (`connect.service.ts`) e do app (`connect_directory_contracts.dart`,
  `connect_company_repository.dart`).
- **BFF do portal:** a raiz `connect` entrou na lista positiva
  `ALLOWED_API_ROOTS`, sempre com sessão. Sem isso a área Connect do web
  recebia 404 do proxy. O defeito foi achado na homologação e tem teste.

## 5. Evidências visuais reais

Capturas tiradas contra um backend local descartável. Os quatro perfis foram
publicados **pela API**, como uma empresa faria, e nada foi simulado no app.
Ferramenta: `scripts/homologate-connect-profiles.mjs`.

| Empresa | Configuração | Estado |
|---|---|---|
| Clima Boa Viagem | loja pública + raio de 12 km | publicada |
| Frio Norte Refrigeração | base aproximada em Olinda + região + polígono | publicada |
| Ar Puro Jaboatão | base oculta + raio de 9 km, só a área aparece | publicada |
| Refrigeração Madalena | loja | **pausada**: não aparece no mapa (verificado pela API pública e pela lista) |

**Web** ([evidence/cn-02/web](evidence/cn-02/web/)):

- 01 — estado e perfil;
- 02 — catálogo;
- 03 — certificações;
- 04 — horários;
- 05 — áreas em texto;
- 06 — pré-visualização;
- 07 — histórico.

**App, iPhone 17 / iOS 27.2** ([evidence/cn-02/ios](evidence/cn-02/ios/)):

- Explorar:
  - 01 — Brasil inteiro, "Aproxime o mapa";
  - 02 — Recife, lista;
  - 03 — mapa com marcadores;
  - 04 — resumo do ponto;
  - 05–06 — perfil público;
  - 07 — Dark.
- Área do proprietário:
  - 08–09 — estado e editores;
  - 10 — raio no mapa;
  - 11 — loja no mapa;
  - 12 — catálogo;
  - 13 — pré-visualização;
  - 14 — áreas em Dark.

A homologação achou e corrigiu, além do BFF:

- o editor de áreas abria no zoom 11 e o raio de 12 km cobria a tela
  inteira, sem a borda visível. Agora a câmera enquadra todas as áreas, e há
  teste de regressão;
- os campos do catálogo e das certificações estavam encostados (rótulo
  sobre a borda do campo de cima). Ganharam espaçamento.

## 6. Isolamento e privacidade

- **Organizações e unidades.** O e2e "isola organizações e unidades (API e
  RLS)" roda com o *pool* do runtime (RLS ativo):
  - outra organização não lê nem altera o perfil;
  - `?businessUnitId=` de unidade alheia recebe `CONNECT_UNIT_FORBIDDEN`;
  - consultas diretas às tabelas não atravessam o tenant.
- **Público:**
  - leitura só por funções `SECURITY DEFINER` com projeção positiva,
    filtrada duas vezes (na publicação e na leitura);
  - nunca expõe documento, contatos, endereço de base, cobertura exata, IDs
    internos ou dados do ERP;
  - o teste do perfil público confere que não há termos proibidos.
- **Localização:**
  - base de atendimento sem endereço, aproximada numa grade de 0,01° ou
    oculta;
  - centros de raio públicos numa grade de 0,02°;
  - nenhuma geocodificação, POI externo, Search Box, Directions ou Matrix;
  - a posição do aparelho não é guardada;
  - a permissão de localização só é pedida quando o usuário toca em "Usar
    minha localização" ou "Usar GPS".
- **Elegibilidade:**
  - conferida ao publicar ou retomar e **em toda leitura pública**, sem
    cache;
  - mudanças em assinatura ou organização derrubam a visibilidade na hora,
    por gatilho;
  - o *worker* revalida e restaura quando a situação se regulariza;
  - dados e histórico nunca são apagados.
- **Flags** ficam só no servidor. O app não guarda resultados do diretório,
  então um cache local não mantém um perfil oculto visível nem concede
  acesso.

## 7. Testes

Só testes focados, sem rodar todas as suítes.

| Camada | Teste | Resultado |
|---|---|---|
| Backend e2e | `connect-profiles.e2e-spec.ts` (banco descartável com a imagem compartilhada) | 12/12 |
| Backend e2e | `relational-integrity.e2e-spec.ts`: inventário de FKs atualizado. Falhava já no CN-01 por não listar as FKs do Party | verde |
| Backend unitário | `connect-public-projection.spec.ts` | 9/9 |
| Web | vitest do BFF (inclui o novo teste do `connect`) + `connect.service` | 70/70 |
| Web | `tsc` e eslint dos arquivos tocados | ok |
| App | `flutter analyze --fatal-infos` (app inteiro) | sem avisos |
| App | `connect_company` (8), `connect_directory` (11), `connect_shell`, `mapbox_isolation`, `router_boots`, `location_service`, `owner_area`, `owner_capture` | 74/74 |
| App, integração | `connect_directory_homologation_test.dart` no simulador, contra a API real | 2/2 |
| Segurança | token Mapbox só por `--dart-define`; ocorrências nos logs | 0 |

Notas sobre a homologação:

- **Toque nativo no marcador.** No iOS, o toque sintético do `flutter_test`
  não chega à view nativa da Mapbox, porque a `UiKitView` só recebe toques
  do UIKit. O teste tenta o toque real e, se o resumo não abre, entrega o
  mesmo evento que o toque nativo entrega (`onPointTap` com o slug lido da
  API pública).
  - O que fica comprovado: o marcador desenhado no ponto exato, o resumo e
    o perfil.
  - O que não fica: o *hit-test* nativo (`queryRenderedFeatures`), que
    precisa de toque manual em aparelho (§8).
- **Diálogo de localização preso.** Uma execução anterior deixou um diálogo
  de localização do sistema preso no simulador. Ele aparecia até sobre um
  app Flutter vazio, e também ao rodar o commit `47e9a24a`. Não era do app:
  reiniciar o simulador resolveu, e o script agora reinstala o app antes de
  rodar.

## 8. Pendências e riscos

| Item | Situação | Dono |
|---|---|---|
| Atualizar a cadeia com `origin/staging` (`83f9f44f`, Toolkit) | Conflito só em `schema.prisma` (manter os dois blocos). A ordem das migrações está ok. Falta decidir como atualizar a cadeia (merge de staging em CN-01 → CN-01.A → CN-02 ou rebase) e depois rodar os e2e do Connect e do Toolkit juntos | Produto/Eng |
| B-05: Connect em quais planos | **Provisório**: todos os planos vigentes (conjunto `OPERACIONAL`). Produto precisa confirmar | Produto |
| B-06: termos do prestador na adesão | Não implementado; depende do texto jurídico | Jurídico |
| Toque nativo no marcador e cluster | Conferir à mão em iPhone e Android reais | QA |
| Tema escuro do app | O mapa segue Light/Dark; folhas e telas continuam no tema claro do app, que só tem `OrbitTheme.light()` | Design/Mobile |
| Regiões de referência | 28 círculos aproximados (capitais e Brasília). Limites oficiais de municípios ficam para depois, com fonte própria | Dados |
| Desempenho espacial | Índices GiST criados e consultas limitadas por `bbox`. O `EXPLAIN` **não** foi rodado com o papel restrito do runtime nem com volume real | Eng |
| Cache | Sem Redis no diretório, por escolha (o pedido proíbe cache velho). A carga cai no PostgreSQL, atenuada por ETag e `max-age=30` | Eng |
| Prestadores salvos | Não implementado; precisa do fluxo de sessão Party | CN posterior |
| Deploy | A migração depende da imagem compartilhada (B-17) estar em produção antes | Plataforma |

## 9. Prontidão para o CN-03

- Perfis publicados, elegíveis e visíveis já existem com slug estável, e o
  público chega a eles sem cadastro.
- `ConnectEligibilityService.assertDiscoverable(profileId)` está pronto: toda
  ação comercial do CN-03 (solicitação, orçamento) deve chamá-lo. Ele
  responde `403 CONNECT_PROFILE_UNAVAILABLE` se o perfil deixou de estar
  publicado ou elegível.
- `acceptingRequests` já é gravado e exibido. O CN-03 só precisa respeitá-lo
  ao abrir solicitações.
- O catálogo já tem modalidade comercial e valor informativo, mas não há
  orçamento: o CN-03 parte do código de serviço da taxonomia.
- Antes de começar, é preciso atualizar a cadeia com `origin/staging` (§8).
