import { Info, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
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
import type {
  PmocCustomerRole,
  PmocTechnicalDocumentation,
} from "@/types/contracts/modules/pmoc/pmoc.read-models";
import {
  EMERGENCY_GUIDANCE,
  ENVIRONMENT_ACTIVITIES,
  joinGuidance,
  splitGuidance,
} from "./pmoc-form-options";

const customerRoles: Record<PmocCustomerRole, { label: string; hint: string }> =
  {
    OWNER: { label: "Proprietário", hint: "O cliente é dono do imóvel." },
    TENANT: { label: "Locatário", hint: "O cliente aluga o imóvel." },
    REPRESENTATIVE: {
      label: "Preposto",
      hint: "Quem contrata age em nome do dono ou do locatário (ex.: síndico, administradora).",
    },
  };

const measurements = [
  {
    key: "fixedOccupants",
    label: "Pessoas que trabalham ali",
    hint: "Ocupantes fixos: quem fica no ambiente durante o expediente.",
    integer: true,
  },
  {
    key: "floatingOccupants",
    label: "Visitantes ao mesmo tempo",
    hint: "Ocupantes flutuantes: média de clientes ou visitantes no pico.",
    integer: true,
  },
  {
    key: "areaM2",
    label: "Área (m²)",
    hint: "Área do piso atendida pelo ar-condicionado.",
    integer: false,
  },
  {
    key: "thermalLoadBtuH",
    label: "Carga térmica (BTU/h)",
    hint: "Está no projeto ou no cálculo de carga térmica. Sem esse dado, deixe em branco.",
    integer: false,
  },
] as const;

/** Valor do seletor de uso quando a resposta não está na lista. */
const OTHER_ACTIVITY = "__other__";

type Measurement = (typeof measurements)[number];
type EnvironmentDraft = {
  /** Identidade do ambiente no servidor; ausente em ambiente novo. */
  id?: string;
  name: string;
  /** Uma de `ENVIRONMENT_ACTIVITIES`, `OTHER_ACTIVITY` ou vazio. */
  activityChoice: string;
  /** Texto do uso quando `activityChoice` é `OTHER_ACTIVITY`. */
  activityOther: string;
} & Record<Measurement["key"], string>;

type DocumentationDraft = {
  establishmentName: string;
  customerRole: PmocCustomerRole | "";
  environments: EnvironmentDraft[];
  /** Orientações padrão marcadas (`EMERGENCY_GUIDANCE`). */
  emergencySelected: string[];
  /** Orientações próprias da instalação, em texto. */
  emergencyOther: string;
  installationProjectReference: string;
};

export const emptyEnvironment: EnvironmentDraft = {
  name: "",
  activityChoice: "",
  activityOther: "",
  fixedOccupants: "",
  floatingOccupants: "",
  areaM2: "",
  thermalLoadBtuH: "",
};

function activityDraft(activity?: string | null) {
  const text = activity?.trim() ?? "";
  if (!text) return { activityChoice: "", activityOther: "" };
  return (ENVIRONMENT_ACTIVITIES as readonly string[]).includes(text)
    ? { activityChoice: text, activityOther: "" }
    : { activityChoice: OTHER_ACTIVITY, activityOther: text };
}

export function documentationDraft(
  source?: PmocTechnicalDocumentation | null,
): DocumentationDraft {
  const guidance = splitGuidance(source?.emergencyProcedures ?? "");
  return {
    establishmentName: source?.establishmentName ?? "",
    customerRole: source?.customerRole ?? "",
    emergencySelected: guidance.selected,
    emergencyOther: guidance.other,
    installationProjectReference: source?.installationProjectReference ?? "",
    environments: (source?.environments ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      ...activityDraft(item.activity),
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

const activityOf = (item: EnvironmentDraft) =>
  item.activityChoice === OTHER_ACTIVITY
    ? item.activityOther.trim()
    : item.activityChoice;

export function documentationIsValid(value?: DocumentationDraft) {
  return (value?.environments ?? []).every(
    (item) =>
      item.name.trim() &&
      (item.activityChoice !== OTHER_ACTIVITY || item.activityOther.trim()) &&
      measurements.every((field) => validMeasurement(item[field.key], field)),
  );
}

export function documentationPayload(
  value: DocumentationDraft,
): PmocTechnicalDocumentation {
  return {
    establishmentName: value.establishmentName.trim() || undefined,
    customerRole: value.customerRole || undefined,
    emergencyProcedures:
      joinGuidance(value.emergencySelected, value.emergencyOther) || undefined,
    installationProjectReference:
      value.installationProjectReference.trim() || undefined,
    environments: value.environments.map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      name: item.name.trim(),
      activity: activityOf(item) || undefined,
      ...Object.fromEntries(
        measurements
          .filter((field) => item[field.key].trim())
          .map((field) => [field.key, measurementNumber(item[field.key])]),
      ),
    })),
  };
}

/** Explicação curta embaixo de um campo. */
export function FieldHint({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} className="text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

/** Lista de caixas de marcar com opções prontas. */
export function OptionChecklist({
  id,
  options,
  selected,
  onChange,
}: {
  id: string;
  options: readonly string[];
  selected: readonly string[];
  onChange: (selected: string[]) => void;
}) {
  return (
    <ul className="space-y-2">
      {options.map((option, index) => {
        const optionId = `${id}-${index}`;
        const checked = selected.includes(option);
        return (
          <li key={option} className="flex items-start gap-2">
            <Checkbox
              id={optionId}
              className="mt-0.5"
              checked={checked}
              onCheckedChange={(next) =>
                onChange(
                  next === true
                    ? options.filter(
                        (item) => item === option || selected.includes(item),
                      )
                    : selected.filter((item) => item !== option),
                )
              }
            />
            <Label
              htmlFor={optionId}
              className="text-sm leading-snug font-normal"
            >
              {option}
            </Label>
          </li>
        );
      })}
    </ul>
  );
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
  const role = value.customerRole ? customerRoles[value.customerRole] : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-establishment`}>
            Nome do local (opcional)
          </Label>
          <Input
            id={`${id}-establishment`}
            maxLength={220}
            placeholder="Ex.: Clínica Boa Saúde — unidade Centro"
            value={value.establishmentName}
            aria-describedby={`${id}-establishment-hint`}
            onChange={(e) => update({ establishmentName: e.target.value })}
          />
          <FieldHint id={`${id}-establishment-hint`}>
            Como o local é conhecido, se for diferente do nome do cliente.
            Aparece no documento do plano.
          </FieldHint>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-customer-role`}>
            O cliente é, em relação ao imóvel
          </Label>
          <Select
            value={value.customerRole || "unspecified"}
            onValueChange={(next) =>
              update({
                customerRole:
                  next === "unspecified" ? "" : (next as PmocCustomerRole),
              })
            }
          >
            <SelectTrigger
              id={`${id}-customer-role`}
              aria-describedby={`${id}-customer-role-hint`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unspecified">Não informado</SelectItem>
              {Object.entries(customerRoles).map(([key, item]) => (
                <SelectItem key={key} value={key}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldHint id={`${id}-customer-role-hint`}>
            {role?.hint ??
              "Aparece no documento do plano como o vínculo de quem contratou."}
          </FieldHint>
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">
          Ambientes climatizados
        </legend>
        <aside className="flex gap-3 rounded-lg border border-border bg-muted/40 p-3">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">
                Ambiente é cada sala ou área atendida pelo ar-condicionado
              </span>{" "}
              — por exemplo «Recepção», «Sala de reunião 2» ou «3º andar —
              escritório aberto».
            </p>
            <p>
              Cadastre um por área de uso diferente. O documento do plano lista
              os ambientes com uso, ocupação e área, e cada medição de qualidade
              do ar é registrada em um deles. Só o nome é obrigatório.
            </p>
          </div>
        </aside>
        {value.environments.map((item, index) => {
          const prefix = `${id}-environment-${index}`;
          return (
            <fieldset key={index} className="space-y-3 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">
                {item.name.trim() || `Ambiente ${index + 1}`}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label required htmlFor={`${prefix}-name`}>
                    Nome do ambiente
                  </Label>
                  <Input
                    id={`${prefix}-name`}
                    required
                    maxLength={160}
                    placeholder="Ex.: Recepção"
                    value={item.name}
                    onChange={(e) =>
                      updateEnvironment(index, { name: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-activity`}>
                    Para que o ambiente é usado
                  </Label>
                  <Select
                    value={item.activityChoice || "unspecified"}
                    onValueChange={(next) =>
                      updateEnvironment(index, {
                        activityChoice: next === "unspecified" ? "" : next,
                      })
                    }
                  >
                    <SelectTrigger id={`${prefix}-activity`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unspecified">Não informado</SelectItem>
                      {ENVIRONMENT_ACTIVITIES.map((activity) => (
                        <SelectItem key={activity} value={activity}>
                          {activity}
                        </SelectItem>
                      ))}
                      <SelectItem value={OTHER_ACTIVITY}>Outro uso</SelectItem>
                    </SelectContent>
                  </Select>
                  {item.activityChoice === OTHER_ACTIVITY ? (
                    <Input
                      aria-label="Descreva o uso do ambiente"
                      required
                      maxLength={160}
                      placeholder="Ex.: Ateliê de costura"
                      value={item.activityOther}
                      onChange={(e) =>
                        updateEnvironment(index, {
                          activityOther: e.target.value,
                        })
                      }
                    />
                  ) : null}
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
                        placeholder={field.integer ? "0" : "0,00"}
                        value={item[field.key]}
                        aria-invalid={!valid}
                        aria-describedby={`${fieldId}-hint`}
                        onChange={(e) =>
                          updateEnvironment(index, {
                            [field.key]: e.target.value,
                          })
                        }
                      />
                      {valid ? (
                        <FieldHint id={`${fieldId}-hint`}>
                          {field.hint}
                        </FieldHint>
                      ) : (
                        <p
                          id={`${fieldId}-hint`}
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

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">
          O que fazer em caso de falha ou emergência
        </legend>
        <FieldHint>
          Marque as orientações que valem para este local. Elas aparecem no
          documento do plano para quem usa o espaço.
        </FieldHint>
        <OptionChecklist
          id={`${id}-emergency`}
          options={EMERGENCY_GUIDANCE}
          selected={value.emergencySelected}
          onChange={(emergencySelected) => update({ emergencySelected })}
        />
        <div className="space-y-2">
          <Label htmlFor={`${id}-emergency-other`}>
            Outras orientações (opcional)
          </Label>
          <Textarea
            id={`${id}-emergency-other`}
            maxLength={3000}
            rows={2}
            placeholder="Ex.: telefone do plantão, onde fica o quadro elétrico"
            value={value.emergencyOther}
            onChange={(e) => update({ emergencyOther: e.target.value })}
          />
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor={`${id}-project`}>
          Projeto de instalação (opcional)
        </Label>
        <Input
          id={`${id}-project`}
          placeholder="Ex.: PRJ-AC-012, revisão 3"
          maxLength={500}
          aria-describedby={`${id}-project-hint`}
          value={value.installationProjectReference}
          onChange={(e) =>
            update({ installationProjectReference: e.target.value })
          }
        />
        <FieldHint id={`${id}-project-hint`}>
          Se o sistema tem projeto, informe o código ou a revisão para quem
          precisar consultá-lo.
        </FieldHint>
      </div>
    </div>
  );
}
