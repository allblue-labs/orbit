"use client";

/**
 * Relatório devolvido pelo RT: o aviso, a correção, o reenvio e o histórico.
 *
 * A execução continua concluída — o que se corrige são os resultados do
 * roteiro e a observação. Cada correção fica registrada com antes e depois, e
 * o reenvio gera uma nova revisão do relatório; a devolvida não é apagada.
 */
import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, History, Send, Undo2, Wrench } from "lucide-react";

import { saveBlob } from "@/api/transfer";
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
  useCorrectPmocReport,
  usePmocExecutionPreparation,
  usePmocReportRevisions,
  useResubmitPmocReport,
  useReturnPmocReport,
} from "@/hooks/pmoc/use-pmoc";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { pmocService } from "@/services/pmoc.service";
import type {
  PmocEquipmentExecutionReadModel,
  PmocProcedureResult,
  PmocProcedureResults,
} from "@/types/contracts/modules/pmoc/pmoc.read-models";
import type { PmocCorrectionChange } from "@/types/contracts/modules/pmoc/pmoc-report-return.read-models";
import { PROCEDURE_RESULT_LABELS } from "../attendance/attendance.model";
import {
  RETURN_REASON_MIN,
  correctionPayload,
  initialResults,
} from "./report-return.model";

/* ------------------------------------------------------------------ */
/* RT: devolver                                                        */
/* ------------------------------------------------------------------ */

export function PmocReturnReportDialog({
  open,
  onOpenChange,
  planId,
  cycleId,
  executionId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  planId: string;
  cycleId: string;
  executionId: string;
}) {
  const devolver = useReturnPmocReport(planId, cycleId, executionId);
  const [motivo, setMotivo] = useState("");
  const curto = motivo.trim().length < RETURN_REASON_MIN;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Devolver para correção</DialogTitle>
          <DialogDescription>
            O relatório não será aprovado. Quem atendeu corrige os resultados ou
            a observação e reenvia; esta revisão fica guardada no histórico.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label required htmlFor="pmoc-return-reason">
            O que precisa ser corrigido
          </Label>
          <Textarea
            id="pmoc-return-reason"
            rows={4}
            maxLength={1000}
            value={motivo}
            onChange={(event) => setMotivo(event.target.value)}
            placeholder="Ex.: o dreno foi marcado como realizado, mas a foto mostra a bandeja obstruída."
          />
          <p className="text-xs text-muted-foreground">
            Ao menos {RETURN_REASON_MIN} caracteres. O motivo aparece para quem
            corrige e no relatório reenviado.
          </p>
        </div>
        <MutationError error={devolver.error} />
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            Voltar
          </Button>
          <Button
            type="button"
            disabled={curto || devolver.isPending}
            onClick={() =>
              devolver.mutate(motivo.trim(), {
                onSuccess: () => {
                  setMotivo("");
                  onOpenChange(false);
                },
              })
            }
          >
            <Undo2 className="size-4" /> Devolver relatório
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Quem atendeu: aviso, correção e reenvio                             */
/* ------------------------------------------------------------------ */

export function PmocReturnedReport({
  planId,
  cycleId,
  execution,
}: {
  planId: string;
  cycleId: string;
  execution: PmocEquipmentExecutionReadModel;
}) {
  const { formatDateTime } = useDateFormatters();
  const revisoes = usePmocReportRevisions(execution.id);
  const [corrigindo, setCorrigindo] = useState(false);
  const devolucao = execution.reportReturn;
  if (!devolucao) return null;
  const aberta = revisoes.data?.returns.find((item) => !item.resubmittedAt);
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/40 p-3">
      <p className="text-sm font-medium">
        Relatório devolvido para correção (revisão {devolucao.revision})
      </p>
      <p className="text-sm">{devolucao.reason}</p>
      <p className="text-xs text-muted-foreground">
        {devolucao.returnedBy ? `${devolucao.returnedBy.displayName} · ` : ""}
        {formatDateTime(devolucao.returnedAt)}
        {aberta?.corrections.length
          ? ` · ${aberta.corrections.length} correção(ões) registrada(s)`
          : ""}
      </p>
      {revisoes.data?.canCorrect ? (
        <Button size="sm" onClick={() => setCorrigindo(true)}>
          <Wrench className="size-4" /> Corrigir e reenviar
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">
          A correção é feita pelo técnico escalado ou pelo proprietário.
        </p>
      )}
      {corrigindo ? (
        <CorrectionDialog
          planId={planId}
          cycleId={cycleId}
          execution={execution}
          onClose={() => setCorrigindo(false)}
        />
      ) : null}
    </div>
  );
}

