"use client";

/**
 * Criação e edição de operação.
 *
 * Escreve em `POST /operations` e `PATCH /operations/:id`. O que o DTO exige
 * está aqui e nada além: unidade, código, tipo, título, descrição, prioridade,
 * janela prevista, cliente e ativo.
 *
 * ## O que não é decidido aqui
 *
 * - **Status.** Quem o define na criação é o backend, a partir da janela
 *   informada: criar com agendamento devolveu `SCHEDULED`, não `OPEN`
 *   (verificado). Depois disso só muda por `PATCH /operations/:id/status`, que
 *   valida a transição — `SCHEDULED → SCHEDULED` é recusado com mensagem. O
 *   formulário não oferece o campo.
 * - **Código.** É livre no contrato (`@MinLength(2)`), sem unicidade
 *   declarada e sem geração no servidor. O formulário sugere um formato ao
 *   criar e deixa editar; quem recusa duplicidade, se houver regra, é o
 *   backend.
 * - **Conflito de agenda.** A API consulta operações e calendários da equipe.
 *   Sobreposição ou intervalo de até 10 minutos pede confirmação antes de salvar.
 *
 * ## Referências
 *
 * Cliente e ativo reaproveitam o `ReferencePicker` da agenda, que consulta
 * `/customers` e `/assets` reais. Quando o plano não concede `crm.read` ou
 * `assets.read`, o backend responde 403 e o seletor declara a
 * indisponibilidade em vez de sumir sem explicação.
 */
import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ReferencePicker } from "@/components/scheduling/reference-picker";
import { schedulingReferencesService } from "@/services/scheduling-references.service";
import {
  useAddOperationAuxiliary,
  useApplyOperationChecklists,
  useCreateOperation,
  useChecklistTemplateSelection,
  useRemoveOperationAuxiliary,
  useReplaceOperationResponsible,
  useUpdateOperation,
} from "@/hooks/operations/use-operations";
import { zonedParts } from "@/lib/scheduling";
import { ArrowLeft, ArrowRight, Check, Plus, Trash2 } from "lucide-react";

import { useSession } from "@/providers/session-provider";
import { useActiveScope } from "@/providers/use-active-scope";
import { OperationKind, OperationPriority } from "@/types/contracts";
import {
  OPERATION_LIMITS,
  type CreateOperationInput,
  type OperationListItem,
} from "@/types/operations";
import { operationKindLabel, operationPriorityLabel } from "./operation-badges";
import { comandosDeAtribuicao } from "./operation-assignment-commands";
import {
  TECHNICIAN_REQUIRED_FOR_AUXILIARIES,
  TechnicianAssignment,
} from "./technician-assignment";
import { OperationAddressField } from "./operation-address.field";
import { OperationChecklistField } from "./operation-checklist.field";
import { OperationEquipmentField } from "./operation-equipment.field";
import { DateTimeConfirmField } from "@/components/scheduling/event-form.dialog";
import dateTimeStyles from "@/components/scheduling/event-form.module.css";
import { useScheduleConfirmation } from "@/hooks/operations/use-schedule-confirmation";

/** `Select` não aceita item de valor vazio; este é o "ninguém ainda". */

import { OperationReviewStep } from "./operation-review.step";
import {
  OPERATION_STEPS,
  activeServiceItems,
  amountToInput,
  operationStepIssues,
  operationInstant as toInstant,
  parseOperationAmount,
  quantityToInput,
  secondaryServicePayload,
  serviceItemIssues,
  serviceItemsPayload,
  type OperationFormState as FormState,
} from "./operation-wizard.model";
import { OperationServiceItemsField } from "./operation-service-items.field";

/**
 * Contexto que já se conhece antes de abrir o formulário.
 *
 * Existe para a entrada por etiqueta QR: o servidor prepara o atendimento
 * (`GET /assets/:id/service-order-preparation`) e devolve equipamento, cliente
 * e unidade. Preencher **não** é criar — o formulário abre como qualquer
 * outro, e a criação continua dependendo de alguém confirmar.
 *
 * Os rótulos acompanham os identificadores porque os seletores mostram nome, e
 * sem eles o campo apareceria preenchido com um UUID.
 */
export interface OperationPrefill {
  readonly businessUnitId?: string;
  readonly customerId?: string;
  readonly assetId?: string;
  readonly title?: string;
  readonly customerLabel?: string;
  readonly assetLabel?: string;
}

