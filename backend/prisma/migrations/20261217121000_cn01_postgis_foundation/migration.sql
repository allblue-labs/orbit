-- ORBIT CN-01 — Fundação PostGIS (condicional e aditiva).
--
-- A extensão mora no schema dedicado "postgis": spatial_ref_sys e as funções
-- ficam fora de "public", onde todo objeto de dados tem RLS forçado e o
-- provisionamento de papéis concede DML por tabela. O código chama as funções
-- qualificadas (postgis.ST_DWithin, ::postgis.geography); o search_path do
-- runtime não muda.
--
-- Condicional de propósito: a imagem PostgreSQL de produção ainda não traz os
-- binários do PostGIS. Criar a extensão incondicionalmente quebraria o deploy
-- antes da troca coordenada de imagem (banco, restore e backup). Enquanto a
-- extensão não existir, nenhuma funcionalidade depende dela: a descoberta
-- geoespacial (CN-02) só é habilitada com app_postgis_available() = true.
--
-- Ativar depois da troca de imagem: reexecutar o bloco DO abaixo (idempotente)
-- numa janela de manutenção, ou aplicar a migração geoespacial do CN-02, que
-- exige a extensão e falha de forma explícita se ela faltar.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    CREATE SCHEMA IF NOT EXISTS postgis;
    REVOKE ALL ON SCHEMA postgis FROM PUBLIC;
    CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA postgis;
  ELSE
    RAISE NOTICE 'PostGIS indisponível nesta imagem: fundação geoespacial adiada.';
  END IF;
END
$$;

-- Sinal estável para aplicação, health check e testes. Não depende do PostGIS
-- existir, então pode ser criado em qualquer imagem.
CREATE OR REPLACE FUNCTION app_postgis_available()
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'postgis' AND n.nspname = 'postgis'
  )
$$;
