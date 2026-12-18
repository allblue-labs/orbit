BEGIN;
-- CreateEnum
CREATE TYPE "TkKind" AS ENUM ('MANUFACTURER', 'CATEGORY', 'FAMILY', 'MODEL', 'VARIANT', 'COMPONENT', 'COMPRESSOR', 'SENSOR', 'CURVE', 'REFRIGERANT', 'ERROR_CODE', 'UNIVERSAL_CONTROL', 'SYMPTOM', 'PROCEDURE', 'COMPATIBILITY', 'ALIAS');

-- CreateEnum
CREATE TYPE "TkPurpose" AS ENUM ('STORAGE', 'EXTRACTION', 'DISPLAY', 'EMBEDDING', 'OFFLINE');

-- CreateEnum
CREATE TYPE "TkAction" AS ENUM ('SUBMITTED', 'QUARANTINED', 'APPROVED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "tk_sources" (
    "id" UUID NOT NULL,
    "owner" TEXT NOT NULL,
    "url" TEXT NOT NULL,

    CONSTRAINT "tk_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_grants" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "purpose" "TkPurpose" NOT NULL,
    "proof" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "tk_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_documents" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "title" TEXT NOT NULL,

    CONSTRAINT "tk_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_editions" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "edition" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,

    CONSTRAINT "tk_editions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_evidence" (
    "id" UUID NOT NULL,
    "editionId" UUID NOT NULL,
    "locator" TEXT NOT NULL,
    "page" INTEGER,
    "tableName" TEXT,

    CONSTRAINT "tk_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_entities" (
    "id" UUID NOT NULL,
    "kind" "TkKind" NOT NULL,
    "identifier" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "suffix" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,

    CONSTRAINT "tk_entities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_revisions" (
    "id" UUID NOT NULL,
    "entityId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "authorId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "designation" TEXT NOT NULL,
    "conditions" TEXT NOT NULL,
    "segment" TEXT,
    "voltageV" DECIMAL(16,6),
    "capacityW" DECIMAL(16,6),
    "displacementCm3" DECIMAL(16,6),
    "resistanceOhm" DECIMAL(16,6),
    "betaK" DECIMAL(16,6),
    "referenceK" DECIMAL(16,6),
    "composition" TEXT,
    "firmware" TEXT,
    "procedureText" TEXT,
    "risk" TEXT,
    "parentId" UUID,
    "targetId" UUID,

    CONSTRAINT "tk_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_assertions" (
    "id" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "original" TEXT NOT NULL,
    "originalUnit" TEXT,
    "normalized" TEXT NOT NULL,
    "unit" TEXT,
    "transformation" TEXT NOT NULL,
    "evidenceId" UUID NOT NULL,

    CONSTRAINT "tk_assertions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_decisions" (
    "id" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "action" "TkAction" NOT NULL,
    "actorId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_releases" (
    "id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "publisherId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_members" (
    "entityId" UUID NOT NULL, payload JSONB NOT NULL, "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    dependencies UUID[] NOT NULL, grants UUID[] NOT NULL, CONSTRAINT "tk_members_releaseId_entityId_key" UNIQUE ("releaseId","entityId"),
    "releaseId" UUID NOT NULL,
    "revisionId" UUID NOT NULL,

    CONSTRAINT "tk_members_pkey" PRIMARY KEY ("releaseId","revisionId")
);

-- CreateTable
CREATE TABLE "tk_events" (
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tk_sources_url_key" ON "tk_sources"("url");

-- CreateIndex
CREATE INDEX "tk_grants_sourceId_purpose_idx" ON "tk_grants"("sourceId", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "tk_documents_sourceId_title_key" ON "tk_documents"("sourceId", "title");

-- CreateIndex
CREATE UNIQUE INDEX "tk_editions_documentId_edition_language_market_key" ON "tk_editions"("documentId", "edition", "language", "market");

-- CreateIndex
CREATE UNIQUE INDEX "tk_entities_kind_namespace_identifier_market_suffix_key" ON "tk_entities"("kind", "namespace", "identifier", "market", "suffix");

-- CreateIndex
CREATE UNIQUE INDEX "tk_revisions_entityId_version_key" ON "tk_revisions"("entityId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "tk_assertions_revisionId_field_evidenceId_key" ON "tk_assertions"("revisionId", "field", "evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "tk_decisions_revisionId_action_key" ON "tk_decisions"("revisionId", "action");

-- CreateIndex
CREATE UNIQUE INDEX "tk_releases_generation_key" ON "tk_releases"("generation");

-- AddForeignKey
ALTER TABLE "tk_grants" ADD CONSTRAINT "tk_grants_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "tk_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_documents" ADD CONSTRAINT "tk_documents_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "tk_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_editions" ADD CONSTRAINT "tk_editions_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "tk_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_evidence" ADD CONSTRAINT "tk_evidence_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "tk_editions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_revisions" ADD CONSTRAINT "tk_revisions_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "tk_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_revisions" ADD CONSTRAINT "tk_revisions_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "tk_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_revisions" ADD CONSTRAINT "tk_revisions_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "tk_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_assertions" ADD CONSTRAINT "tk_assertions_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "tk_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_assertions" ADD CONSTRAINT "tk_assertions_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "tk_evidence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_decisions" ADD CONSTRAINT "tk_decisions_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "tk_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_members" ADD CONSTRAINT "tk_members_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "tk_releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey


-- Aditivo de catálogo: não reescreve os retratos contratados nem prazos do billing.
UPDATE plans SET commercial=jsonb_set(commercial,'{entitlements,capabilities}',
  (commercial #> '{entitlements,capabilities}') || '["TOOLKIT"]'::jsonb),
  catalog_version=catalog_version+1, updated_at=now()
WHERE key IN ('ESSENTIAL','PROFESSIONAL','PROFESSIONAL_INTELLIGENCE','ENTERPRISE_UNLIMITED')
  AND catalog_tenant_id IS NULL
  AND jsonb_typeof(commercial #> '{entitlements,capabilities}')='array'
  AND NOT (commercial #> '{entitlements,capabilities}') ? 'TOOLKIT';

ALTER TABLE tk_entities ADD CHECK (btrim(identifier)<>'' AND btrim(namespace)<>'' AND btrim(market)<>'');
ALTER TABLE tk_revisions ADD CHECK (version>0 AND btrim(conditions)<>'' AND btrim(designation)<>''
  AND "parentId" IS DISTINCT FROM id AND "targetId" IS DISTINCT FROM id
  AND "voltageV">0 AND "capacityW">0 AND "displacementCm3">0 AND "resistanceOhm">0 AND "betaK">0 AND "referenceK">0);
ALTER TABLE tk_evidence ADD CHECK (btrim(locator)<>'' AND page>0);
ALTER TABLE tk_editions ADD CHECK (sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE tk_assertions ADD CHECK (btrim(field)<>'' AND btrim(original)<>'' AND btrim(normalized)<>'');
ALTER TABLE tk_grants ADD CHECK (btrim(proof)<>'');
ALTER TABLE tk_releases ADD CHECK (generation>0);

-- Apenas transações locais do módulo. Nunca atribuir acesso global pelo papel empresarial.
DO $tk$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tk_sources','tk_grants','tk_documents','tk_editions','tk_evidence',
    'tk_entities','tk_revisions','tk_assertions','tk_decisions','tk_releases','tk_members','tk_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, orbit_app, orbit_worker',t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO orbit_app',t);
    EXECUTE format($sql$CREATE POLICY toolkit_editor ON %I FOR ALL TO orbit_app
      USING (public.app_is_platform_admin() AND current_setting('app.tk_editor',true)='yes'
        AND public.app_current_user_id() IS NOT NULL AND public.app_current_organization_id() IS NOT NULL)$sql$,t);
    IF t = 'tk_releases' THEN
      EXECUTE format($sql$CREATE POLICY toolkit_reader ON %I FOR SELECT TO orbit_app
        USING (current_setting('app.tk_reader',true)=public.app_current_organization_id()::text
        AND public.app_current_user_id() IS NOT NULL AND current_setting('app.actor_type',true)='INTERNAL_USER')$sql$,t);
    END IF;
    IF t <> 'tk_members' THEN
      EXECUTE format('ALTER TABLE %I ADD CHECK (substring(id::text,15,1)=''7'' AND substring(id::text,20,1) IN (''8'',''9'',''a'',''b''))',t);
    END IF;
  END LOOP;
END $tk$;
GRANT UPDATE ("revokedAt") ON tk_grants TO orbit_app;

CREATE FUNCTION tk_check_decision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW."actorId" IS DISTINCT FROM public.app_current_user_id() OR
    (NEW.action='APPROVED' AND (
      EXISTS (SELECT FROM tk_revisions WHERE id=NEW."revisionId" AND "authorId"=NEW."actorId")
      OR EXISTS (SELECT FROM tk_decisions WHERE "revisionId"=NEW."revisionId" AND action IN ('QUARANTINED','WITHDRAWN'))
      OR NOT EXISTS (SELECT FROM tk_assertions WHERE "revisionId"=NEW."revisionId")
    )) THEN RAISE EXCEPTION 'invalid toolkit decision'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tk_independent_review BEFORE INSERT ON tk_decisions FOR EACH ROW EXECUTE FUNCTION tk_check_decision();
ALTER TABLE tk_revisions ADD CONSTRAINT "tk_revisions_id_entityId_key" UNIQUE(id,"entityId");
ALTER TABLE tk_members ADD CONSTRAINT "tk_members_revisionId_entityId_fkey" FOREIGN KEY ("revisionId","entityId") REFERENCES tk_revisions(id,"entityId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE POLICY toolkit_projection ON tk_members FOR SELECT TO orbit_app USING (
  current_setting('app.tk_reader',true)=public.app_current_organization_id()::text
  AND public.app_current_user_id() IS NOT NULL AND current_setting('app.actor_type',true)='INTERNAL_USER'
  AND "expiresAt">statement_timestamp()
  AND "releaseId"=(SELECT id FROM tk_releases ORDER BY generation DESC LIMIT 1)
);

-- Recibos editoriais são privados mesmo quando o conteúdo publicado é global.
CREATE TABLE tk_commands (
  "organizationId" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  key UUID NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  result JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organizationId","actorId",key)
);
ALTER TABLE tk_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE tk_commands FORCE ROW LEVEL SECURITY;
REVOKE ALL ON tk_commands FROM PUBLIC, orbit_app, orbit_worker;
GRANT SELECT, INSERT ON tk_commands TO orbit_app;
CREATE POLICY tk_command_owner ON tk_commands FOR ALL TO orbit_app USING (
  public.app_is_platform_admin() AND current_setting('app.tk_editor',true)='yes'
  AND "organizationId"=public.app_current_organization_id()
  AND "actorId"=public.app_current_user_id()
);
COMMIT;
