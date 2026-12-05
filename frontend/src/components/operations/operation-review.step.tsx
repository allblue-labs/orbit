"use client";

import type { ReactNode } from "react";
import { useAssetsList } from "@/hooks/assets/use-assets";
import { useCustomerAddresses } from "@/hooks/customers/use-customers";
import {
  useFieldAssistants,
  useFieldTechnicians,
} from "@/hooks/workforce/use-workforce";
import { operationKindLabel, operationPriorityLabel } from "./operation-badges";
import { OperationWhatsappAction } from "./whatsapp/operation-whatsapp";
import {
  activeServiceItems,
  operationInstant,
  parseOperationAmount,
  serviceItemLineTotal,
  serviceItemsTotal,
  type OperationFormState,
} from "./operation-wizard.model";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function OperationReviewStep({
  form,
  customerLabel,
  timeZone,
  unitLabel,
  checklistNames,
}: {
  form: OperationFormState;
  customerLabel?: string;
  timeZone: string;
  unitLabel: string;
  checklistNames: readonly string[];
}) {
  const addresses = useCustomerAddresses(form.customerId || null, true);
  const assets = useAssetsList(
    { customerId: form.customerId, limit: 100 },
    { enabled: Boolean(form.customerId) },
  );
  const scope = form.businessUnitId
    ? { businessUnitId: form.businessUnitId }
    : undefined;
  const technicians = useFieldTechnicians(scope, Boolean(form.responsibleId));
  const assistants = useFieldAssistants(scope, form.auxiliaryIds.length > 0);
  const secondaryAddress = addresses.data?.find(
    (item) => item.id === form.secondaryCustomerAddressId,
  );
  const address = addresses.data?.find(
    (item) => item.id === form.customerAddressId,
  );
  const itens = activeServiceItems(form.serviceItems, form.secondaryEnabled);
  const amount = itens.length
    ? serviceItemsTotal(itens)
    : parseOperationAmount(form.manualAmount);
  const listaDe = (slot: "PRIMARY" | "SECONDARY") =>
    itens
      .filter((item) => item.slot === slot)
      .map(
        (item) =>
          `${item.quantity} × ${item.description || "Serviço"} — ${brl.format(serviceItemLineTotal(item))}`,
      )
      .join("\n") || "Nenhum";
  const date = (local: string) => {
    const instant = operationInstant(local, timeZone);
    return instant
      ? new Intl.DateTimeFormat("pt-BR", {
          dateStyle: "short",
          timeStyle: "short",
          timeZone,
        }).format(new Date(instant))
      : "Não definido";
  };
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
        <p className="flex-1">
          Confira o atendimento. Você pode voltar a qualquer etapa para ajustar
          os dados.
        </p>
        {/*
          Avisar o cliente sai daqui com os dados que estão na tela. O ícone é
          discreto de propósito: o passo principal continua sendo salvar.
        */}
        {form.customerId ? (
          <OperationWhatsappAction
            kind="scheduled"
            customerId={form.customerId}
            className="-my-2 -mr-2 shrink-0"
            context={{
              customerName: customerLabel,
              title: form.title,
              kindLabel: operationKindLabel(form.kind),
              reference: form.code || null,
              scheduledStart:
                operationInstant(form.startLocal, timeZone) ?? null,
              timeZone,
              address: address?.summary ?? null,
              technicianName:
                technicians.data?.find(
                  (person) => person.id === form.responsibleId,
                )?.name ?? null,
              assets: form.assetIds
                .map(
                  (id) =>
                    assets.data?.data.find((asset) => asset.id === id)?.name,
                )
                .filter((name): name is string => Boolean(name)),
            }}
          />
        ) : null}
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <Entry label="Cliente">
          {customerLabel || "Sem cliente vinculado"}
        </Entry>
        <Entry label="Unidade">{unitLabel}</Entry>
        <Entry
          label={
            form.secondaryEnabled ? "Endereço do serviço primário" : "Endereço"
          }
        >
          {address?.summary || "Não informado"}
        </Entry>
        <Entry label="Setor">{form.sector || "Não informado"}</Entry>
        <Entry label="Complemento">
          {address?.complement || "Não informado"}
        </Entry>
        <Entry label="Ponto de referência e acesso">
          {address?.notes || "Não informado"}
        </Entry>
        <Entry label="Título">{form.title}</Entry>
        <Entry label="Código">{form.code}</Entry>
        <Entry label={form.secondaryEnabled ? "Serviço primário" : "Tipo"}>
          {operationKindLabel(form.kind)}
        </Entry>
        {form.secondaryEnabled ? (
          <>
            <Entry label="Serviço secundário">
              {operationKindLabel(form.secondaryKind)}
            </Entry>
            <Entry label="Endereço do serviço secundário">
              {secondaryAddress?.summary ||
                "Mesmo endereço do serviço primário"}
            </Entry>
            <Entry label="Setor do serviço secundário">
              {form.secondarySector || "Não informado"}
            </Entry>
          </>
        ) : null}
        <Entry label="Prioridade">
          {operationPriorityLabel(form.priority)}
        </Entry>
        <Entry label="Início previsto">{date(form.startLocal)}</Entry>
        <Entry label="Término previsto">{date(form.endLocal)}</Entry>
        <Entry label="Técnico operacional">
          {technicians.data?.find((person) => person.id === form.responsibleId)
            ?.name || (form.responsibleId ? "Selecionado" : "Definir depois")}
        </Entry>
        <Entry label="Auxiliares">
          {form.auxiliaryIds.length
            ? form.auxiliaryIds
                .map(
                  (id) =>
                    assistants.data?.find((person) => person.id === id)?.name ||
                    "Selecionado",
                )
                .join(", ")
            : "Nenhum"}
        </Entry>
        <Entry label="Equipamentos">
          {form.assetIds.length
            ? form.assetIds
                .map(
                  (id) =>
                    assets.data?.data.find((asset) => asset.id === id)?.name ||
                    "Selecionado",
                )
                .join(", ")
            : "Nenhum selecionado"}
        </Entry>
        <Entry label="Checklists">
          {checklistNames.length
            ? checklistNames.join(", ")
            : "Nenhum selecionado"}
          {form.checklistExtras.length
            ? ` · ${form.checklistExtras.length} item(ns) adicional(is)`
            : ""}
        </Entry>
        {itens.length ? (
          <>
            <Entry
              label={
                form.secondaryEnabled
                  ? "Serviços do primário"
                  : "Serviços da OS"
              }
            >
              {listaDe("PRIMARY")}
            </Entry>
            {form.secondaryEnabled ? (
              <Entry label="Serviços do secundário">
                {listaDe("SECONDARY")}
              </Entry>
            ) : null}
          </>
        ) : null}
        <Entry label="Valor do atendimento">
          {amount !== null && Number.isFinite(amount)
            ? `${brl.format(amount)}${itens.length ? " (soma dos serviços)" : ""}`
            : "Usar o orçamento vinculado"}
        </Entry>
        <Entry label="Valor no aplicativo">
          {form.amountVisibleInField
            ? "Visível para o técnico"
            : "Não exibir ao técnico"}
        </Entry>
        {form.description ? (
          <Entry label="Descrição">{form.description}</Entry>
        ) : null}
      </dl>
    </div>
  );
}

function Entry({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm whitespace-pre-wrap">
        {children}
      </dd>
    </div>
  );
}
