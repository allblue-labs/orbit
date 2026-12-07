/**
 * O arquivo do relatório PMOC, pelo atendimento.
 *
 * As rotas genéricas de manifesto (`/artifact-executions/:id/manifests`,
 * `/artifact-manifests/:id/download`) são do painel: escopo de organização,
 * qualquer tipo de documento. O técnico de campo só tem a superfície MOBILE e
 * não deve ganhar acesso a todo documento da empresa por elas.
 *
 * Aqui o acesso é o do relatório: o documento precisa ser de um atendimento
 * PMOC das unidades de quem pede, e quem pede precisa ser o técnico escalado,
 * um auxiliar, o RT daquele relatório ou do plano, o proprietário ou alguém
 * com `pmoc.read` — a mesma regra do histórico de revisões. O laudo de
 * qualidade do ar é mais estrito: só o proprietário e o RT do plano.
 */
import { Injectable } from '@nestjs/common';
import { EntityNotFoundException, ForbiddenException } from '../../exceptions';
import { ArtifactManifestService } from '../artifact-manifests/artifact-manifest.service';
import { PmocRepository } from './pmoc.repository';
import type { PmocActor } from './pmoc.service';

@Injectable()
export class PmocReportDocumentService {
  constructor(
    private readonly repository: PmocRepository,
    private readonly manifests: ArtifactManifestService,
  ) {}

  async revisions(artifactExecutionId: string, actor: PmocActor) {
    const owner = await this.owner(actor, { artifactExecutionId });
    return this.manifests.listByExecution(
      owner.artifactExecutionId,
      actor.organizationId,
    );
  }

  async download(
    manifestId: string,
    actor: PmocActor,
    operation: 'download' | 'preview',
  ) {
    await this.owner(actor, { manifestId });
    return this.manifests.signDownload(
      manifestId,
      { organizationId: actor.organizationId, actorId: actor.actorId },
      operation,
    );
  }

  private async owner(
    actor: PmocActor,
    document: { artifactExecutionId?: string; manifestId?: string },
  ) {
    const owner = await this.repository.reportDocumentOwner({
      organizationId: actor.organizationId,
      businessUnitIds: actor.businessUnitIds,
      ...document,
    });
    if (!owner)
      throw new EntityNotFoundException(
        'Relatório PMOC',
        document.artifactExecutionId ?? document.manifestId ?? '',
      );
    const planResponsible =
      owner.planTechnicalResponsibleUserId === actor.actorId;

    /* Laudo de qualidade do ar: só o proprietário e o RT do plano. */
    if (owner.kind === 'airQuality') {
      if (!actor.isOrganizationOwner && !planResponsible)
        throw new ForbiddenException(
          'Somente o proprietário e o responsável técnico do plano abrem este laudo.',
        );
      return owner;
    }

    const { execution } = owner;
    const snapshot = execution.technicalResponsibleSnapshot;
    const technicalResponsibleId =
      snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
        ? (snapshot as Record<string, unknown>).userId
        : undefined;
    const involved =
      actor.isOrganizationOwner ||
      planResponsible ||
      execution.responsibleFieldTechnicianId === actor.actorId ||
      technicalResponsibleId === actor.actorId ||
      (execution.operation?.auxiliaryTechnicians ?? []).some(
        (item) => item.user.id === actor.actorId,
      );
    /* O RT por papel de acesso tem `pmoc.read`, mas só responde pelos planos
       dele: a permissão não abre o relatório de outro RT. */
    const acompanha =
      !actor.responsibleScope &&
      (actor.permissions.includes('*') ||
        actor.permissions.includes('pmoc.read'));
    if (!involved && !acompanha)
      throw new ForbiddenException(
        'Somente quem participa do atendimento ou acompanha o PMOC pode abrir este relatório.',
      );
    return owner;
  }
}
