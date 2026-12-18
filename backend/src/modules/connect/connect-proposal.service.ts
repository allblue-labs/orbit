import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  BaseException,
  ConflictException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { generateUuidV7 } from '../../utils';
import { PartyRepository } from '../party/party.repository';
import type { PartyActor } from '../party/party.types';
import { ConnectConversationRepository } from './connect-conversation.repository';
import { ConnectConversationService } from './connect-conversation.service';
import { ConnectEligibilityService } from './connect-eligibility.service';
import type { ConnectActor } from './connect-profile.service';
import {
  CONNECT_PROPOSAL_CONTRACT_VERSION,
  DEFAULT_PRICING_POLICY,
  LIVE_PROPOSAL_STATUSES,
  PRICING_ENGINE_VERSION,
  type CommercialContextV1,
  type ProposalEvaluation,
  type ProposalIssue,
  type ProposalProvenanceV1,
  type ProposalStatus,
  type StructuredProposalV1,
} from './connect-proposal.contracts';
import type {
  AcceptConnectProposalDto,
  ConnectAcceptResultReadModel,
  ConnectContractListReadModel,
  ConnectContractReadModel,
  ConnectProposalDraftDto,
  ConnectProposalListReadModel,
  ConnectProposalPreviewReadModel,
  ConnectProposalReadModel,
  CreateConnectProposalDto,
  DeclineConnectProposalDto,
  RequestProposalAdjustmentDto,
  UpdateConnectContractDto,
  UpdateConnectProposalDto,
} from './connect-proposal.dto';
import {
  evaluateProposal,
  proposalContentHash,
} from './connect-proposal.engine';
import {
  ConnectProposalRepository,
  type ContractRow,
  type ProposalEventRow,
  type ProposalItemRow,
  type ProposalRecipientRow,
  type ProposalRow,
} from './connect-proposal.repository';
import { ConnectProviderTermsService } from './connect-provider-terms.service';

type Tx = PrismaTransactionClient;

/** Versão do consentimento de liberação de contato na contratação. */
export const CONTRACT_CONSENT_VERSION = 'connect.contract-contact.v1';

const ACTIVE_RECIPIENT = new Set(['DELIVERED', 'ACKNOWLEDGED']);
const LIVE = new Set<string>(LIVE_PROPOSAL_STATUSES);

const STATUS_LABEL: Record<ProposalStatus, string> = {
  DRAFT: 'Rascunho',
  SENT: 'Enviada',
  VIEWED: 'Visualizada',
  SUPERSEDED: 'Substituída',
  WITHDRAWN: 'Retirada',
  EXPIRED: 'Expirada',
  DECLINED: 'Recusada',
  ACCEPTED: 'Aceita',
};

const EVENT_LABEL: Record<string, string> = {
  CREATED: 'Rascunho criado',
  SENT: 'Enviada ao consumidor',
  VIEWED: 'Visualizada pelo consumidor',
  SUPERSEDED: 'Substituída por nova versão',
  WITHDRAWN: 'Retirada pela empresa',
  EXPIRED: 'Passou da validade',
  DECLINED: 'Recusada',
  ACCEPTED: 'Aceita — contratação registrada',
  ADJUSTMENT_REQUESTED: 'Consumidor pediu ajustes',
};

const STAGE_LABEL: Record<string, string> = {
  CONTRACTED: 'Contratado',
  SCHEDULED: 'Agendado',
  IN_SERVICE: 'Em atendimento',
  COMPLETED: 'Concluído',
  CANCELLED: 'Cancelado',
};

const CONTRACT_EVENT_LABEL: Record<string, string> = {
  ACCEPTED: 'Proposta aceita',
  CONTACT_DISCLOSED: 'Contato liberado para a empresa',
  SCHEDULED: 'Atendimento agendado',
  ERP_CONVERTED: 'Registrado no Orbit da empresa',
  COMPLETED: 'Atendimento concluído',
  CANCELLED: 'Contratação cancelada',
  OWNERSHIP_MERGED: 'Pedido vinculado à sua conta',
  CONTACT_REDACTED: 'Dados de contato removidos',
};

const money = (value: { toFixed(digits: number): string }) => value.toFixed(2);

function requireKey(key: string | undefined): string {
  const value = key?.trim() ?? '';
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(value))
    throw new ValidationException(
      'Envie o cabeçalho Idempotency-Key (8 a 100 caracteres).',
      { field: 'Idempotency-Key' },
    );
  return value;
}

const companyOnlyNotFound = (id: string) =>
  new BaseException(
    {
      code: 'CONNECT_PROPOSAL_NOT_FOUND',
      message: `Proposta ${id} não encontrada.`,
    },
    HttpStatus.NOT_FOUND,
  );

const opportunityNotFound = (id: string) =>
  new BaseException(
    {
      code: 'CONNECT_REQUEST_NOT_FOUND',
      message: `Oportunidade ${id} não encontrada.`,
    },
    HttpStatus.NOT_FOUND,
  );

