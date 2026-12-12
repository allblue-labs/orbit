import { buildServiceItems } from '../operations/operation-service-items';
import { checklistExecutionSeed } from '../operations/checklist-execution-seed';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ValidationException } from '../../exceptions';
import { RlsTransaction } from '../../database';
import { generateUuidV7 } from '../../utils';
import { OperationRepository } from '../operations/operation.repository';
import type { CreateWalkInOperationDto } from './mobile-walk-in.dto';
import { assignmentAuthorizationRequired } from '../operations/recurring-authorization';
import { contextualCustomerDocument } from '../organizations/business-units/customers/customer-document';

/**
 * O atendimento avulso, numa transação.
 *
 * Cliente, equipamentos e ordem nascem juntos ou não nascem: o técnico está na
 * porta, e um cliente cadastrado sem a ordem o deixaria sem saber o que já
 * aconteceu — com a tentação de cadastrar de novo.
 *
 * A ordem é criada por `OperationRepository.createWithin`, que é a fronteira
 * por onde **toda** ordem de serviço nasce: ela reserva o número da OS, grava a
 * participação, o histórico e emite `operation.created`. Criar a operação aqui
 * à mão produziria uma ordem fora da contagem, invisível para o relatório de
 * equipe e para as automações.
 */
@Injectable()
export class MobileWalkInRepository {
  constructor(
    private readonly rls: RlsTransaction,
    private readonly operations: OperationRepository,
  ) {}

  /** A unidade do ator, para quando o comando não escolhe uma. */
  primaryUnit(organizationId: string, unitIds: readonly string[]) {
    return this.rls.run((tx) =>
      tx.businessUnit.findFirst({
        where: {
          organizationId,
          id: { in: [...unitIds] },
          status: 'ACTIVE',
          deletedAt: null,
        },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: { id: true },
      }),
    );
  }

  /** Os clientes que já estão na carteira, para o primeiro passo escolher. */
  /**
   * Os modelos de checklist que podem entrar na OS: a versão mais recente de
   * cada um, ativa. Desativar a versão atual não faz a antiga reaparecer.
   */
  checklistTemplates(organizationId: string) {
    return this.rls.run(async (tx) => {
      const ultimas = await tx.checklistTemplate.groupBy({
        by: ['key'],
        where: { organizationId },
        _max: { version: true },
      });
      if (!ultimas.length) return [];
      return tx.checklistTemplate.findMany({
        where: {
          organizationId,
          isActive: true,
          deletedAt: null,
          OR: ultimas.map((linha) => ({
            key: linha.key,
            version: linha._max.version ?? 1,
          })),
        },
        select: {
          id: true,
          name: true,
          operationKind: true,
          isGeneral: true,
          items: true,
        },
        orderBy: { name: 'asc' },
        take: 100,
      });
    });
  }

  /** Serviços ativos do catálogo, da unidade ou de todas as unidades. */
  services(
    organizationId: string,
    businessUnitIds: readonly string[],
    search: string | undefined,
  ) {
    const termo = search?.trim().slice(0, 180);
    return this.rls.run((tx) =>
      tx.product.findMany({
        where: {
          organizationId,
          kind: 'SERVICE',
          status: 'ACTIVE',
          deletedAt: null,
          AND: [
            {
              OR: [
                { businessUnitId: null },
                { businessUnitId: { in: [...businessUnitIds] } },
              ],
            },
            ...(termo
              ? [
                  {
                    OR: [
                      {
                        name: {
                          contains: termo,
                          mode: 'insensitive' as const,
                        },
                      },
                      {
                        sku: { contains: termo, mode: 'insensitive' as const },
                      },
                    ],
                  },
                ]
              : []),
          ],
        },
        select: {
          id: true,
          name: true,
          sku: true,
          unit: true,
          salePrice: true,
        },
        orderBy: { name: 'asc' },
        take: 100,
      }),
    );
  }

