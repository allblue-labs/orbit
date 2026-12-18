# TK-01 | Contrato único de PostgreSQL com o CN-01

Referência consultada: docs/cn-00a-consolidacao-arquitetural, fcdd8837, documento 10 sobre geoespacial. O worktree do CN-01 estava em 4e912931 na consulta. O TK-01 partiu de origin/staging 57962e98. Ambos mostravam 20261216140000_preventive_checklists_manual_selection como última migration versionada antes do Toolkit. O sufixo 20261217173000_toolkit_foundation é local, não uma reserva confirmada pelo Opus. Revisar novamente a ordem e a junção dos blocos Prisma antes da integração. Não há dependência de Party.

## Matriz de artefatos

|Contexto|Base e versão|Digest e decisão|
|---|---|---|
|Teste relacional local do TK-01|postgres:17.12-trixie|sha256:2c8b5bd9fc09bfde001dd6a6f7cd19294a20be098d555b64c945a1de8a233a49, inspecionado localmente; não comprova PostGIS nem pgvector|
|Local/staging futuro|CN-00.A propõe postgis/postgis:17-3.6 Debian, substituindo o padrão Alpine via POSTGRES_IMAGE|Digest conjunto pendente; verificar minor 17.12, PostGIS 3.6.x, pgcrypto, vector e pg_trgm no mesmo artefato|
|Produção futura|Família ghcr.io/cloudnative-pg/postgis, PG 17.12, PostGIS 3.6.x, trixie|Variante CNPG, patches, disponibilidade de vector, versão de pg_trgm e digest pendentes de plataforma/CN-01|
|Backup e verificação de restauração|Estágio pg-tools baseado em postgres:17.12-trixie com postgresql-17-postgis-3 e os mesmos módulos de vector e contrib no servidor de restauração|Fixar versões de pacotes, plataforma e digest final com CN-01; não usar a imagem de teste simples para restaurar extensões|

Aprovar um único conjunto por ambiente, não uma imagem alternativa do Toolkit. Antes de promover, fixar por digest em manifesto comum e registrar versões disponíveis e instaladas de cada extensão, arquitetura, bibliotecas e compatibilidade com a imagem anterior. Não inferir compatibilidade de tags. O TK-01 não cria extensão nem modifica Compose, Dockerfile, backup ou produção.

## Ordem e isolamento

1. Validar em cópia descartável o artefato comum e as bibliotecas. Usar conexão direta do migrador, sem PgBouncer. Preservar pgcrypto e políticas atuais.
2. CN-01 é responsável pelo schema postgis e pela extensão postgis. Proposta ainda não ratificada: schema toolkit_ext para vector e pg_trgm em migration futura única, somente após aprovação. Qualificar tipos, funções, operadores e classes de índice. Não incluir schemas graváveis no search_path. Funções privilegiadas do Connect seguem pg_catalog, public, postgis conforme CN-00.A após verificar ausência de CREATE para runtime; Toolkit não requer SECURITY DEFINER.
3. Proprietário de migrations cria extensões. Runtime sem SUPERUSER, BYPASSRLS, CREATE ou propriedade; apenas USAGE e operações necessárias (incluindo leitura de spatial_ref_sys quando exigida pelo Connect). Preservar Prisma em public, tipos especializados em SQL qualificado. Não alterar o search_path das sessões compartilhadas. Contexto RLS sempre local à transação; testar reuso sob PgBouncer em modo transacional.
4. A migration relacional TK-01 é independente dessas extensões. Integrar após as predecessoras reais e verificar colisões de timestamp, drift, papéis, FKs e migração com os dois conjuntos. Não criar índices vetoriais neste PR.

## Liberação, restauração e reversão futuras

Antes de trocar imagem: backup consistente, inventário de extensões, versões e papéis, ponto de recuperação e restauração ensaiada. Subir destino isolado compatível, instalar bibliotecas antes de restaurar, preparar papéis e schemas, restaurar com falha imediata e conferir versões, donos, permissões, contagens, RLS, consultas espaciais e operadores das extensões instaladas. Validar também recuperação física/WAL conforme a plataforma e o verificador semanal. Não considerar sucesso do dump prova de restauração.

Promover primeiro em homologação, depois por janela coordenada, com Toolkit desligado. Reverter aplicação por flags mantendo tabelas e dados. Só retornar à imagem anterior se suportar todas as extensões e versões persistidas; em caso contrário, restaurar em cluster compatível separado e reconciliar escritas antes da troca. Nunca remover extensões em cascata. Sem validação ou digest conjunto, bloquear a troca de imagem, não o desenvolvimento relacional.
