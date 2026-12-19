/**
 * Motor determinístico das propostas (CN-05).
 *
 * Mesma entrada → mesma saída: sem relógio implícito (o `now` é parâmetro),
 * sem ponto flutuante (Decimal), sem rede. Calcula os totais, normaliza o
 * conteúdo e aponta cada problema com campo e código. É o único caminho
 * para gravar valores: o autor (pessoa ou, no futuro, agente) nunca informa
 * subtotal nem total.
 *
 * Arredondamento: meio para cima, em centavos, por linha —
 * `round(quantidade × preço, 2) − desconto` — exatamente o CHECK do banco.
 */
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_PRICING_POLICY,
  PRICING_ENGINE_VERSION,
  type EvaluatedItem,
  type NormalizedProposal,
  type PaymentMethod,
  type PricingPolicyV1,
  type ProposalEvaluation,
  type ProposalIssue,
  type ProposalItemKind,
  type ProposalKind,
  type StructuredProposalItemV1,
  type StructuredProposalV1,
} from './connect-proposal.contracts';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);
const LIMITS = {
  title: 160,
  summary: 2000,
  description: 240,
  unit: 12,
  discountReason: 300,
  paymentTerms: 500,
  availabilityNote: 500,
  estimatedDuration: 120,
  warrantyTerms: 1000,
  materialsNote: 1000,
  notes: 2000,
  limitations: 2000,
} as const;

/** Remove controle/invisíveis e espaços nas pontas. */
function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .replace(
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g,
      '',
    )
    .trim();
  return text.length ? text : null;
}

/**
 * Valor decimal exato a partir de string ou número. Rejeita (não arredonda)
 * mais casas do que o permitido: o autor vê o problema em vez de um valor
 * diferente do que digitou.
 */
function decimal(
  value: unknown,
  places: number,
  field: string,
  issues: ProposalIssue[],
  { required = true } = {},
): Decimal | null {
  if (value === null || value === undefined || value === '') {
    if (required)
      issues.push({ field, code: 'REQUIRED', message: 'Informe o valor.' });
    return null;
  }
  const text =
    typeof value === 'number'
      ? Number.isFinite(value)
        ? String(value)
        : ''
      : typeof value === 'string'
        ? value.trim().replace(',', '.')
        : '';
  if (!/^\d{1,9}(\.\d+)?$/.test(text)) {
    issues.push({
      field,
      code: 'INVALID_VALUE',
      message: 'Use um número positivo, com ponto ou vírgula.',
    });
    return null;
  }
  const parsed = new Decimal(text);
  if (parsed.decimalPlaces() > places) {
    issues.push({
      field,
      code: 'PRECISION',
      message: `Use no máximo ${places} casas decimais.`,
    });
    return null;
  }
  return parsed;
}

function text(
  value: unknown,
  field: keyof typeof LIMITS,
  issues: ProposalIssue[],
  path: string = field,
): string | null {
  const result = clean(value);
  if (result && result.length > LIMITS[field]) {
    issues.push({
      field: path,
      code: 'TOO_LONG',
      message: `Use até ${LIMITS[field]} caracteres.`,
    });
    return result.slice(0, LIMITS[field]);
  }
  return result;
}

const money = (value: Decimal) => value.toFixed(2);

/**
 * Avalia uma proposta estruturada contra a política. `valid` permite salvar
 * o rascunho; `sendable` permite enviar.
 */
