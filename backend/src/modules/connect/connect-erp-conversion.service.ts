import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CustomerType } from '../../contracts';
import { ConflictException } from '../../exceptions';
import { CustomerService } from '../organizations/business-units/customers/customer.service';
import { QuoteService } from '../quotes/quote.service';
import type { ConnectActor } from './connect-profile.service';
import type {
  ConnectContractReadModel,
  ConvertConnectContractDto,
} from './connect-proposal.dto';
import {
  ConnectProposalRepository,
  type ContractContactRow,
  type ContractRow,
  type ProposalItemRow,
  type ProposalRow,
} from './connect-proposal.repository';
import { ConnectProposalService } from './connect-proposal.service';

const QUOTE_VALIDITY_DAYS = 30;

/**
 * Conversão de uma contratação do Connect em cliente, orçamento e (se
 * pedido) ordem de serviço do Orbit, pelos serviços do ERP — as mesmas
 * regras, limites de plano e auditoria da tela do ERP.
 *
 * - Controlada: só quem tem `connect.contract.convert`, sob pedido.
 * - Idempotente: `connect_erp_links` guarda cada passo concluído; uma
 *   retentativa continua de onde parou e não duplica cliente, orçamento nem
 *   OS. Uma reserva curta impede duas conversões em paralelo.
 * - Sem dinheiro de verdade: o orçamento é aprovado porque o consumidor
 *   aceitou a proposta, e a aprovação do ERP gera apenas a receita
 *   **prevista** (PENDING). Nenhuma cobrança, baixa ou pagamento é criado.
 */
@Injectable()
export class ConnectErpConversionService {
  private readonly logger = new Logger(ConnectErpConversionService.name);

  constructor(
    private readonly repository: ConnectProposalRepository,
    private readonly proposals: ConnectProposalService,
    private readonly customers: CustomerService,
    private readonly quotes: QuoteService,
  ) {}

  async convert(
    actor: ConnectActor,
    contractId: string,
    input: ConvertConnectContractDto,
  ): Promise<ConnectContractReadModel> {
    const prepared = await this.repository.transaction(async (tx) => {
      const [contract] = await this.repository.contracts(tx, {
        id: contractId,
      });
      if (
        !contract ||
        contract.organizationId !== actor.organizationId ||
        !actor.businessUnitIds.includes(contract.businessUnitId)
      )
        return { kind: 'NOT_FOUND' as const };
      const existing = await this.repository.erpLink(tx, contractId);
      if (existing?.status === 'DONE') return { kind: 'DONE' as const };
      if (contract.status !== 'ACTIVE')
        throw new ConflictException(
          'Esta contratação não está mais ativa.',
          'CONNECT_CONTRACT_NOT_ACTIVE',
        );
      const contact = await this.repository.contact(tx, contractId);
      if (!contact || contact.redactedAt)
        throw new ConflictException(
          'Os dados de contato desta contratação não estão disponíveis.',
          'CONNECT_CONTRACT_NOT_ACTIVE',
        );
      const link = await this.repository.claimErpLink(tx, {
        contractId,
        organizationId: contract.organizationId,
        businessUnitId: contract.businessUnitId,
        userId: actor.userId,
      });
      if (!link)
        throw new ConflictException(
          'Outra conversão desta contratação está em andamento. Aguarde alguns instantes.',
          'CONNECT_ERP_CONVERSION_IN_PROGRESS',
        );
      const [proposal] = await this.repository.proposals(tx, {
        id: contract.proposalId,
      });
      const items = await this.repository.items(tx, [contract.proposalId]);
      let reusable: string | null = null;
      if (!link.customerId) {
        if (input.customerId) {
          if (
            !(await this.repository.customerExists(
              tx,
              actor.organizationId,
              input.customerId,
            ))
          )
            throw new ConflictException(
              'Cliente não encontrado nesta empresa.',
              'CONNECT_CONTACT_INVALID',
            );
          reusable = input.customerId;
        } else
          reusable = await this.repository.findCustomer(
            tx,
            actor.organizationId,
            contact.email,
            contact.phone?.replace(/\D/g, '') || null,
          );
      }
      return {
        kind: 'CLAIMED' as const,
        contract,
        contact,
        proposal: proposal!,
        items,
        link,
        reusable,
      };
    });

    if (prepared.kind === 'NOT_FOUND')
      return this.proposals.companyContract(actor, contractId);
    if (prepared.kind === 'DONE')
      return this.proposals.companyContract(actor, contractId);

    try {
      await this.run(actor, prepared, input);
    } catch (error) {
      // Libera a reserva para a próxima tentativa continuar do passo salvo.
      await this.repository
        .transaction((tx) =>
          this.repository.recordErpStep(tx, contractId, { release: true }),
        )
        .catch(() => undefined);
      throw error;
    }
    return this.proposals.companyContract(actor, contractId);
  }

