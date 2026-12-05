import {
  documentationDraft,
  documentationPayload,
  PmocDocumentationFields,
} from "./pmoc-documentation-fields";
import { FieldHint, OptionChecklist } from "./pmoc-documentation-fields";
import { SERVICE_TYPES, linesOf, splitKnown } from "./pmoc-form-options";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { schedulingAddress } from "@/components/scheduling/event-presentation";
import type { PmocPlan, UpdatePmocPlanInput } from "@/types/pmoc";

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export function pmocReportDraft(configuration?: PmocPlan["configuration"]) {
  const address = configuration?.serviceLocation;
  const scope = configuration?.scope;
  const serviceTypes = configuration?.serviceTypes;
  const savedTypes = Array.isArray(serviceTypes)
    ? serviceTypes.map(text).filter(Boolean)
    : linesOf(text(serviceTypes));
  const types = splitKnown(SERVICE_TYPES, savedTypes);
  return {
    location: schedulingAddress(address).join(" · "),
    documentation: documentationDraft(configuration?.technicalDocumentation),
    scope: text(
      scope && typeof scope === "object" && "description" in scope
        ? scope.description
        : scope,
    ),
    /** Tipos de serviço marcados na lista pronta. */
    serviceTypeOptions: types.known,
    /** Outros tipos de serviço, um por linha. */
    serviceTypes: types.other.join("\n"),
  };
}

/** A lista final de tipos de serviço: os marcados e depois os digitados. */
function serviceTypeList(value: {
  serviceTypes: string;
  serviceTypeOptions?: readonly string[];
}) {
  return [
    ...new Set([
      ...SERVICE_TYPES.filter((item) =>
        (value.serviceTypeOptions ?? []).includes(item),
      ),
      ...linesOf(value.serviceTypes),
    ]),
  ];
}

type ReportDraft = ReturnType<typeof pmocReportDraft>;

export function pmocReportChanges(
  value: Omit<ReportDraft, "documentation" | "serviceTypeOptions"> &
    Partial<Pick<ReportDraft, "documentation" | "serviceTypeOptions">>,
  initial = pmocReportDraft(),
  originalScope?: unknown,
): Pick<
  UpdatePmocPlanInput,
  "serviceLocation" | "scope" | "serviceTypes" | "technicalDocumentation"
> {
  const location = value.location.trim();
  const scope = value.scope.trim();
  const scopeDetails =
    originalScope &&
    typeof originalScope === "object" &&
    !Array.isArray(originalScope)
      ? ({ ...originalScope } as Record<string, unknown>)
      : {};
  delete scopeDetails.description;
  const documentation = documentationPayload(
    value.documentation ?? initial.documentation,
  );
  const previousDocumentation = documentationPayload(initial.documentation);
  return {
    ...(JSON.stringify(documentation) !==
      JSON.stringify(previousDocumentation) && {
      technicalDocumentation: documentation,
    }),
    ...(location !== initial.location && {
      serviceLocation: location ? { address: location } : {},
    }),
    ...(scope !== initial.scope && {
      scope: {
        ...scopeDetails,
        ...(scope && { description: scope }),
      },
    }),
    ...(JSON.stringify(serviceTypeList(value)) !==
      JSON.stringify(serviceTypeList(initial)) && {
      serviceTypes: serviceTypeList(value),
    }),
  };
}

export function PmocReportFields({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ReportDraft;
  onChange: (value: ReportDraft) => void;
}) {
  return (
    <fieldset className="space-y-6">
      <legend className="mb-1 text-sm font-medium">
        Dados do local e do serviço
      </legend>
      <FieldHint>
        Estes dados aparecem no documento do plano (PMOC). Nada aqui é
        obrigatório: preencha o que souber agora e complete depois em «Editar
        plano».
      </FieldHint>
      <div className="space-y-2">
        <Label htmlFor={`${id}-location`}>Endereço da instalação</Label>
        <Input
          id={`${id}-location`}
          value={value.location}
          maxLength={500}
          placeholder="Rua, número, bairro, cidade"
          aria-describedby={`${id}-location-hint`}
          onChange={(event) =>
            onChange({ ...value, location: event.target.value })
          }
        />
        <FieldHint id={`${id}-location-hint`}>
          Onde ficam os equipamentos. Em branco, vale o endereço do cliente.
        </FieldHint>
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">
          Serviços incluídos no plano
        </legend>
        <OptionChecklist
          id={`${id}-service-types`}
          options={SERVICE_TYPES}
          selected={value.serviceTypeOptions}
          onChange={(serviceTypeOptions) =>
            onChange({ ...value, serviceTypeOptions })
          }
        />
        <div className="space-y-2">
          <Label htmlFor={`${id}-service-types-other`}>
            Outros serviços (opcional)
          </Label>
          <Textarea
            id={`${id}-service-types-other`}
            value={value.serviceTypes}
            rows={2}
            maxLength={2000}
            placeholder="Um por linha. Ex.: Limpeza de torre de resfriamento"
            onChange={(event) =>
              onChange({ ...value, serviceTypes: event.target.value })
            }
          />
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor={`${id}-scope`}>
          Observações sobre o escopo (opcional)
        </Label>
        <Textarea
          id={`${id}-scope`}
          value={value.scope}
          rows={2}
          maxLength={4000}
          placeholder="Ex.: não inclui os splits do 2º andar, atendidos por outra empresa"
          aria-describedby={`${id}-scope-hint`}
          onChange={(event) =>
            onChange({ ...value, scope: event.target.value })
          }
        />
        <FieldHint id={`${id}-scope-hint`}>
          Use só para o que os serviços marcados não explicam, como exclusões ou
          combinados com o cliente.
        </FieldHint>
      </div>

      <PmocDocumentationFields
        id={id}
        value={value.documentation}
        onChange={(documentation) => onChange({ ...value, documentation })}
      />
    </fieldset>
  );
}
