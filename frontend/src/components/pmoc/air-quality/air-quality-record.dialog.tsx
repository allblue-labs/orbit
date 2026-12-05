"use client";

/**
 * Registro de uma coleta de qualidade do ar e de suas medições.
 *
 * Uma coleta tem data, quem coletou e, quando houver, laboratório e laudo.
 * Cada medição aponta para um ambiente do plano e guarda valor, unidade e
 * método como estão no laudo. Os campos de limite só aparecem para o
 * responsável técnico do plano.
 */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";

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
import { useRecordPmocAirQuality } from "@/hooks/pmoc/use-pmoc";
import { useSession } from "@/providers/session-provider";
import type {
  PmocAirQualityOverviewReadModel,
  PmocAirQualityParameter,
} from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";
import {
  PARAMETERS,
  assessmentPayload,
  emptyMeasurement,
  formatMeasured,
  methodsOf,
  parseDecimal,
  unitsOf,
  type AssessmentDraft,
  type MeasurementDraft,
} from "./air-quality.model";

const OUTRO_METODO = "__other__";

/** Medição nova já com o método, quando o parâmetro só tem um na lista. */
function novaMedicao(key: string, environmentId: string): MeasurementDraft {
  const medicao = emptyMeasurement(key, environmentId);
  const metodos = methodsOf(medicao.parameter);
  return metodos.length === 1 ? { ...medicao, method: metodos[0]! } : medicao;
}

