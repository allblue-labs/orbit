-- O papel de acesso "Responsável técnico" liga a responsabilidade técnica.
--
-- O cadastro e a edição de membro passaram a sincronizar o perfil profissional
-- com o papel escolhido (`team.service`, `organization.service`). Antes, trocar
-- o papel de alguém para Responsável técnico não tinha efeito: o seletor de RT
-- do PMOC e do RVT lê `professional_profiles.technical_responsible_enabled`, e
-- ele continuava desligado até alguém achar o interruptor no perfil.
--
-- Isto cuida de quem já está com o papel. Só liga: quem tem o papel e não tem
-- perfil ganha um; quem tem perfil com a responsabilidade desligada passa a tê-la
-- ligada. `active` e o técnico de campo não mudam — um perfil desativado
-- continua desativado.
INSERT INTO "professional_profiles" (
  "id", "organization_id", "user_id", "field_technician_enabled",
  "technical_responsible_enabled", "active", "created_at", "updated_at"
)
SELECT (
    lpad(to_hex(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint), 12, '0') ||
    '7' || substr(replace(gen_random_uuid()::text, '-', ''), 14, 3) ||
    substr(replace(gen_random_uuid()::text, '-', ''), 17, 16)
  )::uuid,
  m."organization_id", m."user_id", FALSE, TRUE, TRUE,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM "organization_memberships" m
  JOIN "roles" r ON r."id" = m."role_id"
  JOIN "users" u ON u."id" = m."user_id"
 WHERE r."key" = 'TECHNICAL_RESPONSIBLE'
   AND r."deleted_at" IS NULL
   AND m."status" = 'ACTIVE'
   AND m."deleted_at" IS NULL
   AND u."status" = 'ACTIVE'
   AND u."deleted_at" IS NULL
ON CONFLICT ("organization_id", "user_id") DO UPDATE
   SET "technical_responsible_enabled" = TRUE,
       "updated_at" = CURRENT_TIMESTAMP
 WHERE "professional_profiles"."technical_responsible_enabled" = FALSE;
