# Relatório de conclusão — CN-01

Data: 2026-12-17. Branch `feat/cn-01-party-public-shell`.

## 1. Estado do Git e referência utilizada

| Item | Valor |
|---|---|
| Base | `origin/staging` @ `57962e98` (atualizada por `git fetch`; sem novos commits no fim do trabalho) |
| Cadeia | `staging` → CN-00 (`978718f1`) → CN-00.A (`fcdd8837`) → merge de `origin/staging` (`4e912931`, sem conflitos) → commit do CN-01 |
| Relação com `origin/staging` | 0 commits atrás; à frente apenas com CN-00, CN-00.A, o merge e o CN-01 |
| Fora do escopo | Nenhum merge em `main`, deploy ou alteração de produção. Worktree do Codex e alterações locais da checkout principal intocados |

Revalidação dos 68 commits integrados, restrita aos componentes que o CN-01
toca: autenticação e limites (`auth-rate-limit` e2e), Portal do Cliente
(`customer-portal` e2e, mesmo padrão de identidade fora do tenant), contexto
RLS, catálogo de erros, roteador mobile e suítes de segurança do app.

## 2. Decisões atualizadas

- **Connect é a única funcionalidade pública.** O Party é a identidade do
  Connect (ADR-013 revisada, contrato `party-identity 2.0.0`).
- **Toolkit** é exclusivo de profissionais autorizados de empresas com teste
  de 15 dias válido ou assinatura com o recurso (inclusive Essencial), pela
  autenticação, contexto organizacional, RBAC e entitlements existentes. Não
  usa Party. No shell público é só uma aba com benefícios e os CTAs.
- **Mapbox só para visualizar e interagir com o mapa.** Sem Geocoding
  (temporário ou permanente), Search Box, Directions, Matrix, POIs externos ou
  GL JS (ADR-014 revisada). Navegação manual por lista própria de cidades.
- **`@Surfaces`, cabeçalhos e parâmetros `MOBILE` não provam origem.**
  Controles reais: credencial, autorização, isolamento, validação, limites e
  atestação.
- **Infra única com o Codex** para PostGIS + pgvector + pg_trgm: proposta,
  janela, sequência e rollback em [10 §4](10-geospatial-stack-operations-and-costs.md).
  Etapa de troca de imagem **interrompida para decisão compartilhada**.

## 3. Funcionalidades implementadas

**Backend (NestJS)**

| Item | Detalhe |
|---|---|
| Party | Sessão de visitante sob demanda; refresh opaco (`pr_…`, SHA-256 em repouso), rotativo, com janela de 30 s e revogação da família em reuso; logout; perfil e preferências do Connect; conversão visitante → conta por código de e-mail, transacional e idempotente (`ATTACHED`, `MERGED`, `SIGNED_IN`); exclusão de dados; auditoria pseudônima |
| Isolamento | `actorType = PARTY`, chave RLS `app.party_id`, `FORCE RLS` em todas as tabelas, nenhuma política para atores profissionais ou de portal; funções `SECURITY DEFINER` com `search_path` fixo e grants explícitos |
| Abusos | Limites por IP e por credencial em todas as rotas públicas do Party; orçamento estrito para contas; resposta uniforme contra enumeração de e-mails; tentativas limitadas por código |
| Atestação | Verificadores reais de Play Integrity (decodificação no servidor) e App Attest (cadeia até a raiz Apple configurada, nonce, keyId, rpId, contador, ambiente). Modo `observe` por padrão (sessão `LOW`); `enforce` falha no boot sem verificador. Nada simula atestação válida |
| Connect | `GET /connect/config` com estilos do mapa, flags e versões legais |
| Flags | `PARTY_IDENTITY_ENABLED` e `CONNECT_PUBLIC_ENABLED`: sem elas as rotas não existem. Autenticação profissional e Nexus inalterados |

**Mobile (Flutter)**

