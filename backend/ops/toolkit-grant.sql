-- psql no banco alvo aprovado. Padrão: prévia e ROLLBACK. -v apply=true para aplicar.
\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply false
\endif
BEGIN;
SET LOCAL lock_timeout='3s';
WITH changed AS (
 UPDATE public.organization_subscriptions s
 SET entitlements_snapshot=jsonb_set(s.entitlements_snapshot,'{capabilities}',
      (s.entitlements_snapshot->'capabilities') || '["TOOLKIT"]'::jsonb),
     version=s.version+1, updated_at=now()
 FROM public.plans p
 WHERE p.key=s.plan_code AND p.catalog_tenant_id IS NULL
 AND p.is_active AND p.archived_at IS NULL
 AND (p.commercial #> '{entitlements,capabilities}') @> '["TOOLKIT"]'::jsonb
 AND s.ended_at IS NULL AND s.status IN ('ACTIVE','TRIALING')
 AND s.current_period_start<=now() AND s.current_period_end>now()
 AND (s.status='ACTIVE' OR (s.trial_starts_at<=now() AND s.trial_ends_at>now()))
 AND (s.pending_effective_at IS NULL OR s.pending_effective_at>now())
 AND jsonb_typeof(s.entitlements_snapshot->'capabilities')='array'
 AND NOT (s.entitlements_snapshot->'capabilities') ? 'TOOLKIT'
 RETURNING s.id,s.plan_code,s.version
) SELECT * FROM changed;
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
