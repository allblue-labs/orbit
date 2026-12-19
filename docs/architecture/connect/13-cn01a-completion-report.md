# Relatório de conclusão — CN-01.A

Branch `feat/cn-01a-infra-homologacao`, criada a partir de
`feat/cn-01-party-public-shell` (`43e6a637`), que por sua vez parte de
`origin/staging` (`57962e98`). Sem deploy, sem merge em `main`, sem
alteração em produção, no Nexus ou no worktree do Codex. Nenhuma imagem foi
publicada em registry.

## 1. Implementado

### Infraestrutura PostgreSQL

- Imagem compartilhada `orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1`
  (stage `orbit-postgres` do `backend/Dockerfile`), construída sobre a imagem
  CNPG de produção (mesmo PostgreSQL 17.12, mesmo uid 26). Acrescenta:
  - PostGIS 3.6.4 do arquivo permanente PGDG;
  - dependências do snapshot Debian `20261123T000000Z`;
  - o entrypoint oficial;
  - pgvector 0.8.7, conferido e travado.
  - Digest do índice: `sha256:d24b3a05…c52e`.
- `deploy/postgres/build-image.sh` gera o build reproduzível em amd64 e
  arm64, com as opções `--load` e `--push`.
- Dois ensaios da troca de imagem no mesmo volume:
  - `rehearse-image-switch.sh`: produção, CNPG → nova imagem;
  - `rehearse-staging-switch.sh`: compose, alpine → nova imagem.
- A imagem de backup/restore passou a derivar da imagem compartilhada.
- `orbit-backup` agora inclui as extensões no dump e no manifesto e as
  confere no restore. Antes, `--schema=public` descartava todas as extensões
  do arquivo, inclusive o `pgcrypto`.
- `provision-database-roles` concede `USAGE` em `postgis` e `extensions`
  ao runtime e ao `orbit_backup`, sem `CREATE`.
- O harness de e2e e o CI passaram a usar a imagem compartilhada.
- Contrato para o Codex: [12](12-postgresql-shared-image-contract.md).

### Migração determinística

- A migração `20261217122000_cn01a_require_shared_extensions`:
  - falha se a imagem não oferece PostGIS, pgvector ou pg_trgm;
  - cria os schemas `postgis` e `extensions`;
  - confere schema e versão de cada extensão;
  - expõe `app_database_extensions_ready()`.
- As migrações publicadas não foram alteradas.
- A ordem com TK-01 e TK-02 está documentada (12 §3).

### Mapa (Mapbox)

- Troca de estilo Light/Dark com a aba aberta. O `MapWidget` do SDK só lê
  `styleUri` ao nascer; agora o estilo é trocado com `loadStyleURI`.
- As camadas próprias (clusters e pontos) usam emissão 1. No Orbit Dark, a
  iluminação 3D escurecia os pontos até ficarem quase invisíveis.
- Folha recolhida: a altura mínima passou a ser calculada pela área segura,
  pela barra flutuante e pelo conteúdo. Título, cidade e botão de
  localização ficam inteiros acima da barra. Há teste de regressão, e ele
  falha com o valor antigo.
- A justificativa de localização em pt-BR (`InfoPlist.strings`) agora
  menciona o Connect. É ela que o iOS mostra; o CN-01 só tinha atualizado o
  `Info.plist`.
- Novos artefatos de homologação:
  - `integration_test/connect_map_homologation_test.dart`;
  - `tool/homologate-connect-map.sh`, que funciona com simulador iOS e
    emulador Android, passa o token só por `--dart-define` e mascara o token
    no log.

### Identidade e segurança

- Integração nativa da atestação:
  - Play Integrity no Android, com ponte Kotlin e `com.google.android.play:integrity:1.7.0`;
  - App Attest no iOS, com ponte Swift.
  - `PartyClient` pede o desafio e envia a prova quando ela existe.
  - Sem prova, cria a sessão `LOW`. Não há caminho que simule atestação.
- O código de acesso por e-mail usa o `EmailService` existente (Amazon SES,
  remetente transacional, supressão e rastreio de envio). Não há
  infraestrutura paralela.
- Kill switch do servidor:
  - o app revalida `/connect/config` a cada retorno ao primeiro plano;
  - um 404 desliga o Connect e apaga o cache;
  - o cache offline expira em 72 h.

## 2. Validado

### Banco, imagem e backup

| Verificação | Resultado |
|---|---|
| Build reproduzível: dois builds, um `--no-cache` | Digests idênticos |
| Init limpo e extensões criadas nos schemas corretos | `C.UTF-8`; PostGIS 3.6.4, vector 0.8.7, pg_trgm 1.6 |
| 193 migrações do zero + suíte de extensões + e2e do Party | 14/14 |
| Via PgBouncer: extensões, RLS e fila | 9/9 |
| Backup → restore | Aprovado; extensões, contagem de RLS forçada e de policies idênticas |
| Imagem sem extensões | A migração para com `EP0001` |
| Ensaio de produção no mesmo volume | Dados idênticos; reversão possível antes da migração; impossível depois |
| Ensaio de staging (alpine → nova imagem) | Dados idênticos; 17.11 → 17.12; `REINDEX`; reversão; migração |
| Migrações TK-01 e TK-02 (cópia somente leitura) | Aplicam depois das nossas, com `extensions_ready = true` |

