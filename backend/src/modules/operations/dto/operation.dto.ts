import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  OmitType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  OperationKind,
  OperationPriority,
  OperationStatus,
} from '../../../contracts';
import { IsUUIDv7 } from '../../../validators';
import { StartChecklistExecutionDto } from '../checklist.dto';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class OperationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(220)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  assetId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  assignedUserId?: string;

  /**
   * Só o que está atribuído e esperando autorização.
   *
   * É a fila da aba Autorização. Vem como filtro do contrato, e não como recorte de
   * página, para a contagem ser a da organização e não a dos vinte que couberam.
   */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' || value === true ? true : undefined,
  )
  @IsBoolean()
  pendingAuthorization?: boolean;

  @ApiPropertyOptional({ enum: Object.values(OperationKind) })
  @IsOptional()
  @IsIn(Object.values(OperationKind))
  kind?: OperationKind;

  @ApiPropertyOptional({ enum: Object.values(OperationStatus) })
  @IsOptional()
  @IsIn(Object.values(OperationStatus))
  status?: OperationStatus;

  @ApiPropertyOptional({ enum: Object.values(OperationPriority) })
  @IsOptional()
  @IsIn(Object.values(OperationPriority))
  priority?: OperationPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledFrom?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledTo?: Date;

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

/** De qual serviço da OS é o item. */
export const OPERATION_SERVICE_SLOTS = ['PRIMARY', 'SECONDARY'] as const;
export type OperationServiceSlot = (typeof OPERATION_SERVICE_SLOTS)[number];

/**
 * Um item de serviço da OS.
 *
 * Do catálogo (`catalogItemId`): descrição e unidade vêm do cadastro, e o
 * preço também quando `unitPrice` não vem. Avulso (sem `catalogItemId`):
 * descrição e preço são obrigatórios.
 */
export class OperationServiceItemDto {
  @ApiProperty({ enum: OPERATION_SERVICE_SLOTS })
  @IsIn(OPERATION_SERVICE_SLOTS)
  slot!: OperationServiceSlot;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  catalogItemId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiProperty({ minimum: 0.001, maximum: 99999999999 })
  @IsNumber({ maxDecimalPlaces: 3, allowNaN: false, allowInfinity: false })
  @Min(0.001)
  @Max(99999999999)
  quantity!: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 999999999999.99 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(999999999999.99)
  unitPrice?: number;
}

export class CreateOperationDto {
  /**
   * Os itens dos serviços da OS. Com itens, o valor da OS é a soma deles e
   * `manualAmount` é ignorado. Numa edição, a lista enviada substitui a atual;
   * `[]` remove todos.
   */
  @ApiPropertyOptional({ type: [OperationServiceItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => OperationServiceItemDto)
  serviceItems?: OperationServiceItemDto[];
  @ApiPropertyOptional({ type: [StartChecklistExecutionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  /* O mesmo modelo pode servir aos dois serviços; no mesmo serviço, uma vez. */
  @ArrayUnique(
    (item: StartChecklistExecutionDto) =>
      `${item.serviceSlot ?? 'PRIMARY'}:${item.templateId}`,
  )
  @ValidateNested({ each: true })
  @Type(() => StartChecklistExecutionDto)
  checklists?: StartChecklistExecutionDto[];

  /** Explicit manual value; null restores the linked quote as the source. */
  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 999999999999.99 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(999999999999.99)
  manualAmount?: number | null;

  @ApiProperty()
  @IsUUIDv7()
  businessUnitId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  customerId?: string;

  /**
   * Os equipamentos atendidos.
   *
   * Era `assetId`, um só. Um atendimento em campo raramente toca um
   * equipamento: o técnico vai ao endereço e atende os aparelhos que estão lá,
   * e uma ordem por aparelho multiplicava o trabalho administrativo sem
   * descrever melhor o serviço.
   */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUIDv7({ each: true })
  assetIds?: string[];

  /** Para onde o técnico vai — um endereço cadastrado do cliente. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  customerAddressId?: string;

  /** O ponto exato dentro do endereço. Opcional: nem todo lugar tem setor. */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  sector?: string;

  /**
   * O técnico em campo pode ver quanto este atendimento vale?
   *
   * `false` por omissão, e a omissão é deliberada: o valor combinado com o cliente
   * não é informação que todo técnico precise ter na mão dentro da casa dele. Ligar
   * é um ato consciente, por atendimento.
   *
   * Este campo governa apenas a visibilidade. O número é o valor manual,
   * quando informado, ou o total do orçamento vinculado.
   */
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  amountVisibleInField?: boolean;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  code!: string;

  @ApiProperty({ enum: Object.values(OperationKind) })
  @IsIn(Object.values(OperationKind))
  kind!: OperationKind;

  /**
   * O serviço secundário da mesma OS — "Desinstalação" aqui, "Instalação"
   * ali. Opcional e no máximo um. `null` numa edição remove o secundário
   * inteiro (tipo, endereço e setor).
   */
  @ApiPropertyOptional({ enum: Object.values(OperationKind), nullable: true })
  @IsOptional()
  @IsIn(Object.values(OperationKind))
  secondaryKind?: OperationKind | null;

  /** O endereço do serviço secundário — do mesmo cliente da OS. */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUIDv7()
  secondaryCustomerAddressId?: string | null;

  /** O ponto exato dentro do endereço do serviço secundário. */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  secondarySector?: string | null;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(220)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: Object.values(OperationPriority) })
  @IsOptional()
  @IsIn(Object.values(OperationPriority))
  priority?: OperationPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledStart?: Date | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledEnd?: Date | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  location?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  responsibleFieldTechnicianId?: string;

  @ApiPropertyOptional({ type: [String], description: 'auxiliares técnico' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUIDv7({ each: true })
  auxiliaryTechnicianIds?: string[];
}

export class UpdateOperationDto extends PartialType(
  OmitType(CreateOperationDto, ['checklists'] as const),
) {}

/**
 * Autorizar várias atribuições de uma vez.
 *
 * ## Por que ids, e não "todas do técnico X"
 *
 * Porque o dono autoriza o que ele **viu**. Um comando que dissesse "todas do
 * Eduardo" resolveria o conjunto no servidor, no instante da chamada — e uma
 * operação criada entre a tela carregar e o botão ser clicado entraria na
 * autorização sem ninguém ter olhado para ela. Autorização é liberação de trabalho
 * para o campo; o conjunto precisa ser o da tela.
 *
 * Quem decide o agrupamento é o cliente: todas de um técnico, todas de um dia, ou
 * uma só. Para o servidor é a mesma operação em lote.
 */
export class AuthorizeOperationsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUIDv7({ each: true })
  operationIds!: string[];
}

export class ChangeOperationStatusDto {
  @ApiProperty({ enum: Object.values(OperationStatus) })
  @IsIn(Object.values(OperationStatus))
  status!: OperationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AssignOperationUserDto {
  @ApiProperty()
  @IsUUIDv7()
  userId!: string;
}

export class ReplaceResponsibleFieldTechnicianDto {
  @ApiProperty()
  @IsUUIDv7()
  userId!: string;
}

export class AddAuxiliaryTechnicianDto extends ReplaceResponsibleFieldTechnicianDto {}
