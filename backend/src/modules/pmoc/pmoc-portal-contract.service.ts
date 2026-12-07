import { Injectable } from '@nestjs/common';
import { RlsTransaction } from '../../database';
import { EntityNotFoundException } from '../../exceptions';
import type { CustomerPortalActor } from '../customer-portal/customer-portal.types';
import { frequencyLabel, toDateOnly, type FrequencyUnit } from './pmoc.domain';
import {
  PmocService,
  type ContractSignatureEvidenceInput,
} from './pmoc.service';

/** Um contrato de PMOC como o cliente o vê na área dele. */
export interface PortalPmocContractReadModel {
  /** O id do envio para assinatura — nunca o token do link. */
  id: string;
  status: 'PENDING' | 'SIGNED';
  /** Assinado, mas o plano mudou depois: vale como registro do que se assinou. */
  superseded: boolean;
  plan: {
    id: string;
    code: string;
    name: string;
    startsOn: string;
    endsOn: string | null;
    frequency: string;
    coveredEquipment: number;
    technicalResponsible: string | null;
  };
  emitterName: string;
  sentAt: string;
  expiresAt: string;
  signedAt: string | null;
  signerName: string | null;
}

export interface PortalPmocContractsReadModel {
  pending: PortalPmocContractReadModel[];
  signed: PortalPmocContractReadModel[];
}

interface Summary {
  code?: string;
  name?: string;
  startsOn?: string;
  endsOn?: string | null;
  frequencyAmount?: number;
  frequencyUnit?: string;
  coveredEquipment?: number;
  technicalResponsible?: string | null;
  emitterName?: string;
}

/**
 * Os contratos de PMOC na área do cliente.
 *
 * O dono continua enviando o contrato como hoje — gerar o link é o que cria a
 * solicitação. A diferença é o caminho do cliente: em vez de depender do link
 * que chegou por mensagem, ele encontra a solicitação no app, já autenticado,
 * e assina por ali. A assinatura e o PDF passam pelas **mesmas** funções do
 * link público, então o que se grava e o que se baixa é idêntico nos dois
 * caminhos.
 *
 * Cada consulta é recortada pela organização (RLS) **e** pelo cliente da
 * sessão: um contrato de outro cliente da mesma empresa responde 404.
 */
@Injectable()
export class PmocPortalContractService {
  constructor(
    private readonly rls: RlsTransaction,
    private readonly pmoc: PmocService,
  ) {}

  async list(
    actor: CustomerPortalActor,
  ): Promise<PortalPmocContractsReadModel> {
    const now = new Date();
    const rows = await this.rls.run((tx) =>
      tx.pmocPlanSignatureLink.findMany({
        where: {
          organizationId: actor.organizationId,
          plan: {
            customerId: actor.customerId,
            organizationId: actor.organizationId,
            deletedAt: null,
          },
          OR: [
            /* Aguardando: o envio vigente, ainda no prazo. */
            { signedAt: null, revokedAt: null, expiresAt: { gt: now } },
            /* Assinados: todos, inclusive os de versões anteriores do plano. */
            { signedAt: { not: null } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
        select: {
          id: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          signedAt: true,
          signerName: true,
          publicSummary: true,
          plan: {
            select: {
              id: true,
              code: true,
              name: true,
              startsOn: true,
              endsOn: true,
              frequencyAmount: true,
              frequencyUnit: true,
            },
          },
        },
      }),
    );

    const contracts = rows.map((row): PortalPmocContractReadModel => {
      /* O resumo congelado no envio é o que o contrato diz; o plano atual só
         cobre envios antigos, de antes de o resumo existir. */
      const summary = (row.publicSummary ?? {}) as Summary;
      const unit = (summary.frequencyUnit ??
        row.plan.frequencyUnit) as FrequencyUnit;
      return {
        id: row.id,
        status: row.signedAt ? 'SIGNED' : 'PENDING',
        superseded: row.signedAt !== null && row.revokedAt !== null,
        plan: {
          id: row.plan.id,
          code: summary.code ?? row.plan.code,
          name: summary.name ?? row.plan.name,
          startsOn: summary.startsOn ?? toDateOnly(row.plan.startsOn),
          endsOn:
            summary.endsOn !== undefined
              ? summary.endsOn
              : row.plan.endsOn
                ? toDateOnly(row.plan.endsOn)
                : null,
          frequency: frequencyLabel({
            amount: summary.frequencyAmount ?? row.plan.frequencyAmount,
            unit,
          }),
          coveredEquipment: summary.coveredEquipment ?? 0,
          technicalResponsible: summary.technicalResponsible ?? null,
        },
        emitterName: summary.emitterName ?? '',
        sentAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        signedAt: row.signedAt?.toISOString() ?? null,
        signerName: row.signerName ?? null,
      };
    });

    return {
      pending: contracts.filter((item) => item.status === 'PENDING'),
      signed: contracts.filter((item) => item.status === 'SIGNED'),
    };
  }

  /** O PDF: antes de assinar, o contrato enviado; depois, com o aceite. */
  async document(actor: CustomerPortalActor, id: string) {
    return this.pmoc.contractDocumentByHash(await this.tokenHash(actor, id));
  }

  async sign(
    actor: CustomerPortalActor,
    id: string,
    input: {
      signerName: string;
      signerDocument?: string;
      signature: Buffer;
      ip?: string;
      userAgent?: string;
      evidence?: ContractSignatureEvidenceInput;
    },
  ) {
    return this.pmoc.signContractByHash(await this.tokenHash(actor, id), {
      signerName: input.signerName,
      signerDocument: input.signerDocument,
      signature: input.signature,
      mimeType: 'image/png',
      ip: input.ip,
      userAgent: input.userAgent,
      evidence: input.evidence,
    });
  }

  /**
   * O hash do link, só se o envio for deste cliente.
   *
   * O estado (prazo, revogação, já assinado) **não** é conferido aqui: quem
   * decide é a função de assinatura, a mesma do link público, que devolve o
   * motivo para a tela mostrar.
   */
  private async tokenHash(actor: CustomerPortalActor, id: string) {
    const link = await this.rls.run((tx) =>
      tx.pmocPlanSignatureLink.findFirst({
        where: {
          id,
          organizationId: actor.organizationId,
          plan: {
            customerId: actor.customerId,
            organizationId: actor.organizationId,
            deletedAt: null,
          },
        },
        select: { tokenHash: true },
      }),
    );
    if (!link) throw new EntityNotFoundException('PmocContract', id);
    return link.tokenHash;
  }
}
