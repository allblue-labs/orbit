/**
 * Avisos e retenção das conversas do Connect (CN-04).
 *
 * 1. Outbox agrupado: o envio grava (na mesma transação) um item por
 *    conversa e público; mensagens seguidas só avançam `last_seq`. Aqui ele
 *    vira **sinal** — nunca o conteúdo:
 *    - empresa: aviso na caixa do Orbit + push do app profissional, com o
 *      link autorizado da oportunidade (`/field/connect/opportunities/<id>`);
 *    - consumidor: push nos aparelhos registrados pelo Party, com o link da
 *      conversa. Texto genérico; o app busca a mensagem pela API.
 *    Quem já leu até a sequência avisada não recebe nada.
 * 2. Validade das propostas (CN-05): versões vencidas expiram antes do
 *    outbox, para o aviso sair no mesmo ciclo.
 * 3. Retenção: conversa somente leitura há mais de N dias é encerrada e o
 *    conteúdo (corpos e anexos) apagado; os objetos vão para as lápides do
 *    CN-03, que o worker de solicitações remove do storage.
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
import { generateUuidV7 } from '../../utils';
import { NotificationService } from '../notifications/notification.service';
import {
  MOBILE_PUSH_PROVIDER,
  type MobilePushDeliveryProvider,
} from '../notifications/mobile-push.provider';
import { PushNotificationService } from '../notifications/push-notification.service';
import {
  ConnectConversationRepository,
  type ConversationOutboxItem,
} from './connect-conversation.repository';
import {
  connectConversationsEnabled,
  connectProposalsEnabled,
} from './connect-flags';
import { ConnectProposalRepository } from './connect-proposal.repository';
import { ConnectRequestRepository } from './connect-request.repository';
import { connectOpportunityDeepLink } from './connect-request.worker';
import { taxonomyLabel } from './connect-taxonomy';

const DEFAULT_INTERVAL_MS = 15_000;
const BATCH = 50;

function sqlState(error: unknown): string | null {
  const meta = (error as { meta?: { code?: unknown } } | null)?.meta;
  return typeof meta?.code === 'string' ? meta.code.slice(0, 10) : null;
}

/** Link da conversa no app público (o app resolve a tela pela rota). */
export function connectConversationDeepLink(conversationId: string): string {
  return `/connect/conversations/${conversationId}`;
}

export const CONNECT_PARTY_PUSH_AUDIENCE = 'CONNECT_PARTY';

