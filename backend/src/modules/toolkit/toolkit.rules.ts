import { BusinessException } from '../../exceptions';
import type { TkKind } from '@prisma/client';
import type { RevisionDto } from './toolkit.dto';

const parts: TkKind[] = [
  'COMPONENT',
  'COMPRESSOR',
  'SENSOR',
  'UNIVERSAL_CONTROL',
];
const equipment: TkKind[] = ['MODEL', 'VARIANT'];
const parents: Partial<Record<TkKind, TkKind[]>> = {
  FAMILY: ['MANUFACTURER'],
  MODEL: ['FAMILY'],
  VARIANT: ['MODEL'],
  COMPONENT: ['MANUFACTURER'],
  COMPRESSOR: ['MANUFACTURER'],
  SENSOR: ['MANUFACTURER'],
  UNIVERSAL_CONTROL: ['MANUFACTURER'],
  CURVE: ['SENSOR'],
  ERROR_CODE: [...equipment, 'UNIVERSAL_CONTROL'],
  PROCEDURE: ['SYMPTOM', 'ERROR_CODE'],
  COMPATIBILITY: equipment,
};
const targets: Partial<Record<TkKind, TkKind[]>> = {
  FAMILY: ['CATEGORY'],
  COMPATIBILITY: [...parts, ...equipment, 'REFRIGERANT'],
  ERROR_CODE: ['SYMPTOM'],
  PROCEDURE: equipment,
};
const units: Record<string, string> = {
  voltageV: 'V',
  capacityW: 'W',
  displacementCm3: 'cm³',
  resistanceOhm: 'Ω',
  betaK: 'K',
  referenceK: 'K',
};
export function invalid(): never {
  throw new BusinessException('TK_INVALID_ASSERTION', 'TK_INVALID_ASSERTION');
}
export function validateRevision(
  input: RevisionDto,
  parent?: TkKind,
  target?: TkKind,
) {
  const { kind, assertions } = input;
  const values = { ...input };
  const allowed = parents[kind];
  if (
    kind === 'ALIAS'
      ? !parent || parent === 'ALIAS'
      : allowed
        ? !parent || !allowed.includes(parent)
        : !!parent
  )
    invalid();
  if (target ? !targets[kind]?.includes(target) : kind === 'COMPATIBILITY')
    invalid();
  if (input.targetId && input.targetId === input.parentId) invalid();
  if (
    kind === 'CURVE' &&
    (!input.referenceK || !input.resistanceOhm || !input.betaK)
  )
    invalid();
  if (kind === 'REFRIGERANT' && !input.composition) invalid();
  if (kind === 'PROCEDURE' && (!input.risk || !input.procedureText)) invalid();
  if (kind !== 'PROCEDURE' && (input.risk || input.procedureText)) invalid();
  if (kind !== 'COMPRESSOR' && input.displacementCm3) invalid();
  if (kind !== 'REFRIGERANT' && input.composition) invalid();
  if (kind !== 'CURVE' && (input.betaK || input.referenceK)) invalid();
  if (input.resistanceOhm && kind !== 'SENSOR' && kind !== 'CURVE') invalid();
  if (input.capacityW && ![...equipment, 'COMPRESSOR'].includes(kind))
    invalid();
  if (input.voltageV && ![...equipment, ...parts].includes(kind)) invalid();
  if (
    input.firmware &&
    ![...equipment, 'UNIVERSAL_CONTROL', 'ERROR_CODE'].includes(kind)
  )
    invalid();
  if (input.segment && ![...equipment, 'CATEGORY', 'FAMILY'].includes(kind))
    invalid();
  const fields = new Map(
    Object.entries(values).filter(
      ([key, value]) =>
        !['reason', 'previousVersion', 'assertions', 'kind'].includes(key) &&
        value !== undefined &&
        value !== '',
    ),
  );
  const seen = new Set<string>();
  let conflict = false;
  const claims = assertions.map((a) => {
    if (!fields.has(a.field) || seen.has(a.field + ':' + a.evidenceId))
      invalid();
    seen.add(a.field + ':' + a.evidenceId);
    const unit = units[a.field];
    if (unit && (!a.originalUnit || Number(fields.get(a.field)) <= 0))
      invalid();
    if (fields.get(a.field) !== a.normalized) conflict = true;
    return { ...a, unit };
  });
  for (const field of fields.keys())
    if (!claims.some((a) => a.field === field)) invalid();
  return { claims, conflict };
}
