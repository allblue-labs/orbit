-- AlterEnum
ALTER TYPE "TkPurpose" ADD VALUE 'DERIVATIVE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TkFormat" ADD VALUE 'PNG';
ALTER TYPE "TkFormat" ADD VALUE 'JPEG';

-- CreateTable
CREATE TABLE "tk_batches" (
    "id" UUID NOT NULL,
    "manifestId" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "actorId" UUID NOT NULL,
    "extractor" TEXT NOT NULL,
    "grantIds" UUID[],
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tk_candidates" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" "TkKind",
    "identifier" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "authorId" UUID NOT NULL,
    "fields" JSONB NOT NULL,
    "issues" TEXT[],
    "decision" TEXT,
    "reviewerId" UUID,
    "revisionId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tk_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tk_batches_fingerprint_key" ON "tk_batches"("fingerprint");

-- CreateIndex
CREATE INDEX "tk_candidates_scope_identifier_idx" ON "tk_candidates"("scope", "identifier");

-- CreateIndex
CREATE UNIQUE INDEX "tk_candidates_batchId_position_version_key" ON "tk_candidates"("batchId", "position", "version");

-- AddForeignKey
ALTER TABLE "tk_batches" ADD CONSTRAINT "tk_batches_manifestId_fkey" FOREIGN KEY ("manifestId") REFERENCES "tk_manifests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_candidates" ADD CONSTRAINT "tk_candidates_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "tk_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tk_candidates" ADD CONSTRAINT "tk_candidates_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "tk_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE tk_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE tk_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE tk_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE tk_candidates FORCE ROW LEVEL SECURITY;
REVOKE ALL ON tk_batches,tk_candidates FROM PUBLIC,orbit_app;
GRANT SELECT,INSERT ON tk_batches,tk_candidates TO orbit_app;
GRANT UPDATE(complete) ON tk_batches TO orbit_app;
GRANT UPDATE(decision,"reviewerId","revisionId") ON tk_candidates TO orbit_app;
CREATE POLICY tk_batch_scope ON tk_batches FOR ALL TO orbit_app USING
(EXISTS(SELECT FROM tk_manifests m WHERE m.id="manifestId"));
CREATE POLICY tk_candidate_scope ON tk_candidates FOR ALL TO orbit_app USING
(EXISTS(SELECT FROM tk_batches b WHERE b.id="batchId"));
ALTER TABLE tk_candidates ADD CHECK (version>0 AND position>=0 AND ("reviewerId" IS NULL OR "authorId"<>"reviewerId") AND (decision IS NULL OR decision IN ('APPROVED','REJECTED','SUPERSEDED')));
ALTER TABLE tk_manifests DROP CONSTRAINT tk_manifests_check;
ALTER TABLE tk_manifests ADD CHECK(sha256 ~ '^[0-9a-f]{64}$' AND bytes BETWEEN 1 AND 67108864);
