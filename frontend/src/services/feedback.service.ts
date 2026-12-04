/** Feedback da operação — espelho do `ProductFeedbackController`. */
import { apiClient } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import type { RequestOptions } from "@/types/api";

export type FeedbackCategory = "PROBLEM" | "SUGGESTION" | "QUESTION" | "PRAISE";
export type FeedbackArea =
  | "OPERATIONS"
  | "SCHEDULING"
  | "CUSTOMERS"
  | "QUOTES"
  | "FINANCIAL"
  | "DOCUMENTS"
  | "PMOC"
  | "MOBILE_APP"
  | "ACCOUNT"
  | "OTHER";
export type FeedbackSeverity = "LOW" | "MEDIUM" | "HIGH" | "BLOCKING";
export type FeedbackStatus = "RECEIVED" | "IN_REVIEW" | "RESOLVED" | "CLOSED";

export interface CreateFeedbackInput {
  category: FeedbackCategory;
  area: FeedbackArea;
  severity?: FeedbackSeverity;
  title: string;
  description: string;
  pagePath?: string;
  client?: "WEB";
  allowContact: boolean;
}

export interface FeedbackItem {
  id: string;
  category: FeedbackCategory;
  area: FeedbackArea;
  severity: FeedbackSeverity | null;
  title: string;
  description: string;
  status: FeedbackStatus;
  createdAt: string;
}

const RESOURCE = "feedback";

export const feedbackService = {
  keys: {
    module: () => queryKeys.module(RESOURCE),
    mine: () => queryKeys.list(RESOURCE, { scope: "mine" }),
  },
  create: (input: CreateFeedbackInput) =>
    apiClient.post<FeedbackItem>("/feedback", input),
  mine: (options?: RequestOptions) =>
    apiClient.get<{ data: FeedbackItem[] }>("/feedback/mine", options),
};
