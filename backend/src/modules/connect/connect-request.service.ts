import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import {
  BaseException,
  BusinessException,
  ConflictException,
  EntityNotFoundException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import type { PartyActor } from '../party/party.types';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import { detectImageMime } from '../storage/image-signature';
import { STORAGE_CONFIG, type StorageConfig } from '../storage/storage.config';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage.types';
import { ConnectEligibilityService } from './connect-eligibility.service';
import { connectRegionalRequestsEnabled } from './connect-flags';
import type { ConnectActor } from './connect-profile.service';
import {
  CONNECT_REQUEST_FORM_VERSION,
  requestFormFor,
  requestForms,
  validateRequestDetails,
} from './connect-request-forms';
import type {
  ConnectInboxQueryDto,
  ConnectRequestListQueryDto,
  ConnectRequestSiteInputDto,
  CreateConnectRequestDto,
  DeclineConnectOpportunityDto,
  UpdateConnectRequestDto,
} from './connect-request.dto';
import type {
  ConnectOpportunityPageReadModel,
  ConnectOpportunityReadModel,
  ConnectRequestFormsReadModel,
  ConnectRequestHistoryReadModel,
  ConnectRequestPageReadModel,
  ConnectRequestReadModel,
} from './connect-request.read-models';
import {
  ConnectRequestRepository,
  type AttachmentRow,
  type DefinerOutcome,
  type EventRow,
  type RecipientRow,
  type RequestRow,
  type SiteRow,
} from './connect-request.repository';
import {
  CONNECT_TAXONOMY_VERSION,
  taxonomyLabel,
  taxonomySelectable,
  taxonomyService,
} from './connect-taxonomy';

/** Marca levantada pelo guard do CN-05 ao mexer numa oportunidade contratada. */
const CONTRACTED_MARK = 'CONNECT_OPPORTUNITY_CONTRACTED';
const contractedOpportunity = () =>
  new ConflictException(
    'Esta solicitação já foi contratada. Acompanhe pela contratação.',
    'CONNECT_OPPORTUNITY_CONTRACTED',
  );

/* Limites (contrato 03 §6, CN-03). Sessão sem atestação tem teto menor. */
export const REQUEST_LIMITS = {
  drafts: 5,
  open: 10,
  submittedPerDay: { ATTESTED: 5, LOW: 3 },
  attachments: 4,
} as const;
const REQUEST_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const RESPOND_WITHIN_MS = 72 * 60 * 60 * 1000;
const APPROX_PRECISION_M = 1100;

export const PRIVACY_NOTICE =
  'Não inclua nome, telefone, endereço, documentos ou rostos na descrição e nas fotos. A empresa vê o serviço, a descrição, as fotos e só a região aproximada; seus contatos não são compartilhados nesta etapa.';

const REQUEST_STATUS_LABELS: Record<RequestRow['status'], string> = {
  DRAFT: 'Rascunho',
  SUBMITTED: 'Enviada',
  CANCELLED: 'Cancelada',
  EXPIRED: 'Expirada',
  CLOSED: 'Encerrada',
};
const RECIPIENT_STATUS_LABELS: Record<RecipientRow['status'], string> = {
  DELIVERED: 'Nova',
  ACKNOWLEDGED: 'Em análise',
  DECLINED: 'Recusada',
  EXPIRED: 'Sem resposta',
  CANCELLED: 'Cancelada pelo consumidor',
};
const CONSUMER_RECIPIENT_LABELS: Record<RecipientRow['status'], string> = {
  DELIVERED: 'Entregue à empresa',
  ACKNOWLEDGED: 'A empresa está analisando',
  DECLINED: 'A empresa não pode atender',
  EXPIRED: 'A empresa não respondeu a tempo',
  CANCELLED: 'Cancelada',
};
const DECLINE_LABELS: Record<string, string> = {
  OUTSIDE_AREA: 'Fora da área de atendimento',
  NO_CAPACITY: 'Sem agenda no momento',
  SERVICE_NOT_PROVIDED: 'Serviço não realizado',
  INSUFFICIENT_INFORMATION: 'Informações insuficientes',
  OTHER: 'Outro motivo',
};

type Tx = Prisma.TransactionClient;

const ACTIVE_RECIPIENT = new Set(['DELIVERED', 'ACKNOWLEDGED']);

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function requireKey(key: string | undefined): string {
  const value = key?.trim() ?? '';
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(value))
    throw new ValidationException(
      'Envie o cabeçalho Idempotency-Key (8 a 100 caracteres).',
      { field: 'Idempotency-Key' },
    );
  return value;
}

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString(
    'base64url',
  );
}

function decodeCursor(
  cursor: string | undefined,
): { createdAt: Date; id: string } | undefined {
  if (!cursor) return undefined;
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(at ?? '');
  if (Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id ?? ''))
    throw new ValidationException('Cursor inválido.', { field: 'cursor' });
  return { createdAt, id: id! };
}

