BEGIN;
-- CreateEnum
CREATE TYPE "TkFormat" AS ENUM ('JSON', 'CSV', 'PDF', 'XLSX', 'HTML');

-- CreateEnum
CREATE TYPE "TkPolicyState" AS ENUM ('PENDING', 'APPROVED', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "TkRunState" AS ENUM ('READY', 'RUNNING', 'PAUSED', 'CANCELLED', 'FAILED', 'COMPLETE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TkPurpose" ADD VALUE 'FETCH';
ALTER TYPE "TkPurpose" ADD VALUE 'MANUAL';

-- CreateTable
CREATE TABLE "tk_policies" (
    "sourceId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "format" "TkFormat" NOT NULL,
    "market" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "territory" TEXT NOT NULL,
    "terms" TEXT NOT NULL,
    "connector" TEXT NOT NULL,
    "urls" TEXT[],
    "intervalSeconds" INTEGER NOT NULL,
    "retentionDays" INTEGER NOT NULL,
    "state" "TkPolicyState" NOT NULL DEFAULT 'PENDING',
    "nextAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_policies_pkey" PRIMARY KEY ("sourceId")
);

-- CreateTable
CREATE TABLE "tk_runs" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "edition" TEXT NOT NULL,
    "custody" TEXT NOT NULL,
    "grantIds" UUID[],
    "manualHash" TEXT,
    "state" "TkRunState" NOT NULL DEFAULT 'READY',
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tk_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_attempts" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "cursor" INTEGER NOT NULL,
    "epoch" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "retryAt" TIMESTAMPTZ(3),
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_manifests" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "cursor" INTEGER NOT NULL,
    "origin" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "objectKey" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "acquiredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retainUntil" TIMESTAMPTZ(3) NOT NULL,
    "changed" BOOLEAN NOT NULL,

    CONSTRAINT "tk_manifests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tk_runs_sourceId_createdAt_idx" ON "tk_runs"("sourceId", "createdAt");

-- CreateIndex
CREATE INDEX "tk_attempts_runId_at_idx" ON "tk_attempts"("runId", "at");

-- CreateIndex
CREATE INDEX "tk_manifests_sha256_idx" ON "tk_manifests"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "tk_manifests_runId_cursor_key" ON "tk_manifests"("runId", "cursor");

-- AddForeignKey
ALTER TABLE "tk_policies" ADD CONSTRAINT "tk_policies_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "tk_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_runs" ADD CONSTRAINT "tk_runs_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "tk_policies"("sourceId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_attempts" ADD CONSTRAINT "tk_attempts_runId_fkey" FOREIGN KEY ("runId") REFERENCES "tk_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_manifests" ADD CONSTRAINT "tk_manifests_runId_fkey" FOREIGN KEY ("runId") REFERENCES "tk_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE tk_policies ADD CHECK ("intervalSeconds" BETWEEN 1 AND 86400 AND "retentionDays" BETWEEN 1 AND 3650);
ALTER TABLE tk_policies ADD UNIQUE ("sourceId","organizationId");
ALTER TABLE tk_runs ADD FOREIGN KEY ("sourceId","organizationId") REFERENCES tk_policies("sourceId","organizationId");
ALTER TABLE tk_runs ADD CHECK ("cursor">=0 AND epoch>=0 AND attempt>=0 AND cardinality("grantIds")=2 AND "grantIds" IS NOT NULL);
CREATE UNIQUE INDEX tk_one_run ON tk_runs("sourceId") WHERE state IN ('READY','RUNNING','PAUSED');
ALTER TABLE tk_manifests ADD CHECK (sha256 ~ '^[0-9a-f]{64}$' AND bytes BETWEEN 1 AND 8388608);
-- Editor global autenticado, ou processador no escopo reaberto pelo worker. Sem bypass.
CREATE FUNCTION tk_intake_context() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT public.app_current_user_id() IS NOT NULL AND (
  (public.app_is_platform_admin() AND current_setting('app.tk_editor',true)='yes')
  OR (current_setting('app.actor_type',true)='SYSTEM' AND current_setting('app.tk_intake',true)='worker'))
$$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['tk_policies','tk_runs','tk_attempts','tk_manifests'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,orbit_app',t);
 EXECUTE format('GRANT SELECT ON %I TO orbit_app',t);
 IF t IN ('tk_policies','tk_runs') THEN
 EXECUTE format('CREATE POLICY tk_scope ON %I FOR ALL TO orbit_app USING (public.tk_intake_context() AND "organizationId"=public.app_current_organization_id())',t);
 EXECUTE format('GRANT INSERT ON %I TO orbit_app',t);
 ELSE
 EXECUTE format('CREATE POLICY tk_scope ON %I FOR ALL TO orbit_app USING (EXISTS (SELECT FROM public.tk_runs r WHERE r.id="runId"))',t);
 EXECUTE format('GRANT INSERT ON %I TO orbit_app',t);
 END IF;
 END LOOP;
END $$;
GRANT UPDATE(state) ON tk_policies TO orbit_app;
GRANT UPDATE("nextAt") ON tk_policies TO orbit_app;
GRANT UPDATE(state,cursor,attempt,epoch,"updatedAt") ON tk_runs TO orbit_app;
CREATE POLICY tk_intake_grants ON tk_grants FOR SELECT TO orbit_app USING (
 current_setting('app.actor_type',true)='SYSTEM' AND EXISTS (
 SELECT FROM tk_policies p WHERE p."sourceId"=tk_grants."sourceId"
 ));
COMMIT;
