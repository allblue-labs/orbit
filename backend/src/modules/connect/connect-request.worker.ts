/**
 * Manutenção das solicitações do Connect (CN-03).
 *
 * 1. Outbox: o envio e o cancelamento gravam, na mesma transação, um item
 *    de outbox; aqui ele vira aviso para a empresa (caixa do Orbit + push
 *    do app). O aviso nunca precede o fato: sem commit, não há item.
 * 2. Prazos: oportunidade sem resposta, solicitação vencida e rascunho
 *    abandonado expiram no banco (`app_connect_request_expire`).
 * 3. Lápides: objetos de fotos removidas ou apagadas saem do storage.
 *
 * O aviso é por pessoa e best-effort: falha de um destinatário fica no log
 * e não reenvia aos outros (sem aviso duplicado).
 */
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { RequestContext, RequestContextStorage } from '../../context';
import type { UUID } from '../../contracts';
import { runsMaintenance } from '../../runtime/process-role';
import { NotificationService } from '../notifications/notification.service';
import { PushNotificationService } from '../notifications/push-notification.service';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage.types';
import { connectRequestsEnabled } from './connect-flags';
import {
  ConnectRequestRepository,
  type OutboxItem,
} from './connect-request.repository';
import { taxonomyLabel } from './connect-taxonomy';

const DEFAULT_INTERVAL_MS = 30_000;

/** SQLSTATE do Postgres, sem mensagem (que pode conter valores). */
function sqlState(error: unknown): string | null {
  const meta = (error as { meta?: { code?: unknown } } | null)?.meta;
  return typeof meta?.code === 'string' ? meta.code.slice(0, 10) : null;
}
const BATCH = 50;

