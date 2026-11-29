/**
 * O vocabulário de cobrança — sem uma linha do SDK do provedor.
 *
 * Este arquivo é a fronteira. Acima dele o Orbit fala de plano, periodicidade e
 * assinatura; abaixo, um adaptador traduz para o que o provedor entende. Nada
 * aqui importa `stripe`, e é isso que permite trocar de provedor sem reescrever
 * domínio — ou testar o fluxo inteiro sem chave nenhuma.
 */
import type {
  BillingInterval,
  PlanCode,
} from '../subscription-plans/catalog/plan-catalog.types';

export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER');

/** Um provedor só, por enquanto. Enum ornamental não ajuda ninguém. */
export const BillingProviderName = { STRIPE: 'STRIPE' } as const;
export type BillingProviderName =
  (typeof BillingProviderName)[keyof typeof BillingProviderName];

/** O modo da conta. Misturar preço de teste com chave real é acidente comum. */
export const BillingMode = { TEST: 'TEST', LIVE: 'LIVE' } as const;
export type BillingMode = (typeof BillingMode)[keyof typeof BillingMode];

/**
 * O estado do provedor, já normalizado.
 *
 * Deliberadamente **não** são os estados do Stripe. `incomplete_expired` e
 * `unpaid` são gramática de um fornecedor; o que o Orbit precisa saber é se o
 * pagamento está em dia, se falhou, se acabou — e se não deu para saber.
 */
export const ProviderBillingState = {
  /** Em avaliação aprovada pelo Orbit e espelhada no provedor. */
  TRIALING: 'TRIALING',
  /** Pago e em dia. */
  ACTIVE: 'ACTIVE',
  /** Cobrança falhou de verdade — não é indisponibilidade do provedor. */
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  /** Encerrada no provedor. */
  ENDED: 'ENDED',
  /** Criada, mas ainda sem primeiro pagamento confirmado. */
  INCOMPLETE: 'INCOMPLETE',
  /** Estado que este código não conhece. Nunca vira acesso. */
  UNKNOWN: 'UNKNOWN',
} as const;
export type ProviderBillingState =
  (typeof ProviderBillingState)[keyof typeof ProviderBillingState];

/** O retrato normalizado de uma assinatura no provedor. */
export interface ProviderRecurringTerms {
  currency: string;
  intervalMonths: 1 | 6 | 12;
  grossPeriodMinor: number;
  discount: { scaledMinor: number; endsAt: string | null } | null;
}

export interface ProviderSubscription {
  readonly mode?: BillingMode;
  readonly recurringTerms?: ProviderRecurringTerms | null;
  readonly latestInvoiceId?: string | null;
  readonly upgradeRequestId?: string | null;
  readonly hasPendingUpdate?: boolean;
  readonly providerSubscriptionId: string;
  readonly providerCustomerId: string;
  readonly providerPriceId: string | null;
  readonly state: ProviderBillingState;
  /** O texto cru do provedor. Diagnóstico, nunca decisão. */
  readonly rawStatus: string;
  readonly currentPeriodStart: Date | null;
  readonly currentPeriodEnd: Date | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly trialEndsAt: Date | null;
  /**
   * O que o provedor diz ser a versão desta linha.
   *
   * Serve para descartar evento velho sem depender de `event.created`: dois
   * eventos podem nascer no mesmo segundo, e o que importa é qual objeto é o
   * mais novo — por isso a reconciliação busca o objeto canônico.
   */
  readonly providerUpdatedAt: Date | null;
}

/** Resultado de uma troca, sem vazar o vocabulário do SDK para a aplicação. */
export interface ProviderPlanChange {
  readonly subscription: ProviderSubscription;
  /** `true` quando o preço novo só entra no próximo período contratado. */
  readonly scheduled: boolean;
  readonly effectiveAt: Date;
  /** Identidade diagnóstica; nunca é aceita do cliente. */
  readonly providerScheduleId: string | null;
}

export const ProviderInvoiceStatus = {
  DRAFT: 'DRAFT',
  OPEN: 'OPEN',
  PAID: 'PAID',
  VOID: 'VOID',
  UNCOLLECTIBLE: 'UNCOLLECTIBLE',
  UNKNOWN: 'UNKNOWN',
} as const;
export type ProviderInvoiceStatus =
  (typeof ProviderInvoiceStatus)[keyof typeof ProviderInvoiceStatus];

