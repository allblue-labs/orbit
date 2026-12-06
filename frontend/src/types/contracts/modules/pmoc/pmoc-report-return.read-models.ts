/** Espelho de `backend/src/modules/pmoc/pmoc-report-return.read-models.ts`. */
export type PmocCorrectionChange =
  | {
      field: "procedureResult";
      item: string;
      group: string;
      before: string;
      after: string;
    }
  | { field: "notes"; before: string | null; after: string | null };

export interface PmocCorrectionEntry {
  at: string;
  byId: string;
  byName: string | null;
  changes: PmocCorrectionChange[];
}

export interface PmocReportPersonReadModel {
  id: string;
  displayName: string;
}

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
  canReturn: boolean;
  canCorrect: boolean;
}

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

export interface CorrectPmocReportInput {
  procedureResults?: import("./pmoc.read-models").PmocProcedureResults;
  notes?: string | null;
}
