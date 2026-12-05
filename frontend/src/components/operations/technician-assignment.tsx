"use client";

import {
  useFieldAssistants,
  useFieldTechnicians,
} from "@/hooks/workforce/use-workforce";
import { PROFESSIONAL_ROLES } from "@/registry";
import { Label } from "@/components/ui/label";
import { X } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { OperationListItem } from "@/types/operations";

const SEM_RESPONSAVEL = "__none__";
export const TECHNICIAN_REQUIRED_FOR_AUXILIARIES =
  "Selecione um técnico operacional antes de salvar os auxiliares.";

export function TechnicianAssignment({
  businessUnitId,
  currentAssignment,
  responsibleId,
  auxiliaryIds,
  onChange,
}: {
  businessUnitId: string;
  currentAssignment?: Pick<
    OperationListItem,
    "responsibleFieldTechnician" | "auxiliaryTechnicians"
  >;
  responsibleId: string;
  auxiliaryIds: string[];
  onChange: (patch: {
    responsibleId?: string;
    auxiliaryIds?: string[];
  }) => void;
}) {
  const scope = businessUnitId ? { businessUnitId } : undefined;
  const technicians = useFieldTechnicians(scope, Boolean(scope));
  const assistants = useFieldAssistants(scope, Boolean(scope));
  const candidates = technicians.data ?? [];
  const assistantCandidates = assistants.data ?? [];
  const assignedResponsible = currentAssignment?.responsibleFieldTechnician;
  const selectedTechnician = candidates.find(({ id }) => id === responsibleId);
  const assistantName = (id: string) =>
    assistantCandidates.find((person) => person.id === id)?.name ??
    currentAssignment?.auxiliaryTechnicians?.find((item) => item.userId === id)
      ?.user.displayName ??
    "Auxiliar selecionado";
  const availableAssistants = assistantCandidates.filter(
    ({ id }) => id !== responsibleId && !auxiliaryIds.includes(id),
  );

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="operation-responsible">
          {PROFESSIONAL_ROLES.FIELD_TECHNICIAN.label}
        </Label>
        <Select
          value={responsibleId || SEM_RESPONSAVEL}
          onValueChange={(value) =>
            onChange({
              responsibleId: value === SEM_RESPONSAVEL ? "" : value,
              auxiliaryIds: auxiliaryIds.filter((id) => id !== value),
            })
          }
        >
          <SelectTrigger id="operation-responsible">
            <SelectValue>
              {responsibleId
                ? (selectedTechnician?.name ??
                  (assignedResponsible?.id === responsibleId
                    ? assignedResponsible.displayName
                    : "Técnico selecionado"))
                : "Definir depois"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {!assignedResponsible && (
              <SelectItem value={SEM_RESPONSAVEL}>Definir depois</SelectItem>
            )}
            {candidates.map((person) => (
              <SelectItem key={person.id} value={person.id}>
                {person.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {!scope
            ? "Escolha a unidade de negócio para consultar os técnicos."
            : technicians.isPending
              ? "Carregando técnicos operacionais…"
              : technicians.isError
                ? "Não foi possível consultar os técnicos operacionais."
                : candidates.length === 0
                  ? "Nenhum técnico operacional com perfil ativo nesta unidade."
                  : "Executa o atendimento no aplicativo de campo."}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="operation-auxiliary">Auxiliares</Label>
        <Select
          value=""
          onValueChange={(value) =>
            onChange({ auxiliaryIds: [...auxiliaryIds, value] })
          }
          disabled={availableAssistants.length === 0}
        >
          <SelectTrigger id="operation-auxiliary">
            <SelectValue placeholder="Adicionar auxiliar" />
          </SelectTrigger>
          <SelectContent>
            {availableAssistants.map((person) => (
              <SelectItem key={person.id} value={person.id}>
                {person.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {auxiliaryIds.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {auxiliaryIds.map((id) => (
              <li key={id}>
                <span className="inline-flex items-center gap-1 rounded-md bg-surface-strong px-2 py-0.5 text-xs">
                  {assistantName(id)}
                  <button
                    type="button"
                    aria-label={`Remover ${assistantName(id)}`}
                    onClick={() =>
                      onChange({
                        auxiliaryIds: auxiliaryIds.filter(
                          (item) => item !== id,
                        ),
                      })
                    }
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {!scope
            ? "Escolha a unidade de negócio para consultar os auxiliares."
            : assistants.isPending
              ? "Carregando auxiliares técnicos…"
              : assistants.isError
                ? "Não foi possível consultar os auxiliares técnicos."
                : assistantCandidates.length === 0
                  ? "Nenhum auxiliar técnico ativo com acesso ao aplicativo nesta unidade."
                  : availableAssistants.length === 0
                    ? "Todos os auxiliares disponíveis já foram selecionados."
                    : "Acompanham o atendimento pelo aplicativo."}
        </p>
      </div>
    </div>
  );
}
