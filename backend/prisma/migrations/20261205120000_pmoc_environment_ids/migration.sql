-- Identidade estável dos ambientes climatizados do PMOC.
--
-- Cada item de technical_documentation.environments recebe um "id" (UUID).
-- Nada mais muda: nome, atividade, ocupantes, área e carga térmica ficam como
-- estão, na mesma ordem. PDFs já emitidos não são tocados.
--
-- row_security = off (como em 20261117100000_relational_tenant_integrity): com
-- FORCE RLS, um papel sem BYPASSRLS veria zero linhas e o UPDATE terminaria
-- "com sucesso" sem migrar nada. Desligado, o Postgres recusa a consulta nesse
-- caso — falha alta em vez de silenciosa.
BEGIN;
SET LOCAL row_security = off;
SET LOCAL lock_timeout = '10s';

UPDATE pmoc_plans p
SET technical_documentation = jsonb_set(
  p.technical_documentation,
  '{environments}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN jsonb_typeof(e.item) = 'object'
             AND NOT (e.item ? 'id')
          THEN e.item || jsonb_build_object('id', gen_random_uuid()::text)
        ELSE e.item
      END
      ORDER BY e.ordem
    )
    FROM jsonb_array_elements(p.technical_documentation -> 'environments')
      WITH ORDINALITY AS e(item, ordem)
  )
)
WHERE jsonb_typeof(p.technical_documentation -> 'environments') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p.technical_documentation -> 'environments') AS x(item)
    WHERE jsonb_typeof(x.item) = 'object' AND NOT (x.item ? 'id')
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pmoc_plans p,
      jsonb_array_elements(
        CASE WHEN jsonb_typeof(p.technical_documentation -> 'environments') = 'array'
             THEN p.technical_documentation -> 'environments'
             ELSE '[]'::jsonb END
      ) AS x(item)
    WHERE jsonb_typeof(x.item) = 'object' AND NOT (x.item ? 'id')
  ) THEN
    RAISE EXCEPTION 'pmoc_environment_ids: ambiente sem id após a migração';
  END IF;
END $$;

COMMIT;
