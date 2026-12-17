"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FileDown, Loader2 } from "lucide-react";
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
import { exportAndSave } from "@/services/document-export.service";

const DAY_MS = 86_400_000;
type Period = { from: string; to: string };
const day = (instant: number) => new Date(instant).toISOString().slice(0, 10);

export function OperationPeriodDialog({
  customerId,
  customerLabel,
  timeZone,
  onClose,
}: {
  customerId: string;
  customerLabel: string;
  timeZone: string;
  onClose: () => void;
}) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const thisMonth = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = day(Date.parse(thisMonth) - DAY_MS);
  const shortcuts = [
    [
      "Últimos 7 dias",
      { from: day(Date.parse(today) - 6 * DAY_MS), to: today },
    ],
    ["Este mês", { from: thisMonth, to: today }],
    [
      "Mês anterior",
      { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    ],
  ] as const;
  const [period, setPeriod] = useState<Period>({ from: thisMonth, to: today });
  const [submitted, setSubmitted] = useState(false);
  const exportPdf = useMutation({
    mutationFn: (body: Period) =>
      exportAndSave({
        requestPath: `/customers/${encodeURIComponent(customerId)}/operation-period/exports`,
        body,
        fallbackName: "historico-os.pdf",
        timeoutMs: 300_000,
      }),
    onSuccess: onClose,
  });

  let problem: string | undefined;
  if (!period.from || !period.to) problem = "Informe as duas datas.";
  else if (period.from > period.to)
    problem = "A data final deve ser igual ou posterior à inicial.";
  else if (period.to > today)
    problem = "A data final não pode estar no futuro.";
  else if ((Date.parse(period.to) - Date.parse(period.from)) / DAY_MS + 1 > 31)
    problem = "Selecione um intervalo de até 31 dias, incluindo as duas datas.";
  const visibleProblem = submitted ? problem : undefined;

  function update(next: Period) {
    setPeriod(next);
    setSubmitted(false);
    exportPdf.reset();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !exportPdf.isPending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Relatório de atendimentos</DialogTitle>
          <DialogDescription>
            Exporte em PDF as ordens de serviço concluídas de {customerLabel}.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (exportPdf.isPending) return;
            setSubmitted(true);
            if (!problem) exportPdf.mutate(period);
          }}
        >
          <div className="flex flex-wrap gap-2">
            {shortcuts.map(([label, range]) => (
              <Button
                key={label}
                size="sm"
                variant="outline"
                type="button"
                disabled={exportPdf.isPending}
                onClick={() => update(range)}
              >
                {label}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="os-period-from">Data inicial</Label>
              <Input
                id="os-period-from"
                type="date"
                max={today}
                value={period.from}
                disabled={exportPdf.isPending}
                onChange={(event) =>
                  update({ ...period, from: event.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="os-period-to">Data final</Label>
              <Input
                id="os-period-to"
                type="date"
                min={period.from}
                max={today}
                value={period.to}
                disabled={exportPdf.isPending}
                onChange={(event) =>
                  update({ ...period, to: event.target.value })
                }
              />
            </div>
          </div>
          {visibleProblem ? (
            <p role="alert" className="text-sm text-destructive">
              {visibleProblem}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Até 31 dias corridos, no fuso {timeZone}. O filtro usa a data de
              conclusão, não a data agendada.
            </p>
          )}
          <MutationError error={exportPdf.error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={exportPdf.isPending}
              onClick={onClose}
            >
              Fechar
            </Button>
            <Button type="submit" disabled={exportPdf.isPending}>
              {exportPdf.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <FileDown className="size-4" aria-hidden />
              )}
              {exportPdf.isPending
                ? "Gerando relatório…"
                : "Gerar e baixar PDF"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
