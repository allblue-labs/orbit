"use client";

/**
 * Orbit Connect — propostas e contratação na oportunidade (CN-05).
 *
 * A empresa compõe o rascunho (itens, condições, validade), vê a
 * pré-visualização calculada pelo servidor, envia, retira e emite novas
 * versões. Depois do aceite, acompanha a contratação, vê o contato liberado
 * e converte em cliente, orçamento e OS do Orbit — sob pedido, sem duplicar
 * e sem lançamento financeiro definitivo.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarClock,
  CheckCircle2,
  FilePlus2,
  Loader2,
  Plus,
  Send,
  Trash2,
  Undo2,
  Workflow,
  XCircle,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useApiMutation, useApiQuery } from "@/hooks/api";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { ApiError } from "@/lib/api-error";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import {
  connectProposalService,
  formatBRL,
  type ConnectContract,
  type ConnectProposal,
  type PaymentMethod,
  type ProposalContent,
  type ProposalItemInput,
  type ProposalItemKind,
  type ProposalPreview,
  type ProposalStatus,
} from "@/services/connect-proposal.service";
import { connectService } from "@/services/connect.service";

const ITEM_KINDS: { value: ProposalItemKind; label: string }[] = [
  { value: "SERVICE", label: "Serviço" },
  { value: "LABOR", label: "Mão de obra" },
  { value: "MATERIAL", label: "Material" },
  { value: "VISIT", label: "Visita técnica" },
  { value: "FEE", label: "Taxa" },
];

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "PIX", label: "Pix" },
  { value: "CREDIT_CARD", label: "Cartão de crédito" },
  { value: "DEBIT_CARD", label: "Cartão de débito" },
  { value: "CASH", label: "Dinheiro" },
  { value: "BANK_SLIP", label: "Boleto" },
  { value: "BANK_TRANSFER", label: "Transferência" },
];

const STATUS_TONE: Record<ProposalStatus, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  SENT: "bg-primary/15 text-primary",
  VIEWED: "bg-primary/15 text-primary",
  SUPERSEDED: "bg-muted text-muted-foreground",
  WITHDRAWN: "bg-muted text-muted-foreground",
  EXPIRED: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  DECLINED: "bg-muted text-muted-foreground",
  ACCEPTED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
};

const DECLINE_LABEL: Record<string, string> = {
  ANOTHER_PROPOSAL_ACCEPTED: "O consumidor contratou outra proposta.",
  CONSUMER_DECLINED: "O consumidor recusou esta versão.",
};

/** ISO → valor de `<input type="datetime-local">` no fuso do navegador. */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (n: number) => `${n}`.padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromProposal(proposal: ConnectProposal): ProposalContent {
  return {
    kind: proposal.kind,
    title: proposal.title,
    summary: proposal.summary,
    items: proposal.items.map((item) => ({
      kind: item.kind,
      description: item.description,
      unit: item.unit,
      quantity: item.quantity.replace(/\.?0+$/, "") || "0",
      unitPrice: item.unitPrice,
      discount: item.discount === "0.00" ? undefined : item.discount,
    })),
    discount:
      proposal.totals.discount === "0.00" ? null : proposal.totals.discount,
    discountReason: proposal.discountReason,
    paymentTerms: proposal.paymentTerms,
    paymentMethods: proposal.paymentMethods,
    maxInstallments: proposal.maxInstallments,
    validUntil: proposal.validUntil,
    earliestStartDate: proposal.earliestStartDate,
    availabilityNote: proposal.availabilityNote,
    estimatedDuration: proposal.estimatedDuration,
    warrantyDays: proposal.warrantyDays,
    warrantyTerms: proposal.warrantyTerms,
    materialsIncluded: proposal.materialsIncluded,
    materialsNote: proposal.materialsNote,
    notes: proposal.notes,
    limitations: proposal.limitations,
  };
}

