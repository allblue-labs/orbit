-- Certificações de conselho viram registro profissional.
--
-- A equipe cadastra a carteira do técnico na aba Certificações ("CRT-03",
-- número da carteira). O perfil profissional e o PMOC leem
-- `professional_credentials`, então o registro não aparecia no perfil nem
-- sugeria a TRT/ART do plano. A API passou a sincronizar as duas tabelas ao
-- gravar a certificação; isto cuida das que já existem.
--
-- Reconhece CRT, CFT e CREA no início do nome (ou do emissor) e exige número.
-- Só cria: quem não tem perfil ganha um sem papéis (a credencial não concede
-- papel); registro já existente, ativo ou revogado, não muda.
WITH certificacoes AS (
  SELECT c."organization_id", c."user_id",
         btrim(c."credential_id") AS numero,
         CASE
           WHEN upper(btrim(c."name")) ~ '^(CRT|CFT|CREA)([^A-Z]|$)' THEN upper(btrim(c."name"))
           ELSE upper(btrim(c."issuer"))
         END AS rotulo,
         CASE
           WHEN upper(btrim(c."name")) ~ '^(CRT|CFT|CREA)([^A-Z]|$)' THEN btrim(c."name")
           ELSE btrim(c."issuer")
         END AS autoridade
    FROM "member_certifications" c
    JOIN "organization_memberships" m
      ON m."organization_id" = c."organization_id"
     AND m."user_id" = c."user_id"
     AND m."deleted_at" IS NULL
   WHERE c."deleted_at" IS NULL
     AND nullif(btrim(c."credential_id"), '') IS NOT NULL
     AND (
       upper(btrim(c."name")) ~ '^(CRT|CFT|CREA)([^A-Z]|$)'
       OR upper(btrim(coalesce(c."issuer", ''))) ~ '^(CRT|CFT|CREA)([^A-Z]|$)'
     )
),
registros AS (
  SELECT DISTINCT ON ("organization_id", "user_id", tipo, numero)
         "organization_id", "user_id", numero,
         substring(rotulo FROM '^(CRT|CFT|CREA)') AS tipo,
         substring(rotulo FROM '^(?:CRT|CFT|CREA)[^0-9A-Z]*([0-9A-Z]{1,10})') AS regiao,
         left(autoridade, 120) AS autoridade
    FROM certificacoes
),
perfis AS (
  INSERT INTO "professional_profiles" (
    "id", "organization_id", "user_id", "field_technician_enabled",
    "technical_responsible_enabled", "active", "created_at", "updated_at"
  )
  SELECT (
      lpad(to_hex(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint), 12, '0') ||
      '7' || substr(replace(gen_random_uuid()::text, '-', ''), 14, 3) ||
      substr(replace(gen_random_uuid()::text, '-', ''), 17, 16)
    )::uuid,
    r."organization_id", r."user_id", FALSE, FALSE, TRUE,
    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (SELECT DISTINCT "organization_id", "user_id" FROM registros) r
  ON CONFLICT ("organization_id", "user_id") DO NOTHING
  RETURNING "id", "organization_id", "user_id"
)
INSERT INTO "professional_credentials" (
  "id", "organization_id", "professional_profile_id", "user_id", "type",
  "registration_number", "region", "issuing_authority", "active",
  "created_at", "updated_at"
)
SELECT (
    lpad(to_hex(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint), 12, '0') ||
    '7' || substr(replace(gen_random_uuid()::text, '-', ''), 14, 3) ||
    substr(replace(gen_random_uuid()::text, '-', ''), 17, 16)
  )::uuid,
  r."organization_id", p."id", r."user_id", r.tipo,
  left(r.numero, 100), r.regiao, r.autoridade, TRUE,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM registros r
  JOIN (
    SELECT "id", "organization_id", "user_id" FROM perfis
    UNION ALL
    SELECT "id", "organization_id", "user_id" FROM "professional_profiles"
  ) p ON p."organization_id" = r."organization_id" AND p."user_id" = r."user_id"
ON CONFLICT ("professional_profile_id", "type", "registration_number") DO NOTHING;
