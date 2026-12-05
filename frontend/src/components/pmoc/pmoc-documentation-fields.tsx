import { Plus, Trash2 } from "lucide-react";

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
import { Textarea } from "@/components/ui/textarea";
import type {
  PmocCustomerRole,
  PmocTechnicalDocumentation,
} from "@/types/contracts/modules/pmoc/pmoc.read-models";

const customerRoles: Record<PmocCustomerRole, string> = {
  OWNER: "Proprietário",
  TENANT: "Locatário",
  REPRESENTATIVE: "Preposto",
};

const measurements = [
  { key: "fixedOccupants", label: "Ocupantes fixos", integer: true },
  { key: "floatingOccupants", label: "Ocupantes flutuantes", integer: true },
  { key: "areaM2", label: "Área climatizada (m²)", integer: false },
  { key: "thermalLoadBtuH", label: "Carga térmica (BTU/h)", integer: false },
] as const;

type Measurement = (typeof measurements)[number];
type EnvironmentDraft = {
  /** Identidade do ambiente no servidor; ausente em ambiente novo. */
  id?: string;
  name: string;
  activity: string;
} & Record<Measurement["key"], string>;

type DocumentationDraft = {
  establishmentName: string;
  customerRole: PmocCustomerRole | "";
  environments: EnvironmentDraft[];
  emergencyProcedures: string;
  installationProjectReference: string;
};

const emptyEnvironment: EnvironmentDraft = {
  name: "",
  activity: "",
  fixedOccupants: "",
  floatingOccupants: "",
  areaM2: "",
  thermalLoadBtuH: "",
};

export function documentationDraft(
  source?: PmocTechnicalDocumentation | null,
): DocumentationDraft {
  return {
    establishmentName: source?.establishmentName ?? "",
    customerRole: source?.customerRole ?? "",
    emergencyProcedures: source?.emergencyProcedures ?? "",
    installationProjectReference: source?.installationProjectReference ?? "",
    environments: (source?.environments ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      activity: item.activity ?? "",
      fixedOccupants: item.fixedOccupants?.toString() ?? "",
      floatingOccupants: item.floatingOccupants?.toString() ?? "",
      areaM2: item.areaM2?.toString() ?? "",
      thermalLoadBtuH: item.thermalLoadBtuH?.toString() ?? "",
    })),
  };
}

const measurementNumber = (value: string) => Number(value.replace(",", "."));

function validMeasurement(input: string, field: Measurement) {
  if (!input.trim()) return true;
  const pattern = field.integer ? /^\d+$/ : /^\d+(?:[.,]\d{1,2})?$/;
  if (!pattern.test(input.trim())) return false;
  const value = measurementNumber(input);
  return field.integer
    ? Number.isSafeInteger(value)
    : Number.isFinite(value) && value >= 0.01;
}

export function documentationIsValid(value?: DocumentationDraft) {
  return (value?.environments ?? []).every(
    (item) =>
      item.name.trim() &&
      measurements.every((field) => validMeasurement(item[field.key], field)),
  );
}

export function documentationPayload(
  value: DocumentationDraft,
): PmocTechnicalDocumentation {
  return {
    establishmentName: value.establishmentName.trim() || undefined,
    customerRole: value.customerRole || undefined,
    emergencyProcedures: value.emergencyProcedures.trim() || undefined,
    installationProjectReference:
      value.installationProjectReference.trim() || undefined,
    environments: value.environments.map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      name: item.name.trim(),
      activity: item.activity.trim() || undefined,
      ...Object.fromEntries(
        measurements
          .filter((field) => item[field.key].trim())
          .map((field) => [field.key, measurementNumber(item[field.key])]),
      ),
    })),
  };
}

export function PmocDocumentationFields({
  id,
  value,
  onChange,
}: {
  id: string;
  value: DocumentationDraft;
  onChange: (value: DocumentationDraft) => void;
}) {
  const update = (patch: Partial<DocumentationDraft>) =>
    onChange({ ...value, ...patch });
  const updateEnvironment = (index: number, patch: Partial<EnvironmentDraft>) =>
    update({
      environments: value.environments.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-establishment`}>
            Estabelecimento climatizado
          </Label>
          <Input
            id={`${id}-establishment`}
            maxLength={220}
            value={value.establishmentName}
            onChange={(e) => update({ establishmentName: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-customer-role`}>Vínculo do contratante</Label>
          <Select
            value={value.customerRole || "unspecified"}
            onValueChange={(role) =>
              update({
                customerRole:
                  role === "unspecified" ? "" : (role as PmocCustomerRole),
              })
            }
          >
            <SelectTrigger id={`${id}-customer-role`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unspecified">Não informado</SelectItem>
              {Object.entries(customerRoles).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-medium">
          Ambientes climatizados
        </legend>
        {value.environments.map((item, index) => {
          const prefix = `${id}-environment-${index}`;
          return (
            <fieldset key={index} className="space-y-3 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">
                {item.name.trim() || "Novo ambiente"}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-name`}>Nome do ambiente *</Label>
                  <Input
                    id={`${prefix}-name`}
                    required
                    maxLength={160}
                    value={item.name}
                    onChange={(e) =>
                      updateEnvironment(index, { name: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-activity`}>
                    Atividade no ambiente
                  </Label>
                  <Input
                    id={`${prefix}-activity`}
                    maxLength={160}
                    value={item.activity}
                    onChange={(e) =>
                      updateEnvironment(index, { activity: e.target.value })
                    }
                  />
                </div>
                {measurements.map((field) => {
                  const fieldId = `${prefix}-${field.key}`;
                  const valid = validMeasurement(item[field.key], field);
                  return (
                    <div key={field.key} className="space-y-2">
                      <Label htmlFor={fieldId}>{field.label}</Label>
                      <Input
                        id={fieldId}
                        inputMode={field.integer ? "numeric" : "decimal"}
                        value={item[field.key]}
                        aria-invalid={!valid}
                        aria-describedby={
                          valid ? undefined : `${fieldId}-error`
                        }
                        onChange={(e) =>
                          updateEnvironment(index, {
                            [field.key]: e.target.value,
                          })
                        }
                      />
                      {valid ? null : (
                        <p
                          id={`${fieldId}-error`}
                          className="text-xs text-destructive"
                        >
                          {field.integer
                            ? "Informe um número inteiro a partir de zero."
                            : "Informe um valor a partir de 0,01, com até duas casas decimais."}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  update({
                    environments: value.environments.filter(
                      (_, i) => i !== index,
                    ),
                  })
                }
              >
                <Trash2 className="size-4" /> Remover ambiente
              </Button>
            </fieldset>
          );
        })}
        {value.environments.length < 100 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              update({
                environments: [...value.environments, { ...emptyEnvironment }],
              })
            }
          >
            <Plus className="size-4" /> Adicionar ambiente
          </Button>
        ) : null}
      </fieldset>
      <div className="space-y-2">
        <Label htmlFor={`${id}-emergency`}>
          Orientações para falhas e emergências
        </Label>
        <Textarea
          id={`${id}-emergency`}
          maxLength={4000}
          rows={4}
          value={value.emergencyProcedures}
          onChange={(e) => update({ emergencyProcedures: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-project`}>
          Referência do projeto de instalação
        </Label>
        <Input
          id={`${id}-project`}
          placeholder="Código, revisão ou local de consulta"
          maxLength={500}
          value={value.installationProjectReference}
          onChange={(e) =>
            update({ installationProjectReference: e.target.value })
          }
        />
      </div>
    </div>
  );
}