export function evaluateProposal(
  input: StructuredProposalV1,
  policy: PricingPolicyV1 = DEFAULT_PRICING_POLICY,
  now: Date = new Date(),
): ProposalEvaluation {
  const issues: ProposalIssue[] = [];
  const sendIssues: ProposalIssue[] = [];

  const kind: ProposalKind =
    input.kind === 'TECHNICAL_VISIT' ? 'TECHNICAL_VISIT' : 'SERVICE_QUOTE';
  if (input.kind !== 'SERVICE_QUOTE' && input.kind !== 'TECHNICAL_VISIT')
    issues.push({
      field: 'kind',
      code: 'INVALID_VALUE',
      message: 'Tipo de proposta inválido.',
    });

  const title = text(input.title, 'title', issues);
  if (!title)
    issues.push({
      field: 'title',
      code: 'REQUIRED',
      message: 'Dê um título à proposta.',
    });

  // Entrada não confiável (rede, agente): cada item é conferido campo a campo.
  const rawItems: readonly (Partial<StructuredProposalItemV1> | null)[] =
    Array.isArray(input.items)
      ? (input.items as readonly (Partial<StructuredProposalItemV1> | null)[])
      : [];
  if (rawItems.length > policy.maxItems)
    issues.push({
      field: 'items',
      code: 'TOO_MANY',
      message: `Use até ${policy.maxItems} itens.`,
    });

  const maxQuantity = new Decimal(policy.maxQuantity);
  const maxUnitPrice = new Decimal(policy.maxUnitPrice);
  const items: EvaluatedItem[] = [];
  let subtotal = ZERO;
  let feesTotal = ZERO;
  rawItems.slice(0, policy.maxItems).forEach((raw, index) => {
    const at = `items.${index}`;
    const itemKind = raw?.kind as ProposalItemKind;
    if (!policy.itemKinds.includes(itemKind))
      issues.push({
        field: `${at}.kind`,
        code: 'INVALID_VALUE',
        message: 'Tipo de item inválido.',
      });
    const description = text(
      raw?.description,
      'description',
      issues,
      `${at}.description`,
    );
    if (!description)
      issues.push({
        field: `${at}.description`,
        code: 'REQUIRED',
        message: 'Descreva o item.',
      });
    const unit =
      text(raw?.unit, 'unit', issues, `${at}.unit`)?.toUpperCase() ?? 'UN';
    const quantity = decimal(raw?.quantity, 3, `${at}.quantity`, issues);
    const unitPrice = decimal(raw?.unitPrice, 2, `${at}.unitPrice`, issues);
    const discount =
      decimal(raw?.discount, 2, `${at}.discount`, issues, {
        required: false,
      }) ?? ZERO;
    if (quantity && (quantity.lte(0) || quantity.gt(maxQuantity)))
      issues.push({
        field: `${at}.quantity`,
        code: 'OUT_OF_RANGE',
        message: `Quantidade entre 0,001 e ${policy.maxQuantity}.`,
      });
    if (unitPrice && unitPrice.gt(maxUnitPrice))
      issues.push({
        field: `${at}.unitPrice`,
        code: 'OUT_OF_RANGE',
        message: 'Preço unitário acima do limite.',
      });
    const gross =
      quantity && unitPrice
        ? quantity.times(unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : ZERO;
    if (discount.gt(gross))
      issues.push({
        field: `${at}.discount`,
        code: 'OUT_OF_RANGE',
        message: 'O desconto do item passa do valor do item.',
      });
    const total = Decimal.max(gross.minus(discount), ZERO);
    if (itemKind === 'FEE') feesTotal = feesTotal.plus(total);
    else subtotal = subtotal.plus(total);
    items.push({
      position: index,
      kind: policy.itemKinds.includes(itemKind) ? itemKind : 'SERVICE',
      description: description ?? '',
      unit,
      quantity: (quantity ?? ZERO).toFixed(3),
      unitPrice: money(unitPrice ?? ZERO),
      discount: money(discount),
      total: money(total),
    });
  });

  const discount =
    decimal(input.discount, 2, 'discount', issues, { required: false }) ?? ZERO;
  if (discount.gt(subtotal))
    issues.push({
      field: 'discount',
      code: 'OUT_OF_RANGE',
      message: 'O desconto passa do subtotal.',
    });
  const total = Decimal.max(subtotal.minus(discount), ZERO).plus(feesTotal);
  if (total.gt(new Decimal(policy.maxTotal)))
    issues.push({
      field: 'total',
      code: 'OUT_OF_RANGE',
      message: 'Total acima do limite permitido.',
    });
  const discountReason = text(input.discountReason, 'discountReason', issues);

  const paymentMethods = [
    ...new Set((input.paymentMethods ?? []) as PaymentMethod[]),
  ];
  for (const method of paymentMethods)
    if (!policy.paymentMethods.includes(method))
      issues.push({
        field: 'paymentMethods',
        code: 'INVALID_VALUE',
        message: 'Forma de pagamento inválida.',
      });
  const maxInstallments = input.maxInstallments ?? null;
  if (
    maxInstallments !== null &&
    (!Number.isInteger(maxInstallments) ||
      maxInstallments < 1 ||
      maxInstallments > policy.maxInstallments)
  )
    issues.push({
      field: 'maxInstallments',
      code: 'OUT_OF_RANGE',
      message: `Parcelas entre 1 e ${policy.maxInstallments}.`,
    });
  const warrantyDays = input.warrantyDays ?? null;
  if (
    warrantyDays !== null &&
    (!Number.isInteger(warrantyDays) ||
      warrantyDays < 0 ||
      warrantyDays > policy.maxWarrantyDays)
  )
    issues.push({
      field: 'warrantyDays',
      code: 'OUT_OF_RANGE',
      message: 'Garantia fora do intervalo permitido.',
    });

  let validUntil: string | null = null;
  if (input.validUntil) {
    const date = new Date(input.validUntil);
    if (Number.isNaN(date.getTime()))
      issues.push({
        field: 'validUntil',
        code: 'INVALID_VALUE',
        message: 'Data de validade inválida.',
      });
    else {
      validUntil = date.toISOString();
      const hours = (date.getTime() - now.getTime()) / 3_600_000;
      if (hours < policy.minValidityHours)
        sendIssues.push({
          field: 'validUntil',
          code: 'OUT_OF_RANGE',
          message: `A validade precisa ser de pelo menos ${policy.minValidityHours} h.`,
        });
      if (hours > policy.maxValidityDays * 24)
        issues.push({
          field: 'validUntil',
          code: 'OUT_OF_RANGE',
          message: `Validade de até ${policy.maxValidityDays} dias.`,
        });
    }
  } else
    sendIssues.push({
      field: 'validUntil',
      code: 'REQUIRED',
      message: 'Defina até quando a proposta vale.',
    });

  let earliestStartDate: string | null = null;
  if (input.earliestStartDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.earliestStartDate))
      issues.push({
        field: 'earliestStartDate',
        code: 'INVALID_VALUE',
        message: 'Use a data no formato AAAA-MM-DD.',
      });
    else earliestStartDate = input.earliestStartDate;
  }

  if (!items.length)
    sendIssues.push({
      field: 'items',
      code: 'REQUIRED',
      message: 'Inclua pelo menos um item.',
    });
  if (kind === 'SERVICE_QUOTE' && total.lte(0) && items.length)
    sendIssues.push({
      field: 'total',
      code: 'OUT_OF_RANGE',
      message: 'Um orçamento de serviço precisa ter valor.',
    });

  const proposal: NormalizedProposal = {
    kind,
    title: title ?? '',
    summary: text(input.summary, 'summary', issues),
    items,
    totals: {
      subtotal: money(subtotal),
      feesTotal: money(feesTotal),
      discount: money(discount),
      total: money(total),
    },
    discountReason,
    paymentTerms: text(input.paymentTerms, 'paymentTerms', issues),
    paymentMethods,
    maxInstallments,
    validUntil,
    earliestStartDate,
    availabilityNote: text(input.availabilityNote, 'availabilityNote', issues),
    estimatedDuration: text(
      input.estimatedDuration,
      'estimatedDuration',
      issues,
    ),
    warrantyDays,
    warrantyTerms: text(input.warrantyTerms, 'warrantyTerms', issues),
    materialsIncluded: input.materialsIncluded === true,
    materialsNote: text(input.materialsNote, 'materialsNote', issues),
    notes: text(input.notes, 'notes', issues),
    limitations: text(input.limitations, 'limitations', issues),
  };
  const valid = issues.length === 0;
  return {
    valid,
    sendable: valid && sendIssues.length === 0,
    issues,
    sendIssues,
    proposal,
    policyId: policy.id,
    engineVersion: PRICING_ENGINE_VERSION,
  };
}

