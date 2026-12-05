ALTER TABLE "pmoc_plans"
  ADD COLUMN "responsibility_record" JSONB,
  ALTER COLUMN "review_required" SET DEFAULT true;
