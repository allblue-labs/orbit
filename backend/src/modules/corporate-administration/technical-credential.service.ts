import { Injectable, Logger } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

export const CONNECTION_READ = 'connection:read';
export const ORGANIZATIONS_READ = 'organizations:read';
export const ORGANIZATIONS_WRITE = 'organizations:write';
export const ORGANIZATIONS_PROVISION = 'organizations:provision';
export const ORGANIZATIONS_PROVISIONING_READ =
  'organizations:provisioning:read';
export const ORGANIZATIONS_SUSPEND = 'organizations:suspend';
export const ORGANIZATIONS_REACTIVATE = 'organizations:reactivate';
export const PLANS_READ = 'plans:read';
export const PLANS_MANAGE = 'plans:manage';
export const PLANS_ARCHIVE = 'plans:archive';
export const SUBSCRIPTIONS_READ = 'subscriptions:read';
export const SUBSCRIPTIONS_CHANGE_PLAN = 'subscriptions:change-plan';
export const SUBSCRIPTIONS_KEEP = 'subscriptions:keep';
export const SUBSCRIPTIONS_CANCEL_SCHEDULED_CHANGE =
  'subscriptions:cancel-scheduled-change';
export const TRIALS_READ = 'trials:read';
export const TRIALS_MANAGE = 'trials:manage';
export const SUBSCRIPTIONS_GRANT_ACCESS = 'subscriptions:grant-access';
export const SUBSCRIPTIONS_CHECKOUT_LINK = 'subscriptions:checkout-link';
export const PROMOTIONS_READ = 'promotions:read';
export const PROMOTIONS_CREATE = 'promotions:create';
export const PROMOTIONS_UPDATE = 'promotions:update';
export const PROMOTIONS_ACTIVATE = 'promotions:activate';
export const PROMOTIONS_DEACTIVATE = 'promotions:deactivate';
export const FINANCE_OVERVIEW_READ = 'finance:overview:read';
export const FINANCE_INVOICES_READ = 'finance:invoices:read';
export const FINANCE_PAYMENTS_READ = 'finance:payments:read';
export const FINANCE_ORGANIZATIONS_READ = 'finance:organizations:read';
export const ANALYTICS_REVENUE_READ = 'analytics:revenue:read';
export const ANALYTICS_LIFECYCLE_READ = 'analytics:lifecycle:read';
export const ANALYTICS_TRIALS_READ = 'analytics:trials:read';
export const ANALYTICS_DELINQUENCY_READ = 'analytics:delinquency:read';
export const ANALYTICS_USAGE_READ = 'analytics:usage:read';
export const SUPPORT_TICKETS_READ = 'support:tickets:read';
export const SUPPORT_TICKETS_CREATE = 'support:tickets:create';
export const SUPPORT_TICKETS_UPDATE = 'support:tickets:update';
export const DIAGNOSTICS_ORGANIZATIONS_READ = 'diagnostics:organizations:read';
export const DIAGNOSTICS_INTEGRATIONS_READ = 'diagnostics:integrations:read';
export const DIAGNOSTICS_OPERATIONS_READ = 'diagnostics:operations:read';
export const RECOVERY_PROVISIONING_RESUME = 'recovery:provisioning:resume';
export const RECEIPTS_READ = 'receipts:read';
export const CAPABILITIES = [
  RECEIPTS_READ,
  SUPPORT_TICKETS_READ,
  SUPPORT_TICKETS_CREATE,
  SUPPORT_TICKETS_UPDATE,
  DIAGNOSTICS_ORGANIZATIONS_READ,
  DIAGNOSTICS_INTEGRATIONS_READ,
  DIAGNOSTICS_OPERATIONS_READ,
  RECOVERY_PROVISIONING_RESUME,

  ANALYTICS_REVENUE_READ,
  ANALYTICS_LIFECYCLE_READ,
  ANALYTICS_TRIALS_READ,
  ANALYTICS_DELINQUENCY_READ,
  ANALYTICS_USAGE_READ,
  FINANCE_OVERVIEW_READ,
  FINANCE_INVOICES_READ,
  FINANCE_PAYMENTS_READ,
  FINANCE_ORGANIZATIONS_READ,
  PROMOTIONS_READ,
  PROMOTIONS_CREATE,
  PROMOTIONS_UPDATE,
  PROMOTIONS_ACTIVATE,
  PROMOTIONS_DEACTIVATE,
  PLANS_READ,
  PLANS_MANAGE,
  PLANS_ARCHIVE,
  SUBSCRIPTIONS_READ,
  SUBSCRIPTIONS_CHANGE_PLAN,
  SUBSCRIPTIONS_KEEP,
  SUBSCRIPTIONS_CANCEL_SCHEDULED_CHANGE,
  TRIALS_READ,
  TRIALS_MANAGE,
  SUBSCRIPTIONS_GRANT_ACCESS,
  SUBSCRIPTIONS_CHECKOUT_LINK,
  ORGANIZATIONS_PROVISION,
  ORGANIZATIONS_PROVISIONING_READ,
  ORGANIZATIONS_SUSPEND,
  ORGANIZATIONS_REACTIVATE,
  CONNECTION_READ,
  ORGANIZATIONS_READ,
  ORGANIZATIONS_WRITE,
] as const;
export type CorporateCapability = (typeof CAPABILITIES)[number];
type Deployment = 'local' | 'staging' | 'production';

