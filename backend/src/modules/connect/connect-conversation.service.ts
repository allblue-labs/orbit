import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import {
  BaseException,
  BusinessException,
  ConflictException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import type { PartyActor } from '../party/party.types';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import { STORAGE_CONFIG, type StorageConfig } from '../storage/storage.config';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage.types';
import {
  CONNECT_CONVERSATION_CONTRACT_VERSION,
  type ConnectConversationPageReadModel,
  type ConnectConversationReadModel,
  type ConnectConversationReportReadModel,
  type ConnectConversationSummaryReadModel,
  type ConnectMessagePageReadModel,
  type ConnectMessageReadModel,
  type ConnectSentMessageReadModel,
} from './connect-conversation.contracts';
import type {
  ConnectConversationListQueryDto,
  ConnectMessageQueryDto,
  RegisterConnectPartyDeviceDto,
  ReportConnectConversationDto,
  SendConnectMessageDto,
} from './connect-conversation.dto';
import {
  CONVERSATION_FILE_LIMITS,
  ConversationFileRejected,
  processConversationFile,
} from './connect-conversation-files';
import {
  ConnectConversationRepository,
  type ConversationRow,
  type ConversationSide,
  type MessageAttachmentRow,
  type MessageRow,
} from './connect-conversation.repository';
import { ConnectEligibilityService } from './connect-eligibility.service';
import type { ConnectActor } from './connect-profile.service';
import { ConnectProviderTermsService } from './connect-provider-terms.service';
import { taxonomyLabel } from './connect-taxonomy';

type Tx = Prisma.TransactionClient;

/** Quem lê: um lado da conversa, com a identidade que o autoriza. */
export type ConversationViewer =
  | { side: 'PARTY'; partyId: string }
  | {
      side: 'COMPANY';
      organizationId: string;
      userId: string;
      businessUnitIds: readonly string[];
    };

export const MESSAGE_BODY_MAX = 2000;
const MAX_LINKS = 3;

/** Limites por remetente; o banco confere sob o lock da conversa. */
export function messageLimits(
  side: ConversationSide,
  environment: NodeJS.ProcessEnv = process.env,
) {
  const n = (key: string, fallback: number) => {
    const value = Number(environment[key]);
    return Number.isInteger(value) && value > 0 ? value : fallback;
  };
  return {
    burst: n('CONNECT_MESSAGE_BURST', 10),
    burstWindowSeconds: n('CONNECT_MESSAGE_BURST_WINDOW_SECONDS', 600),
    daily:
      side === 'PARTY'
        ? n('CONNECT_MESSAGE_DAILY_PARTY', 60)
        : n('CONNECT_MESSAGE_DAILY_COMPANY', 500),
    partyBeforeReply: n('CONNECT_MESSAGE_BEFORE_REPLY', 5),
    dailyAttachments: n('CONNECT_MESSAGE_DAILY_ATTACHMENTS', 10),
  };
}

const PARTY_PRIVACY_NOTICE =
  'Evite compartilhar endereço completo, telefone, e-mail ou documentos antes que sejam necessários para o atendimento. O Orbit Connect não revela seus contatos à empresa automaticamente.';
const COMPANY_PRIVACY_NOTICE =
  'Peça só o necessário para avaliar o serviço. O consumidor decide quando compartilhar endereço e contatos; o Orbit Connect não os revela automaticamente.';

const STATUS_LABELS: Record<ConversationRow['status'], string> = {
  OPEN: 'Aberta',
  READ_ONLY: 'Somente leitura',
  CLOSED: 'Encerrada',
};

const SYSTEM_TEXT: Record<string, string> = {
  CONVERSATION_STARTED:
    'Solicitação entregue. A conversa fica disponível enquanto a oportunidade estiver ativa.',
  READ_ONLY_RECIPIENT_DECLINED:
    'A empresa não pode atender esta solicitação. A conversa ficou somente para leitura.',
  READ_ONLY_RECIPIENT_EXPIRED:
    'A empresa não respondeu a tempo. A conversa ficou somente para leitura.',
  READ_ONLY_REQUEST_CANCELLED:
    'A solicitação foi encerrada. A conversa ficou somente para leitura.',
  CLOSED_RETENTION:
    'Conversa encerrada. O conteúdo foi removido pelo prazo de retenção.',
  CLOSED_PARTY_ERASED:
    'Conversa encerrada. O conteúdo foi removido a pedido do consumidor.',
  PROPOSAL_SENT: 'A empresa enviou uma proposta.',
  PROPOSAL_REVISED:
    'A empresa enviou uma nova versão da proposta. A anterior foi substituída.',
  PROPOSAL_WITHDRAWN: 'A empresa retirou a proposta.',
  PROPOSAL_DECLINED: 'O consumidor recusou a proposta.',
  PROPOSAL_ADJUSTMENT_REQUESTED: 'O consumidor pediu ajustes na proposta.',
  PROPOSAL_EXPIRED: 'A proposta passou da validade.',
  PROPOSAL_NOT_SELECTED:
    'O consumidor contratou outra proposta para esta solicitação.',
  PROPOSAL_ACCEPTED:
    'Proposta aceita. Contratação registrada; os dados de contato foram liberados para a empresa.',
  CONTRACT_SCHEDULED: 'A empresa agendou o atendimento.',
  CONTRACT_COMPLETED: 'A empresa concluiu o atendimento.',
  CONTRACT_CANCELLED: 'A contratação foi cancelada.',
};

const sha256 = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

function requireKey(key: string | undefined): string {
  const value = key?.trim() ?? '';
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(value))
    throw new ValidationException(
      'Envie o cabeçalho Idempotency-Key (8 a 100 caracteres).',
      { field: 'Idempotency-Key' },
    );
  return value;
}

