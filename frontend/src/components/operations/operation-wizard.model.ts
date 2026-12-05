import { instantFromZoned } from "@/lib/scheduling";
import {
  OPERATION_LIMITS,
  type ChecklistItem,
  type CreateOperationInput,
  type OperationServiceItemInput,
} from "@/types/operations";

export const OPERATION_STEPS = [
  {
    title: "Cliente e local",
    description:
      "Escolha quem será atendido e confira as informações de acesso.",
  },
  {
    title: "Serviço e equipamentos",
    description:
      "Descreva o atendimento e selecione os equipamentos envolvidos.",
  },
  {
    title: "Agenda e equipe",
    description:
      "Defina a previsão de atendimento e quem vai executar e acompanhar.",
  },
  {
    title: "Valores e checklist",
    description:
      "Informe o valor combinado, sua visibilidade e o roteiro de execução.",
  },
  {
    title: "Revisão",
    description: "Confira as informações antes de criar a operação.",
  },
] as const;

export interface OperationWizardFields {
  businessUnitId: string;
  title: string;
  code: string;
  kind: string;
  startLocal: string;
  endLocal: string;
  manualAmount: string;
}

export interface OperationFormState extends OperationWizardFields {
  description: string;
  priority: string;
  customerId: string;
  assetIds: string[];
  customerAddressId: string;
  sector: string;
  /** Há um segundo serviço nesta OS? Os três campos abaixo só valem com ele. */
  secondaryEnabled: boolean;
  secondaryKind: string;
  secondaryCustomerAddressId: string;
  /** O secundário no endereço do primário — o padrão; sem endereço próprio. */
  secondarySameAddress: boolean;
  secondarySector: string;
  amountVisibleInField: boolean;
  responsibleId: string;
  auxiliaryIds: string[];
  checklistExtras: ChecklistItem[];
  /** Itens só desta OS no checklist do serviço secundário. */
  secondaryChecklistExtras: ChecklistItem[];
  /** Os itens de cada serviço — catálogo ou avulsos. */
  serviceItems: ServiceItemDraft[];
}

/**
 * Um item de serviço enquanto é editado: quantidade e valor são texto, como
 * o campo os mostra ("1,5", "150,00").
 */
export interface ServiceItemDraft {
  /** Chave estável da linha na tela. */
  key: string;
  slot: "PRIMARY" | "SECONDARY";
  catalogItemId?: string;
  /** Do catálogo, o nome do cadastro; avulso, o que foi digitado. */
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
}

/** Quantidade: positiva, até três casas, vírgula ou ponto. */
export function parseServiceQuantity(input: string): number {
  const value = input.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(value)) return Number.NaN;
  const quantity = Number(value);
  return quantity > 0 ? quantity : Number.NaN;
}

/** O valor de uma linha, em centavos arredondados como o servidor faz. */
export function serviceItemLineTotal(item: ServiceItemDraft): number {
  const quantity = parseServiceQuantity(item.quantity);
  const price = parseOperationAmount(item.unitPrice);
  if (!Number.isFinite(quantity) || price === null || !Number.isFinite(price))
    return 0;
  return Math.round(quantity * price * 100) / 100;
}

/** Os itens que valem: os do secundário só enquanto ele existe. */
export function activeServiceItems(
  items: readonly ServiceItemDraft[],
  secondaryEnabled: boolean,
): ServiceItemDraft[] {
  return items.filter((item) => secondaryEnabled || item.slot === "PRIMARY");
}

export function serviceItemsTotal(items: readonly ServiceItemDraft[]): number {
  return (
    Math.round(
      items.reduce((total, item) => total + serviceItemLineTotal(item), 0) *
        100,
    ) / 100
  );
}

export function serviceItemIssues(
  items: readonly ServiceItemDraft[],
): string[] {
  const issues = new Set<string>();
  for (const item of items) {
    if (!item.catalogItemId && !item.description.trim())
      issues.add("Descreva cada serviço avulso.");
    if (!Number.isFinite(parseServiceQuantity(item.quantity)))
      issues.add(
        "Informe a quantidade de cada serviço, maior que zero e com até três casas decimais.",
      );
    const price = parseOperationAmount(item.unitPrice);
    if (
      price === null ||
      !Number.isFinite(price) ||
      price < 0 ||
      price > MAX_OPERATION_AMOUNT
    )
      issues.add(
        "Informe o valor de cada serviço, a partir de zero, com até duas casas decimais.",
      );
  }
  if (serviceItemsTotal(items) > MAX_OPERATION_AMOUNT)
    issues.add("O total dos serviços passa do valor máximo de uma OS.");
  return [...issues];
}

