import type {
  PmocCorrectionChange,
  PmocCorrectionEntry,
} from './pmoc-report-return';

export type { PmocCorrectionChange, PmocCorrectionEntry };

export interface PmocReportPersonReadModel {
  id: string;
  displayName: string;
}

/** Uma devolução: a revisão que voltou, o motivo, as correções e o reenvio. */
export interface PmocReportReturnReadModel {
  revision: number;
  artifactExecutionId: string;
  code: string;
  reason: string;
  returnedAt: string;
  returnedBy: PmocReportPersonReadModel | null;
  corrections: PmocCorrectionEntry[];
  response: string | null;
  resubmittedAt: string | null;
  resubmittedBy: PmocReportPersonReadModel | null;
  nextArtifactExecutionId: string | null;
}

/** `GET /pmoc/equipment-executions/:id/artifact/revisions`. */
export interface PmocReportRevisionsReadModel {
  executionId: string;
  current: {
    artifactExecutionId: string;
    code: string;
    status: string;
    revision: number;
    approvedAt: string | null;
  } | null;
  returns: PmocReportReturnReadModel[];
  /** O ator é o RT desta execução e o relatório está em revisão. */
  canReturn: boolean;
  /** Há devolução aberta e o ator é o técnico escalado ou o proprietário. */
  canCorrect: boolean;
}

/** `GET /pmoc/report-returns/mine`. */
export interface PmocOpenReportReturnItemReadModel {
  executionId: string;
  planId: string;
  cycleId: string;
  planCode: string;
  planName: string;
  asset: { id: string; name: string };
  revision: number;
  reason: string;
  returnedAt: string;
  returnedBy: PmocReportPersonReadModel | null;
}