/** `datetime-local` de agora, no relógio de quem está na tela. */
function agoraLocal(): string {
  const agora = new Date();
  agora.setSeconds(0, 0);
  return new Date(agora.getTime() - agora.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

export function RecordAssessmentDialog({
  planId,
  overview,
  onClose,
}: {
  planId: string;
  overview: PmocAirQualityOverviewReadModel;
  onClose: () => void;
}) {
  const session = useSession();
  const userId = session.user?.id ?? null;
  const record = useRecordPmocAirQuality(planId);
  const primeiro = overview.environments[0]?.id ?? "";
  const [contador, setContador] = useState(1);
  const [problems, setProblems] = useState<string[]>([]);
  const [draft, setDraft] = useState<AssessmentDraft>({
    collectedAt: agoraLocal(),
    collector: userId ? "ME" : "THIRD_PARTY",
    collectorName: "",
    laboratoryName: "",
    laboratoryAccreditation: "",
    reportNumber: "",
    referenceStandard: "",
    hasLabReport: false,
    notes: "",
    measurements: [novaMedicao("m0", primeiro)],
  });

  const set = <K extends keyof AssessmentDraft>(
    campo: K,
    valor: AssessmentDraft[K],
  ) => setDraft((atual) => ({ ...atual, [campo]: valor }));

  const setMedicao = (key: string, parcial: Partial<MeasurementDraft>) =>
    setDraft((atual) => ({
      ...atual,
      measurements: atual.measurements.map((m) =>
        m.key === key ? { ...m, ...parcial } : m,
      ),
    }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const resultado = assessmentPayload(draft, {
      userId,
      canDefineLimits: overview.canDefineLimits,
    });
    if ("problems" in resultado) {
      setProblems(resultado.problems);
      return;
    }
    setProblems([]);
    record.mutate(resultado.payload, { onSuccess: onClose });
  };

  return (
    <Dialog open onOpenChange={(aberto) => (!aberto ? onClose() : null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Registrar avaliação da qualidade do ar</DialogTitle>
            <DialogDescription>
              Registre o que foi medido em cada ambiente do plano. Se a coleta
              teve laudo de laboratório, copie os valores do laudo; o PDF pode
              ser anexado depois de salvar.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label required htmlFor="aq-collected-at">
                Data e hora da coleta
              </Label>
              <Input
                id="aq-collected-at"
                type="datetime-local"
                value={draft.collectedAt}
                max={agoraLocal()}
                onChange={(e) => set("collectedAt", e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label required htmlFor="aq-collector">
                Quem coletou
              </Label>
              <Select
                value={draft.collector}
                onValueChange={(valor) =>
                  set("collector", valor as AssessmentDraft["collector"])
                }
              >
                <SelectTrigger id="aq-collector">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {userId ? <SelectItem value="ME">Eu</SelectItem> : null}
                  <SelectItem value="THIRD_PARTY">
                    Outra pessoa ou laboratório
                  </SelectItem>
                </SelectContent>
              </Select>
              {draft.collector === "THIRD_PARTY" ? (
                <Input
                  aria-label="Nome de quem coletou"
                  value={draft.collectorName}
                  onChange={(e) => set("collectorName", e.target.value)}
                  placeholder="Nome do técnico ou do laboratório"
                  maxLength={160}
                />
              ) : null}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <div className="flex items-start gap-3">
              <Switch
                id="aq-has-lab"
                checked={draft.hasLabReport === true}
                onCheckedChange={(ligado) => set("hasLabReport", ligado)}
                aria-describedby="aq-has-lab-hint"
              />
              <div className="space-y-1">
                <Label htmlFor="aq-has-lab">Tem laudo de laboratório</Label>
                <p
                  id="aq-has-lab-hint"
                  className="text-xs text-muted-foreground"
                >
                  Ligue quando as amostras foram analisadas por um laboratório.
                  Para leituras feitas na hora com aparelho, deixe desligado.
                </p>
              </div>
            </div>
            {draft.hasLabReport ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="aq-lab">Laboratório</Label>
                  <Input
                    id="aq-lab"
                    value={draft.laboratoryName}
                    onChange={(e) => set("laboratoryName", e.target.value)}
                    placeholder="Nome como está no laudo"
                    maxLength={220}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aq-report">Número do laudo</Label>
                  <Input
                    id="aq-report"
                    value={draft.reportNumber}
                    onChange={(e) => set("reportNumber", e.target.value)}
                    maxLength={120}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aq-accreditation">
                    Acreditação do laboratório (opcional)
                  </Label>
                  <Input
                    id="aq-accreditation"
                    value={draft.laboratoryAccreditation}
                    onChange={(e) =>
                      set("laboratoryAccreditation", e.target.value)
                    }
                    placeholder="Ex.: CRL 0123 (Inmetro)"
                    maxLength={220}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aq-standard">
                    Norma usada no laudo (opcional)
                  </Label>
                  <Input
                    id="aq-standard"
                    value={draft.referenceStandard}
                    onChange={(e) => set("referenceStandard", e.target.value)}
                    placeholder="Como está escrita no laudo"
                    maxLength={300}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium">Medições</h4>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const ultimo = draft.measurements.at(-1);
                  set("measurements", [
                    ...draft.measurements,
                    novaMedicao(
                      `m${contador}`,
                      ultimo?.environmentId ?? primeiro,
                    ),
                  ]);
                  setContador((n) => n + 1);
                }}
              >
                <Plus className="mr-1 h-4 w-4" />
                Medição
              </Button>
            </div>
            {draft.measurements.map((m, index) => (
              <MeasurementFields
                key={m.key}
                index={index}
                measurement={m}
                environments={overview.environments}
                canDefineLimits={overview.canDefineLimits}
                removable={draft.measurements.length > 1}
                onChange={(parcial) => setMedicao(m.key, parcial)}
                onRemove={() =>
                  set(
                    "measurements",
                    draft.measurements.filter((x) => x.key !== m.key),
                  )
                }
              />
            ))}
          </div>

          <div className="space-y-2">
            <Label htmlFor="aq-notes">Observações (opcional)</Label>
            <Textarea
              id="aq-notes"
              rows={2}
              value={draft.notes}
              onChange={(e) => set("notes", e.target.value)}
              maxLength={4000}
            />
          </div>

          {problems.length ? (
            <ul className="space-y-1 text-sm text-destructive">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          <MutationError error={record.error} />

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={record.isPending}>
              {record.isPending ? "Salvando…" : "Registrar avaliação"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MeasurementFields({
  index,
  measurement: m,
  environments,
  canDefineLimits,
  removable,
  onChange,
  onRemove,
}: {
  index: number;
  measurement: MeasurementDraft;
  environments: { id: string; name: string }[];
  canDefineLimits: boolean;
  removable: boolean;
  onChange: (parcial: Partial<MeasurementDraft>) => void;
  onRemove: () => void;
}) {
  const id = (campo: string) => `aq-${m.key}-${campo}`;
  const lido = parseDecimal(m.value);
  const metodos = methodsOf(m.parameter);
  /* Método gravado fora da lista (ou "Outro" escolhido) abre o texto livre. */
  const metodoEscolhido =
    m.methodOther || (m.method && !metodos.includes(m.method))
      ? OUTRO_METODO
      : m.method;
  return (
    <fieldset className="space-y-3 rounded-xl border p-3">
      <div className="flex items-center justify-between">
        <legend className="text-xs font-medium text-muted-foreground">
          Medição {index + 1}
        </legend>
        {removable ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onRemove}
            aria-label={`Remover medição ${index + 1}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label required htmlFor={id("env")}>
            Ambiente
          </Label>
          <Select
            value={m.environmentId}
            onValueChange={(valor) => onChange({ environmentId: valor })}
          >
            <SelectTrigger id={id("env")}>
              <SelectValue placeholder="Escolha" />
            </SelectTrigger>
            <SelectContent>
              {environments.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label required htmlFor={id("param")}>
            Parâmetro
          </Label>
          <Select
            value={m.parameter}
            onValueChange={(valor) => {
              const p = PARAMETERS.find((x) => x.value === valor);
              onChange({
                parameter: valor as PmocAirQualityParameter,
                unit: p?.unit ?? m.unit,
                /* Método de um parâmetro não serve para outro. */
                method: p?.methods.length === 1 ? p.methods[0]! : "",
                methodOther: false,
              });
            }}
          >
            <SelectTrigger id={id("param")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PARAMETERS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {m.parameter === "OTHER" ? (
            <Input
              aria-label="Nome do parâmetro"
              value={m.parameterLabel}
              onChange={(e) => onChange({ parameterLabel: e.target.value })}
              placeholder="Ex.: Formaldeído"
              maxLength={120}
            />
          ) : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("point")}>Ponto de coleta (opcional)</Label>
          <Input
            id={id("point")}
            value={m.samplingPoint}
            onChange={(e) => onChange({ samplingPoint: e.target.value })}
            placeholder="Ex.: P1, centro da sala"
            maxLength={160}
          />
          <p className="text-xs text-muted-foreground">
            Onde, dentro do ambiente, o aparelho ou o amostrador ficou.
          </p>
        </div>
        <div className="space-y-1">
          <Label required htmlFor={id("value")}>
            Valor medido
          </Label>
          <Input
            id={id("value")}
            inputMode="decimal"
            value={m.value}
            onChange={(e) => onChange({ value: e.target.value })}
            placeholder="Ex.: 1.180 ou 52,5"
          />
          {m.value.trim() ? (
            <p className="text-xs text-muted-foreground">
              {lido === null
                ? "Número inválido (até quatro casas decimais)."
                : `Lido como ${formatMeasured(lido, m.unit)}`}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label required htmlFor={id("unit")}>
            Unidade
          </Label>
          {m.parameter === "OTHER" ? (
            <Input
              id={id("unit")}
              value={m.unit}
              onChange={(e) => onChange({ unit: e.target.value })}
              placeholder="Ex.: µg/m³"
              maxLength={30}
            />
          ) : (
            <Select value={m.unit} onValueChange={(unit) => onChange({ unit })}>
              <SelectTrigger id={id("unit")}>
                <SelectValue placeholder="Escolha" />
              </SelectTrigger>
              <SelectContent>
                {unitsOf(m.parameter, m.unit).map((unit) => (
                  <SelectItem key={unit} value={unit}>
                    {unit}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <div className="space-y-1">
          <Label required htmlFor={id("method")}>
            Como foi medido
          </Label>
          {metodos.length ? (
            <Select
              value={metodoEscolhido}
              onValueChange={(valor) =>
                onChange(
                  valor === OUTRO_METODO
                    ? { method: "", methodOther: true }
                    : { method: valor, methodOther: false },
                )
              }
            >
              <SelectTrigger id={id("method")}>
                <SelectValue placeholder="Escolha o método" />
              </SelectTrigger>
              <SelectContent>
                {metodos.map((metodo) => (
                  <SelectItem key={metodo} value={metodo}>
                    {metodo}
                  </SelectItem>
                ))}
                <SelectItem value={OUTRO_METODO}>Outro método</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          {!metodos.length || metodoEscolhido === OUTRO_METODO ? (
            <Input
              id={metodos.length ? undefined : id("method")}
              aria-label={metodos.length ? "Descreva o método" : undefined}
              value={m.method}
              onChange={(e) => onChange({ method: e.target.value })}
              placeholder="Método e equipamento, como no laudo"
              maxLength={300}
            />
          ) : null}
        </div>
      </div>
      {canDefineLimits ? (
        <div className="grid gap-3 rounded-lg bg-surface-strong p-3 sm:grid-cols-3">
          <p className="text-xs text-muted-foreground sm:col-span-3">
            Limite (opcional, como responsável técnico). Sem limite, a medição
            fica “Sem referência” até você declará-lo.
          </p>
          <Input
            aria-label="Mínimo"
            inputMode="decimal"
            placeholder="Mínimo"
            value={m.limit.min}
            onChange={(e) =>
              onChange({ limit: { ...m.limit, min: e.target.value } })
            }
          />
          <Input
            aria-label="Máximo"
            inputMode="decimal"
            placeholder="Máximo"
            value={m.limit.max}
            onChange={(e) =>
              onChange({ limit: { ...m.limit, max: e.target.value } })
            }
          />
          <Input
            aria-label="Referência técnica do limite"
            placeholder="Norma, edição e item"
            value={m.limit.reference}
            maxLength={300}
            onChange={(e) =>
              onChange({ limit: { ...m.limit, reference: e.target.value } })
            }
          />
        </div>
      ) : null}
    </fieldset>
  );
}
