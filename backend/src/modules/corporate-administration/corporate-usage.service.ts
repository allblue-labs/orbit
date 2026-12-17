import { Injectable } from '@nestjs/common';
import { RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import type { CorporateCall } from './corporate-access.guard';
import type {
  UsageOrganizationsDto,
  UsagePlansDto,
} from './corporate-usage.dto';
import {
  ATTENTION_RATIO,
  monthKey,
  monthRange,
  organizationView,
  parseMonth,
  planSummary,
} from './corporate-usage.math';
import {
  usageByOrganization,
  type UsageOrganizationRow,
} from './corporate-usage.queries';
import { authorizedCorporateReference } from './corporate-request';
import { ANALYTICS_USAGE_READ } from './technical-credential.service';

const DEFAULT_PAGE = 100;

/** Como ler os números; vai junto de cada resposta. */
const definitions = {
  timezone: 'UTC',
  subscriptionBasis: 'CURRENT_OR_LAST_AT_QUERY_TIME' as const,
  activeTechnician:
    'Pessoa com perfil de técnico de campo que iniciou, concluiu, foi responsável ou auxiliar em operação iniciada ou concluída no mês.',
  usage:
    'Eventos de consumo de cota somados pela data em que ocorreram. Limites só são comparados no mês corrente: a janela da assinatura pode não coincidir com o mês civil.',
  allocation:
    'Contagem no momento da consulta, com a mesma regra do limite do plano. Só existe para o mês corrente.',
  attentionThresholdPercent: ATTENTION_RATIO * 100,
};

/**
 * Uso e consumo dos clientes, para o Nexus decidir preço e limites.
 *
 * Mesma disciplina das demais leituras analíticas: transação curta, RLS
 * aberta só para a operação USAGE, e auditoria de quem leu.
 */
@Injectable()
export class CorporateUsageService {
  constructor(private readonly rls: RlsTransaction) {}

  organizations(
    call: CorporateCall,
    reference: unknown,
    query: UsageOrganizationsDto,
  ) {
    return this.read(call, reference, async (tx, asOf) => {
      const month = parseMonth(query.month, asOf);
      const limit = query.limit ?? DEFAULT_PAGE;
      const rows = await tx.$queryRaw<UsageOrganizationRow[]>(
        usageByOrganization(month, asOf, {
          planCode: query.planCode,
          after: query.after,
          limit: limit + 1,
        }),
      );
      const page = rows.slice(0, limit);
      return {
        source: 'ORBIT_USAGE_LEDGER_AND_OPERATIONS',
        asOf,
        month: query.month,
        current: month.current,
        planCode: query.planCode ?? null,
        definitions,
        items: page.map((row) =>
          organizationView(
            row,
            month,
            query.includeOrganizationName === 'true',
          ),
        ),
        nextCursor:
          rows.length > limit
            ? (page[page.length - 1]?.organizationId ?? null)
            : null,
      };
    });
  }

  plans(call: CorporateCall, reference: unknown, query: UsagePlansDto) {
    return this.read(call, reference, async (tx, asOf) => {
      const months = monthRange(query.from, query.to, asOf);
      const result = [];
      for (const month of months) {
        const rows = await tx.$queryRaw<UsageOrganizationRow[]>(
          usageByOrganization(month, asOf, { planCode: query.planCode }),
        );
        result.push({
          month: monthKey(month.start),
          current: month.current,
          plans: planSummary(rows, month),
        });
      }
      return {
        source: 'ORBIT_USAGE_LEDGER_AND_OPERATIONS',
        asOf,
        period: { from: query.from, to: query.to },
        planCode: query.planCode ?? null,
        definitions: {
          ...definitions,
          distribution:
            'Totais somam todas as organizações do plano; mediana e p90 consideram só as ativas no mês.',
        },
        months: result,
      };
    });
  }

  private read<T>(
    call: CorporateCall,
    reference: unknown,
    work: (tx: PrismaTransactionClient, asOf: Date) => Promise<T>,
  ) {
    const audit = authorizedCorporateReference(
      call,
      reference,
      ANALYTICS_USAGE_READ,
      false,
    );
    return this.rls.runAmbient(
      async (tx) => {
        const [{ asOf }] = await tx.$queryRaw<[{ asOf: Date }]>`
        SELECT transaction_timestamp() AS "asOf",
          set_config('app.corporate_analytics_principal', ${audit.technicalPrincipalId}, true),
          set_config('app.corporate_analytics_operation', 'USAGE', true),
          set_config('statement_timeout', '10s', true)
      `;
        const result = await work(tx, asOf);
        await tx.auditLog.createMany({
          data: {
            entityType: 'SAAS_ANALYTICS',
            action: 'CORPORATE_ANALYTICS_READ',
            requestId: audit.correlationId,
            metadata: { ...audit, operation: 'USAGE', outcome: 'CONFIRMED' },
          },
        });
        return result;
      },
      { timeout: 30_000 },
    );
  }
}