const contractNotFound = (id: string) =>
  new BaseException(
    {
      code: 'CONNECT_CONTRACT_NOT_FOUND',
      message: `Contratação ${id} não encontrada.`,
    },
    HttpStatus.NOT_FOUND,
  );

const conflict = (code: string, message: string) =>
  new ConflictException(message, code);

/**
 * Propostas comerciais e contratação (CN-05).
 *
 * O motor determinístico (`evaluateProposal`) é a única fonte de totais e
 * validação, no rascunho, na pré-visualização e no envio; o banco confere de
 * novo os totais contra os itens e congela a versão enviada. Transições de
 * estado passam pelas funções definer, que serializam envio e aceite pela
 * mesma ordem de travas (solicitação → destinatário → proposta).
 */
@Injectable()
export class ConnectProposalService {
  private readonly logger = new Logger(ConnectProposalService.name);

  constructor(
    private readonly repository: ConnectProposalRepository,
    private readonly conversationsRepository: ConnectConversationRepository,
    private readonly conversations: ConnectConversationService,
    private readonly eligibility: ConnectEligibilityService,
    private readonly terms: ConnectProviderTermsService,
    private readonly party: PartyRepository,
  ) {}

  /* ------------------------------------------------------------------ */
  /* Empresa                                                             */
  /* ------------------------------------------------------------------ */

  /** Pré-visualização: só o motor, nada gravado. */
  preview(input: ConnectProposalDraftDto): ConnectProposalPreviewReadModel {
    const evaluation = evaluateProposal(toStructured(input));
    return {
      valid: evaluation.valid,
      sendable: evaluation.sendable,
      issues: [...evaluation.issues],
      sendIssues: [...evaluation.sendIssues],
      totals: { ...evaluation.proposal.totals },
      items: evaluation.proposal.items.map((item) => ({ ...item })),
      policyVersion: evaluation.policyId,
      engineVersion: evaluation.engineVersion,
    };
  }

  async companyList(
    actor: ConnectActor,
    opportunityId: string,
  ): Promise<ConnectProposalListReadModel> {
    return this.repository.transaction(async (tx) => {
      await this.companyRecipient(tx, actor, opportunityId);
      const rows = await this.repository.proposals(tx, {
        recipientId: opportunityId,
      });
      return { items: await this.readModels(tx, rows, 'COMPANY') };
    });
  }

  async companyDetail(
    actor: ConnectActor,
    id: string,
  ): Promise<ConnectProposalReadModel> {
    return this.repository.transaction((tx) =>
      this.companyProposalDetail(tx, actor, id),
    );
  }

  /**
   * Novo rascunho (versão seguinte). Há no máximo um rascunho por
   * oportunidade: pedir de novo devolve o existente.
   */
  async createDraft(
    actor: ConnectActor,
    opportunityId: string,
    input: CreateConnectProposalDto,
  ): Promise<ConnectProposalReadModel> {
    return this.repository.transaction(async (tx) => {
      const recipient = await this.companyRecipient(tx, actor, opportunityId);
      await this.assertCommercial(
        recipient.organizationId,
        recipient.businessUnitId,
      );
      this.assertOpen(recipient);
      const existing = await this.repository.proposals(tx, {
        recipientId: recipient.id,
      });
      if (existing.some((row) => row.status === 'ACCEPTED'))
        throw this.contracted();
      const draft = existing.find((row) => row.status === 'DRAFT');
      if (draft) return this.companyProposalDetail(tx, actor, draft.id);

      let structured: StructuredProposalV1;
      if (input.content) structured = toStructured(input.content);
      else if (input.fromLatest && existing[0]) {
        const items = await this.repository.items(tx, [existing[0].id]);
        structured = { ...fromRow(existing[0], items), validUntil: null };
      } else
        structured = {
          kind: 'SERVICE_QUOTE',
          title: 'Orçamento',
          items: [],
        };
      const evaluation = this.evaluateOrThrow(structured);
      const id = generateUuidV7();
      await this.repository.insertDraft(tx, {
        id,
        recipientId: recipient.id,
        organizationId: recipient.organizationId,
        businessUnitId: recipient.businessUnitId,
        userId: actor.userId,
        proposal: evaluation.proposal,
        provenance: this.humanProvenance(actor.userId),
      });
      return this.companyProposalDetail(tx, actor, id);
    });
  }

  async updateDraft(
    actor: ConnectActor,
    id: string,
    input: UpdateConnectProposalDto,
  ): Promise<ConnectProposalReadModel> {
    const evaluation = this.evaluateOrThrow(toStructured(input.content));
    return this.repository.transaction(async (tx) => {
      const row = await this.companyProposal(tx, actor, id);
      if (row.status !== 'DRAFT') throw this.notEditable();
      const saved = await this.repository.updateDraft(tx, {
        id,
        expectedRowVersion: input.expectedRowVersion,
        userId: actor.userId,
        proposal: evaluation.proposal,
        provenance: this.humanProvenance(actor.userId),
      });
      if (!saved) throw this.stale();
      return this.companyProposalDetail(tx, actor, id);
    });
  }

