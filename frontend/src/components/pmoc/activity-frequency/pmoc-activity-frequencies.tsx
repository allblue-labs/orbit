"use client";

/**
 * Aba "Periodicidade" do PMOC.
 *
 * O ciclo do plano é a menor cadência. Aqui o responsável técnico diz quais
 * atividades do roteiro valem só "a cada N ciclos" — no plano todo ou num
 * equipamento — e com que fundamento. Sem definição, a atividade é exigida em
 * todo ciclo. Quem não é RT só lê.
 */
import { useState } from "react";
import { History, Undo2, Settings2 } from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { PanelError } from "@/components/panels";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  useDefinePmocActivityFrequency,
  usePmocActivityFrequencies,
  useRevokePmocActivityFrequency,
} from "@/hooks/pmoc/use-pmoc";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import type {
  PmocActivityFrequencyOverviewReadModel,
  PmocActivityFrequencyRuleReadModel,
  PmocActivityReadModel,
} from "@/types/contracts/modules/pmoc/pmoc-activity-frequency.read-models";
import {
  PLANO,
  describeEvery,
  BASIS_SOURCES,
  OUTRA_FONTE,
  frequencyPayload,
  joinBasis,
  splitBasis,
  type FrequencyDraft,
} from "./activity-frequency.model";

