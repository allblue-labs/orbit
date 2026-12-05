import { Injectable } from '@nestjs/common';
import { BusinessException } from '../../exceptions';
import type { ArtifactExecutionStatus } from './dto/artifact-execution.dto';

const transitions: Readonly<
  Record<ArtifactExecutionStatus, readonly ArtifactExecutionStatus[]>
> = {
  DRAFT: ['IN_PROGRESS', 'ARCHIVED'],
  IN_PROGRESS: ['PAUSED', 'UNDER_REVIEW'],
  PAUSED: ['IN_PROGRESS', 'ARCHIVED'],
  UNDER_REVIEW: ['IN_PROGRESS', 'APPROVED'],
  APPROVED: ['COMPLETED', 'IN_PROGRESS'],
  COMPLETED: ['ARCHIVED'],
  ARCHIVED: [],
  /* Devolução do RT (PMOC): a correção gera outra execução, esta não muda. */
  RETURNED: [],
};

/** Os destinos permitidos a partir de um status — o que a tela oferece. */
export function nextExecutionStatuses(
  from: string,
): readonly ArtifactExecutionStatus[] {
  return transitions[from as ArtifactExecutionStatus] ?? [];
}

/**
 * Quem controla o andamento, quando não é o estúdio.
 *
 * O relatório de PMOC por equipamento segue o atendimento e a revisão do RT; o
 * laudo de qualidade do ar segue a avaliação. Neles a rota genérica de status
 * recusa, e a tela não oferece transições.
 */
export type ArtifactExecutionManager = 'PMOC_EQUIPMENT' | 'PMOC_AIR_QUALITY';

export function executionManager(source: {
  pmocEquipmentExecution?: unknown;
  context?: unknown;
}): ArtifactExecutionManager | null {
  if (source.pmocEquipmentExecution) return 'PMOC_EQUIPMENT';
  const context =
    source.context && typeof source.context === 'object'
      ? (source.context as { sourceType?: unknown })
      : {};
  if (context.sourceType === 'PMOC_AIR_QUALITY_ASSESSMENT')
    return 'PMOC_AIR_QUALITY';
  return null;
}

@Injectable()
export class ArtifactExecutionStateMachine {
  assertTransition(from: string, to: ArtifactExecutionStatus): void {
    if (!transitions[from as ArtifactExecutionStatus]?.includes(to)) {
      throw new BusinessException(
        `Status transition from ${from} to ${to} is not allowed`,
        'INVALID_ARTIFACT_EXECUTION_TRANSITION',
      );
    }
  }
}