  customers(organizationId: string, search: string | undefined, limit: number) {
    const termo = search?.trim();
    return this.rls.run((tx) =>
      tx.customer.findMany({
        where: {
          organizationId,
          status: 'ACTIVE',
          deletedAt: null,
          ...(termo
            ? {
                OR: [
                  { legalName: { contains: termo, mode: 'insensitive' } },
                  { tradeName: { contains: termo, mode: 'insensitive' } },
                  { documentNumber: { contains: termo.replace(/\D/g, '') } },
                ],
              }
            : {}),
        },
        orderBy: [{ legalName: 'asc' }],
        take: limit,
        select: {
          id: true,
          type: true,
          legalName: true,
          tradeName: true,
          documentNumber: true,
          phone: true,
          email: true,
          address: true,
          addresses: {
            where: { deletedAt: null },
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
            take: 5,
            select: {
              id: true,
              label: true,
              street: true,
              number: true,
              complement: true,
              district: true,
              city: true,
              stateCode: true,
              postalCode: true,
              /* O ponto de referência vive em `notes`: é o que localiza em
                 campo — portaria, portão, instruções de acesso. */
              notes: true,
            },
          },
        },
      }),
    );
  }

  /** Os equipamentos de um cliente, para o passo de escolha. */
  customerAssets(
    organizationId: string,
    customerId: string,
    unitIds: readonly string[],
  ) {
    return this.rls.run((tx) =>
      tx.asset.findMany({
        where: {
          organizationId,
          customerId,
          businessUnitId: { in: [...unitIds] },
          deletedAt: null,
          status: 'ACTIVE',
        },
        orderBy: [{ location: 'asc' }, { name: 'asc' }],
        take: 100,
        select: {
          id: true,
          name: true,
          category: true,
          manufacturer: true,
          model: true,
          serialNumber: true,
          identifier: true,
          location: true,
        },
      }),
    );
  }