  async deleteDraft(actor: ConnectActor, id: string): Promise<void> {
    await this.repository.transaction(async (tx) => {
      const row = await this.companyProposal(tx, actor, id);
      if (row.status !== 'DRAFT') throw this.notEditable();
      await this.repository.deleteDraft(tx, id);
    });
  }

  /**
   * Envio: o conteúdo salvo passa de novo pelo motor (com o relógio de agora)
   * e o hash congela o que o consumidor vai aceitar. Repetir o envio de uma
   * versão já enviada devolve a mesma proposta.
   */
  async send(
    actor: ConnectActor,
    id: string,
  ): Promise<ConnectProposalReadModel> {
    return this.repository.transaction(async (tx) => {
      const row = await this.companyProposal(tx, actor, id);
      await this.assertCommercial(row.organizationId, row.businessUnitId);
      const items = await this.repository.items(tx, [row.id]);
      const evaluation = evaluateProposal(fromRow(row, items));
      if (row.status === 'DRAFT' && !evaluation.sendable)
        throw new ValidationException(
          'Revise os campos destacados antes de enviar.',
          { fields: issueFields(evaluation.sendIssues) },
          'CONNECT_PROPOSAL_NOT_SENDABLE',
        );
      const hash =
        row.contentHash ??
        proposalContentHash(evaluation.proposal, {
          recipientId: row.recipientId,
          version: row.version,
        });
      const result = await this.repository.send(tx, {
        id,
        organizationId: actor.organizationId,
        userId: actor.userId,
        contentHash: hash,
      });
      switch (result.outcome) {
        case 'SENT':
        case 'REPLAYED':
          return this.companyProposalDetail(tx, actor, id);
        case 'NOT_FOUND':
          throw companyOnlyNotFound(id);
        case 'NOT_DRAFT':
          throw this.notEditable();
        case 'OPPORTUNITY_CLOSED':
          throw this.opportunityClosed();
        case 'CONTRACTED':
          throw this.contracted();
        case 'EMPTY':
        case 'TOTALS_MISMATCH':
        case 'VALIDITY_INVALID':
          throw new ValidationException(
            'Revise os campos destacados antes de enviar.',
            {
              field:
                result.outcome === 'VALIDITY_INVALID' ? 'validUntil' : 'items',
            },
            'CONNECT_PROPOSAL_NOT_SENDABLE',
          );
        default:
          throw this.unexpected('send', result.outcome);
      }
    });
  }

  async withdraw(
    actor: ConnectActor,
    id: string,
    reason: string | undefined,
  ): Promise<ConnectProposalReadModel> {
    return this.repository.transaction(async (tx) => {
      await this.companyProposal(tx, actor, id);
      const outcome = await this.repository.withdraw(
        tx,
        id,
        actor.organizationId,
        actor.userId,
        reason?.trim() || null,
      );
      if (outcome === 'WITHDRAWN' || outcome === 'REPLAYED')
        return this.companyProposalDetail(tx, actor, id);
      if (outcome === 'NOT_LIVE') throw this.notLive();
      if (outcome === 'NOT_FOUND') throw companyOnlyNotFound(id);
      throw this.unexpected('withdraw', outcome);
    });
  }

