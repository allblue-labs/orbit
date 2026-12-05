import type { PmocResponsibilityRecord } from './pmoc.read-models';

export function pmocRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function responsibilityRecordFor(
  value: unknown,
  userId?: string | null,
): PmocResponsibilityRecord | null {
  const { type, number, userId: registeredUserId } = pmocRecord(value);
  return userId &&
    registeredUserId === userId &&
    (type === 'ART' || type === 'TRT') &&
    typeof number === 'string'
    ? { type, number }
    : null;
}

export function credentialTypesFor(type: unknown): string[] {
  if (type === 'ART') return ['CREA'];
  if (type === 'TRT') return ['CRT', 'CFT'];
  return ['CREA', 'CRT', 'CFT', 'OTHER'];
}
