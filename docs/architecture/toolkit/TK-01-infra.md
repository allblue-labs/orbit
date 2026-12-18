# TK-01 | Contrato único de PostgreSQL com o CN-01

**Decisão compartilhada — CN-01.A:** Opus é responsável por construir e validar a imagem única do Orbit com PostgreSQL 17.12, PostGIS, pgvector e pg_trgm. O Toolkit não manterá imagem própria. A aquisição independente do TK-02 não depende dessas extensões.


1. Validar em cópia descartável o artefato comum e as bibliotecas. Usar conexão direta do migrador, sem PgBouncer. Preservar pgcrypto e políticas atuais.
2. CN-01 é responsável pelo schema postgis e pela extensão postgis. CN-01.A instala vector e pg_trgm em extensions; Toolkit não cria extensões. Qualificar tipos, funções, operadores e classes de índice. Não incluir schemas graváveis no search_path. Funções privilegiadas do Connect seguem pg_catalog, public, postgis conforme CN-00.A após verificar ausência de CREATE para runtime; Toolkit não requer SECURITY DEFINER.
3. Proprietário de migrations cria extensões. Runtime sem SUPERUSER, BYPASSRLS, CREATE ou propriedade; apenas USAGE e operações necessárias (incluindo leitura de spatial_ref_sys quando exigida pelo Connect). Preservar Prisma em public, tipos especializados em SQL qualificado. Não alterar o search_path das sessões compartilhadas. Contexto RLS sempre local à transação; testar reuso sob PgBouncer em modo transacional.
4. A migration relacional TK-01 é independente dessas extensões. Integrar após as predecessoras reais e verificar colisões de timestamp, drift, papéis, FKs e migração com os dois conjuntos. Não criar índices vetoriais neste PR.

## Liberação, restauração e reversão futuras

Antes de trocar imagem: backup consistente, inventário de extensões, versões e papéis, ponto de recuperação e restauração ensaiada. Subir destino isolado compatível, instalar bibliotecas antes de restaurar, preparar papéis e schemas, restaurar com falha imediata e conferir versões, donos, permissões, contagens, RLS, consultas espaciais e operadores das extensões instaladas. Validar também recuperação física/WAL conforme a plataforma e o verificador semanal. Não considerar sucesso do dump prova de restauração.

Promover primeiro em homologação, depois por janela coordenada, com Toolkit desligado. Reverter aplicação por flags mantendo tabelas e dados. Só retornar à imagem anterior se suportar todas as extensões e versões persistidas; em caso contrário, restaurar em cluster compatível separado e reconciliar escritas antes da troca. Nunca remover extensões em cascata. Sem validação ou digest conjunto, bloquear a troca de imagem, não o desenvolvimento relacional.

## Homologação local TK-01 e TK-02 — 17/12/2026

Contrato CN-01.A, commit 47e9a24a, docs/architecture/connect/12-postgresql-shared-image-contract.md. **B-17: proibido implantar em staging ou produção antes da adoção da imagem compatível no respectivo ambiente.** A aprovação local não remove o bloqueio.

- Imagem de Opus orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1, ID local arm64 sha256:cfab26d1e1a9cb21d2857e7f195ad9c4b8ed964d31bd1a39b2bdbdb16029b6ea. PostGIS 3.6.4 em postgis; vector 0.8.7 e pg_trgm 1.6 em extensions. Usar nomes qualificados. app_database_extensions_ready() verdadeiro, cast para extensions.vector e extensions.similarity executados como orbit_app.
- Prisma migrate deploy direto em banco descartável: criar orbit_app antes da cadeia histórica (primeiro ensaio falhou em 20260826180000 sem o papel). Em banco novo, sequência CN 120000 → 121000 → 122000 → TK 173000 → 190000 aprovada. Provisionamento combinado temporariamente com os grants do CN-01.A; preservar ambos os ajustes na integração.
- 17/17 tabelas tk_* com FORCE RLS. Aplicação e worker sem superusuário nem bypass. Aplicação sem CREATE em extensions, UPDATE em revisões ou DELETE em manifests.
- Seis testes PostgreSQL do Toolkit aprovados via PgBouncer local edoburu (transaction, pool de tamanho 1 por usuário/banco), redirecionando conexões em cópias temporárias; fixtures administrativas diretas. Dois clientes distintos reutilizaram PID 82: app.tk_editor passou de yes a nulo normalizado após COMMIT. Não comprova configuração do pool implantado nem autenticação HTTP. Ambiente descartado.
