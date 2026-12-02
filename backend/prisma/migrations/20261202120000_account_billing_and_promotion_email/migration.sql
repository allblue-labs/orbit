BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

ALTER TABLE public.identity_email_deliveries DROP CONSTRAINT identity_email_purpose_valid;
ALTER TABLE public.identity_email_deliveries ADD CONSTRAINT identity_email_purpose_valid CHECK (
  (purpose IN ('EMAIL_VERIFICATION', 'PASSWORD_RESET', 'PASSWORD_CHANGED', 'PLAN_EXPIRED',
     'PLAN_LIMIT_REACHED', 'TRIAL_ENDING', 'PAYMENT_OVERDUE', 'PAYMENT_RECEIVED', 'PROMOTION')
   AND user_id IS NOT NULL AND organization_id IS NULL)
  OR (purpose = 'INVITATION' AND organization_id IS NOT NULL AND user_id IS NULL)
) NOT VALID;

ALTER TABLE public.account_email_owners ADD COLUMN promotion_email_opted_in_at timestamptz(3);
GRANT UPDATE (promotion_email_opted_in_at) ON public.account_email_owners TO orbit_app;
CREATE POLICY account_email_owner_update_promotion ON public.account_email_owners FOR UPDATE TO orbit_app
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
CREATE POLICY billing_promotion_email_worker_read ON public.billing_promotions FOR SELECT TO orbit_app
  USING (current_setting('app.identity_email_worker', true) = 'true');
COMMIT;