/** Vazio vira ausente: o servidor decide o que é obrigatório para enviar. */
function cleanContent(content: ProposalContent): ProposalContent {
  const blank = (value: string | null | undefined) =>
    value && value.trim() ? value.trim() : null;
  return {
    ...content,
    summary: blank(content.summary),
    discount: blank(content.discount ?? null),
    discountReason: blank(content.discountReason),
    paymentTerms: blank(content.paymentTerms),
    availabilityNote: blank(content.availabilityNote),
    estimatedDuration: blank(content.estimatedDuration),
    warrantyTerms: blank(content.warrantyTerms),
    materialsNote: blank(content.materialsNote),
    notes: blank(content.notes),
    limitations: blank(content.limitations),
    earliestStartDate: blank(content.earliestStartDate),
    validUntil: blank(content.validUntil),
    items: content.items.map((item) => ({
      ...item,
      unit: blank(item.unit) ?? undefined,
      discount: blank(item.discount) ?? undefined,
    })),
  };
}

export function ConnectProposalsPanel({
  opportunityId,
  opportunityOpen,
  canPropose,
  canConvert,
}: {
  opportunityId: string;
  opportunityOpen: boolean;
  canPropose: boolean;
  canConvert: boolean;
}) {
  const { formatDateTime } = useDateFormatters();
  const proposals = useApiQuery(
    connectProposalService.keys.proposals(opportunityId),
    (options) => connectProposalService.list(opportunityId, options),
  );
  const contracts = useApiQuery(
    connectProposalService.keys.contracts(opportunityId),
    (options) => connectProposalService.contracts(opportunityId, options),
  );
  const invalidate = [
    connectProposalService.keys.proposals(opportunityId),
    connectProposalService.keys.contracts(opportunityId),
    connectService.keys.module(),
  ];
  const create = useApiMutation(
    (fromLatest: boolean) =>
      connectProposalService.createDraft(opportunityId, { fromLatest }),
    { invalidate },
  );
  const withdraw = useApiMutation(
    (id: string) => connectProposalService.withdraw(id),
    { invalidate, notify: "Proposta retirada. O consumidor foi avisado." },
  );

  if (proposals.isLoading || contracts.isLoading)
    return (
      <div className="flex min-h-24 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  // 404 sem a oportunidade: a etapa de propostas está desligada no backend.
  if (proposals.error instanceof ApiError && proposals.error.status === 404)
    return null;
  if (proposals.error) return <MutationError error={proposals.error} />;

  const items = proposals.data?.items ?? [];
  const draft = items.find((proposal) => proposal.status === "DRAFT");
  const sent = items.filter((proposal) => proposal.status !== "DRAFT");
  const contract = contracts.data?.items[0];

  return (
    <div className="space-y-4" data-testid="connect-proposals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">Propostas</h4>
        {canPropose && opportunityOpen && !draft && !contract ? (
          <Button
            size="sm"
            onClick={() => create.mutate(sent.length > 0)}
            disabled={create.isPending}
          >
            <FilePlus2 className="mr-2 size-4" />
            {sent.length ? "Nova versão" : "Criar proposta"}
          </Button>
        ) : null}
      </div>
      {create.error ? <MutationError error={create.error} /> : null}

      {contract ? (
        <ContractCard
          contract={contract}
          canConvert={canConvert}
          canManage={canPropose}
        />
      ) : null}

      {draft && canPropose ? (
        <ProposalComposer
          key={`${draft.id}:${draft.rowVersion}`}
          proposal={draft}
          opportunityId={opportunityId}
        />
      ) : null}

      {sent.length ? (
        <ol className="space-y-3">
          {sent.map((proposal) => (
            <li
              key={proposal.id}
              className={cn(
                "rounded-lg border p-3",
                proposal.current ? "border-primary/40" : "opacity-80",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">
                    Versão {proposal.version} · {proposal.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {proposal.kind === "TECHNICAL_VISIT"
                      ? "Visita técnica"
                      : "Orçamento de serviço"}
                    {proposal.sentAt
                      ? ` · enviada ${formatDateTime(proposal.sentAt)}`
                      : ""}
                    {proposal.validUntil
                      ? ` · válida até ${formatDateTime(proposal.validUntil)}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">
                    {formatBRL(proposal.totals.total)}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-medium",
                      STATUS_TONE[proposal.status],
                    )}
                  >
                    {proposal.statusLabel}
                  </span>
                </div>
              </div>
              {proposal.adjustmentRequestedAt &&
              (proposal.status === "SENT" || proposal.status === "VIEWED") ? (
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                  O consumidor pediu ajustes pela conversa em{" "}
                  {formatDateTime(proposal.adjustmentRequestedAt)}. Responda com
                  uma nova versão.
                </p>
              ) : null}
              {proposal.declineReason ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {DECLINE_LABEL[proposal.declineReason] ??
                    "O consumidor recusou esta versão."}
                </p>
              ) : null}
              <ProposalLines proposal={proposal} />
              {canPropose &&
              (proposal.status === "SENT" || proposal.status === "VIEWED") ? (
                <div className="mt-3 flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => withdraw.mutate(proposal.id)}
                    disabled={withdraw.isPending}
                  >
                    <Undo2 className="mr-2 size-4" />
                    Retirar
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      ) : !draft ? (
        <p className="text-sm text-muted-foreground">
          Nenhuma proposta enviada. Componha itens, condições e validade; o
          Orbit calcula os totais e o consumidor recebe pelo app.
        </p>
      ) : null}
      {withdraw.error ? <MutationError error={withdraw.error} /> : null}
    </div>
  );
}

function ProposalLines({ proposal }: { proposal: ConnectProposal }) {
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-xs text-muted-foreground">
        Itens e condições
      </summary>
      <table className="mt-2 w-full text-xs">
        <tbody>
          {proposal.items.map((item) => (
            <tr key={item.position} className="border-b last:border-0">
              <td className="py-1 pr-2">{item.description}</td>
              <td className="py-1 pr-2 text-right text-muted-foreground">
                {item.quantity.replace(/\.?0+$/, "")} {item.unit} ×{" "}
                {formatBRL(item.unitPrice)}
              </td>
              <td className="py-1 text-right">{formatBRL(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Totals totals={proposal.totals} />
      <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
        {proposal.paymentTerms ? (
          <div>
            <dt className="text-muted-foreground">Pagamento</dt>
            <dd>{proposal.paymentTerms}</dd>
          </div>
        ) : null}
        {proposal.warrantyDays !== null ? (
          <div>
            <dt className="text-muted-foreground">Garantia</dt>
            <dd>{proposal.warrantyDays} dias</dd>
          </div>
        ) : null}
        {proposal.availabilityNote ? (
          <div>
            <dt className="text-muted-foreground">Disponibilidade</dt>
            <dd>{proposal.availabilityNote}</dd>
          </div>
        ) : null}
        {proposal.limitations ? (
          <div>
            <dt className="text-muted-foreground">Limitações</dt>
            <dd>{proposal.limitations}</dd>
          </div>
        ) : null}
      </dl>
    </details>
  );
}

function Totals({ totals }: { totals: ProposalPreview["totals"] }) {
  return (
    <dl className="mt-2 space-y-0.5 text-xs">
      <div className="flex justify-between">
        <dt className="text-muted-foreground">Subtotal</dt>
        <dd>{formatBRL(totals.subtotal)}</dd>
      </div>
      {totals.discount !== "0.00" ? (
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Desconto</dt>
          <dd>-{formatBRL(totals.discount)}</dd>
        </div>
      ) : null}
      {totals.feesTotal !== "0.00" ? (
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Taxas</dt>
          <dd>{formatBRL(totals.feesTotal)}</dd>
        </div>
      ) : null}
      <div className="flex justify-between text-sm font-semibold">
        <dt>Total</dt>
        <dd data-testid="proposal-total">{formatBRL(totals.total)}</dd>
      </div>
    </dl>
  );
}

function ProposalComposer({
  proposal,
  opportunityId,
}: {
  proposal: ConnectProposal;
  opportunityId: string;
}) {
  const [content, setContent] = useState<ProposalContent>(() =>
    fromProposal(proposal),
  );
  const [preview, setPreview] = useState<ProposalPreview | null>(null);
  const invalidate = [
    connectProposalService.keys.proposals(opportunityId),
    connectService.keys.module(),
  ];
  const cleaned = useMemo(() => cleanContent(content), [content]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      connectProposalService
        .preview(cleaned)
        .then((result) => !cancelled && setPreview(result))
        .catch(() => undefined);
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cleaned]);

  const save = useApiMutation(
    () =>
      connectProposalService.update(proposal.id, proposal.rowVersion, cleaned),
    { invalidate, notify: "Rascunho salvo." },
  );
  const send = useApiMutation(
    async () => {
      await connectProposalService.update(
        proposal.id,
        proposal.rowVersion,
        cleaned,
      );
      return connectProposalService.send(proposal.id);
    },
    {
      invalidate,
      notify: "Proposta enviada. O consumidor recebe o aviso no app.",
    },
  );
  const discard = useApiMutation(
    () => connectProposalService.remove(proposal.id),
    { invalidate, notify: "Rascunho descartado." },
  );

  const set = <K extends keyof ProposalContent>(
    key: K,
    value: ProposalContent[K],
  ) => setContent((current) => ({ ...current, [key]: value }));
  const setItem = (index: number, patch: Partial<ProposalItemInput>) =>
    setContent((current) => ({
      ...current,
      items: current.items.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    }));
  const issues = [...(preview?.issues ?? []), ...(preview?.sendIssues ?? [])];
  const issueFor = (field: string) =>
    issues.find((issue) => issue.field === field)?.message;
  const busy = save.isPending || send.isPending || discard.isPending;

  return (
    <section
      className="space-y-4 rounded-lg border border-dashed p-4"
      data-testid="proposal-composer"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          Rascunho · versão {proposal.version}
        </p>
        <span className="text-xs text-muted-foreground">
          Política {preview?.policyVersion ?? proposal.policyVersion} · motor{" "}
          {preview?.engineVersion ?? proposal.engineVersion}
        </span>
      </header>

      <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
        <div className="space-y-1">
          <Label htmlFor="proposal-title">Título</Label>
          <Input
            id="proposal-title"
            value={content.title}
            maxLength={120}
            onChange={(event) => set("title", event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label>Tipo</Label>
          <Select
            value={content.kind}
            onValueChange={(value) =>
              set("kind", value as ProposalContent["kind"])
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="SERVICE_QUOTE">
                Orçamento de serviço
              </SelectItem>
              <SelectItem value="TECHNICAL_VISIT">
                Proposta de visita técnica
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="proposal-summary">Resumo para o consumidor</Label>
        <Textarea
          id="proposal-summary"
          rows={2}
          maxLength={1000}
          value={content.summary ?? ""}
          onChange={(event) => set("summary", event.target.value)}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Itens</Label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              set("items", [
                ...content.items,
                {
                  kind: "SERVICE",
                  description: "",
                  unit: "UN",
                  quantity: "1",
                  unitPrice: "",
                },
              ])
            }
          >
            <Plus className="mr-1 size-4" />
            Item
          </Button>
        </div>
        {content.items.map((item, index) => (
          <div
            key={index}
            className="grid gap-2 rounded-md bg-muted/30 p-2 sm:grid-cols-[130px_1fr_70px_80px_110px_90px_auto]"
          >
            <Select
              value={item.kind}
              onValueChange={(value) =>
                setItem(index, { kind: value as ProposalItemKind })
              }
            >
              <SelectTrigger aria-label="Tipo do item">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ITEM_KINDS.map((kind) => (
                  <SelectItem key={kind.value} value={kind.value}>
                    {kind.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Descrição"
              placeholder="Descrição"
              value={item.description}
              maxLength={240}
              onChange={(event) =>
                setItem(index, { description: event.target.value })
              }
            />
            <Input
              aria-label="Unidade"
              value={item.unit ?? ""}
              maxLength={12}
              onChange={(event) => setItem(index, { unit: event.target.value })}
            />
            <Input
              aria-label="Quantidade"
              inputMode="decimal"
              value={item.quantity}
              onChange={(event) =>
                setItem(index, {
                  quantity: event.target.value.replace(",", "."),
                })
              }
            />
            <Input
              aria-label="Valor unitário (R$)"
              inputMode="decimal"
              placeholder="0.00"
              value={item.unitPrice}
              onChange={(event) =>
                setItem(index, {
                  unitPrice: event.target.value.replace(",", "."),
                })
              }
            />
            <Input
              aria-label="Desconto do item (R$)"
              inputMode="decimal"
              placeholder="Desc."
              value={item.discount ?? ""}
              onChange={(event) =>
                setItem(index, {
                  discount: event.target.value.replace(",", "."),
                })
              }
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Remover item"
              onClick={() =>
                set(
                  "items",
                  content.items.filter((_, i) => i !== index),
                )
              }
            >
              <Trash2 className="size-4" />
            </Button>
            {preview?.items[index] ? (
              <p className="text-right text-xs text-muted-foreground sm:col-span-7">
                {formatBRL(preview.items[index].total)}
              </p>
            ) : null}
          </div>
        ))}
        {issueFor("items") ? (
          <p className="text-xs text-destructive">{issueFor("items")}</p>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="proposal-discount">Desconto geral (R$)</Label>
          <Input
            id="proposal-discount"
            inputMode="decimal"
            value={content.discount ?? ""}
            onChange={(event) =>
              set("discount", event.target.value.replace(",", "."))
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-discount-reason">Motivo do desconto</Label>
          <Input
            id="proposal-discount-reason"
            maxLength={160}
            value={content.discountReason ?? ""}
            onChange={(event) => set("discountReason", event.target.value)}
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="proposal-payment">Condições de pagamento</Label>
          <Input
            id="proposal-payment"
            maxLength={500}
            value={content.paymentTerms ?? ""}
            onChange={(event) => set("paymentTerms", event.target.value)}
          />
          <div className="flex flex-wrap gap-1 pt-1">
            {PAYMENT_METHODS.map((method) => {
              const on = content.paymentMethods?.includes(method.value);
              return (
                <button
                  type="button"
                  key={method.value}
                  aria-pressed={on}
                  onClick={() =>
                    set(
                      "paymentMethods",
                      on
                        ? content.paymentMethods?.filter(
                            (value) => value !== method.value,
                          )
                        : [...(content.paymentMethods ?? []), method.value],
                    )
                  }
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-xs",
                    on
                      ? "border-primary bg-primary/10 text-primary"
                      : "text-muted-foreground",
                  )}
                >
                  {method.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-installments">Parcelas (máx.)</Label>
          <Input
            id="proposal-installments"
            type="number"
            min={1}
            max={24}
            value={content.maxInstallments ?? ""}
            onChange={(event) =>
              set(
                "maxInstallments",
                event.target.value ? Number(event.target.value) : null,
              )
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-valid">Válida até</Label>
          <Input
            id="proposal-valid"
            type="datetime-local"
            value={toLocalInput(content.validUntil)}
            onChange={(event) =>
              set(
                "validUntil",
                event.target.value
                  ? new Date(event.target.value).toISOString()
                  : null,
              )
            }
          />
          {issueFor("validUntil") ? (
            <p className="text-xs text-destructive">{issueFor("validUntil")}</p>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-start">Início a partir de</Label>
          <Input
            id="proposal-start"
            type="date"
            value={content.earliestStartDate ?? ""}
            onChange={(event) => set("earliestStartDate", event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-duration">Duração estimada</Label>
          <Input
            id="proposal-duration"
            maxLength={80}
            value={content.estimatedDuration ?? ""}
            onChange={(event) => set("estimatedDuration", event.target.value)}
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="proposal-availability">Disponibilidade</Label>
          <Input
            id="proposal-availability"
            maxLength={240}
            value={content.availabilityNote ?? ""}
            onChange={(event) => set("availabilityNote", event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-warranty">Garantia (dias)</Label>
          <Input
            id="proposal-warranty"
            type="number"
            min={0}
            value={content.warrantyDays ?? ""}
            onChange={(event) =>
              set(
                "warrantyDays",
                event.target.value ? Number(event.target.value) : null,
              )
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-warranty-terms">Termos da garantia</Label>
          <Input
            id="proposal-warranty-terms"
            maxLength={500}
            value={content.warrantyTerms ?? ""}
            onChange={(event) => set("warrantyTerms", event.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 sm:col-span-2">
          <Switch
            id="proposal-materials"
            checked={content.materialsIncluded ?? false}
            onCheckedChange={(checked) => set("materialsIncluded", checked)}
          />
          <Label htmlFor="proposal-materials">Materiais inclusos</Label>
          <Input
            aria-label="Observação sobre materiais"
            placeholder="Observação sobre materiais"
            maxLength={500}
            value={content.materialsNote ?? ""}
            onChange={(event) => set("materialsNote", event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-notes">Observações</Label>
          <Textarea
            id="proposal-notes"
            rows={2}
            maxLength={1000}
            value={content.notes ?? ""}
            onChange={(event) => set("notes", event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="proposal-limitations">Limitações</Label>
          <Textarea
            id="proposal-limitations"
            rows={2}
            maxLength={1000}
            value={content.limitations ?? ""}
            onChange={(event) => set("limitations", event.target.value)}
          />
        </div>
      </div>

      <div
        className="rounded-md bg-muted/40 p-3"
        data-testid="proposal-preview"
      >
        <p className="text-xs font-medium">
          Pré-visualização (calculada pelo Orbit)
        </p>
        {preview ? <Totals totals={preview.totals} /> : null}
        {issues.length ? (
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-amber-700 dark:text-amber-300">
            {issues.slice(0, 6).map((issue) => (
              <li key={`${issue.field}:${issue.code}`}>{issue.message}</li>
            ))}
          </ul>
        ) : preview ? (
          <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">
            Pronta para enviar.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="ghost"
          onClick={() => discard.mutate()}
          disabled={busy}
        >
          <Trash2 className="mr-2 size-4" />
          Descartar
        </Button>
        <Button variant="outline" onClick={() => save.mutate()} disabled={busy}>
          Salvar rascunho
        </Button>
        <Button
          onClick={() => send.mutate()}
          disabled={busy || !preview?.sendable}
        >
          {send.isPending ? (
            <Loader2 className="mr-2 size-4 animate-spin" />
          ) : (
            <Send className="mr-2 size-4" />
          )}
          Enviar ao consumidor
        </Button>
      </div>
      {save.error ? <MutationError error={save.error} /> : null}
      {send.error ? <MutationError error={send.error} /> : null}
      {discard.error ? <MutationError error={discard.error} /> : null}
      <p className="text-xs text-muted-foreground">
        Enviada, a versão não muda mais: ajustes viram uma nova versão e a
        anterior fica no histórico como substituída.
      </p>
    </section>
  );
}

function ContractCard({
  contract,
  canConvert,
  canManage,
}: {
  contract: ConnectContract;
  canConvert: boolean;
  canManage: boolean;
}) {
  const { formatDateTime } = useDateFormatters();
  const [scheduledFor, setScheduledFor] = useState("");
  const [withOperation, setWithOperation] = useState(true);
  const invalidate = [
    connectProposalService.keys.contracts(contract.opportunityId),
    connectProposalService.keys.proposals(contract.opportunityId),
  ];
  const stage = useApiMutation(
    (input: {
      action: "SCHEDULE" | "COMPLETE" | "CANCEL";
      scheduledFor?: string;
    }) => connectProposalService.stage(contract.id, input),
    { invalidate, notify: "Contratação atualizada. O consumidor foi avisado." },
  );
  const convert = useApiMutation(
    () =>
      connectProposalService.convert(contract.id, {
        createOperation: withOperation,
      }),
    {
      invalidate,
      notify: "Registrado no Orbit: cliente, orçamento aprovado e OS.",
    },
  );
  const address = contract.contact?.address;
  const active = contract.status === "ACTIVE";

  return (
    <section
      className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-4"
      data-testid="connect-contract"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-1 text-sm font-semibold">
            <CheckCircle2 className="size-4 text-emerald-600" />
            Contratado · versão {contract.proposalVersion}
          </p>
          <p className="text-xs text-muted-foreground">
            {contract.proposalTitle} · aceito em{" "}
            {formatDateTime(contract.acceptedAt)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold">{formatBRL(contract.total)}</p>
          <p className="text-xs text-muted-foreground">{contract.stageLabel}</p>
        </div>
      </header>

      {contract.contact ? (
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Cliente</dt>
            <dd>{contract.contact.fullName}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Contato</dt>
            <dd>
              {[contract.contact.phone, contract.contact.email]
                .filter(Boolean)
                .join(" · ")}
            </dd>
          </div>
          {address ? (
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted-foreground">
                Endereço do atendimento
              </dt>
              <dd>
                {[
                  `${address.street ?? ""}, ${address.number ?? ""}`,
                  address.complement,
                  address.district,
                  `${address.city ?? ""}/${address.state ?? ""}`,
                  address.postalCode,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">
          Os dados de contato não estão mais disponíveis.
        </p>
      )}

      {contract.scheduledFor ? (
        <p className="flex items-center gap-1 text-sm">
          <CalendarClock className="size-4 text-muted-foreground" />
          Agendado para {formatDateTime(contract.scheduledFor)}
        </p>
      ) : null}

      {canManage && active ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="contract-schedule">Agendar atendimento</Label>
            <Input
              id="contract-schedule"
              type="datetime-local"
              value={scheduledFor}
              onChange={(event) => setScheduledFor(event.target.value)}
            />
          </div>
          <Button
            variant="outline"
            disabled={!scheduledFor || stage.isPending}
            onClick={() =>
              stage.mutate({
                action: "SCHEDULE",
                scheduledFor: new Date(scheduledFor).toISOString(),
              })
            }
          >
            Agendar
          </Button>
          <Button
            variant="outline"
            disabled={stage.isPending}
            onClick={() => stage.mutate({ action: "COMPLETE" })}
          >
            Concluir
          </Button>
          <Button
            variant="ghost"
            disabled={stage.isPending}
            onClick={() => stage.mutate({ action: "CANCEL" })}
          >
            <XCircle className="mr-2 size-4" />
            Cancelar
          </Button>
        </div>
      ) : null}
      {stage.error ? <MutationError error={stage.error} /> : null}

      <div className="space-y-2 border-t pt-3">
        <p className="flex items-center gap-1 text-sm font-medium">
          <Workflow className="size-4" /> Orbit (ERP)
        </p>
        {contract.erp?.status === "DONE" ? (
          <div className="flex flex-wrap gap-3 text-sm">
            {contract.erp.customerId ? (
              <Link
                className="text-primary underline-offset-2 hover:underline"
                href={`${ROUTES.customers}/${contract.erp.customerId}`}
              >
                Cliente{contract.erp.customerReused ? " (já cadastrado)" : ""}
              </Link>
            ) : null}
            {contract.erp.quoteId ? (
              <Link
                className="text-primary underline-offset-2 hover:underline"
                href={`${ROUTES.quotes}/${contract.erp.quoteId}`}
              >
                Orçamento aprovado
              </Link>
            ) : null}
            {contract.erp.operationId ? (
              <Link
                className="text-primary underline-offset-2 hover:underline"
                href={`${ROUTES.operations}/${contract.erp.operationId}`}
              >
                Ordem de serviço
              </Link>
            ) : null}
          </div>
        ) : canConvert && active ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Switch
                id="contract-operation"
                checked={withOperation}
                onCheckedChange={setWithOperation}
              />
              <Label htmlFor="contract-operation">Criar também a OS</Label>
            </div>
            <Button
              onClick={() => convert.mutate()}
              disabled={convert.isPending}
            >
              {convert.isPending ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : null}
              Converter em cliente e orçamento
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Ainda não registrado no Orbit.
          </p>
        )}
        {convert.error ? <MutationError error={convert.error} /> : null}
        <p className="text-xs text-muted-foreground">
          A conversão reaproveita o cliente com o mesmo e-mail ou telefone e
          registra o orçamento aprovado (receita apenas prevista). Nenhuma
          cobrança ou pagamento é criado.
        </p>
      </div>

      {contract.events.length ? (
        <ol className="space-y-0.5 text-xs text-muted-foreground">
          {contract.events.map((event) => (
            <li key={event.id}>
              {formatDateTime(event.createdAt)} · {event.label}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
