import type { SessionMetadata } from '../domain/identity.types';
import { legalDocument } from '../../legal/legal-documents';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database';
import { generateUuidV7 } from '../../../utils';
import type { RegisterOrganizationDto } from '../presentation/dto/identity.dto';
import {
  ASSIGNABLE_TEAM_ROLES,
  OWNER_ROLE_KEY,
} from '../../organizations/team-roles';
import { RVT_MAINTENANCE_TYPE_SEEDS } from '../../rvt/rvt-maintenance-types.seed';
import { ConflictException } from '../../../exceptions';
import { normalizeBrazilianDocument } from '../../../utils';

export type TenantProvisioningOptions = {
  /** Definido somente pelo serviço público, nunca recebido do corpo HTTP. */
  publicSignup?: boolean;
  actorUserId?: string;
  deferOwnerEmailProvenance?: boolean;
  platformAdmin?: boolean;
  organizationStatus?: string;
  subscriptionStatus?: string;
  subscriptionStartedAt?: Date;
  currentPeriodEnd?: Date;
  externalCustomerId?: string;
  externalSubscriptionId?: string;
};

@Injectable()
export class RegistrationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Optional local transaction keeps administrative workflow and owner atomic. */
  register(
    input: RegisterOrganizationDto,
    passwordHash: string,
    slug: string,
    options: TenantProvisioningOptions = {},
    metadata?: SessionMetadata,
    queueWelcome?: (
      tx: Prisma.TransactionClient,
      userId: string,
      organizationId: string,
    ) => Promise<void>,
    existingTransaction?: Prisma.TransactionClient,
  ) {
    const userId = generateUuidV7();
    const organizationId = generateUuidV7();
    const businessUnitId = generateUuidV7();
    const now = options.subscriptionStartedAt ?? new Date();
    const trialEndsAt = new Date(now);
    trialEndsAt.setUTCDate(trialEndsAt.getUTCDate() + 14);

    const work = async (transaction: Prisma.TransactionClient) => {
      const plan = await transaction.plan.findFirst({
        where: { key: input.planKey, isActive: true, catalogTenantId: null },
      });
      if (!plan || (options.publicSignup && !plan.commercial)) return null;

      if (options.publicSignup) {
        await this.setLocal(transaction, 'app.organization_id', organizationId);
        const document = normalizeBrazilianDocument(input.documentNumber);
        const [reservation] = await transaction.$queryRaw<
          { reserved: boolean }[]
        >`
          SELECT app_reserve_registration_document(${document}, ${organizationId}::uuid) AS reserved`;
        if (!reservation?.reserved)
          throw new ConflictException(
            'Registration document already exists',
            'REGISTRATION_DOCUMENT_ALREADY_EXISTS',
          );

        const [emailCheck] = await transaction.$queryRaw<
          { available: boolean }[]
        >`
          SELECT app_registration_email_available(${input.email}) AS available`;
        if (emailCheck?.available !== true)
          throw new ConflictException(
            'Registration email already exists',
            'REGISTRATION_EMAIL_ALREADY_EXISTS',
          );
      }

      await this.setLocal(
        transaction,
        'app.user_id',
        options.actorUserId ?? userId,
      );
      await this.setLocal(
        transaction,
        'app.is_platform_admin',
        String(options.platformAdmin ?? false),
      );
      await this.setLocal(transaction, 'app.organization_id', organizationId);
      await this.setLocal(transaction, 'app.business_unit_id', businessUnitId);
      await this.setLocal(transaction, 'app.business_unit_ids', businessUnitId);

      await transaction.user.create({
        data: {
          id: userId,
          email: input.email,
          normalizedEmail: input.email.trim().toLowerCase(),
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          displayName: `${input.firstName} ${input.lastName}`.trim(),
          status: 'ACTIVE',
          emailVerifiedAt: null,
          credential: { create: { passwordHash } },
        },
      });
      await transaction.organization.create({
        data: {
          id: organizationId,
          ownerUserId: userId,
          planId: plan.id,
          slug,
          displayName: input.organizationName.trim(),
          primarySegment: input.primarySegment,
          status: options.organizationStatus ?? 'ACTIVE',
          subscriptionStatus:
            options.subscriptionStatus ??
            (plan.commercial ? 'PENDING_PAYMENT' : 'TRIALING'),
          subscriptionStartedAt: now,
          currentPeriodStart: now,
          currentPeriodEnd:
            options.currentPeriodEnd ?? (plan.commercial ? null : trialEndsAt),
          externalCustomerId: options.externalCustomerId,
          externalSubscriptionId: options.externalSubscriptionId,
        },
      });
      if (input.acceptTerms && input.termsVersion && input.privacyVersion) {
        await transaction.organizationLegalAcceptance.create({
          data: {
            id: generateUuidV7(),
            organizationId,
            userId,
            termsVersion: input.termsVersion,
            privacyVersion: input.privacyVersion,
            acceptedAt: now,
            ipAddress: metadata?.ipAddress?.slice(0, 80) ?? null,
            userAgent: metadata?.userAgent?.slice(0, 512) ?? null,
            documentsSnapshot: {
              terms: legalDocument('termos'),
              privacy: legalDocument('privacidade'),
            } as unknown as Prisma.InputJsonValue,
          },
        });
      }
      const ownerRole = await transaction.role.create({
        data: {
          organizationId,
          key: OWNER_ROLE_KEY,
          name: 'Owner',
          description: 'Organization owner',
          permissions: [],
          allowedSurfaces: ['WEB', 'MOBILE'],
          isSystem: true,
        },
      });

      /**
       * Os papéis de técnico nascem com a organização.
       *
       * Sem eles a tela de equipe abriria com um seletor de papel contendo só
       * "Owner", e cadastrar o primeiro técnico exigiria compor permissões à
       * mão. Criar aqui é o que torna o cadastro possível no primeiro dia.
       */
      /**
       * Os ritmos de manutenção de RVT nascem com a organização.
       *
       * Sem eles a primeira visita técnica exigiria cadastrar um tipo antes, e
       * "Semanal, 7 dias" não é decisão que valha pedir a alguém.
       */
      await transaction.rvtMaintenanceType.createMany({
        data: RVT_MAINTENANCE_TYPE_SEEDS.map((tipo) => ({
          organizationId,
          key: tipo.key,
          label: tipo.label,
          intervalDays: tipo.intervalDays,
          intervalMonths: tipo.intervalMonths,
          sortOrder: tipo.sortOrder,
        })),
      });

      /**
       * O catálogo de refrigeração e climatização: roteiros de atendimento,
       * unidades do PMOC e o roteiro das visitas de RVT. Ponto de partida
       * editável — a mesma função que a migration aplicou às organizações
       * que já existiam (`app_seed_hvac_catalogs`).
       */
      await transaction.$executeRaw`SELECT app_seed_hvac_catalogs(${organizationId}::uuid)`;

      await transaction.role.createMany({
        data: ASSIGNABLE_TEAM_ROLES.map((papel) => ({
          organizationId,
          key: papel.key,
          name: papel.name,
          description: papel.description,
          permissions: [...papel.permissions],
          allowedSurfaces: [...papel.allowedSurfaces],
          isSystem: true,
        })),
      });
      await transaction.businessUnit.create({
        data: {
          id: businessUnitId,
          organizationId,
          slug: `${slug}-matriz`,
          isPrimary: true,
          legalName: input.legalName.trim(),
          tradeName: input.organizationName.trim(),
          type: input.businessUnitType,
          documentType: input.documentType,
          documentNumber: input.documentNumber,
          city: input.city.trim(),
          street: input.street.trim(),
          stateCode: input.stateCode.toUpperCase(),
          number: input.number?.trim() || null,
          complement: input.complement?.trim() || null,
        },
      });
      await transaction.organizationMembership.create({
        data: { organizationId, userId, roleId: ownerRole.id },
      });
      await transaction.businessUnitMembership.create({
        data: {
          organizationId,
          businessUnitId,
          userId,
          roleId: ownerRole.id,
        },
      });
      if (options.platformAdmin) {
        await transaction.auditLog.create({
          data: {
            organizationId,
            userId: options.actorUserId,
            action: 'PLATFORM_TENANT_CREATED',
            entityType: 'ORGANIZATION',
            entityId: organizationId,
            after: {
              ownerUserId: userId,
              planKey: plan.key,
              status: options.organizationStatus ?? 'ACTIVE',
              subscriptionStatus:
                options.subscriptionStatus ??
                (plan.commercial ? 'PENDING_PAYMENT' : 'TRIALING'),
            },
          },
        });
      }
      if (
        options.publicSignup &&
        !options.platformAdmin &&
        !options.deferOwnerEmailProvenance
      )
        await transaction.$queryRaw`SELECT app_register_account_email_owner(${userId}::uuid,${organizationId}::uuid)::text`;
      await queueWelcome?.(transaction, userId, organizationId);
      return { userId, organizationId, businessUnitId };
    };
    return existingTransaction
      ? work(existingTransaction)
      : this.prisma.$transaction(work);
  }

  private setLocal(
    transaction: Prisma.TransactionClient,
    key: string,
    value: string,
  ): Promise<unknown> {
    return transaction.$queryRawUnsafe(
      'SELECT set_config($1, $2, true)',
      key,
      value,
    );
  }
}
