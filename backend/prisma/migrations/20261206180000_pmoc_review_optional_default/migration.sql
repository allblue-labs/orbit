-- A aprovação técnica do relatório passa a ser opt-in: planos novos nascem
-- sem ela. Os planos existentes mantêm o valor que já têm.
ALTER TABLE "pmoc_plans" ALTER COLUMN "review_required" SET DEFAULT false;
