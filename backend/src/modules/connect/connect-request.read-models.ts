import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DECLINE_REASONS,
  RECIPIENT_STATUSES,
  REQUEST_MODES,
  REQUEST_STATUSES,
  SITE_SOURCES,
} from './connect-request.dto';

export class ConnectCodeLabelReadModel {
  @ApiProperty() code!: string;
  @ApiProperty() label!: string;
}

export class ConnectRequestDetailLineReadModel {
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ description: 'Valor já em texto, pronto para exibir.' })
  value!: string;
}

export class ConnectRequestTargetReadModel {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
}

export class ConnectRequestSiteReadModel {
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
  @ApiProperty({ enum: SITE_SOURCES }) source!: string;
  @ApiPropertyOptional({ nullable: true, type: Number })
  accuracyM!: number | null;
}

export class ConnectRequestAttachmentReadModel {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() position!: number;
  @ApiProperty() byteSize!: number;
  @ApiProperty({ example: 'image/webp' }) mimeType!: string;
  @ApiProperty({
    description:
      'Caminho da API (com a mesma credencial) para baixar o conteúdo. Nunca uma URL pública.',
  })
  contentPath!: string;
}

export class ConnectRequestHistoryReadModel {
  @ApiProperty() action!: string;
  @ApiProperty({ description: 'Frase pronta para exibir.' }) label!: string;
  @ApiProperty({ enum: ['CONSUMER', 'COMPANY', 'SYSTEM'] }) actor!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  reason!: string | null;
  @ApiProperty() at!: Date;
}

export class ConnectRequestRecipientReadModel {
  @ApiProperty({ enum: RECIPIENT_STATUSES }) status!: string;
  @ApiProperty() statusLabel!: string;
  @ApiPropertyOptional({ type: ConnectRequestTargetReadModel, nullable: true })
  company!: ConnectRequestTargetReadModel | null;
  @ApiProperty() respondBy!: Date;
  @ApiPropertyOptional({ nullable: true, type: Date })
  viewedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  acknowledgedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  declinedAt!: Date | null;
  @ApiPropertyOptional({ enum: DECLINE_REASONS, nullable: true })
  declineReason!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  declineNote!: string | null;
}

/** Visão do consumidor titular. */
export class ConnectRequestReadModel {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'CN-2026-000123' }) code!: string;
  @ApiProperty({ enum: REQUEST_MODES }) mode!: string;
  @ApiProperty({ enum: REQUEST_STATUSES }) status!: string;
  @ApiProperty() statusLabel!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  closeReason!: string | null;
  @ApiProperty({
    enum: ['NOT_SENT', 'DELIVERED', 'AWAITING_DISTRIBUTION', 'ENDED'],
    description:
      'Se alguma empresa foi de fato notificada. REGIONAL sem distribuição = AWAITING_DISTRIBUTION, nunca DELIVERED.',
  })
  delivery!: string;
  @ApiProperty({
    description:
      'CN-05: há contratação ativa. A solicitação segue SUBMITTED (o estado do CN-03 não muda); `statusLabel` passa a "Contratada".',
  })
  contracted!: boolean;
  @ApiProperty() version!: number;
  @ApiPropertyOptional({ type: ConnectRequestTargetReadModel, nullable: true })
  target!: ConnectRequestTargetReadModel | null;
  @ApiProperty({ type: ConnectCodeLabelReadModel })
  service!: ConnectCodeLabelReadModel;
  @ApiPropertyOptional({ type: ConnectCodeLabelReadModel, nullable: true })
  equipment!: ConnectCodeLabelReadModel | null;
  @ApiPropertyOptional({ nullable: true, type: Number })
  equipmentCount!: number | null;
  @ApiProperty() description!: string;
  @ApiProperty({ type: 'object', additionalProperties: true })
  details!: Record<string, unknown>;
  @ApiProperty({ type: [ConnectRequestDetailLineReadModel] })
  detailLines!: ConnectRequestDetailLineReadModel[];
  @ApiPropertyOptional({ nullable: true, type: String })
  localityLabel!: string | null;
  @ApiPropertyOptional({ type: ConnectRequestSiteReadModel, nullable: true })
  site!: ConnectRequestSiteReadModel | null;
  @ApiProperty({ type: [ConnectRequestAttachmentReadModel] })
  attachments!: ConnectRequestAttachmentReadModel[];
  @ApiProperty({ type: [ConnectRequestRecipientReadModel] })
  recipients!: ConnectRequestRecipientReadModel[];
  @ApiPropertyOptional({ type: [ConnectRequestHistoryReadModel] })
  history?: ConnectRequestHistoryReadModel[];
  @ApiProperty({ type: [String], enum: ['EDIT', 'SUBMIT', 'CANCEL'] })
  allowedActions!: string[];
  @ApiPropertyOptional({ nullable: true, type: Date })
  submittedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  expiresAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class ConnectRequestPageReadModel {
  @ApiProperty({ type: [ConnectRequestReadModel] })
  items!: ConnectRequestReadModel[];
  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor!: string | null;
}

