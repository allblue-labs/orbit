#!/usr/bin/env node
// Gera os segredos INTERNOS de produção (os que não vêm de serviços externos)
// e imprime manifestos de Secret em JSON para o kubectl — nunca valores soltos.
//
//   node generate-internal-secrets.mjs | kubectl create -f -
//
// `kubectl create` (e não apply) recusa sobrescrever um Secret existente:
// trocar ENCRYPTION_KEY, senhas de papéis ou a credencial corporativa depois
// do primeiro uso quebra dados e integrações. O wrapper confere antes se
// algum deles já existe e para sem criar nada.
//
// Formatos conferidos no código:
// - Orbit backend/src/release-environment.ts (segredos ≥ 32, ENCRYPTION_KEY e
//   EMAIL_SUPPRESSION_HASH_KEY = base64 de 32 bytes, DATABASE_URL via pgbouncer:6432
//   com o papel do processo);
// - docs/integrations/nexus/administrative/README.md (credencial corporativa);
// - Nexus administrative-command.crypto.ts e payment-crypto.service.ts.
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';

const hex = (bytes = 32) => randomBytes(bytes).toString('hex');
const b64 = (bytes = 32) => randomBytes(bytes).toString('base64');
const b64url = (bytes = 32) => randomBytes(bytes).toString('base64url');

const secret = (namespace, name, data, labels = {}) => ({
  apiVersion: 'v1',
  kind: 'Secret',
  type: 'Opaque',
  metadata: {
    namespace,
    name,
    labels: { 'app.kubernetes.io/managed-by': 'generate-internal-secrets', ...labels },
  },
  stringData: data,
});

// ---- Orbit: papéis do banco (criados pelo migrador com estas senhas) ----
const database = 'orbit';
const roles = {
  APP_DATABASE_PASSWORD: hex(),
  WORKER_DATABASE_PASSWORD: hex(),
  DOCUMENTS_DATABASE_PASSWORD: hex(),
  BACKUP_DATABASE_PASSWORD: hex(),
  PGBOUNCER_STATS_PASSWORD: hex(),
};
const runtimeUrl = (user, password) =>
  `postgresql://${user}:${password}@pgbouncer:6432/${database}?pgbouncer=true`;

// ---- Orbit: Web Push (VAPID, P-256, formato do pacote web-push) ----
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwkPrivate = privateKey.export({ format: 'jwk' });
const jwkPublic = publicKey.export({ format: 'jwk' });
const vapidPublic = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(jwkPublic.x, 'base64url'),
  Buffer.from(jwkPublic.y, 'base64url'),
]).toString('base64url');

// ---- Integração corporativa Nexus → Orbit (mesma credencial nas duas pontas) ----
const environment = 'production';
const keyId = `nexus-prod-${new Date().toISOString().slice(0, 7).replace('-', '')}`;
const principalId = randomUUID();
const bearerSecret = b64url();
const verifier = {
  keyId,
  principalId,
  environment,
  secretSha256: createHash('sha256')
    .update(['orbit-corporate-admin.v1', environment, keyId, bearerSecret].join('\0'))
    .digest('hex'),
  expiresAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  revoked: false,
  capabilities: [
    'connection:read', 'organizations:read', 'organizations:write', 'organizations:provision',
    'organizations:provisioning:read', 'organizations:suspend', 'organizations:reactivate',
    'plans:read', 'plans:manage', 'plans:archive', 'subscriptions:read',
    'subscriptions:change-plan', 'subscriptions:keep', 'subscriptions:cancel-scheduled-change',
    'trials:read', 'trials:manage', 'subscriptions:grant-access', 'subscriptions:checkout-link',
    'promotions:read', 'promotions:create', 'promotions:update', 'promotions:activate',
    'promotions:deactivate', 'finance:overview:read', 'finance:invoices:read',
    'finance:payments:read', 'finance:organizations:read', 'analytics:revenue:read',
    'analytics:lifecycle:read', 'analytics:trials:read', 'analytics:delinquency:read',
    'analytics:usage:read',
    'support:tickets:read', 'support:tickets:create', 'support:tickets:update',
    'diagnostics:organizations:read', 'diagnostics:integrations:read',
    'diagnostics:operations:read', 'recovery:provisioning:resume', 'receipts:read',
  ],
};
const commandKeyId = `k${new Date().toISOString().slice(0, 7).replace('-', '')}`;

const items = [
  // Só migrador e PgBouncer recebem as senhas dos papéis.
  secret('orbit', 'orbit-db-roles', roles),
  // Cada processo recebe somente a própria URL (release-environment.ts recusa as demais).
  secret('orbit', 'orbit-db-url-api', { DATABASE_URL: runtimeUrl('orbit_app', roles.APP_DATABASE_PASSWORD) }),
  secret('orbit', 'orbit-db-url-worker', { DATABASE_URL: runtimeUrl('orbit_worker', roles.WORKER_DATABASE_PASSWORD) }),
  secret('orbit', 'orbit-db-url-documents', { DATABASE_URL: runtimeUrl('orbit_documents', roles.DOCUMENTS_DATABASE_PASSWORD) }),
  secret('orbit', 'orbit-app-internal', {
    JWT_ACCESS_SECRET: b64url(48),
    TRIAL_FINGERPRINT_SECRET: b64url(48),
    AUTH_RATE_LIMIT_SECRET: b64url(48),
    ENCRYPTION_KEY: b64(32),
    EMAIL_SUPPRESSION_HASH_KEY: b64(32),
    SENTRY_TENANT_HASH_KEY: b64url(32),
    VAPID_PUBLIC_KEY: vapidPublic,
    VAPID_PRIVATE_KEY: jwkPrivate.d,
  }),
  // Compartilhado entre o frontend (atesta o proxy) e os processos do backend.
  secret('orbit', 'orbit-trusted-proxy', { TRUSTED_PROXY_SECRET: b64url(48) }),
  secret('orbit', 'orbit-redis', { REDIS_HOTPATH_PASSWORD: hex(32) }),
  secret('orbit', 'orbit-corporate-admin', { ORBIT_CORPORATE_ADMIN_CREDENTIALS: JSON.stringify([verifier]) }),
  secret('nexus', 'nexus-app-internal', {
    PAYMENT_CREDENTIALS_ENCRYPTION_KEY: b64url(32),
    ORBIT_ADMIN_TOKEN: ['orbit-ca1', environment, keyId, bearerSecret].join('.'),
    ORBIT_ADMIN_PRINCIPAL_ID: principalId,
    ORBIT_ADMIN_COMMAND_KEYS: JSON.stringify({ active: commandKeyId, keys: { [commandKeyId]: b64url(32) } }),
  }),
];

process.stdout.write(JSON.stringify({ apiVersion: 'v1', kind: 'List', items }));
