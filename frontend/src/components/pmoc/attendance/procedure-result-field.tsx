"use client";

/**
 * A resposta de uma atividade do roteiro, pelo tipo dela.
 *
 * De marcar: Realizado, Não realizado ou Não aplicável. Medição, anotação e
 * seleção (os itens do modelo de checklist da unidade): o campo é o próprio
 * registro — preencher já é Realizado — e as exceções continuam à mão, com
 * justificativa. Usada no atendimento e na correção do relatório devolvido.
 */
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
import { Textarea } from "@/components/ui/textarea";
import type {
  PmocProcedureField,
  PmocProcedureResult,
} from "@/types/contracts/modules/pmoc/pmoc.read-models";
import {
  PROCEDURE_RESULT_LABELS,
  formatMeasurement,
  parseMeasurement,
} from "./attendance.model";

const EXCEPTIONS = ["NOT_PERFORMED", "NOT_APPLICABLE"] as const;

export function ProcedureResultField({
  id,
  label,
  field,
  result,
  onChange,
}: {
  id: string;
  label: string;
  field: PmocProcedureField;
  result: PmocProcedureResult | undefined;
  /** `undefined` volta a atividade para pendente. */
  onChange: (next: PmocProcedureResult | undefined) => void;
}) {
  const excecao = result && result.status !== "PERFORMED";
  const justificativa = excecao ? (
    <>
      <Label htmlFor={`${id}-reason`}>Justificativa obrigatória</Label>
      <Input
        id={`${id}-reason`}
        value={result.reason ?? ""}
        maxLength={500}
        onChange={(event) =>
          onChange({ status: result.status, reason: event.target.value })
        }
      />
    </>
  ) : null;

  if (field.type === "CHECK")
    return (
      <>
        <Label htmlFor={id}>{label}</Label>
        <Select
          value={result?.status ?? ""}
          onValueChange={(status: PmocProcedureResult["status"]) =>
            onChange(
              status === "PERFORMED"
                ? { status }
                : { status, reason: result?.reason },
            )
          }
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder="Pendente" />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(PROCEDURE_RESULT_LABELS).map(([status, text]) => (
              <SelectItem key={status} value={status}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {justificativa}
      </>
    );

  const preencher = (value: string) =>
    onChange(value.trim() ? { status: "PERFORMED", value } : undefined);
  const valor = result?.status === "PERFORMED" ? result.value : undefined;
  const numeroInvalido =
    field.type === "NUMBER" &&
    valor !== undefined &&
    parseMeasurement(valor) === undefined;

  return (
    <>
      <Label htmlFor={id}>
        {label}
        {field.required ? null : (
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            opcional
          </span>
        )}
      </Label>
      {excecao ? null : field.type === "NUMBER" ? (
        <>
          <Input
            id={id}
            inputMode="decimal"
            placeholder="Valor medido"
            maxLength={16}
            value={formatMeasurement(valor)}
            aria-invalid={numeroInvalido || undefined}
            onChange={(event) => preencher(event.target.value)}
          />
          {numeroInvalido ? (
            <p className="text-xs text-destructive">
              Digite só o número, como 12,5.
            </p>
          ) : null}
        </>
      ) : field.type === "TEXT" ? (
        <Textarea
          id={id}
          rows={2}
          maxLength={500}
          placeholder="Descreva o que encontrou"
          value={typeof valor === "string" ? valor : ""}
          onChange={(event) => preencher(event.target.value)}
        />
      ) : (
        <Select
          value={typeof valor === "string" ? valor : ""}
          onValueChange={preencher}
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder="Escolha" />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <div className="flex flex-wrap gap-2">
        {EXCEPTIONS.map((status) => (
          <Button
            key={status}
            type="button"
            size="sm"
            variant={result?.status === status ? "secondary" : "outline"}
            aria-pressed={result?.status === status}
            onClick={() =>
              onChange(
                result?.status === status
                  ? undefined
                  : { status, reason: excecao ? result.reason : undefined },
              )
            }
          >
            {PROCEDURE_RESULT_LABELS[status]}
          </Button>
        ))}
      </div>
      {justificativa}
    </>
  );
}
