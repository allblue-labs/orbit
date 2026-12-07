"use client";

/**
 * Os registros de conselho de um membro — CREA, CRT, CFT.
 *
 * Diferente das certificações (NR-35, cursos): o registro é o que habilita o
 * Responsável Técnico a responder por ART (CREA) ou TRT (CRT/CFT) no PMOC, e é
 * o número que o documento imprime ao lado da assinatura. Ao escolher o RT de
 * um plano, o documento de responsabilidade já vem sugerido a partir dele.
 *
 * Revogar não apaga: o registro fica no histórico e deixa de valer.
 */
import { useState } from "react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { ProfessionalCredentialSummary } from "@/components/professional/professional-presentation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useAddProfessionalCredential,
  useRevokeProfessionalCredential,
} from "@/hooks/workforce/use-workforce";
import type { ProfessionalCredential } from "@/types/workforce";

export const CREDENTIAL_TYPES = [
  { value: "CRT", label: "CRT — técnico (Conselho Regional dos Técnicos)" },
  { value: "CFT", label: "CFT — técnico (Conselho Federal dos Técnicos)" },
  { value: "CREA", label: "CREA — engenheiro" },
  { value: "OTHER", label: "Outro conselho" },
] as const satisfies readonly {
  value: ProfessionalCredential["type"];
  label: string;
}[];

export function ProfessionalCredentialsEditor({
  userId,
  credentials,
  canManage,
}: {
  userId: string;
  credentials: readonly ProfessionalCredential[];
  canManage: boolean;
}) {
  const adicionar = useAddProfessionalCredential(userId);
  const revogar = useRevokeProfessionalCredential();
  const [tipo, setTipo] = useState<ProfessionalCredential["type"]>("CRT");
  const [numero, setNumero] = useState("");
  const [uf, setUf] = useState("");

  const salvar = (event: React.FormEvent) => {
    event.preventDefault();
    adicionar.mutate(
      {
        type: tipo,
        registrationNumber: numero.trim(),
        ...(uf.trim() ? { region: uf.trim().toUpperCase() } : {}),
      },
      {
        onSuccess: () => {
          setNumero("");
          setUf("");
        },
      },
    );
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Registros profissionais (conselho)
      </p>
      {credentials.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nenhum registro cadastrado.
        </p>
      ) : (
        <ul className="space-y-1">
          {credentials.map((credential) => (
            <li
              key={credential.id}
              className="flex items-center justify-between gap-2"
            >
              <ProfessionalCredentialSummary credential={credential} />
              {canManage && credential.active ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={revogar.isPending}
                  onClick={() => revogar.mutate(credential.id)}
                >
                  Revogar
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <MutationError error={revogar.error} />

      {canManage ? (
        <form
          onSubmit={salvar}
          className="grid gap-2 border-t border-border pt-3 sm:grid-cols-[1.4fr_1fr_5rem_auto] sm:items-end"
        >
          <div className="space-y-1">
            <Label htmlFor={`credencial-tipo-${userId}`}>Conselho</Label>
            <Select
              value={tipo}
              onValueChange={(value) =>
                setTipo(value as ProfessionalCredential["type"])
              }
            >
              <SelectTrigger id={`credencial-tipo-${userId}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CREDENTIAL_TYPES.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label required htmlFor={`credencial-numero-${userId}`}>
              Número do registro
            </Label>
            <Input
              id={`credencial-numero-${userId}`}
              value={numero}
              maxLength={100}
              placeholder="Como está na carteira"
              onChange={(event) => setNumero(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`credencial-uf-${userId}`}>UF</Label>
            <Input
              id={`credencial-uf-${userId}`}
              value={uf}
              maxLength={2}
              placeholder="PE"
              onChange={(event) => setUf(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!numero.trim() || adicionar.isPending}
          >
            {adicionar.isPending ? "Salvando…" : "Adicionar registro"}
          </Button>
          <div className="sm:col-span-4">
            <MutationError error={adicionar.error} />
          </div>
        </form>
      ) : null}
    </div>
  );
}
