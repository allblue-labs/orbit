import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { OperationKind } from '../../contracts';
import { IsUUIDv7 } from '../../validators';

export const ChecklistItemType = {
  BOOLEAN: 'BOOLEAN',
  TEXT: 'TEXT',
  NUMBER: 'NUMBER',
  SELECT: 'SELECT',
  PHOTO: 'PHOTO',
  SIGNATURE: 'SIGNATURE',
} as const;
/**
 * Os tipos que um roteiro pode **ter**. Foto não está aqui: é evidência, e
 * evidência tem etapa própria no atendimento. `PHOTO` continua em
 * [ChecklistItemType] só para ler checklists antigos, já concluídos.
 */
export const AUTHORABLE_CHECKLIST_ITEM_TYPES = Object.values(
  ChecklistItemType,
).filter((type) => type !== ChecklistItemType.PHOTO);

export const ChecklistExecutionStatus = {
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ChecklistItemDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(220)
  label!: string;

  @IsIn(AUTHORABLE_CHECKLIST_ITEM_TYPES, {
    message:
      'Fotos são registradas na etapa de evidências do atendimento, não no checklist.',
  })
  type!: (typeof ChecklistItemType)[keyof typeof ChecklistItemType];

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  options?: string[];

  @IsOptional()
  @IsObject()
  validation?: Record<string, unknown>;
}

export class CreateChecklistTemplateDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  key!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(180)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  /**
   * Tipo de atendimento de referência para organizar o catálogo.
   * A seleção inicial na operação depende de isGeneral e pode ser removida.
   */
  @ApiPropertyOptional({ enum: Object.values(OperationKind) })
  @IsOptional()
  @IsIn(Object.values(OperationKind))
  operationKind?: OperationKind | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isGeneral?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  items!: ChecklistItemDto[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateChecklistTemplateDto extends PartialType(
  CreateChecklistTemplateDto,
) {}

export class ChecklistTemplateQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }): unknown =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  latestOnly?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  search?: string;

  /** Só os modelos deste tipo de atendimento. */
  @IsOptional()
  @IsIn(Object.values(OperationKind))
  operationKind?: OperationKind;

  @IsOptional()
  @Transform(({ value }) => value === 'true')
  @IsBoolean()
  isActive?: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class StartChecklistExecutionDto {
  @ApiProperty()
  @IsUUIDv7()
  templateId!: string;

  /**
   * De qual serviço da OS é o checklist. Omitido, o primário — como sempre
   * foi. `SECONDARY` exige que a OS tenha serviço secundário.
   */
  @ApiPropertyOptional({ enum: ['PRIMARY', 'SECONDARY'] })
  @IsOptional()
  @IsIn(['PRIMARY', 'SECONDARY'])
  serviceSlot?: 'PRIMARY' | 'SECONDARY';

  /**
   * Itens além dos do modelo, só para esta execução.
   *
   * O modelo é do **dono da organização** e não muda porque um atendimento
   * pediu uma verificação a mais: os extras entram no snapshot desta
   * execução, ao lado dos herdados, e o modelo segue intacto para o próximo.
   */
  @ApiPropertyOptional({ type: [ChecklistItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  additionalItems?: ChecklistItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class SaveChecklistAnswersDto {
  @IsObject()
  answers!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class ChecklistExecutionQueryDto {
  @IsOptional()
  @IsUUIDv7()
  operationId?: string;

  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;

  @IsOptional()
  @IsIn(Object.values(ChecklistExecutionStatus))
  status?: (typeof ChecklistExecutionStatus)[keyof typeof ChecklistExecutionStatus];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
