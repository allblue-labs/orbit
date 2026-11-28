"use client";

import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { lerCodigoPromocional } from "./promotion-code";

/**
 * Campo opcional de código promocional, compartilhado pela retomada do
 * pagamento e pelo catálogo de planos da mesma tela.
 */
export function PromotionCodeField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const ajuda = `${id}-ajuda`;
  const invalido = lerCodigoPromocional(value).estado === "INVALIDO";

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Código promocional (opcional)</Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        maxLength={32}
        placeholder="EX.: ORBIT-INICIO"
        aria-invalid={invalido || undefined}
        aria-describedby={ajuda}
        className="max-w-xs uppercase"
      />
      <p
        id={ajuda}
        className={
          invalido ? "text-xs text-destructive" : "text-xs text-muted-foreground"
        }
      >
        {invalido
          ? "Use de 3 a 32 letras, números ou hífens, começando por letra ou número."
          : "O desconto aparece na página de pagamento, se o código valer para o plano escolhido."}
      </p>
    </div>
  );
}
