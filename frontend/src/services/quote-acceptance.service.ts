import { apiClient } from "@/api/client";
import type { SignatureEvidenceInput } from "@/lib/signature-evidence";
import { exportAndSave } from "@/services/document-export.service";
import type {
  QuoteAcceptanceReadModel,
  QuoteAcceptanceLinkReadModel,
  QuoteCustomerResponseReadModel,
  QuoteCustomerDecision,
} from "@/types/contracts/modules/quotes/quote-acceptance.read-models";
export type { QuoteCustomerDecision };
const base = (token: string) =>
  `/public/quotes/proposals/${encodeURIComponent(token)}`;
export interface QuoteCustomerReply {
  decision: QuoteCustomerDecision;
  signerName: string;
  signerDocument?: string;
  signerEmail?: string;
  reason?: string;
  consentAccepted?: boolean;
  signatureBase64?: string;
  /** Localização de quem aprova, se o navegador permitir. */
  evidence?: SignatureEvidenceInput;
}
export const quoteAcceptanceService = {
  create: (id: string) =>
    apiClient.post<QuoteAcceptanceLinkReadModel>(
      `/quotes/${id}/acceptance-link`,
      {},
    ),
  requestInApp: (id: string) =>
    apiClient.post<{ customerAppAccess: boolean; expiresAt: string }>(
      `/quotes/${id}/signature-request`,
      {},
    ),
  latest: (id: string) =>
    apiClient.get<QuoteCustomerResponseReadModel | null>(
      `/quotes/${id}/customer-response`,
    ),
  read: (token: string) =>
    apiClient.get<QuoteAcceptanceReadModel>(base(token), { retries: 0 }),
  respond: (token: string, input: QuoteCustomerReply) =>
    apiClient.post<QuoteAcceptanceReadModel>(`${base(token)}/response`, input, {
      retries: 0,
    }),
  /** Exportação assíncrona pelo próprio link: pedir e acompanhar só com o token. */
  document: (token: string) =>
    exportAndSave({
      requestPath: `${base(token)}/document/exports`,
      statusPath: (exportId) =>
        `${base(token)}/document/exports/${encodeURIComponent(exportId)}`,
      fallbackName: "orcamento.pdf",
      options: { retries: 0 },
    }),
};
