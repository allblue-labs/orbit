-- ORBIT CN-01.A — Contrato de extensões obrigatório e determinístico.
--
-- A migration 20261217121000 (já publicada, não editada) cria o PostGIS só
-- quando a imagem o oferece e, sem ele, termina com sucesso. Esta migration
-- fecha essa lacuna: exige a imagem compartilhada do Orbit
-- (docs/architecture/connect/12-postgresql-shared-image-contract.md) e falha,
-- com mensagem explícita, se faltar extensão, schema ou linha de versão.
-- Com a falha o Prisma registra a migration como não aplicada e o deploy para;
-- nada fica marcado como pronto sem as extensões.
--
-- Schemas: postgis (PostGIS, dono CN-01) e extensions (pgvector e pg_trgm,
-- compartilhados com o Toolkit). Nenhum objeto de extensão vai para public;
-- o search_path das sessões não muda; o uso é sempre qualificado.

DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(required.name, ', ' ORDER BY required.name) INTO missing
  FROM (VALUES ('postgis'), ('vector'), ('pg_trgm')) AS required(name)
  WHERE NOT EXISTS (SELECT 1 FROM pg_available_extensions a WHERE a.name = required.name);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Imagem PostgreSQL sem as extensões obrigatórias: %', missing
      USING HINT = 'Use a imagem orbit-postgres (contrato 12 da arquitetura Connect) antes de migrar.';
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS postgis;
REVOKE ALL ON SCHEMA postgis FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA postgis;

CREATE SCHEMA IF NOT EXISTS extensions;
REVOKE ALL ON SCHEMA extensions FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- "IF NOT EXISTS" não move uma extensão criada antes em outro schema: confere.
DO $$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(format('%s %s em %s', e.extname, e.extversion, n.nspname), '; ') INTO wrong
  FROM (VALUES ('postgis', 'postgis', '3.6.'), ('vector', 'extensions', '0.8.'), ('pg_trgm', 'extensions', '1.6'))
       AS expected(name, schema_name, version_prefix)
  JOIN pg_extension e ON e.extname = expected.name
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE n.nspname <> expected.schema_name
     OR e.extversion NOT LIKE expected.version_prefix || '%';
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'Extensões fora do contrato: %', wrong;
  END IF;
END
$$;

-- Sinal único para health check e testes: as três extensões nos schemas certos.
CREATE OR REPLACE FUNCTION app_database_extensions_ready()
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT count(*) = 3 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE (e.extname, n.nspname) IN (('postgis', 'postgis'), ('vector', 'extensions'), ('pg_trgm', 'extensions'))
$$;
