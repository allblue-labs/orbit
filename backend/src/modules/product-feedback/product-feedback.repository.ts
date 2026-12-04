import { Injectable } from '@nestjs/common';
import type { ProductFeedback } from '@prisma/client';
import { PrismaService, RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { RateLimitException } from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import type { CreateProductFeedbackDto } from './product-feedback.dto';

/** Quanto tempo um envio fica "em envio" antes de outro worker retomar. */
export const FEEDBACK_LEASE_MS = 5 * 60_000;
export const FEEDBACK_MAX_ATTEMPTS = 6;
/** Teto por pessoa: feedback é conversa, não fila de automação. */
const PER_USER_HOURLY = 20;

const publicFields = {
  id: true,
  category: true,
  area: true,
  severity: true,
  title: true,
  description: true,
  status: true,
  createdAt: true,
} as const;

export type ProductFeedbackReadModel = Pick<
  ProductFeedback,
  keyof typeof publicFields
>;

@Injectable()
export class ProductFeedbackRepository {
  constructor(
    private readonly rls: RlsTransaction,
    private readonly prisma: PrismaService,
  ) {}

  create(
    actor: { organizationId: string; userId: string },
    input: CreateProductFeedbackDto,
    userAgent: string | undefined,
  ): Promise<ProductFeedbackReadModel> {
    return this.rls.run(async (tx) => {
      const recent = await tx.productFeedback.count({
        where: {
          organizationId: actor.organizationId,
          userId: actor.userId,
          createdAt: { gt: new Date(Date.now() - 3_600_000) },
        },
      });
      if (recent >= PER_USER_HOURLY) throw new RateLimitException(3600);
      const user = await tx.user.findUnique({
        where: { id: actor.userId },
        select: { displayName: true, email: true },
      });
      const organization = await tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { displayName: true },
      });
      return tx.productFeedback.create({
        data: {
          id: generateUuidV7(),
          organizationId: actor.organizationId,
          userId: actor.userId,
          category: input.category,
          area: input.area,
          severity: input.category === 'PROBLEM' ? input.severity : null,
          title: input.title,
          description: input.description,
          pagePath: input.pagePath ?? null,
          client: input.client ?? 'WEB',
          appVersion: input.appVersion ?? null,
          userAgent: userAgent?.slice(0, 300) ?? null,
          allowContact: input.allowContact ?? true,
          reporterName: user?.displayName ?? null,
          reporterEmail: user?.email ?? null,
          organizationName: organization?.displayName ?? null,
        },
        select: publicFields,
      });
    });
  }

  listMine(actor: { organizationId: string; userId: string }) {
    return this.rls.run((tx) =>
      tx.productFeedback.findMany({
        where: { organizationId: actor.organizationId, userId: actor.userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
        select: publicFields,
      }),
    );
  }

  private asWorker<T>(work: (tx: PrismaTransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.product_feedback_worker','true',true)`;
      return work(tx);
    });
  }

  /** Reserva o próximo envio a encaminhar (ou um que ficou preso). */
  claim() {
    return this.asWorker(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        UPDATE product_feedback
           SET notification_status = 'SENDING',
               notification_attempts = notification_attempts + 1,
               notification_locked_at = now(),
               updated_at = now()
         WHERE id = (
           SELECT id FROM product_feedback
            WHERE notification_status = 'PENDING'
               OR (notification_status = 'SENDING'
                   AND notification_locked_at < now() - ${FEEDBACK_LEASE_MS} * interval '1 millisecond')
            ORDER BY created_at
            FOR UPDATE SKIP LOCKED
            LIMIT 1)
        RETURNING id`;
      return row
        ? tx.productFeedback.findUniqueOrThrow({ where: { id: row.id } })
        : null;
    });
  }

  finish(
    row: Pick<ProductFeedback, 'id' | 'notificationAttempts'>,
    status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED',
  ) {
    return this.asWorker((tx) =>
      tx.productFeedback.updateMany({
        where: {
          id: row.id,
          notificationStatus: 'SENDING',
          notificationAttempts: row.notificationAttempts,
        },
        // Falha passageira: continua reservado e o fim da reserva (5 min)
        // é a espera até a próxima tentativa.
        data:
          status === 'PENDING'
            ? { notificationLockedAt: new Date(), updatedAt: new Date() }
            : {
                notificationStatus: status,
                notificationLockedAt: null,
                updatedAt: new Date(),
                ...(status === 'SENT' ? { notifiedAt: new Date() } : {}),
              },
      }),
    );
  }
}
