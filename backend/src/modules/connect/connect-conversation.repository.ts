import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';

type Tx = PrismaTransactionClient;

export type ConversationSide = 'PARTY' | 'COMPANY';

export interface ConversationRow {
  id: string;
  requestId: string;
  recipientId: string;
  partyId: string;
  organizationId: string;
  businessUnitId: string;
  status: 'OPEN' | 'READ_ONLY' | 'CLOSED';
  statusReason: string | null;
  lastSeq: number;
  lastMessageAt: Date | null;
  contractVersion: number;
  version: number;
  createdAt: Date;
  requestCode: string;
  requestStatus: string;
  serviceCode: string;
  targetName: string | null;
  targetSlug: string | null;
  partyLastReadSeq: number;
  companyLastReadSeq: number;
}

export interface MessageRow {
  id: string;
  seq: number;
  kind: 'TEXT' | 'SYSTEM';
  senderSide: 'PARTY' | 'COMPANY' | 'SYSTEM';
  body: string | null;
  systemCode: string | null;
  proposalId: string | null;
  clientKey: string | null;
  attachmentCount: number;
  redactedAt: Date | null;
  contractVersion: number;
  createdAt: Date;
}

export interface MessageAttachmentRow {
  id: string;
  messageId: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  byteSize: number;
  fileName: string;
  pageCount: number | null;
}

export interface ConversationOutboxItem {
  id: string;
  conversationId: string;
  audience: ConversationSide;
  lastSeq: number;
  recipientId: string;
  partyId: string;
  organizationId: string;
  businessUnitId: string;
  code: string;
  serviceCode: string;
}

export interface SendOutcome {
  outcome: string;
  messageId: string | null;
  seq: number | null;
  replayed: boolean;
  retryAfterSeconds: number | null;
}

const CONVERSATION_COLUMNS = Prisma.sql`
  c.id, c.request_id AS "requestId", c.recipient_id AS "recipientId", c.party_id AS "partyId",
  c.organization_id AS "organizationId", c.business_unit_id AS "businessUnitId",
  c.status, c.status_reason AS "statusReason", c.last_seq::int AS "lastSeq",
  c.last_message_at AS "lastMessageAt", c.contract_version::int AS "contractVersion",
  c.version, c.created_at AS "createdAt",
  r.code AS "requestCode", r.status AS "requestStatus", r.service_code AS "serviceCode",
  r.target_name AS "targetName", r.target_slug AS "targetSlug",
  coalesce(pp.last_read_seq, 0)::int AS "partyLastReadSeq",
  coalesce(pc.last_read_seq, 0)::int AS "companyLastReadSeq"`;

const CONVERSATION_FROM = Prisma.sql`
  connect_conversations c
  JOIN connect_requests r ON r.id = c.request_id
  LEFT JOIN connect_conversation_participants pp ON pp.conversation_id = c.id AND pp.side = 'PARTY'
  LEFT JOIN connect_conversation_participants pc ON pc.conversation_id = c.id AND pc.side = 'COMPANY'`;

const MESSAGE_COLUMNS = Prisma.sql`
  m.id, m.seq::int AS seq, m.kind, m.sender_side AS "senderSide", m.body,
  m.system_code AS "systemCode", m.proposal_id AS "proposalId", m.client_key AS "clientKey",
  m.attachment_count::int AS "attachmentCount", m.redacted_at AS "redactedAt",
  m.contract_version::int AS "contractVersion", m.created_at AS "createdAt"`;

/**
 * Dados das conversas do Connect (CN-04). Mesmas três portas do CN-03:
 * leitura sob RLS do contexto da requisição, escritas cruzadas por funções
 * SECURITY DEFINER dentro dessa transação, e funções do worker fora dela.
 */
