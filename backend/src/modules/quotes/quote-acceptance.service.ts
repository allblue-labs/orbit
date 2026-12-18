import type { DocumentExportService } from '../document-exports/document-export.service';
import { TenantOperationPolicy } from '../tenant-operations/tenant-operation.policy';
import { Injectable } from '@nestjs/common';
import {
  buildSignatureEvidence,
  signatureEvidenceLines,
  type SignatureRequestOrigin,
} from '../../common/signature-evidence';
import { Prisma, type QuoteAcceptanceLink } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { PrismaService, RlsTransaction } from '../../database';
import { RequestContext, RequestContextStorage } from '../../context';
import {
  ConflictException,
  EntityNotFoundException,
  ValidationException,
} from '../../exceptions';
import { HashHelper } from '../../helpers';
import { generateUuidV7 } from '../../utils';
import type { UUID } from '../../contracts';
import type { CustomerPortalActor } from '../customer-portal/customer-portal.types';
import { FileObjectService } from '../storage/file-object.service';
import { QuoteService } from './quote.service';
import { QuoteMapper } from './quote.mapper';
import { QuoteRepository, SIGNED_ACCEPTANCE } from './quote.repository';
import { QuoteAcceptedDocumentService } from './quote-accepted-document.service';
import type { QuoteAcceptanceResponseDto } from './quote-acceptance.dto';
import type {
  QuoteAcceptanceReadModel,
  QuoteAcceptanceSnapshot,
  QuoteCustomerDecision,
  QuotePortalProposalReadModel,
} from './quote-acceptance.read-models';

interface LinkContext {
  link_id: UUID;
  organization_id: UUID;
  business_unit_id: UUID;
  quote_id: UUID;
  customerId?: UUID;
}

interface ResponseOrigin {
  ip?: string;
  userAgent?: string;
  origin?: SignatureRequestOrigin;
}