@Injectable()
export class ConnectConversationWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ConnectConversationWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private active: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly repository: ConnectConversationRepository,
    private readonly requests: ConnectRequestRepository,
    private readonly proposals: ConnectProposalRepository,
    private readonly notifications: NotificationService,
    private readonly push: PushNotificationService,
    private readonly contexts: RequestContextStorage,
    @Inject(MOBILE_PUSH_PROVIDER)
    private readonly partyPush: MobilePushDeliveryProvider,
  ) {}

  onModuleInit(): void {
    const enabled =
      runsMaintenance() &&
      connectConversationsEnabled(process.env) &&
      (process.env.CONNECT_CONVERSATION_WORKER_ENABLED ?? 'true').trim() !==
        'false';
    if (!enabled) {
      this.logger.log('[connect-conversations] worker disabled');
      return;
    }
    const configured = Number(
      process.env.CONNECT_CONVERSATION_INTERVAL_MS ?? DEFAULT_INTERVAL_MS,
    );
    const interval = Number.isFinite(configured)
      ? Math.max(5_000, configured)
      : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref?.();
    void this.tick();
    this.logger.log(`[connect-conversations] worker active (${interval}ms)`);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.active;
  }

  async tick(): Promise<{
    notified: number;
    closed: number;
    expired: number;
  }> {
    const summary = { notified: 0, closed: 0, expired: 0 };
    if (this.stopping || this.active) return summary;
    const work = (async () => {
      if (connectProposalsEnabled(process.env))
        summary.expired = await this.proposals.expire(100);
      summary.notified = await this.drain();
      summary.closed = await this.repository.retention(
        100,
        retentionDays(process.env),
      );
      if (summary.notified || summary.closed || summary.expired)
        this.logger.log(
          JSON.stringify({
            metric: 'connect_conversation_maintenance',
            ...summary,
          }),
        );
    })().catch((error: unknown) => {
      this.logger.error(
        JSON.stringify({
          stage: 'connect-conversation-maintenance-failed',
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

  private async drain(): Promise<number> {
    const items = await this.repository.claimOutbox(BATCH);
    let notified = 0;
    for (const item of items) {
      if (this.stopping) break;
      try {
        if (
          await this.repository.stillUnread(
            item.conversationId,
            item.audience,
            item.lastSeq,
          )
        )
          notified +=
            item.audience === 'COMPANY'
              ? await this.contexts.run(this.context(item), () =>
                  this.notifyCompany(item),
                )
              : await this.notifyParty(item);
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

  private async notifyCompany(item: ConversationOutboxItem): Promise<number> {
    const people = await this.requests.transaction((tx) =>
      this.requests.noticeRecipients(
        tx,
        item.organizationId,
        item.businessUnitId,
      ),
    );
    const service = taxonomyLabel('service', item.serviceCode);
    const title = 'Nova mensagem no Orbit Connect';
    const body = `${service} — protocolo ${item.code}. Abra a oportunidade para ler.`;
    const payload = {
      kind: 'CONNECT_MESSAGE_RECEIVED',
      opportunityId: item.recipientId,
      conversationId: item.conversationId,
      businessUnitId: item.businessUnitId,
      code: item.code,
      entityType: 'connect-opportunity',
      entityId: item.recipientId,
    };
    let sent = 0;
    for (const person of people) {
      try {
        await this.notifications.create(item.organizationId, {
          recipientUserId: person.userId,
          type: payload.kind,
          channels: ['IN_APP'],
          title,
          body,
          payload,
        });
        await this.push.sendToUser(person.userId, title, body, {
          connectKind: payload.kind,
          connectOpportunityId: item.recipientId,
          deepLink: connectOpportunityDeepLink(item.recipientId),
        });
        sent += 1;
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            stage: 'connect-conversation-notice-failed',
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

  /**
   * Consumidor: sem organização nem usuário do Orbit. O payload segue o
   * envelope v1 do app com `audience=CONNECT_PARTY`; `recipientUserId` é o
   * Party, que o app confere contra a própria sessão antes de navegar.
   */
  private async notifyParty(item: ConversationOutboxItem): Promise<number> {
    const targets = await this.repository.partyTargets(item.partyId);
    let sent = 0;
    for (const target of targets) {
      const result = await this.partyPush.send(
        {
          platform: target.platform,
          provider: target.provider,
          token: target.token,
        },
        {
          version: 1,
          notificationId: generateUuidV7(),
          organizationId: 'CONNECT',
          recipientUserId: item.partyId,
          type: 'TRANSACTIONAL',
          deepLink: connectConversationDeepLink(item.conversationId),
          title: 'Orbit Connect',
          body: 'Você recebeu uma resposta sobre sua solicitação.',
          data: {
            audience: CONNECT_PARTY_PUSH_AUDIENCE,
            type: 'CONNECT_MESSAGE_RECEIVED',
            conversationId: item.conversationId,
          },
        },
      );
      if (result.kind === 'ACCEPTED_BY_PROVIDER') sent += 1;
      else if (result.kind === 'INVALID_TOKEN')
        await this.repository.deviceInvalid(target.id);
    }
    return sent;
  }

  private context(item: ConversationOutboxItem): RequestContext {
    return new RequestContext({
      requestId: `connect-conversation-${item.id}`,
      actorType: 'SYSTEM',
      userId: null,
      organizationId: item.organizationId as UUID,
      businessUnitId: item.businessUnitId as UUID,
      businessUnitIds: [item.businessUnitId as UUID],
      roles: [],
      permissions: ['notifications.create'],
      ip: null,
      userAgent: 'orbit-connect-conversations',
      locale: 'pt-BR',
    });
  }
}

export function retentionDays(environment: NodeJS.ProcessEnv): number {
  const value = Number(environment.CONNECT_CONVERSATION_RETENTION_DAYS);
  return Number.isInteger(value) && value >= 1 ? value : 90;
}