@Injectable()
export class ConnectConversationRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
  ) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.rls.run(work, { timeout: 20_000, maxWait: 5_000 });
  }

  async conversation(tx: Tx, id: string): Promise<ConversationRow | null> {
    const rows = await tx.$queryRaw<ConversationRow[]>`
      SELECT ${CONVERSATION_COLUMNS} FROM ${CONVERSATION_FROM} WHERE c.id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  async byRecipient(
    tx: Tx,
    recipientId: string,
  ): Promise<ConversationRow | null> {
    const rows = await tx.$queryRaw<ConversationRow[]>`
      SELECT ${CONVERSATION_COLUMNS} FROM ${CONVERSATION_FROM} WHERE c.recipient_id = ${recipientId}::uuid`;
    return rows[0] ?? null;
  }

  /**
   * Página de conversas visíveis (RLS decide o lado). Ordem estável:
   * última atividade desc, id desc; cursor = (atividade, id).
   */
  async page(
    tx: Tx,
    filter: {
      side: ConversationSide;
      requestId?: string;
      businessUnitId?: string;
      unreadOnly?: boolean;
      cursor: { at: Date; id: string } | null;
      limit: number;
    },
  ): Promise<ConversationRow[]> {
    const read =
      filter.side === 'PARTY'
        ? Prisma.sql`pp.last_read_seq`
        : Prisma.sql`pc.last_read_seq`;
    return tx.$queryRaw<ConversationRow[]>`
      SELECT ${CONVERSATION_COLUMNS} FROM ${CONVERSATION_FROM}
       WHERE (${filter.requestId ?? null}::uuid IS NULL OR c.request_id = ${filter.requestId ?? null}::uuid)
         AND (${filter.businessUnitId ?? null}::uuid IS NULL OR c.business_unit_id = ${filter.businessUnitId ?? null}::uuid)
         AND (${filter.unreadOnly ?? false} = false OR EXISTS (
              SELECT 1 FROM connect_messages um
               WHERE um.conversation_id = c.id AND um.seq > coalesce(${read}, 0)
                 AND um.sender_side <> ${filter.side}
                 AND um.actor_side IS DISTINCT FROM ${filter.side}))
         AND (${filter.cursor?.at ?? null}::timestamptz IS NULL
              OR (coalesce(c.last_message_at, c.created_at), c.id)
                 < (${filter.cursor?.at ?? null}::timestamptz, ${filter.cursor?.id ?? null}::uuid))
       ORDER BY coalesce(c.last_message_at, c.created_at) DESC, c.id DESC
       LIMIT ${filter.limit}`;
  }

  /**
   * Não lidas por conversa: mensagens do outro lado e de sistema depois do
   * ponteiro de quem lê — menos as linhas de sistema que o próprio leitor
   * causou (a empresa não recebe "nova mensagem" pela recusa que fez). Conta sob RLS — a empresa não conta o que deixou de
   * ver após o encerramento.
   */
  async unread(
    tx: Tx,
    side: ConversationSide,
    conversationIds: string[],
  ): Promise<Map<string, number>> {
    if (!conversationIds.length) return new Map();
    const rows = await tx.$queryRaw<{ id: string; n: number }[]>`
      SELECT m.conversation_id AS id, count(*)::int AS n
        FROM connect_messages m
        JOIN connect_conversation_participants p ON p.conversation_id = m.conversation_id AND p.side = ${side}
       WHERE m.conversation_id = ANY(${conversationIds}::uuid[])
         AND m.seq > p.last_read_seq AND m.sender_side <> ${side}
         AND m.actor_side IS DISTINCT FROM ${side}
       GROUP BY m.conversation_id`;
    return new Map(rows.map((row) => [row.id, row.n]));
  }

  async unreadTotal(
    tx: Tx,
    side: ConversationSide,
    businessUnitId?: string,
  ): Promise<number> {
    const [row] = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n
        FROM connect_messages m
        JOIN connect_conversations c ON c.id = m.conversation_id
        JOIN connect_conversation_participants p ON p.conversation_id = m.conversation_id AND p.side = ${side}
       WHERE m.seq > p.last_read_seq AND m.sender_side <> ${side}
         AND m.actor_side IS DISTINCT FROM ${side}
         AND (${businessUnitId ?? null}::uuid IS NULL OR c.business_unit_id = ${businessUnitId ?? null}::uuid)`;
    return row?.n ?? 0;
  }

  /** Mensagens visíveis (RLS), em ordem crescente de seq. */
  async messages(
    tx: Tx,
    conversationId: string,
    range: { after?: number; before?: number; limit: number },
  ): Promise<MessageRow[]> {
    if (range.after !== undefined) {
      return tx.$queryRaw<MessageRow[]>`
        SELECT ${MESSAGE_COLUMNS} FROM connect_messages m
         WHERE m.conversation_id = ${conversationId}::uuid AND m.seq > ${range.after}
         ORDER BY m.seq ASC LIMIT ${range.limit}`;
    }
    const rows = await tx.$queryRaw<MessageRow[]>`
      SELECT ${MESSAGE_COLUMNS} FROM connect_messages m
       WHERE m.conversation_id = ${conversationId}::uuid
         AND (${range.before ?? null}::bigint IS NULL OR m.seq < ${range.before ?? null}::bigint)
       ORDER BY m.seq DESC LIMIT ${range.limit}`;
    return rows.reverse();
  }

  async hasOlder(
    tx: Tx,
    conversationId: string,
    seq: number,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM connect_messages m
       WHERE m.conversation_id = ${conversationId}::uuid AND m.seq < ${seq} LIMIT 1`;
    return rows.length > 0;
  }

  /** Mensagens do consumidor que a empresa não vê mais (só leitura/encerrada). */
  async hiddenForCompany(tx: Tx, conversationId: string): Promise<number> {
    const [row] = await tx.$queryRaw<{ n: number }[]>`
      SELECT coalesce(party_message_count, 0)::int AS n FROM connect_conversations
       WHERE id = ${conversationId}::uuid AND status <> 'OPEN'`;
    return row?.n ?? 0;
  }

  async message(
    tx: Tx,
    conversationId: string,
    id: string,
  ): Promise<MessageRow | null> {
    const rows = await tx.$queryRaw<MessageRow[]>`
      SELECT ${MESSAGE_COLUMNS} FROM connect_messages m
       WHERE m.conversation_id = ${conversationId}::uuid AND m.id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  async messageByKey(
    tx: Tx,
    conversationId: string,
    side: ConversationSide,
    key: string,
  ): Promise<(MessageRow & { payloadHash: string | null }) | null> {
    const rows = await tx.$queryRaw<
      (MessageRow & { payloadHash: string | null })[]
    >`
      SELECT ${MESSAGE_COLUMNS}, m.payload_hash AS "payloadHash" FROM connect_messages m
       WHERE m.conversation_id = ${conversationId}::uuid AND m.sender_side = ${side} AND m.client_key = ${key}`;
    return rows[0] ?? null;
  }

  async attachments(
    tx: Tx,
    messageIds: string[],
  ): Promise<MessageAttachmentRow[]> {
    if (!messageIds.length) return [];
    return tx.$queryRaw<MessageAttachmentRow[]>`
      SELECT a.id, a.message_id AS "messageId", a.bucket, a.object_key AS "objectKey",
             a.mime_type AS "mimeType", a.byte_size AS "byteSize", a.file_name AS "fileName",
             a.page_count::int AS "pageCount"
        FROM connect_message_attachments a
       WHERE a.message_id = ANY(${messageIds}::uuid[])
       ORDER BY a.created_at, a.id`;
  }

  async attachment(
    tx: Tx,
    conversationId: string,
    id: string,
  ): Promise<MessageAttachmentRow | null> {
    const rows = await tx.$queryRaw<MessageAttachmentRow[]>`
      SELECT a.id, a.message_id AS "messageId", a.bucket, a.object_key AS "objectKey",
             a.mime_type AS "mimeType", a.byte_size AS "byteSize", a.file_name AS "fileName",
             a.page_count::int AS "pageCount"
        FROM connect_message_attachments a
       WHERE a.conversation_id = ${conversationId}::uuid AND a.id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  /** O gatilho do banco garante ponteiro monotônico e ≤ última mensagem. */
  async markRead(
    tx: Tx,
    conversationId: string,
    side: ConversationSide,
    seq: number,
    userId: string | null,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE connect_conversation_participants
         SET last_read_seq = ${seq}, last_read_at = clock_timestamp(),
             last_read_by_user_id = coalesce(${userId}::uuid, last_read_by_user_id)
       WHERE conversation_id = ${conversationId}::uuid AND side = ${side}`;
  }

  async send(
    tx: Tx,
    input: {
      conversationId: string;
      side: ConversationSide;
      partyId: string | null;
      userId: string | null;
      messageId: string;
      clientKey: string;
      payloadHash: string;
      body: string;
      attachments: Prisma.InputJsonValue;
      limits: Prisma.InputJsonValue;
    },
  ): Promise<SendOutcome> {
    const [row] = await tx.$queryRaw<SendOutcome[]>`
      SELECT outcome, "messageId", seq::int AS seq, replayed, "retryAfterSeconds"
        FROM app_connect_message_send(${input.conversationId}::uuid, ${input.side}, ${input.partyId}::uuid,
          ${input.userId}::uuid, ${input.messageId}::uuid, ${input.clientKey}, ${input.payloadHash},
          ${input.body}, ${JSON.stringify(input.attachments)}::jsonb, ${JSON.stringify(input.limits)}::jsonb)`;
    return row!;
  }

  async report(
    tx: Tx,
    input: {
      conversationId: string;
      side: ConversationSide;
      partyId: string | null;
      userId: string | null;
      reportId: string;
      messageId: string | null;
      reason: string;
      note: string | null;
      key: string;
    },
  ): Promise<{ outcome: string; reportId: string | null; replayed: boolean }> {
    const [row] = await tx.$queryRaw<
      { outcome: string; reportId: string | null; replayed: boolean }[]
    >`
      SELECT outcome, "reportId", replayed
        FROM app_connect_conversation_report(${input.conversationId}::uuid, ${input.side},
          ${input.partyId}::uuid, ${input.userId}::uuid, ${input.reportId}::uuid,
          ${input.messageId}::uuid, ${input.reason}, ${input.note}, ${input.key})`;
    return row!;
  }

  async registerDevice(
    tx: Tx,
    input: {
      partyId: string;
      deviceInstanceId: string;
      platform: string;
      token: string;
      tokenHash: string;
    },
  ): Promise<string | null> {
    const [row] = await tx.$queryRaw<{ id: string | null }[]>`
      SELECT app_connect_party_device_register(${input.partyId}::uuid, ${input.deviceInstanceId},
        ${input.platform}, ${input.token}, ${input.tokenHash}) AS id`;
    return row?.id ?? null;
  }

  async removeDevice(
    tx: Tx,
    partyId: string,
    deviceInstanceId: string,
  ): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM connect_party_devices
       WHERE party_id = ${partyId}::uuid AND device_instance_id = ${deviceInstanceId}`;
  }

  /* ------------------------------------------------------------------ */
  /* Termos do prestador (contexto da organização)                       */
  /* ------------------------------------------------------------------ */

  async termsHistory(
    tx: Tx,
    organizationId: string,
  ): Promise<
    {
      version: string;
      acceptedAt: Date;
      userId: string | null;
      idempotencyKey: string;
    }[]
  > {
    return tx.$queryRaw`
      SELECT terms_version AS version, accepted_at AS "acceptedAt", user_id AS "userId",
             idempotency_key AS "idempotencyKey"
        FROM connect_provider_terms_acceptances
       WHERE organization_id = ${organizationId}::uuid
       ORDER BY accepted_at DESC, id DESC LIMIT 50`;
  }

  async acceptTerms(
    tx: Tx,
    input: {
      id: string;
      organizationId: string;
      userId: string;
      version: string;
      sha256: string;
      key: string;
    },
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO connect_provider_terms_acceptances (id, organization_id, user_id, terms_version, terms_sha256, idempotency_key)
      VALUES (${input.id}::uuid, ${input.organizationId}::uuid, ${input.userId}::uuid, ${input.version},
        ${input.sha256}, ${input.key})
      ON CONFLICT DO NOTHING`;
  }

  /* ------------------------------------------------------------------ */
  /* Worker (funções definer, sem contexto de usuário)                   */
  /* ------------------------------------------------------------------ */

  claimOutbox(limit: number): Promise<ConversationOutboxItem[]> {
    return this.prisma.$queryRaw<ConversationOutboxItem[]>`
      SELECT id, "conversationId", audience, "lastSeq"::int AS "lastSeq", "recipientId", "partyId",
             "organizationId", "businessUnitId", code, "serviceCode"
        FROM app_connect_conversation_outbox_claim(${limit}::int)`;
  }

  async outboxDone(id: string, error: string | null): Promise<void> {
    await this.prisma
      .$executeRaw`SELECT app_connect_conversation_outbox_done(${id}::uuid, ${error})`;
  }

  async stillUnread(
    conversationId: string,
    side: ConversationSide,
    seq: number,
  ): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<{ unread: boolean }[]>`
      SELECT app_connect_conversation_unread(${conversationId}::uuid, ${side}, ${seq}::bigint) AS unread`;
    return row?.unread ?? false;
  }

  partyTargets(partyId: string): Promise<
    {
      id: string;
      platform: 'IOS' | 'ANDROID';
      provider: 'FCM';
      token: string;
    }[]
  > {
    return this.prisma.$queryRaw`
      SELECT id, platform, provider, token FROM app_connect_party_push_targets(${partyId}::uuid)`;
  }

  async deviceInvalid(id: string): Promise<void> {
    await this.prisma
      .$executeRaw`SELECT app_connect_party_device_invalid(${id}::uuid)`;
  }

  async retention(limit: number, days: number): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT app_connect_conversation_retention(${limit}::int, ${days}::int)::int AS n`;
    return row?.n ?? 0;
  }
}
