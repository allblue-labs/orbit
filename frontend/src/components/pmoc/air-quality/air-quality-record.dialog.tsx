"use client";

/**
 * Registro de uma coleta de qualidade do ar e de suas medições.
 *
 * Uma coleta tem data, quem coletou e, quando houver, laboratório e laudo.
 * Cada medição aponta para um ambiente do plano e guarda valor, unidade e
 * método como estão no laudo. Os campos de limite só aparecem para o
 * responsável técnico do plano.
 */
import { useMemo, useState } from "react";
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
import { useFieldTechnicians } from "@/hooks/workforce/use-workforce";
import { useSession } from "@/providers/session-provider";
import type {
  PmocAirQualityOverviewReadModel,
  PmocAirQualityParameter,
} from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";
import {
  PARAMETERS,
  assessmentPayload,
  SAMPLING_POINTS,
  emptyMeasurement,
  findLaboratory,
  formatMeasured,
  laboratorySuggestions,
  limitReferenceSuggestions,
  methodsOf,
  parseDecimal,
  unitsOf,
  type AssessmentDraft,
  type MeasurementDraft,
} from "./air-quality.model";

const OUTRO_METODO = "__other__";

/**
 * Cor discreta por parâmetro — só um ponto ao lado do título do cartão. Com o
 * conjunto básico são quatro cartões iguais em sequência; o ponto e o nome do
 * parâmetro no título bastam para o olho separar um do outro.
 */
const COR_DO_PARAMETRO: Partial<Record<PmocAirQualityParameter, string>> = {
  CO2: "bg-slate-500",
  TEMPERATURE: "bg-orange-400",
  RELATIVE_HUMIDITY: "bg-sky-500",
  AIR_VELOCITY: "bg-teal-500",
  FUNGI: "bg-lime-600",
  FUNGI_INDOOR_OUTDOOR_RATIO: "bg-lime-600",
  TOTAL_PARTICULATE: "bg-amber-600",
  PM10: "bg-amber-600",
  PM2_5: "bg-amber-600",
};

/** Parâmetros de conforto medidos com aparelho na hora. */
const CONJUNTO_BASICO: readonly PmocAirQualityParameter[] = [
  "CO2",
  "TEMPERATURE",
  "RELATIVE_HUMIDITY",
  "AIR_VELOCITY",
];

/**
 * Medição nova com unidade sugerida e, quando o parâmetro só tem um método na
 * lista, já com ele.
 */
function novaMedicao(
  key: string,
  environmentId: string,
  parameter: PmocAirQualityParameter = "CO2",
): MeasurementDraft {
  const p = PARAMETERS.find((x) => x.value === parameter);
  const medicao = {
    ...emptyMeasurement(key, environmentId),
    parameter,
    unit: p?.unit ?? "",
  };
  const metodos = methodsOf(parameter);
  return metodos.length === 1 ? { ...medicao, method: metodos[0]! } : medicao;
}