A suíte de extensões cobriu:
- uso pelo runtime de funções e operadores qualificados;
- `search_path` inalterado;
- ausência de `CREATE` nos schemas;
- isolamento de RLS com `geography`, `vector` e trigramas sob índices GiST, GIN e HNSW;
- nenhum vazamento de contexto entre 40 clientes do pool.

Sobre o caso de 256 clientes do `pgbouncer-rls`: a rodada final passou. Em
rodadas anteriores houve `ECONNRESET` intermitente na porta publicada do
Docker Desktop, um problema do ambiente e não da imagem.

### Mapa real

- Token `pk.` real e estilos Orbit Light/Dark publicados (HTTP 200).
- Plataformas: iPhone 17 no simulador (iOS 27.2) e emulador Android (API 37,
  Google Play).
- Cada plataforma tem 10 evidências em [evidence/cn-01a](evidence/cn-01a/),
  separadas em `ios/` e `android/`.

| Item | iOS | Android |
|---|---|---|
| Mapa real com Orbit Light e Orbit Dark | ✓ | ✓ |
| Troca de tema com a aba aberta | ✓ | ✓ |
| Posicionamento manual por cidade | ✓ | ✓ |
| Fonte GeoJSON com cluster (fixtures locais de Recife) | ✓ | ✓ |
| Pedido de localização só após o toque | ✓ | ✓ |
| Logo e atribuição visíveis acima da folha | ✓ | ✓ |
| Folha recolhida acima da barra | ✓ | ✓ |

A referência visual original do CN-01 foi mantida em `evidence/cn-01/`.

### Identidade, e-mail e flags

| Verificação | Resultado |
|---|---|
| SDK Mapbox fora do workspace profissional | Só `connect_map.dart` importa o SDK (teste de guarda); o registro nativo do plugin não inicializa o SDK |
| Ponte de atestação, Android | `UNAVAILABLE`, código Google −1 (`API_NOT_AVAILABLE`), sem configuração |
| Ponte de atestação, iOS | `UNSUPPORTED` no simulador |
| Nonce inválido | `INVALID` nas duas plataformas |
| Cliente sem prova da plataforma | Segue sem atestação, com 3 testes do fluxo |
| Builds | APK debug e app de simulador iOS compilados com as pontes |
| E-mail | 4 testes sobre o `EmailService` real, com dublê só no cliente SES: remetente transacional, destinatário normalizado, código no corpo; supressão ou falha do SES ⇒ 503, nunca "enviado" |
| Flags do servidor | Sem `CONNECT_PUBLIC_ENABLED` e `PARTY_IDENTITY_ENABLED`, nenhuma rota é registrada (padrão em produção; as flags não constam em `deploy/`) |
| Desligar o Connect | Basta mudar a configuração e reiniciar o backend, sem nova publicação do app; o app recolhe o Connect no próximo retorno ao primeiro plano (testado) |

### Verificações executadas

- `flutter analyze --fatal-infos`: sem problemas.
- Testes direcionados: `test/features/connect_shell_test.dart`,
  `test/security`, `test/core/party_client_attestation_test.dart`.
- No backend: specs do Party e e2e direcionados.
- Não rodei as suítes completas novamente, conforme a orientação.

### Custos

A seção 10 §7 foi recalculada com as faixas oficiais: 25 mil MAU grátis,
depois US$ 4,00, US$ 3,20 e US$ 2,40 por mil MAU.

| Cenário | Antes (teto) | Agora |
|---|---|---|
| S4 | US$ 700 | US$ 640 |
| S4, contando profissionais | US$ 800 | US$ 720 |
| S5 (novo, 500 mil MAU) | — | US$ 1.400 |

## 3. Bloqueado por configuração externa

| Item | O que falta | Dono |
|---|---|---|
| Rollout da imagem (B-17) | Publicar a imagem; reconstruir o `orbit-backup`; trocar em staging (12 §7.2); trocar em produção em janela (12 §7.3). **Nenhuma branch com a migração `20261217122000` pode ser implantada antes disso** | Release/plataforma |
| Codex | Confirmar o contrato 12 (schema `extensions` no lugar de `toolkit_ext`; sem `CREATE EXTENSION` no Toolkit) | Codex |
| Mapbox | Tokens por plataforma e ambiente com restrição de pacote/bundle; alerta de cobrança; confirmar a contagem de MAU no painel | Conta Mapbox |
| Mapa em aparelho físico | Homologar em Android e iOS reais. O ponto azul após a permissão não foi comprovado: no iOS o diálogo não é tocável pelo `simctl` e o emulador Android (API 37) não entregou posição | QA |
| Play Integrity | Projeto Google Cloud vinculado no Play Console, distribuição pelo Play, conta de serviço e digests (`PARTY_PLAY_INTEGRITY_*`) | Plataforma |
| App Attest | Capability e entitlement `appattest-environment`, `PARTY_APP_ATTEST_*` | Plataforma |
| Atestação em aparelho real | Homologação obrigatória antes de `enforce` ou da ativação pública | QA |
| E-mail | Credenciais SES do ambiente autorizado e envio de teste real (o `.env` local não tem SES) | Plataforma |
| Jurídico e lojas | Termos e privacidade publicados (D-23); rótulos de privacidade (B-11) | Jurídico/produto |

O passo a passo completo da configuração de atestação está em 09 §7.1.

## 4. Nada do CN-02 foi iniciado

Não há tabelas de perfil, publicação, descoberta nem pontos reais.
`showPoints` só recebeu fixtures dentro do teste de homologação.
