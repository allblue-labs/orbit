import { Injectable } from '@nestjs/common';
import type { MobileNotificationType } from './mobile-device.read-models';
import { type WorkNoticeChange, workNoticeWithdrawn } from './work-notice';
import {
  transactionalPushMessage,
  type TransactionalPushMessage,
} from './push-message';

export interface MobileNotificationIntent {
  organizationId: string;
  businessUnitId: string | null;
  recipientUserId: string;
  type: MobileNotificationType;
  factId: string;
  resourceId: string;
  workItemId?: string;
  correlationId: string;
  message?: TransactionalPushMessage;
  /** Só em `WORK_ASSIGNED`; ausente é `ASSIGNED`. */
  change?: WorkNoticeChange;
}

/** O que o técnico lê, por mudança. Curto: é a linha da notificação. */
const WORK_NOTICE_TEXT: Record<
  WorkNoticeChange,
  { title: string; body: string }
> = {
  ASSIGNED: {
    title: 'Novo atendimento atribuído',
    body: 'Abra o Orbit para consultar os detalhes atualizados.',
  },
  UPDATED: {
    title: 'Atendimento alterado',
    body: 'Um atendimento atribuído a você foi alterado. Abra o Orbit para conferir.',
  },
  CANCELLED: {
    title: 'Atendimento cancelado',
    body: 'Um atendimento que estava com você foi cancelado.',
  },
  UNASSIGNED: {
    title: 'Atendimento retirado',
    body: 'Um atendimento deixou de estar atribuído a você.',
  },
};

export interface ResolvedMobileNotification {
  dedupeKey: string;
  title: string;
  body: string;
  deepLink: string;
  data?: Record<string, string>;
}

@Injectable()
export class MobileNotificationPolicy {
  resolve(intent: MobileNotificationIntent): ResolvedMobileNotification {
    const base = `${intent.type}:${intent.factId}:${intent.recipientUserId}`;
    switch (intent.type) {
      case 'TRANSACTIONAL': {
        const message = transactionalPushMessage(
          intent.message?.title,
          intent.message?.body,
          intent.message?.data,
        );
        return {
          dedupeKey: base,
          ...message,
          deepLink: message.data.deepLink ?? '',
        };
      }
      case 'WORK_ASSIGNED': {
        const change = intent.change ?? 'ASSIGNED';
        return {
          dedupeKey:
            change === 'ASSIGNED'
              ? base
              : `${intent.type}:${change}:${intent.factId}:${intent.recipientUserId}`,
          ...WORK_NOTICE_TEXT[change],
          // Cancelado ou retirado, o item não abre mais para o técnico: o
          // toque leva à caixa de avisos do app (rota desconhecida → avisos).
          deepLink: workNoticeWithdrawn(change)
            ? '/field/inbox'
            : `/field/work-items/${intent.workItemId ?? `SERVICE_OPERATION:${intent.resourceId}`}`,
        };
      }
      case 'ARTIFACT_AVAILABLE':
        return {
          dedupeKey: base,
          title: 'Documento disponível',
          body: 'O documento solicitado já pode ser consultado no Orbit.',
          deepLink: `/field/artifacts/${intent.resourceId}`,
        };
      case 'SYNC_ATTENTION_REQUIRED':
        return {
          dedupeKey: base,
          title: 'Sincronização requer atenção',
          body: 'Abra o Orbit para revisar uma pendência de sincronização.',
          deepLink: '/field/sync',
        };
    }
  }
}