  private async run(
    actor: ConnectActor,
    state: {
      contract: ContractRow;
      contact: ContractContactRow;
      proposal: ProposalRow;
      items: ProposalItemRow[];
      link: {
        customerId: string | null;
        quoteId: string | null;
        operationId: string | null;
      };
      reusable: string | null;
    },
    input: ConvertConnectContractDto,
  ): Promise<void> {
    const { contract, contact, proposal, items } = state;
    const org = contract.organizationId;
    const step = (
      data: Parameters<ConnectProposalRepository['recordErpStep']>[2],
    ) =>
      this.repository.transaction((tx) =>
        this.repository.recordErpStep(tx, contract.id, data),
      );

    // 1. Cliente: o informado, um existente com o mesmo e-mail/telefone, ou novo.
    let customerId = state.link.customerId;
    if (!customerId) {
      const reused = state.reusable !== null;
      customerId =
        state.reusable ??
        (await this.createCustomer(org, contract, contact)).id;
      await step({ customerId, customerReused: reused });
    }

    // 2. Orçamento com os mesmos itens, desconto e validade nova.
    let quoteId = state.link.quoteId;
    if (!quoteId) {
      const validUntil = new Date();
      validUntil.setUTCDate(validUntil.getUTCDate() + QUOTE_VALIDITY_DAYS);
      const quote = await this.quotes.create(
        org,
        contract.businessUnitId,
        actor.userId,
        {
          customerId,
          businessUnitId: contract.businessUnitId,
          title:
            proposal.title.length >= 3
              ? proposal.title
              : `Orçamento ${contract.requestCode}`,
          notes: [
            `Origem: Orbit Connect — solicitação ${contract.requestCode}, proposta versão ${proposal.version}.`,
            `Aceita pelo consumidor em ${contract.acceptedAt.toISOString().slice(0, 10)}; total contratado R$ ${contract.total.toFixed(2)}.`,
            proposal.paymentTerms
              ? `Pagamento: ${proposal.paymentTerms}`
              : null,
          ]
            .filter(Boolean)
            .join('\n'),
          validUntil,
          currency: 'BRL',
        },
      );
      quoteId = quote.id;
      await step({ quoteId });
    }

    let quote = await this.quotes.get(quoteId, org);
    if (quote.status === 'DRAFT') {
      // Retentativa após falha no meio dos itens: refaz a lista inteira.
      for (const item of quote.items)
        await this.quotes.removeItem(quoteId, item.id, org, actor.userId);
      for (const item of [...items].sort((a, b) => a.position - b.position))
        await this.quotes.addItem(quoteId, org, actor.userId, {
          description:
            (item.kind === 'FEE' ? 'Taxa — ' : '') + item.description,
          unit: item.unit,
          quantity: Number(item.quantity.toFixed(3)),
          unitPrice: Number(item.unitPrice.toFixed(2)),
          ...(item.discount.gt(0)
            ? { discount: Number(item.discount.toFixed(2)) }
            : {}),
        });
      if (proposal.discount.gt(0))
        await this.quotes.update(quoteId, org, actor.userId, {
          discount: Number(proposal.discount.toFixed(2)),
          ...(proposal.discountReason
            ? { discountReason: proposal.discountReason }
            : {}),
        });
      await this.quotes.send(quoteId, org, actor.userId);
      quote = await this.quotes.get(quoteId, org);
    }
    if (quote.status === 'SENT') {
      await this.quotes.approve(quoteId, org, actor.userId);
      quote = await this.quotes.get(quoteId, org);
    }
    const totalsMatch = new Prisma.Decimal(quote.total).eq(contract.total);
    if (!totalsMatch)
      this.logger.warn(
        JSON.stringify({
          stage: 'connect-erp-conversion',
          contractId: contract.id,
          quoteId,
          issue: 'TOTAL_MISMATCH',
        }),
      );

    // 3. Ordem de serviço, só se pedida (o ERP devolve a mesma se já existe).
    let operationId = state.link.operationId ?? quote.operationId ?? null;
    if (input.createOperation && !operationId) {
      const converted = await this.quotes.convert(
        quoteId,
        org,
        actor.userId,
        {},
      );
      operationId = converted.operationId ?? null;
    }

    await this.repository.transaction(async (tx) => {
      await this.repository.recordErpStep(tx, contract.id, {
        operationId,
        done: true,
      });
      await this.repository.contractUpdate(tx, {
        contractId: contract.id,
        organizationId: org,
        userId: actor.userId,
        action: 'ERP_CONVERTED',
        details: {
          customerId,
          quoteId,
          quoteCode: quote.code,
          operationId,
          totalsMatch,
        },
      });
    });
  }

  private createCustomer(
    organizationId: string,
    contract: ContractRow,
    contact: ContractContactRow,
  ) {
    const address = contact.address ?? {};
    return this.customers.create(organizationId, {
      type: CustomerType.INDIVIDUAL,
      legalName: contact.fullName ?? `Cliente ${contract.requestCode}`,
      email: contact.email ?? undefined,
      phone: contact.phone ?? undefined,
      notes: `Cliente vindo do Orbit Connect (solicitação ${contract.requestCode}).`,
      address: {
        street: address.street,
        number: address.number,
        complement: address.complement ?? undefined,
        district: address.district,
        city: address.city,
        stateCode: address.state,
        postalCode: address.postalCode,
      },
    }) as Promise<{ id: string }>;
  }
}
