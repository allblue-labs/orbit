import { Prisma } from '@prisma/client';

/**
 * Uso e consumo por organização num mês civil (UTC).
 *
 * Três fontes, nenhuma nova:
 *
 * - `plan_usage_events`: cada consumo de cota já gravado pelo motor de
 *   direitos (OS criada, PMOC/RVT emitido, automação, IA). Somado por
 *   `occurred_at`, e não pela janela da assinatura, para que todas as empresas
 *   caiam no mesmo mês.
 * - `operations` e `operation_auxiliary_technicians`: quem trabalhou em campo
 *   no mês. Um técnico ativo é uma pessoa com perfil de campo que iniciou,
 *   concluiu ou foi responsável/auxiliar por uma operação iniciada ou
 *   concluída no mês.
 * - Contagens de alocação (técnicos, usuários, clientes, equipamentos), com a
 *   mesma regra de `EntitlementRepository.count`. São fotos do momento da
 *   consulta: só fazem sentido para o mês corrente.
 *
 * O plano de cada organização é o da assinatura mais recente iniciada antes
 * do fim do mês (ou do momento da consulta, se for antes).
 */
export interface UsageMonth {
  readonly start: Date;
  readonly end: Date;
  /** Até onde há dados: o fim do mês ou o momento da consulta. */
  readonly reference: Date;
  readonly current: boolean;
}

export interface UsageFilter {
  readonly planCode?: string;
  readonly after?: string;
  readonly limit?: number;
}

export type UsageOrganizationRow = {
  organizationId: string;
  displayName: string;
  createdAt: Date;
  planCode: string | null;
  subscriptionStatus: string | null;
  subscriptionStartedAt: Date | null;
  subscriptionEndedAt: Date | null;
  trialEndsAt: Date | null;
  entitlements: unknown;
  events: Record<string, number> | null;
  activeTechnicians: number;
  fieldTechnicians: number | null;
  platformUsers: number | null;
  activeCustomers: number | null;
  activeEquipment: number | null;
};

export function usageByOrganization(month: UsageMonth, filter: UsageFilter) {
  const { start, end, reference, current } = month;
  const allocation = current
    ? Prisma.sql`
      (SELECT count(*) FROM public.professional_profiles p
        JOIN public.users u ON u.id = p.user_id
        WHERE p.organization_id = o.id AND p.active AND p.field_technician_enabled
          AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM public.organization_memberships m
            WHERE m.organization_id = o.id AND m.user_id = p.user_id
              AND m.status = 'ACTIVE' AND m.deleted_at IS NULL))::int AS "fieldTechnicians",
      (SELECT count(*) FROM public.organization_memberships m
        JOIN public.users u ON u.id = m.user_id
        WHERE m.organization_id = o.id AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
          AND u.status = 'ACTIVE' AND u.deleted_at IS NULL)::int AS "platformUsers",
      (SELECT count(*) FROM public.customers c
        WHERE c.organization_id = o.id AND c.status = 'ACTIVE' AND c.deleted_at IS NULL)::int AS "activeCustomers",
      (SELECT count(*) FROM public.assets a
        WHERE a.organization_id = o.id AND a.status = 'ACTIVE' AND a.deleted_at IS NULL)::int AS "activeEquipment"`
    : Prisma.sql`
      NULL::int AS "fieldTechnicians", NULL::int AS "platformUsers",
      NULL::int AS "activeCustomers", NULL::int AS "activeEquipment"`;
  const inMonth = (column: Prisma.Sql) =>
    Prisma.sql`(${column} >= ${start} AND ${column} < ${end})`;
  const worked = Prisma.sql`o.deleted_at IS NULL
    AND (${inMonth(Prisma.sql`o.started_at`)} OR ${inMonth(Prisma.sql`o.completed_at`)})`;
  return Prisma.sql`
    WITH subscription AS (
      SELECT DISTINCT ON (s.organization_id) s.organization_id, s.plan_code, s.status,
        s.started_at, s.ended_at, s.trial_ends_at, s.entitlements_snapshot
      FROM public.organization_subscriptions s
      WHERE s.started_at < ${reference}
      ORDER BY s.organization_id, s.started_at DESC, s.created_at DESC
    ), events AS (
      SELECT organization_id, jsonb_object_agg(resource, total) AS events
      FROM (
        SELECT e.organization_id, e.resource, sum(e.quantity)::int AS total
        FROM public.plan_usage_events e
        WHERE ${inMonth(Prisma.sql`e.occurred_at`)}
        GROUP BY e.organization_id, e.resource
      ) totals
      GROUP BY organization_id
    ), workers AS (
      SELECT o.organization_id, w.user_id
      FROM public.operations o
      CROSS JOIN LATERAL (VALUES (o.responsible_field_technician_id),
        (o.started_by_user_id), (o.completed_by_user_id)) AS w(user_id)
      WHERE ${worked} AND w.user_id IS NOT NULL
      UNION
      SELECT a.organization_id, a.user_id
      FROM public.operation_auxiliary_technicians a
      JOIN public.operations o ON o.id = a.operation_id
      WHERE ${worked} AND (a.removed_at IS NULL OR a.removed_at >= ${start})
    ), active AS (
      SELECT w.organization_id, count(*)::int AS technicians
      FROM workers w
      JOIN public.professional_profiles p
        ON p.organization_id = w.organization_id AND p.user_id = w.user_id
        AND p.field_technician_enabled
      GROUP BY w.organization_id
    )
    SELECT o.id AS "organizationId", o.display_name AS "displayName", o.created_at AS "createdAt",
      s.plan_code AS "planCode", s.status AS "subscriptionStatus",
      s.started_at AS "subscriptionStartedAt", s.ended_at AS "subscriptionEndedAt",
      s.trial_ends_at AS "trialEndsAt", s.entitlements_snapshot AS entitlements,
      ev.events, coalesce(ac.technicians, 0) AS "activeTechnicians",
      ${allocation}
    FROM public.organizations o
    LEFT JOIN subscription s ON s.organization_id = o.id
    LEFT JOIN events ev ON ev.organization_id = o.id
    LEFT JOIN active ac ON ac.organization_id = o.id
    WHERE o.deleted_at IS NULL AND o.created_at < ${reference}
      ${filter.planCode ? Prisma.sql`AND s.plan_code = ${filter.planCode}` : Prisma.empty}
      ${filter.after ? Prisma.sql`AND o.id > ${filter.after}::uuid` : Prisma.empty}
    ORDER BY o.id
    ${filter.limit ? Prisma.sql`LIMIT ${filter.limit}` : Prisma.empty}
  `;
}