export function serviceItemsPayload(
  items: readonly ServiceItemDraft[],
): OperationServiceItemInput[] {
  return items.map((item) => ({
    slot: item.slot,
    ...(item.catalogItemId
      ? { catalogItemId: item.catalogItemId }
      : { description: item.description.trim() }),
    quantity: parseServiceQuantity(item.quantity),
    unitPrice: parseOperationAmount(item.unitPrice) ?? 0,
  }));
}

/** "150.00" → "150,00", como o campo de valor mostra. */
export function amountToInput(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return Number(value).toFixed(2).replace(".", ",");
}

/** "1.500" → "1,5": a quantidade sem zeros sobrando. */
export function quantityToInput(value: string): string {
  return String(Number(value)).replace(".", ",");
}

export const MAX_OPERATION_AMOUNT = 999999999999.99;

/** Blank is absent, zero is explicit; accept Brazilian and decimal notation. */
export function parseOperationAmount(input: string): number | null {
  const value = input.trim();
  if (!value) return null;
  if (
    value.includes(",") &&
    !/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(value)
  )
    return Number.NaN;
  const normalized = value.includes(",")
    ? value.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(\.\d{3})+$/.test(value)
      ? value.replace(/\./g, "")
      : value;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return Number.NaN;
  return Number(normalized);
}

export function operationInstant(
  local: string,
  timeZone: string,
): string | undefined {
  if (!local) return undefined;
  const [date, time] = local.split("T");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = (time ?? "00:00").split(":").map(Number);
  return instantFromZoned(
    { year, month, day, hour, minute, second: 0 },
    timeZone,
  ).toISOString();
}

/** Input checks only; assignment eligibility and business rules stay in the API. */
export function operationStepIssues(
  step: number,
  form: OperationWizardFields,
  timeZone: string,
): string[] {
  if (step === 4)
    return [1, 2, 3].flatMap((index) =>
      operationStepIssues(index, form, timeZone),
    );
  const issues: string[] = [];
  if (step === 1) {
    if (form.title.trim().length < OPERATION_LIMITS.titleMinLength)
      issues.push("Informe um título com ao menos dois caracteres.");
    if (form.code.trim().length < OPERATION_LIMITS.codeMinLength)
      issues.push("Informe um código com ao menos dois caracteres.");
    if (!form.kind) issues.push("Escolha o tipo de atendimento.");
  }
  if (step === 2) {
    if (!form.businessUnitId)
      issues.push("Selecione a unidade responsável pelo atendimento.");
    if (form.endLocal && !form.startLocal)
      issues.push("Informe o início previsto antes do término.");
    if (form.startLocal) {
      try {
        const start = operationInstant(form.startLocal, timeZone);
        const end = operationInstant(form.endLocal, timeZone);
        if (
          !start ||
          !Number.isFinite(Date.parse(start)) ||
          (end && !Number.isFinite(Date.parse(end)))
        )
          issues.push("Confira as datas informadas.");
        else if (end && end <= start)
          issues.push("O término previsto deve ser posterior ao início.");
      } catch {
        issues.push("Confira as datas informadas.");
      }
    }
  }
  if (step === 3) {
    const amount = parseOperationAmount(form.manualAmount);
    if (
      amount !== null &&
      (!Number.isFinite(amount) || amount < 0 || amount > MAX_OPERATION_AMOUNT)
    )
      issues.push(
        "Informe um valor válido, a partir de zero, com até duas casas decimais.",
      );
  }
  return issues;
}

/**
 * O serviço secundário no corpo. Criando, só vai quando foi adicionado.
 * Editando, vai sempre: desligado é `secondaryKind: null`, que remove o que
 * houver; ligado, endereço e setor vazios vão `null` para limpar.
 */
export function secondaryServicePayload(
  form: Pick<
    OperationFormState,
    | "secondaryEnabled"
    | "secondaryKind"
    | "secondaryCustomerAddressId"
    | "secondarySameAddress"
    | "secondarySector"
  >,
  modo: "criar" | "editar",
): Partial<CreateOperationInput> {
  if (!form.secondaryEnabled)
    return modo === "editar" ? { secondaryKind: null } : {};
  const endereco = form.secondarySameAddress
    ? ""
    : form.secondaryCustomerAddressId;
  return {
    secondaryKind: form.secondaryKind as CreateOperationInput["kind"],
    secondaryCustomerAddressId:
      endereco || (modo === "editar" ? null : undefined),
    secondarySector:
      form.secondarySector.trim() || (modo === "editar" ? null : undefined),
  };
}