export function PmocActivityFrequenciesPanel({ planId }: { planId: string }) {
  const visao = usePmocActivityFrequencies(planId);
  const revoke = useRevokePmocActivityFrequency(planId);
  const [editando, setEditando] = useState<PmocActivityReadModel | null>(null);
  const [historico, setHistorico] = useState(false);

  if (visao.isPending) return <Skeleton className="h-48 w-full" />;
  if (visao.error)
    return (
      <PanelError error={visao.error} onRetry={() => void visao.refetch()} />
    );
  if (!visao.data) return null;
  const data = visao.data;
  const plano = data.planFrequency;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4">
        <div className="space-y-1 text-sm">
          <p>
            Ciclo do plano: <strong>{describeEvery(1, plano)}</strong>. Cada
            atividade vale em todo ciclo, a menos que o responsável técnico
            defina outra periodicidade.
          </p>
          <p className="text-muted-foreground">
            {data.canDefine
              ? "Você é o responsável técnico: registre o fundamento de cada periodicidade (manual do fabricante, norma ou critério do projeto)."
              : "Somente o responsável técnico do plano altera a periodicidade."}
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setHistorico((v) => !v)}
        >
          <History className="mr-1 h-4 w-4" />
          {historico ? "Ocultar histórico" : "Histórico"}
        </Button>
      </div>

      {data.activities.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          Este plano não declara roteiro. Defina as unidades ou o roteiro do
          plano para configurar a periodicidade das atividades.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-normal">Atividade</th>
                <th className="py-1 pr-3 font-normal">No plano</th>
                <th className="py-1 pr-3 font-normal">
                  Equipamentos com valor próprio
                </th>
                <th className="py-1 font-normal" />
              </tr>
            </thead>
            <tbody>
              {data.activities.map((a) => (
                <tr key={a.key} className="border-t align-top">
                  <td className="py-2 pr-3">
                    <span className="block text-xs text-muted-foreground">
                      {a.group}
                    </span>
                    {a.label}
                  </td>
                  <td className="py-2 pr-3">
                    <RuleCell
                      rule={a.rule}
                      plano={plano}
                      canRevoke={data.canDefine}
                      pending={revoke.isPending}
                      onRevoke={(id) => revoke.mutate(id)}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    {a.equipmentRules.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <ul className="space-y-2">
                        {a.equipmentRules.map((r) => (
                          <li key={r.id}>
                            <span className="font-medium">
                              {r.asset?.name ?? "Equipamento"}
                            </span>
                            <RuleCell
                              rule={r}
                              plano={plano}
                              canRevoke={data.canDefine}
                              pending={revoke.isPending}
                              onRevoke={(id) => revoke.mutate(id)}
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="py-2 text-right">
                    {data.canDefine ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditando(a)}
                      >
                        <Settings2 className="mr-1 h-4 w-4" />
                        Definir
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <MutationError error={revoke.error} />

      {data.orphanRules.length ? (
        <div className="rounded-xl border border-dashed p-4 text-sm">
          <p className="font-medium">
            Definições de atividades fora do roteiro
          </p>
          <p className="text-muted-foreground">
            O roteiro mudou e estas atividades não existem mais nele. Elas não
            afetam os atendimentos; revogue-as para manter o registro limpo.
          </p>
          <ul className="mt-2 space-y-2">
            {data.orphanRules.map((r) => (
              <li key={r.id}>
                {r.group} — {r.label}
                {r.asset ? ` (${r.asset.name})` : ""}
                <RuleCell
                  rule={r}
                  plano={plano}
                  canRevoke={data.canDefine}
                  pending={revoke.isPending}
                  onRevoke={(id) => revoke.mutate(id)}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {historico ? <HistoryList overview={data} /> : null}

      {editando ? (
        <DefineDialog
          planId={planId}
          activity={editando}
          overview={data}
          onClose={() => setEditando(null)}
        />
      ) : null}
    </div>
  );
}

function RuleCell({
  rule,
  plano,
  canRevoke,
  pending,
  onRevoke,
}: {
  rule: PmocActivityFrequencyRuleReadModel | null;
  plano: { amount: number; unit: string };
  canRevoke: boolean;
  pending: boolean;
  onRevoke: (id: string) => void;
}) {
  if (!rule)
    return (
      <span className="text-muted-foreground">{describeEvery(1, plano)}</span>
    );
  return (
    <div className="space-y-0.5">
      <span>{describeEvery(rule.everyCycles, plano)}</span>
      <span className="block text-xs text-muted-foreground">
        {rule.technicalBasis}
        {rule.definedBy ? ` · ${rule.definedBy.name}` : ""}
      </span>
      {canRevoke ? (
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2"
          disabled={pending}
          onClick={() => onRevoke(rule.id)}
        >
          <Undo2 className="mr-1 h-3.5 w-3.5" />
          Revogar
        </Button>
      ) : null}
    </div>
  );
}

function HistoryList({
  overview,
}: {
  overview: PmocActivityFrequencyOverviewReadModel;
}) {
  const { formatDateTime } = useDateFormatters();
  if (!overview.history.length)
    return (
      <p className="text-sm text-muted-foreground">
        Nenhuma periodicidade registrada neste plano.
      </p>
    );
  return (
    <ul className="space-y-2 rounded-xl border p-4 text-sm">
      {overview.history.map((r) => (
        <li key={r.id} className={r.revokedAt ? "text-muted-foreground" : ""}>
          <span className="font-medium">
            {r.group} — {r.label}
            {r.asset ? ` (${r.asset.name})` : " (plano)"}
          </span>
          : {describeEvery(r.everyCycles, overview.planFrequency)} ·{" "}
          {r.technicalBasis}
          <span className="block text-xs">
            Definida em {formatDateTime(r.definedAt)}
            {r.definedBy ? ` por ${r.definedBy.name}` : ""}
            {r.revokedAt
              ? ` · revogada em ${formatDateTime(r.revokedAt)}${r.revokedBy ? ` por ${r.revokedBy.name}` : ""}`
              : " · vigente"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function DefineDialog({
  planId,
  activity,
  overview,
  onClose,
}: {
  planId: string;
  activity: PmocActivityReadModel;
  overview: PmocActivityFrequencyOverviewReadModel;
  onClose: () => void;
}) {
  const define = useDefinePmocActivityFrequency(planId);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<FrequencyDraft>({
    scope: PLANO,
    everyCycles: String(activity.rule?.everyCycles ?? 1),
    technicalBasis: activity.rule?.technicalBasis ?? "",
  });
  const n = Number(draft.everyCycles);

  return (
    <Dialog open onOpenChange={(aberto) => (!aberto ? onClose() : null)}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            const payload = frequencyPayload(activity, draft);
            if (typeof payload === "string") {
              setProblem(payload);
              return;
            }
            setProblem(null);
            define.mutate(payload, { onSuccess: onClose });
          }}
        >
          <DialogHeader>
            <DialogTitle>Periodicidade da atividade</DialogTitle>
            <DialogDescription>
              {activity.group} — {activity.label}. Vale a partir do próximo
              atendimento iniciado; atendimentos em andamento e relatórios já
              emitidos não mudam.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="af-scope">Aplicar a</Label>
              <Select
                value={draft.scope}
                onValueChange={(scope) => {
                  const atual =
                    scope === PLANO
                      ? activity.rule
                      : activity.equipmentRules.find(
                          (r) => r.coverageId === scope,
                        );
                  setDraft({
                    scope,
                    everyCycles: String(atual?.everyCycles ?? 1),
                    technicalBasis: atual?.technicalBasis ?? "",
                  });
                }}
              >
                <SelectTrigger id="af-scope">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={PLANO}>
                    Todos os equipamentos (padrão do plano)
                  </SelectItem>
                  {overview.coverages.map((c) => (
                    <SelectItem key={c.coverageId} value={c.coverageId}>
                      Só {c.asset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label required htmlFor="af-every">
                A cada quantos ciclos
              </Label>
              <Input
                id="af-every"
                type="number"
                min={1}
                max={60}
                step={1}
                value={draft.everyCycles}
                onChange={(e) =>
                  setDraft({ ...draft, everyCycles: e.target.value })
                }
              />
              {Number.isInteger(n) && n >= 1 ? (
                <p className="text-xs text-muted-foreground">
                  {describeEvery(n, overview.planFrequency)}
                </p>
              ) : null}
            </div>
            <TechnicalBasisField
              key={draft.scope}
              value={draft.technicalBasis}
              onChange={(technicalBasis) =>
                setDraft((atual) => ({ ...atual, technicalBasis }))
              }
            />
          </div>

          {problem ? (
            <p className="text-sm text-destructive">{problem}</p>
          ) : null}
          <MutationError error={define.error} />

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={define.isPending}>
              {define.isPending ? "Salvando…" : "Salvar periodicidade"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Fundamento técnico como fonte (lista) + trecho (texto curto). O texto livre
 * inteiro só aparece em "Outra fonte".
 */
function TechnicalBasisField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [partes, setPartes] = useState(() => splitBasis(value));
  const mudar = (next: { source: string; detail: string }) => {
    setPartes(next);
    onChange(joinBasis(next.source, next.detail));
  };
  const outra = partes.source === OUTRA_FONTE;
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label required htmlFor="af-basis">
          Por que essa periodicidade
        </Label>
        <Select
          value={partes.source}
          onValueChange={(source) => mudar({ ...partes, source })}
        >
          <SelectTrigger id="af-basis" aria-describedby="af-basis-hint">
            <SelectValue placeholder="Escolha a fonte" />
          </SelectTrigger>
          <SelectContent>
            {BASIS_SOURCES.map((source) => (
              <SelectItem key={source} value={source}>
                {source}
              </SelectItem>
            ))}
            <SelectItem value={OUTRA_FONTE}>Outra fonte</SelectItem>
          </SelectContent>
        </Select>
        <p id="af-basis-hint" className="text-xs text-muted-foreground">
          A fonte técnica que justifica o intervalo. Ela aparece no relatório
          junto com a atividade.
        </p>
      </div>
      {partes.source ? (
        <div className="space-y-1">
          <Label required={outra} htmlFor="af-basis-detail">
            {outra ? "Qual fonte" : "Trecho (opcional)"}
          </Label>
          <Input
            id="af-basis-detail"
            maxLength={outra ? 500 : 400}
            value={partes.detail}
            onChange={(e) => mudar({ ...partes, detail: e.target.value })}
            placeholder={
              outra
                ? "Ex.: histórico de falhas do cliente"
                : "Ex.: seção 7.2, edição 2014, item 5.3"
            }
          />
        </div>
      ) : null}
    </div>
  );
}