const OUTRO_PONTO = "__other__";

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

  const tecnicos = useFieldTechnicians();
  /* Quem da equipe pode ter coletado; "Eu" já tem opção própria. */
  const colegas = (tecnicos.data ?? []).filter(
    (pessoa) => pessoa.id !== userId,
  );
  const laboratorios = useMemo(
    () => laboratorySuggestions(overview.assessments),
    [overview.assessments],
  );
  const labAtual = findLaboratory(laboratorios, draft.laboratoryName);
  const limitReferences = useMemo(
    () => limitReferenceSuggestions(overview.assessments),
    [overview.assessments],
  );

  /**
   * Laboratório já usado no plano: completa acreditação e norma do último
   * laudo dele, sem apagar o que a pessoa já digitou.
   */
  const escolherLaboratorio = (nome: string) =>
    setDraft((atual) => {
      const lab = findLaboratory(laboratorios, nome);
      const anterior = findLaboratory(laboratorios, atual.laboratoryName);
      /* Só troca o que está vazio ou que veio do laboratório anterior. */
      const completar = (
        digitado: string,
        doAnterior: string | null | undefined,
        doNovo: string | null | undefined,
      ) =>
        !digitado || digitado === (doAnterior ?? "")
          ? (doNovo ?? "")
          : digitado;
      return {
        ...atual,
        laboratoryName: nome,
        laboratoryAccreditation: completar(
          atual.laboratoryAccreditation,
          anterior?.accreditation,
          lab?.accreditation,
        ),
        referenceStandard: completar(
          atual.referenceStandard,
          anterior?.referenceStandard,
          lab?.referenceStandard,
        ),
      };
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

          {/* Sugestões dos campos de texto, a partir do que o plano já tem. */}
          <datalist id="aq-lab-sugestoes">
            {laboratorios.map((lab) => (
              <option key={lab.name} value={lab.name} />
            ))}
          </datalist>
          <datalist id="aq-limit-refs">
            {limitReferences.map((ref) => (
              <option key={ref} value={ref} />
            ))}
          </datalist>

          {overview.environments.length === 0 ? (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              Este plano ainda não tem ambientes climatizados. Cada medição é
              registrada em um ambiente: cadastre-os em «Editar plano» →
              «Ambientes climatizados» antes de registrar a avaliação.
            </p>
          ) : null}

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
              <p className="text-xs text-muted-foreground">
                Quando as amostras foram tomadas no local, não quando o laudo
                chegou.
              </p>
            </div>
            <div className="space-y-2">
              <Label required htmlFor="aq-collector">
                Quem coletou
              </Label>
              <Select
                value={
                  draft.collector === "MEMBER"
                    ? (draft.collectorUserId ?? "")
                    : draft.collector
                }
                onValueChange={(valor) =>
                  setDraft((atual) =>
                    valor === "ME" || valor === "THIRD_PARTY"
                      ? {
                          ...atual,
                          collector: valor,
                          collectorUserId: undefined,
                        }
                      : {
                          ...atual,
                          collector: "MEMBER",
                          collectorUserId: valor,
                        },
                  )
                }
              >
                <SelectTrigger id="aq-collector">
                  <SelectValue placeholder="Escolha" />
                </SelectTrigger>
                <SelectContent>
                  {userId ? <SelectItem value="ME">Eu</SelectItem> : null}
                  {colegas.map((pessoa) => (
                    <SelectItem key={pessoa.id} value={pessoa.id}>
                      {pessoa.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="THIRD_PARTY">
                    Laboratório ou pessoa de fora da equipe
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
                  list="aq-lab-sugestoes"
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
                  Ligue quando as amostras foram analisadas por um laboratório,
                  que emitiu um laudo. Para leituras feitas na hora com
                  aparelho, deixe desligado.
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
                    onChange={(e) => escolherLaboratorio(e.target.value)}
                    placeholder="Nome como está no laudo"
                    list="aq-lab-sugestoes"
                    autoComplete="off"
                    maxLength={220}
                  />
                  <p className="text-xs text-muted-foreground">
                    {laboratorios.length
                      ? "Escolha um laboratório já usado neste plano para preencher acreditação e norma, ou digite outro."
                      : "Quem analisou as amostras e assinou o laudo."}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aq-report">Número do laudo (opcional)</Label>
                  <Input
                    id="aq-report"
                    value={draft.reportNumber}
                    onChange={(e) => set("reportNumber", e.target.value)}
                    placeholder="Ex.: LAU-2026/0153"
                    aria-describedby="aq-report-hint"
                    autoComplete="off"
                    maxLength={120}
                  />
                  <p
                    id="aq-report-hint"
                    className="text-xs text-muted-foreground"
                  >
                    O código que o laboratório imprime no cabeçalho do laudo
                    («Laudo nº», «Relatório de ensaio nº»). Não é gerado pelo
                    Orbit: serve para achar o documento original depois.
                    {labAtual?.lastReportNumber
                      ? ` Último laudo deste laboratório no plano: ${labAtual.lastReportNumber}.`
                      : ""}
                  </p>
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
                    placeholder="Ex.: CRL 0123"
                    aria-describedby="aq-accreditation-hint"
                    maxLength={220}
                  />
                  <p
                    id="aq-accreditation-hint"
                    className="text-xs text-muted-foreground"
                  >
                    Número de acreditação do laboratório no Inmetro, quando o
                    laudo informa (costuma vir no rodapé, como «CRL nº»).
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aq-standard">
                    Norma seguida pelo laudo (opcional)
                  </Label>
                  <Input
                    id="aq-standard"
                    value={draft.referenceStandard}
                    onChange={(e) => set("referenceStandard", e.target.value)}
                    placeholder="Copie como está no laudo"
                    aria-describedby="aq-standard-hint"
                    maxLength={300}
                  />
                  <p
                    id="aq-standard-hint"
                    className="text-xs text-muted-foreground"
                  >
                    A norma ou o método que o laudo diz ter seguido na coleta e
                    na análise, com a edição.
                  </p>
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
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                Cada linha é um parâmetro medido em um ambiente. Para medir o
                básico de uma vez:
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  const ultimo = draft.measurements.at(-1);
                  const ambiente = ultimo?.environmentId ?? primeiro;
                  /* Linha vazia (sem valor) dá lugar ao conjunto. */
                  const mantidas = draft.measurements.filter(
                    (m) => m.value.trim() || m.parameter === "OTHER",
                  );
                  const novas = CONJUNTO_BASICO.map((parametro, i) =>
                    novaMedicao(`m${contador + i}`, ambiente, parametro),
                  );
                  set("measurements", [...mantidas, ...novas]);
                  setContador((n) => n + CONJUNTO_BASICO.length);
                }}
              >
                + CO₂, temperatura, umidade e velocidade do ar
              </Button>
            </div>
            {draft.measurements.map((m, index) => (
              <MeasurementFields
                key={m.key}
                index={index}
                measurement={m}
                environments={overview.environments}
                canDefineLimits={overview.canDefineLimits}
                limitReferences={limitReferences}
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
  limitReferences,
  removable,
  onChange,
  onRemove,
}: {
  index: number;
  measurement: MeasurementDraft;
  environments: { id: string; name: string }[];
  canDefineLimits: boolean;
  limitReferences: readonly string[];
  removable: boolean;
  onChange: (parcial: Partial<MeasurementDraft>) => void;
  onRemove: () => void;
}) {
  const id = (campo: string) => `aq-${m.key}-${campo}`;
  const parametro = PARAMETERS.find((x) => x.value === m.parameter)?.label;
  const ambiente = environments.find((e) => e.id === m.environmentId)?.name;
  const lido = parseDecimal(m.value);
  const metodos = methodsOf(m.parameter);
  const pontos: readonly string[] = SAMPLING_POINTS;
  const pontoEscolhido =
    m.samplingPointOther ||
    (m.samplingPoint && !pontos.includes(m.samplingPoint))
      ? OUTRO_PONTO
      : m.samplingPoint || "none";
  /* Método gravado fora da lista (ou "Outro" escolhido) abre o texto livre. */
  const metodoEscolhido =
    m.methodOther || (m.method && !metodos.includes(m.method))
      ? OUTRO_METODO
      : m.method;
  return (
    <fieldset
      className={`space-y-3 rounded-xl border p-3 ${index % 2 ? "bg-muted/30" : ""}`}
    >
      <div className="-mx-3 -mt-3 flex items-center justify-between rounded-t-xl border-b bg-muted/40 px-3 py-1.5">
        <legend className="flex min-w-0 items-center gap-2 text-xs">
          <span
            aria-hidden
            className={`h-2 w-2 shrink-0 rounded-full ${COR_DO_PARAMETRO[m.parameter] ?? "bg-muted-foreground/50"}`}
          />
          <span className="font-medium text-muted-foreground">
            Medição {index + 1}
          </span>
          {parametro ? (
            <span className="truncate font-medium text-foreground">
              {parametro}
              {ambiente ? (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  · {ambiente}
                </span>
              ) : null}
            </span>
          ) : null}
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
          <Select
            value={pontoEscolhido}
            onValueChange={(valor) =>
              onChange(
                valor === OUTRO_PONTO
                  ? { samplingPoint: "", samplingPointOther: true }
                  : {
                      samplingPoint: valor === "none" ? "" : valor,
                      samplingPointOther: false,
                    },
              )
            }
          >
            <SelectTrigger id={id("point")}>
              <SelectValue placeholder="Não informado" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Não informado</SelectItem>
              {SAMPLING_POINTS.map((ponto) => (
                <SelectItem key={ponto} value={ponto}>
                  {ponto}
                </SelectItem>
              ))}
              <SelectItem value={OUTRO_PONTO}>Outro ponto</SelectItem>
            </SelectContent>
          </Select>
          {pontoEscolhido === OUTRO_PONTO ? (
            <Input
              aria-label="Descreva o ponto de coleta"
              value={m.samplingPoint}
              onChange={(e) => onChange({ samplingPoint: e.target.value })}
              placeholder="Ex.: P2, junto à janela"
              maxLength={160}
            />
          ) : null}
          <p className="text-xs text-muted-foreground">
            Onde, dentro do ambiente, a amostra foi tomada.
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
            Limite de referência (opcional, só o responsável técnico define).
            Preencha o mínimo, o máximo ou os dois, na mesma unidade da medição.
            Sem limite, a medição fica «Sem referência» até você declará-lo.
          </p>
          <div className="space-y-1">
            <Label htmlFor={id("min")}>Mínimo aceitável</Label>
            <Input
              id={id("min")}
              inputMode="decimal"
              placeholder={m.unit ? `Em ${m.unit}` : "Sem mínimo"}
              value={m.limit.min}
              onChange={(e) =>
                onChange({ limit: { ...m.limit, min: e.target.value } })
              }
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("max")}>Máximo aceitável</Label>
            <Input
              id={id("max")}
              inputMode="decimal"
              placeholder={m.unit ? `Em ${m.unit}` : "Sem máximo"}
              value={m.limit.max}
              onChange={(e) =>
                onChange({ limit: { ...m.limit, max: e.target.value } })
              }
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("limit-ref")}>De onde vem o limite</Label>
            <Input
              id={id("limit-ref")}
              placeholder="Norma, edição e item"
              value={m.limit.reference}
              maxLength={300}
              list={limitReferences.length ? "aq-limit-refs" : undefined}
              autoComplete="off"
              onChange={(e) =>
                onChange({ limit: { ...m.limit, reference: e.target.value } })
              }
            />
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
