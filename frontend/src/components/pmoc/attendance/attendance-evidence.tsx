"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { uploadFiles, useUpload } from "@/hooks/api/use-transfer";
import { Button } from "@/components/ui/button";
import { pmocService } from "@/services/pmoc.service";
import type { PmocExecutionPreparation } from "@/types/pmoc";

export function AttendanceEvidence({
  preparation,
  planId,
  cycleId,
  assetId,
  onBusy,
}: {
  preparation: PmocExecutionPreparation;
  planId: string;
  cycleId: string;
  assetId: string;
  onBusy: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const execution = preparation.existingExecution;
  const [problems, setProblems] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const upload = useUpload<{ id: string }>(
    `/pmoc/equipment-executions/${execution?.id ?? ""}/evidence/upload`,
    {
      invalidate: [
        pmocService.keys.preparation(planId, cycleId, assetId),
        pmocService.keys.equipmentExecutions(planId, cycleId),
      ],
    },
  );
  const evidence = execution?.evidence ?? [];
  const limit = preparation.evidencePolicy.maximumPhotos;
  const allowed =
    preparation.allowedActions.includes("ADD_EVIDENCE") &&
    evidence.length < limit;
  async function send(files: File[]) {
    if (!files.length || sending) return;
    const remaining = limit - evidence.length;
    if (files.length > remaining) {
      setProblems([
        remaining === 1
          ? "Você pode adicionar mais uma imagem a esta execução."
          : `Você pode adicionar mais ${remaining} imagens a esta execução.`,
      ]);
      return;
    }
    setProblems([]);
    setSending(true);
    onBusy(true);
    try {
      const result = await uploadFiles(files, (file) => {
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
          throw new Error("Selecione imagens PNG, JPEG ou WebP.");
        if (!file.size || file.size > 10_000_000)
          throw new Error("A imagem deve ter até 10 MB e conter dados.");
        return upload.upload(file);
      });
      setProblems(
        result.failed.map(({ name, message }) => `${name} — ${message}`),
      );
    } finally {
      setSending(false);
      onBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">
          Evidências por imagem ({evidence.length}/{limit})
        </h4>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="Selecionar imagens de evidência"
          disabled={!allowed || sending}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void send(files);
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!allowed || sending}
          onClick={() => input.current?.click()}
        >
          {sending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ImagePlus className="size-4" />
          )}
          {sending ? "Enviando imagens…" : "Adicionar imagens"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Envie imagens do computador. PNG, JPEG ou WebP, até 10 MB por imagem.
      </p>
      {evidence.length ? (
        <ul className="space-y-2">
          {evidence.map((item) => (
            <li
              key={item.id}
              className="break-words rounded-lg bg-muted/40 p-3 text-sm"
            >
              {item.file.fileName}
              {item.caption ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.caption}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nenhuma imagem anexada.</p>
      )}
      {problems.length ? (
        <ul
          role="alert"
          className="space-y-1 break-words text-sm text-destructive"
        >
          {problems.map((problem, index) => (
            <li key={index}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
