"use client";

/**
 * Diálogos curtos da qualidade do ar: limite (RT), ação corretiva, encerramento
 * da ação e anulação da avaliação. Cada um envia um comando e fecha.
 */
import { useState, type ReactNode } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import {
  useDefinePmocAirQualityLimit,
  useOpenPmocAirQualityAction,
  useResolvePmocAirQualityAction,
  useVoidPmocAirQuality,
} from "@/hooks/pmoc/use-pmoc";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { useSession } from "@/providers/session-provider";
import type {
  PmocAirQualityAssessmentReadModel,
  PmocAirQualityMeasurementReadModel,
} from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";
import {
  formatMeasured,
  limitFromDraft,
  type LimitDraft,
} from "./air-quality.model";

const SEM_COMPROVACAO = "__none__";

function Shell({
  title,
  description,
  onClose,
  onSubmit,
  error,
  problem,
  pending,
  submitLabel,
  destructive,
  children,
}: {
  title: string;
  description: ReactNode;
  onClose: () => void;
  onSubmit: () => void;
  error: Parameters<typeof MutationError>[0]["error"];
  problem?: string | null;
  pending: boolean;
  submitLabel: string;
  destructive?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(aberto) => (!aberto ? onClose() : null)}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">{children}</div>
          {problem ? (
            <p className="text-sm text-destructive">{problem}</p>
          ) : null}
          <MutationError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              disabled={pending}
            >
              {pending ? "Salvando…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LimitDialog({
  planId,
  measurement: m,
  onClose,
}: {
  planId: string;
  measurement: PmocAirQualityMeasurementReadModel;
  onClose: () => void;
}) {
  const define = useDefinePmocAirQualityLimit(planId);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<LimitDraft>({
    min: m.limit?.min != null ? String(m.limit.min).replace(".", ",") : "",
    max: m.limit?.max != null ? String(m.limit.max).replace(".", ",") : "",
    reference: m.limit?.reference ?? "",
  });
  return (
    <Shell
      title={m.limit ? "Revisar limite" : "Definir limite"}
      description={
        <>
          {m.parameterLabel} em {m.environmentName}:{" "}
          <strong>{formatMeasured(m.value, m.unit)}</strong>. O limite vale para
          esta medição, na unidade do laudo ({m.unit}). A troca fica na trilha
          de auditoria do plano.
        </>
      }
      onClose={onClose}
      error={define.error}
      problem={problem}
      pending={define.isPending}
      submitLabel="Salvar limite"
      onSubmit={() => {
        const limit = limitFromDraft(draft);
        if (limit === undefined) {
          setProblem("Informe o mínimo, o máximo ou os dois.");
          return;
        }
        if (typeof limit === "string") {
          setProblem(limit);
          return;
        }
        setProblem(null);
        define.mutate({ measurementId: m.id, limit }, { onSuccess: onClose });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="aq-limit-min">Mínimo</Label>
          <Input
            id="aq-limit-min"
            inputMode="decimal"
            value={draft.min}
            onChange={(e) => setDraft({ ...draft, min: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="aq-limit-max">Máximo</Label>
          <Input
            id="aq-limit-max"
            inputMode="decimal"
            value={draft.max}
            onChange={(e) => setDraft({ ...draft, max: e.target.value })}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label required htmlFor="aq-limit-ref">
          Referência técnica
        </Label>
        <Input
          id="aq-limit-ref"
          value={draft.reference}
          maxLength={300}
          onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
          placeholder="Norma, edição e item — ou o critério do projeto"
        />
      </div>
    </Shell>
  );
}

export function OpenActionDialog({
  planId,
  measurement: m,
  onClose,
}: {
  planId: string;
  measurement: PmocAirQualityMeasurementReadModel;
  onClose: () => void;
}) {
  const open = useOpenPmocAirQualityAction(planId);
  const session = useSession();
  const userId = session.user?.id ?? null;
  const [description, setDescription] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [souResponsavel, setSouResponsavel] = useState(true);
  const curta = description.trim().length < 5;
  return (
    <Shell
      title="Abrir ação corretiva"
      description={
        <>
          {m.parameterLabel} em {m.environmentName} ficou fora da referência (
          {formatMeasured(m.value, m.unit)}). Descreva o que será feito.
        </>
      }
      onClose={onClose}
      error={open.error}
      problem={
        curta && description
          ? "Descreva a ação em ao menos 5 caracteres."
          : null
      }
      pending={open.isPending}
      submitLabel="Abrir ação"
      onSubmit={() => {
        if (curta) return;
        open.mutate(
          {
            measurementId: m.id,
            input: {
              description: description.trim(),
              ...(souResponsavel && userId
                ? { responsibleUserId: userId }
                : {}),
              ...(dueOn ? { dueOn } : {}),
            },
          },
          { onSuccess: onClose },
        );
      }}
    >
      <div className="space-y-1">
        <Label required htmlFor="aq-action-desc">
          Ação
        </Label>
        <Textarea
          id="aq-action-desc"
          rows={3}
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Ex.: aumentar a vazão de ar externo e limpar os filtros"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="aq-action-due">Prazo</Label>
          <Input
            id="aq-action-due"
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </div>
        {userId ? (
          <label className="flex items-center gap-2 self-end text-sm">
            <input
              type="checkbox"
              checked={souResponsavel}
              onChange={(e) => setSouResponsavel(e.target.checked)}
            />
            Eu sou o responsável
          </label>
        ) : null}
      </div>
    </Shell>
  );
}

export function ResolveActionDialog({
  planId,
  actionId,
  candidates,
  onClose,
}: {
  planId: string;
  actionId: string;
  /** Avaliações válidas do plano, posteriores à medição de origem. */
  candidates: PmocAirQualityAssessmentReadModel[];
  onClose: () => void;
}) {
  const resolve = useResolvePmocAirQualityAction(planId);
  const { formatDateTime } = useDateFormatters();
  const [resolution, setResolution] = useState("");
  const [verification, setVerification] = useState(SEM_COMPROVACAO);
  const curta = resolution.trim().length < 5;
  return (
    <Shell
      title="Encerrar ação corretiva"
      description="Registre o que foi feito. Se uma coleta posterior comprovou a correção, vincule-a."
      onClose={onClose}
      error={resolve.error}
      problem={
        curta && resolution
          ? "Descreva a resolução em ao menos 5 caracteres."
          : null
      }
      pending={resolve.isPending}
      submitLabel="Encerrar ação"
      onSubmit={() => {
        if (curta) return;
        resolve.mutate(
          {
            actionId,
            input: {
              resolution: resolution.trim(),
              ...(verification !== SEM_COMPROVACAO
                ? { verificationAssessmentId: verification }
                : {}),
            },
          },
          { onSuccess: onClose },
        );
      }}
    >
      <div className="space-y-1">
        <Label required htmlFor="aq-resolution">
          Resolução
        </Label>
        <Textarea
          id="aq-resolution"
          rows={3}
          maxLength={2000}
          value={resolution}
          onChange={(e) => setResolution(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="aq-verification">Comprovação</Label>
        <Select value={verification} onValueChange={setVerification}>
          <SelectTrigger id="aq-verification">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SEM_COMPROVACAO}>Sem nova coleta</SelectItem>
            {candidates.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                Coleta de {formatDateTime(a.collectedAt)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {candidates.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Nenhuma coleta posterior registrada neste plano.
          </p>
        ) : null}
      </div>
    </Shell>
  );
}

export function VoidAssessmentDialog({
  planId,
  assessment,
  onClose,
}: {
  planId: string;
  assessment: PmocAirQualityAssessmentReadModel;
  onClose: () => void;
}) {
  const anular = useVoidPmocAirQuality(planId);
  const { formatDateTime } = useDateFormatters();
  const [reason, setReason] = useState("");
  const curto = reason.trim().length < 5;
  return (
    <Shell
      title="Anular avaliação"
      description={
        <>
          A coleta de {formatDateTime(assessment.collectedAt)} continua visível,
          marcada como anulada, e deixa de contar no resumo. A anulação não pode
          ser desfeita.
        </>
      }
      onClose={onClose}
      error={anular.error}
      problem={
        curto && reason ? "Explique o motivo em ao menos 5 caracteres." : null
      }
      pending={anular.isPending}
      submitLabel="Anular avaliação"
      destructive
      onSubmit={() => {
        if (curto) return;
        anular.mutate(
          { assessmentId: assessment.id, reason: reason.trim() },
          { onSuccess: onClose },
        );
      }}
    >
      <div className="space-y-1">
        <Label required htmlFor="aq-void-reason">
          Motivo
        </Label>
        <Textarea
          id="aq-void-reason"
          rows={3}
          maxLength={1000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Ex.: laudo emitido para outro cliente"
        />
      </div>
    </Shell>
  );
}