/** Fatura normalizada; deliberadamente sem PII ou dados do meio de pagamento. */
export interface ProviderInvoice {
  readonly observationVersion?: bigint;
  readonly mode?: BillingMode;
  /** Cash evidence is independent of invoice PAID; IDs support durable export dedupe. */
  readonly paymentEvidence?: readonly {
    invoicePaymentId: string;
    paymentIntentId: string;
    amountMinor: number;
    currency: string;
    confirmedAt: string;
  }[];
  readonly providerInvoiceId: string;
  readonly providerSubscriptionId: string | null;
  readonly providerCustomerId: string;
  readonly number: string | null;
  readonly status: ProviderInvoiceStatus;
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly taxMinor: number;
  readonly totalMinor: number;
  readonly amountDueMinor: number;
  readonly amountPaidMinor: number;
  readonly amountRemainingMinor: number;
  readonly creditNotesMinor: number;
  readonly attempted: boolean;
  readonly attemptCount: number;
  readonly billingReason: string | null;
  readonly collectionMethod: string;
  readonly hostedInvoiceUrl: string | null;
  readonly invoicePdfUrl: string | null;
  readonly subscriptionLinesComplete?: boolean;
  readonly subscriptionLines?: readonly {
    priceId: string | null;
    subscriptionId: string | null;
    periodStart: Date;
    periodEnd: Date;
  }[];
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly dueAt: Date | null;
  readonly nextPaymentAttemptAt: Date | null;
  readonly finalizedAt: Date | null;
  readonly paidAt: Date | null;
  readonly voidedAt: Date | null;
  readonly markedUncollectibleAt: Date | null;
  readonly providerCreatedAt: Date;
  readonly providerObservedAt: Date;
}

export const ProviderFinancialAdjustmentType = {
  REFUND: 'REFUND',
  DISPUTE: 'DISPUTE',
} as const;
export type ProviderFinancialAdjustmentType =
  (typeof ProviderFinancialAdjustmentType)[keyof typeof ProviderFinancialAdjustmentType];

export interface ProviderFinancialAdjustment {
  readonly refundRequestId?: string;
  readonly observationVersion?: bigint;
  readonly type: ProviderFinancialAdjustmentType;
  readonly providerObjectId: string;
  readonly providerInvoiceId: string;
  readonly status: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly reason: string | null;
  readonly occurredAt: Date;
  readonly providerObservedAt: Date;
}

export interface PromotionPrice {
  planCode: string;
  billingInterval: BillingInterval;
  priceId: string;
  amountMinor: number;
}

export interface ProviderPromotionTerms {
  id: string;
  mode: string;
  percentOff: number | null;
  amountOffMinor: number | null;
  durationMonths: number | null;
  totalLimit: number;
  endsAt: Date;
  prices: readonly PromotionPrice[];
  recoverOnly: boolean;
}

export interface CheckoutSessionRequest {
  readonly checkoutAttemptId: string;
  readonly promotion?: { providerId: string; expiresAt: Date };
  readonly priceId?: string;
  readonly organizationId: string;
  readonly providerCustomerId: string;
  readonly planCode: PlanCode;
  readonly billingInterval: BillingInterval;
  /**
   * Fim da avaliação **aprovada pelo Orbit**. Nunca decidido pelo cliente.
   * O provedor recebe o instante, não uma contagem de dias: dias contados a
   * partir da conclusão do checkout estenderiam o teste aprovado.
   */
  readonly trialEndsAt: Date | null;
  readonly idempotencyKey: string;
  readonly subscriptionId: string | null;
}

export interface CheckoutSession {
  readonly subscriptionId?: string;
  readonly providerSessionId: string;
  readonly url: string;
  readonly expiresAt: Date | null;
}

export const ProviderCheckoutState = {
  OPEN: 'OPEN',
  COMPLETE: 'COMPLETE',
  EXPIRED: 'EXPIRED',
  UNKNOWN: 'UNKNOWN',
} as const;
export type ProviderCheckoutState =
  (typeof ProviderCheckoutState)[keyof typeof ProviderCheckoutState];

/** Retrato canônico e mínimo de uma Checkout Session. */
export interface ProviderCheckoutSession {
  readonly providerSessionId: string;
  readonly state: ProviderCheckoutState;
  readonly rawStatus: string;
  readonly paymentStatus: string;
  readonly promotionEvidence?: {
    providerId: string | null;
    originalMinor: number | null;
    discountMinor: number | null;
    totalMinor: number | null;
    currency: string | null;
  };
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly providerPriceId: string | null;
  readonly url: string | null;
  readonly expiresAt: Date | null;
  readonly metadata: Readonly<{
    checkoutAttemptId: string | null;
    organizationId: string | null;
    subscriptionId: string | null;
    planCode: string | null;
    billingInterval: string | null;
  }>;
}

export interface BillingPortalSession {
  readonly url: string;
}

export interface ProviderEvent {
  readonly mode?: BillingMode;
  readonly providerEventId: string;
  readonly type: string;
  readonly apiVersion: string | null;
  readonly createdAt: Date;
  /** O objeto que o evento tocou — assinatura, fatura, sessão. */
  readonly objectId: string | null;
  /** A assinatura do provedor envolvida, quando dá para saber pelo evento. */
  readonly subscriptionId: string | null;
}

/**
 * A porta.
 *
 * Um método só existe aqui se alguém o chama. Porta com método sem consumidor
 * é promessa que ninguém verificou.
 */