@Injectable()
export class ConnectRequestWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConnectRequestWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private active: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly repository: ConnectRequestRepository,
    private readonly notifications: NotificationService,
    private readonly push: PushNotificationService,
    private readonly contexts: RequestContextStorage,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  onModuleInit(): void {
    const enabled =
      runsMaintenance() &&
      connectRequestsEnabled(process.env) &&
      (process.env.CONNECT_REQUEST_WORKER_ENABLED ?? 'true').trim() !== 'false';
    if (!enabled) {
      this.logger.log('[connect-requests] worker disabled');
      return;
    }
    const configured = Number(
      process.env.CONNECT_REQUEST_INTERVAL_MS ?? DEFAULT_INTERVAL_MS,
    );
    const interval = Number.isFinite(configured)
      ? Math.max(5_000, configured)
      : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref?.();
    void this.tick();
    this.logger.log(`[connect-requests] worker active (${interval}ms)`);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.active;
  }

  async tick(): Promise<{
    notified: number;
    expired: number;
    purged: number;
  }> {
    const summary = { notified: 0, expired: 0, purged: 0 };
    if (this.stopping || this.active) return summary;
    const work = (async () => {
      summary.expired = await this.expire();
      summary.notified = await this.drain();
      summary.purged = await this.purge();
      if (summary.notified || summary.expired || summary.purged)
        this.logger.log(
          JSON.stringify({ metric: 'connect_request_maintenance', ...summary }),
        );
    })().catch((error: unknown) => {
      this.logger.error(
        JSON.stringify({
          stage: 'connect-request-maintenance-failed',
          errorCategory:
            error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN',
          sqlState: sqlState(error),
        }),
      );
    });
    this.active = work;
    try {
      await work;
    } finally {
      this.active = null;
    }
    return summary;
  }

  private async expire(): Promise<number> {
    const [row] = await this.repository.expire(200);
    return row
      ? Number(row.recipients) + Number(row.requests) + Number(row.drafts)
      : 0;
  }

  private async drain(): Promise<number> {
    const items = await this.repository.claimOutbox(BATCH);
    let notified = 0;
    for (const item of items) {
      if (this.stopping) break;
      try {
        notified += await this.contexts.run(this.context(item), () =>
          this.notify(item),
        );
        await this.repository.outboxDone(item.id, null);
      } catch (error) {
        await this.repository.outboxDone(
          item.id,
          error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN',
        );
      }
    }
    return notified;
  }

  private async notify(item: OutboxItem): Promise<number> {
    const people = await this.repository.transaction((tx) =>
      this.repository.noticeRecipients(
        tx,
        item.organizationId,
        item.businessUnitId,
      ),
    );
    const service = taxonomyLabel('service', item.serviceCode);
    const delivered = item.kind === 'REQUEST_DELIVERED';
    const title = delivered
      ? 'Nova solicitação pelo Orbit Connect'
      : 'Solicitação cancelada';
    const body = delivered
      ? `${service} — protocolo ${item.code}. Responda em até 72 h.`
      : `O consumidor cancelou a solicitação ${item.code} (${service}).`;
    const opportunityId = item.recipientId ?? '';
    /* Referência de recurso (entityType/entityId): web e app resolvem a tela
       pelo próprio registro. O link só identifica; a tela lê o detalhe da
       API autenticada, que recusa outra organização ou permissão revogada. */
    const payload = {
      kind: delivered
        ? 'CONNECT_REQUEST_RECEIVED'
        : 'CONNECT_REQUEST_CANCELLED',
      opportunityId,
      businessUnitId: item.businessUnitId,
      code: item.code,
      ...(opportunityId
        ? { entityType: 'connect-opportunity', entityId: opportunityId }
        : {}),
    };
    let sent = 0;
    for (const person of people) {
      try {
        await this.notifications.create(item.organizationId, {
          // Sem `businessUnitId`: o proprietário alcança todas as unidades sem
          // vínculo explícito, e a caixa de notificações o recusaria. A
          // unidade segue no payload; quem recebe já foi filtrado por ela.
          recipientUserId: person.userId,
          type: payload.kind,
          channels: ['IN_APP'],
          title,
          body,
          payload,
        });
        await this.push.sendToUser(person.userId, title, body, {
          connectKind: payload.kind,
          connectOpportunityId: opportunityId,
          ...(opportunityId
            ? { deepLink: connectOpportunityDeepLink(opportunityId) }
            : {}),
        });
        sent += 1;
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            stage: 'connect-request-notice-failed',
            outboxId: item.id,
            errorCategory:
              error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN',
            sqlState: sqlState(error),
          }),
        );
      }
    }
    return sent;
  }

  private async purge(): Promise<number> {
    const rows = await this.repository.tombstones(BATCH);
    let purged = 0;
    for (const row of rows) {
      if (this.stopping) break;
      try {
        await this.storage.remove({
          bucket: row.bucket,
          objectKey: row.objectKey,
        });
        await this.repository.tombstoneDone(row.id);
        purged += 1;
      } catch {
        // Fica para a próxima volta (a função conta as tentativas).
      }
    }
    return purged;
  }

  private context(item: OutboxItem): RequestContext {
    return new RequestContext({
      requestId: `connect-request-${item.id}`,
      actorType: 'SYSTEM',
      userId: null,
      organizationId: item.organizationId as UUID,
      businessUnitId: item.businessUnitId as UUID,
      businessUnitIds: [item.businessUnitId as UUID],
      roles: [],
      // Só o necessário para a política de `notifications` aceitar o aviso.
      permissions: ['notifications.create'],
      ip: null,
      userAgent: 'orbit-connect-requests',
      locale: 'pt-BR',
    });
  }
}

/**
 * Destino canônico da oportunidade no app profissional.
 *
 * Segue o vocabulário `/field/...` dos avisos (o app traduz para a rota da
 * tela). Só carrega o id — nada do pedido vai no payload do push.
 */
export function connectOpportunityDeepLink(opportunityId: string): string {
  return `/field/connect/opportunities/${opportunityId}`;
}
