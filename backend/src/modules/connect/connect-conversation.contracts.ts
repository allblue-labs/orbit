/**
 * Contratos versionados das conversas do Orbit Connect (CN-04).
 *
 * Duas superfícies, as duas com versão explícita:
 *
 * 1. **Read models da API** (`ConnectMessageReadModel` etc.): o que app e
 *    portal recebem. Cada mensagem e cada conversa levam `contractVersion`.
 * 2. **Eventos comerciais** (`ConnectCommercialEventV1`): a forma estável e
 *    auditável dos fatos da conversa, derivada da auditoria
 *    (`connect_conversation_events`). É o que um futuro agente poderá ler,
 *    **sob autorização explícita** da empresa ou do consumidor — nada aqui
 *    responde, orça ou decide sozinho, e nenhum consumidor desses eventos
 *    existe neste PR.
 *
 * Regra de evolução: campo novo opcional mantém a versão; mudança de
 * significado ou remoção cria `V2` ao lado da `V1`, nunca no lugar dela.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const CONNECT_CONVERSATION_CONTRACT_VERSION = 1 as const;

export type ConnectConversationStatus = 'OPEN' | 'READ_ONLY' | 'CLOSED';
export type ConnectMessageSide = 'PARTY' | 'COMPANY' | 'SYSTEM';

/** Fatos auditados, com o nome estável usado pelos eventos versionados. */
export const CONNECT_COMMERCIAL_EVENT_TYPES = {
  CREATED: 'connect.conversation.created',
  MESSAGE_SENT: 'connect.conversation.message_sent',
  IMPLICIT_ACKNOWLEDGED: 'connect.opportunity.acknowledged_implicitly',
  REPORTED: 'connect.conversation.reported',
  READ_ONLY: 'connect.conversation.read_only',
  CLOSED: 'connect.conversation.closed',
  CONTENT_PURGED: 'connect.conversation.content_purged',
  OWNERSHIP_MERGED: 'connect.conversation.ownership_merged',
  ERASED: 'connect.conversation.erased',
} as const;

export type ConnectCommercialEventType =
  (typeof CONNECT_COMMERCIAL_EVENT_TYPES)[keyof typeof CONNECT_COMMERCIAL_EVENT_TYPES];

/**
 * Evento comercial v1. Só identificadores e códigos: nenhum texto de
 * mensagem, nome, contato ou localização. Quem precisar do conteúdo lê a
 * mensagem pela API, com a autorização de quem participa da conversa.
 */
export interface ConnectCommercialEventV1 {
  readonly schema: 'orbit.connect.commercial-event';
  readonly version: 1;
  readonly id: string;
  readonly type: ConnectCommercialEventType;
  readonly occurredAt: string;
  /** Ordem total dentro da plataforma (sequência da auditoria). */
  readonly sequence: string;
  readonly conversationId: string;
  readonly organizationId: string;
  readonly businessUnitId: string;
  readonly actor: {
    readonly side: ConnectMessageSide;
    readonly userId: string | null;
  };
  readonly messageId: string | null;
  readonly reason: string | null;
}

export function toCommercialEventV1(row: {
  id: string;
  action: keyof typeof CONNECT_COMMERCIAL_EVENT_TYPES;
  createdAt: Date;
  seq: bigint | number | string;
  conversationId: string;
  organizationId: string;
  businessUnitId: string;
  actorSide: ConnectMessageSide;
  actorUserId: string | null;
  messageId: string | null;
  reason: string | null;
}): ConnectCommercialEventV1 {
  return {
    schema: 'orbit.connect.commercial-event',
    version: 1,
    id: row.id,
    type: CONNECT_COMMERCIAL_EVENT_TYPES[row.action],
    occurredAt: row.createdAt.toISOString(),
    sequence: String(row.seq),
    conversationId: row.conversationId,
    organizationId: row.organizationId,
    businessUnitId: row.businessUnitId,
    actor: { side: row.actorSide, userId: row.actorUserId },
    messageId: row.messageId,
    reason: row.reason,
  };
}

/* ------------------------------------------------------------------ */
/* Read models (OpenAPI)                                               */
/* ------------------------------------------------------------------ */

export class ConnectMessageAttachmentReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['image/webp', 'application/pdf'] }) mimeType!: string;
  @ApiProperty() byteSize!: number;
  @ApiProperty() fileName!: string;
  @ApiPropertyOptional({ nullable: true, type: Number })
  pageCount!: number | null;
}

export class ConnectMessageReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 1 }) contractVersion!: number;
  @ApiProperty({ description: 'Ordem determinística dentro da conversa.' })
  seq!: number;
  @ApiProperty({ enum: ['TEXT', 'SYSTEM'] }) kind!: 'TEXT' | 'SYSTEM';
  @ApiProperty({ enum: ['PARTY', 'COMPANY', 'SYSTEM'] })
  senderSide!: ConnectMessageSide;
  @ApiProperty({ description: 'Enviada pelo lado de quem lê.' })
  mine!: boolean;
  @ApiProperty() senderLabel!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  body!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  systemCode!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  systemText!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Versão da proposta a que a linha se refere (CN-05).',
  })
  proposalId!: string | null;
  @ApiProperty({ description: 'Conteúdo removido (retenção ou eliminação).' })
  redacted!: boolean;
  @ApiProperty({ type: [ConnectMessageAttachmentReadModel] })
  attachments!: ConnectMessageAttachmentReadModel[];
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Chave de idempotência do envio — só nas mensagens do próprio lado, para o cliente reconciliar reenvios.',
  })
  clientKey!: string | null;
  @ApiProperty() createdAt!: string;
}

export class ConnectConversationRequestRefReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'CN-2026-000001' }) code!: string;
  @ApiProperty() serviceCode!: string;
  @ApiProperty() serviceLabel!: string;
  @ApiProperty() status!: string;
}

export class ConnectConversationSummaryReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 1 }) contractVersion!: number;
  @ApiProperty({ enum: ['OPEN', 'READ_ONLY', 'CLOSED'] })
  status!: ConnectConversationStatus;
  @ApiPropertyOptional({ nullable: true, type: String })
  statusReason!: string | null;
  @ApiProperty() statusLabel!: string;
  @ApiProperty({ description: 'Quem lê pode enviar agora.' })
  canSend!: boolean;
  @ApiProperty({ description: 'Oportunidade (destinatário) desta conversa.' })
  recipientId!: string;
  @ApiProperty({ type: ConnectConversationRequestRefReadModel })
  request!: ConnectConversationRequestRefReadModel;
  @ApiProperty({
    description:
      'Do lado do consumidor: nome comercial da empresa. Do lado da empresa: rótulo neutro do consumidor.',
  })
  counterpartLabel!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  companySlug!: string | null;
  @ApiProperty() lastSeq!: number;
  @ApiPropertyOptional({ nullable: true, type: String })
  lastMessageAt!: string | null;
  @ApiProperty() unreadCount!: number;
}

export class ConnectConversationLimitsReadModel {
  @ApiProperty() maxBodyLength!: number;
  @ApiProperty() maxAttachmentsPerMessage!: number;
  @ApiProperty() maxAttachmentBytes!: number;
  @ApiProperty({ type: [String] }) acceptedMimeTypes!: string[];
}

export class ConnectConversationReadModel extends ConnectConversationSummaryReadModel {
  @ApiProperty() partyLastReadSeq!: number;
  @ApiProperty() companyLastReadSeq!: number;
  @ApiProperty({
    description:
      'Mensagens do consumidor que a empresa deixou de ver após o encerramento (só do lado da empresa).',
  })
  hiddenMessageCount!: number;
  @ApiProperty() privacyNotice!: string;
  @ApiProperty({ type: ConnectConversationLimitsReadModel })
  limits!: ConnectConversationLimitsReadModel;
  @ApiProperty() version!: number;
}

export class ConnectConversationPageReadModel {
  @ApiProperty({ type: [ConnectConversationSummaryReadModel] })
  items!: ConnectConversationSummaryReadModel[];
  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor!: string | null;
  @ApiProperty({
    description: 'Total de mensagens não lidas do lado de quem lê.',
  })
  unreadTotal!: number;
}

export class ConnectMessagePageReadModel {
  @ApiProperty({ type: [ConnectMessageReadModel] })
  items!: ConnectMessageReadModel[];
  @ApiProperty({
    description:
      'Mensagens anteriores existem: peça `before` = menor `seq` desta página.',
  })
  hasOlder!: boolean;
  @ApiProperty({ description: 'Maior sequência da conversa agora.' })
  latestSeq!: number;
  @ApiProperty({ type: ConnectConversationReadModel })
  conversation!: ConnectConversationReadModel;
  @ApiProperty({
    description: 'Intervalo sugerido (ms) para a próxima consulta incremental.',
  })
  pollAfterMs!: number;
}

export class ConnectSentMessageReadModel {
  @ApiProperty({ type: ConnectMessageReadModel })
  message!: ConnectMessageReadModel;
  @ApiProperty({ description: 'Repetição de um envio já gravado.' })
  replayed!: boolean;
}

export class ConnectConversationReportReadModel {
  @ApiProperty() id!: string;
  @ApiProperty() replayed!: boolean;
}

export class ConnectProviderTermsHistoryReadModel {
  @ApiProperty() version!: string;
  @ApiProperty() acceptedAt!: string;
  @ApiPropertyOptional({ nullable: true, type: String })
  acceptedByUserId!: string | null;
}

export class ConnectProviderTermsReadModel {
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Versão publicada vigente; null enquanto o texto não for publicado (B-06).',
  })
  currentVersion!: string | null;
  @ApiProperty() published!: boolean;
  @ApiProperty({ description: 'O aceite é exigido para agir comercialmente.' })
  required!: boolean;
  @ApiProperty() accepted!: boolean;
  @ApiPropertyOptional({ nullable: true, type: String })
  acceptedAt!: string | null;
  @ApiProperty({ type: [ConnectProviderTermsHistoryReadModel] })
  history!: ConnectProviderTermsHistoryReadModel[];
}
