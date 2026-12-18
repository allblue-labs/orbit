import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  PAYMENT_METHODS,
  PROPOSAL_ITEM_KINDS,
  PROPOSAL_KINDS,
  type PaymentMethod,
  type ProposalItemKind,
  type ProposalKind,
} from './connect-proposal.contracts';

/** Decimal como texto ("123.45") ou número; o motor confere precisão e faixa. */
const DECIMAL = /^-?\d{1,9}(\.\d{1,6})?$/;
const decimalMessage = 'Use número decimal com ponto (ex.: 150.00).';

export const PROPOSAL_STATUSES = [
  'DRAFT',
  'SENT',
  'VIEWED',
  'SUPERSEDED',
  'WITHDRAWN',
  'EXPIRED',
  'DECLINED',
  'ACCEPTED',
] as const;

export const PROPOSAL_DECLINE_REASONS = [
  'PRICE',
  'TIMING',
  'SCOPE',
  'CHOSE_ANOTHER',
  'GAVE_UP',
  'OTHER',
] as const;

export const CONTRACT_CANCEL_REASONS = [
  'CUSTOMER_REQUEST',
  'COMPANY_UNAVAILABLE',
  'SCOPE_CHANGED',
  'OTHER',
] as const;

/* ------------------------------------------------------------------ */
/* Entrada                                                             */
/* ------------------------------------------------------------------ */

export class ConnectProposalItemDto {
  @ApiProperty({ enum: PROPOSAL_ITEM_KINDS })
  @IsIn(PROPOSAL_ITEM_KINDS as readonly string[])
  kind!: ProposalItemKind;

  @ApiProperty({ maxLength: 240 })
  @IsString()
  @MaxLength(240)
  description!: string;

