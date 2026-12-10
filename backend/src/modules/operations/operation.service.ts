import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OperationKind, OperationStatus } from '../../contracts';
import {
  ConflictException,
  EntityNotFoundException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import type {
  AssignOperationUserDto,
  ChangeOperationStatusDto,
  CreateOperationDto,
  OperationQueryDto,
  OperationServiceItemDto,
  UpdateOperationDto,
} from './dto/operation.dto';
import { OperationRepository } from './operation.repository';
import { requiresAssignmentAuthorization } from './operation-authorization';
import { OperationStorageService } from './operation-storage.service';
import { OperationStateMachine } from './operation-state-machine';
import { WorkforceRepository } from '../workforce/workforce.repository';
import { MobileNotificationService } from '../notifications/mobile-notification.service';
import {
  type WorkNoticeChange,
  workNoticeWithdrawn,
} from '../notifications/work-notice';
import {
  EntitlementService,
  UsageResource,
} from '../subscription-plans/entitlements';
import { generateUuidV7 } from '../../utils';
import { FileObjectService } from '../storage/file-object.service';
import type { OperationFieldRecordReadModel } from './operation.read-models';
import { ChecklistService } from './checklist.service';
import { PlanCapability } from '../subscription-plans/catalog/plan-catalog.types';
import {
  buildServiceItems,
  type ExistingServiceItem,
} from './operation-service-items';

const COMPLETED_RESCHEDULE_MESSAGE =
  'Uma operação concluída não pode ser reagendada. O proprietário pode reabri-la em Alterar status.';

type NotifiableOperation = {
  id: string;
  organizationId: string;
  businessUnitId: string;
  updatedAt: Date;
  authorizedAt?: Date | null;
};

@Injectable()
export class OperationService {
  private readonly logger = new Logger(OperationService.name);

  constructor(
    private readonly repository: OperationRepository,
    private readonly storage: OperationStorageService,
    private readonly workforce: WorkforceRepository,
    private readonly entitlements: EntitlementService,
    /** Assina as URLs das imagens do registro de campo. */
    private readonly files: FileObjectService,
    private readonly checklists: ChecklistService,
    @Optional()
    private readonly mobileNotifications?: MobileNotificationService,
  ) {}

  list(organizationId: string, query: OperationQueryDto) {
    this.validateSchedule(query.scheduledFrom, query.scheduledTo);
    return this.repository.list(organizationId, query);
  }

  async get(id: string, organizationId: string) {
    const operation = await this.repository.find(id, organizationId);
    if (!operation) throw new EntityNotFoundException('Operation', id);
    return operation;
  }

  async create(
    organizationId: string,
    actorId: string,
    input: CreateOperationDto,
  ) {
    this.validateSchedule(input.scheduledStart, input.scheduledEnd);
    const assetIds = [...new Set(input.assetIds ?? [])];
    const references = await this.validateReferences(
      organizationId,
      input.businessUnitId,
      input.customerId,
      assetIds,
      input.customerAddressId,
    );
    const secundario = await this.validateSecondaryService(
      organizationId,
      input.customerId ?? references.assetCustomerId,
      {
        kind: input.secondaryKind ?? null,
        customerAddressId: input.secondaryCustomerAddressId ?? null,
        sector: input.secondarySector?.trim() || null,
      },
    );
    const itens = input.serviceItems?.length
      ? await this.resolveServiceItems(
          organizationId,
          input.businessUnitId,
          input.serviceItems,
          Boolean(secundario.kind),
          [],
        )
      : null;
    await this.validateTechnicianAssignments(
      organizationId,
      input.businessUnitId,
      input.responsibleFieldTechnicianId,
      input.auxiliaryTechnicianIds ?? [],
    );
    const auxiliares = input.auxiliaryTechnicianIds ?? [];
    if (input.checklists?.length)
      await this.entitlements.assertCapability(
        organizationId,
        PlanCapability.OPERATIONS,
      );
    try {
      /**
       * A ordem de serviço é a unidade comercial de OS.
       *
       * A cota mensal é cobrada da ordem canônica criada — não de tentativas
       * de renderizar o documento dela, que podem ser muitas para a mesma
       * ordem (§46). A cobrança e a criação estão na mesma transação: se o
       * mês acabou, não sobra ordem criada sem cota.
       */
      /**
       * Escalar alguém não compra licença.
       *
       * A vaga de equipe de campo é cobrada quando a pessoa é **habilitada**
       * para operar, e não quando ela aparece numa ordem: designar o mesmo
       * técnico em dez atendimentos continua sendo uma pessoa. Auxiliares são
       * elegíveis pelo vínculo e pelo acesso ao aplicativo.
       */
      const operation = await this.entitlements.guardUsage(
        organizationId,
        UsageResource.SERVICE_ORDERS_CREATED,
        (criada: { id: string }) => ({ type: 'OPERATION', id: criada.id }),
        async () => {
          const created = await this.repository.create(
            {
              organizationId,
              businessUnitId: input.businessUnitId,
              customerId: input.customerId ?? references.assetCustomerId,
              customerAddressId: input.customerAddressId,
              sector: input.sector,
              secondaryKind: secundario.kind,
              secondaryCustomerAddressId: secundario.customerAddressId,
              secondarySector: secundario.sector,
              /* Com itens, o valor da OS é a soma deles: o que veio em
                 `manualAmount` não vale. */
              manualAmount: itens ? itens.total : input.manualAmount,
              serviceItems: itens
                ? {
                    create: itens.rows.map((row) => ({
                      ...row,
                      organizationId,
                      businessUnitId: input.businessUnitId,
                    })),
                  }
                : undefined,
              code: input.code.trim().toUpperCase(),
              kind: input.kind,
              title: input.title,
              description: input.description,
              status: input.scheduledStart
                ? OperationStatus.SCHEDULED
                : OperationStatus.OPEN,
              priority: input.priority,
              scheduledStart: input.scheduledStart,
              scheduledEnd: input.scheduledEnd,
              location: input.location as Prisma.InputJsonValue | undefined,
              data: input.data as Prisma.InputJsonValue | undefined,
              createdById: actorId,
              responsibleFieldTechnicianId: input.responsibleFieldTechnicianId,
              /* Omitido vira `false` pelo padrão da coluna; explicitar aqui
                 mantém a regra visível no único lugar que a aplica. */
              amountVisibleInField: input.amountVisibleInField ?? false,
            },
            actorId,
            this.json({ code: input.code, title: input.title }),
            auxiliares,
            assetIds,
          );
          // guardUsage mantém uma transação ambiente: qualquer falha ao
          // vincular os modelos desfaz a operação e o consumo da cota juntos.
          for (const selection of input.checklists ?? [])
            await this.checklists.start(
              created.id,
              organizationId,
              actorId,
              selection,
            );
          return input.checklists?.length
            ? this.get(created.id, organizationId)
            : created;
        },
      );
      const recipients = [
        input.responsibleFieldTechnicianId,
        ...(input.auxiliaryTechnicianIds ?? []),
      ].filter((value): value is string => Boolean(value));
      for (const recipient of new Set(recipients))
        await this.notifyAssignment(operation, recipient);
      return operation;
    } catch (error) {
      this.mapConflict(error);
    }
  }

  async update(
    id: string,
    organizationId: string,
    actorId: string,
    input: UpdateOperationDto,
  ) {
    if (
      input.responsibleFieldTechnicianId !== undefined ||
      input.auxiliaryTechnicianIds !== undefined
    )
      throw new ValidationException(
        'Use explicit assignment commands to change operation technicians',
      );
    const current = await this.get(id, organizationId);
    const changesSchedule =
      (input.scheduledStart !== undefined &&
        input.scheduledStart?.getTime() !==
          current.scheduledStart?.getTime()) ||
      (input.scheduledEnd !== undefined &&
        input.scheduledEnd?.getTime() !== current.scheduledEnd?.getTime());
    if (changesSchedule && current.status === OperationStatus.COMPLETED) {
      throw new ConflictException(
        COMPLETED_RESCHEDULE_MESSAGE,
        'OPERATION_COMPLETED_RESCHEDULE',
      );
    }
    if (changesSchedule && current.status === OperationStatus.CANCELLED)
      throw new ConflictException(
        'Reabra o atendimento cancelado antes de definir um novo horário.',
        'OPERATION_CANCELLED_RESCHEDULE',
      );
    const businessUnitId = input.businessUnitId ?? current.businessUnitId;
    const customerId = input.customerId ?? current.customerId ?? undefined;
    const assetIds =
      input.assetIds ?? current.assets.map((link) => link.asset.id);
    const customerAddressId =
      input.customerAddressId ?? current.customerAddressId ?? undefined;
    this.validateSchedule(
      input.scheduledStart === undefined
        ? current.scheduledStart
        : input.scheduledStart,
      input.scheduledEnd === undefined
        ? current.scheduledEnd
        : input.scheduledEnd,
    );
    await this.validateReferences(
      organizationId,
      businessUnitId,
      customerId,
      assetIds,
      customerAddressId,
    );
    /* PATCH: o que não veio continua como está; `secondaryKind: null` tira o
       secundário inteiro. O resultado é validado de novo contra o cliente,
       que pode ter mudado nesta mesma edição. */
    const mexeNoSecundario =
      input.secondaryKind !== undefined ||
      input.secondaryCustomerAddressId !== undefined ||
      input.secondarySector !== undefined;
    const atual = current.secondaryKind
      ? {
          kind: current.secondaryKind,
          customerAddressId: current.secondaryCustomerAddressId,
          sector: current.secondarySector,
        }
      : null;
    const secundario = mexeNoSecundario
      ? input.secondaryKind === null
        ? { kind: null, customerAddressId: null, sector: null }
        : {
            kind: input.secondaryKind ?? atual?.kind ?? null,
            customerAddressId:
              input.secondaryCustomerAddressId === undefined
                ? (atual?.customerAddressId ?? null)
                : input.secondaryCustomerAddressId,
            sector:
              input.secondarySector === undefined
                ? (atual?.sector ?? null)
                : input.secondarySector?.trim() || null,
          }
      : {
          kind: atual?.kind ?? null,
          customerAddressId: atual?.customerAddressId ?? null,
          sector: atual?.sector ?? null,
        };
    await this.validateSecondaryService(organizationId, customerId, secundario);
    /* Itens: a lista enviada substitui a atual. Sem lista, os itens ficam —
       a não ser que a unidade mude (o vínculo do item inclui a unidade) ou que
       o secundário saia (os itens dele saem junto). */
    const itensAtuais = current.serviceItems ?? [];
    const mudaUnidade =
      input.businessUnitId !== undefined &&
      input.businessUnitId !== current.businessUnitId;
    const perdeSecundario =
      !secundario.kind &&
      itensAtuais.some((item) => item.serviceSlot === 'SECONDARY');
    const entrada: OperationServiceItemDto[] | undefined =
      input.serviceItems ??
      (itensAtuais.length && (mudaUnidade || perdeSecundario)
        ? itensAtuais
            .filter((item) => secundario.kind || item.serviceSlot === 'PRIMARY')
            .map((item) => ({
              slot: item.serviceSlot as OperationServiceItemDto['slot'],
              catalogItemId: item.catalogItemId ?? undefined,
              description: item.description,
              quantity: Number(item.quantity.toString()),
              unitPrice: Number(item.unitPrice.toString()),
            }))
        : undefined);
    const itens = entrada
      ? await this.resolveServiceItems(
          organizationId,
          businessUnitId,
          entrada,
          Boolean(secundario.kind),
          itensAtuais,
        )
      : null;
    /* Com itens, o valor é a soma. Itens tirados todos: vale o valor manual
       enviado, ou nenhum — a soma antiga não fica como se fosse digitada. */
    const manualAmount = itens
      ? itens.rows.length
        ? itens.total
        : (input.manualAmount ?? null)
      : itensAtuais.length
        ? undefined
        : input.manualAmount;
    /* O secundário saindo leva junto os checklists dele que ainda estão
       abertos; os concluídos ficam, porque já são registro. */
    const checklistsDoSecundario =
      !secundario.kind && current.secondaryKind
        ? (current.checklistExecutions ?? []).filter(
            (checklist) =>
              checklist.serviceSlot === 'SECONDARY' &&
              checklist.status === 'IN_PROGRESS',
          )
        : [];
    try {
      const atualizada = await this.repository.update(
        id,
        {
          businessUnit: input.businessUnitId
            ? { connect: { id: input.businessUnitId } }
            : undefined,
          customer: input.customerId
            ? { connect: { id: input.customerId } }
            : undefined,
          customerAddress: input.customerAddressId
            ? { connect: { id: input.customerAddressId } }
            : undefined,
          sector: input.sector,
          ...(mexeNoSecundario
            ? {
                secondaryKind: secundario.kind,
                secondarySector: secundario.sector,
                secondaryCustomerAddress: secundario.customerAddressId
                  ? { connect: { id: secundario.customerAddressId } }
                  : { disconnect: true },
              }
            : {}),
          manualAmount,
          code: input.code?.trim().toUpperCase(),
          kind: input.kind,
          title: input.title,
          description: input.description,
          priority: input.priority,
          scheduledStart: changesSchedule ? input.scheduledStart : undefined,
          scheduledEnd: changesSchedule ? input.scheduledEnd : undefined,
          location: input.location as Prisma.InputJsonValue | undefined,
          data: input.data as Prisma.InputJsonValue | undefined,
          /* `undefined` quando o campo não veio: é um `PATCH`, e ausente
             significa "não mexi nisso", não "desligue". */
          amountVisibleInField: input.amountVisibleInField,
        },
        actorId,
        this.json({ changedFields: Object.keys(input) }),
        changesSchedule,
        itens
          ? itens.rows.map((row) => ({
              ...row,
              organizationId,
              businessUnitId,
            }))
          : undefined,
      );
      await this.notifyTechnicians(atualizada, 'UPDATED');
      if (!checklistsDoSecundario.length) return atualizada;
      for (const checklist of checklistsDoSecundario)
        await this.checklists.cancel(checklist.id, organizationId, actorId);
      return this.get(id, organizationId);
    } catch (error) {
      if (
        changesSchedule &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new ConflictException(
          COMPLETED_RESCHEDULE_MESSAGE,
          'OPERATION_COMPLETED_RESCHEDULE',
        );
      }
      this.mapConflict(error);
    }
  }

  async changeStatus(
    id: string,
    organizationId: string,
    actorId: string,
    input: ChangeOperationStatusDto,
    permissions?: readonly string[],
    isOrganizationOwner = false,
  ) {
    const current = await this.get(id, organizationId);
    /**
     * `*` concede tudo — como no `PermissionsGuard` e no `OperationMapper`.
     *
     * Este guarda lia a lista de permissões por igualdade exata, enquanto o
     * mapa de `allowedActions` (corrigido na PR-FE-01) e o próprio
     * `PermissionsGuard` honram o curinga. A mesma lista, dois significados: o
     * Read Model publicava `CHANGE_STATUS` para o dono da organização e este
     * método respondia 403 — o menu enganoso seguido de recusa que a PR-FE-02
     * existe para eliminar.
     *
     * A regra de negócio não muda: quem gerencia a carteira segue podendo, e
     * quem não gerencia segue precisando estar escalado.
     */
    const manages =
      permissions?.includes('*') ||
      permissions?.includes('operations.assign') ||
      permissions?.includes('operations.update');
    if (
      !isOrganizationOwner &&
      current.responsibleFieldTechnicianId &&
      permissions &&
      !manages
    ) {
      const assigned =
        current.responsibleFieldTechnicianId === actorId ||
        current.auxiliaryTechnicians.some(
          (assignment) => assignment.userId === actorId,
        );
      if (!assigned)
        throw new ForbiddenException(
          'Operation execution requires assignment and permission',
        );
    }
    const from = current.status;
    const reopening =
      (from === OperationStatus.COMPLETED ||
        from === OperationStatus.CANCELLED) &&
      input.status === OperationStatus.OPEN;
    if (reopening && !isOrganizationOwner)
      throw new ForbiddenException(
        'Somente o proprietário pode reabrir uma operação concluída ou cancelada.',
      );
    if (!reopening && !OperationStateMachine.allows(from, input.status)) {
      throw new ValidationException(
        `Status transition from ${from} to ${input.status} is not allowed`,
      );
    }
    const now = new Date();
    const result = await this.repository.changeStatus(
      id,
      from,
      input.status,
      {
        status: input.status,
        ...(reopening ? { scheduledStart: null, scheduledEnd: null } : {}),
        startedAt:
          input.status === OperationStatus.IN_PROGRESS
            ? (current.startedAt ?? now)
            : reopening
              ? null
              : undefined,
        startedByUserId:
          input.status === OperationStatus.IN_PROGRESS &&
          !current.startedByUserId
            ? actorId
            : reopening
              ? null
              : undefined,
        completedAt:
          input.status === OperationStatus.COMPLETED
            ? now
            : reopening
              ? null
              : undefined,
        completedByUserId:
          input.status === OperationStatus.COMPLETED
            ? actorId
            : reopening
              ? null
              : undefined,
      },
      actorId,
      this.json({
        reason: input.reason,
        ...(reopening
          ? {
              previousCompletion: {
                completedAt: current.completedAt?.toISOString() ?? null,
                completedByUserId: current.completedByUserId,
                startedAt: current.startedAt?.toISOString() ?? null,
                startedByUserId: current.startedByUserId,
                scheduledStart: current.scheduledStart?.toISOString() ?? null,
                scheduledEnd: current.scheduledEnd?.toISOString() ?? null,
              },
            }
          : {}),
      }),
    );
    if (!result) {
      throw new ConflictException(
        'Operation status changed concurrently; reload and try again',
      );
    }
    if (input.status === OperationStatus.CANCELLED)
      await this.notifyTechnicians(current, 'CANCELLED');
    return result;
  }

  async assign(
    id: string,
    organizationId: string,
    actorId: string,
    input: AssignOperationUserDto,
  ) {
    const operation = await this.get(id, organizationId);
    const resultado = operation.responsibleFieldTechnicianId
      ? await this.addAuxiliaryTechnician(
          id,
          organizationId,
          actorId,
          input.userId,
        )
      : await this.replaceResponsibleFieldTechnician(
          id,
          organizationId,
          actorId,
          input.userId,
        );

    /**
     * Sem exigência, atribuir **é** autorizar.
     *
     * Sem este carimbo o recurso teria uma bomba-relógio: um atendimento
     * atribuído hoje, com a chave desligada, nasceria sem autorização — e
     * sumiria da fila do técnico no dia em que alguém ligasse a chave. A
     * organização veria trabalho já distribuído desaparecer sem ninguém ter
     * tocado nele.
     *
     * A migração carimbou o passado pela mesma razão. Isto mantém a promessa
     * daqui para frente: ligar a exigência vale para o que for atribuído
     * **depois**, nunca para o que já estava nas mãos de alguém.
     */
    if (
      resultado.authorizedAt === null &&
      !(await this.requiresAuthorization(organizationId))
    ) {
      return this.repository.setAuthorization(
        id,
        organizationId,
        actorId,
        true,
        /* Sem trilha: não foi decisão, foi a política da organização. */
        false,
      );
    }
    return resultado;
  }

  /**
   * Autoriza a atribuição — ou retira a autorização.
   *
   * ## Só faz sentido onde a organização exige
   *
   * Carimbar um atendimento numa organização que não liga a chave não muda
   * nada e confundiria a trilha: alguém leria "autorizado por" e concluiria
   * que existe uma etapa que ninguém cumpre. A recusa é explícita.
   *
   * ## Revogar tira da fila de quem já a tinha
   *
   * É o ponto do recurso: o dono errou a atribuição, revoga, e o atendimento
   * some do aplicativo do técnico. O que já foi executado fica — revogar não
   * apaga trabalho, só interrompe o que ainda não começou.
   */
  async setAuthorization(
    id: string,
    organizationId: string,
    actorId: string,
    autorizar: boolean,
  ) {
    await this.get(id, organizationId);
    if (!(await this.requiresAuthorization(organizationId))) {
      throw new ValidationException(
        'This organization does not require assignment authorization',
      );
    }
    return this.repository.setAuthorization(
      id,
      organizationId,
      actorId,
      autorizar,
    );
  }

  /**
   * Autoriza várias atribuições numa chamada.
   *
   * ## Por que não é um laço de `setAuthorization`
   *
   * Porque a exigência da organização e a existência de cada operação seriam
   * consultadas uma vez por id: autorizar trinta atendimentos faria sessenta
   * consultas para responder duas perguntas. A exigência é da organização e se lê
   * uma vez; a existência vira uma consulta que confere os trinta juntos.
   *
   * ## Já autorizado não é erro
   *
   * Duas pessoas podem clicar no mesmo botão, e o segundo clique não deve falhar —
   * o estado desejado já é o que está lá. O resultado diz quantos mudaram, que é a
   * pergunta que a tela faz.
   *
   * ## Um id de fora da organização derruba a chamada inteira
   *
   * E não é rigor: autorizar parcialmente e devolver "26 de 30" deixaria o dono sem
   * saber quais quatro ficaram de fora nem por quê. O que não existe aqui é erro de
   * quem chamou, não um caso a tolerar.
   */
  async authorizeMany(
    organizationId: string,
    actorId: string,
    operationIds: readonly string[],
  ): Promise<{ authorized: number }> {
    if (!(await this.requiresAuthorization(organizationId))) {
      throw new ValidationException(
        'This organization does not require assignment authorization',
      );
    }

    const encontrados = await this.repository.findIdsWithin(
      organizationId,
      operationIds,
    );
    if (encontrados.length !== new Set(operationIds).size) {
      throw new EntityNotFoundException('Operation');
    }

    /*
     * Só o que está atribuído é autorizável.
     *
     * Carimbar um atendimento sem responsável liberaria para o campo um trabalho que
     * não é de ninguém — e ele some da fila de pendências sem nunca ter chegado a um
     * técnico.
     */
    const semResponsavel = encontrados.filter(
      (operation) => !operation.responsibleFieldTechnicianId,
    );
    if (semResponsavel.length) {
      throw new ValidationException(
        'Only assigned operations can be authorized: assign a responsible technician first',
      );
    }

    return {
      authorized: await this.repository.authorizeMany(
        organizationId,
        actorId,
        encontrados
          .filter((operation) => operation.authorizedAt === null)
          .map((operation) => operation.id),
      ),
    };
  }

  /** A organização exige autorização depois da atribuição? */
  async requiresAuthorization(organizationId: string): Promise<boolean> {
    return requiresAssignmentAuthorization(
      await this.repository.organizationSettings(organizationId),
    );
  }

  async unassign(
    id: string,
    userId: string,
    organizationId: string,
    actorId: string,
  ): Promise<void> {
    const operation = await this.get(id, organizationId);
    if (operation.responsibleFieldTechnicianId === userId)
      throw new ValidationException(
        'Responsible field technician must be replaced explicitly',
      );
    const removed = await this.repository.removeAuxiliaryTechnician(
      id,
      organizationId,
      userId,
      actorId,
    );
    if (!removed)
      throw new EntityNotFoundException('Operation auxiliary technician');
    await this.notifyWork(operation, userId, 'UNASSIGNED');
  }

  async replaceResponsibleFieldTechnician(
    id: string,
    organizationId: string,
    actorId: string,
    userId: string,
  ) {
    const operation = await this.get(id, organizationId);
    await this.assertFieldTechnician(
      organizationId,
      operation.businessUnitId,
      userId,
    );
    if (operation.responsibleFieldTechnicianId === userId)
      throw new ConflictException(
        'User is already the responsible field technician',
      );
    const result = await this.repository.replaceResponsibleFieldTechnician(
      id,
      organizationId,
      operation.responsibleFieldTechnicianId,
      userId,
      actorId,
    );
    await this.notifyAssignment(result, userId);
    if (operation.responsibleFieldTechnicianId)
      await this.notifyWork(
        operation,
        operation.responsibleFieldTechnicianId,
        'UNASSIGNED',
      );
    return result;
  }

  async addAuxiliaryTechnician(
    id: string,
    organizationId: string,
    actorId: string,
    userId: string,
  ) {
    const operation = await this.get(id, organizationId);
    if (operation.responsibleFieldTechnicianId === userId)
      throw new ValidationException(
        'Responsible field technician cannot also be an auxiliary technician',
      );
    if (!operation.responsibleFieldTechnicianId)
      throw new ValidationException(
        'Selecione um técnico operacional antes de salvar os auxiliares.',
      );
    await this.assertAuxiliaryTechnicians(
      organizationId,
      operation.businessUnitId,
      [userId],
    );
    /** Designação não consome vaga: a pessoa já está habilitada (§24). */
    const result = await this.repository.addAuxiliaryTechnician(
      id,
      organizationId,
      userId,
      actorId,
    );
    if (!result)
      throw new ConflictException('Auxiliary technician is already assigned');
    await this.notifyAssignment(result, userId);
    return result;
  }

  private notifyAssignment(
    operation: NotifiableOperation,
    recipientUserId: string,
  ): Promise<void> {
    return this.notifyWork(operation, recipientUserId, 'ASSIGNED');
  }

  /**
   * Avisa todos os técnicos do atendimento — responsável e auxiliares.
   *
   * Editar e cancelar mudam o trabalho de quem já o tinha; sem isto o técnico
   * só descobria abrindo o app (ou chegando ao cliente para um atendimento
   * cancelado).
   */
  private async notifyTechnicians(
    operation: NotifiableOperation & {
      responsibleFieldTechnicianId: string | null;
      auxiliaryTechnicians?: readonly { userId: string }[];
    },
    change: Extract<WorkNoticeChange, 'UPDATED' | 'CANCELLED'>,
  ): Promise<void> {
    const recipients = new Set(
      [
        operation.responsibleFieldTechnicianId,
        ...(operation.auxiliaryTechnicians ?? []).map((x) => x.userId),
      ].filter((x): x is string => !!x),
    );
    for (const recipient of recipients)
      await this.notifyWork(operation, recipient, change);
  }

  private async notifyWork(
    operation: NotifiableOperation,
    recipientUserId: string,
    change: WorkNoticeChange,
  ): Promise<void> {
    if (!this.mobileNotifications) return;
    try {
      // Cancelado ou retirado só interessa a quem via o atendimento: com a
      // autorização exigida e ainda não dada, ele nunca chegou ao técnico.
      if (
        workNoticeWithdrawn(change) &&
        !operation.authorizedAt &&
        (await this.requiresAuthorization(operation.organizationId))
      )
        return;
      await this.mobileNotifications.materialize({
        organizationId: operation.organizationId,
        businessUnitId: operation.businessUnitId,
        recipientUserId,
        type: 'WORK_ASSIGNED',
        // A chave de deduplicação inclui a mudança: o mesmo `updatedAt` com
        // mudanças diferentes não colide, e um pedido repetido não duplica.
        factId: `${operation.id}:${operation.updatedAt.toISOString()}`,
        resourceId: operation.id,
        correlationId: generateUuidV7(),
        ...(change === 'ASSIGNED' ? {} : { change }),
      });
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'mobile_notification_materialization_failed',
          type: 'WORK_ASSIGNED',
          change,
          errorClass:
            error instanceof Error ? error.constructor.name : 'Unknown',
        }),
      );
    }
  }

  async removeAuxiliaryTechnician(
    id: string,
    organizationId: string,
    actorId: string,
    userId: string,
  ) {
    const operation = await this.get(id, organizationId);
    const result = await this.repository.removeAuxiliaryTechnician(
      id,
      organizationId,
      userId,
      actorId,
    );
    if (!result)
      throw new EntityNotFoundException(
        'Operation auxiliary technician',
        userId,
      );
    await this.notifyWork(operation, userId, 'UNASSIGNED');
    return result;
  }

  async history(id: string, organizationId: string) {
    await this.get(id, organizationId);
    return (await this.repository.timeline(id)).history;
  }

  async timeline(id: string, organizationId: string) {
    await this.get(id, organizationId);
    const timeline = await this.repository.timeline(id);
    return {
      events: timeline.history,
      attachments: timeline.attachments.map((attachment) => ({
        id: attachment.id,
        operationId: attachment.operationId,
        uploadedById: attachment.uploadedById,
        uploadedBy: attachment.uploadedBy,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        size: attachment.size,
        checksum: attachment.checksum,
        createdAt: attachment.createdAt,
      })),
    };
  }

  async attach(
    id: string,
    organizationId: string,
    actorId: string,
    file: Express.Multer.File | undefined,
  ) {
    await this.get(id, organizationId);
    if (!file || file.size === 0) {
      throw new ValidationException('Attachment file is required');
    }
    const stored = await this.storage.store(file, organizationId);
    try {
      return await this.repository.createAttachment(
        {
          operationId: id,
          uploadedById: actorId,
          fileName: this.fileName(stored.fileName),
          mimeType: stored.mimeType || 'application/octet-stream',
          size: stored.size,
          storageKey: stored.storageKey,
          storageProvider: stored.storageProvider,
          storageBucket: stored.storageBucket,
          checksum: stored.checksum,
        },
        actorId,
      );
    } catch (error) {
      await this.storage.remove(stored.storageKey).catch(() => undefined);
      throw error;
    }
  }

  /**
   * O registro de campo: o que o técnico fotografou e o que o cliente assinou.
   *
   * ## Por que a web precisa disto
   *
   * As fotos e a assinatura eram gravadas pelo aplicativo e só apareciam **dentro
   * do PDF**. Quem acompanha o fluxo pela plataforma não tinha como ver se havia
   * evidência nem se o cliente assinou, a não ser emitindo o documento e abrindo o
   * arquivo — o que só é possível depois de o atendimento acabar.
   *
   * ## As URLs são assinadas na hora
   *
   * O arquivo mora no storage, fora da API, e o acesso a ele é temporário. Assinar
   * na leitura é o que mantém o endereço curto de vida: gravá-lo em algum lugar
   * significaria distribuir um link que continua valendo depois de a pessoa perder
   * o acesso ao atendimento.
   */
  async fieldRecord(
    operationId: string,
    organizationId: string,
  ): Promise<OperationFieldRecordReadModel> {
    /* A leitura da operação primeiro: é ela que confere o inquilino e responde
       "não encontrado" para quem pede o atendimento de outra organização. */
    await this.get(operationId, organizationId);
    const record = await this.repository.fieldRecord(
      operationId,
      organizationId,
    );

    const evidence = await Promise.all(
      record.evidence.map(async (item) => {
        const signed = await this.files.sign(item.storageFile, 'preview');
        return {
          id: item.id,
          category: item.category,
          source: item.source,
          fileName: item.fileName,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes.toString(),
          capturedAt: item.capturedAt?.toISOString() ?? null,
          capturedBy: item.capturedBy
            ? {
                id: item.capturedBy.id,
                displayName: item.capturedBy.displayName,
              }
            : null,
          url: signed.url,
          expiresAt: signed.expiresAt.toISOString(),
        };
      }),
    );

    if (!record.acknowledgement) return { evidence, acknowledgement: null };

    const signature = record.signatureFile
      ? await this.files.sign(record.signatureFile, 'preview')
      : null;

    return {
      evidence,
      acknowledgement: {
        id: record.acknowledgement.id,
        signerName: record.acknowledgement.signerName,
        acknowledgedAt: record.acknowledgement.acknowledgedAt.toISOString(),
        capturedBy: record.capturedBy
          ? {
              id: record.capturedBy.id,
              displayName: record.capturedBy.displayName,
            }
          : null,
        signature: signature
          ? {
              url: signature.url,
              expiresAt: signature.expiresAt.toISOString(),
            }
          : null,
        summary: record.acknowledgement.summarySnapshot,
      },
    };
  }

  async download(
    operationId: string,
    attachmentId: string,
    organizationId: string,
  ) {
    await this.get(operationId, organizationId);
    const attachment = await this.repository.findAttachment(
      attachmentId,
      operationId,
    );
    if (!attachment) {
      throw new EntityNotFoundException('Operation attachment', attachmentId);
    }
    return {
      attachment,
      buffer: await this.storage.read(attachment.storageKey),
    };
  }

  async removeAttachment(
    operationId: string,
    attachmentId: string,
    organizationId: string,
    actorId: string,
  ): Promise<void> {
    await this.get(operationId, organizationId);
    const attachment = await this.repository.findAttachment(
      attachmentId,
      operationId,
    );
    if (!attachment) {
      throw new EntityNotFoundException('Operation attachment', attachmentId);
    }
    await this.repository.softDeleteAttachment(
      attachmentId,
      operationId,
      actorId,
    );
    await this.storage.remove(attachment.storageKey).catch(() => undefined);
  }

  async remove(
    id: string,
    organizationId: string,
    actorId: string,
  ): Promise<void> {
    const operation = await this.get(id, organizationId);
    if (operation.status === OperationStatus.IN_PROGRESS) {
      throw new ValidationException(
        'An in-progress operation cannot be deleted',
      );
    }
    await this.repository.softDelete(id, actorId);
    if (
      operation.status !== OperationStatus.CANCELLED &&
      operation.status !== OperationStatus.COMPLETED
    )
      await this.notifyTechnicians(operation, 'CANCELLED');
  }

  /**
   * Confere unidade, cliente, endereço e equipamentos — e a coerência entre eles.
   *
   * ## O equipamento tem de ser do cliente do atendimento
   *
   * A regra já existia para um equipamento; com a lista ela vale para cada um.
   * Um atendimento que mistura aparelhos de dois clientes mandaria o técnico ao
   * endereço de um para mexer no aparelho do outro.
   *
   * ## O endereço também
   *
   * Endereço é cadastro do cliente. Aceitar o endereço de outro cliente deixaria
   * o técnico com a rota errada e o relatório citando um lugar onde ninguém
   * esteve.
   */
  /**
   * O serviço secundário: tipo obrigatório quando houver qualquer parte dele,
   * e endereço sempre do cliente da OS — o mesmo cuidado do primário, para o
   * técnico não ir ao endereço de outro cliente.
   */
  /** Busca o catálogo dos itens e monta as linhas e o total. */
  private async resolveServiceItems(
    organizationId: string,
    businessUnitId: string,
    input: readonly OperationServiceItemDto[],
    hasSecondary: boolean,
    existing: readonly ExistingServiceItem[],
  ) {
    const ids = [
      ...new Set(
        input
          .map((item) => item.catalogItemId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const catalogo = await this.repository.findServiceCatalogItems(
      ids,
      organizationId,
    );
    return buildServiceItems(input, {
      catalog: new Map(catalogo.map((item) => [item.id, item])),
      existing,
      hasSecondary,
      businessUnitId,
    });
  }

  private async validateSecondaryService(
    organizationId: string,
    customerId: string | undefined,
    service: {
      kind: OperationKind | null;
      customerAddressId: string | null;
      sector: string | null;
    },
  ) {
    if (!service.kind) {
      if (service.customerAddressId || service.sector)
        throw new ValidationException(
          'Informe o tipo do serviço secundário antes do endereço ou do setor.',
        );
      return { kind: null, customerAddressId: null, sector: null };
    }
    if (service.customerAddressId) {
      if (!customerId)
        throw new ValidationException(
          'O endereço do serviço secundário exige o cliente da OS.',
        );
      const address = await this.repository.findCustomerAddress(
        service.customerAddressId,
        organizationId,
      );
      if (!address || address.customerId !== customerId)
        throw new ValidationException(
          'O endereço do serviço secundário precisa ser do cliente da OS.',
        );
    }
    return service;
  }

  private async validateReferences(
    organizationId: string,
    businessUnitId: string,
    customerId?: string,
    assetIds: readonly string[] = [],
    customerAddressId?: string,
  ) {
    const unit = await this.repository.findBusinessUnit(
      businessUnitId,
      organizationId,
    );
    if (!unit) throw new ValidationException('Invalid business unit');
    if (customerId) {
      const customer = await this.repository.findCustomer(
        customerId,
        organizationId,
      );
      if (!customer) throw new ValidationException('Invalid customer');
    }

    if (customerAddressId) {
      if (!customerId) {
        throw new ValidationException(
          'A service address requires the customer it belongs to',
        );
      }
      const address = await this.repository.findCustomerAddress(
        customerAddressId,
        organizationId,
      );
      if (!address || address.customerId !== customerId) {
        throw new ValidationException(
          'The service address must belong to the operation customer',
        );
      }
    }

    const unicos = [...new Set(assetIds)];
    if (unicos.length === 0) return { assetCustomerId: undefined };

    const assets = await this.repository.findAssets(
      unicos,
      organizationId,
      businessUnitId,
    );
    if (assets.length !== unicos.length) {
      throw new ValidationException(
        'Every equipment must be available in the operation business unit',
      );
    }
    if (customerId) {
      const alheio = assets.find(
        (asset) => asset.customerId && asset.customerId !== customerId,
      );
      if (alheio) {
        throw new ValidationException('Equipment belongs to another customer');
      }
    }

    /**
     * Sem cliente informado, o do primeiro equipamento vale — desde que todos
     * concordem. Equipamentos de clientes diferentes num atendimento sem
     * cliente não têm dono possível, e adivinhar um seria escolher por sorteio.
     */
    const donos = new Set(
      assets.flatMap((asset) => (asset.customerId ? [asset.customerId] : [])),
    );
    if (!customerId && donos.size > 1) {
      throw new ValidationException(
        'Equipment from different customers requires an explicit customer',
      );
    }
    return { assetCustomerId: [...donos][0] };
  }

  private validateSchedule(start?: Date | null, end?: Date | null) {
    if (start && end && end.getTime() < start.getTime()) {
      throw new ValidationException(
        'Scheduled end cannot precede scheduled start',
      );
    }
  }

  private async validateTechnicianAssignments(
    organizationId: string,
    businessUnitId: string,
    responsibleUserId?: string,
    auxiliaryUserIds: readonly string[] = [],
  ) {
    if (responsibleUserId && auxiliaryUserIds.includes(responsibleUserId))
      throw new ValidationException(
        'Responsible field technician cannot also be an auxiliary technician',
      );
    if (!responsibleUserId && auxiliaryUserIds.length)
      throw new ValidationException(
        'Selecione um técnico operacional antes de salvar os auxiliares.',
      );
    if (responsibleUserId)
      await this.assertFieldTechnician(
        organizationId,
        businessUnitId,
        responsibleUserId,
      );
    if (auxiliaryUserIds.length)
      await this.assertAuxiliaryTechnicians(
        organizationId,
        businessUnitId,
        auxiliaryUserIds,
      );
  }

  private async assertFieldTechnician(
    organizationId: string,
    businessUnitId: string,
    userId: string,
  ) {
    const technicians = await this.workforce.listProfessionals(
      organizationId,
      'FIELD_TECHNICIAN',
      businessUnitId,
    );
    if (!technicians.some((item) => item.userId === userId))
      throw new ValidationException(
        'Selecione um técnico operacional com perfil ativo na unidade da operação.',
      );
  }

  private async assertAuxiliaryTechnicians(
    organizationId: string,
    businessUnitId: string,
    userIds: readonly string[],
  ) {
    const assistants = await this.workforce.listFieldAssistantCandidates(
      organizationId,
      businessUnitId,
    );
    const eligible = new Set(assistants.map((item) => item.userId));
    if (userIds.some((id) => !eligible.has(id)))
      throw new ValidationException(
        'Selecione auxiliares técnicos ativos na unidade da operação e com acesso ao aplicativo.',
      );
  }

  private fileName(value: string): string {
    const sanitized = Array.from(value.normalize('NFKC'))
      .map((character) => {
        const code = character.codePointAt(0) ?? 0;
        return code < 32 ||
          code === 127 ||
          character === '/' ||
          character === '\\'
          ? '_'
          : character;
      })
      .join('')
      .trim();
    return (sanitized || 'attachment').slice(0, 255);
  }

  private json(value: Record<string, unknown>): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private mapConflict(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException('Operation code is already in use');
    }
    throw error;
  }
}