| Item | Detalhe |
|---|---|
| Shell | Mapa em tela cheia, navegação flutuante (Explorar, Pedidos, Toolkit, Conta), bottom sheet, "Sou profissional"/"Workspace" em destaque |
| Flag | `ORBIT_CONNECT_SHELL` em tempo de build, **desligada por padrão**; mesmo compilado, o shell só aparece se `/connect/config` responder. Sem shell, o app abre em `/login` como hoje |
| Mapa | SDK oficial `mapbox_maps_flutter` 3.37.1 (iOS e Android), inicializado só na aba Explorar; estilos Light/Dark vindos do servidor; fonte GeoJSON com clustering (vazia até o CN-02); logo e atribuição visíveis |
| Estados | Carregando, mapa indisponível (com "Tentar novamente"), sem resultados, permissão negada ("Abrir ajustes" e "Escolher cidade") |
| Localização | Opcional; alternativa manual pela lista de cidades; posição do aparelho nunca é enviada nem salva |
| Profissional | Recuperação de sessão e acesso direto ao workspace; sessões profissional, portal e Party independentes |
| Conta | Cartão profissional, visitante/conta do Connect, tema do mapa, código por e-mail com aceite dos termos, exclusão de dados, links legais |
| Web | Nenhuma mudança: sem mapa, descoberta ou cadastro de consumidor |

## 4. Migrações e contratos

| Item | Detalhe |
|---|---|
| `20261217120000_cn01_party_identity_foundation` | 8 tabelas (`parties`, `party_accounts`, `party_sessions`, `party_challenges`, `party_account_conversions`, `party_consents`, `party_audit_events`, `connect_party_preferences`), políticas e 11 funções |
| `20261217121000_cn01_postgis_foundation` | Schema `postgis` + extensão **somente se a imagem oferecer**; `app_postgis_available()`. Segura em todas as imagens atuais |
| Ordem com o Codex | Ambas ordenam antes da migração local do Codex `20261217173000_toolkit_foundation`; blocos do `schema.prisma` serão unidos na integração |
| Contratos | [09](09-shared-party-identity-contract.md) 2.0.0; espelho mobile em `party_contracts.dart`; 6 códigos `PARTY_*` no catálogo público |
| OpenAPI | [`openapi/party-connect-v1.openapi.json`](openapi/party-connect-v1.openapi.json): 9 caminhos, 10 operações, 24 schemas, gerado dos decorators por `backend/scripts/export-connect-openapi.ts` |

## 5. Evidências visuais

Capturas reais do app no simulador iOS (iPhone 17, iOS 27.2), build debug com
`ORBIT_CONNECT_SHELL=true` e `/connect/config` servido localmente pela função
real do backend. **Sem token Mapbox**, portanto o estado exibido é "Mapa
indisponível": as imagens **não** validam o mapa real.

| Arquivo | Tela |
|---|---|
| [01](evidence/cn-01/01-explorar.png) | Explorar: busca, "Sou profissional", aviso de mapa indisponível, sheet, navegação |
| [02](evidence/cn-01/02-escolher-cidade.png) · [03](evidence/cn-01/03-busca-cidade.png) · [04](evidence/cn-01/04-cidade-escolhida.png) | Escolha manual de cidade e resultado |
| [05](evidence/cn-01/05-pedidos.png) | Pedidos (estado vazio) |
| [06](evidence/cn-01/06-toolkit.png) · [07](evidence/cn-01/07-toolkit-ctas.png) | Toolkit: benefícios e CTAs |
| [08](evidence/cn-01/08-conta.png) | Conta: acesso profissional, Connect sem identidade ativa, links legais |
| [09](evidence/cn-01/09-volta-explorar.png) | Retorno ao Explorar preservando a cidade |

As capturas revelaram um defeito (navegação sobre o seletor de cidade),
corrigido antes do commit; as imagens já mostram a correção.

## 6. Validações realizadas

| Validação | Resultado |
|---|---|
| Backend `typecheck`, `build`, ESLint dos arquivos alterados | OK |
| `lint:public-errors`, `contracts:guard` | OK |
| Jest unitário (party, RLS, common, identity, customer-portal) | 56 suítes, 289 testes OK |
| E2E Party + Portal do Cliente + limites de autenticação (PostgreSQL descartável) | 32/32 OK |
| E2E Party em imagem com PostGIS (local) | 9/9 OK, incluindo funções espaciais como papel de runtime |
| Dump/restore com PostGIS | OK em imagem com PostGIS; **falha** na imagem atual de backup (comprovado) |
| Flutter `analyze --fatal-infos` | Sem problemas |
| Flutter: shell Connect + suítes de segurança | 91/91 OK |
| Flutter suíte completa (antes do ajuste final) | 1515 OK; 4 falhas **pré-existentes** (`portal_capture_test` ×3, `customer_commercial_flow_test` ×1), reproduzidas em `origin/staging` limpo |
| Android `flutter build apk --debug` | OK |
| iOS `flutter build ios --simulator` (sem assinatura) e execução no simulador | OK |

