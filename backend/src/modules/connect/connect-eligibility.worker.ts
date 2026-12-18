/**
 * Revalida a elegibilidade dos perfis publicados ou pausados.
 *
 * Quem esconde é o banco: as funções públicas exigem `eligible_until` no
 * futuro, e os gatilhos de assinatura/organização zeram essa validade na
 * hora em que algo muda. Este worker só faz o caminho de volta — confirma
 * (ou não) a elegibilidade e estende a validade até a próxima fronteira do
 * contrato (fim do trial, do período, da carência; no máximo 6 h).
 *
 * Perder a elegibilidade não muda o estado do perfil nem apaga nada: ele
 * só deixa de aparecer, e volta sozinho quando a assinatura regulariza.
 */
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { RequestContext, RequestContextStorage } from '../../context';
import type { UUID } from '../../contracts';
import { runsMaintenance } from '../../runtime/process-role';
import { connectProfilesEnabled } from './connect-flags';
import { ConnectProfileRepository } from './connect-profile.repository';
import { ConnectProfileService } from './connect-profile.service';

const DEFAULT_INTERVAL_MS = 60_000;
const BATCH = 100;

@Injectable()
export class ConnectEligibilityWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConnectEligibilityWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private active: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly repository: ConnectProfileRepository,
    private readonly profiles: ConnectProfileService,
    private readonly storage: RequestContextStorage,
  ) {}

  onModuleInit(): void {
    const enabled =
      runsMaintenance() &&
      connectProfilesEnabled(process.env) &&
      (process.env.CONNECT_ELIGIBILITY_WORKER_ENABLED ?? 'true').trim() !==
        'false';
    if (!enabled) {
      this.logger.log('[connect-eligibility] worker disabled');
      return;
    }
    const configured = Number(
      process.env.CONNECT_ELIGIBILITY_INTERVAL_MS ?? DEFAULT_INTERVAL_MS,
    );
    const interval = Number.isFinite(configured)
      ? Math.max(15_000, configured)
      : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref?.();
    void this.tick();
    this.logger.log(`[connect-eligibility] worker active (${interval}ms)`);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.active;
  }

  async tick(): Promise<{ checked: number; eligible: number }> {
    if (this.stopping || this.active) return { checked: 0, eligible: 0 };
    let summary = { checked: 0, eligible: 0 };
    const work = this.sweep()
      .then((result) => {
        summary = result;
        if (result.checked)
          this.logger.log(
            JSON.stringify({
              metric: 'connect_eligibility_revalidated_total',
              ...result,
            }),
          );
      })
      .catch((error: unknown) => {
        this.logger.error(
          JSON.stringify({
            stage: 'connect-eligibility-failed',
            errorCategory:
              error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN',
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

  private async sweep() {
    const due = await this.repository.eligibilityDue(BATCH);
    let eligible = 0;
    for (const row of due) {
      if (this.stopping) break;
      const context = new RequestContext({
        requestId: `connect-eligibility-${row.profileId}`,
        actorType: 'SYSTEM',
        userId: null,
        organizationId: row.organizationId as UUID,
        businessUnitId: row.businessUnitId as UUID,
        businessUnitIds: [row.businessUnitId as UUID],
        roles: [],
        permissions: [],
        ip: null,
        userAgent: 'orbit-connect-eligibility',
        locale: 'pt-BR',
      });
      const ok = await this.storage.run(context, () =>
        this.profiles.revalidate({
          profileId: row.profileId,
          organizationId: row.organizationId,
          businessUnitId: row.businessUnitId,
        }),
      );
      if (ok) eligible += 1;
    }
    return { checked: due.length, eligible };
  }
}