export class ConnectApproxLocationReadModel {
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
  @ApiProperty({
    example: 1100,
    description: 'Lado aproximado da célula (m).',
  })
  precisionM!: number;
}

export class ConnectOpportunityRequestReadModel {
  @ApiProperty({ example: 'CN-2026-000123' }) code!: string;
  @ApiProperty({ enum: REQUEST_STATUSES }) status!: string;
  @ApiProperty({ enum: REQUEST_MODES }) mode!: string;
  @ApiProperty({ type: ConnectCodeLabelReadModel })
  service!: ConnectCodeLabelReadModel;
  @ApiPropertyOptional({ type: ConnectCodeLabelReadModel, nullable: true })
  equipment!: ConnectCodeLabelReadModel | null;
  @ApiPropertyOptional({ nullable: true, type: Number })
  equipmentCount!: number | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Disponível enquanto a oportunidade está ativa.',
  })
  description!: string | null;
  @ApiProperty({ type: [ConnectRequestDetailLineReadModel] })
  detailLines!: ConnectRequestDetailLineReadModel[];
  @ApiPropertyOptional({ nullable: true, type: String })
  localityLabel!: string | null;
  @ApiPropertyOptional({ type: ConnectApproxLocationReadModel, nullable: true })
  approxLocation!: ConnectApproxLocationReadModel | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  submittedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  expiresAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  closeReason!: string | null;
}

/** Visão da empresa destinatária (nunca o ponto exato nem a identidade). */
export class ConnectOpportunityReadModel {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) businessUnitId!: string;
  @ApiProperty({ enum: RECIPIENT_STATUSES }) status!: string;
  @ApiProperty() statusLabel!: string;
  @ApiProperty() version!: number;
  @ApiProperty({
    example: 'Consumidor do Orbit Connect',
    description: 'Pseudônimo. Contatos só depois de uma contratação (CN-05).',
  })
  consumerLabel!: string;
  @ApiProperty() receivedAt!: Date;
  @ApiProperty() respondBy!: Date;
  @ApiPropertyOptional({ nullable: true, type: Date })
  viewedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  acknowledgedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  declinedAt!: Date | null;
  @ApiPropertyOptional({ enum: DECLINE_REASONS, nullable: true })
  declineReason!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  declineNote!: string | null;
  @ApiProperty({ type: ConnectOpportunityRequestReadModel })
  request!: ConnectOpportunityRequestReadModel;
  @ApiProperty() attachmentCount!: number;
  @ApiPropertyOptional({ type: [ConnectRequestAttachmentReadModel] })
  attachments?: ConnectRequestAttachmentReadModel[];
  @ApiPropertyOptional({ type: [ConnectRequestHistoryReadModel] })
  history?: ConnectRequestHistoryReadModel[];
  @ApiProperty({ type: [String], enum: ['ACKNOWLEDGE', 'DECLINE'] })
  allowedActions!: string[];
}

export class ConnectOpportunityPageReadModel {
  @ApiProperty({ type: [ConnectOpportunityReadModel] })
  items!: ConnectOpportunityReadModel[];
  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor!: string | null;
}

export class ConnectRequestFormFieldReadModel {
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ enum: ['SINGLE', 'MULTI', 'BOOLEAN'] }) kind!: string;
  @ApiProperty() required!: boolean;
  @ApiPropertyOptional({ type: [ConnectCodeLabelReadModel] })
  options?: ConnectCodeLabelReadModel[];
}

export class ConnectRequestFormsReadModel {
  @ApiProperty({ example: 1 }) version!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'array',
      items: { $ref: '#/components/schemas/ConnectRequestFormFieldReadModel' },
    },
    description: 'Campos por categoria de serviço da taxonomia.',
  })
  byCategory!: Record<string, ConnectRequestFormFieldReadModel[]>;
  @ApiProperty({
    description: 'Aviso de privacidade exibido junto da descrição e das fotos.',
  })
  privacyNotice!: string;
  @ApiProperty() maxAttachments!: number;
}
