-- ORBIT V2 — Valida a chave estrangeira do acesso concedido à assinatura.
--
-- 20261129160000_corporate_subscription_access criou
-- organization_subscriptions_access_grant_fkey como NOT VALID (sem varrer a
-- tabela na hora) e nunca a validou. Uma chave não validada não garante as
-- linhas antigas, e o ensaio semanal de restore do backup (orbit-backup-verify)
-- recusa um banco com chave estrangeira pendente de validação.
--
-- VALIDATE CONSTRAINT só pede SHARE UPDATE EXCLUSIVE: leituras e escritas
-- seguem enquanto a tabela é conferida.
ALTER TABLE public.organization_subscriptions
  VALIDATE CONSTRAINT organization_subscriptions_access_grant_fkey;