export interface TechnicalPrincipal {
  readonly id: string;
  readonly capabilities: readonly CorporateCapability[];
}

interface Credential {
  readonly digest: Buffer;
  readonly expiresAt: number;
  readonly revoked: boolean;
  readonly principal: TechnicalPrincipal;
}

interface Configuration {
  readonly environment: Deployment;
  readonly credentials: ReadonlyMap<string, Credential>;
}

const KEY_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PRINCIPAL_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const TOKEN =
  /^orbit-ca1\.(local|staging|production)\.([a-z0-9][a-z0-9_-]{0,31})\.([A-Za-z0-9_-]{43})$/;
const DUMMY_DIGEST = Buffer.alloc(32);
const CREDENTIAL_FIELDS = [
  'keyId',
  'principalId',
  'environment',
  'secretSha256',
  'expiresAt',
  'revoked',
  'capabilities',
];

@Injectable()
export class TechnicalCredentialService {
  private static readonly authenticated = new WeakSet<TechnicalPrincipal>();

  static isAuthenticated(principal: TechnicalPrincipal): boolean {
    return this.authenticated.has(principal);
  }

  private readonly configuration: Configuration | null;

  constructor() {
    this.configuration = readConfiguration(process.env);
    if (
      process.env.ORBIT_CORPORATE_ADMIN_ENABLED === 'true' &&
      !this.configuration
    ) {
      new Logger(TechnicalCredentialService.name).warn({
        event: 'corporate_admin_config',
        outcome: 'disabled',
        code: 'INVALID_CONFIGURATION',
      });
    }
  }

  get environment(): Deployment | undefined {
    return this.configuration?.environment;
  }

  authenticate(
    header: string | undefined,
    now = Date.now(),
  ): TechnicalPrincipal | null {
    const config = this.configuration;
    if (
      !config ||
      !header ||
      header.length > 110 ||
      header.slice(0, 7).toLowerCase() !== 'bearer '
    )
      return null;
    const match = TOKEN.exec(header.slice(7));
    if (!match) return null;
    const environment = match[1]!;
    const keyId = match[2]!;
    const secret = match[3]!;
    const credential = config.credentials.get(keyId);
    const candidate = createHash('sha256')
      .update(
        'orbit-corporate-admin.v1\0' +
          environment +
          '\0' +
          keyId +
          '\0' +
          secret,
      )
      .digest();
    const matches = timingSafeEqual(
      candidate,
      credential?.digest ?? DUMMY_DIGEST,
    );
    if (
      !matches ||
      !credential ||
      environment !== config.environment ||
      credential.revoked ||
      now >= credential.expiresAt
    )
      return null;
    TechnicalCredentialService.authenticated.add(credential.principal);
    return credential.principal;
  }
}

function readConfiguration(env: NodeJS.ProcessEnv): Configuration | null {
  if (env.ORBIT_CORPORATE_ADMIN_ENABLED !== 'true') return null;
  const declared = env.ORBIT_DEPLOYMENT;
  const environment: Deployment | null =
    declared === 'staging' || declared === 'production'
      ? declared
      : declared === undefined && env.NODE_ENV !== 'production'
        ? 'local'
        : null;
  const raw = env.ORBIT_CORPORATE_ADMIN_CREDENTIALS;
  if (!environment || !raw || raw.length > 16_384) return null;

  let input: unknown;
  try {
    input = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!Array.isArray(input) || input.length < 1 || input.length > 16)
    return null;

  const credentials = new Map<string, Credential>();
  for (const item of input as unknown[]) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const fields = Object.keys(item);
    if (
      fields.length !== CREDENTIAL_FIELDS.length ||
      !fields.every((field) => CREDENTIAL_FIELDS.includes(field))
    )
      return null;
    const {
      keyId,
      principalId,
      environment: bound,
      secretSha256,
      expiresAt,
      revoked,
      capabilities,
    } = item as Record<string, unknown>;
    if (
      typeof keyId !== 'string' ||
      !KEY_ID.test(keyId) ||
      credentials.has(keyId) ||
      typeof principalId !== 'string' ||
      !PRINCIPAL_ID.test(principalId) ||
      bound !== environment ||
      typeof secretSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(secretSha256) ||
      typeof revoked !== 'boolean' ||
      !Array.isArray(capabilities)
    )
      return null;
    const requested: unknown[] = capabilities;
    const granted = CAPABILITIES.filter((capability) =>
      requested.includes(capability),
    );
    // The configured grants must be explicit, recognized and distinct.
    if (granted.length !== requested.length) return null;
    const expiry = utcExpiry(expiresAt);
    if (expiry === null) return null;
    credentials.set(keyId, {
      digest: Buffer.from(secretSha256, 'hex'),
      expiresAt: expiry,
      revoked,
      principal: Object.freeze({
        id: principalId,
        capabilities: Object.freeze(granted),
      }),
    });
  }
  return { environment, credentials };
}

function utcExpiry(value: unknown): number | null {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  )
    return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const iso = new Date(time).toISOString();
  return value === iso || value === iso.replace('.000Z', 'Z') ? time : null;
}
