import {
  documentationDraft,
  documentationPayload,
  PmocDocumentationFields,
} from "./pmoc-documentation-fields";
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
  return {
    location: schedulingAddress(address).join(" · "),
    documentation: documentationDraft(configuration?.technicalDocumentation),
    scope: text(
      scope && typeof scope === "object" && "description" in scope
        ? scope.description
        : scope,
    ),
    serviceTypes: Array.isArray(serviceTypes)
      ? serviceTypes.map(text).filter(Boolean).join("\n")
      : text(serviceTypes),
  };
}

type ReportDraft = ReturnType<typeof pmocReportDraft>;

export function pmocReportChanges(
  value: Omit<ReportDraft, "documentation"> &
    Partial<Pick<ReportDraft, "documentation">>,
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
    ...(value.serviceTypes.trim() !== initial.serviceTypes && {
      serviceTypes: [
        ...new Set(value.serviceTypes.split(/\r?\n/).map(text).filter(Boolean)),
      ],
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
    <fieldset className="space-y-4">
      <legend className="mb-3 text-sm font-medium">
        Configuração técnica do PMOC
      </legend>
      <div className="space-y-2">
        <Label htmlFor={`${id}-location`}>Endereço da instalação</Label>
        <Input
          id={`${id}-location`}
          value={value.location}
          maxLength={500}
          onChange={(event) =>
            onChange({ ...value, location: event.target.value })
          }
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-scope`}>Escopo</Label>
        <Textarea
          id={`${id}-scope`}
          value={value.scope}
          rows={3}
          maxLength={4000}
          onChange={(event) =>
            onChange({ ...value, scope: event.target.value })
          }
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-service-types`}>Tipos de serviço</Label>
        <Textarea
          id={`${id}-service-types`}
          value={value.serviceTypes}
          rows={3}
          maxLength={2000}
          aria-describedby={`${id}-service-types-help`}
          onChange={(event) =>
            onChange({ ...value, serviceTypes: event.target.value })
          }
        />
        <p
          id={`${id}-service-types-help`}
          className="text-xs text-muted-foreground"
        >
          Informe um tipo de serviço por linha.
        </p>
      </div>
      <PmocDocumentationFields
        id={id}
        value={value.documentation}
        onChange={(documentation) => onChange({ ...value, documentation })}
      />
    </fieldset>
  );
}