Não houve bateria extensiva: só suítes ligadas aos componentes tocados.

## 7. Pendências, riscos e limitações

| Item | Situação |
|---|---|
| **Homologação Mapbox bloqueada** | Sem tokens `pk.` reais nem estilos Orbit publicados. O mapa real **não foi validado**; mocks e simulador sem token não contam |
| Decisão de infra com o Codex | Versões divergem: CNPG PostGIS 3.6.4 / pgvector 0.8.7 × PGDG 3.7.0 / 1.0.0; CNPG PostGIS 17 publica 17.11 e produção roda 17.12. Manifesto CNPG, compose e imagem de backup **não alterados** |
| Atestação nativa | App ainda não chama Play Integrity / App Attest: sessões `LOW`. Gate antes da ativação pública |
| E-mail de código | Sem provedor configurado a API responde 503 e o app mantém o visitante |
| Gates legais | Termos e política de privacidade públicos, divulgação da telemetria Mapbox e rótulos das lojas antes de qualquer flag em produção |
| Contagem de MAU | Confirmar com a Mapbox se conta na inicialização do SDK (esperado) ou na abertura do app; faixa paga acima de 25 mil MAU não confirmada publicamente |
| Plugin `geocoding` existente | Já usado pelo app profissional (geocodificador do aparelho para evidência de assinatura); não é Mapbox e não é usado pelo Connect |
| Lint pré-existente | Erros de ESLint em arquivos de identidade/operações não alterados pelo CN-01 |
| Visual | No sheet recolhido, parte do conteúdo aparece abaixo da navegação flutuante; ajuste de acabamento para o CN-02 |

## 8. Configurações manuais necessárias

| Onde | Variável | Uso |
|---|---|---|
| Backend | `PARTY_IDENTITY_ENABLED=true` | Registra as rotas do Party |
| Backend | `CONNECT_PUBLIC_ENABLED=true` | Registra `/connect/config` |
| Backend | `CONNECT_MAPBOX_STYLE_LIGHT`, `CONNECT_MAPBOX_STYLE_DARK` | URIs `mapbox://styles/…` dos estilos Orbit |
| Backend | `PARTY_ATTESTATION_MODE` (`observe`/`enforce`) | Exigência de atestação |
| Backend | `PARTY_PLAY_INTEGRITY_PACKAGE_NAME`, `PARTY_PLAY_INTEGRITY_SERVICE_ACCOUNT_B64`, `PARTY_PLAY_INTEGRITY_CERT_DIGESTS` | Play Integrity (projeto Google Cloud + conta de serviço dedicada) |
| Backend | `PARTY_APP_ATTEST_APP_ID`, `PARTY_APP_ATTEST_ROOT_CA_B64`, `PARTY_APP_ATTEST_ENVIRONMENT` | App Attest (Team ID + bundle, raiz Apple, ambiente) |
| Backend | Provedor de e-mail existente | Envio de códigos de conta |
| Build mobile | `--dart-define=ORBIT_CONNECT_SHELL=true` | Compila o shell (só em builds de homologação) |
| Build mobile | `--dart-define=MAPBOX_ACCESS_TOKEN=pk…` | Token público por plataforma e ambiente, escopos mínimos |
| Mapbox | Conta com MFA, estilos Orbit Light/Dark, tokens e alertas de cobrança | B-02, B-13, B-15 |
| Banco | Após decisão com o Codex: troca de imagem e execução do bloco PostGIS na janela | 10 §4.5 |
| Testes locais | `ORBIT_E2E_POSTGRES_IMAGE` | Rodar e2e numa imagem com PostGIS |

## 9. Prontidão para o CN-02

Pronto no código: identidade Party isolada, configuração pública por flag,
shell com mapa e fonte GeoJSON clusterizada, fundação PostGIS condicional e
padrão de chamadas qualificadas validado.

Pré-requisitos antes do CN-02 usar dados geográficos em staging: (1) decisão
de infra com o Codex e troca coordenada das imagens; (2) tokens e estilos
Mapbox reais para homologar o mapa em aparelhos. A ativação pública continua
dependendo de termos, privacidade, atestação e homologação externa.

O CN-02 não foi iniciado.