  @ApiPropertyOptional({ maxLength: 12, example: 'UN' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  unit?: string;

  @ApiProperty({ example: '1.000', description: 'Até 3 casas decimais.' })
  @Matches(DECIMAL, { message: decimalMessage })
  quantity!: string;

  @ApiProperty({ example: '150.00', description: 'Em BRL, até 2 casas.' })
  @Matches(DECIMAL, { message: decimalMessage })
  unitPrice!: string;

  @ApiPropertyOptional({ example: '0.00' })
  @IsOptional()
  @Matches(DECIMAL, { message: decimalMessage })
  discount?: string;
}

/**
 * Conteúdo de um rascunho. Todos os campos são aceitos parciais; o envio
 * exige o conjunto completo (o motor diz o que falta).
 */
export class ConnectProposalDraftDto {
  @ApiProperty({ enum: PROPOSAL_KINDS })
  @IsIn(PROPOSAL_KINDS as readonly string[])
  kind!: ProposalKind;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  title!: string;

  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  summary?: string | null;

  @ApiProperty({ type: [ConnectProposalItemDto] })
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => ConnectProposalItemDto)
  items!: ConnectProposalItemDto[];

  @ApiPropertyOptional({ example: '0.00', nullable: true })
  @IsOptional()
  @Matches(DECIMAL, { message: decimalMessage })
  discount?: string | null;

  @ApiPropertyOptional({ maxLength: 160, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  discountReason?: string | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  paymentTerms?: string | null;

  @ApiPropertyOptional({ enum: PAYMENT_METHODS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsIn(PAYMENT_METHODS as readonly string[], { each: true })
  paymentMethods?: PaymentMethod[];

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 24 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  maxInstallments?: number | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString()
  validUntil?: string | null;

  @ApiPropertyOptional({ format: 'date', nullable: true })
  @IsOptional()
  @IsDateString()
  earliestStartDate?: string | null;

  @ApiPropertyOptional({ maxLength: 240, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  availabilityNote?: string | null;

  @ApiPropertyOptional({ maxLength: 80, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  estimatedDuration?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(36500)
  warrantyDays?: number | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  warrantyTerms?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  materialsIncluded?: boolean;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  materialsNote?: string | null;

  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;

  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  limitations?: string | null;
}

export class CreateConnectProposalDto {
  @ApiPropertyOptional({
    description:
      'Copia a versão mais recente como ponto de partida (nova versão). Sem conteúdo, nasce em branco do tipo pedido.',
  })
  @IsOptional()
  @IsBoolean()
  fromLatest?: boolean;

  @ApiPropertyOptional({ type: ConnectProposalDraftDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectProposalDraftDto)
  content?: ConnectProposalDraftDto;
}

export class UpdateConnectProposalDto {
  @ApiProperty({ description: 'Versão da linha lida (concorrência).' })
  @IsInt()
  @Min(1)
  expectedRowVersion!: number;

  @ApiProperty({ type: ConnectProposalDraftDto })
  @ValidateNested()
  @Type(() => ConnectProposalDraftDto)
  content!: ConnectProposalDraftDto;
}

export class PreviewConnectProposalDto extends ConnectProposalDraftDto {}

export class WithdrawConnectProposalDto {
  @ApiPropertyOptional({ maxLength: 240 })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

export class DeclineConnectProposalDto {
  @ApiProperty({ enum: PROPOSAL_DECLINE_REASONS })
  @IsIn(PROPOSAL_DECLINE_REASONS as readonly string[])
  reason!: (typeof PROPOSAL_DECLINE_REASONS)[number];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RequestProposalAdjustmentDto {
  @ApiProperty({
    maxLength: 2000,
    description: 'Mensagem enviada na conversa, ligada à versão.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body!: string;
}

export class ConnectContactAddressDto {
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) street!: string;
  @ApiProperty({ maxLength: 20 }) @IsString() @MaxLength(20) number!: string;
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  complement?: string;
  @ApiProperty({ maxLength: 80 })
  @IsString()
  @MaxLength(80)
  district!: string;
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) city!: string;
  @ApiProperty({ example: 'SP' })
  @Matches(/^[A-Za-z]{2}$/)
  state!: string;
  @ApiProperty({ example: '01310-100' })
  @Matches(/^\d{5}-?\d{3}$/)
  postalCode!: string;
}

export class AcceptConnectProposalDto {
  @ApiProperty({
    description:
      'Hash do conteúdo que a pessoa viu. Se a versão mudou, o aceite é recusado.',
  })
  @Matches(/^[a-f0-9]{64}$/)
  contentHash!: string;

  @ApiProperty({
    description:
      'Confirmação explícita de proposta, empresa, valor e condições.',
  })
  @IsBoolean()
  confirmed!: boolean;

  @ApiProperty({
    description:
      'Autorização de liberar nome, telefone e endereço à empresa contratada.',
  })
  @IsBoolean()
  shareContact!: boolean;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;

  @ApiProperty({ example: '+5511999990000' })
  @Matches(/^\+?[0-9 ()-]{10,20}$/)
  phone!: string;

  @ApiProperty({ type: ConnectContactAddressDto })
  @IsObject()
  @ValidateNested()
  @Type(() => ConnectContactAddressDto)
  address!: ConnectContactAddressDto;

  @ApiPropertyOptional({
    description:
      'E-mail de contato (padrão: o e-mail verificado da conta Party).',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;
}

export class UpdateConnectContractDto {
  @ApiProperty({ enum: ['SCHEDULE', 'COMPLETE', 'CANCEL'] })
  @IsIn(['SCHEDULE', 'COMPLETE', 'CANCEL'])
  action!: 'SCHEDULE' | 'COMPLETE' | 'CANCEL';

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  scheduledFor?: string;

  @ApiPropertyOptional({ enum: CONTRACT_CANCEL_REASONS })
  @IsOptional()
  @IsIn(CONTRACT_CANCEL_REASONS as readonly string[])
  reason?: (typeof CONTRACT_CANCEL_REASONS)[number];
}

export class ConvertConnectContractDto {
  @ApiPropertyOptional({
    description:
      'Também cria a ordem de serviço a partir do orçamento aprovado no ERP.',
  })
  @IsOptional()
  @IsBoolean()
  createOperation?: boolean;

  @ApiPropertyOptional({
    description:
      'Reaproveitar um cliente já cadastrado (senão, procura ou cria).',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

/* ------------------------------------------------------------------ */
/* Saída                                                               */
/* ------------------------------------------------------------------ */

export class ConnectProposalItemReadModel {
  @ApiProperty() position!: number;
  @ApiProperty({ enum: PROPOSAL_ITEM_KINDS }) kind!: string;
  @ApiProperty() description!: string;
  @ApiProperty() unit!: string;
  @ApiProperty({ example: '1.000' }) quantity!: string;
  @ApiProperty({ example: '150.00' }) unitPrice!: string;
  @ApiProperty({ example: '0.00' }) discount!: string;
  @ApiProperty({ example: '150.00' }) total!: string;
}

export class ConnectProposalEventReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['PARTY', 'COMPANY', 'SYSTEM'] }) actorSide!: string;
  @ApiProperty() action!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  fromStatus!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  toStatus!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  reason!: string | null;
  @ApiProperty() label!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ConnectProposalIssueReadModel {
  @ApiProperty() field!: string;
  @ApiProperty() code!: string;
  @ApiProperty() message!: string;
}

export class ConnectProposalTotalsReadModel {
  @ApiProperty({ example: '400.00' }) subtotal!: string;
  @ApiProperty({ example: '35.00' }) feesTotal!: string;
  @ApiProperty({ example: '0.00' }) discount!: string;
  @ApiProperty({ example: '435.00' }) total!: string;
}

export class ConnectProposalReadModel {
  @ApiProperty() contractVersion!: number;
  @ApiProperty() id!: string;
  @ApiProperty() opportunityId!: string;
  @ApiProperty() requestId!: string;
  @ApiProperty() requestCode!: string;
  @ApiProperty() serviceCode!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  companyLabel!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  companySlug!: string | null;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: PROPOSAL_KINDS }) kind!: string;
  @ApiProperty({ enum: PROPOSAL_STATUSES }) status!: string;
  @ApiProperty() statusLabel!: string;
  @ApiProperty({ description: 'Versão vigente da empresa para o pedido.' })
  current!: boolean;
  @ApiProperty() acceptable!: boolean;
  @ApiProperty() title!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  summary!: string | null;
  @ApiProperty({ example: 'BRL' }) currency!: string;
  @ApiProperty({ type: ConnectProposalTotalsReadModel })
  totals!: ConnectProposalTotalsReadModel;
  @ApiPropertyOptional({ nullable: true, type: String })
  discountReason!: string | null;
  @ApiProperty({ type: [ConnectProposalItemReadModel] })
  items!: ConnectProposalItemReadModel[];
  @ApiPropertyOptional({ nullable: true, type: String })
  paymentTerms!: string | null;
  @ApiProperty({ enum: PAYMENT_METHODS, isArray: true })
  paymentMethods!: string[];
  @ApiPropertyOptional({ nullable: true, type: Number })
  maxInstallments!: number | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  validUntil!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date', type: String })
  earliestStartDate!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  availabilityNote!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  estimatedDuration!: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number })
  warrantyDays!: number | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  warrantyTerms!: string | null;
  @ApiProperty() materialsIncluded!: boolean;
  @ApiPropertyOptional({ nullable: true, type: String })
  materialsNote!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  notes!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  limitations!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Hash do conteúdo enviado; o aceite confere contra ele.',
  })
  contentHash!: string | null;
  @ApiProperty({ description: 'HUMAN (hoje) ou AGENT (contrato futuro).' })
  source!: string;
  @ApiProperty() policyVersion!: string;
  @ApiProperty() engineVersion!: string;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  sentAt!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  viewedAt!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  decidedAt!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  declineReason!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  withdrawReason!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  adjustmentRequestedAt!: string | null;
  @ApiProperty() rowVersion!: number;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiPropertyOptional({
    type: [ConnectProposalEventReadModel],
    description: 'Histórico (só no detalhe).',
  })
  events?: ConnectProposalEventReadModel[];
  @ApiPropertyOptional({
    type: [ConnectProposalIssueReadModel],
    description: 'Pendências para enviar (só rascunho, só empresa).',
  })
  sendIssues?: ConnectProposalIssueReadModel[];
}

export class ConnectProposalListReadModel {
  @ApiProperty({ type: [ConnectProposalReadModel] })
  items!: ConnectProposalReadModel[];
}

export class ConnectProposalPreviewReadModel {
  @ApiProperty() valid!: boolean;
  @ApiProperty() sendable!: boolean;
  @ApiProperty({ type: [ConnectProposalIssueReadModel] })
  issues!: ConnectProposalIssueReadModel[];
  @ApiProperty({ type: [ConnectProposalIssueReadModel] })
  sendIssues!: ConnectProposalIssueReadModel[];
  @ApiProperty({ type: ConnectProposalTotalsReadModel })
  totals!: ConnectProposalTotalsReadModel;
  @ApiProperty({ type: [ConnectProposalItemReadModel] })
  items!: ConnectProposalItemReadModel[];
  @ApiProperty() policyVersion!: string;
  @ApiProperty() engineVersion!: string;
}

export class ConnectContractContactReadModel {
  @ApiPropertyOptional({ nullable: true, type: String })
  fullName!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  email!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  phone!: string | null;
  @ApiPropertyOptional({ nullable: true, type: Object })
  address!: Record<string, unknown> | null;
  @ApiProperty() redacted!: boolean;
}

export class ConnectContractEventReadModel {
  @ApiProperty() id!: string;
  @ApiProperty() actorSide!: string;
  @ApiProperty() action!: string;
  @ApiProperty() label!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  reason!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ConnectErpLinkReadModel {
  @ApiProperty({ enum: ['IN_PROGRESS', 'DONE'] }) status!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  customerId!: string | null;
  @ApiProperty() customerReused!: boolean;
  @ApiPropertyOptional({ nullable: true, type: String })
  quoteId!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  operationId!: string | null;
}

export class ConnectContractReadModel {
  @ApiProperty() contractVersion!: number;
  @ApiProperty() id!: string;
  @ApiProperty() requestId!: string;
  @ApiProperty() opportunityId!: string;
  @ApiProperty() proposalId!: string;
  @ApiProperty() requestCode!: string;
  @ApiProperty() serviceCode!: string;
  @ApiProperty() proposalTitle!: string;
  @ApiProperty() proposalKind!: string;
  @ApiProperty() proposalVersion!: number;
  @ApiPropertyOptional({ nullable: true, type: String })
  companyLabel!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  companySlug!: string | null;
  @ApiProperty({ enum: ['ACTIVE', 'COMPLETED', 'CANCELLED'] })
  status!: string;
  @ApiProperty({
    enum: ['CONTRACTED', 'SCHEDULED', 'IN_SERVICE', 'COMPLETED', 'CANCELLED'],
  })
  stage!: string;
  @ApiProperty() stageLabel!: string;
  @ApiProperty({ example: '435.00' }) total!: string;
  @ApiProperty({ example: 'BRL' }) currency!: string;
  @ApiProperty({ format: 'date-time' }) acceptedAt!: string;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  scheduledFor!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  completedAt!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time', type: String })
  cancelledAt!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  cancelReason!: string | null;
  @ApiProperty() rowVersion!: number;
  @ApiPropertyOptional({
    type: ConnectContractContactReadModel,
    nullable: true,
    description:
      'Empresa: contato liberado pela contratação. Consumidor: o que ele autorizou.',
  })
  contact!: ConnectContractContactReadModel | null;
  @ApiProperty({ type: [ConnectContractEventReadModel] })
  events!: ConnectContractEventReadModel[];
  @ApiPropertyOptional({ type: ConnectErpLinkReadModel, nullable: true })
  erp?: ConnectErpLinkReadModel | null;
}

export class ConnectContractListReadModel {
  @ApiProperty({ type: [ConnectContractReadModel] })
  items!: ConnectContractReadModel[];
}

export class ConnectAcceptResultReadModel {
  @ApiProperty() replayed!: boolean;
  @ApiProperty({ type: ConnectContractReadModel })
  contract!: ConnectContractReadModel;
}