@Injectable()
export class QuoteAcceptanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
    private readonly contexts: RequestContextStorage,
    private readonly quotes: QuoteService,
    private readonly repository: QuoteRepository,
    private readonly mapper: QuoteMapper,
    private readonly files: FileObjectService,
    private readonly acceptedDocuments: QuoteAcceptedDocumentService,
    private readonly operational: TenantOperationPolicy,
  ) {}

  async create(id: string, organizationId: string, actorId: string) {
    let quote = await this.quotes.get(id, organizationId);
    if (quote.status === 'DRAFT')
      quote = await this.quotes.send(id, organizationId, actorId);
    if (quote.status !== 'SENT')
      throw new ConflictException(
        'Somente propostas prontas para análise podem receber um link de aceite.',
      );
    const detail = this.mapper.detail(quote);
    const document = await this.quotes.document(id, organizationId);
    const snapshot: QuoteAcceptanceSnapshot = {
      code: detail.code,
      title: detail.title,
      introText: detail.introText,
      notes: detail.notes,
      customerName: detail.customer.displayName,
      emitterName: detail.businessUnit.name,
      validUntil: detail.validUntil,
      currency: detail.currency,
      subtotal: detail.subtotal,
      discount: detail.discount,
      total: detail.total,
      serviceAddress: detail.serviceAddress?.summary ?? null,
      equipment: detail.assets.map(({ name, identifier, location }) => ({
        name,
        identifier,
        location,
      })),
      items: detail.items.map(
        ({
          description,
          quantity,
          unit,
          unitPrice,
          discount,
          total,
          notes,
        }) => ({
          description,
          quantity,
          unit,
          unitPrice,
          discount,
          total,
          notes,
        }),
      ),
    };
    const stored = await this.files.store({
      organizationId,
      businessUnitId: detail.businessUnit.id,
      namespace: 'attachments',
      fileName: document.fileName,
      mimeType: 'application/pdf',
      body: document.bytes,
      createdById: actorId,
      metadata: { purpose: 'QUOTE_CUSTOMER_ACCEPTANCE', quoteId: id },
    });
    const token = randomBytes(48).toString('base64url');
    const expiresAt = new Date(
      Math.min(
        Date.now() + 72 * 3600_000,
        quote.validUntil ? quote.validUntil.getTime() + 86400_000 : Infinity,
      ),
    );
    await this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM quotes WHERE id=${id}::uuid AND organization_id=${organizationId}::uuid FOR UPDATE`;
      const current = await tx.quote.findFirst({
        where: { id, organizationId, deletedAt: null },
      });
      if (
        !current ||
        current.status !== 'SENT' ||
        current.updatedAt.getTime() !== quote.updatedAt.getTime()
      )
        throw new ConflictException(
          'A proposta mudou durante a geração. Atualize e gere um novo link.',
        );
      await tx.quoteAcceptanceLink.updateMany({
        where: {
          quoteId: id,
          organizationId,
          respondedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      await tx.quoteAcceptanceLink.create({
        data: {
          organizationId,
          businessUnitId: detail.businessUnit.id,
          quoteId: id,
          tokenHash: HashHelper.sha256(token),
          quoteVersion: quote.updatedAt,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          documentFileId: stored.id,
          expiresAt,
          createdById: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId,
          businessUnitId: detail.businessUnit.id,
          userId: actorId,
          action: 'QUOTE_ACCEPTANCE_LINK_CREATED',
          entityType: 'QUOTE',
          entityId: id,
          after: {
            expiresAt: expiresAt.toISOString(),
            documentSha256: stored.sha256,
          },
        },
      });
    });
    return { token, expiresAt: expiresAt.toISOString(), code: detail.code };
  }

  async requestInApp(id: string, organizationId: string, actorId: string) {
    const quote = await this.quotes.get(id, organizationId);
    const { pending, customerAppAccess } = await this.rls.run(async (tx) => ({
      pending:
        quote.status === 'SENT'
          ? await tx.quoteAcceptanceLink.findFirst({
              where: {
                organizationId,
                quoteId: id,
                quoteVersion: quote.updatedAt,
                revokedAt: null,
                respondedAt: null,
                expiresAt: { gt: new Date() },
              },
              select: { expiresAt: true },
            })
          : null,
      customerAppAccess:
        (await tx.customerPortalIdentity.count({
          where: {
            organizationId,
            customerId: quote.customer.id,
            status: { in: ['ACTIVE', 'INVITED'] },
            disabledAt: null,
          },
        })) > 0,
    }));
    // O app e o link público são dois canais para a mesma proposta.
    const expiresAt =
      pending?.expiresAt.toISOString() ??
      (await this.create(id, organizationId, actorId)).expiresAt;
    return { customerAppAccess, expiresAt };
  }

  async latest(id: string, organizationId: string) {
    await this.quotes.get(id, organizationId);
    return this.rls.run(async (tx) => {
      const link = await tx.quoteAcceptanceLink.findFirst({
        where: { quoteId: id, organizationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!link) return null;
      return {
        state: (await this.view(link, tx)).state,
        expiresAt: link.expiresAt.toISOString(),
        decision: link.decision,
        signerName: link.signerName,
        respondedAt: link.respondedAt?.toISOString() ?? null,
        reason: link.reason,
      };
    });
  }

  read(token: string) {
    return this.scoped(token, async (tx, context) =>
      this.view(await this.link(tx, context), tx),
    );
  }

  document(token: string) {
    return this.scoped(token, (tx, context) => this.buildDocument(tx, context));
  }

  async listForPortal(actor: CustomerPortalActor): Promise<{
    pending: QuotePortalProposalReadModel[];
    signed: QuotePortalProposalReadModel[];
  }> {
    const own = this.portalScope(actor);
    const now = new Date();
    const select = {
      id: true,
      snapshot: true,
      quoteVersion: true,
      expiresAt: true,
      respondedAt: true,
      signerName: true,
      quote: { select: { updatedAt: true } },
    } satisfies Prisma.QuoteAcceptanceLinkSelect;
    const orderBy = [
      { createdAt: 'desc' },
      { id: 'desc' },
    ] satisfies Prisma.QuoteAcceptanceLinkOrderByWithRelationInput[];
    const [pending, signed] = await this.rls.run(async (tx) => {
      const pending = await tx.quoteAcceptanceLink.findMany({
        where: {
          ...own,
          quote: { ...own.quote, status: 'SENT' },
          revokedAt: null,
          respondedAt: null,
          expiresAt: { gt: now },
        },
        select,
        orderBy,
        take: 100,
      });
      const signed = await tx.quoteAcceptanceLink.findMany({
        where: {
          ...own,
          ...SIGNED_ACCEPTANCE,
        },
        select,
        orderBy,
        take: 100,
      });
      return [pending, signed] as const;
    });
    const summarize = (
      row: (typeof pending)[number],
    ): QuotePortalProposalReadModel => {
      const { code, title, emitterName, total, currency } =
        row.snapshot as unknown as QuoteAcceptanceSnapshot;
      return {
        id: row.id,
        code,
        title,
        emitterName,
        total,
        currency,
        expiresAt: row.expiresAt.toISOString(),
        signedAt: row.respondedAt?.toISOString() ?? null,
        signerName: row.signerName,
      };
    };
    return {
      pending: pending
        .filter(
          (row) => row.quoteVersion.getTime() === row.quote.updatedAt.getTime(),
        )
        .map(summarize),
      signed: signed.map(summarize),
    };
  }

  async documentForPortal(actor: CustomerPortalActor, id: string) {
    const hash = await this.portalHash(actor, id);
    return this.scopedHash(
      hash,
      (tx, context) => this.buildDocument(tx, context),
      actor,
    );
  }

  async approveForPortal(
    actor: CustomerPortalActor,
    id: string,
    input: Omit<
      QuoteAcceptanceResponseDto,
      'decision' | 'reason' | 'signerEmail'
    >,
    origin: SignatureRequestOrigin,
  ) {
    return this.respondForPortal(
      actor,
      id,
      { ...input, decision: 'APPROVE' },
      origin,
    );
  }

  async respondForPortal(
    actor: CustomerPortalActor,
    id: string,
    input: Omit<QuoteAcceptanceResponseDto, 'signerEmail'>,
    origin: SignatureRequestOrigin,
  ) {
    const hash = await this.portalHash(actor, id);
    return this.respondByHash(
      hash,
      input,
      {
        origin,
        ip: origin.ip ?? undefined,
        userAgent: origin.userAgent ?? undefined,
      },
      actor,
    );
  }

  /**
   * Pede a exportação assíncrona do documento do link (202).
   *
   * O token abre o contexto do tenant (`scoped`), como na rota síncrona; a
   * exportação é gravada e enfileirada na transação desse contexto — sob o
   * RLS forçado de `document_exports`, nunca fora dele.
   */
  requestDocumentExport(token: string, exports: DocumentExportService) {
    return this.scoped(token, async (tx, context) => {
      const link = await this.link(tx, context);
      const view = await this.view(link, tx);
      if (!['AVAILABLE', 'COMPLETED'].includes(view.state))
        throw new ConflictException(
          'Este link não permite baixar a proposta. Peça um link atualizado.',
          'QUOTE_PROPOSAL_UNAVAILABLE',
        );
      return exports.request(
        {
          kind: 'QUOTE_ACCEPTED',
          entityId: context.quote_id,
          businessUnitId: context.business_unit_id,
          acceptanceLinkId: context.link_id,
        },
        tx,
      );
    });
  }

  /** Situação da exportação, só se ela for deste link. */
  documentExportStatus(
    token: string,
    exportId: string,
    exports: DocumentExportService,
  ) {
    return this.scoped(token, (tx, context) =>
      exports.statusForAcceptanceLink(exportId, context.link_id, tx),
    );
  }

  /**
   * O documento a partir do link, para o worker de exportação.
   *
   * Roda no contexto do tenant reaberto pelo worker; o link é lido sob RLS e
   * o documento sai pelo mesmo caminho da rota pública.
   */
  documentForLink(linkId: string) {
    return this.rls.runAmbient(async (tx) => {
      const link = await tx.quoteAcceptanceLink.findFirst({
        where: { id: linkId },
        select: {
          id: true,
          organizationId: true,
          businessUnitId: true,
          quoteId: true,
        },
      });
      if (!link) throw new EntityNotFoundException('Proposta');
      return this.buildDocument(tx, {
        link_id: link.id as UUID,
        organization_id: link.organizationId as UUID,
        business_unit_id: link.businessUnitId as UUID,
        quote_id: link.quoteId as UUID,
      });
    });
  }

  /** A cópia aprovada é a mesma no portal, no link e na área da empresa. */
  async documentForStaff(quoteId: string, organizationId: string) {
    const accepted = await this.rls.run(async (tx) => {
      const link = await tx.quoteAcceptanceLink.findFirst({
        where: {
          quoteId,
          organizationId,
          quote: { deletedAt: null },
          ...SIGNED_ACCEPTANCE,
        },
        orderBy: [{ respondedAt: 'desc' }, { id: 'desc' }],
      });
      return link ? this.renderDocument(tx, link) : null;
    });
    return accepted ?? this.quotes.document(quoteId, organizationId);
  }

  private async buildDocument(
    tx: Prisma.TransactionClient,
    context: LinkContext,
  ) {
    const link = await this.link(tx, context);
    const view = await this.view(link, tx);
    if (!['AVAILABLE', 'COMPLETED'].includes(view.state))
      throw new ConflictException(
        'Este link não permite baixar a proposta. Peça um link atualizado.',
        'QUOTE_PROPOSAL_UNAVAILABLE',
      );
    return this.renderDocument(tx, link);
  }

  private async renderDocument(
    tx: Prisma.TransactionClient,
    link: QuoteAcceptanceLink,
  ) {
    const file = await tx.storageFile.findFirstOrThrow({
      where: {
        id: link.documentFileId,
        organizationId: link.organizationId,
        status: 'AVAILABLE',
      },
    });
    let bytes = await this.files.read(file.bucket, file.objectKey);
    if (FileObjectService.hash(bytes) !== file.sha256)
      throw new ConflictException(
        'Não foi possível conferir o documento enviado.',
        'QUOTE_DOCUMENT_INTEGRITY',
      );
    const signed =
      link.decision === 'APPROVE' &&
      link.respondedAt &&
      link.signatureFileId &&
      link.consentAccepted;
    if (signed) {
      const signatureFile = await tx.storageFile.findFirstOrThrow({
        where: {
          id: link.signatureFileId!,
          organizationId: link.organizationId,
          status: 'AVAILABLE',
          mimeType: { in: ['image/png', 'image/webp'] },
        },
      });
      const signature = await this.files.read(
        signatureFile.bucket,
        signatureFile.objectKey,
      );
      if (FileObjectService.hash(signature) !== signatureFile.sha256)
        throw new ConflictException(
          'Não foi possível conferir a assinatura do cliente.',
          'QUOTE_DOCUMENT_INTEGRITY',
        );
      bytes = await this.acceptedDocuments.renderInPlace(bytes, {
        code: (link.snapshot as unknown as QuoteAcceptanceSnapshot).code,
        signerName: link.signerName!,
        signedAt: link.respondedAt!,
        originalSha256: file.sha256,
        signature,
        identityLines: signatureEvidenceLines(link.signatureEvidence),
      });
    }
    return {
      bytes,
      mimeType: 'application/pdf' as const,
      fileName: `orcamento-${(link.snapshot as unknown as QuoteAcceptanceSnapshot).code.replace(/[^A-Za-z0-9_-]/g, '_')}${signed ? '-assinado' : ''}.pdf`,
    };
  }

  async respond(
    token: string,
    input: QuoteAcceptanceResponseDto,
    evidence: ResponseOrigin,
  ) {
    return this.respondByHash(this.tokenHash(token), input, evidence);
  }

  private async respondByHash(
    hash: string,
    input: QuoteAcceptanceResponseDto,
    evidence: ResponseOrigin,
    actor?: CustomerPortalActor,
  ) {
    if (input.decision !== 'APPROVE' && (input.reason?.trim().length ?? 0) < 5)
      throw new ValidationException(
        'Explique o motivo da recusa ou o que precisa ser alterado (ao menos 5 caracteres).',
      );
    let signature: Buffer | undefined;
    if (input.decision === 'APPROVE') {
      if (input.consentAccepted !== true)
        throw new ValidationException(
          'Confirme que leu e autoriza esta proposta antes de assinar.',
        );
      if (!input.signatureBase64)
        throw new ValidationException(
          'Desenhe sua assinatura para aprovar o orçamento.',
        );
      signature = Buffer.from(
        input.signatureBase64.replace(/^data:image\/png;base64,/, ''),
        'base64',
      );
      try {
        const metadata = await sharp(signature, {
          limitInputPixels: 4_000_000,
        }).metadata();
        if (metadata.format !== 'png' || signature.length > 525000)
          throw new Error('invalid');
      } catch {
        throw new ValidationException(
          'A assinatura precisa ser uma imagem PNG válida de até 512 KB.',
        );
      }
    }
    const accept = async (
      tx: Prisma.TransactionClient,
      context: LinkContext,
    ) => {
      await this.operational.assertOperational();
      // Mesma ordem de locks da geração; conteúdo e resposta são decididos juntos.
      await tx.$executeRaw`SELECT id FROM quotes WHERE id=${context.quote_id}::uuid AND organization_id=${context.organization_id}::uuid FOR UPDATE`;
      await tx.$executeRaw`SELECT id FROM quote_acceptance_links WHERE id=${context.link_id}::uuid FOR UPDATE`;
      const link = await this.link(tx, context);
      const before = await this.view(link, tx);
      if (before.state === 'COMPLETED') {
        if (before.response?.decision !== input.decision)
          throw new ConflictException(
            'Uma resposta diferente já foi registrada para esta proposta.',
          );
        return before;
      }
      if (before.state !== 'AVAILABLE')
        throw new ConflictException(
          'Este link não está mais disponível para resposta. Peça uma proposta atualizada.',
          'QUOTE_PROPOSAL_UNAVAILABLE',
        );
      const file = signature
        ? await this.files.storeWith(tx, {
            organizationId: link.organizationId,
            businessUnitId: link.businessUnitId,
            namespace: 'signatures',
            fileName: 'aceite-cliente.png',
            mimeType: 'image/png',
            body: signature,
            createdById: null,
            metadata: {
              purpose: 'QUOTE_CUSTOMER_ACCEPTANCE',
              quoteId: link.quoteId,
              documentFileId: link.documentFileId,
            },
          })
        : null;
      const now = new Date();
      const to =
        input.decision === 'APPROVE'
          ? 'APPROVED'
          : input.decision === 'REJECT'
            ? 'REJECTED'
            : 'DRAFT';
      const updated = await this.repository.transition({
        id: link.quoteId,
        organizationId: link.organizationId,
        businessUnitId: link.businessUnitId,
        actorId: null,
        from: ['SENT'],
        to,
        data: {
          decidedAt: input.decision === 'REQUEST_CHANGES' ? null : now,
          decidedById: null,
          closingReason: input.reason?.trim().slice(0, 500) ?? null,
        },
        action:
          input.decision === 'APPROVE'
            ? 'QUOTE_APPROVED'
            : input.decision === 'REJECT'
              ? 'QUOTE_REJECTED'
              : 'QUOTE_CHANGES_REQUESTED',
        details: {
          source: actor ? 'CUSTOMER_APP' : 'CUSTOMER_LINK',
          ...(actor ? { portalIdentityId: actor.identityId } : {}),
          signerName: input.signerName,
          linkId: link.id,
          documentFileId: link.documentFileId,
          reason: input.reason ?? null,
        },
        event: input.decision === 'APPROVE',
      });
      if (!updated)
        throw new ConflictException(
          'A proposta já recebeu uma decisão. Atualize a página.',
        );
      const response = await tx.quoteAcceptanceLink.update({
        where: { id: link.id },
        data: {
          decision: input.decision,
          respondedAt: now,
          signerName: input.signerName,
          signerDocument: input.signerDocument,
          signerEmail: input.signerEmail,
          reason: input.reason?.trim(),
          signatureFileId: file?.id,
          consentAccepted: input.consentAccepted === true,
          responseIp: evidence.ip?.slice(0, 64),
          responseUserAgent: evidence.userAgent?.slice(0, 400),
          /* Só a aprovação leva assinatura, e só ela leva a prova de origem. */
          ...(input.decision === 'APPROVE' && evidence.origin
            ? {
                signatureEvidence: buildSignatureEvidence({
                  channel: actor ? 'CUSTOMER_APP' : 'PUBLIC_LINK',
                  origin: evidence.origin,
                  declared: input.evidence,
                  receivedAt: now,
                }) as unknown as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
      return this.view(response, tx);
    };
    return this.scopedHash(hash, accept, actor);
  }

  private state(link: QuoteAcceptanceLink): QuoteAcceptanceReadModel['state'] {
    if (link.respondedAt) return 'COMPLETED';
    if (link.revokedAt) return 'REVOKED';
    if (link.expiresAt.getTime() <= Date.now()) return 'EXPIRED';
    return 'AVAILABLE';
  }
  private async view(
    link: QuoteAcceptanceLink,
    tx: Prisma.TransactionClient,
  ): Promise<QuoteAcceptanceReadModel> {
    let state = this.state(link);
    if (state === 'AVAILABLE') {
      const quote = await tx.quote.findFirst({
        where: {
          id: link.quoteId,
          organizationId: link.organizationId,
          deletedAt: null,
        },
        select: { status: true, updatedAt: true },
      });
      if (
        !quote ||
        quote.status !== 'SENT' ||
        quote.updatedAt.getTime() !== link.quoteVersion.getTime()
      )
        state = 'UPDATED';
    }
    return {
      state,
      proposal: ['AVAILABLE', 'COMPLETED'].includes(state)
        ? (link.snapshot as unknown as QuoteAcceptanceSnapshot)
        : null,
      expiresAt: link.expiresAt.toISOString(),
      response: link.respondedAt
        ? {
            decision: link.decision as QuoteCustomerDecision,
            signerName: link.signerName!,
            respondedAt: link.respondedAt.toISOString(),
            reason: link.reason,
          }
        : null,
    };
  }
  private async link(tx: Prisma.TransactionClient, context: LinkContext) {
    const link = await tx.quoteAcceptanceLink.findFirst({
      where: {
        id: context.link_id,
        organizationId: context.organization_id,
        quoteId: context.quote_id,
        businessUnitId: context.business_unit_id,
        // Revalidate ownership after taking the quote lock on writes.
        ...(context.customerId
          ? { quote: { customerId: context.customerId, deletedAt: null } }
          : {}),
      },
    });
    if (!link) throw new EntityNotFoundException('Proposta');
    return link;
  }
  private portalScope(actor: CustomerPortalActor) {
    return {
      organizationId: actor.organizationId,
      quote: {
        organizationId: actor.organizationId,
        customerId: actor.customerId,
        deletedAt: null,
      },
    } as const;
  }

  private async portalHash(actor: CustomerPortalActor, id: string) {
    const link = await this.rls.run((tx) =>
      tx.quoteAcceptanceLink.findFirst({
        where: { id, ...this.portalScope(actor) },
        select: { tokenHash: true },
      }),
    );
    if (!link) throw new EntityNotFoundException('Proposta');
    return link.tokenHash;
  }

  private tokenHash(token: string): string {
    if (!/^[A-Za-z0-9_-]{64}$/.test(token))
      throw new EntityNotFoundException('Proposta');
    return HashHelper.sha256(token);
  }

  private async scoped<T>(
    token: string,
    work: (tx: Prisma.TransactionClient, context: LinkContext) => Promise<T>,
  ): Promise<T> {
    return this.scopedHash(this.tokenHash(token), work);
  }

  private async scopedHash<T>(
    hash: string,
    work: (tx: Prisma.TransactionClient, context: LinkContext) => Promise<T>,
    actor?: CustomerPortalActor,
  ): Promise<T> {
    const rows = await this.prisma.$queryRaw<
      LinkContext[]
    >`SELECT * FROM app_quote_acceptance_resolve(${hash})`;
    const context = rows[0];
    if (!context || (actor && context.organization_id !== actor.organizationId))
      throw new EntityNotFoundException('Proposta');
    return this.contexts.run(
      new RequestContext({
        requestId: generateUuidV7(),
        actorType: 'SYSTEM',
        userId: null,
        organizationId: context.organization_id,
        businessUnitId: context.business_unit_id,
        businessUnitIds: [context.business_unit_id],
        roles: [],
        permissions: [],
        ip: null,
        userAgent: null,
        locale: 'pt-BR',
      }),
      () =>
        this.rls.runAmbient((tx) =>
          work(tx, { ...context, customerId: actor?.customerId }),
        ),
    );
  }
}
