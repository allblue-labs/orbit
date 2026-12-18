import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TkKind } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsString,
  IsInt,
  Max,
  Min,
  MaxLength,
  Matches,
  ValidateIf,
} from 'class-validator';
const optional = () => ValidateIf((_, v: unknown) => v !== undefined);
export class QueryDto {
  @ApiProperty() @Matches(/\S/) @MaxLength(256) query!: string;
  @ApiPropertyOptional({ enum: TkKind })
  @optional()
  @IsEnum(TkKind)
  kind?: TkKind;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(300)
  manufacturer?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(300)
  model?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(300)
  variant?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(300)
  market?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(300)
  firmware?: string;
  @ApiPropertyOptional()
  @optional()
  @IsIn(['HVAC', 'COMMERCIAL', 'INDUSTRIAL'])
  segment?: string;
  @ApiPropertyOptional() @optional() @IsIn(['pt', 'en']) language?: 'pt' | 'en';
  @ApiPropertyOptional({
    description:
      'Opt-in: codificar consulta técnica localmente; não enviar dados pessoais.',
  })
  @optional()
  @IsBoolean()
  semantic?: boolean;
  @ApiPropertyOptional() @optional() @IsInt() @Min(1) @Max(20) limit?: number;
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @MaxLength(150)
  cursor?: string;
}
export type Channel = 'exact' | 'structured' | 'fts' | 'trigram' | 'semantic';
export type Hit = { id: string; channels: Channel[]; score: number };
export type Ranking = { hits: Hit[]; degraded: boolean };
export const fold = (s: string) => s.normalize('NFC').trim().toLowerCase();
export function literal(q: QueryDto) {
  const s = fold(q.query);
  return (
    s.length < 4 ||
    /\d|[.*#_/+:-]/u.test(s) ||
    [
      'ERROR_CODE',
      'MODEL',
      'VARIANT',
      'COMPONENT',
      'COMPRESSOR',
      'UNIVERSAL_CONTROL',
      'ALIAS',
    ].includes(q.kind ?? '')
  );
}
export function fuse(lists: Partial<Record<Channel, string[]>>): Hit[] {
  const map = new Map<string, Hit>();
  for (const channel of Object.keys(lists) as Channel[]) {
    lists[channel]!.forEach((id, i) => {
      const item: Hit = map.get(id) ?? { id, channels: [], score: 0 };
      item.channels.push(channel);
      item.score += 1 / (61 + i);
      map.set(id, item);
    });
  }
  return [...map.values()]
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 50);
}
export function resolveState(
  hits: Hit[],
  rows: {
    manufacturer: string | null;
    market: string;
    model: string | null;
    variant: string | null;
    firmware: string | null;
    kind: string;
    conditions: string;
  }[],
  q: QueryDto,
) {
  const missing: string[] = [];
  if (!hits.length || !rows.length) return { state: 'ABSTAIN', missing };
  if (!hits[0]?.channels.includes('exact'))
    return { state: 'NEEDS_INPUT', missing: ['identifier'] };
  for (const key of [
    'manufacturer',
    'market',
    'model',
    'variant',
    'firmware',
    'kind',
  ] as const) {
    const values = new Set(rows.map((r) => r[key]));
    if (
      !q[key] &&
      (values.size > 1 ||
        (key === 'market' && rows.some((r) => r.market !== 'GLOBAL')) ||
        (key === 'firmware' && rows.some((r) => r.firmware)) ||
        (key === 'manufacturer' &&
          rows.some((r) => r.manufacturer && r.kind !== 'MANUFACTURER')) ||
        (key === 'model' && rows.some((r) => r.kind === 'ERROR_CODE')))
    )
      missing.push(key);
  }
  if (rows.some((r) => r.kind === 'ALIAS')) missing.push('canonicalIdentifier');
  if (missing.length) return { state: 'NEEDS_INPUT', missing };
  if (hits.length > 1) return { state: 'CONFLICT', missing };
  return { state: 'RESOLVED', missing };
}