/**
 * Texto da mensagem: quebras normalizadas, sem caracteres de controle,
 * espaços nas pontas removidos. Muitos links são tratados como spam.
 */
// Controles C0 (exceto \t e \n), DEL, larguras zero e marcas de direção.
const INVISIBLE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

export function normalizeMessageBody(raw: string | undefined): string {
  const body = (raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  if (body.length > MESSAGE_BODY_MAX)
    throw new ValidationException(
      `A mensagem pode ter até ${MESSAGE_BODY_MAX} caracteres.`,
      { field: 'body' },
      'CONNECT_MESSAGE_INVALID',
    );
  const links = body.match(/\b(?:https?:\/\/|www\.)\S+/gi)?.length ?? 0;
  if (links > MAX_LINKS)
    throw new ValidationException(
      'Mensagens com muitos links não são aceitas.',
      { field: 'body' },
      'CONNECT_MESSAGE_INVALID',
    );
  return body;
}

function encodeCursor(row: {
  lastMessageAt: Date | null;
  createdAt: Date;
  id: string;
}): string {
  const at = row.lastMessageAt ?? row.createdAt;
  return Buffer.from(`${at.toISOString()}|${row.id}`).toString('base64url');
}

function decodeCursor(
  cursor: string | undefined,
): { at: Date; id: string } | null {
  if (!cursor) return null;
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const date = at ? new Date(at) : null;
  if (
    !date ||
    Number.isNaN(date.getTime()) ||
    !id ||
    !/^[0-9a-f-]{36}$/i.test(id)
  )
    throw new ValidationException('Cursor inválido.', { field: 'cursor' });
  return { at: date, id };
}

/**
 * Conversas do Orbit Connect (CN-04): sempre de uma solicitação e de um
 * destinatário. O serviço não guarda estado de leitura nem decide quem vê o
 * quê — RLS e as funções do banco decidem; aqui ficam validação, arquivos,
 * elegibilidade comercial e a forma pública das respostas.
 */
@Injectable()
export class ConnectConversationService {
  constructor(
    private readonly repository: ConnectConversationRepository,
    private readonly eligibility: ConnectEligibilityService,
    private readonly terms: ConnectProviderTermsService,
    private readonly images: ImageOptimizationService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Inject(STORAGE_CONFIG) private readonly storageConfig: StorageConfig,
  ) {}

  static party(actor: PartyActor): ConversationViewer {
    return { side: 'PARTY', partyId: actor.partyId };
  }

  static company(actor: ConnectActor): ConversationViewer {
    return {
      side: 'COMPANY',
      organizationId: actor.organizationId,
      userId: actor.userId,
      businessUnitIds: actor.businessUnitIds,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Leitura                                                              */
  /* ------------------------------------------------------------------ */

  async list(
    viewer: ConversationViewer,
    query: ConnectConversationListQueryDto,
  ): Promise<ConnectConversationPageReadModel> {
    const limit = query.limit ?? 20;
    if (
      viewer.side === 'COMPANY' &&
      query.businessUnitId &&
      !viewer.businessUnitIds.includes(query.businessUnitId)
    )
      throw new ForbiddenException(
        'Unidade fora do seu escopo.',
        'CONNECT_UNIT_FORBIDDEN',
      );
    return this.repository.transaction(async (tx) => {
      const rows = await this.repository.page(tx, {
        side: viewer.side,
        requestId: query.requestId,
        businessUnitId:
          viewer.side === 'COMPANY' ? query.businessUnitId : undefined,
        unreadOnly: query.unread === 'true',
        cursor: decodeCursor(query.cursor),
        limit: limit + 1,
      });
      const page = rows.slice(0, limit);
      const unread = await this.repository.unread(
        tx,
        viewer.side,
        page.map((row) => row.id),
      );
      return {
        items: page.map((row) =>
          this.summary(viewer, row, unread.get(row.id) ?? 0),
        ),
        nextCursor:
          rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
        unreadTotal: await this.repository.unreadTotal(
          tx,
          viewer.side,
          viewer.side === 'COMPANY' ? query.businessUnitId : undefined,
        ),
      };
    });
  }

  async get(
    viewer: ConversationViewer,
    id: string,
  ): Promise<ConnectConversationReadModel> {
    return this.repository.transaction(async (tx) =>
      this.detail(tx, viewer, await this.visible(tx, viewer, id)),
    );
  }

  /** Empresa abre a conversa pela oportunidade (destinatário). */
  async byOpportunity(
    viewer: ConversationViewer,
    recipientId: string,
  ): Promise<ConnectConversationReadModel> {
    return this.repository.transaction(async (tx) => {
      const row = await this.repository.byRecipient(tx, recipientId);
      return this.detail(
        tx,
        viewer,
        this.assertVisible(viewer, row, recipientId),
      );
    });
  }

  async messages(
    viewer: ConversationViewer,
    id: string,
    query: ConnectMessageQueryDto,
  ): Promise<ConnectMessagePageReadModel> {
    const limit = query.limit ?? 30;
    return this.repository.transaction(async (tx) => {
      const conversation = await this.visible(tx, viewer, id);
      const rows = await this.repository.messages(tx, id, {
        after: query.after,
        before: query.after === undefined ? query.before : undefined,
        limit,
      });
      const attachments = await this.repository.attachments(
        tx,
        rows.filter((row) => row.attachmentCount > 0).map((row) => row.id),
      );
      const hasOlder =
        query.after === undefined && rows.length > 0
          ? await this.repository.hasOlder(tx, id, rows[0]!.seq)
          : false;
      const detail = await this.detail(tx, viewer, conversation);
      return {
        items: rows.map((row) =>
          this.message(viewer, conversation, row, attachments),
        ),
        hasOlder,
        latestSeq: conversation.lastSeq,
        conversation: detail,
        pollAfterMs:
          conversation.status === 'OPEN'
            ? 5_000
            : conversation.status === 'READ_ONLY'
              ? 60_000
              : 0,
      };
    });
  }

  async markRead(
    viewer: ConversationViewer,
    id: string,
    seq: number,
  ): Promise<ConnectConversationReadModel> {
    return this.repository.transaction(async (tx) => {
      await this.visible(tx, viewer, id);
      await this.repository.markRead(
        tx,
        id,
        viewer.side,
        seq,
        viewer.side === 'COMPANY' ? viewer.userId : null,
      );
      return this.detail(
        tx,
        viewer,
        (await this.repository.conversation(tx, id))!,
      );
    });
  }

  async attachment(
    viewer: ConversationViewer,
    id: string,
    attachmentId: string,
  ): Promise<{ body: Buffer; mimeType: string; fileName: string }> {
    const row = await this.repository.transaction(async (tx) => {
      await this.visible(tx, viewer, id);
      return this.repository.attachment(tx, id, attachmentId);
    });
    if (!row) throw this.notFound(id);
    const body = await this.storage.get({
      bucket: row.bucket,
      objectKey: row.objectKey,
    });
    return { body, mimeType: row.mimeType, fileName: row.fileName };
  }

  /* ------------------------------------------------------------------ */
  /* Envio                                                                */
  /* ------------------------------------------------------------------ */

  async send(
    viewer: ConversationViewer,
    id: string,
    input: SendConnectMessageDto,
    idempotencyKey: string | undefined,
  ): Promise<ConnectSentMessageReadModel> {
    const key = requireKey(idempotencyKey);
    const body = normalizeMessageBody(input.body);
    if (!body && !input.attachment)
      throw new ValidationException(
        'Escreva uma mensagem ou anexe um arquivo.',
        { field: 'body' },
        'CONNECT_MESSAGE_INVALID',
      );
    const payloadHash = sha256(
      JSON.stringify({
        body,
        file: input.attachment ? sha256(input.attachment.dataUri) : null,
      }),
    );

    // Repetição: devolve o que já foi gravado sem reprocessar arquivo.
    const prior = await this.repository.transaction(async (tx) => {
      const conversation = await this.visible(tx, viewer, id);
      const existing = await this.repository.messageByKey(
        tx,
        id,
        viewer.side,
        key,
      );
      return { conversation, existing };
    });
    if (prior.existing) {
      if (prior.existing.payloadHash !== payloadHash)
        throw this.idempotencyMismatch();
      return {
        message: await this.readMessage(viewer, id, prior.existing.id),
        replayed: true,
      };
    }
    if (prior.conversation.status !== 'OPEN') throw this.readOnly();

    if (viewer.side === 'COMPANY') {
      // Perda de elegibilidade não concede nem mantém direito de falar.
      const eligibility = await this.eligibility.evaluate(
        prior.conversation.organizationId,
        prior.conversation.businessUnitId,
      );
      if (!eligibility.eligible)
        throw new ForbiddenException(
          'A assinatura atual não permite responder pelo Orbit Connect.',
          'CONNECT_NOT_ELIGIBLE',
        );
      await this.terms.assertAccepted(prior.conversation.organizationId);
    }

    const messageId = generateUuidV7();
    const file = input.attachment
      ? await this.upload(id, input.attachment)
      : null;
    let outcome;
    try {
      outcome = await this.repository.transaction((tx) =>
        this.repository.send(tx, {
          conversationId: id,
          side: viewer.side,
          partyId: viewer.side === 'PARTY' ? viewer.partyId : null,
          userId: viewer.side === 'COMPANY' ? viewer.userId : null,
          messageId,
          clientKey: key,
          payloadHash,
          body,
          attachments: file ? [file.meta] : [],
          limits: messageLimits(viewer.side),
        }),
      );
    } catch (error) {
      if (file) await this.forget(file.location);
      throw error;
    }
    // Objeto enviado sem mensagem nova (recusa ou repetição concorrente).
    if (file && (outcome.outcome !== 'SENT' || outcome.replayed))
      await this.forget(file.location);
    switch (outcome.outcome) {
      case 'SENT':
        return {
          message: await this.readMessage(viewer, id, outcome.messageId!),
          replayed: outcome.replayed,
        };
      case 'NOT_FOUND':
        throw this.notFound(id);
      case 'IDEMPOTENCY_MISMATCH':
        throw this.idempotencyMismatch();
      case 'READ_ONLY':
        throw this.readOnly();
      case 'AWAITING_REPLY':
        throw new BusinessException(
          'Aguarde a resposta da empresa antes de enviar mais mensagens.',
          'CONNECT_MESSAGE_AWAITING_REPLY',
        );
      case 'ATTACHMENT_LIMIT':
        throw new BaseException(
          {
            code: 'CONNECT_ATTACHMENT_LIMIT_REACHED',
            message: 'Limite diário de anexos atingido.',
            details: { retryAfterSeconds: outcome.retryAfterSeconds ?? 3600 },
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      case 'RATE_LIMITED':
        throw new BaseException(
          {
            code: 'CONNECT_MESSAGE_RATE_LIMITED',
            message: 'Muitas mensagens em pouco tempo.',
            details: { retryAfterSeconds: outcome.retryAfterSeconds ?? 600 },
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      default:
        throw new ForbiddenException('Envio não permitido.', 'FORBIDDEN');
    }
  }

  async report(
    viewer: ConversationViewer,
    id: string,
    input: ReportConnectConversationDto,
    idempotencyKey: string | undefined,
  ): Promise<ConnectConversationReportReadModel> {
    const key = requireKey(idempotencyKey);
    const note = input.note
      ? normalizeMessageBody(input.note).slice(0, 500)
      : null;
    const result = await this.repository.transaction(async (tx) => {
      await this.visible(tx, viewer, id);
      return this.repository.report(tx, {
        conversationId: id,
        side: viewer.side,
        partyId: viewer.side === 'PARTY' ? viewer.partyId : null,
        userId: viewer.side === 'COMPANY' ? viewer.userId : null,
        reportId: generateUuidV7(),
        messageId: input.messageId ?? null,
        reason: input.reason,
        note,
        key,
      });
    });
    if (result.outcome === 'MESSAGE_INVALID')
      throw new ValidationException(
        'Escolha uma mensagem da outra parte desta conversa.',
        { field: 'messageId' },
        'CONNECT_REPORT_INVALID',
      );
    if (result.outcome !== 'REPORTED' || !result.reportId)
      throw this.notFound(id);
    return { id: result.reportId, replayed: result.replayed };
  }

  /* ------------------------------------------------------------------ */
  /* Aparelhos do consumidor (push como sinalização)                      */
  /* ------------------------------------------------------------------ */

  async registerDevice(
    actor: PartyActor,
    input: RegisterConnectPartyDeviceDto,
  ): Promise<void> {
    const id = await this.repository.transaction((tx) =>
      this.repository.registerDevice(tx, {
        partyId: actor.partyId,
        deviceInstanceId: input.deviceInstanceId,
        platform: input.platform,
        token: input.token,
        tokenHash: sha256(input.token),
      }),
    );
    if (!id)
      throw new ForbiddenException('Sessão inválida.', 'PARTY_SESSION_INVALID');
  }

  async removeDevice(
    actor: PartyActor,
    deviceInstanceId: string,
  ): Promise<void> {
    await this.repository.transaction((tx) =>
      this.repository.removeDevice(tx, actor.partyId, deviceInstanceId),
    );
  }

  /* ------------------------------------------------------------------ */
  /* Internos                                                             */
  /* ------------------------------------------------------------------ */

  private async upload(
    conversationId: string,
    input: { dataUri: string; fileName?: string },
  ): Promise<{
    location: { bucket: string; objectKey: string };
    meta: Prisma.InputJsonObject;
  }> {
    let file;
    try {
      file = await processConversationFile(input, (raw, mime) =>
        this.images.optimize(raw, mime),
      );
    } catch (error) {
      if (error instanceof ConversationFileRejected)
        throw new ValidationException(
          error.reason === 'SIZE'
            ? 'O arquivo excede o tamanho permitido.'
            : error.reason === 'PAGES'
              ? `O PDF pode ter até ${CONVERSATION_FILE_LIMITS.maxPdfPages} páginas.`
              : 'Envie uma imagem (JPEG, PNG, WebP, HEIC) ou um PDF sem senha.',
          { field: 'attachment' },
          'CONNECT_ATTACHMENT_INVALID',
        );
      throw error;
    }
    const bucket =
      this.storageConfig.privateBucket ?? this.storageConfig.bucket;
    const attachmentId = generateUuidV7();
    const objectKey = `connect/conversations/${conversationId}/${attachmentId}.${file.extension}`;
    await this.storage.put({
      bucket,
      objectKey,
      body: file.body,
      mimeType: file.mimeType,
      cacheControl: 'private, no-store',
    });
    return {
      location: { bucket, objectKey },
      meta: {
        id: attachmentId,
        bucket,
        objectKey,
        mimeType: file.mimeType,
        byteSize: file.body.length,
        sha256: sha256(file.body),
        fileName: file.fileName,
        pageCount: file.pageCount,
      },
    };
  }

  private async forget(location: {
    bucket: string;
    objectKey: string;
  }): Promise<void> {
    await this.storage
      .remove({ bucket: location.bucket, objectKey: location.objectKey })
      .catch(() => undefined);
  }

  private async readMessage(
    viewer: ConversationViewer,
    conversationId: string,
    messageId: string,
  ): Promise<ConnectMessageReadModel> {
    return this.repository.transaction(async (tx) => {
      const conversation = await this.visible(tx, viewer, conversationId);
      const row = await this.repository.message(tx, conversationId, messageId);
      if (!row) throw this.notFound(conversationId);
      const attachments = await this.repository.attachments(tx, [row.id]);
      return this.message(viewer, conversation, row, attachments);
    });
  }

  private async visible(
    tx: Tx,
    viewer: ConversationViewer,
    id: string,
  ): Promise<ConversationRow> {
    return this.assertVisible(
      viewer,
      await this.repository.conversation(tx, id),
      id,
    );
  }

  /** RLS já filtrou; a checagem explícita é defesa em profundidade. */
  private assertVisible(
    viewer: ConversationViewer,
    row: ConversationRow | null,
    id: string,
  ): ConversationRow {
    if (
      !row ||
      (viewer.side === 'PARTY' && row.partyId !== viewer.partyId) ||
      (viewer.side === 'COMPANY' &&
        (row.organizationId !== viewer.organizationId ||
          !viewer.businessUnitIds.includes(row.businessUnitId)))
    )
      throw this.notFound(id);
    return row;
  }

  private summary(
    viewer: ConversationViewer,
    row: ConversationRow,
    unreadCount: number,
  ): ConnectConversationSummaryReadModel {
    return {
      id: row.id,
      contractVersion: row.contractVersion,
      status: row.status,
      statusReason: row.statusReason,
      statusLabel: STATUS_LABELS[row.status],
      canSend: row.status === 'OPEN',
      recipientId: row.recipientId,
      request: {
        id: row.requestId,
        code: row.requestCode,
        serviceCode: row.serviceCode,
        serviceLabel: taxonomyLabel('service', row.serviceCode),
        status: row.requestStatus,
      },
      counterpartLabel:
        viewer.side === 'PARTY'
          ? (row.targetName ?? 'Empresa do Orbit Connect')
          : 'Consumidor do Orbit Connect',
      companySlug: viewer.side === 'PARTY' ? row.targetSlug : null,
      lastSeq: row.lastSeq,
      lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
      unreadCount,
    };
  }

  private async detail(
    tx: Tx,
    viewer: ConversationViewer,
    row: ConversationRow,
  ): Promise<ConnectConversationReadModel> {
    const unread = await this.repository.unread(tx, viewer.side, [row.id]);
    return {
      ...this.summary(viewer, row, unread.get(row.id) ?? 0),
      partyLastReadSeq: row.partyLastReadSeq,
      companyLastReadSeq: row.companyLastReadSeq,
      hiddenMessageCount:
        viewer.side === 'COMPANY'
          ? await this.repository.hiddenForCompany(tx, row.id)
          : 0,
      privacyNotice:
        viewer.side === 'PARTY' ? PARTY_PRIVACY_NOTICE : COMPANY_PRIVACY_NOTICE,
      limits: {
        maxBodyLength: MESSAGE_BODY_MAX,
        maxAttachmentsPerMessage: 1,
        maxAttachmentBytes: CONVERSATION_FILE_LIMITS.maxInputBytes,
        acceptedMimeTypes: [...CONVERSATION_FILE_LIMITS.acceptedMimeTypes],
      },
      version: row.version,
    };
  }

  private message(
    viewer: ConversationViewer,
    conversation: ConversationRow,
    row: MessageRow,
    attachments: MessageAttachmentRow[],
  ): ConnectMessageReadModel {
    const mine = row.senderSide === viewer.side;
    const senderLabel =
      row.senderSide === 'SYSTEM'
        ? 'Orbit Connect'
        : mine
          ? 'Você'
          : row.senderSide === 'COMPANY'
            ? (conversation.targetName ?? 'Empresa')
            : 'Consumidor';
    return {
      id: row.id,
      contractVersion:
        row.contractVersion ?? CONNECT_CONVERSATION_CONTRACT_VERSION,
      seq: row.seq,
      kind: row.kind,
      senderSide: row.senderSide,
      mine,
      senderLabel,
      body: row.redactedAt ? null : row.body,
      systemCode: row.systemCode,
      systemText: row.systemCode ? (SYSTEM_TEXT[row.systemCode] ?? null) : null,
      proposalId: row.proposalId,
      redacted: row.redactedAt !== null,
      attachments: attachments
        .filter((file) => file.messageId === row.id)
        .map((file) => ({
          id: file.id,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          fileName: file.fileName,
          pageCount: file.pageCount,
        })),
      clientKey: mine ? row.clientKey : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private notFound(id: string) {
    return new BaseException(
      {
        code: 'CONNECT_CONVERSATION_NOT_FOUND',
        message: `Conversa ${id} não encontrada.`,
      },
      HttpStatus.NOT_FOUND,
    );
  }

  private readOnly() {
    return new ConflictException(
      'Esta conversa está somente para leitura.',
      'CONNECT_CONVERSATION_READ_ONLY',
    );
  }

  private idempotencyMismatch() {
    return new ConflictException(
      'Esta chave já foi usada com outro conteúdo.',
      'IDEMPOTENCY_MISMATCH',
    );
  }
}
