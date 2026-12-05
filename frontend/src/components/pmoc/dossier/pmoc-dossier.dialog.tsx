"use client";

/**
 * Dossiê da instalação para fiscalização.
 *
 * Um ZIP com o plano, os relatórios emitidos no período (os PDFs originais,
 * conferidos pelo hash), a qualidade do ar com laudos e ações corretivas, as
 * devoluções do RT e um índice SHA-256. O LEIA-ME lista o que falta — um
 * relatório não emitido aparece como pendência, não some do pacote.
 */
import { useState } from "react";
import { FolderArchive, Loader2 } from "lucide-react";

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
import { usePmocDossier } from "@/hooks/pmoc/use-pmoc";
import { useTimeZone } from "@/hooks/use-timezone";
import {
  defaultDossierPeriod,
  dossierPeriodProblem,
  todayIn,
} from "./dossier.model";

export function PmocDossierDialog({
  planId,
  planCode,
  open,
  onOpenChange,
}: {
  planId: string;
  planCode: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { timeZone } = useTimeZone();
  const today = todayIn(timeZone);
  const [period, setPeriod] = useState(() => defaultDossierPeriod(today));
  const dossier = usePmocDossier(planId);
  const problem = dossierPeriodProblem(period, today);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!dossier.isPending) onOpenChange(next);
        if (!next) dossier.reset();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Dossiê para fiscalização — {planCode}</DialogTitle>
          <DialogDescription>
            Um arquivo ZIP com o plano, os relatórios emitidos no período
            (originais, com SHA-256), a qualidade do ar, as devoluções do RT e a
            lista do que estiver pendente.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="dossie-inicio">De</Label>
            <Input
              id="dossie-inicio"
              type="date"
              value={period.from}
              max={today}
              onChange={(event) =>
                setPeriod((current) => ({
                  ...current,
                  from: event.target.value,
                }))
              }
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="dossie-fim">Até</Label>
            <Input
              id="dossie-fim"
              type="date"
              value={period.to}
              max={today}
              onChange={(event) =>
                setPeriod((current) => ({ ...current, to: event.target.value }))
              }
            />
          </div>
        </div>
        {problem ? (
          <p className="text-sm text-destructive">{problem}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Datas no fuso da unidade ({timeZone}), fim incluído. Períodos longos
            podem levar alguns minutos.
          </p>
        )}
        <MutationError error={dossier.error} />

        <DialogFooter>
          <Button
            variant="outline"
            disabled={dossier.isPending}
            onClick={() => onOpenChange(false)}
          >
            Fechar
          </Button>
          <Button
            disabled={problem !== null || dossier.isPending}
            onClick={() =>
              dossier.mutate(period, { onSuccess: () => onOpenChange(false) })
            }
          >
            {dossier.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <FolderArchive className="size-3.5" />
            )}
            {dossier.isPending ? "Montando dossiê…" : "Gerar e baixar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