function CorrectionDialog({
  planId,
  cycleId,
  execution,
  onClose,
}: {
  planId: string;
  cycleId: string;
  execution: PmocEquipmentExecutionReadModel;
  onClose: () => void;
}) {
  const preparacao = usePmocExecutionPreparation(
    planId,
    cycleId,
    execution.asset.id,
  );
  const corrigir = useCorrectPmocReport(planId, cycleId, execution.id);
  const reenviar = useResubmitPmocReport(planId, cycleId, execution.id);
  const original = useMemo(() => initialResults(execution), [execution]);
  const [results, setResults] = useState<PmocProcedureResults>(original);
  const [notes, setNotes] = useState(execution.notes ?? "");
  const [resposta, setResposta] = useState("");
  const [problema, setProblema] = useState<string | null>(null);
  const grupos = preparacao.data?.procedureGroups ?? [];
  const keys = grupos.flatMap((grupo, g) =>
    grupo.items.map((_, i) => `${g}:${i}`),
  );
  const atualizar = (key: string, next: PmocProcedureResult) =>
    setResults({ ...results, [key]: next });

  return (
    <Dialog open onOpenChange={(aberto) => (!aberto ? onClose() : null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Corrigir relatório devolvido</DialogTitle>
          <DialogDescription>
            Motivo do RT: {execution.reportReturn?.reason}
          </DialogDescription>
        </DialogHeader>

        {preparacao.isPending ? (
          <p className="text-sm text-muted-foreground">Carregando roteiro…</p>
        ) : (
          <div className="space-y-4">
            {grupos.map((grupo, g) => (
              <section key={grupo.group} className="space-y-2">
                <h4 className="text-xs font-medium text-muted-foreground uppercase">
                  {grupo.group}
                </h4>
                {grupo.items.map((item, i) => {
                  const key = `${g}:${i}`;
                  const r = results[key];
                  return (
                    <div key={key} className="space-y-2 rounded-lg border p-3">
                      <Label htmlFor={`pmoc-fix-${key}`}>{item}</Label>
                      <Select
                        value={r?.status ?? ""}
                        onValueChange={(
                          status: PmocProcedureResult["status"],
                        ) => atualizar(key, { status, reason: r?.reason })}
                      >
                        <SelectTrigger id={`pmoc-fix-${key}`}>
                          <SelectValue placeholder="Pendente" />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(PROCEDURE_RESULT_LABELS).map(
                            ([status, label]) => (
                              <SelectItem key={status} value={status}>
                                {label}
                              </SelectItem>
                            ),
                          )}
                        </SelectContent>
                      </Select>
                      {r && r.status !== "PERFORMED" ? (
                        <Input
                          aria-label={`Justificativa — ${item}`}
                          placeholder="Justificativa obrigatória"
                          maxLength={500}
                          value={r.reason ?? ""}
                          onChange={(event) =>
                            atualizar(key, { ...r, reason: event.target.value })
                          }
                        />
                      ) : null}
                    </div>
                  );
                })}
              </section>
            ))}
            <div className="space-y-1">
              <Label htmlFor="pmoc-fix-notes">Observação</Label>
              <Textarea
                id="pmoc-fix-notes"
                rows={3}
                maxLength={1000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
            {problema ? (
              <p className="text-sm text-destructive">{problema}</p>
            ) : null}
            <MutationError error={corrigir.error} />
            <Button
              type="button"
              variant="outline"
              disabled={corrigir.isPending}
              onClick={() => {
                const payload = correctionPayload({
                  keys,
                  originalResults: original,
                  originalNotes: execution.notes,
                  results,
                  notes,
                });
                if (typeof payload === "string") return setProblema(payload);
                setProblema(null);
                corrigir.mutate(payload);
              }}
            >
              Salvar correção
            </Button>

            <div className="space-y-1 border-t pt-4">
              <Label required htmlFor="pmoc-fix-response">
                Resposta ao responsável técnico
              </Label>
              <Textarea
                id="pmoc-fix-response"
                rows={2}
                maxLength={1000}
                value={resposta}
                onChange={(event) => setResposta(event.target.value)}
                placeholder="O que foi corrigido, ou por que o registro estava certo."
              />
            </div>
            <MutationError error={reenviar.error} />
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Fechar
          </Button>
          <Button
            type="button"
            disabled={resposta.trim().length < 3 || reenviar.isPending}
            onClick={() =>
              reenviar.mutate(resposta.trim(), { onSuccess: onClose })
            }
          >
            <Send className="size-4" /> Reenviar ao RT
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Histórico de revisões                                               */
/* ------------------------------------------------------------------ */

export function describeChange(change: PmocCorrectionChange): string {
  return change.field === "notes"
    ? `Observação: "${change.before ?? "—"}" → "${change.after ?? "—"}"`
    : `${change.group} — ${change.item}: ${change.before} → ${change.after}`;
}

export function PmocReportHistory({ executionId }: { executionId: string }) {
  const [aberto, setAberto] = useState(false);
  const revisoes = usePmocReportRevisions(executionId, aberto);
  const { formatDateTime } = useDateFormatters();
  const baixar = useMutation({
    mutationFn: (artifactExecutionId: string) =>
      pmocService.reportRevisionPreview(executionId, artifactExecutionId),
    onSuccess: (blob) =>
      saveBlob({
        blob,
        contentType: blob.type,
        fileName: "revisao-relatorio-pmoc.pdf",
        sha256: null,
      }),
  });
  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => setAberto((v) => !v)}
      >
        <History className="size-4" />
        {aberto ? "Ocultar histórico de revisões" : "Histórico de revisões"}
      </Button>
      {aberto && revisoes.data ? (
        <ol className="space-y-3 rounded-lg border p-3 text-sm">
          {revisoes.data.returns.map((r) => (
            <li key={r.artifactExecutionId} className="space-y-1">
              <p className="font-medium">
                Revisão {r.revision} — devolvida
                {r.returnedBy ? ` por ${r.returnedBy.displayName}` : ""} em{" "}
                {formatDateTime(r.returnedAt)}
              </p>
              <p>{r.reason}</p>
              {r.corrections.length ? (
                <ul className="list-disc pl-5 text-xs text-muted-foreground">
                  {r.corrections.flatMap((entrada) =>
                    entrada.changes.map((c, i) => (
                      <li key={`${entrada.at}-${i}`}>
                        {describeChange(c)}
                        {entrada.byName ? ` (${entrada.byName})` : ""}
                      </li>
                    )),
                  )}
                </ul>
              ) : null}
              {r.resubmittedAt ? (
                <p className="text-xs text-muted-foreground">
                  Reenviada em {formatDateTime(r.resubmittedAt)}
                  {r.resubmittedBy ? ` por ${r.resubmittedBy.displayName}` : ""}
                  {r.response ? `: ${r.response}` : ""}
                </p>
              ) : (
                <p className="text-xs text-amber-400">Aguardando correção.</p>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={baixar.isPending}
                onClick={() => baixar.mutate(r.artifactExecutionId)}
              >
                <Download className="size-4" /> Revisão {r.revision} (PDF)
              </Button>
            </li>
          ))}
          {revisoes.data.current &&
          !revisoes.data.returns.some(
            (r) =>
              r.artifactExecutionId ===
              revisoes.data.current?.artifactExecutionId,
          ) ? (
            <li className="font-medium">
              Revisão {revisoes.data.current.revision} — atual
            </li>
          ) : null}
        </ol>
      ) : null}
      <MutationError error={baixar.error} />
    </div>
  );
}
