"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, Download, Undo2 } from "lucide-react";

import { saveBlob } from "@/api/transfer";
import { MutationError } from "@/components/artifact-studio/mutation-error";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { notifySuccess } from "@/lib/notify";
import { pmocService } from "@/services/pmoc.service";
import { PmocReturnReportDialog } from "./report-return/pmoc-report-return";

export function PmocTechnicalReview({
  executionId,
  planId,
  cycleId,
  canApprove,
}: {
  executionId: string;
  planId: string;
  cycleId: string;
  canApprove: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [returning, setReturning] = useState(false);
  const queries = useQueryClient();
  const preview = useMutation({
    mutationFn: () => pmocService.technicalReviewPreview(executionId),
    onSuccess: (blob) =>
      saveBlob({
        blob,
        contentType: blob.type,
        fileName: "rascunho-execucao-pmoc.pdf",
        sha256: null,
      }),
  });
  const approve = useMutation({
    mutationFn: () => pmocService.approveExecutionArtifact(executionId),
    onSuccess: () => {
      setConfirming(false);
      void queries.invalidateQueries({
        queryKey: pmocService.keys.equipmentExecutions(planId, cycleId),
      });
      notifySuccess(
        "Relatório aprovado",
        "O PDF com a aprovação técnica está sendo gerado.",
      );
    },
  });
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium">Aguardando aprovação técnica</p>
      <p className="text-xs text-muted-foreground">
        O PDF final fica disponível após a revisão do responsável técnico desta
        execução.
      </p>
      {canApprove ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={preview.isPending}
              onClick={() => preview.mutate()}
            >
              <Download className="size-4" /> Baixar rascunho para revisar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!preview.isSuccess || approve.isPending}
              onClick={() => setConfirming(true)}
            >
              <ClipboardCheck className="size-4" /> Aprovar relatório
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!preview.isSuccess}
              onClick={() => setReturning(true)}
            >
              <Undo2 className="size-4" /> Devolver para correção
            </Button>
          </div>
          <PmocReturnReportDialog
            open={returning}
            onOpenChange={setReturning}
            planId={planId}
            cycleId={cycleId}
            executionId={executionId}
          />
          <MutationError error={preview.error} />
          <AlertDialog open={confirming} onOpenChange={setConfirming}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmar aprovação técnica</AlertDialogTitle>
                <AlertDialogDescription>
                  Ao aprovar, você confirma que revisou os dados e as evidências
                  desta execução. Sua assinatura, seu registro profissional e a
                  data da aprovação ficarão no relatório.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <MutationError error={approve.error} />
              <AlertDialogFooter>
                <AlertDialogCancel disabled={approve.isPending}>
                  Voltar
                </AlertDialogCancel>
                <Button
                  type="button"
                  disabled={approve.isPending}
                  onClick={() => approve.mutate()}
                >
                  Confirmar aprovação
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : null}
    </div>
  );
}
