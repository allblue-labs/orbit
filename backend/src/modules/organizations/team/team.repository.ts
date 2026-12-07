import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService, RlsTransaction } from '../../../database';
import { resolveIdentityUser } from '../../../database/rls/identity-scope';
import { generateUuidV7 } from '../../../utils';
import type { PrismaTransactionClient } from '../../../database/prisma.types';

/**
 * Escrita de pessoas da organização.
 *
 * Separado do `OrganizationRepository` porque o que acontece aqui atravessa
 * dois agregados — `User`/`Credential` são de identidade, `*Membership` é da
 * organização — e precisa acontecer numa transação só: um usuário criado sem
 * vínculo ficaria órfão, capaz de autenticar e incapaz de ver qualquer coisa.
 */
@Injectable()
export class TeamRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
  ) {}

  /**
   * Cria a pessoa e os dois vínculos, cobrando a vaga dentro da transação.
   *
   * `assertQuota` é entregue pelo chamador e roda **aqui dentro**, com o
   * contexto de inquilino já definido: contar assentos fora desta transação
   * abriria a janela em que duas criações simultâneas passam pelo mesmo teto.
   */
  createMember(
    input: {
      organizationId: string;
      businessUnitIds: readonly string[];
      roleId: string;
      usesCustomAccess: boolean;
      customPermissions: string[];
      customAllowedSurfaces: string[];
      actorId: string;
      email: string;
      normalizedEmail: string;
      firstName: string;
      lastName: string;
      passwordHash: string;
      /** O acesso concedido já disse que esta pessoa executa em campo. */
      fieldTechnicianEnabled: boolean;
      technicalResponsibleEnabled?: boolean;
    },
    assertQuota: (transaction: PrismaTransactionClient) => Promise<void>,
    queueWelcome?: (
      tx: PrismaTransactionClient,
      userId: string,
    ) => Promise<void>,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      await this.setLocal(
        transaction,
        'app.organization_id',
        input.organizationId,
      );
      await this.setLocal(
        transaction,
        'app.business_unit_ids',
        input.businessUnitIds.join(','),
      );

      const existente = await resolveIdentityUser(
        transaction,
        input.normalizedEmail,
      );
      if (existente) return { conflict: 'EMAIL_TAKEN' as const };

      await assertQuota(transaction);

      const userId = generateUuidV7();
      await this.setLocal(transaction, 'app.user_id', userId);
      const user = await transaction.user.create({
        data: {
          id: userId,
          email: input.email,
          normalizedEmail: input.normalizedEmail,
          firstName: input.firstName,
          lastName: input.lastName,
          displayName: `${input.firstName} ${input.lastName}`.trim(),
          status: 'ACTIVE',
          // Verification records possession of the mailbox, independently of mobile access.
          emailVerifiedAt: null,
          credential: {
            create: {
              passwordHash: input.passwordHash,
              /** O ponto do fluxo: a senha do owner não sobrevive ao 1º acesso. */
              mustChangePassword: true,
            },
          },
        },
        select: { id: true },
      });

      await transaction.organizationMembership.create({
        data: {
          organizationId: input.organizationId,
          userId: user.id,
          roleId: input.roleId,
          usesCustomAccess: input.usesCustomAccess,
          customPermissions: input.customPermissions,
          customAllowedSurfaces: input.customAllowedSurfaces,
        },
      });
      await transaction.businessUnitMembership.createMany({
        data: input.businessUnitIds.map((businessUnitId) => ({
          organizationId: input.organizationId,
          businessUnitId,
          userId: user.id,
          roleId: input.roleId,
        })),
      });
      /**
       * O perfil profissional, na mesma transação do vínculo.
       *
       * Fora dela, um erro depois do `create` deixaria um técnico cadastrado e
       * invisível para a operação — exatamente o estado que esta linha existe
       * para não acontecer mais.
       *
       * A responsabilidade técnica não é deduzida de permissões: liga só
       * quando o papel escolhido é o de Responsável técnico, que é a
       * designação explícita de quem cadastra.
       */
      if (input.fieldTechnicianEnabled || input.technicalResponsibleEnabled) {
        await transaction.professionalProfile.create({
          data: {
            organizationId: input.organizationId,
            userId: user.id,
            fieldTechnicianEnabled: input.fieldTechnicianEnabled,
            technicalResponsibleEnabled:
              input.technicalResponsibleEnabled ?? false,
            active: true,
          },
        });
      }

      await transaction.auditLog.create({
        data: {
          organizationId: input.organizationId,
          userId: input.actorId,
          action: 'ORGANIZATION_MEMBER_CREATED',
          entityType: 'ORGANIZATION_MEMBERSHIP',
          entityId: user.id,
          metadata: {
            targetUserId: user.id,
            roleId: input.roleId,
            unitCount: input.businessUnitIds.length,
            usesCustomAccess: input.usesCustomAccess,
            fieldTechnicianEnabled: input.fieldTechnicianEnabled,
            technicalResponsibleEnabled:
              input.technicalResponsibleEnabled ?? false,
          },
        },
      });

      await queueWelcome?.(transaction, user.id);
      return { userId: user.id };
    });
  }

  /** O membro, com o vínculo e o papel — para responder e para autorizar. */
  findMember(organizationId: string, userId: string) {
    return this.rls.run((transaction) =>
      transaction.organizationMembership.findFirst({
        where: { organizationId, userId, deletedAt: null },
        select: {
          id: true,
          userId: true,
          status: true,
          joinedAt: true,
          usesCustomAccess: true,
          customPermissions: true,
          customAllowedSurfaces: true,
          mobileDelegations: true,
          user: {
            select: {
              id: true,
              displayName: true,
              /* O formulário de correção edita as duas partes separadas, e não
                 o `displayName` — reparti-lo de volta adivinharia onde o nome
                 termina. */
              firstName: true,
              lastName: true,
              email: true,
              avatarUrl: true,
              status: true,
            },
          },
          role: {
            select: {
              id: true,
              key: true,
              name: true,
              permissions: true,
              allowedSurfaces: true,
            },
          },
        },
      }),
    );
  }

  /**
   * Corrige nome e e-mail de quem a organização cadastrou.
   *
   * ## O e-mail é único no Orbit inteiro
   *
   * `normalizedEmail` tem índice único global, e a verificação acontece **dentro
   * da transação**: conferir antes abriria a janela em que duas correções
   * simultâneas escolhem o mesmo endereço e a segunda estoura como erro de banco
   * — `conflict` existe para que a recusa chegue como regra, e não como falha.
   *
   * `displayName` é recomposto aqui porque é dado derivado: deixá-lo parado
   * exibiria o nome antigo em todo documento emitido depois da correção.
   */
  updateMemberIdentity(input: {
    organizationId: string;
    userId: string;
    actorId: string;
    email?: string;
    normalizedEmail?: string;
    firstName?: string;
    lastName?: string;
  }) {
    return this.prisma.$transaction(async (transaction) => {
      await this.setLocal(
        transaction,
        'app.organization_id',
        input.organizationId,
      );

      const atual = await transaction.user.findUnique({
        where: { id: input.userId },
        select: { firstName: true, lastName: true, normalizedEmail: true },
      });
      if (!atual) return { missing: true as const };

      /* A comparação com o e-mail atual é o que torna "reenviar o mesmo
         endereço" diferente de "pedir o endereço de outra pessoa": sem ela,
         salvar o formulário sem mexer no e-mail devolveria conflito com a
         própria pessoa. */
      if (
        input.normalizedEmail &&
        input.normalizedEmail !== atual.normalizedEmail
      ) {
        const existente = await resolveIdentityUser(
          transaction,
          input.normalizedEmail,
        );
        if (existente) return { conflict: 'EMAIL_TAKEN' as const };
      }

      const firstName = input.firstName ?? atual.firstName;
      const lastName = input.lastName ?? atual.lastName;

      await this.setLocal(transaction, 'app.user_id', input.userId);
      await transaction.user.update({
        where: { id: input.userId },
        data: {
          firstName,
          lastName,
          displayName: `${firstName} ${lastName}`.trim(),
          ...(input.email && input.normalizedEmail
            ? { email: input.email, normalizedEmail: input.normalizedEmail }
            : {}),
        },
      });

      await transaction.auditLog.create({
        data: {
          organizationId: input.organizationId,
          userId: input.actorId,
          action: 'ORGANIZATION_MEMBER_IDENTITY_UPDATED',
          entityType: 'USER',
          entityId: input.userId,
          metadata: {
            targetUserId: input.userId,
            /** Quais campos mudaram — nunca o valor antigo do e-mail. */
            nameChanged:
              firstName !== atual.firstName || lastName !== atual.lastName,
            emailChanged:
              input.normalizedEmail !== undefined &&
              input.normalizedEmail !== atual.normalizedEmail,
          },
        },
      });

      return { updated: true as const };
    });
  }

  /**
   * Desligamento: o vínculo sai, a pessoa fica.
   *
   * `User` não é apagado de propósito. Ele assina laudo, executa atendimento e
   * aparece no histórico; removê-lo deixaria documento emitido sem autor. O que
   * se desfaz é o vínculo — e é ele que ocupa a vaga do plano.
   */
  removeMember(organizationId: string, userId: string) {
    return this.prisma.$transaction(async (transaction) => {
      await this.setLocal(transaction, 'app.organization_id', organizationId);
      const agora = new Date();
      await transaction.organizationMembership.updateMany({
        where: { organizationId, userId, deletedAt: null },
        data: { status: 'INACTIVE', deletedAt: agora, mobileDelegations: [] },
      });
      await transaction.businessUnitMembership.updateMany({
        where: { organizationId, userId, deletedAt: null },
        data: { status: 'INACTIVE', deletedAt: agora },
      });
      /**
       * As sessões abertas morrem junto.
       *
       * Sem isto, o desligado continuaria trabalhando com o token que já tinha
       * na mão até ele expirar — e o motivo de desligar alguém costuma ser
       * exatamente não querer isso.
       */
      await this.setLocal(transaction, 'app.user_id', userId);
      await transaction.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: agora },
      });
    });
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
