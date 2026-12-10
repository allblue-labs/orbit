import { ValidationException } from '../../../../exceptions';
import {
  isValidBrazilianDocument,
  normalizeBrazilianDocument,
} from '../../../../utils';

export function customerDocument(
  type: string | null | undefined,
  value: string | null | undefined,
) {
  const number = value?.trim();
  if (!type && !number) return { documentType: null, documentNumber: null };
  if (!type || !number) {
    throw new ValidationException('Informe o tipo e o número do documento.');
  }
  if (!/^[0-9./-]+$/.test(number) || !isValidBrazilianDocument(number, type)) {
    throw new ValidationException(`Informe um ${type} válido.`);
  }
  return {
    documentType: type,
    documentNumber: normalizeBrazilianDocument(number),
  };
}

export function contextualCustomerDocument(type?: string, value?: string) {
  return customerDocument(
    value?.trim() ? (type === 'INDIVIDUAL' ? 'CPF' : 'CNPJ') : null,
    value,
  );
}