/**
 * Impressão digital do conteúdo enviado. O consumidor aceita exatamente o
 * que viu: o aceite leva este hash e o banco confere.
 */
export function proposalContentHash(
  proposal: NormalizedProposal,
  context: { recipientId: string; version: number },
): string {
  const canonical = JSON.stringify({
    recipientId: context.recipientId,
    version: context.version,
    kind: proposal.kind,
    title: proposal.title,
    summary: proposal.summary,
    items: proposal.items.map((item) => [
      item.position,
      item.kind,
      item.description,
      item.unit,
      item.quantity,
      item.unitPrice,
      item.discount,
      item.total,
    ]),
    totals: proposal.totals,
    discountReason: proposal.discountReason,
    paymentTerms: proposal.paymentTerms,
    paymentMethods: [...proposal.paymentMethods].sort(),
    maxInstallments: proposal.maxInstallments,
    validUntil: proposal.validUntil,
    earliestStartDate: proposal.earliestStartDate,
    availabilityNote: proposal.availabilityNote,
    estimatedDuration: proposal.estimatedDuration,
    warrantyDays: proposal.warrantyDays,
    warrantyTerms: proposal.warrantyTerms,
    materialsIncluded: proposal.materialsIncluded,
    materialsNote: proposal.materialsNote,
    notes: proposal.notes,
    limitations: proposal.limitations,
  });
  return createHash('sha256').update(canonical).digest('hex');
}
