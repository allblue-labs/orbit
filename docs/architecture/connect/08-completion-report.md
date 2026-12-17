# Relatório de conclusão — CN-00 e CN-00.A

Data: 2026-12-17. Escopo exclusivamente documental.

> Registro histórico. As decisões sobre Toolkit, Party compartilhado e
> geocodificação foram revistas no CN-01 — ver [11](11-cn01-completion-report.md).

## 1. Git

| Item | Valor |
|---|---|
| Base da auditoria | `staging` local @ `660931fc` |
| CN-00 | branch `docs/cn-00-connect-architecture`, commit `978718f1`, publicado em `origin` |
| CN-00.A | branch `docs/cn-00a-consolidacao-arquitetural`, criada a partir de CN-00 (contém o commit `978718f1`) |
| `origin/staging` | `57962e98` — 68 commits à frente de `660931fc` |
| `origin/main` | `4b9b626c` — 65 commits à frente de `660931fc` |
| `origin/main` × `origin/staging` | divergentes: 6 commits só na main, 9 só na staging; merge-base `4a84cd8a` |

`660931fc` é ancestral de `origin/staging` e de `origin/main` e não tem
commits próprios. As branches de documentação só adicionam arquivos em
`docs/architecture/connect/` e os ADRs 013–015, inexistentes nos dois remotos;
não há conflito textual previsto. Base de integração recomendada:
`origin/staging`. Nenhum merge ou rebase foi executado.

## 2. Decisões consolidadas

- **Responsabilidades**: Connect é dono do Public App Shell mobile; Opus faz
  todo o frontend web e Flutter (inclusive telas do Toolkit); Codex faz somente
  o backend do Toolkit.
- **Identidade**: Party é a identidade pública compartilhada do Orbit
  (ADR-013), implementada no CN-01; Toolkit consome o contrato
  `party-identity 1.0.0` ([09](09-shared-party-identity-contract.md)).
  Consultas públicas não exigem sessão. Autenticação profissional, RBAC, RLS e
  vínculos empresariais não mudam.
- **Superfícies** (ADR-015): mobile concentra mapa, descoberta, solicitações,
  comparação, comunicação, contratação, sessões de convidado e acesso
  profissional; web é exclusivamente o portal profissional, sem mapa nem SDK
  cartográfico. Localização e cobertura são configuradas no app, com
  permissão `connect.profile.location.manage` e superfície `MOBILE`.
- **Geoespacial** (ADR-014): Mapbox Maps SDK for Flutter, estilos Orbit
  Light/Dark, geocodificação temporária opcional por proxy (sem armazenar),
  PostgreSQL 17 + PostGIS no schema `postgis`, Redis para consultas próprias,
  GeoJSON. Descoberta, cobertura, elegibilidade e matching no backend Orbit.
- **Termos e privacidade** são gate de disponibilização pública (D-23).

## 3. Documentos alterados e criados

| Arquivo | Mudança |
|---|---|
| `00-architecture-specification.md` | Reescrito: auditoria com `origin/staging`, relação Git, módulos, Party, revisão de reaproveitamento de infraestrutura, D-01…D-23, flags |
| `01-domain-model-and-state-machines.md` | Tabelas de identidade movidas para Party; colunas `geography`; cobertura raio/polígono; matching em PostGIS; tabelas duplicadas removidas |
| `02-api-and-event-contracts.md` | Descoberta em GeoJSON, proxy de geocodificação temporária, endpoints de localização/cobertura só mobile, cache Redis, eventos em `party_jobs` |
| `03-security-and-access-matrix.md` | Controles de superfície, Mapbox e PostGIS; permissão de localização; funções de participante |
| `04-guest-session-lifecycle.md` | Ciclo de vida do Party, só mobile; fusão com participantes |
| `05-ux-flows-and-visual-spec.md` | Reescrito: shell mobile com Mapbox, seletor de pino, editor de cobertura, portal web sem mapa |
| `06-pr-roadmap.md` | Reescrito: CN-01 identidade + PostGIS + mapa real; CN-02 perfis, coordenadas e áreas; CN-06 descoberta avançada só mobile; CN-07 distribuição regional e matching próprio |
| `07-shared-integration-decisions-and-blockers.md` | Decisões com o Toolkit atualizadas; bloqueios B-01…B-14 |
| `09-shared-party-identity-contract.md` | **Novo** — contrato para o Codex |
| `10-geospatial-stack-operations-and-costs.md` | **Novo** — tokens, telemetria, dados próprios, instalação do PostGIS, backup/restore/rollback, homologação, projeções de custo |
| `docs/adr/ADR-013…015` | **Novos** |

## 4. Revisão de infraestrutura (redução de duplicação)

Removidos do rascunho CN-00: BFF e cookie de convidado no web, tiles próprios,
fallback `bbox`, cobertura por município, `connect_events`,
`connect_request_attachments` e tabelas de identidade específicas do Connect.
Fila, idempotência, notificações e instalações sem organização passam a
existir uma única vez no módulo Party, para Connect e Toolkit.

## 5. PostGIS sem troca de major

- Produção: trocar a imagem CloudNativePG `17.12 standard` pela variante
  PostGIS da mesma 17.12 (PostGIS 3.6.x), em janela de manutenção (instância
  única).
- Local/staging: imagem PostGIS Debian 17 com a mesma minor do PostGIS.
- Backup/restore: a imagem de backup (`postgres:17.12-trixie`) precisa do
  pacote PostGIS **antes** de a extensão existir, senão a verificação semanal
  de restore falha.
- `spatial_ref_sys` fica no schema `postgis`, preservando o invariante de RLS
  forçada em `public`.
- Depois de `CREATE EXTENSION`, a imagem do banco não volta para variante sem
  PostGIS; rollback é por flags e imagem da aplicação.

## 6. Custos (USD/mês, sem mapas web e sem geocodificação permanente)

| Cenário | Total se só usuários do mapa contam MAU | Total se todo usuário do app conta |
|---|---:|---:|
| Lançamento (5 mil MAU) | $0 | $0 |
| Crescimento (28 mil) | $0 | $12 |
| Escala (95 mil) | $220 | $280 |
| Expansão (225 mil) | ≤ $741 | ≤ $841 |

Verificado: 25 mil MAU grátis no SDK mobile; 100 mil requisições grátis de
geocodificação temporária e US$ 0,75 por mil depois. **Não verificado**:
preço por MAU acima de 25 mil (usado US$ 4,00/mil como valor de planejamento)
e o momento em que o MAU é contado (B-13).

## 7. Bloqueios antes do CN-01

B-01 revisão do contrato 09 pelo Codex · B-02 conta, estilos e tokens Mapbox ·
B-03 tag/digest da imagem PostGIS 17.12 · B-04 atestação mobile · B-06
minutas legais · B-12 termos da geocodificação temporária · B-13 contagem e
preço de MAU · B-14 atualizar a base para `origin/staging`.

## 8. Restrições

Nenhum código, frontend, migration, dependência, configuração, Nexus ou
infraestrutura foi alterado. Nenhum deploy. CN-01 não foi iniciado. Commit e
push foram feitos por instrução explícita do usuário, que prevalece sobre a
restrição "não realizar commit/push" do briefing.

## 9. Limites da verificação

- Tags da imagem `ghcr.io/cloudnative-pg/postgis` para 17.12 e a variante
  equivalente a `standard` não foram confirmadas.
- Nomes dos papéis semeados não foram enumerados; o mapeamento de permissões
  é proposta.
- Metas de desempenho são alvos, não medições.
- Diagramas Mermaid não foram renderizados localmente.