  /**
   * Abre o atendimento avulso.
   *
   * `idempotencyKey` é consultada **dentro** da transação, atrás de um lock por
   * chave: dois toques no mesmo botão, ou um reenvio automático, encontram o
   * comando já registrado e recebem a mesma ordem em vez de abrirem a segunda.
   */
  create(input: {
    organizationId: string;
    businessUnitId: string;
    actorId: string;
    idempotencyKey: string;
    payloadHash: string;
    command: CreateWalkInOperationDto;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`operation:walk-in:${input.organizationId}:${input.actorId}:${input.idempotencyKey}`}))`;
      const requiresAuthorization = await assignmentAuthorizationRequired(
        tx,
        input.organizationId,
      );

      const registrado = await tx.operationWalkInCommand.findUnique({
        where: {
          organizationId_actorId_idempotencyKey: {
            organizationId: input.organizationId,
            actorId: input.actorId,
            idempotencyKey: input.idempotencyKey,
          },
        },
        select: { operationId: true, payloadHash: true },
      });
      if (registrado) {
        if (registrado.payloadHash !== input.payloadHash)
          throw new Error('WALK_IN_IDEMPOTENCY_PAYLOAD_MISMATCH');
        const operation = requiresAuthorization
          ? await tx.operation.findFirst({
              where: {
                id: registrado.operationId,
                organizationId: input.organizationId,
                businessUnitId: input.businessUnitId,
                deletedAt: null,
              },
              select: { authorizedAt: true },
            })
          : null;
        return {
          operationId: registrado.operationId,
          created: false,
          awaitingAuthorization:
            requiresAuthorization && !operation?.authorizedAt,
        };
      }

      const unit = await tx.businessUnit.findFirst({
        where: {
          id: input.businessUnitId,
          organizationId: input.organizationId,
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!unit) throw new Error('BUSINESS_UNIT_SCOPE_INVALID');

      const customerId = await this.resolveCustomer(tx, input);
      const assetIds = await this.resolveAssets(tx, input, customerId);
      const endereco = await this.resolveAddress(tx, input, customerId);
      const secundario = await this.resolveSecondaryService(
        tx,
        input,
        customerId,
      );

      const pedidos = input.command.serviceItems ?? [];
      const catalogo = pedidos.some((item) => item.catalogItemId)
        ? await tx.product.findMany({
            where: {
              id: {
                in: pedidos
                  .map((item) => item.catalogItemId)
                  .filter((id): id is string => Boolean(id)),
              },
              organizationId: input.organizationId,
              deletedAt: null,
            },
            select: {
              id: true,
              name: true,
              unit: true,
              salePrice: true,
              kind: true,
              status: true,
              businessUnitId: true,
            },
          })
        : [];
      const itens = pedidos.length
        ? buildServiceItems(pedidos, {
            catalog: new Map(catalogo.map((item) => [item.id, item])),
            existing: [],
            hasSecondary: Boolean(secundario),
            businessUnitId: input.businessUnitId,
          })
        : null;

      const nome = await tx.customer.findFirst({
        where: { id: customerId },
        select: { legalName: true, tradeName: true },
      });
      const titulo =
        input.command.title?.trim() ||
        `Atendimento avulso — ${nome?.tradeName ?? nome?.legalName ?? 'cliente'}`;

      const operation = await this.operations.createWithin(
        tx,
        {
          organizationId: input.organizationId,
          businessUnitId: input.businessUnitId,
          customerId,
          customerAddressId: endereco?.id ?? null,
          sector: input.command.sector ?? null,
          secondaryKind: secundario?.kind ?? null,
          secondaryCustomerAddressId: secundario?.addressId ?? null,
          secondarySector: secundario?.sector ?? null,
          /* Com itens, o valor da OS é a soma deles. */
          manualAmount: itens?.total ?? null,
          serviceItems: itens
            ? {
                create: itens.rows.map((row) => ({
                  ...row,
                  organizationId: input.organizationId,
                  businessUnitId: input.businessUnitId,
                })),
              }
            : undefined,
          /* O código carrega a origem: quem olha a lista no escritório vê de
             imediato que a ordem nasceu em campo, sem abrir. */
          code: `AVULSO-${generateUuidV7()}`,
          kind: input.command.kind ?? 'MAINTENANCE',
          title: titulo.slice(0, 220),
          description: input.command.description ?? null,
          status: 'OPEN',
          priority: input.command.priority ?? 'NORMAL',
          /**
           * Quem abre é quem executa.
           *
           * O comando existe porque a pessoa está no local; atribuir a outro
           * seria abrir trabalho para terceiro a partir da porta do cliente.
           * Reatribuir depois é decisão do escritório, pela tela de operações.
           */
          responsibleFieldTechnicianId: input.actorId,
          // O próprio técnico abriu para si em campo: não é uma atribuição
          // pendente do escritório, mesmo quando a organização exige aprovação.
          authorizedAt: new Date(),
          authorizedById: input.actorId,
          createdById: input.actorId,
          location: endereco
            ? Prisma.JsonNull
            : this.json(input.command.customer?.address),
          data: this.json({ source: 'MOBILE_WALK_IN' }),
        },
        input.actorId,
        { source: 'MOBILE_WALK_IN', assetCount: assetIds.length },
        [],
        assetIds,
      );

      /* Os checklists escolhidos, cada um do seu serviço, na mesma
         transação: falhar um desfaz a OS inteira. */
      for (const pedido of input.command.checklists ?? []) {
        if (pedido.serviceSlot === 'SECONDARY' && !secundario)
          throw new ValidationException(
            'Adicione o serviço secundário antes de incluir um checklist nele.',
          );
        const modelo = await tx.checklistTemplate.findFirst({
          where: {
            id: pedido.templateId,
            organizationId: input.organizationId,
            isActive: true,
            deletedAt: null,
          },
          select: {
            id: true,
            key: true,
            name: true,
            version: true,
            items: true,
          },
        });
        if (!modelo)
          throw new ValidationException(
            'Um dos checklists escolhidos não está mais disponível.',
          );
        const execucao = await tx.checklistExecution.create({
          data: {
            organizationId: input.organizationId,
            businessUnitId: input.businessUnitId,
            operationId: operation.id,
            createdById: input.actorId,
            serviceSlot: pedido.serviceSlot ?? 'PRIMARY',
            ...checklistExecutionSeed(modelo, pedido.additionalItems ?? []),
          },
        });
        await tx.operationHistory.create({
          data: {
            operationId: operation.id,
            userId: input.actorId,
            action: 'CHECKLIST_STARTED',
            details: { checklistExecutionId: execucao.id },
          },
        });
      }

      await tx.operationWalkInCommand.create({
        data: {
          id: generateUuidV7(),
          organizationId: input.organizationId,
          businessUnitId: input.businessUnitId,
          actorId: input.actorId,
          idempotencyKey: input.idempotencyKey,
          payloadHash: input.payloadHash,
          operationId: operation.id,
          customerId,
          createdAssetCount: input.command.equipment?.length ?? 0,
        },
      });

      return {
        operationId: operation.id,
        created: true,
        awaitingAuthorization: false,
      };
    });
  }

  /** O cliente escolhido, ou o cadastrado na hora. */
  private async resolveCustomer(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      businessUnitId: string;
      actorId: string;
      command: CreateWalkInOperationDto;
    },
  ): Promise<string> {
    const escolhido = input.command.customerId;
    if (escolhido) {
      const existente = await tx.customer.findFirst({
        where: {
          id: escolhido,
          organizationId: input.organizationId,
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!existente) throw new Error('WALK_IN_CUSTOMER_NOT_FOUND');
      return existente.id;
    }

    const novo = input.command.customer!;
    const document = contextualCustomerDocument(novo.type, novo.documentNumber);
    const { documentType, documentNumber: digitos } = document;
    if (digitos) {
      const duplicate = await tx.customer.findFirst({
        where: {
          organizationId: input.organizationId,
          documentType,
          documentNumber: digitos,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (duplicate) throw new Error('WALK_IN_CUSTOMER_DOCUMENT_EXISTS');
    }
    const criado = await tx.customer.create({
      data: {
        organizationId: input.organizationId,
        type: novo.type ?? 'COMPANY',
        legalName: novo.legalName,
        tradeName: novo.tradeName ?? null,
        /* O tipo do documento segue o tipo do cliente, e não o comprimento do
           número: quem digitou 11 dígitos num cadastro de empresa errou o
           número, e inverter o cadastro escondria o erro. */
        ...document,
        email: novo.email?.toLowerCase() ?? null,
        phone: novo.phone ?? null,
        address: this.json(novo.address),
        status: 'ACTIVE',
        contacts: novo.contactName
          ? {
              create: {
                organizationId: input.organizationId,
                businessUnitId: input.businessUnitId,
                name: novo.contactName,
                email: novo.email?.toLowerCase() ?? null,
                phone: novo.phone ?? null,
                isPrimary: true,
              },
            }
          : undefined,
      },
      select: { id: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: input.organizationId,
        userId: input.actorId,
        action: 'WALK_IN_CUSTOMER_REGISTERED',
        entityType: 'CUSTOMER',
        entityId: criado.id,
        metadata: { command: 'MOBILE_WALK_IN' },
      },
    });

    return criado.id;
  }

  /** Os equipamentos escolhidos, mais os identificados na hora. */
  private async resolveAssets(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      businessUnitId: string;
      command: CreateWalkInOperationDto;
    },
    customerId: string,
  ): Promise<string[]> {
    const pedidos = input.command.assetIds ?? [];
    const existentes = pedidos.length
      ? await tx.asset.findMany({
          where: {
            id: { in: pedidos },
            organizationId: input.organizationId,
            businessUnitId: input.businessUnitId,
            customerId,
            deletedAt: null,
          },
          select: { id: true },
        })
      : [];
    /* Equipamento de outro cliente ou de outra unidade não entra em silêncio:
       o atendimento sairia atrelado a um aparelho que não é daquele endereço. */
    if (existentes.length !== pedidos.length)
      throw new Error('WALK_IN_ASSET_SCOPE_INVALID');

    const criados: string[] = [];
    for (const equipamento of input.command.equipment ?? []) {
      const serialNumber = equipamento.serialNumber?.trim() || null;
      const identifier = equipamento.identifier?.trim() || null;
      if (serialNumber || identifier) {
        const duplicate = await tx.asset.findFirst({
          where: {
            organizationId: input.organizationId,
            deletedAt: null,
            OR: [
              ...(serialNumber ? [{ serialNumber }] : []),
              ...(identifier ? [{ identifier }] : []),
            ],
          },
          select: { serialNumber: true, identifier: true },
        });
        if (duplicate)
          throw new Error(
            identifier && duplicate.identifier === identifier
              ? 'WALK_IN_ASSET_IDENTIFIER_EXISTS'
              : 'WALK_IN_ASSET_SERIAL_EXISTS',
          );
      }
      const asset = await tx.asset.create({
        data: {
          organizationId: input.organizationId,
          businessUnitId: input.businessUnitId,
          customerId,
          /* `EQUIPMENT` por omissão: é o que um aparelho de climatização é, e
             a categoria é coluna obrigatória. */
          category: equipamento.category ?? 'EQUIPMENT',
          name: equipamento.name,
          manufacturer: equipamento.manufacturer ?? null,
          model: equipamento.model ?? null,
          serialNumber,
          location: equipamento.location ?? null,
          identifier,
          identifierType: identifier
            ? (equipamento.identifierType ?? 'INTERNAL_CODE')
            : null,
          installationAt: equipamento.installationAt,
          warrantyUntil: equipamento.warrantyUntil,
          specifications: equipamento.specifications
            ? this.json(equipamento.specifications)
            : undefined,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      criados.push(asset.id);
    }

    return [...existentes.map((item) => item.id), ...criados];
  }

  /**
   * O endereço de atendimento, quando dá para apontar um.
   *
   * Cliente existente costuma ter endereço cadastrado, e é a ele que a ordem
   * deve apontar — assim o técnico seguinte abre a rota sem redigitar. Cliente
   * novo com endereço informado ganha o primeiro `CustomerAddress`, que é o que
   * a aba Endereços lê.
   */
  private async resolveAddress(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      command: CreateWalkInOperationDto;
    },
    customerId: string,
  ): Promise<{ id: string } | null> {
    if (input.command.customerId) {
      /* Escolhido na tela: precisa ser deste cliente. */
      if (input.command.customerAddressId) {
        const escolhido = await tx.customerAddress.findFirst({
          where: {
            id: input.command.customerAddressId,
            customerId,
            organizationId: input.organizationId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!escolhido) throw new Error('WALK_IN_ADDRESS_SCOPE_INVALID');
        return escolhido;
      }
      return tx.customerAddress.findFirst({
        where: { customerId, deletedAt: null },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
    }

    const endereco = input.command.customer?.address;
    /* Sem rua e sem cidade não há endereço a cadastrar: uma linha com só o CEP
       apareceria na aba Endereços sem dizer onde é. */
    if (!endereco?.street || !endereco.city) return null;

    return tx.customerAddress.create({
      data: {
        organizationId: input.organizationId,
        customerId,
        label: 'Endereço de atendimento',
        street: endereco.street,
        number: endereco.number ?? null,
        complement: endereco.complement ?? null,
        district: endereco.district ?? null,
        city: endereco.city,
        stateCode: endereco.stateCode?.slice(0, 2) ?? null,
        postalCode: endereco.postalCode?.replace(/\D/g, '') || null,
        /* O ponto de referência é nota de acesso, e `notes` é a coluna que o
           documento e a tela de campo já leem como tal. */
        notes: endereco.reference ?? null,
        isPrimary: true,
      },
      select: { id: true },
    });
  }

  /**
   * O serviço secundário, com o endereço dele: um já cadastrado do cliente ou
   * um novo, que entra no cadastro do cliente como os outros — não principal,
   * porque o principal continua sendo o do primeiro serviço.
   */
  private async resolveSecondaryService(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      command: CreateWalkInOperationDto;
    },
    customerId: string,
  ): Promise<{
    kind: string;
    addressId: string | null;
    sector: string | null;
  } | null> {
    const servico = input.command.secondaryService;
    if (!servico) return null;
    const sector = servico.sector?.trim() || null;
    if (servico.customerAddressId && servico.address)
      throw new Error('WALK_IN_SECONDARY_ADDRESS_AMBIGUOUS');

    if (servico.customerAddressId) {
      const escolhido = await tx.customerAddress.findFirst({
        where: {
          id: servico.customerAddressId,
          customerId,
          organizationId: input.organizationId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!escolhido) throw new Error('WALK_IN_ADDRESS_SCOPE_INVALID');
      return { kind: servico.kind, addressId: escolhido.id, sector };
    }

    const endereco = servico.address;
    if (!endereco?.street || !endereco.city)
      return { kind: servico.kind, addressId: null, sector };
    const criado = await tx.customerAddress.create({
      data: {
        organizationId: input.organizationId,
        customerId,
        label: 'Endereço do serviço secundário',
        street: endereco.street,
        number: endereco.number ?? null,
        complement: endereco.complement ?? null,
        district: endereco.district ?? null,
        city: endereco.city,
        stateCode: endereco.stateCode?.slice(0, 2) ?? null,
        postalCode: endereco.postalCode?.replace(/\D/g, '') || null,
        notes: endereco.reference ?? null,
        isPrimary: false,
      },
      select: { id: true },
    });
    return { kind: servico.kind, addressId: criado.id, sector };
  }

  private json(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
    if (value === null || value === undefined) return Prisma.JsonNull;
    return value;
  }
}
