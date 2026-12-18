/**
 * Informações adicionais estruturadas de uma solicitação (CN-03).
 *
 * O formulário muda com a categoria do serviço, mas é sempre uma lista
 * fechada de campos com opções da própria lista: nada de chave livre nem de
 * texto solto em `details` (o texto livre é só a descrição, com limite e
 * aviso de privacidade). Versionado: `form_version` acompanha a solicitação.
 *
 * Nenhum campo pede endereço, telefone, documento ou nome — o que a empresa
 * vê antes de um contrato é o serviço, estes detalhes, a descrição e a
 * localidade aproximada.
 */
import { taxonomyService } from './connect-taxonomy';

export const CONNECT_REQUEST_FORM_VERSION = 1;

export interface RequestFormOption {
  readonly code: string;
  readonly label: string;
}

export interface RequestFormField {
  readonly key: string;
  readonly label: string;
  readonly kind: 'SINGLE' | 'MULTI' | 'BOOLEAN';
  readonly required: boolean;
  readonly options?: readonly RequestFormOption[];
}

const option = (code: string, label: string): RequestFormOption => ({
  code,
  label,
});

const PROPERTY: RequestFormField = {
  key: 'propertyType',
  label: 'Tipo de imóvel',
  kind: 'SINGLE',
  required: true,
  options: [
    option('RESIDENTIAL', 'Residência'),
    option('COMMERCIAL', 'Comércio ou escritório'),
    option('INDUSTRIAL', 'Indústria ou galpão'),
    option('CONDOMINIUM', 'Área comum de condomínio'),
  ],
};

const URGENCY: RequestFormField = {
  key: 'urgency',
  label: 'Quando precisa',
  kind: 'SINGLE',
  required: true,
  options: [
    option('FLEXIBLE', 'Sem pressa'),
    option('THIS_WEEK', 'Nesta semana'),
    option('URGENT', 'O quanto antes'),
  ],
};

const PERIOD: RequestFormField = {
  key: 'preferredPeriod',
  label: 'Melhor período',
  kind: 'SINGLE',
  required: false,
  options: [
    option('MORNING', 'Manhã'),
    option('AFTERNOON', 'Tarde'),
    option('ANY', 'Qualquer horário'),
  ],
};

const CAPACITY: RequestFormField = {
  key: 'capacityBtu',
  label: 'Capacidade',
  kind: 'SINGLE',
  required: false,
  options: [
    option('UP_TO_9000', 'Até 9.000 BTU/h'),
    option('12000', '12.000 BTU/h'),
    option('18000', '18.000 BTU/h'),
    option('24000', '22.000 a 24.000 BTU/h'),
    option('30000_PLUS', '30.000 BTU/h ou mais'),
    option('UNKNOWN', 'Não sei'),
  ],
};

const SYMPTOMS: RequestFormField = {
  key: 'symptoms',
  label: 'O que está acontecendo',
  kind: 'MULTI',
  required: true,
  options: [
    option('NOT_COOLING', 'Não gela ou gela pouco'),
    option('NOT_TURNING_ON', 'Não liga'),
    option('LEAKING_WATER', 'Pinga água'),
    option('NOISE', 'Barulho ou vibração'),
    option('BAD_SMELL', 'Mau cheiro'),
    option('ERROR_CODE', 'Mostra código de erro'),
    option('ICE_BUILDUP', 'Forma gelo'),
    option('OTHER', 'Outro'),
  ],
};

const LAST_SERVICE: RequestFormField = {
  key: 'lastService',
  label: 'Última manutenção',
  kind: 'SINGLE',
  required: false,
  options: [
    option('UNDER_6_MONTHS', 'Há menos de 6 meses'),
    option('6_TO_12_MONTHS', 'Entre 6 e 12 meses'),
    option('OVER_12_MONTHS', 'Há mais de 1 ano'),
    option('NEVER_OR_UNKNOWN', 'Nunca ou não sei'),
  ],
};

const INFRASTRUCTURE: RequestFormField = {
  key: 'infrastructureReady',
  label: 'Já tem tubulação e ponto elétrico',
  kind: 'BOOLEAN',
  required: false,
};

const COMMON = [PROPERTY, URGENCY, PERIOD];

/** Campos por categoria de serviço da taxonomia. */
const BY_CATEGORY: Record<string, readonly RequestFormField[]> = {
  INSTALLATION: [...COMMON, CAPACITY, INFRASTRUCTURE],
  UNINSTALLATION: [...COMMON, CAPACITY],
  CLEANING: [...COMMON, LAST_SERVICE],
  PREVENTIVE_MAINTENANCE: [...COMMON, LAST_SERVICE],
  CORRECTIVE_MAINTENANCE: [...COMMON, SYMPTOMS],
  DIAGNOSIS: [...COMMON, SYMPTOMS],
  TECHNICAL_PROJECT: COMMON,
  PMOC: [...COMMON, LAST_SERVICE],
  INSPECTION_REPORT: COMMON,
};

export function requestFormFor(
  serviceCode: string,
): readonly RequestFormField[] {
  const category = taxonomyService(serviceCode)?.category;
  return (category && BY_CATEGORY[category]) || COMMON;
}

export function requestForms(): Record<string, readonly RequestFormField[]> {
  return { ...BY_CATEGORY };
}

export type RequestDetails = Record<string, string | string[] | boolean>;

/**
 * Confere `details` contra o formulário do serviço. Devolve a cópia
 * normalizada (só chaves conhecidas, opções da lista) ou a lista de campos
 * com problema. `requireComplete` cobra os obrigatórios (no envio).
 */
export function validateRequestDetails(
  serviceCode: string,
  input: unknown,
  requireComplete: boolean,
): { details: RequestDetails; invalid: string[] } {
  const fields = requestFormFor(serviceCode);
  const invalid: string[] = [];
  const details: RequestDetails = {};
  const source =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  for (const key of Object.keys(source))
    if (!fields.some((field) => field.key === key)) invalid.push(key);
  for (const field of fields) {
    const value = source[field.key];
    if (value === undefined || value === null) {
      if (requireComplete && field.required) invalid.push(field.key);
      continue;
    }
    const allowed = new Set((field.options ?? []).map((entry) => entry.code));
    if (field.kind === 'BOOLEAN') {
      if (typeof value === 'boolean') details[field.key] = value;
      else invalid.push(field.key);
    } else if (field.kind === 'SINGLE') {
      if (typeof value === 'string' && allowed.has(value))
        details[field.key] = value;
      else invalid.push(field.key);
    } else {
      const values = Array.isArray(value) ? value : [];
      const unique = [...new Set(values)];
      if (
        unique.length &&
        unique.length <= allowed.size &&
        unique.every((entry) => typeof entry === 'string' && allowed.has(entry))
      )
        details[field.key] = unique as string[];
      else if (unique.length || requireComplete) invalid.push(field.key);
    }
  }
  return { details, invalid: [...new Set(invalid)] };
}