/** Recurring prices of a commercial plan to ensure in the provider (ADM-11). */
export interface ProviderPlanPrices {
  readonly code: string;
  readonly name: string;
  readonly prices: ReadonlyArray<{
    readonly interval: 'MONTHLY' | 'SEMIANNUAL' | 'ANNUAL';
    readonly amountMinor: number;
  }>;
}

export interface BillingProvider {
  readonly name: BillingProviderName;
  readonly mode: BillingMode;
  /** Configurado e utilizável? Falso desliga cobrança sem derrubar o produto. */
  isEnabled(): boolean;

  createCustomer(input: {
    organizationId: string;
    displayName: string;
    idempotencyKey: string;
  }): Promise<{ providerCustomerId: string }>;

  activatePromotion?(terms: ProviderPromotionTerms): Promise<string>;
  /** Creates or finds the plan product and prices of the current mode; returns price ids by interval. */
  ensurePlanPrices?(
    input: ProviderPlanPrices,
  ): Promise<Partial<Record<'MONTHLY' | 'SEMIANNUAL' | 'ANNUAL', string>>>;
  /** Stops offering the given prices (and the product when the plan leaves the catalog). */
  retirePlanPrices?(input: {
    code: string;
    priceIds: readonly string[];
    retireProduct: boolean;
  }): Promise<void>;
  deactivatePromotion?(
    terms: ProviderPromotionTerms,
    providerId: string,
  ): Promise<void>;
  createCheckoutSession(
    request: CheckoutSessionRequest,
  ): Promise<CheckoutSession>;

  retrieveCheckoutSession(
    providerSessionId: string,
  ): Promise<ProviderCheckoutSession>;

  expireCheckoutSession(providerSessionId: string): Promise<void>;

  createPlanChangeSession(input: {
    organizationId: string;
    providerCustomerId: string;
    providerSubscriptionId: string;
    planCode: PlanCode;
    billingInterval: BillingInterval;
  }): Promise<BillingPortalSession>;

  createBillingPortalSession(input: {
    providerCustomerId: string;
  }): Promise<BillingPortalSession>;

  retrieveSubscription(
    providerSubscriptionId: string,
  ): Promise<ProviderSubscription>;

  retrieveInvoice(providerInvoiceId: string): Promise<ProviderInvoice>;
  retrieveInvoicePaymentInvoice?(
    providerInvoicePaymentId: string,
  ): Promise<string>;

  retrieveFinancialAdjustment(
    type: ProviderFinancialAdjustmentType,
    providerObjectId: string,
  ): Promise<ProviderFinancialAdjustment>;

  /** Troca o preço da assinatura. O provedor calcula o dinheiro, não o Orbit. */
  changePlan(input: {
    priceId?: string;
    providerSubscriptionId: string;
    organizationId: string;
    subscriptionId: string;
    planCode: PlanCode;
    billingInterval: BillingInterval;
    /** Planos pagos usam `PERIOD_END`; `IMMEDIATE` é reservado à conversão de teste. */
    timing: 'IMMEDIATE' | 'PERIOD_END';
    idempotencyKey: string;
  }): Promise<ProviderPlanChange>;

  beginMonthlyUpgrade?(input: {
    requestId: string;
    requestedAt: Date;
    providerSubscriptionId: string;
    providerCustomerId: string;
    currentPriceId: string;
    currentPeriodStart: Date;
    currentPeriodEnd: Date;
    priceId: string;
    planCode: PlanCode;
    organizationId: string;
    subscriptionId: string;
  }): Promise<{ invoice: ProviderInvoice; subscription: ProviderSubscription }>;

  refundAndCancel?(input: {
    requestId: string;
    providerSubscriptionId: string;
    providerCustomerId: string;
    invoiceId: string;
    paymentIntentId: string;
    amountMinor: number;
  }): Promise<{ refundId: string; status: string }>;

  cancelScheduledPlanChange(input: {
    providerSubscriptionId: string;
    organizationId: string;
    subscriptionId: string;
    idempotencyKey: string;
  }): Promise<ProviderSubscription>;

  setCancelAtPeriodEnd(input: {
    providerSubscriptionId: string;
    cancelAtPeriodEnd: boolean;
    idempotencyKey: string;
  }): Promise<ProviderSubscription>;

  /** Verifica assinatura sobre o corpo **cru**. Nunca sobre JSON reserializado. */
  verifyWebhook(rawBody: Buffer, signature: string): ProviderEvent;

  /** Valida o catálogo de preços contra o do Orbit. */
  verifyPriceCatalog(): Promise<readonly PriceVerification[]>;

  /** Stripe retains events for a limited window. No account mutations. */
  listRecoveryEvents?(input: {
    from: Date;
    through: Date;
    after?: string;
    limit: number;
  }): Promise<{ events: readonly ProviderEvent[]; hasMore: boolean }>;
}

export interface PriceVerification {
  readonly planCode: PlanCode;
  readonly billingInterval: BillingInterval;
  readonly configured: boolean;
  readonly valid: boolean;
  /** Motivo interno da recusa. Nunca vai para resposta pública. */
  readonly problem: string | null;
}
