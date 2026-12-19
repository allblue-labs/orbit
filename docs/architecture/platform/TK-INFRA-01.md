# TK-INFRA-01 — incidente de staging em 18/12/2026

## Diagnóstico de leitura

Base 223b3c413112678b157a535f947c297657a25f65: primeiro pai 83f9f44f (#118), seguido pelo merge mobile; o delta do segundo merge só contém mobile. Não há ancestral 47e9a24a nem migrations de produto Connect no delta desde 57962e981a8c. A adoção da imagem foi separada em 9caff754/e52a772d. O compose conservava Alpine por padrão. B-17 falhou na montagem/ordenação da release.

PostgreSQL, PID 1469683, 16:32:40.443 UTC, migration 20261218020000_toolkit_retrieval:

    ERROR:  schema "extensions" does not exist
    CREATE INDEX tk_search_title_trgm ON tk_search_documents USING gin(lower(title) extensions.gin_trgm_ops);
    ERROR:  current transaction is aborted, commands ignored until end of transaction block
    STATEMENT: UPDATE "_prisma_migrations" SET "logs" = $1 WHERE "id" = $2

O primeiro comando pertence ao bloco BEGIN da [migration](../../../backend/prisma/migrations/20261218020000_toolkit_retrieval/migration.sql). O segundo erro mascarou a causa; logs do Prisma nulos. O migrador original foi substituído: não há transcrição completa do console da implantação. Em 16:35:35.033888 UTC já constava rolled_back_at, zero etapas, sem finished_at, zero objetos tk_search*. Foundation, acquisition e processing concluídas, 19 tabelas tk_* presentes. Lookup não aplicada. Não refazer resolve. API restaurada não significa restauração integral do banco.

Imagem observada postgres:17.11-alpine3.24@sha256:e5d2edd28b1f8d40a0a6c0c9cdc545b19b56a0d5d88f94bc11a97d970d4700d0. Somente plpgsql e pgcrypto instaladas, pg_trgm 1.6 disponível, sem vector/PostGIS ou schemas. Migração direta postgres:5432 por superusuário; API e worker em pgbouncer:6432, transaction; orbit_app, orbit_worker e orbit_documents sem superusuário/BYPASSRLS/CREATE. Não foi erro de pool nem de senha.

## Correção e verificação

Reutilizar a [infraestrutura neutra](postgresql-shared-image.md) de e52a772d, sem mesclar Connect. Bootstrap recusa versão, extensões indisponíveis e instalação em schema incorreto antes de modificar papéis. Não verifica digest: o operador deve conferir a imagem separadamente. A migration 20261217122000 é idêntica à compartilhada; não editar, duplicar ou marcar artificialmente como aplicada. SHA-256 da retrieval antes/depois: 2e0676338dac14d4b6d2dc5d27f446f2612175b254d08b8d970d9a3e568b5c8f.

Ensaio A: banco descartável na imagem Alpine de mesmo digest, migrations extraídas de 57962e981a8c, marcador e deploy de 223b3c41. Mesmos dois erros. Resolve --rolled-back só no laboratório, dump lógico, restauração em 17.12 após provisionar proprietários. Prisma aplicou 122000 → retrieval → lookup, preservando a tentativa revertida, três sucessos anteriores e marcador. Outro dump/restore manteve o marcador e as extensões. A primeira tentativa de restauração sem papéis falhou por proprietário ausente; recriar só os nomes não reproduz os atributos de segurança. Reutilizar o cluster de recuperação para instalar todo o histórico em outro banco também falhou por atributos do papel corporativo. Não relaxar a verificação: preservar atributos e memberships, usar cluster separado.

Ensaio B: cluster 17.12 limpo, migrations da versão anterior, marcador, seis migrations pendentes em ordem, 196 migrations e status atualizado. API HTTP ready 200, worker e documents com conexões distintas; Redis desligado. Cinco testes de extensões/RLS e três de rotas/guardas do ERP passaram. 12 índices tk_search*, FTS em português verdadeiro, similaridade 1 e distância cosseno 0 sob orbit_app no restore. Não equivale a busca com corpus publicado, testes Flutter, validação da imagem remota ou execução integral do CI.

## Próxima janela — requer autorização; não executada

1. Reconciliar esta correção com a branch de infraestrutura (mesmos arquivos, não publicar duas migrações). Conferir diff, checksums e CI; push e PR executam Orbit verification, não há deploy nesse workflow. Verificar automações externas com o responsável. Nenhuma autorização implícita para push ou deploy.
2. Publicar e verificar digest do índice e plataforma amd64 conforme contrato; preparar migrador, API, workers e backup da mesma revisão. Fixar POSTGRES_IMAGE no lock efetivamente usado; não confiar no padrão Alpine. B-17 continua fechado até verificação no servidor.
3. Janela sem escritas: pausar API, workers e cron pertinentes. Preservar lock, imagens, volume e backup anteriores. Fazer backup consistente e globals protegidos (papéis, atributos, memberships, proprietários e ACL); testar restauração em cluster distinto. Verificar locales, collations e necessidade de reindexação Alpine→Debian. Não executar chown nem initdb no volume antigo. Preferir novo volume e restauração lógica testada.
4. Conferir versão 170012, disponibilidade das três versões exatas, schemas existentes, proprietário, conexão direta e estado Prisma acima. Divergência ou tentativa aberta é bloqueio. Rodar bootstrap, migrate deploy e reconciliação pelo migrador. Não usar db push, reset ou resolve --applied. Verificar app_database_extensions_ready(), schemas, grants, índices, checksums e ausência de migração aberta.
5. Reiniciar pool e serviços; smoke de login, isolamento de duas empresas, ERP, filas, lexical/vetorial e compatibilidade do app Staging antes de liberar escritas. Verificar backup novo e restore. Só então encerrar B-17 para o ambiente.

Rollback antes de reabrir escritas: isolar o novo cluster, guardar logs e dump, reativar lock 57962e981a8c e banco/volume original intacto, reconectar pool e conferir saúde, contagens e permissões. Se já houve escritas, não retornar cegamente ao snapshot: interromper, preservar delta/WAL e reconciliar com o DBA. Nunca remover volumes, backups, linhas Prisma ou editar SQL publicado.