  /**
   * Contexto comercial (contrato versionado, sem dado pessoal) para quem for
   * compor a proposta: hoje a tela; no futuro, um agente sob a mesma
   * política. Nenhum preço de outra empresa entra aqui.
   */
  async commercialContext(
    actor: ConnectActor,
    opportunityId: string,
  ): Promise<CommercialContextV1> {
    return this.repository.transaction(async (tx) => {
      const recipient = await this.companyRecipient(tx, actor, opportunityId);
      const rows = await this.repository.proposals(tx, {
        recipientId: recipient.id,
      });
      return {
        schema: 'orbit.connect.commercial-context',
        version: 1,
        request: {
          id: recipient.requestId,
          code: recipient.requestCode,
          serviceCode: recipient.serviceCode,
          equipmentType: recipient.equipmentType,
          equipmentCount: recipient.equipmentCount,
          description: recipient.description,
          details: recipient.details ?? {},
          localityLabel: recipient.localityLabel,
        },
        company: {
          organizationId: recipient.organizationId,
          businessUnitId: recipient.businessUnitId,
        },
        history: rows.map((row) => ({
          version: row.version,
          status: row.status as ProposalStatus,
          kind: row.kind,
          total: money(row.total),
        })),
        policy: DEFAULT_PRICING_POLICY,
      };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Consumidor                                                          */
  /* ------------------------------------------------------------------ */

  async partyList(
    party: PartyActor,
    requestId: string | undefined,
  ): Promise<ConnectProposalListReadModel> {
    return this.repository.transaction(async (tx) => {
      const rows = await this.repository.partyProposals(
        tx,
        requestId ?? null,
        100,
      );
      return {
        items: await this.readModels(
          tx,
          rows.filter((row) => row.partyId === party.partyId),
          'PARTY',
        ),
      };
    });
  }

  /** Abrir o detalhe marca a versão como visualizada (uma vez). */
  async partyDetail(
    party: PartyActor,
    id: string,
  ): Promise<ConnectProposalReadModel> {
    return this.repository.transaction(async (tx) => {
      await this.partyProposal(tx, party, id);
      await this.repository.view(tx, id, party.partyId);
      return this.partyProposalDetail(tx, party, id);
    });
  }

  async decline(
    party: PartyActor,
    id: string,
    input: DeclineConnectProposalDto,
  ): Promise<ConnectProposalReadModel> {
    return this.repository.transaction(async (tx) => {
      await this.partyProposal(tx, party, id);
      const outcome = await this.repository.decline(
        tx,
        id,
        party.partyId,
        input.reason,
        input.note?.trim() || null,
      );
      if (outcome === 'DECLINED' || outcome === 'REPLAYED')
        return this.partyProposalDetail(tx, party, id);
      if (outcome === 'NOT_LIVE') throw this.notLive();
      throw this.unexpected('decline', outcome);
    });
  }

  /**
   * Pedido de ajuste: é uma mensagem da conversa (com os limites do CN-04),
   * ligada à versão. A empresa responde com uma nova versão; nada é
   * calculado ou contraproposto automaticamente.
   */
  async requestAdjustment(
    party: PartyActor,
    id: string,
    input: RequestProposalAdjustmentDto,
    idempotencyKey: string | undefined,
  ): Promise<ConnectProposalReadModel> {
    const proposal = await this.repository.transaction(async (tx) => {
      const row = await this.partyProposal(tx, party, id);
      if (!LIVE.has(row.status)) throw this.notLive();
      const conversation = await this.conversationsRepository.byRecipient(
        tx,
        row.recipientId,
      );
      if (!conversation) throw this.notLive();
      return { row, conversationId: conversation.id };
    });
    const sent = await this.conversations.send(
      { side: 'PARTY', partyId: party.partyId },
      proposal.conversationId,
      {
        body: `Pedido de ajuste — versão ${proposal.row.version}: ${input.body}`,
      },
      idempotencyKey,
    );
    return this.repository.transaction(async (tx) => {
      const outcome = await this.repository.adjustment(
        tx,
        id,
        party.partyId,
        sent.message.id,
      );
      if (outcome === 'NOT_LIVE') throw this.notLive();
      if (outcome !== 'REQUESTED') throw this.unexpected('adjustment', outcome);
      return this.partyProposalDetail(tx, party, id);
    });
  }

  /**
   * Aceite. Visitante consulta e negocia; contratar exige conta Party com
   * e-mail confirmado. Conferências fora do banco (conta, elegibilidade da
   * empresa) acontecem antes; a função definer faz o resto sob trava:
   * validade, versão vigente, hash do que foi visto e uma contratação por
   * solicitação. A mesma chave devolve a mesma contratação.
   */
  async accept(
    party: PartyActor,
    id: string,
    input: AcceptConnectProposalDto,
    idempotencyKey: string | undefined,
  ): Promise<ConnectAcceptResultReadModel> {
    const key = requireKey(idempotencyKey);
    if (party.kind !== 'ACCOUNT') throw this.accountRequired();
    const profile = await this.party.profile();
    if (!profile || profile.kind !== 'ACCOUNT' || !profile.email)
      throw this.accountRequired();
    if (!input.confirmed || !input.shareContact)
      throw new ValidationException(
        'Confirme a contratação e autorize o envio dos seus dados de contato à empresa.',
        { fields: [!input.confirmed ? 'confirmed' : 'shareContact'] },
        'CONNECT_CONTACT_INVALID',
      );

    // Existe e é do consumidor (404 antes de gravar contato).
    await this.repository.transaction((tx) =>
      this.partyProposal(tx, party, id),
    );

    const contact = {
      fullName: input.fullName.trim(),
      email: (input.email ?? profile.email).trim().toLowerCase(),
      phone: input.phone.replace(/[^\d+]/g, ''),
      address: {
        street: input.address.street.trim(),
        number: input.address.number.trim(),
        complement: input.address.complement?.trim() || null,
        district: input.address.district.trim(),
        city: input.address.city.trim(),
        state: input.address.state.trim().toUpperCase(),
        postalCode: input.address.postalCode.replace(/\D/g, ''),
      },
    };

    // A recusa sai depois do commit: a expiração descoberta no aceite fica gravada.
    const outcome = await this.repository.transaction(async (tx) => {
      const result = await this.repository.accept(tx, {
        proposalId: id,
        partyId: party.partyId,
        idempotencyKey: key,
        contentHash: input.contentHash,
        contact,
        consentVersion: CONTRACT_CONSENT_VERSION,
        contractId: generateUuidV7(),
      });
      if (result.outcome === 'ACCEPTED' && result.contractId) {
        const contract = await this.contractDetail(
          tx,
          result.contractId,
          'PARTY',
        );
        if (!contract) throw contractNotFound(result.contractId);
        return {
          refusal: null,
          result: { replayed: result.replayed, contract: contract.model },
        };
      }
      return { refusal: result.outcome, result: null };
    });
    if (outcome.result) return outcome.result;
    throw this.acceptRefusal(outcome.refusal ?? 'NOT_LIVE', id);
  }

  /* ------------------------------------------------------------------ */
  /* Contratações                                                        */
  /* ------------------------------------------------------------------ */

  async partyContracts(
    party: PartyActor,
    requestId: string | undefined,
  ): Promise<ConnectContractListReadModel> {
    return this.repository.transaction(async (tx) => {
      const rows = await this.repository.contracts(tx, { requestId });
      const items: ConnectContractReadModel[] = [];
      for (const row of rows.filter((r) => r.partyId === party.partyId))
        items.push(await this.contractReadModel(tx, row, 'PARTY'));
      return { items };
    });
  }

  async partyContract(
    party: PartyActor,
    id: string,
  ): Promise<ConnectContractReadModel> {
    return this.repository.transaction(async (tx) => {
      const contract = await this.contractDetail(tx, id, 'PARTY');
      if (!contract || contract.partyId !== party.partyId)
        throw contractNotFound(id);
      return contract.model;
    });
  }

  async companyContracts(
    actor: ConnectActor,
    filter: { opportunityId?: string },
  ): Promise<ConnectContractListReadModel> {
    return this.repository.transaction(async (tx) => {
      const rows = await this.repository.contracts(tx, {
        recipientId: filter.opportunityId,
      });
      const items: ConnectContractReadModel[] = [];
      for (const row of rows.filter((r) => this.inScope(actor, r)))
        items.push(await this.contractReadModel(tx, row, 'COMPANY'));
      return { items };
    });
  }

  async companyContract(
    actor: ConnectActor,
    id: string,
  ): Promise<ConnectContractReadModel> {
    return this.repository.transaction(async (tx) => {
      const [row] = await this.repository.contracts(tx, { id });
      if (!row || !this.inScope(actor, row)) throw contractNotFound(id);
      return this.contractReadModel(tx, row, 'COMPANY');
    });
  }

  async updateContract(
    actor: ConnectActor,
    id: string,
    input: UpdateConnectContractDto,
  ): Promise<ConnectContractReadModel> {
    if (input.action === 'SCHEDULE' && !input.scheduledFor)
      throw new ValidationException(
        'Informe a data do atendimento.',
        { field: 'scheduledFor' },
        'CONNECT_PROPOSAL_INVALID',
      );
    return this.repository.transaction(async (tx) => {
      const [row] = await this.repository.contracts(tx, { id });
      if (!row || !this.inScope(actor, row)) throw contractNotFound(id);
      const outcome = await this.repository.contractUpdate(tx, {
        contractId: id,
        organizationId: actor.organizationId,
        userId: actor.userId,
        action: input.action,
        scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : null,
        reason: input.action === 'CANCEL' ? (input.reason ?? 'OTHER') : null,
      });
      if (outcome === 'NOT_ACTIVE') throw this.contractNotActive();
      if (outcome !== 'UPDATED' && outcome !== 'REPLAYED')
        throw this.unexpected('contract', outcome);
      const [fresh] = await this.repository.contracts(tx, { id });
      return this.contractReadModel(tx, fresh!, 'COMPANY');
    });
  }

  /** Worker: validade vencida. */
  expireDue(limit = 200): Promise<number> {
    return this.repository.expire(limit);
  }

  /* ------------------------------------------------------------------ */
  /* Internos                                                            */
  /* ------------------------------------------------------------------ */

  private inScope(
    actor: ConnectActor,
    row: { organizationId: string; businessUnitId: string },
  ) {
    return (
      row.organizationId === actor.organizationId &&
      actor.businessUnitIds.includes(row.businessUnitId)
    );
  }

  private async companyRecipient(
    tx: Tx,
    actor: ConnectActor,
    id: string,
  ): Promise<ProposalRecipientRow> {
    const recipient = await this.repository.recipient(tx, id);
    if (!recipient || !this.inScope(actor, recipient))
      throw opportunityNotFound(id);
    return recipient;
  }

  private async companyProposal(
    tx: Tx,
    actor: ConnectActor,
    id: string,
  ): Promise<ProposalRow> {
    const [row] = await this.repository.proposals(tx, { id });
    if (!row || !this.inScope(actor, row)) throw companyOnlyNotFound(id);
    return row;
  }

  private async partyProposal(
    tx: Tx,
    party: PartyActor,
    id: string,
  ): Promise<ProposalRow> {
    const [row] = await this.repository.proposals(tx, { id });
    if (!row || row.status === 'DRAFT' || row.partyId !== party.partyId)
      throw companyOnlyNotFound(id);
    return row;
  }

  private async companyProposalDetail(
    tx: Tx,
    actor: ConnectActor,
    id: string,
  ): Promise<ConnectProposalReadModel> {
    const row = await this.companyProposal(tx, actor, id);
    const siblings = await this.repository.proposals(tx, {
      recipientId: row.recipientId,
    });
    const [model] = await this.readModels(tx, [row], 'COMPANY', siblings, true);
    return model!;
  }

  private async partyProposalDetail(
    tx: Tx,
    party: PartyActor,
    id: string,
  ): Promise<ConnectProposalReadModel> {
    const row = await this.partyProposal(tx, party, id);
    const siblings = await this.repository.proposals(tx, {
      recipientId: row.recipientId,
    });
    const [model] = await this.readModels(tx, [row], 'PARTY', siblings, true);
    return model!;
  }

  private async readModels(
    tx: Tx,
    rows: ProposalRow[],
    side: 'PARTY' | 'COMPANY',
    siblings: ProposalRow[] = rows,
    detail = false,
  ): Promise<ConnectProposalReadModel[]> {
    const ids = rows.map((row) => row.id);
    const items = await this.repository.items(tx, ids);
    const events = detail ? await this.repository.events(tx, ids) : [];
    // Versão vigente por destinatário: a maior versão fora do rascunho.
    const current = new Map<string, number>();
    for (const row of siblings)
      if (row.status !== 'DRAFT')
        current.set(
          row.recipientId,
          Math.max(current.get(row.recipientId) ?? 0, row.version),
        );
    return rows.map((row) =>
      this.toReadModel(
        row,
        items.filter((item) => item.proposalId === row.id),
        detail ? events.filter((event) => event.proposalId === row.id) : null,
        current.get(row.recipientId) === row.version,
        side,
      ),
    );
  }

  private toReadModel(
    row: ProposalRow,
    items: ProposalItemRow[],
    events: ProposalEventRow[] | null,
    current: boolean,
    side: 'PARTY' | 'COMPANY',
  ): ConnectProposalReadModel {
    const expired =
      LIVE.has(row.status) &&
      row.validUntil !== null &&
      row.validUntil.getTime() <= Date.now();
    const status = (expired ? 'EXPIRED' : row.status) as ProposalStatus;
    const model: ConnectProposalReadModel = {
      contractVersion: CONNECT_PROPOSAL_CONTRACT_VERSION,
      id: row.id,
      opportunityId: row.recipientId,
      requestId: row.requestId,
      requestCode: row.requestCode,
      serviceCode: row.serviceCode,
      companyLabel: row.companyLabel,
      companySlug: row.companySlug,
      version: row.version,
      kind: row.kind,
      status,
      statusLabel: STATUS_LABEL[status] ?? status,
      current,
      acceptable: side === 'PARTY' && current && LIVE.has(status),
      title: row.title,
      summary: row.summary,
      currency: row.currency,
      totals: {
        subtotal: money(row.subtotal),
        feesTotal: money(row.feesTotal),
        discount: money(row.discount),
        total: money(row.total),
      },
      discountReason: row.discountReason,
      items: items.map((item) => ({
        position: item.position,
        kind: item.kind,
        description: item.description,
        unit: item.unit,
        quantity: item.quantity.toFixed(3),
        unitPrice: money(item.unitPrice),
        discount: money(item.discount),
        total: money(item.total),
      })),
      paymentTerms: row.paymentTerms,
      paymentMethods: row.paymentMethods ?? [],
      maxInstallments: row.maxInstallments,
      validUntil: row.validUntil?.toISOString() ?? null,
      earliestStartDate: row.earliestStartDate
        ? row.earliestStartDate.toISOString().slice(0, 10)
        : null,
      availabilityNote: row.availabilityNote,
      estimatedDuration: row.estimatedDuration,
      warrantyDays: row.warrantyDays,
      warrantyTerms: row.warrantyTerms,
      materialsIncluded: row.materialsIncluded,
      materialsNote: row.materialsNote,
      notes: row.notes,
      limitations: row.limitations,
      contentHash: row.contentHash,
      source:
        typeof row.provenance?.source === 'string'
          ? row.provenance.source
          : 'HUMAN',
      policyVersion: row.policyVersion,
      engineVersion: row.engineVersion,
      sentAt: row.sentAt?.toISOString() ?? null,
      viewedAt: row.viewedAt?.toISOString() ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      // O motivo de recusa é do consumidor; a empresa vê só o fato, exceto
      // quando outra proposta foi escolhida (sem dizer qual nem o preço).
      declineReason:
        side === 'PARTY' || row.declineReason === 'ANOTHER_PROPOSAL_ACCEPTED'
          ? row.declineReason
          : row.declineReason
            ? 'CONSUMER_DECLINED'
            : null,
      withdrawReason: row.withdrawReason,
      adjustmentRequestedAt: row.adjustmentRequestedAt?.toISOString() ?? null,
      rowVersion: row.rowVersion,
      updatedAt: row.updatedAt.toISOString(),
    };
    if (events)
      model.events = events.map((event) => ({
        id: event.id,
        actorSide: event.actorSide,
        action: event.action,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason:
          side === 'COMPANY' &&
          event.action === 'DECLINED' &&
          event.reason !== 'ANOTHER_PROPOSAL_ACCEPTED'
            ? null
            : event.reason,
        label: EVENT_LABEL[event.action] ?? event.action,
        createdAt: event.createdAt.toISOString(),
      }));
    if (side === 'COMPANY' && row.status === 'DRAFT')
      model.sendIssues = [...evaluateProposal(fromRow(row, items)).sendIssues];
    return model;
  }

  private async contractDetail(
    tx: Tx,
    id: string,
    side: 'PARTY' | 'COMPANY',
  ): Promise<{ partyId: string; model: ConnectContractReadModel } | null> {
    const [row] = await this.repository.contracts(tx, { id });
    if (!row) return null;
    return {
      partyId: row.partyId,
      model: await this.contractReadModel(tx, row, side),
    };
  }

  private async contractReadModel(
    tx: Tx,
    row: ContractRow,
    side: 'PARTY' | 'COMPANY',
  ): Promise<ConnectContractReadModel> {
    const [contact, events, erp] = await Promise.all([
      this.repository.contact(tx, row.id),
      this.repository.contractEvents(tx, row.id),
      side === 'COMPANY' ? this.repository.erpLink(tx, row.id) : null,
    ]);
    return {
      contractVersion: CONNECT_PROPOSAL_CONTRACT_VERSION,
      id: row.id,
      requestId: row.requestId,
      opportunityId: row.recipientId,
      proposalId: row.proposalId,
      requestCode: row.requestCode,
      serviceCode: row.serviceCode,
      proposalTitle: row.proposalTitle,
      proposalKind: row.proposalKind,
      proposalVersion: row.proposalVersion,
      companyLabel: row.companyLabel,
      companySlug: row.companySlug,
      status: row.status,
      stage: row.stage,
      stageLabel: STAGE_LABEL[row.stage] ?? row.stage,
      total: money(row.total),
      currency: row.currency,
      acceptedAt: row.acceptedAt.toISOString(),
      scheduledFor: row.scheduledFor?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelReason: row.cancelReason,
      rowVersion: row.rowVersion,
      // A política do banco só devolve o contato à empresa enquanto a
      // contratação está ativa ou concluída; aqui só se formata.
      contact: contact
        ? {
            fullName: contact.fullName,
            email: contact.email,
            phone: contact.phone,
            address: contact.address,
            redacted: contact.redactedAt !== null,
          }
        : null,
      events: events.map((event) => ({
        id: event.id,
        actorSide: event.actorSide,
        action: event.action,
        label: CONTRACT_EVENT_LABEL[event.action] ?? event.action,
        reason: event.reason,
        createdAt: event.createdAt.toISOString(),
      })),
      ...(side === 'COMPANY'
        ? {
            erp: erp
              ? {
                  status: erp.status,
                  customerId: erp.customerId,
                  customerReused: erp.customerReused,
                  quoteId: erp.quoteId,
                  operationId: erp.operationId,
                }
              : null,
          }
        : {}),
    };
  }

  private evaluateOrThrow(input: StructuredProposalV1): ProposalEvaluation {
    const evaluation = evaluateProposal(input);
    if (!evaluation.valid)
      throw new ValidationException(
        evaluation.issues[0]?.message ?? 'Revise os campos da proposta.',
        { fields: issueFields(evaluation.issues) },
        'CONNECT_PROPOSAL_INVALID',
      );
    return evaluation;
  }

  private humanProvenance(userId: string): ProposalProvenanceV1 {
    return {
      source: 'HUMAN',
      authorUserId: userId,
      agent: null,
      policyId: DEFAULT_PRICING_POLICY.id,
      engineVersion: PRICING_ENGINE_VERSION,
    };
  }

  /** Agir comercialmente: plano elegível vigente e termos aceitos. */
  private async assertCommercial(
    organizationId: string,
    businessUnitId: string,
  ): Promise<void> {
    const eligibility = await this.eligibility.evaluate(
      organizationId,
      businessUnitId,
    );
    if (!eligibility.eligible)
      throw new ForbiddenException(
        'A assinatura atual não permite enviar propostas pelo Orbit Connect.',
        'CONNECT_NOT_ELIGIBLE',
      );
    await this.terms.assertAccepted(organizationId);
  }

  private assertOpen(recipient: ProposalRecipientRow): void {
    if (
      recipient.requestStatus !== 'SUBMITTED' ||
      !ACTIVE_RECIPIENT.has(recipient.status)
    )
      throw this.opportunityClosed();
  }

  private acceptRefusal(outcome: string, id: string) {
    switch (outcome) {
      case 'NOT_FOUND':
        return companyOnlyNotFound(id);
      case 'EXPIRED':
        return conflict(
          'CONNECT_PROPOSAL_EXPIRED',
          'Esta proposta passou da validade. Peça uma nova versão à empresa.',
        );
      case 'SUPERSEDED':
        return conflict(
          'CONNECT_PROPOSAL_SUPERSEDED',
          'Existe uma versão mais nova desta proposta.',
        );
      case 'WITHDRAWN':
        return conflict(
          'CONNECT_PROPOSAL_WITHDRAWN',
          'A empresa retirou esta proposta.',
        );
      case 'STALE':
        return this.stale();
      case 'COMPANY_INELIGIBLE':
        return conflict(
          'CONNECT_COMPANY_INELIGIBLE',
          'A empresa não pode receber contratações pelo Connect no momento.',
        );
      case 'ALREADY_CONTRACTED':
        return this.contracted();
      case 'OPPORTUNITY_CLOSED':
        return this.opportunityClosed();
      case 'IDEMPOTENCY_MISMATCH':
        return conflict(
          'IDEMPOTENCY_MISMATCH',
          'Esta chave já foi usada em outra contratação.',
        );
      default:
        return this.notLive();
    }
  }

  private accountRequired() {
    return new ForbiddenException(
      'Para contratar, confirme seu e-mail e crie sua conta.',
      'CONNECT_ACCOUNT_REQUIRED',
    );
  }

  private notEditable() {
    return conflict(
      'CONNECT_PROPOSAL_NOT_EDITABLE',
      'Esta versão já foi enviada e não pode mais ser alterada. Crie uma nova versão.',
    );
  }

  private stale() {
    return conflict(
      'CONNECT_PROPOSAL_STALE',
      'A proposta mudou desde que você abriu. Atualize e confira de novo.',
    );
  }

  private notLive() {
    return conflict(
      'CONNECT_PROPOSAL_NOT_LIVE',
      'Esta proposta não está mais aberta.',
    );
  }

  private opportunityClosed() {
    return conflict(
      'CONNECT_OPPORTUNITY_CLOSED',
      'Esta solicitação não está mais aberta.',
    );
  }

  private contracted() {
    return conflict(
      'CONNECT_OPPORTUNITY_CONTRACTED',
      'Esta solicitação já foi contratada.',
    );
  }

  private contractNotActive() {
    return conflict(
      'CONNECT_CONTRACT_NOT_ACTIVE',
      'Esta contratação não está mais ativa.',
    );
  }

  private unexpected(stage: string, outcome: string) {
    this.logger.error(
      JSON.stringify({ stage: `connect-proposal:${stage}`, outcome }),
    );
    return conflict(
      'CONNECT_PROPOSAL_NOT_LIVE',
      'Esta ação não está disponível no estado atual.',
    );
  }
}

/* ---------------------------------------------------------------------- */

function issueFields(issues: readonly ProposalIssue[]): string[] {
  return [...new Set(issues.map((issue) => issue.field))].slice(0, 20);
}

function toStructured(input: ConnectProposalDraftDto): StructuredProposalV1 {
  return {
    kind: input.kind,
    title: input.title,
    summary: input.summary ?? null,
    items: (input.items ?? []).map((item) => ({
      kind: item.kind,
      description: item.description,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount,
    })),
    discount: input.discount ?? null,
    discountReason: input.discountReason ?? null,
    paymentTerms: input.paymentTerms ?? null,
    paymentMethods: input.paymentMethods ?? [],
    maxInstallments: input.maxInstallments ?? null,
    validUntil: input.validUntil ?? null,
    earliestStartDate: input.earliestStartDate ?? null,
    availabilityNote: input.availabilityNote ?? null,
    estimatedDuration: input.estimatedDuration ?? null,
    warrantyDays: input.warrantyDays ?? null,
    warrantyTerms: input.warrantyTerms ?? null,
    materialsIncluded: input.materialsIncluded ?? false,
    materialsNote: input.materialsNote ?? null,
    notes: input.notes ?? null,
    limitations: input.limitations ?? null,
  };
}

/** Linha gravada → entrada do motor (para reavaliar no envio). */
function fromRow(
  row: ProposalRow,
  items: ProposalItemRow[],
): StructuredProposalV1 {
  return {
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    items: items
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((item) => ({
        kind: item.kind as StructuredProposalV1['items'][number]['kind'],
        description: item.description,
        unit: item.unit,
        quantity: item.quantity.toFixed(3),
        unitPrice: money(item.unitPrice),
        discount: money(item.discount),
      })),
    discount: money(row.discount),
    discountReason: row.discountReason,
    paymentTerms: row.paymentTerms,
    paymentMethods: (row.paymentMethods ??
      []) as StructuredProposalV1['paymentMethods'],
    maxInstallments: row.maxInstallments,
    validUntil: row.validUntil?.toISOString() ?? null,
    earliestStartDate: row.earliestStartDate
      ? row.earliestStartDate.toISOString().slice(0, 10)
      : null,
    availabilityNote: row.availabilityNote,
    estimatedDuration: row.estimatedDuration,
    warrantyDays: row.warrantyDays,
    warrantyTerms: row.warrantyTerms,
    materialsIncluded: row.materialsIncluded,
    materialsNote: row.materialsNote,
    notes: row.notes,
    limitations: row.limitations,
  };
}
