import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';

type Tx = PrismaTransactionClient;

export interface RequestRow {
  id: string;
  partyId: string;
  code: string;
  mode: 'DIRECT' | 'REGIONAL';
  status: 'DRAFT' | 'SUBMITTED' | 'CANCELLED' | 'EXPIRED' | 'CLOSED';
  closeReason: string | null;
  targetProfileId: string | null;
  targetSlug: string | null;
  targetName: string | null;
  serviceCode: string;
  taxonomyVersion: string;
  equipmentType: string | null;
  equipmentCount: number | null;
  description: string;
  details: Prisma.JsonValue;
  formVersion: number;
  localityLabel: string | null;
  approxLatitude: number | null;
  approxLongitude: number | null;
  submittedAt: Date | null;
  expiresAt: Date | null;
  cancelledAt: Date | null;
  closedAt: Date | null;
  createPayloadHash: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  /**
   * CN-05: há contratação ativa visível a quem lê (o consumidor ou a empresa
   * contratada). Tira recusa e cancelamento das ações oferecidas.
   */
  contracted: boolean;
}

export interface SiteRow {
  latitude: number;
  longitude: number;
  source: 'MAP_PIN' | 'DEVICE_GPS';
  accuracyM: number | null;
}

export interface RecipientRow {
  id: string;
  requestId: string;
  organizationId: string;
  businessUnitId: string;
  profileId: string;
  status: 'DELIVERED' | 'ACKNOWLEDGED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
  respondBy: Date;
  viewedAt: Date | null;
  acknowledgedAt: Date | null;
  declinedAt: Date | null;
  declineReason: string | null;
  declineNote: string | null;
  closedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface EventRow {
  id: string;
  recipientId: string | null;
  organizationId: string | null;
  actorKind: 'PARTY' | 'USER' | 'SYSTEM';
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  createdAt: Date;
}

export interface AttachmentRow {
  id: string;
  requestId: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  position: number;
  createdAt: Date;
}

export interface InboxRow extends RecipientRow {
  request: RequestRow;
  attachmentCount: number;
}

export interface OutboxItem {
  id: string;
  kind: 'REQUEST_DELIVERED' | 'REQUEST_CANCELLED';
  requestId: string;
  recipientId: string | null;
  organizationId: string;
  businessUnitId: string;
  code: string;
  serviceCode: string;
}

export interface DefinerOutcome {
  outcome: string;
  replayed: boolean;
}

const REQUEST_COLUMNS = Prisma.sql`
  r.id, r.party_id AS "partyId", r.code, r.mode, r.status, r.close_reason AS "closeReason",
  r.target_profile_id AS "targetProfileId", r.target_slug AS "targetSlug", r.target_name AS "targetName",
  r.service_code AS "serviceCode", r.taxonomy_version AS "taxonomyVersion",
  r.equipment_type AS "equipmentType", r.equipment_count AS "equipmentCount",
  r.description, r.details, r.form_version AS "formVersion", r.locality_label AS "localityLabel",
  postgis.ST_Y(r.approx_location::postgis.geometry) AS "approxLatitude",
  postgis.ST_X(r.approx_location::postgis.geometry) AS "approxLongitude",
  r.submitted_at AS "submittedAt", r.expires_at AS "expiresAt", r.cancelled_at AS "cancelledAt",
  r.closed_at AS "closedAt", r.create_payload_hash AS "createPayloadHash", r.version,
  r.created_at AS "createdAt", r.updated_at AS "updatedAt",
  EXISTS (SELECT 1 FROM connect_contracts c WHERE c.request_id = r.id AND c.status = 'ACTIVE') AS contracted`;

const RECIPIENT_COLUMNS = Prisma.sql`
  rr.id, rr.request_id AS "requestId", rr.organization_id AS "organizationId",
  rr.business_unit_id AS "businessUnitId", rr.profile_id AS "profileId", rr.status,
  rr.respond_by AS "respondBy", rr.viewed_at AS "viewedAt", rr.acknowledged_at AS "acknowledgedAt",
  rr.declined_at AS "declinedAt", rr.decline_reason AS "declineReason", rr.decline_note AS "declineNote",
  rr.closed_at AS "closedAt", rr.version, rr.created_at AS "createdAt", rr.updated_at AS "updatedAt"`;

/**
 * Dados das solicitações do Connect (CN-03).
 *
 * Três portas, de propósito:
 * - `RlsTransaction` com o contexto da requisição (PARTY para o consumidor,
 *   tenant para a empresa): a política é a cerca, os WHERE daqui só filtram;
 * - funções SECURITY DEFINER chamadas DENTRO dessa transação para o que
 *   cruza consumidor e empresa (enviar, cancelar, encerrar), que revalidam
 *   tudo no banco e gravam histórico e aviso juntos;
 * - funções definer fora de transação para o worker (prazos, avisos e
 *   remoção de objetos), que não têm contexto de usuário.
 */
@Injectable()
export class ConnectRequestRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
  ) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.rls.run(work, { timeout: 20_000, maxWait: 5_000 });
  }

  /* ------------------------------------------------------------------ */
  /* Consumidor (contexto PARTY)                                          */
  /* ------------------------------------------------------------------ */

  /** Serializa criações e envios do mesmo Party (cotas exatas). */
  async lockParty(tx: Tx, partyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('connect-request:' || ${partyId}))`;
  }

  async quota(tx: Tx, partyId: string) {
    const [row] = await tx.$queryRaw<
      { drafts: number; submittedDay: number; open: number }[]
    >`
      SELECT
        count(*) FILTER (WHERE status = 'DRAFT')::int AS drafts,
        count(*) FILTER (WHERE submitted_at > statement_timestamp() - interval '24 hours')::int AS "submittedDay",
        count(*) FILTER (WHERE status = 'SUBMITTED')::int AS open
        FROM connect_requests WHERE party_id = ${partyId}::uuid`;
    return row ?? { drafts: 0, submittedDay: 0, open: 0 };
  }

  async openForTarget(
    tx: Tx,
    partyId: string,
    profileId: string,
    except?: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM connect_requests
       WHERE party_id = ${partyId}::uuid AND target_profile_id = ${profileId}::uuid
         AND status = 'SUBMITTED' AND (${except ?? null}::uuid IS NULL OR id <> ${except ?? null}::uuid)
       LIMIT 1`;
    return rows.length > 0;
  }

  async byCreateKey(tx: Tx, partyId: string, key: string) {
    const rows = await tx.$queryRaw<RequestRow[]>`
      SELECT ${REQUEST_COLUMNS} FROM connect_requests r
       WHERE r.party_id = ${partyId}::uuid AND r.create_idempotency_key = ${key}`;
    return rows[0] ?? null;
  }

  async insertRequest(
    tx: Tx,
    row: {
      id: string;
      partyId: string;
      mode: 'DIRECT' | 'REGIONAL';
      targetProfileId: string | null;
      targetSlug: string | null;
      targetName: string | null;
      serviceCode: string;
      taxonomyVersion: string;
      equipmentType: string | null;
      equipmentCount: number | null;
      description: string;
      details: Prisma.InputJsonValue;
      formVersion: number;
      localityLabel: string | null;
      key: string;
      payloadHash: string;
      eventId: string;
    },
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO connect_requests (id, party_id, mode, target_profile_id, target_slug, target_name,
        service_code, taxonomy_version, equipment_type, equipment_count, description, details,
        form_version, locality_label, create_idempotency_key, create_payload_hash)
      VALUES (${row.id}::uuid, ${row.partyId}::uuid, ${row.mode}, ${row.targetProfileId}::uuid,
        ${row.targetSlug}, ${row.targetName}, ${row.serviceCode}, ${row.taxonomyVersion},
        ${row.equipmentType}, ${row.equipmentCount}::smallint, ${row.description},
        ${JSON.stringify(row.details)}::jsonb, ${row.formVersion}::smallint, ${row.localityLabel},
        ${row.key}, ${row.payloadHash})`;
    await this.partyEvent(tx, row.eventId, row.id, row.partyId, 'CREATED');
  }

  async partyEvent(
    tx: Tx,
    id: string,
    requestId: string,
    partyId: string,
    action: 'CREATED' | 'UPDATED',
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, to_status)
      VALUES (${id}::uuid, ${requestId}::uuid, ${partyId}::uuid, 'PARTY', ${action}, 'DRAFT')`;
  }

  /** Edita um rascunho com concorrência otimista. false = versão vencida. */
  async updateDraft(
    tx: Tx,
    id: string,
    expectedVersion: number,
    patch: {
      serviceCode: string;
      taxonomyVersion: string;
      equipmentType: string | null;
      equipmentCount: number | null;
      description: string;
      details: Prisma.InputJsonValue;
      localityLabel: string | null;
    },
  ): Promise<boolean> {
    const changed = await tx.$executeRaw`
      UPDATE connect_requests
         SET service_code = ${patch.serviceCode}, taxonomy_version = ${patch.taxonomyVersion},
             equipment_type = ${patch.equipmentType}, equipment_count = ${patch.equipmentCount}::smallint,
             description = ${patch.description}, details = ${JSON.stringify(patch.details)}::jsonb,
             locality_label = ${patch.localityLabel},
             version = version + 1, updated_at = clock_timestamp()
       WHERE id = ${id}::uuid AND status = 'DRAFT' AND version = ${expectedVersion}`;
    return changed === 1;
  }

  /** Mexe só na versão (ponto e anexos também contam como edição). */
  async bump(tx: Tx, id: string, expectedVersion: number): Promise<boolean> {
    const changed = await tx.$executeRaw`
      UPDATE connect_requests SET version = version + 1, updated_at = clock_timestamp()
       WHERE id = ${id}::uuid AND status = 'DRAFT' AND version = ${expectedVersion}`;
    return changed === 1;
  }

  async setSite(
    tx: Tx,
    requestId: string,
    partyId: string,
    site: SiteRow,
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO connect_request_sites (request_id, party_id, point, source, accuracy_m)
      VALUES (${requestId}::uuid, ${partyId}::uuid,
        postgis.ST_SetSRID(postgis.ST_MakePoint(${site.longitude}, ${site.latitude}), 4326)::postgis.geography,
        ${site.source}, ${site.accuracyM}::int)
      ON CONFLICT (request_id) DO UPDATE
        SET point = EXCLUDED.point, source = EXCLUDED.source, accuracy_m = EXCLUDED.accuracy_m,
            updated_at = clock_timestamp()`;
  }

  async request(tx: Tx, id: string): Promise<RequestRow | null> {
    const rows = await tx.$queryRaw<RequestRow[]>`
      SELECT ${REQUEST_COLUMNS} FROM connect_requests r WHERE r.id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  async site(tx: Tx, requestId: string): Promise<SiteRow | null> {
    const rows = await tx.$queryRaw<SiteRow[]>`
      SELECT postgis.ST_Y(point::postgis.geometry) AS latitude,
             postgis.ST_X(point::postgis.geometry) AS longitude,
             source, accuracy_m AS "accuracyM"
        FROM connect_request_sites WHERE request_id = ${requestId}::uuid`;
    return rows[0] ?? null;
  }

  async partyRequests(
    tx: Tx,
    partyId: string,
    limit: number,
    before?: { createdAt: Date; id: string },
  ): Promise<RequestRow[]> {
    return tx.$queryRaw<RequestRow[]>`
      SELECT ${REQUEST_COLUMNS} FROM connect_requests r
       WHERE r.party_id = ${partyId}::uuid
         AND (${before?.createdAt ?? null}::timestamptz IS NULL
              OR (r.created_at, r.id) < (${before?.createdAt ?? null}::timestamptz, ${before?.id ?? null}::uuid))
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ${limit}`;
  }

  recipientsOf(tx: Tx, requestIds: readonly string[]): Promise<RecipientRow[]> {
    if (!requestIds.length) return Promise.resolve([]);
    return tx.$queryRaw<RecipientRow[]>`
      SELECT ${RECIPIENT_COLUMNS} FROM connect_request_recipients rr
       WHERE rr.request_id = ANY(${requestIds as string[]}::uuid[])
       ORDER BY rr.created_at, rr.id`;
  }

  events(tx: Tx, requestId: string): Promise<EventRow[]> {
    return tx.$queryRaw<EventRow[]>`
      SELECT id, recipient_id AS "recipientId", organization_id AS "organizationId",
             actor_kind AS "actorKind", action, from_status AS "fromStatus", to_status AS "toStatus",
             reason, created_at AS "createdAt"
        FROM connect_request_events WHERE request_id = ${requestId}::uuid
       ORDER BY seq`;
  }

  attachments(tx: Tx, requestId: string): Promise<AttachmentRow[]> {
    return tx.$queryRaw<AttachmentRow[]>`
      SELECT id, request_id AS "requestId", bucket, object_key AS "objectKey", mime_type AS "mimeType",
             byte_size AS "byteSize", sha256, position, created_at AS "createdAt"
        FROM connect_request_attachments WHERE request_id = ${requestId}::uuid
       ORDER BY position`;
  }

  async attachment(tx: Tx, requestId: string, id: string) {
    const rows = await tx.$queryRaw<AttachmentRow[]>`
      SELECT id, request_id AS "requestId", bucket, object_key AS "objectKey", mime_type AS "mimeType",
             byte_size AS "byteSize", sha256, position, created_at AS "createdAt"
        FROM connect_request_attachments
       WHERE request_id = ${requestId}::uuid AND id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  async insertAttachment(
    tx: Tx,
    row: Omit<AttachmentRow, 'createdAt'> & { partyId: string },
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO connect_request_attachments (id, request_id, party_id, bucket, object_key, mime_type,
        byte_size, sha256, position)
      VALUES (${row.id}::uuid, ${row.requestId}::uuid, ${row.partyId}::uuid, ${row.bucket}, ${row.objectKey},
        ${row.mimeType}, ${row.byteSize}::int, ${row.sha256}, ${row.position}::smallint)`;
  }

  /** Remove a linha e agenda o objeto para remoção, na mesma transação. */
  async deleteAttachment(tx: Tx, row: AttachmentRow): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM connect_request_attachments WHERE id = ${row.id}::uuid`;
    await this.forget(tx, row.bucket, row.objectKey);
  }

  async forget(tx: Tx, bucket: string, objectKey: string): Promise<void> {
    await tx.$executeRaw`SELECT app_connect_storage_forget(${bucket}, ${objectKey})`;
  }

  async submit(
    tx: Tx,
    input: {
      requestId: string;
      partyId: string;
      expectedVersion: number;
      key: string;
      expiresAt: Date;
      respondBy: Date;
    },
  ): Promise<DefinerOutcome> {
    const [row] = await tx.$queryRaw<DefinerOutcome[]>`
      SELECT * FROM app_connect_request_submit(${input.requestId}::uuid, ${input.partyId}::uuid,
        ${input.expectedVersion}::int, ${input.key}, ${input.expiresAt}::timestamptz,
        ${input.respondBy}::timestamptz)`;
    return row!;
  }

  async cancel(
    tx: Tx,
    input: {
      requestId: string;
      partyId: string;
      expectedVersion: number;
      key: string;
    },
  ): Promise<DefinerOutcome> {
    const [row] = await tx.$queryRaw<DefinerOutcome[]>`
      SELECT * FROM app_connect_request_cancel(${input.requestId}::uuid, ${input.partyId}::uuid,
        ${input.expectedVersion}::int, ${input.key})`;
    return row!;
  }

  /* ------------------------------------------------------------------ */
  /* Empresa (contexto do tenant)                                         */
  /* ------------------------------------------------------------------ */

  async inbox(
    tx: Tx,
    filter: {
      organizationId: string;
      businessUnitIds: readonly string[];
      statuses: readonly string[] | null;
      serviceCode: string | null;
      limit: number;
      before?: { createdAt: Date; id: string };
    },
  ): Promise<InboxRow[]> {
    const rows = await tx.$queryRaw<
      (RecipientRow & { request: RequestRow; attachmentCount: number })[]
    >`
      SELECT ${RECIPIENT_COLUMNS},
             (SELECT to_jsonb(x) FROM (SELECT ${REQUEST_COLUMNS} FROM connect_requests r WHERE r.id = rr.request_id) x) AS request,
             (SELECT count(*)::int FROM connect_request_attachments a WHERE a.request_id = rr.request_id) AS "attachmentCount"
        FROM connect_request_recipients rr
       WHERE rr.organization_id = ${filter.organizationId}::uuid
         AND rr.business_unit_id = ANY(${filter.businessUnitIds as string[]}::uuid[])
         AND (${filter.statuses as string[] | null}::text[] IS NULL OR rr.status = ANY(${filter.statuses as string[] | null}::text[]))
         AND (${filter.serviceCode}::text IS NULL OR EXISTS (
               SELECT 1 FROM connect_requests r WHERE r.id = rr.request_id AND r.service_code = ${filter.serviceCode}))
         AND (${filter.before?.createdAt ?? null}::timestamptz IS NULL
              OR (rr.created_at, rr.id) < (${filter.before?.createdAt ?? null}::timestamptz, ${filter.before?.id ?? null}::uuid))
       ORDER BY rr.created_at DESC, rr.id DESC
       LIMIT ${filter.limit}`;
    return rows.map((row) => ({ ...row, request: reviveRequest(row.request) }));
  }

  async recipient(tx: Tx, id: string): Promise<RecipientRow | null> {
    const rows = await tx.$queryRaw<RecipientRow[]>`
      SELECT ${RECIPIENT_COLUMNS} FROM connect_request_recipients rr WHERE rr.id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  async markViewed(
    tx: Tx,
    recipient: RecipientRow,
    userId: string,
    eventId: string,
  ) {
    const changed = await tx.$executeRaw`
      UPDATE connect_request_recipients SET viewed_at = clock_timestamp()
       WHERE id = ${recipient.id}::uuid AND viewed_at IS NULL`;
    if (changed === 1)
      await tx.$executeRaw`
        INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id,
          business_unit_id, actor_kind, actor_user_id, action, to_status)
        SELECT ${eventId}::uuid, rr.request_id, rr.id, rr.party_id, rr.organization_id, rr.business_unit_id,
               'USER', ${userId}::uuid, 'VIEWED', rr.status
          FROM connect_request_recipients rr WHERE rr.id = ${recipient.id}::uuid`;
  }

  /** Repetição da mesma resposta (mesma chave) já gravada? */
  async respondedWith(
    tx: Tx,
    recipientId: string,
    action: string,
    key: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM connect_request_events e
       WHERE e.recipient_id = ${recipientId}::uuid AND e.action = ${action} AND e.idempotency_key = ${key}`;
    return rows.length > 0;
  }

  /**
   * Ciência ou recusa pela empresa: escreve sob RLS do tenant (a política e
   * o gatilho de estados são a cerca) e deriva o estado da solicitação pela
   * função definer — nunca por parâmetro.
   */
  async respond(
    tx: Tx,
    input: {
      recipient: RecipientRow;
      expectedVersion: number;
      action: 'ACKNOWLEDGED' | 'DECLINED';
      userId: string;
      reason: string | null;
      note: string | null;
      key: string;
      eventId: string;
    },
  ): Promise<boolean> {
    const changed =
      input.action === 'ACKNOWLEDGED'
        ? await tx.$executeRaw`
            UPDATE connect_request_recipients
               SET status = 'ACKNOWLEDGED', acknowledged_at = clock_timestamp(),
                   acknowledged_by_user_id = ${input.userId}::uuid, viewed_at = coalesce(viewed_at, clock_timestamp()),
                   version = version + 1, updated_at = clock_timestamp()
             WHERE id = ${input.recipient.id}::uuid AND version = ${input.expectedVersion} AND status = 'DELIVERED'`
        : await tx.$executeRaw`
            UPDATE connect_request_recipients
               SET status = 'DECLINED', declined_at = clock_timestamp(), declined_by_user_id = ${input.userId}::uuid,
                   decline_reason = ${input.reason}, decline_note = ${input.note},
                   viewed_at = coalesce(viewed_at, clock_timestamp()), closed_at = clock_timestamp(),
                   version = version + 1, updated_at = clock_timestamp()
             WHERE id = ${input.recipient.id}::uuid AND version = ${input.expectedVersion}
               AND status IN ('DELIVERED', 'ACKNOWLEDGED')`;
    if (changed !== 1) return false;
    await tx.$executeRaw`
      INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id,
        business_unit_id, actor_kind, actor_user_id, action, from_status, to_status, reason, idempotency_key)
      SELECT ${input.eventId}::uuid, rr.request_id, rr.id, rr.party_id, rr.organization_id, rr.business_unit_id,
             'USER', ${input.userId}::uuid, ${input.action}, ${input.recipient.status}, rr.status, ${input.reason},
             ${input.key}
        FROM connect_request_recipients rr WHERE rr.id = ${input.recipient.id}::uuid`;
    await tx.$queryRaw`SELECT app_connect_request_sync(${input.recipient.requestId}::uuid)`;
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Resolução pública do destino e worker                                */
  /* ------------------------------------------------------------------ */

  async publicTarget(slug: string) {
    const rows = await this.prisma.$queryRaw<
      { profileId: string; snapshot: Prisma.JsonValue }[]
    >`SELECT "profileId", snapshot FROM app_connect_public_profile(${slug})`;
    return rows[0] ?? null;
  }

  expire(limit: number) {
    return this.prisma.$queryRaw<
      { recipients: number; requests: number; drafts: number }[]
    >`SELECT * FROM app_connect_request_expire(${limit}::int)`;
  }

  claimOutbox(limit: number): Promise<OutboxItem[]> {
    return this.prisma.$queryRaw<OutboxItem[]>`
      SELECT * FROM app_connect_request_outbox_claim(${limit}::int)`;
  }

  async outboxDone(id: string, error: string | null): Promise<void> {
    await this.prisma
      .$executeRaw`SELECT app_connect_request_outbox_done(${id}::uuid, ${error})`;
  }

  tombstones(limit: number) {
    return this.prisma.$queryRaw<
      { id: string; bucket: string; objectKey: string }[]
    >`SELECT * FROM app_connect_storage_tombstones(${limit}::int)`;
  }

  async tombstoneDone(id: string): Promise<void> {
    await this.prisma
      .$executeRaw`SELECT app_connect_storage_tombstone_done(${id}::uuid)`;
  }

  /**
   * Quem da empresa recebe o aviso: proprietário da organização e membros
   * ativos da unidade cuja permissão efetiva inclui `connect.request.read`
   * (ou `*`). Lido no contexto da organização (worker, ator SYSTEM).
   */
  noticeRecipients(
    tx: Tx,
    organizationId: string,
    businessUnitId: string,
  ): Promise<{ userId: string }[]> {
    return tx.$queryRaw<{ userId: string }[]>`
      SELECT DISTINCT u.id AS "userId"
        FROM users u
        JOIN organization_memberships m ON m.user_id = u.id AND m.organization_id = ${organizationId}::uuid
        JOIN roles ro ON ro.id = m.role_id
        JOIN organizations o ON o.id = m.organization_id
       WHERE u.status = 'ACTIVE' AND u.deleted_at IS NULL
         AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
         AND (o.owner_user_id = u.id
              OR ((CASE WHEN m.uses_custom_access THEN m.custom_permissions ELSE ro.permissions END)
                    && ARRAY['connect.request.read', '*']::varchar[]
                  AND EXISTS (SELECT 1 FROM business_unit_memberships bm
                               WHERE bm.user_id = u.id AND bm.business_unit_id = ${businessUnitId}::uuid
                                 AND bm.status = 'ACTIVE' AND bm.deleted_at IS NULL)))
       ORDER BY u.id
       LIMIT 50`;
  }
}

/** `to_jsonb` devolve datas como texto; o resto do código espera Date. */
function reviveRequest(raw: RequestRow): RequestRow {
  const date = (value: unknown) =>
    value === null || value === undefined ? null : new Date(value as string);
  return {
    ...raw,
    submittedAt: date(raw.submittedAt),
    expiresAt: date(raw.expiresAt),
    cancelledAt: date(raw.cancelledAt),
    closedAt: date(raw.closedAt),
    createdAt: date(raw.createdAt)!,
    updatedAt: date(raw.updatedAt)!,
  };
}