export function OperationFormDialog({
  open,
  editing,
  timeZone,
  prefill,
  onOpenChange,
}: {
  open: boolean;
  /** Operação em edição, ou `null` para criação. */
  editing: OperationListItem | null;
  timeZone: string;
  prefill?: OperationPrefill;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] flex-col overflow-hidden sm:max-w-3xl">
        {open ? (
          <OperationForm
            editing={editing}
            timeZone={timeZone}
            prefill={prefill}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function OperationForm({
  editing,
  timeZone,
  prefill,
  onClose,
}: {
  editing: OperationListItem | null;
  timeZone: string;
  prefill?: OperationPrefill;
  onClose: () => void;
}) {
  const session = useSession();
  const { businessUnitId } = useActiveScope();
  const create = useCreateOperation();
  const update = useUpdateOperation(editing?.id ?? "");
  /* Os três comandos de atribuição: o `PATCH` não troca técnicos. */
  const replaceResponsible = useReplaceOperationResponsible(editing?.id ?? "");
  const addAuxiliary = useAddOperationAuxiliary(editing?.id ?? "");
  const removeAuxiliary = useRemoveOperationAuxiliary(editing?.id ?? "");
  /* Os checklists da edição: começar os novos e retirar os escolhidos. */
  const applyChecklists = useApplyOperationChecklists(editing?.id ?? "");
  const mutation = editing ? update : create;

  /*
   * O estado dos comandos de atribuição conta junto.
   *
   * Sem isto, uma falha ao trocar o responsável não apareceria — o `PATCH` teria
   * dado certo, `mutation.error` ficaria nulo, e a tela fecharia como se a equipe
   * tivesse sido salva. O botão também precisa continuar desabilitado enquanto a
   * sequência roda.
   */
  const equipePendente =
    replaceResponsible.isPending ||
    addAuxiliary.isPending ||
    removeAuxiliary.isPending;
  const erroDeEquipe =
    replaceResponsible.error ??
    addAuxiliary.error ??
    removeAuxiliary.error ??
    applyChecklists.error;

  const [form, setForm] = useState<FormState>(() =>
    initialState(
      editing,
      businessUnitId,
      session.businessUnits,
      timeZone,
      prefill,
    ),
  );
  const [labels, setLabels] = useState<{ customer?: string; asset?: string }>(
    () => ({
      customer:
        editing?.customer?.tradeName ??
        editing?.customer?.legalName ??
        prefill?.customerLabel,
      asset: editing?.assets?.[0]?.name ?? prefill?.assetLabel,
    }),
  );

  const edit = (patch: Partial<FormState>) =>
    setForm((current) => ({ ...current, ...patch }));

  /**
   * Aplica a mudança de equipe pelos comandos de atribuição.
   *
   * Em série, e não em paralelo: a troca de responsável retira o escolhido dos
   * auxiliares no servidor, e as chamadas seguintes precisam ver esse estado. Em
   * paralelo, remover um auxiliar e promovê-lo disputariam a mesma linha.
   *
   * Erros não são silenciados — `useApiMutation` os publica, e o diálogo já mostra o
   * erro da mutação. O que não acontece é fechar a tela com a equipe pela metade: o
   * `await` garante que o fechamento venha depois da última chamada.
   */
  const aplicarEquipe = async (current: OperationListItem) => {
    const comandos = comandosDeAtribuicao(
      {
        responsavel: current.responsibleFieldTechnicianId ?? "",
        auxiliares: (current.auxiliaryTechnicians ?? []).map(
          (item) => item.userId,
        ),
      },
      { responsavel: form.responsibleId, auxiliares: form.auxiliaryIds },
    );

    for (const comando of comandos) {
      if (comando.tipo === "responsavel") {
        await replaceResponsible.mutateAsync(comando.userId);
      } else if (comando.tipo === "adicionar-auxiliar") {
        await addAuxiliary.mutateAsync(comando.userId);
      } else {
        await removeAuxiliary.mutateAsync(comando.userId);
      }
    }
  };

  const [step, setStep] = useState(0);
  const reducedMotion = useReducedMotion();
  /*
   * A criação aceita checklists quando o papel permite executá-los. A
   * capability `checklists.execute` não é requisito desse endpoint; mantê-la
   * aqui escondia o seletor em fluxos válidos de atendimento avulso e por
   * cliente.
   */
  const canSelectChecklists =
    session.hasPermission("checklists.read") &&
    session.hasPermission("checklists.execute");
  const templateQuery = useChecklistTemplateSelection(canSelectChecklists);
  const templates = templateQuery.data ?? [];
  /*
   * Um checklist por serviço. Os modelos gerais vêm marcados no primário ao
   * criar; na edição, a seleção é só do que entra agora — o que a OS já tem
   * aparece à parte, com a opção de retirar.
   */
  const [checklistSelection, setChecklistSelection] = useState<string[] | null>(
    null,
  );
  const [secondaryChecklistIds, setSecondaryChecklistIds] = useState<string[]>(
    [],
  );
  const [removedChecklistIds, setRemovedChecklistIds] = useState<string[]>([]);
  const selectedChecklistIds = !canSelectChecklists
    ? []
    : (checklistSelection ??
      (editing
        ? []
        : templates
            .filter((template) => template.isGeneral)
            .map((template) => template.id)));
  const selectedSecondaryIds =
    canSelectChecklists && form.secondaryEnabled ? secondaryChecklistIds : [];
  const selectChecklists = (ids: string[]) => {
    setChecklistSelection(ids);
    if (!ids.length) edit({ checklistExtras: [] });
  };
  const selectSecondaryChecklists = (ids: string[]) => {
    setSecondaryChecklistIds(ids);
    if (!ids.length) edit({ secondaryChecklistExtras: [] });
  };
  const existingChecklists = (slot: "PRIMARY" | "SECONDARY") =>
    (editing?.checklistExecutions ?? [])
      .filter(
        (checklist) =>
          checklist.status !== "CANCELLED" &&
          (checklist.serviceSlot ?? "PRIMARY") === slot &&
          !removedChecklistIds.includes(checklist.id),
      )
      .map((checklist) => ({
        id: checklist.id,
        name:
          checklist.templateName ??
          templates.find((template) => template.id === checklist.templateId)
            ?.name ??
          "Checklist",
        status: checklist.status,
        progress: checklist.progress,
      }));
  const todosSelecionados = [...selectedChecklistIds, ...selectedSecondaryIds];
  const checklistIssues =
    todosSelecionados.length > 20
      ? ["Selecione até 20 checklists para este atendimento."]
      : !templateQuery.isPending &&
          todosSelecionados.some(
            (id) => !templates.some((template) => template.id === id),
          )
        ? [
            "Remova os checklists indisponíveis e escolha os modelos atuais do catálogo.",
          ]
        : [];
  /** O corpo de cada checklist novo: extras no primeiro de cada serviço. */
  const novosChecklists = () => [
    ...selectedChecklistIds.map((templateId, index) => ({
      templateId,
      serviceSlot: "PRIMARY" as const,
      additionalItems: index === 0 ? form.checklistExtras : [],
    })),
    ...selectedSecondaryIds.map((templateId, index) => ({
      templateId,
      serviceSlot: "SECONDARY" as const,
      additionalItems: index === 0 ? form.secondaryChecklistExtras : [],
    })),
  ];
  const needsTechnician =
    !form.responsibleId &&
    form.auxiliaryIds.some(
      (id) =>
        !editing?.auxiliaryTechnicians?.some((item) => item.userId === id),
    );
  /* Os itens do secundário só contam enquanto ele existe; com itens, o valor
     manual sai de cena e não é validado. */
  const itensAtivos = activeServiceItems(
    form.serviceItems,
    form.secondaryEnabled,
  );
  const comItens = itensAtivos.length > 0;
  const camposValidados = comItens ? { ...form, manualAmount: "" } : form;
  const itemIssues = serviceItemIssues(itensAtivos);
  const issues = [
    ...(needsTechnician && (editing || step >= 2)
      ? [TECHNICIAN_REQUIRED_FOR_AUXILIARIES]
      : []),
    ...operationStepIssues(editing ? 4 : step, camposValidados, timeZone),
    ...(editing || step >= 3 ? itemIssues : []),
    ...(step >= 3 ? checklistIssues : []),
  ];
  const valid =
    !needsTechnician &&
    operationStepIssues(4, camposValidados, timeZone).length === 0 &&
    itemIssues.length === 0 &&
    checklistIssues.length === 0;
  const schedule = useScheduleConfirmation();
  const pending =
    mutation.isPending ||
    equipePendente ||
    applyChecklists.isPending ||
    schedule.checking;
  const checklistLoading =
    !editing &&
    canSelectChecklists &&
    (templateQuery.isPending || Boolean(templateQuery.error));

  const performSubmit = () => {
    if (!valid || pending || (!editing && (step !== 4 || checklistLoading)))
      return;
    if (editing) {
      /*
       * Salvar a edição é duas coisas, nesta ordem.
       *
       * Os campos do atendimento vão no `PATCH`; a mudança de equipe vai pelos
       * comandos de atribuição, que o `PATCH` recusa de propósito. A equipe é aplicada
       * **depois** porque o comando devolve o atendimento já atualizado — e porque um
       * erro nele não deve desfazer o que o `PATCH` gravou, que é informação boa.
       */
      update.mutate(buildPayload(form, timeZone, "editar", itensAtivos), {
        onSuccess: (current) => {
          const checklists = novosChecklists();
          const retirar = removedChecklistIds.filter((id) =>
            current.checklistExecutions?.some(
              (checklist) =>
                checklist.id === id && checklist.status === "IN_PROGRESS",
            ),
          );
          void aplicarEquipe(current)
            .then(() =>
              checklists.length || retirar.length
                ? applyChecklists.mutateAsync({
                    start: checklists,
                    cancel: retirar,
                  })
                : undefined,
            )
            .then(onClose)
            .catch(() => {
              /* O erro aparece em erroDeEquipe. */
            });
        },
      });
      return;
    }

    create.mutate(
      {
        ...buildPayload(form, timeZone, "criar", itensAtivos),
        checklists: novosChecklists(),
      },
      { onSuccess: onClose },
    );
  };

  const submit = () => {
    if (!valid || pending || (!editing && (step !== 4 || checklistLoading)))
      return;
    void schedule.checkAndRun(
      {
        userIds: [
          form.responsibleId || editing?.responsibleFieldTechnicianId,
          ...form.auxiliaryIds,
        ].filter((id): id is string => Boolean(id)),
        scheduledStart: toInstant(form.startLocal, timeZone),
        scheduledEnd: toInstant(form.endLocal, timeZone),
        excludeOperationId: editing?.id,
      },
      performSubmit,
    );
  };

  const groups = [
    <div key="local" className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <ReferencePicker
          id="operation-customer"
          label="Cliente"
          placeholder="Sem cliente"
          value={form.customerId || undefined}
          selectedLabel={labels.customer}
          queryKey={schedulingReferencesService.keys.customers}
          fetcher={(search, options) =>
            schedulingReferencesService.customers(search, options)
          }
          toOption={(customer) => ({
            id: customer.id,
            label: customer.tradeName ?? customer.legalName,
          })}
          onChange={(customerId, label) => {
            edit({
              customerId: customerId ?? "",
              customerAddressId: "",
              secondaryCustomerAddressId: "",
              assetIds: [],
            });
            setLabels((current) => ({ ...current, customer: label }));
          }}
        />
      </div>

      <div className="sm:col-span-2">
        <OperationAddressField
          customerId={form.customerId}
          value={form.customerAddressId}
          onChange={(customerAddressId) => edit({ customerAddressId })}
          label={
            form.secondaryEnabled
              ? "Endereço do serviço primário"
              : "Endereço do atendimento"
          }
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="operation-sector">Setor</Label>
        <Input
          id="operation-sector"
          value={form.sector}
          onChange={(event) => edit({ sector: event.target.value })}
          placeholder="Auditório, Sala 2, Cozinha…"
          maxLength={120}
        />
        <p className="text-xs text-muted-foreground">
          Opcional — o ponto exato dentro do endereço.
        </p>
      </div>
    </div>,
    <div key="service" className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="operation-title" required>
          Título
        </Label>
        <Input
          id="operation-title"
          value={form.title}
          maxLength={OPERATION_LIMITS.titleMaxLength}
          onChange={(event) => edit({ title: event.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="operation-code" required>
          Código
        </Label>
        <Input
          id="operation-code"
          value={form.code}
          maxLength={OPERATION_LIMITS.codeMaxLength}
          onChange={(event) => edit({ code: event.target.value })}
          className="font-mono text-sm"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="operation-kind" required>
          {form.secondaryEnabled ? "Serviço primário" : "Tipo"}
        </Label>
        <Select
          value={form.kind}
          onValueChange={(value) => edit({ kind: value })}
        >
          <SelectTrigger id="operation-kind">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.values(OperationKind).map((kind) => (
              <SelectItem key={kind} value={kind}>
                {operationKindLabel(kind)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <SecondaryServiceFields form={form} edit={edit} />

      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="operation-description">Descrição</Label>
        <Textarea
          id="operation-description"
          rows={3}
          value={form.description}
          onChange={(event) => edit({ description: event.target.value })}
        />
      </div>
      <div className="sm:col-span-2">
        <OperationEquipmentField
          customerId={form.customerId}
          selectedIds={form.assetIds}
          onChange={(assetIds) => edit({ assetIds: [...assetIds] })}
        />
      </div>
    </div>,
    <div key="schedule" className="grid gap-4 sm:grid-cols-2">
      {session.businessUnits.length > 1 || !form.businessUnitId ? (
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="operation-unit" required>
            Unidade responsável
          </Label>
          <Select
            value={form.businessUnitId}
            onValueChange={(value) =>
              edit({
                businessUnitId: value,
                responsibleId: "",
                auxiliaryIds: [],
              })
            }
            disabled={Boolean(editing)}
          >
            <SelectTrigger id="operation-unit">
              <SelectValue placeholder="Selecione a unidade" />
            </SelectTrigger>
            <SelectContent>
              {session.businessUnits.map((unit) => (
                <SelectItem key={unit.id} value={unit.id}>
                  {unit.tradeName ?? unit.legalName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="space-y-2">
        <Label htmlFor="operation-start" required={Boolean(form.endLocal)}>
          Início previsto
        </Label>
        <DateTimeConfirmField
          timeSelectClassName={dateTimeStyles.timeSelect}
          id="operation-start"
          aria-required={form.endLocal ? "true" : "false"}
          value={form.startLocal}
          timeZone={timeZone}
          onChange={(startLocal) => edit({ startLocal })}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="operation-end">Término previsto</Label>
        <DateTimeConfirmField
          timeSelectClassName={dateTimeStyles.timeSelect}
          id="operation-end"
          value={form.endLocal}
          timeZone={timeZone}
          onChange={(endLocal) => edit({ endLocal })}
        />
        <p className="text-xs text-muted-foreground">
          Opcional. Horários no fuso {timeZone}.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="operation-priority">Prioridade</Label>
        <Select
          value={form.priority}
          onValueChange={(value) => edit({ priority: value })}
        >
          <SelectTrigger id="operation-priority">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.values(OperationPriority).map((priority) => (
              <SelectItem key={priority} value={priority}>
                {operationPriorityLabel(priority)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="sm:col-span-2">
        <TechnicianAssignment
          businessUnitId={form.businessUnitId}
          currentAssignment={editing ?? undefined}
          responsibleId={form.responsibleId}
          auxiliaryIds={form.auxiliaryIds}
          onChange={(patch) => edit(patch)}
        />
      </div>
    </div>,
    <div key="values" className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <OperationServiceItemsField
          items={itensAtivos}
          onChange={(serviceItems) => edit({ serviceItems })}
          businessUnitId={form.businessUnitId}
          primaryKind={form.kind}
          secondaryKind={form.secondaryEnabled ? form.secondaryKind : undefined}
        />
      </div>
      {comItens ? null : (
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="operation-amount">Valor manual (R$)</Label>
          <Input
            id="operation-amount"
            inputMode="decimal"
            value={form.manualAmount}
            placeholder="0,00"
            onChange={(event) => edit({ manualAmount: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            Opcional, quando a OS não tem serviços listados. O valor manual tem
            prioridade sobre o orçamento vinculado. Deixe vazio para usar o
            orçamento; zero indica atendimento sem cobrança.
          </p>
        </div>
      )}
      <div className="sm:col-span-2">
        <div className="flex items-start gap-3 rounded-lg border border-border p-3">
          <Checkbox
            id="operation-amount-visible"
            checked={form.amountVisibleInField}
            onCheckedChange={(checked) =>
              edit({ amountVisibleInField: checked === true })
            }
          />
          <div className="space-y-1">
            <Label
              htmlFor="operation-amount-visible"
              className="cursor-pointer"
            >
              Mostrar o valor ao técnico em campo
            </Label>
            <p className="text-xs text-muted-foreground">
              {comItens
                ? "Exibe a soma dos serviços da OS."
                : "Exibe o valor manual ou, se estiver vazio, o total do orçamento vinculado."}
            </p>
          </div>
        </div>
      </div>

      {canSelectChecklists ? (
        <div className="space-y-4 sm:col-span-2">
          <OperationChecklistField
            title={
              form.secondaryEnabled
                ? `Checklist do serviço primário — ${operationKindLabel(form.kind)}`
                : "Checklists do atendimento"
            }
            hint={
              form.secondaryEnabled
                ? "Opcional. O que o técnico confere no serviço primário."
                : undefined
            }
            idPrefix="operation-checklist"
            templates={templates}
            selectedIds={selectedChecklistIds}
            onChangeSelected={selectChecklists}
            existing={existingChecklists("PRIMARY")}
            onRemoveExisting={(id) =>
              setRemovedChecklistIds((atual) => [...atual, id])
            }
            isPending={templateQuery.isPending}
            error={templateQuery.error}
            onRetry={() => void templateQuery.refetch()}
            extras={form.checklistExtras}
            onChangeExtras={(items) => edit({ checklistExtras: [...items] })}
          />
          {form.secondaryEnabled ? (
            <OperationChecklistField
              title={`Checklist do serviço secundário — ${operationKindLabel(form.secondaryKind)}`}
              hint="Opcional. Sem checklist, o serviço secundário segue sem roteiro de conferência."
              idPrefix="operation-secondary-checklist"
              templates={templates}
              selectedIds={selectedSecondaryIds}
              onChangeSelected={selectSecondaryChecklists}
              existing={existingChecklists("SECONDARY")}
              onRemoveExisting={(id) =>
                setRemovedChecklistIds((atual) => [...atual, id])
              }
              isPending={templateQuery.isPending}
              error={templateQuery.error}
              onRetry={() => void templateQuery.refetch()}
              extras={form.secondaryChecklistExtras}
              onChangeExtras={(items) =>
                edit({ secondaryChecklistExtras: [...items] })
              }
            />
          ) : null}
        </div>
      ) : null}
    </div>,
  ];

  return (
    <>
      {schedule.confirmation}
      <DialogHeader className="shrink-0 pr-6">
        <DialogTitle>
          {editing ? `Editar ${editing.code}` : "Nova operação"}
        </DialogTitle>
        <DialogDescription>
          {editing
            ? `Atualize os dados do atendimento. Horários no fuso ${timeZone}.`
            : "Prepare o atendimento por etapas e confirme os dados ao final."}
        </DialogDescription>
      </DialogHeader>
      {!editing ? (
        <nav aria-label="Etapas da operação" className="shrink-0">
          <ol className="flex gap-1.5">
            {OPERATION_STEPS.map((item, index) => (
              <li key={item.title} className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-label={`${index + 1}. ${item.title}`}
                  aria-current={step === index ? "step" : undefined}
                  disabled={index >= step || pending}
                  onClick={() => setStep(index)}
                  className="w-full rounded-lg text-left disabled:cursor-default"
                >
                  <span
                    className={`mb-2 block h-1 rounded-full ${index <= step ? "bg-primary" : "bg-muted"}`}
                  />
                  <span
                    className={`hidden text-xs sm:block ${step === index ? "font-semibold text-foreground" : "text-muted-foreground"}`}
                  >
                    {item.title}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-4" aria-live="polite">
            <p className="text-xs font-medium text-primary">
              Etapa {step + 1} de {OPERATION_STEPS.length}
            </p>
            <h2 className="mt-1 text-lg font-semibold">
              {OPERATION_STEPS[step].title}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {OPERATION_STEPS[step].description}
            </p>
          </div>
        </nav>
      ) : null}
      <div
        key={editing ? "editing" : step}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 pr-1"
        aria-busy={pending}
      >
        {editing ? (
          <div className="space-y-6">
            {groups.map((group, index) => (
              <section
                key={group.key}
                className="space-y-4 border-b pb-5 last:border-0"
              >
                <h2 className="font-semibold">
                  {OPERATION_STEPS[index].title}
                </h2>
                {group}
              </section>
            ))}
          </div>
        ) : (
          <motion.div
            key={step}
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
          >
            {step < 4 ? (
              groups[step]
            ) : (
              <OperationReviewStep
                form={form}
                customerLabel={labels.customer}
                timeZone={timeZone}
                unitLabel={
                  session.businessUnits.find(
                    (unit) => unit.id === form.businessUnitId,
                  )?.tradeName ??
                  session.businessUnits.find(
                    (unit) => unit.id === form.businessUnitId,
                  )?.legalName ??
                  "Unidade selecionada"
                }
                checklistNames={todosSelecionados.map((id, index) => {
                  const nome =
                    templates.find((template) => template.id === id)?.name ??
                    "Checklist indisponível";
                  return form.secondaryEnabled
                    ? `${nome} (${index < selectedChecklistIds.length ? "primário" : "secundário"})`
                    : nome;
                })}
              />
            )}
          </motion.div>
        )}
      </div>
      <div className="shrink-0 space-y-3 border-t pt-3">
        {issues.length ? (
          <p role="status" className="text-xs text-muted-foreground">
            {issues[0]}
          </p>
        ) : null}
        <MutationError error={mutation.error ?? erroDeEquipe} />
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <div className="flex justify-end gap-2">
            {!editing && step > 0 ? (
              <Button
                variant="outline"
                onClick={() => setStep(step - 1)}
                disabled={pending}
              >
                <ArrowLeft className="size-4" aria-hidden />
                Voltar
              </Button>
            ) : null}
            {!editing && step < 4 ? (
              <Button
                onClick={() => setStep(step + 1)}
                disabled={issues.length > 0 || (step === 3 && checklistLoading)}
              >
                Continuar
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            ) : (
              <Button
                onClick={submit}
                disabled={!valid || pending || checklistLoading}
              >
                {pending ? (
                  "Salvando…"
                ) : editing ? (
                  "Salvar alterações"
                ) : (
                  <>
                    <Check className="size-4" aria-hidden />
                    Criar operação
                  </>
                )}
              </Button>
            )}
          </div>
        </DialogFooter>
      </div>
    </>
  );
}

/**
 * Código sugerido: prefixo, o dia e um sufixo aleatório.
 *
 * O sufixo era `getTime() % 1000` — o milissegundo dentro do segundo. São mil
 * valores por dia, e o aniversário cobra cedo: por volta da vigésima terceira
 * ordem do dia a chance de repetir passa de 20%, e o servidor responde 409
 * "conflito nos dados" sem dizer qual campo mudar. Seis dígitos sorteados
 * empurram isso para além de mil ordens por dia.
 *
 * Continua sendo uma **sugestão**: o campo é editável, e quem numera por
 * contrato próprio sobrescreve.
 */
function suggestedCode(): string {
  const stamp = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const [sorteado] = crypto.getRandomValues(new Uint32Array(1));
  const suffix = String(sorteado % 1_000_000).padStart(6, "0");
  return `OS-${stamp}-${suffix}`;
}

function toLocalInput(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const parts = zonedParts(new Date(iso), timeZone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

function initialState(
  editing: OperationListItem | null,
  activeUnitId: string | null,
  units: readonly { id: string; isPrimary: boolean }[],
  timeZone: string,
  prefill?: OperationPrefill,
): FormState {
  if (editing) {
    return {
      businessUnitId: editing.businessUnitId,
      code: editing.code,
      kind: editing.kind,
      title: editing.title,
      description: editing.description ?? "",
      priority: editing.priority,
      startLocal: toLocalInput(editing.scheduledStart, timeZone),
      endLocal: toLocalInput(editing.scheduledEnd, timeZone),
      manualAmount: editing.manualAmount?.replace(".", ",") ?? "",
      serviceItems: (editing.serviceItems ?? []).map((item) => ({
        key: item.id,
        slot: item.slot,
        catalogItemId: item.catalogItemId ?? undefined,
        description: item.description,
        unit: item.unit,
        quantity: quantityToInput(item.quantity),
        unitPrice: amountToInput(item.unitPrice),
      })),
      checklistExtras: [],
      secondaryChecklistExtras: [],
      responsibleId: editing.responsibleFieldTechnicianId ?? "",
      /// A atribuição carrega `userId`; o `user` aninhado é só para exibir.
      auxiliaryIds: (editing.auxiliaryTechnicians ?? []).map(
        (item) => item.userId,
      ),
      customerId: editing.customerId ?? "",
      assetIds: (editing.assets ?? []).map((equipamento) => equipamento.id),
      customerAddressId: editing.customerAddressId ?? "",
      sector: editing.sector ?? "",
      secondaryEnabled: Boolean(editing.secondaryService),
      secondaryKind:
        editing.secondaryService?.kind ?? OperationKind.INSTALLATION,
      secondaryCustomerAddressId:
        editing.secondaryService?.customerAddressId ?? "",
      /* Secundário sem endereço próprio é feito no endereço do primário. */
      secondarySameAddress: !editing.secondaryService?.customerAddressId,
      secondarySector: editing.secondaryService?.sector ?? "",
      amountVisibleInField: editing.amountVisibleInField ?? false,
    };
  }

  const fallbackUnit =
    activeUnitId ??
    units.find((unit) => unit.isPrimary)?.id ??
    units[0]?.id ??
    "";

  return {
    businessUnitId: prefill?.businessUnitId || fallbackUnit,
    code: suggestedCode(),
    kind: OperationKind.MAINTENANCE,
    title: prefill?.title ?? "",
    description: "",
    priority: OperationPriority.NORMAL,
    /**
     * Data em branco de propósito.
     *
     * A preparação sabe **o que** será atendido, não **quando**. Sugerir
     * "agora" faria a etiqueta parecer um comando de início — exatamente o que
     * o domínio recusa.
     */
    startLocal: "",
    endLocal: "",
    manualAmount: "",
    serviceItems: [],
    responsibleId: "",
    auxiliaryIds: [],
    checklistExtras: [],
    secondaryChecklistExtras: [],
    customerId: prefill?.customerId ?? "",
    assetIds: prefill?.assetId ? [prefill.assetId] : [],
    customerAddressId: "",
    sector: "",
    secondaryEnabled: false,
    secondaryKind: OperationKind.INSTALLATION,
    secondaryCustomerAddressId: "",
    secondarySameAddress: true,
    secondarySector: "",
    /* Desmarcado ao criar: liberar o valor combinado com o cliente é um ato
       consciente, não o que acontece quando ninguém olha o campo. */
    amountVisibleInField: false,
  };
}

/**
 * O corpo da requisição.
 *
 * ## A atribuição só viaja na criação
 *
 * `POST /operations` aceita responsável e auxiliares; `PATCH /operations/:id`
 * **recusa** — e o 400 era literal: "use os comandos explícitos para trocar os
 * técnicos do atendimento". O motivo é bom: trocar o responsável retira o escolhido
 * dos auxiliares, atualiza as alocações do evento na agenda, grava histórico e
 * registra participação. Um `PATCH` silencioso mudaria a coluna e deixaria o resto.
 *
 * Então na edição os dois campos ficam fora do corpo, e a mudança de equipe vai
 * pelas portas dela — ver `operation-assignment-commands`.
 */
function buildPayload(
  form: FormState,
  timeZone: string,
  modo: "criar" | "editar",
  itens: FormState["serviceItems"],
): CreateOperationInput {
  /* Com itens, o valor é a soma — o servidor grava; o manual não vai.
     Editando, a lista vai sempre: ela substitui a atual, e `[]` tira todos. */
  const servicos =
    itens.length > 0 || modo === "editar"
      ? { serviceItems: serviceItemsPayload(itens) }
      : {};
  return {
    ...servicos,
    businessUnitId: form.businessUnitId,
    code: form.code.trim(),
    kind: form.kind as CreateOperationInput["kind"],
    title: form.title.trim(),
    description: form.description.trim() || undefined,
    priority: form.priority as CreateOperationInput["priority"],
    scheduledStart:
      toInstant(form.startLocal, timeZone) ??
      (modo === "editar" ? null : undefined),
    scheduledEnd:
      toInstant(form.endLocal, timeZone) ??
      (modo === "editar" ? null : undefined),
    manualAmount: itens.length
      ? undefined
      : parseOperationAmount(form.manualAmount),
    ...(modo === "criar"
      ? {
          responsibleFieldTechnicianId: form.responsibleId || undefined,
          auxiliaryTechnicianIds:
            form.auxiliaryIds.length > 0 ? form.auxiliaryIds : undefined,
        }
      : {}),
    customerId: form.customerId || undefined,
    assetIds: form.assetIds.length > 0 ? form.assetIds : undefined,
    customerAddressId: form.customerAddressId || undefined,
    sector: form.sector.trim() || undefined,
    ...secondaryServicePayload(form, modo),
    amountVisibleInField: form.amountVisibleInField,
  };
}

/**
 * "+ Adicionar serviço secundário": tipo, endereço e setor do segundo
 * serviço da mesma OS — "Desinstalação" num lugar, "Instalação" em outro.
 */
function SecondaryServiceFields({
  form,
  edit,
}: {
  form: FormState;
  edit: (patch: Partial<FormState>) => void;
}) {
  if (!form.secondaryEnabled)
    return (
      <div className="sm:col-span-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => edit({ secondaryEnabled: true })}
        >
          <Plus className="mr-1 h-4 w-4" />
          Adicionar serviço secundário
        </Button>
        <p className="mt-1 text-xs text-muted-foreground">
          Opcional — um segundo serviço na mesma OS, com o endereço dele.
        </p>
      </div>
    );

  return (
    <fieldset className="space-y-4 rounded-xl border bg-muted/30 p-4 sm:col-span-2">
      <div className="flex items-center justify-between">
        <legend className="text-sm font-medium">Serviço secundário</legend>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            edit({
              secondaryEnabled: false,
              secondaryCustomerAddressId: "",
              secondarySameAddress: true,
              secondarySector: "",
              /* Os serviços do secundário saem com ele. */
              serviceItems: form.serviceItems.filter(
                (item) => item.slot === "PRIMARY",
              ),
            })
          }
        >
          <Trash2 className="mr-1 h-4 w-4" />
          Remover
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="operation-secondary-kind" required>
            Tipo
          </Label>
          <Select
            value={form.secondaryKind}
            onValueChange={(value) => edit({ secondaryKind: value })}
          >
            <SelectTrigger id="operation-secondary-kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.values(OperationKind).map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {operationKindLabel(kind)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="operation-secondary-sector">Setor</Label>
          <Input
            id="operation-secondary-sector"
            value={form.secondarySector}
            onChange={(event) => edit({ secondarySector: event.target.value })}
            placeholder="Auditório, Sala 2, Cozinha…"
            maxLength={120}
          />
        </div>
        <div className="space-y-3 sm:col-span-2">
          {/* O caso comum é o mesmo lugar: ligado por padrão, sem formulário. */}
          <label className="flex items-start gap-3 rounded-lg border bg-background px-3 py-2.5">
            <Checkbox
              id="operation-secondary-same-address"
              className="mt-0.5"
              checked={form.secondarySameAddress}
              onCheckedChange={(checked) =>
                edit({
                  secondarySameAddress: checked === true,
                  ...(checked === true
                    ? { secondaryCustomerAddressId: "" }
                    : {}),
                })
              }
            />
            <span className="space-y-0.5">
              <span className="block text-sm font-medium">
                Considerar o endereço do primeiro serviço
              </span>
              <span className="block text-xs text-muted-foreground">
                {form.secondarySameAddress
                  ? "O serviço secundário é feito no mesmo endereço do primário."
                  : "Escolha abaixo onde o serviço secundário é feito."}
              </span>
            </span>
          </label>
          {form.secondarySameAddress ? null : (
            <OperationAddressField
              id="operation-secondary-address"
              label="Endereço do serviço secundário"
              customerId={form.customerId}
              value={form.secondaryCustomerAddressId}
              onChange={(secondaryCustomerAddressId) =>
                edit({ secondaryCustomerAddressId })
              }
            />
          )}
        </div>
      </div>
    </fieldset>
  );
}
