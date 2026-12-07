import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  isISO8601,
  IsInt,
  IsDefined,
  Equals,
  IsOptional,
  IsObject,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  IsNumber,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { IsUUIDv7 } from '../../validators';
import { CursorDto } from '../../dtos/foundation.dto';
import {
  COMPLIANCE_STATUSES,
  FREQUENCY_UNITS,
  PLAN_STATUSES,
  type FrequencyUnit,
} from './pmoc.domain';

import type {
  PmocCustomerRole,
  PmocEnvironment,
  PmocProcedureResults,
  PmocResponsibilityRecord,
  PmocTechnicalDocumentation,
} from './pmoc.read-models';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** `YYYY-MM-DD` — vigência e vencimento são **dias**, não instantes. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class PmocCoveragePageQueryDto extends CursorDto {
  @ApiPropertyOptional({
    description: 'Equipment name, identifier or serial number',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';
}

export class PmocTimelineQueryDto extends CursorDto {}

/**
 * O que o preview recebe.
 *
 * A vigência chega de duas formas, e só uma por vez: `coverageAmount` +
 * `coverageUnit` quando a tela pergunta *"vigência"* (que é duração), ou
 * `endsOn` quando quem chama já tem a data. A duração é a forma canônica do
 * wizard — deixar o usuário somar seis meses à mão é como nasce o sétimo
 * ciclo que ninguém contratou.
 */
export class PreviewPmocPlanDto {
  @ApiProperty()
  @IsUUIDv7()
  businessUnitId!: string;

  @ApiProperty()
  @IsUUIDv7()
  customerId!: string;

  @ApiProperty({ example: '2026-01-01' })
  @Matches(DATE_ONLY, { message: 'startsOn must be YYYY-MM-DD' })
  startsOn!: string;

  @ApiPropertyOptional({ example: '2026-06-30' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'endsOn must be YYYY-MM-DD' })
  endsOn?: string;

  @ApiPropertyOptional({ example: 6, description: 'Vigência, como duração.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(120)
  coverageAmount?: number;

  @ApiPropertyOptional({ enum: FREQUENCY_UNITS, default: 'MONTHS' })
  @IsOptional()
  @IsIn(FREQUENCY_UNITS)
  coverageUnit?: FrequencyUnit;

  @ApiProperty({ example: 1, description: 'Frequência de atendimento.' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(120)
  frequencyAmount!: number;

  @ApiProperty({ enum: FREQUENCY_UNITS })
  @IsIn(FREQUENCY_UNITS)
  frequencyUnit!: FrequencyUnit;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUIDv7({ each: true })
  assetIds?: string[];

  /**
   * As unidades que este plano declara.
   *
   * Unidade não é equipamento: `assetIds` são as máquinas sob contrato;
   * estas são as partes do sistema que recebem manutenção — condensadora,
   * evaporadora, dutos —, e é por elas que o relatório final descreve o
   * serviço. Cada uma traz o seu roteiro.
   */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUIDv7({ each: true })
  unitIds?: string[];
}

export class PmocCodeSuggestionQueryDto {
  @ApiProperty()
  @IsUUIDv7()
  customerId!: string;
}

const technicalMeasurement = ({ value }: { value: unknown }): unknown =>
  typeof value === 'number' && Number(value.toFixed(2)) !== value
    ? Number.NaN
    : value;

class PmocEnvironmentDto implements PmocEnvironment {
  /** Reenviado pelo cliente para manter a identidade; ver `withEnvironmentIds`. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  activity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  fixedOccupants?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  floatingOccupants?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(technicalMeasurement)
  @IsNumber(
    {},
    {
      message: 'Informe um valor numérico com até duas casas decimais.',
    },
  )
  @Min(0.01)
  areaM2?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(technicalMeasurement)
  @IsNumber(
    {},
    {
      message: 'Informe um valor numérico com até duas casas decimais.',
    },
  )
  @Min(0.01)
  thermalLoadBtuH?: number;
}

class PmocTechnicalDocumentationDto implements PmocTechnicalDocumentation {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(220)
  establishmentName?: string;

  @ApiPropertyOptional({ enum: ['OWNER', 'TENANT', 'REPRESENTATIVE'] })
  @IsOptional()
  @IsIn(['OWNER', 'TENANT', 'REPRESENTATIVE'])
  customerRole?: PmocCustomerRole;

  @ApiPropertyOptional({ type: [PmocEnvironmentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PmocEnvironmentDto)
  environments?: PmocEnvironment[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  emergencyProcedures?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  installationProjectReference?: string;
}

class PmocResponsibilityRecordDto implements PmocResponsibilityRecord {
  @ApiProperty({ enum: ['ART', 'TRT'] })
  @IsIn(['ART', 'TRT'])
  type!: PmocResponsibilityRecord['type'];

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  number!: string;
}

export class CreatePmocPlanDto {
  @ApiProperty()
  @IsUUIDv7()
  businessUnitId!: string;

  @ApiProperty()
  @IsUUIDv7()
  customerId!: string;

  /**
   * O código do plano.
   *
   * **Omitir é o caminho canônico**: o backend aloca o próximo da sequência do
   * cliente dentro da transação do create, e nenhuma corrida colide. Enviar um
   * código significa *"este é meu, não gere"* — e aí ele é validado como
   * customizado, respeitando a unicidade da organização.
   *
   * Continua aceito por retrocompatibilidade com quem já chamava este endpoint
   * mandando o código à mão.
   */
  @ApiPropertyOptional({ example: 'PMOC-CLINICA-SANTA-MARIA-001' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(60)
  code?: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(220)
  name!: string;

  @ApiProperty({ example: '2026-01-01' })
  @Matches(DATE_ONLY, { message: 'startsOn must be YYYY-MM-DD' })
  startsOn!: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'endsOn must be YYYY-MM-DD' })
  endsOn?: string;

  @ApiProperty({ example: 6 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(120)
  frequencyAmount!: number;

  @ApiProperty({ enum: FREQUENCY_UNITS })
  @IsIn(FREQUENCY_UNITS)
  frequencyUnit!: FrequencyUnit;

  /** Antecedência do aviso de vencimento. Ver `evaluateCompliance`. */
  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  dueSoonDays?: number;

  /**
   * Equipamentos que participam do plano.
   *
   * Opcional no contrato por retrocompatibilidade — quem já chamava este
   * endpoint sem equipamento continua funcionando, e adiciona depois por
   * `POST /pmoc/plans/:id/equipment`. O fluxo novo do produto sempre manda a
   * lista, e aí plano e coberturas nascem na mesma transação.
   */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUIDv7({ each: true })
  assetIds?: string[];

  /**
   * As unidades que este plano declara.
   *
   * Unidade não é equipamento: `assetIds` são as máquinas sob contrato;
   * estas são as partes do sistema que recebem manutenção — condensadora,
   * evaporadora, dutos —, e é por elas que o relatório final descreve o
   * serviço. Cada uma traz o seu roteiro.
   */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUIDv7({ each: true })
  unitIds?: string[];

  /**
   * Responsável técnico — **referência operacional**.
   *
   * É um membro da organização, não um registro profissional: o Orbit não
   * guarda CREA nem ART, e inventá-los aqui daria aparência de conformidade
   * regulatória a um campo que ninguém verifica. Esses dados existem no
   * formulário do artefato PMOC, preenchidos e assinados por quem responde
   * por eles.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  technicianUserId?: string;

  @ApiProperty({
    description: 'Responsável Técnico habilitado na unidade do PMOC',
  })
  @IsDefined({ message: 'Selecione o Responsável Técnico do PMOC.' })
  @IsUUIDv7()
  technicalResponsibleUserId!: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  serviceLocation?: Record<string, unknown>;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  scope?: Record<string, unknown>;

  @ApiPropertyOptional({ type: PmocTechnicalDocumentationDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PmocTechnicalDocumentationDto)
  technicalDocumentation?: PmocTechnicalDocumentation;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  serviceTypes?: string[];

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  procedure?: Record<string, unknown>;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  schedulingPaused?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  reviewRequired?: boolean;

  @ApiPropertyOptional({ type: PmocResponsibilityRecordDto, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PmocResponsibilityRecordDto)
  responsibilityRecord?: PmocResponsibilityRecord | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  notes?: string;
}

/**
 * Edição.
 *
 * **Sem `businessUnitId`, `customerId` e `code`**: mudar qualquer um deles
 * transformaria o plano em outro, com as execuções do anterior penduradas nele.
 * Quem errou cria outro plano; o histórico dos dois continua legível.
 */
export class UpdatePmocPlanDto extends PartialType(CreatePmocPlanDto) {
  override businessUnitId?: never;
  override customerId?: never;
  override code?: never;
}

export class TransitionPmocPlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AddPmocCoverageDto {
  @ApiProperty()
  @IsUUIDv7()
  assetId!: string;

  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'startsOn must be YYYY-MM-DD' })
  startsOn?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'endsOn must be YYYY-MM-DD' })
  endsOn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

/**
 * Conclusão de um ciclo.
 *
 * `performedAt` é **quando a manutenção aconteceu**, não quando alguém
 * registrou: a próxima é contada a partir dela, e usar o instante do registro
 * empurraria o calendário a cada atraso de digitação.
 */
export class CompletePmocExecutionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  performedAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  artifactExecutionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

/** Vínculo da evidência documental a um ciclo já existente. */
export class LinkPmocEvidenceDto {
  @ApiProperty()
  @IsUUIDv7()
  artifactExecutionId!: string;
}

export class CreatePmocOperationDto {
  @ApiPropertyOptional({ example: 'MAINTENANCE' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledStart?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledEnd?: Date;
}

export class StartPmocEquipmentExecutionDto {
  @ApiProperty()
  @IsUUIDv7()
  responsibleFieldTechnicianId!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUIDv7({ each: true })
  auxiliaryTechnicianIds?: string[];
}

export class UpdatePmocEquipmentScheduleDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  expectedVersion!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUIDv7()
  responsibleFieldTechnicianId?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUIDv7({ each: true })
  auxiliaryTechnicianIds?: string[];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledFor?: Date | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CancelPmocEquipmentScheduleDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  expectedVersion!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class SavePmocEquipmentWorkDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  expectedVersion!: string;

  @ApiPropertyOptional({ description: 'Registro legado do roteiro' })
  @IsOptional()
  @IsObject()
  answers?: Record<string, boolean>;

  @ApiPropertyOptional({
    description: 'Resultados confirmados por chave do roteiro',
  })
  @IsOptional()
  @IsObject()
  procedureResults?: PmocProcedureResults;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CompletePmocEquipmentExecutionDto {
  @ApiProperty({ description: 'Data e hora em que a manutenção aconteceu' })
  @IsDefined({
    message: 'Informe a data e a hora em que a manutenção foi realizada.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' &&
    /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    isISO8601(value, { strict: true, strictSeparator: true })
      ? new Date(value)
      : value,
  )
  @IsDate({ message: 'Informe uma data e hora válidas para a realização.' })
  performedAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  procedureResults?: PmocProcedureResults;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  expectedVersion?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class AddPmocEquipmentEvidenceDto {
  @ApiProperty()
  @IsUUIDv7()
  storageFileId!: string;

  @ApiPropertyOptional({
    enum: ['PHOTO', 'VIDEO', 'DOCUMENT'],
    default: 'PHOTO',
  })
  @IsOptional()
  @IsIn(['PHOTO', 'VIDEO', 'DOCUMENT'])
  kind?: 'PHOTO' | 'VIDEO' | 'DOCUMENT';

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  caption?: string;
}

export class GeneratePmocEquipmentArtifactDto {
  /**
   * Qual motor desenha. **Omitir é o caminho normal**: o produto escolhe, em
   * `defaultRendererFor`.
   *
   * O valor padrão era `'pdf.default'` e não havia como não enviá-lo: o campo
   * nascia preenchido, então o PMOC saía sempre no desenho genérico mesmo com o
   * compositor dedicado registrado ao lado.
   */
  @ApiPropertyOptional({ example: 'pdf.premium' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[a-z][a-z0-9._-]*$/)
  renderer?: string;
}

export class PmocPlanQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(220)
  search?: string;

  @ApiPropertyOptional({ enum: PLAN_STATUSES })
  @IsOptional()
  @IsIn(PLAN_STATUSES)
  status?: string;

  @ApiPropertyOptional({ enum: COMPLIANCE_STATUSES })
  @IsOptional()
  @IsIn(COMPLIANCE_STATUSES)
  compliance?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  customerId?: string;

  /** Planos que cobrem um equipamento específico. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  assetId?: string;

  /** Vencimento até esta data — "o que vence este mês". */
  @ApiPropertyOptional({ example: '2026-03-31' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'dueUntil must be YYYY-MM-DD' })
  dueUntil?: string;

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

export class PmocAnalyticsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;
}

export class PmocUpcomingQueryDto {
  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days = 30;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;
}

/* ------------------------------------------------------------------ */
/* Unidades                                                            */
/* ------------------------------------------------------------------ */

export class CreatePmocUnitDto {
  @ApiProperty({ example: 'CONDENSADORA' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  key!: string;

  @ApiProperty({ example: 'Unidade condensadora' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  /** O roteiro desta unidade. Pode vir depois. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  checklistTemplateId?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  sortOrder?: number;
}

export class UpdatePmocUnitDto extends PartialType(CreatePmocUnitDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/* ------------------------------------------------------------------ */
/* Assinatura pública do contrato                                     */
/* ------------------------------------------------------------------ */

/**
 * O que o contratante declara ao assinar.
 *
 * Nome é obrigatório porque é ele que sai no documento ao lado da assinatura — uma
 * imagem sem nome não identifica ninguém. Documento e e-mail são opcionais: nem todo
 * contratante é pessoa jurídica com CNPJ à mão, e travar o aceite nisso impediria a
 * assinatura de acontecer, que é o que o recurso existe para conseguir.
 */
export class SignPmocContractDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(180)
  signerName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  signerDocument?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(180)
  signerEmail?: string;

  /**
   * A assinatura em PNG, base64 — sem o prefixo `data:`.
   *
   * O limite de tamanho é o do corpo: 1MB no `main.ts`. Uma assinatura desenhada à
   * mão pesa alguns quilobytes, e o teto existe para o caso de alguém mandar uma
   * foto no lugar do traço.
   */
  @ApiProperty()
  @IsString()
  @MinLength(64)
  @MaxLength(700_000)
  signatureBase64!: string;

  /**
   * Prova de origem declarada pelo aparelho/navegador: identificador da
   * instalação e localização (ou o motivo de não haver). Conferida no
   * servidor; o que não passar é descartado.
   */
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  evidence?: Record<string, unknown>;
}

/**
 * A assinatura pela área do cliente.
 *
 * Sem e-mail: quem assina já está identificado pela sessão do portal. O aceite
 * é explícito — o app só envia depois de a pessoa marcar que leu e concorda.
 */
export class SignPortalPmocContractDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(180)
  signerName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  signerDocument?: string;

  @ApiProperty()
  @IsString()
  @MinLength(64)
  @MaxLength(700_000)
  signatureBase64!: string;

  @ApiProperty({ enum: [true] })
  @IsDefined()
  @Equals(true, {
    message: 'Confirme que leu o contrato e concorda com ele.',
  })
  accepted!: true;

  /**
   * Prova de origem declarada pelo aparelho/navegador: identificador da
   * instalação e localização (ou o motivo de não haver). Conferida no
   * servidor; o que não passar é descartado.
   */
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  evidence?: Record<string, unknown>;
}

export class ApprovePmocArtifactDto {
  @ApiProperty({ enum: [true] })
  @IsDefined()
  @Equals(true, {
    message: 'Confirme que revisou o relatório antes de aprovar.',
  })
  confirmed!: true;
}

/** O RT devolve o relatório em revisão, dizendo o que precisa ser corrigido. */
export class ReturnPmocArtifactDto {
  @ApiProperty({ minLength: 10, maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @MinLength(10, {
    message: 'Explique o que precisa ser corrigido (ao menos 10 caracteres).',
  })
  @MaxLength(1000)
  reason!: string;
}

/** Correção de um relatório devolvido: resultados do roteiro e observação. */
export class CorrectPmocReportDto {
  @ApiPropertyOptional({
    description: 'Resultados de todas as atividades do roteiro congelado',
  })
  @IsOptional()
  @IsObject()
  procedureResults?: PmocProcedureResults;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

/** Reenvio do relatório corrigido, com a resposta a quem devolveu. */
export class ResubmitPmocArtifactDto {
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'Diga ao responsável técnico o que foi corrigido.' })
  @MaxLength(1000)
  response!: string;
}

/**
 * Período do dossiê, em dias locais da unidade (AAAA-MM-DD, fim incluído).
 * A validação de datas é do serviço, para devolver o código público
 * `PMOC_DOSSIER_PERIOD_INVALID` em vez de um erro genérico de formulário.
 */
export class RequestPmocDossierDto {
  @ApiProperty({ example: '2026-01-01' })
  @IsString()
  @MaxLength(10)
  from!: string;

  @ApiProperty({ example: '2026-12-31' })
  @IsString()
  @MaxLength(10)
  to!: string;
}