/**
 * Solicitações de serviço do Orbit Connect (CN-03).
 *
 * Uma solicitação NÃO é orçamento, contratação nem OS: não há preço, aceite
 * ou execução aqui, e nada é criado no ERP. O consumidor (Party, visitante
 * ou conta) cria um rascunho, envia a UMA empresa publicada (DIRECT) e
 * acompanha; a empresa vê a oportunidade na caixa profissional, registra
 * ciência ou recusa. Regional: só rascunho e contrato — o envio depende da
 * distribuição do CN-07 e fica desligado por flag.
 */
@Injectable()
export class ConnectRequestService {
  private readonly logger = new Logger(ConnectRequestService.name);

  constructor(
    private readonly repository: ConnectRequestRepository,
    private readonly eligibility: ConnectEligibilityService,
    private readonly images: ImageOptimizationService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Inject(STORAGE_CONFIG) private readonly storageConfig: StorageConfig,
  ) {}

  forms(): ConnectRequestFormsReadModel {
    const byCategory = Object.fromEntries(
      Object.entries(requestForms()).map(([category, fields]) => [
        category,
        fields.map((field) => ({
          key: field.key,
          label: field.label,
          kind: field.kind,
          required: field.required,
          ...(field.options
            ? { options: field.options.map((o) => ({ ...o })) }
            : {}),
        })),
      ]),
    );
    return {
      version: CONNECT_REQUEST_FORM_VERSION,
      byCategory,
      privacyNotice: PRIVACY_NOTICE,
      maxAttachments: REQUEST_LIMITS.attachments,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Consumidor                                                          */
  /* ------------------------------------------------------------------ */

  async create(
    actor: PartyActor,
    input: CreateConnectRequestDto,
    idempotencyKey: string | undefined,
  ): Promise<ConnectRequestReadModel> {
    const key = requireKey(idempotencyKey);
    const fields = this.fields(input, false);
    let target: { profileId: string; slug: string; name: string } | null = null;
    if (input.mode === 'DIRECT') {
      if (!input.targetSlug)
        throw new ValidationException('Escolha a empresa.', {
          field: 'targetSlug',
        });
      target = await this.resolveTarget(input.targetSlug, fields.serviceCode);
    } else if (input.targetSlug) {
      throw new ValidationException(
        'Solicitação regional não tem empresa escolhida.',
        { field: 'targetSlug' },
      );
    }
    if (input.site) this.checkSite(input.site);
    const payloadHash = hash({ ...input, key: undefined });
    const id = generateUuidV7();
    const result = await this.repository.transaction(async (tx) => {
      await this.repository.lockParty(tx, actor.partyId);
      const existing = await this.repository.byCreateKey(
        tx,
        actor.partyId,
        key,
      );
      if (existing) {
        if (existing.createPayloadHash !== payloadHash)
          throw new ConflictException(
            'Esta ação já foi enviada com outros dados.',
            'IDEMPOTENCY_MISMATCH',
          );
        return existing.id;
      }
      const quota = await this.repository.quota(tx, actor.partyId);
      if (quota.drafts >= REQUEST_LIMITS.drafts) throw this.limitReached();
      if (
        target &&
        (await this.repository.openForTarget(
          tx,
          actor.partyId,
          target.profileId,
        ))
      )
        throw new ConflictException(
          'Você já tem uma solicitação aberta para esta empresa.',
          'CONNECT_REQUEST_DUPLICATE_OPEN',
        );
      await this.repository.insertRequest(tx, {
        id,
        partyId: actor.partyId,
        mode: input.mode,
        targetProfileId: target?.profileId ?? null,
        targetSlug: target?.slug ?? null,
        targetName: target?.name ?? null,
        ...fields,
        details: fields.details,
        formVersion: CONNECT_REQUEST_FORM_VERSION,
        key,
        payloadHash,
        eventId: generateUuidV7(),
      });
      if (input.site)
        await this.repository.setSite(
          tx,
          id,
          actor.partyId,
          this.site(input.site),
        );
      return id;
    });
    return this.get(actor, result);
  }

  async update(
    actor: PartyActor,
    id: string,
    input: UpdateConnectRequestDto,
  ): Promise<ConnectRequestReadModel> {
    const fields = this.fields(input, false);
    await this.repository.transaction(async (tx) => {
      const current = await this.draft(tx, id);
      if (current.mode === 'DIRECT' && current.targetSlug)
        await this.resolveTarget(current.targetSlug, fields.serviceCode);
      if (
        !(await this.repository.updateDraft(tx, id, input.expectedVersion, {
          ...fields,
          details: fields.details,
        }))
      )
        throw this.versionConflict();
      await this.repository.partyEvent(
        tx,
        generateUuidV7(),
        id,
        actor.partyId,
        'UPDATED',
      );
    });
    return this.get(actor, id);
  }

  async setSite(
    actor: PartyActor,
    id: string,
    input: ConnectRequestSiteInputDto & { expectedVersion: number },
  ): Promise<ConnectRequestReadModel> {
    this.checkSite(input);
    await this.repository.transaction(async (tx) => {
      await this.draft(tx, id);
      if (!(await this.repository.bump(tx, id, input.expectedVersion)))
        throw this.versionConflict();
      await this.repository.setSite(tx, id, actor.partyId, this.site(input));
    });
    return this.get(actor, id);
  }

  async addAttachment(
    actor: PartyActor,
    id: string,
    expectedVersion: number,
    dataUri: string,
  ): Promise<ConnectRequestReadModel> {
    const match =
      /^data:(image\/jpeg|image\/png|image\/webp|image\/heic);base64,([A-Za-z0-9+/=]+)$/.exec(
        dataUri,
      );
    if (!match) throw this.attachmentInvalid();
    const raw = Buffer.from(match[2]!, 'base64');
    if (!raw.length || detectImageMime(raw) !== match[1])
      throw this.attachmentInvalid();
    let body: Buffer;
    try {
      // Reprocessa: remove EXIF/GPS, limita a 1920 px, converte para WebP.
      body = await this.images.optimize(raw, match[1]);
    } catch {
      throw this.attachmentInvalid();
    }
    const bucket =
      this.storageConfig.privateBucket ?? this.storageConfig.bucket;
    const attachmentId = generateUuidV7();
    const objectKey = `connect/requests/${id}/${attachmentId}.webp`;
    // Confere estado e vaga antes de subir o objeto (e de novo na escrita).
    await this.repository.transaction(async (tx) => {
      await this.draft(tx, id);
      if (
        (await this.repository.attachments(tx, id)).length >=
        REQUEST_LIMITS.attachments
      )
        throw this.attachmentInvalid();
    });
    await this.storage.put({
      bucket,
      objectKey,
      body,
      mimeType: 'image/webp',
      cacheControl: 'private, no-store',
    });
    try {
      await this.repository.transaction(async (tx) => {
        await this.draft(tx, id);
        const existing = await this.repository.attachments(tx, id);
        if (existing.length >= REQUEST_LIMITS.attachments)
          throw this.attachmentInvalid();
        const used = new Set(existing.map((row) => row.position));
        const position = [0, 1, 2, 3].find((slot) => !used.has(slot))!;
        if (!(await this.repository.bump(tx, id, expectedVersion)))
          throw this.versionConflict();
        await this.repository.insertAttachment(tx, {
          id: attachmentId,
          requestId: id,
          partyId: actor.partyId,
          bucket,
          objectKey,
          mimeType: 'image/webp',
          byteSize: body.length,
          sha256: createHash('sha256').update(body).digest('hex'),
          position,
        });
      });
    } catch (error) {
      await this.storage.remove({ bucket, objectKey }).catch(() => undefined);
      throw error;
    }
    return this.get(actor, id);
  }

  async removeAttachment(
    actor: PartyActor,
    id: string,
    attachmentId: string,
    expectedVersion: number,
  ): Promise<ConnectRequestReadModel> {
    await this.repository.transaction(async (tx) => {
      await this.draft(tx, id);
      const row = await this.repository.attachment(tx, id, attachmentId);
      if (!row) throw new EntityNotFoundException('Attachment', attachmentId);
      if (!(await this.repository.bump(tx, id, expectedVersion)))
        throw this.versionConflict();
      await this.repository.deleteAttachment(tx, row);
    });
    return this.get(actor, id);
  }

  async submit(
    actor: PartyActor,
    id: string,
    expectedVersion: number,
    idempotencyKey: string | undefined,
  ): Promise<ConnectRequestReadModel> {
    const key = requireKey(idempotencyKey);
    const current = await this.repository.transaction((tx) =>
      this.repository.request(tx, id),
    );
    if (!current) throw this.notFound(id);
    if (current.status === 'DRAFT') {
      if (
        current.mode === 'REGIONAL' &&
        !connectRegionalRequestsEnabled(process.env)
      )
        throw new ForbiddenException(
          'O pedido regional ainda não está disponível.',
          'CONNECT_REGIONAL_UNAVAILABLE',
        );
      const { invalid } = validateRequestDetails(
        current.serviceCode,
        current.details,
        true,
      );
      if (invalid.length)
        throw new ValidationException(
          'Complete as informações do serviço.',
          { fields: invalid.map((key) => `details.${key}`) },
          'CONNECT_REQUEST_INCOMPLETE',
        );
      // Revalidação comercial ao vivo (contrato do CN-02); a função de
      // envio repete tudo no banco, sob bloqueio, no mesmo instante.
      if (current.targetProfileId)
        await this.eligibility.assertDiscoverable(current.targetProfileId);
    }
    const now = Date.now();
    const outcome = await this.repository.transaction(async (tx) => {
      await this.repository.lockParty(tx, actor.partyId);
      const locked = await this.repository.request(tx, id);
      if (!locked) throw this.notFound(id);
      if (locked.status === 'DRAFT') {
        const quota = await this.repository.quota(tx, actor.partyId);
        const perDay =
          actor.assurance === 'ATTESTED'
            ? REQUEST_LIMITS.submittedPerDay.ATTESTED
            : REQUEST_LIMITS.submittedPerDay.LOW;
        if (quota.submittedDay >= perDay || quota.open >= REQUEST_LIMITS.open)
          throw this.limitReached();
        if (
          locked.targetProfileId &&
          (await this.repository.openForTarget(
            tx,
            actor.partyId,
            locked.targetProfileId,
            id,
          ))
        )
          throw new ConflictException(
            'Você já tem uma solicitação aberta para esta empresa.',
            'CONNECT_REQUEST_DUPLICATE_OPEN',
          );
      }
      return this.repository.submit(tx, {
        requestId: id,
        partyId: actor.partyId,
        expectedVersion,
        key,
        expiresAt: new Date(now + REQUEST_TTL_MS),
        respondBy: new Date(now + RESPOND_WITHIN_MS),
      });
    });
    this.raiseFor(outcome, id, 'SUBMITTED');
    return this.get(actor, id);
  }

  async cancel(
    actor: PartyActor,
    id: string,
    expectedVersion: number,
    idempotencyKey: string | undefined,
  ): Promise<ConnectRequestReadModel> {
    const key = requireKey(idempotencyKey);
    const outcome = await this.repository.transaction((tx) =>
      this.repository.cancel(tx, {
        requestId: id,
        partyId: actor.partyId,
        expectedVersion,
        key,
      }),
    );
    this.raiseFor(outcome, id, 'CANCELLED');
    return this.get(actor, id);
  }

  async list(
    actor: PartyActor,
    query: ConnectRequestListQueryDto,
  ): Promise<ConnectRequestPageReadModel> {
    const limit = query.limit ?? 20;
    return this.repository.transaction(async (tx) => {
      const rows = await this.repository.partyRequests(
        tx,
        actor.partyId,
        limit + 1,
        decodeCursor(query.cursor),
      );
      const page = rows.slice(0, limit);
      const recipients = await this.repository.recipientsOf(
        tx,
        page.map((row) => row.id),
      );
      return {
        items: page.map((row) =>
          this.consumerView(
            row,
            recipients.filter((r) => r.requestId === row.id),
            null,
            [],
          ),
        ),
        nextCursor:
          rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
      };
    });
  }

  async get(actor: PartyActor, id: string): Promise<ConnectRequestReadModel> {
    return this.repository.transaction(async (tx) => {
      const row = await this.repository.request(tx, id);
      if (!row || row.partyId !== actor.partyId) throw this.notFound(id);
      const [site, attachments, recipients, events] = await Promise.all([
        this.repository.site(tx, id),
        this.repository.attachments(tx, id),
        this.repository.recipientsOf(tx, [id]),
        this.repository.events(tx, id),
      ]);
      const view = this.consumerView(row, recipients, site, attachments);
      view.history = events
        .filter((event) => event.action !== 'UPDATED')
        .map((event) => this.history(event, 'CONSUMER'));
      return view;
    });
  }

  async consumerAttachment(
    actor: PartyActor,
    id: string,
    attachmentId: string,
  ): Promise<{ body: Buffer; mimeType: string }> {
    const row = await this.repository.transaction(async (tx) => {
      const request = await this.repository.request(tx, id);
      if (!request || request.partyId !== actor.partyId) return null;
      return this.repository.attachment(tx, id, attachmentId);
    });
    if (!row) throw new EntityNotFoundException('Attachment', attachmentId);
    return this.content(row);
  }

  /* ------------------------------------------------------------------ */
  /* Empresa                                                             */
  /* ------------------------------------------------------------------ */

  async inbox(
    actor: ConnectActor,
    query: ConnectInboxQueryDto,
  ): Promise<ConnectOpportunityPageReadModel> {
    const units = this.units(actor, query.businessUnitId);
    const limit = query.limit ?? 20;
    return this.repository.transaction(async (tx) => {
      const rows = await this.repository.inbox(tx, {
        organizationId: actor.organizationId,
        businessUnitIds: units,
        statuses: query.status ? [query.status] : null,
        serviceCode: query.serviceCode ?? null,
        limit: limit + 1,
        before: decodeCursor(query.cursor),
      });
      const page = rows.slice(0, limit);
      return {
        items: page.map((row) =>
          this.companyView(row, row.request, row.attachmentCount),
        ),
        nextCursor:
          rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
      };
    });
  }

  async opportunity(
    actor: ConnectActor,
    id: string,
  ): Promise<ConnectOpportunityReadModel> {
    return this.repository.transaction(async (tx) => {
      const recipient = await this.companyRecipient(tx, actor, id);
      await this.repository.markViewed(
        tx,
        recipient,
        actor.userId,
        generateUuidV7(),
      );
      return this.companyDetail(tx, id);
    });
  }

  async acknowledge(
    actor: ConnectActor,
    id: string,
    expectedVersion: number,
    idempotencyKey: string | undefined,
  ): Promise<ConnectOpportunityReadModel> {
    const key = requireKey(idempotencyKey);
    const recipient = await this.repository.transaction((tx) =>
      this.companyRecipient(tx, actor, id),
    );
    // Revalidação comercial: registrar ciência é agir comercialmente.
    const eligibility = await this.eligibility.evaluate(
      recipient.organizationId,
      recipient.businessUnitId,
    );
    if (!eligibility.eligible)
      throw new ForbiddenException(
        'A assinatura atual não permite responder pelo Orbit Connect.',
        'CONNECT_NOT_ELIGIBLE',
      );
    return this.respond(actor, id, {
      expectedVersion,
      key,
      action: 'ACKNOWLEDGED',
      reason: null,
      note: null,
    });
  }

  async decline(
    actor: ConnectActor,
    id: string,
    input: DeclineConnectOpportunityDto,
    idempotencyKey: string | undefined,
  ): Promise<ConnectOpportunityReadModel> {
    const key = requireKey(idempotencyKey);
    return this.respond(actor, id, {
      expectedVersion: input.expectedVersion,
      key,
      action: 'DECLINED',
      reason: input.reason,
      note: input.note?.trim() || null,
    });
  }

  async companyAttachment(
    actor: ConnectActor,
    id: string,
    attachmentId: string,
  ): Promise<{ body: Buffer; mimeType: string }> {
    const row = await this.repository.transaction(async (tx) => {
      const recipient = await this.companyRecipient(tx, actor, id);
      if (!ACTIVE_RECIPIENT.has(recipient.status)) return null;
      return this.repository.attachment(tx, recipient.requestId, attachmentId);
    });
    if (!row) throw new EntityNotFoundException('Attachment', attachmentId);
    return this.content(row);
  }

  /* ------------------------------------------------------------------ */
  /* Internos                                                            */
  /* ------------------------------------------------------------------ */

  private async respond(
    actor: ConnectActor,
    id: string,
    input: {
      expectedVersion: number;
      key: string;
      action: 'ACKNOWLEDGED' | 'DECLINED';
      reason: string | null;
      note: string | null;
    },
  ): Promise<ConnectOpportunityReadModel> {
    return this.repository
      .transaction(async (tx) => {
        const recipient = await this.companyRecipient(tx, actor, id);
        if (
          await this.repository.respondedWith(tx, id, input.action, input.key)
        )
          return this.companyDetail(tx, id);
        const request = await this.repository.request(tx, recipient.requestId);
        const allowed =
          request?.status === 'SUBMITTED' &&
          (input.action === 'ACKNOWLEDGED'
            ? recipient.status === 'DELIVERED'
            : ACTIVE_RECIPIENT.has(recipient.status));
        if (!allowed) throw this.transitionInvalid();
        if (
          !(await this.repository.respond(tx, {
            recipient,
            expectedVersion: input.expectedVersion,
            action: input.action,
            userId: actor.userId,
            reason: input.reason,
            note: input.note,
            key: input.key,
            eventId: generateUuidV7(),
          }))
        )
          throw this.versionConflict();
        return this.companyDetail(tx, id);
      })
      .catch((error: unknown) => {
        // CN-05: o banco impede recusar uma oportunidade já contratada.
        if (String((error as Error)?.message).includes(CONTRACTED_MARK))
          throw contractedOpportunity();
        throw error;
      });
  }

  private async companyRecipient(
    tx: Tx,
    actor: ConnectActor,
    id: string,
  ): Promise<RecipientRow> {
    const recipient = await this.repository.recipient(tx, id);
    if (
      !recipient ||
      recipient.organizationId !== actor.organizationId ||
      !actor.businessUnitIds.includes(recipient.businessUnitId)
    )
      throw this.notFound(id);
    return recipient;
  }

  private async companyDetail(
    tx: Tx,
    id: string,
  ): Promise<ConnectOpportunityReadModel> {
    const recipient = (await this.repository.recipient(tx, id))!;
    const request = await this.repository.request(tx, recipient.requestId);
    if (!request) throw this.notFound(id);
    const active = ACTIVE_RECIPIENT.has(recipient.status);
    const [attachments, events] = await Promise.all([
      active
        ? this.repository.attachments(tx, request.id)
        : Promise.resolve([] as AttachmentRow[]),
      this.repository.events(tx, request.id),
    ]);
    const view = this.companyView(recipient, request, attachments.length);
    view.attachments = attachments.map((row) =>
      this.attachmentView(
        row,
        `/api/v1/connect/company/opportunities/${id}/attachments/${row.id}`,
      ),
    );
    view.history = events
      .filter((event) => event.recipientId === id)
      .map((event) => this.history(event, 'COMPANY'));
    return view;
  }

  private companyView(
    recipient: RecipientRow,
    request: RequestRow,
    attachmentCount: number,
  ): ConnectOpportunityReadModel {
    const active = ACTIVE_RECIPIENT.has(recipient.status);
    const open = active && request.status === 'SUBMITTED';
    return {
      id: recipient.id,
      businessUnitId: recipient.businessUnitId,
      status: recipient.status,
      statusLabel: RECIPIENT_STATUS_LABELS[recipient.status],
      version: recipient.version,
      consumerLabel: 'Consumidor do Orbit Connect',
      receivedAt: recipient.createdAt,
      respondBy: recipient.respondBy,
      viewedAt: recipient.viewedAt,
      acknowledgedAt: recipient.acknowledgedAt,
      declinedAt: recipient.declinedAt,
      declineReason: recipient.declineReason,
      declineNote: recipient.declineNote,
      request: {
        code: request.code,
        status: request.status,
        mode: request.mode,
        service: this.service(request.serviceCode),
        equipment: this.equipment(request.equipmentType),
        equipmentCount: request.equipmentCount,
        // Fora do conjunto ativo a empresa guarda só o desfecho.
        description: active ? request.description : null,
        detailLines: this.detailLines(request),
        localityLabel: active ? request.localityLabel : null,
        approxLocation:
          active &&
          request.approxLatitude !== null &&
          request.approxLongitude !== null
            ? {
                latitude: Number(request.approxLatitude),
                longitude: Number(request.approxLongitude),
                precisionM: APPROX_PRECISION_M,
              }
            : null,
        submittedAt: request.submittedAt,
        expiresAt: request.expiresAt,
        closeReason: request.closeReason,
      },
      attachmentCount: active ? attachmentCount : 0,
      // Contratada (CN-05), a oportunidade não é mais recusável.
      allowedActions:
        open && !request.contracted
          ? recipient.status === 'DELIVERED'
            ? ['ACKNOWLEDGE', 'DECLINE']
            : ['DECLINE']
          : [],
    };
  }

  private consumerView(
    row: RequestRow,
    recipients: RecipientRow[],
    site: SiteRow | null,
    attachments: AttachmentRow[],
  ): ConnectRequestReadModel {
    const target =
      row.targetSlug && row.targetName
        ? { slug: row.targetSlug, name: row.targetName }
        : null;
    const delivery =
      row.status === 'DRAFT'
        ? 'NOT_SENT'
        : row.status !== 'SUBMITTED'
          ? 'ENDED'
          : recipients.length
            ? 'DELIVERED'
            : 'AWAITING_DISTRIBUTION';
    const allowedActions =
      row.status === 'DRAFT'
        ? [
            'EDIT',
            ...(row.mode === 'DIRECT' ||
            connectRegionalRequestsEnabled(process.env)
              ? ['SUBMIT']
              : []),
            'CANCEL',
          ]
        : row.status === 'SUBMITTED' && !row.contracted
          ? ['CANCEL']
          : [];
    return {
      id: row.id,
      code: row.code,
      mode: row.mode,
      status: row.status,
      statusLabel: row.contracted
        ? 'Contratada'
        : REQUEST_STATUS_LABELS[row.status],
      closeReason: row.closeReason,
      delivery,
      contracted: row.contracted,
      version: row.version,
      target,
      service: this.service(row.serviceCode),
      equipment: this.equipment(row.equipmentType),
      equipmentCount: row.equipmentCount,
      description: row.description,
      details: (row.details ?? {}) as Record<string, unknown>,
      detailLines: this.detailLines(row),
      localityLabel: row.localityLabel,
      site: site
        ? {
            latitude: Number(site.latitude),
            longitude: Number(site.longitude),
            source: site.source,
            accuracyM: site.accuracyM,
          }
        : null,
      attachments: attachments.map((a) =>
        this.attachmentView(
          a,
          `/api/v1/connect/requests/${row.id}/attachments/${a.id}`,
        ),
      ),
      recipients: recipients.map((r) => ({
        status: r.status,
        statusLabel: CONSUMER_RECIPIENT_LABELS[r.status],
        company: target,
        respondBy: r.respondBy,
        viewedAt: r.viewedAt,
        acknowledgedAt: r.acknowledgedAt,
        declinedAt: r.declinedAt,
        declineReason: r.declineReason,
        declineNote: r.declineNote,
      })),
      allowedActions,
      submittedAt: row.submittedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private attachmentView(row: AttachmentRow, contentPath: string) {
    return {
      id: row.id,
      position: row.position,
      byteSize: row.byteSize,
      mimeType: row.mimeType,
      contentPath,
    };
  }

  private history(
    event: EventRow,
    audience: 'CONSUMER' | 'COMPANY',
  ): ConnectRequestHistoryReadModel {
    const consumer = audience === 'CONSUMER';
    const labels: Record<string, string> = {
      CREATED: 'Solicitação criada',
      SUBMITTED: 'Solicitação enviada',
      DELIVERED: consumer ? 'Entregue à empresa' : 'Oportunidade recebida',
      VIEWED: consumer ? 'A empresa abriu a solicitação' : 'Visualizada',
      ACKNOWLEDGED: consumer
        ? 'A empresa está analisando'
        : 'Ciência registrada',
      DECLINED: consumer ? 'A empresa não pode atender' : 'Recusada',
      CANCELLED:
        event.reason === 'PARTY_ERASED'
          ? 'Cancelada: dados apagados a pedido do titular'
          : consumer
            ? 'Cancelada por você'
            : 'Cancelada pelo consumidor',
      EXPIRED:
        event.reason === 'NO_RESPONSE'
          ? consumer
            ? 'A empresa não respondeu a tempo'
            : 'Prazo de resposta encerrado'
          : event.reason === 'DRAFT_ABANDONED'
            ? 'Rascunho expirado'
            : 'Prazo da solicitação encerrado',
      CLOSED:
        event.reason === 'RECIPIENT_DECLINED'
          ? 'Encerrada: a empresa não pode atender'
          : 'Encerrada: sem resposta da empresa',
      OWNERSHIP_MERGED: 'Transferida para a sua conta',
      ERASED: 'Dados pessoais apagados',
    };
    return {
      action: event.action,
      label: labels[event.action] ?? event.action,
      actor:
        event.actorKind === 'PARTY'
          ? 'CONSUMER'
          : event.actorKind === 'USER'
            ? 'COMPANY'
            : 'SYSTEM',
      reason:
        event.action === 'DECLINED' && event.reason
          ? (DECLINE_LABELS[event.reason] ?? event.reason)
          : event.reason,
      at: event.createdAt,
    };
  }

  private detailLines(row: RequestRow) {
    const details = (row.details ?? {}) as Record<string, unknown>;
    return requestFormFor(row.serviceCode)
      .filter((field) => details[field.key] !== undefined)
      .map((field) => {
        const value = details[field.key];
        const label = (code: unknown) =>
          field.options?.find((o) => o.code === code)?.label ?? String(code);
        return {
          key: field.key,
          label: field.label,
          value:
            field.kind === 'BOOLEAN'
              ? value
                ? 'Sim'
                : 'Não'
              : Array.isArray(value)
                ? value.map(label).join(', ')
                : label(value),
        };
      });
  }

  private service(code: string) {
    return { code, label: taxonomyLabel('service', code) };
  }

  private equipment(code: string | null) {
    return code ? { code, label: taxonomyLabel('equipment', code) } : null;
  }

  private fields(
    input: {
      serviceCode: string;
      equipmentType?: string;
      equipmentCount?: number;
      description?: string;
      details?: Record<string, unknown>;
      localityLabel?: string;
    },
    requireComplete: boolean,
  ) {
    const service = taxonomyService(input.serviceCode);
    if (!service || !taxonomySelectable('service', input.serviceCode))
      throw this.taxonomyInvalid('serviceCode');
    if (
      input.equipmentType &&
      (!taxonomySelectable('equipment', input.equipmentType) ||
        (service.equipmentTypes.length > 0 &&
          !service.equipmentTypes.includes(input.equipmentType)))
    )
      throw this.taxonomyInvalid('equipmentType');
    const { details, invalid } = validateRequestDetails(
      input.serviceCode,
      input.details ?? {},
      requireComplete,
    );
    if (invalid.length)
      throw new ValidationException(
        'Escolha opções da lista do Orbit Connect.',
        { fields: invalid.map((key) => `details.${key}`) },
        'CONNECT_TAXONOMY_INVALID',
      );
    const locality = input.localityLabel?.replace(/\s+/g, ' ').trim();
    return {
      serviceCode: input.serviceCode,
      taxonomyVersion: CONNECT_TAXONOMY_VERSION,
      equipmentType: input.equipmentType ?? null,
      equipmentCount: input.equipmentCount ?? null,
      description: (input.description ?? '').trim(),
      details,
      localityLabel: locality ? locality : null,
    };
  }

  private async resolveTarget(slug: string, serviceCode: string) {
    const target = await this.repository.publicTarget(slug);
    if (!target)
      throw new ForbiddenException(
        'Este perfil não está disponível no Orbit Connect.',
        'CONNECT_PROFILE_UNAVAILABLE',
      );
    await this.eligibility.assertDiscoverable(target.profileId);
    const snapshot = (target.snapshot ?? {}) as {
      displayName?: string;
      services?: { serviceCode?: string }[];
    };
    if (!(snapshot.services ?? []).some((s) => s.serviceCode === serviceCode))
      throw new BusinessException(
        'Esta empresa não oferece o serviço escolhido.',
        'CONNECT_REQUEST_SERVICE_NOT_OFFERED',
      );
    return {
      profileId: target.profileId,
      slug,
      name: (snapshot.displayName ?? slug).slice(0, 120),
    };
  }

  private async draft(tx: Tx, id: string): Promise<RequestRow> {
    const row = await this.repository.request(tx, id);
    if (!row) throw this.notFound(id);
    if (row.status !== 'DRAFT') throw this.transitionInvalid();
    return row;
  }

  private checkSite(site: ConnectRequestSiteInputDto): void {
    if (site.source === 'DEVICE_GPS' && !site.accuracyM)
      throw new ValidationException(
        'A localização do aparelho precisa da precisão (até 100 m).',
        { field: 'site.accuracyM' },
        'CONNECT_LOCATION_INVALID',
      );
    if (site.source === 'MAP_PIN' && site.accuracyM)
      throw new ValidationException(
        'Ponto marcado no mapa não tem precisão de GPS.',
        { field: 'site.accuracyM' },
        'CONNECT_LOCATION_INVALID',
      );
    const inBrazil =
      site.longitude >= -74.5 &&
      site.longitude <= -28.5 &&
      site.latitude >= -34.5 &&
      site.latitude <= 5.5;
    if (!inBrazil)
      throw new ValidationException(
        'O local precisa estar no Brasil.',
        { field: 'site' },
        'CONNECT_LOCATION_INVALID',
      );
  }

  private site(site: ConnectRequestSiteInputDto): SiteRow {
    return {
      latitude: site.latitude,
      longitude: site.longitude,
      source: site.source,
      accuracyM: site.source === 'DEVICE_GPS' ? (site.accuracyM ?? null) : null,
    };
  }

  private units(actor: ConnectActor, requested?: string): string[] {
    if (requested && !actor.businessUnitIds.includes(requested))
      throw new ForbiddenException(
        'Você não tem acesso a esta unidade.',
        'CONNECT_UNIT_FORBIDDEN',
      );
    const units = requested ? [requested] : [...actor.businessUnitIds];
    if (!units.length)
      throw new ForbiddenException(
        'Nenhuma unidade disponível para o Connect.',
        'CONNECT_UNIT_FORBIDDEN',
      );
    return units;
  }

  private async content(
    row: AttachmentRow,
  ): Promise<{ body: Buffer; mimeType: string }> {
    const body = await this.storage.get({
      bucket: row.bucket,
      objectKey: row.objectKey,
    });
    return { body, mimeType: row.mimeType };
  }

  private raiseFor(
    result: DefinerOutcome,
    id: string,
    success: 'SUBMITTED' | 'CANCELLED',
  ): void {
    if (result.outcome === success) return;
    switch (result.outcome) {
      case 'NOT_FOUND':
        throw this.notFound(id);
      case 'CONTRACTED':
        throw contractedOpportunity();
      case 'VERSION_CONFLICT':
        throw this.versionConflict();
      case 'INVALID_STATE':
        throw this.transitionInvalid();
      case 'SITE_REQUIRED':
      case 'LOCALITY_REQUIRED':
      case 'DESCRIPTION_REQUIRED':
        throw new ValidationException(
          'Complete a solicitação antes de enviar.',
          {
            field: {
              SITE_REQUIRED: 'site',
              LOCALITY_REQUIRED: 'localityLabel',
              DESCRIPTION_REQUIRED: 'description',
            }[result.outcome],
          },
          'CONNECT_REQUEST_INCOMPLETE',
        );
      case 'PROFILE_UNAVAILABLE':
        throw new ForbiddenException(
          'Este perfil não está disponível no Orbit Connect.',
          'CONNECT_PROFILE_UNAVAILABLE',
        );
      case 'NOT_ACCEPTING':
        throw new BusinessException(
          'Esta empresa não está recebendo solicitações.',
          'CONNECT_REQUEST_NOT_ACCEPTING',
        );
      case 'SERVICE_NOT_OFFERED':
      case 'EQUIPMENT_NOT_OFFERED':
        throw new BusinessException(
          'Esta empresa não oferece o serviço ou o equipamento escolhido.',
          'CONNECT_REQUEST_SERVICE_NOT_OFFERED',
        );
      case 'OUTSIDE_COVERAGE':
        throw new BusinessException(
          'Esta empresa não atende o local informado.',
          'CONNECT_REQUEST_OUTSIDE_COVERAGE',
        );
      default:
        this.logger.error(
          JSON.stringify({ stage: 'connect-request', outcome: result.outcome }),
        );
        throw this.transitionInvalid();
    }
  }

  private notFound(id: string) {
    return new BaseException(
      {
        code: 'CONNECT_REQUEST_NOT_FOUND',
        message: `Solicitação ${id} não encontrada.`,
      },
      HttpStatus.NOT_FOUND,
    );
  }

  private versionConflict() {
    return new ConflictException(
      'A solicitação foi alterada em outra tela.',
      'CONNECT_REQUEST_VERSION_CONFLICT',
    );
  }

  private transitionInvalid() {
    return new ConflictException(
      'Esta ação não está disponível no estado atual.',
      'CONNECT_REQUEST_TRANSITION_INVALID',
    );
  }

  private taxonomyInvalid(field: string) {
    return new ValidationException(
      'Escolha opções da lista do Orbit Connect.',
      { field },
      'CONNECT_TAXONOMY_INVALID',
    );
  }

  private attachmentInvalid() {
    return new ValidationException(
      'Envie até 4 fotos válidas.',
      undefined,
      'CONNECT_REQUEST_ATTACHMENT_INVALID',
    );
  }

  private limitReached() {
    return new BaseException(
      {
        code: 'CONNECT_REQUEST_LIMIT_REACHED',
        message: 'Limite de solicitações atingido.',
        details: { retryAfterSeconds: 3600 },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
