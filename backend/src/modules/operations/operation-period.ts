import { ValidationException } from '../../exceptions';
import {
  civilDateKey,
  instantFromCivilDate,
} from '../scheduling/scheduling-time';

const DAY_MS = 86_400_000;
export const OPERATION_PERIOD_MAX_DAYS = 31;

export interface OperationPeriod {
  from: string;
  to: string;
}

function validDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day))
    return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === day
  );
}

export function operationPeriod(
  input: { from?: unknown; to?: unknown },
  timezone: string,
  now = new Date(),
): OperationPeriod {
  const { from, to } = input;
  if (!validDay(from) || !validDay(to) || from > to)
    throw new ValidationException(
      'Informe um período válido: a data inicial deve ser anterior ou igual à final.',
    );
  if (to > civilDateKey(now, timezone))
    throw new ValidationException('O período não pode terminar no futuro.');
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (days > OPERATION_PERIOD_MAX_DAYS)
    throw new ValidationException(
      'Selecione até 31 dias corridos, contando as duas datas.',
    );
  return { from, to };
}

export function operationPeriodBounds(
  period: OperationPeriod,
  timezone: string,
) {
  const nextDay = new Date(Date.parse(period.to) + DAY_MS)
    .toISOString()
    .slice(0, 10);
  return {
    gte: instantFromCivilDate(period.from, timezone),
    lt: instantFromCivilDate(nextDay, timezone),
  };
}
