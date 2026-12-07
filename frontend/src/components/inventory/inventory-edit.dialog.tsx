"use client";

import { useAction } from "@/actions";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { notifySuccess } from "@/lib/notify";
import type { InventoryBalance } from "@/types/inventory";
import { InventoryMinimumForm } from "./inventory-minimum.dialog";
import { InventoryMovementForm } from "./inventory-movement.dialog";
import { InventoryTransferForm } from "./inventory-transfer.dialog";

export function InventoryEditDialog({
  balance,
  onOpenChange,
}: {
  balance: InventoryBalance;
  onOpenChange: (open: boolean) => void;
}) {
  const entry = useAction("catalog-item.stock-entry");
  const consumption = useAction("catalog-item.stock-consumption");
  const giveBack = useAction("catalog-item.stock-return");
  const transfer = useAction("catalog-item.stock-transfer");
  const minimum = useAction("catalog-item.stock-minimum");
  const adjustment = useAction("catalog-item.stock-adjustment");
  const operations = [
    { value: "ENTRY", label: "Entrada", allowed: entry.allowed },
    { value: "CONSUMPTION", label: "Consumo", allowed: consumption.allowed },
    { value: "RETURN", label: "Devolução", allowed: giveBack.allowed },
    {
      value: "TRANSFER",
      label: "Transferência entre unidades",
      allowed: transfer.allowed,
    },
    { value: "MINIMUM", label: "Estoque mínimo", allowed: minimum.allowed },
    {
      value: "ADJUSTMENT_IN",
      label: "Ajuste — sobra na contagem",
      allowed: adjustment.allowed,
    },
    {
      value: "ADJUSTMENT_OUT",
      label: "Ajuste — falta na contagem",
      allowed: adjustment.allowed,
    },
  ] as const;
  const available = operations.filter((operation) => operation.allowed);
  const done = () => onOpenChange(false);
  const success = () => notifySuccess("Estoque atualizado");

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <div className="space-y-1 pr-6">
          <p className="font-semibold">Editar estoque</p>
          <p className="text-sm text-muted-foreground">
            {balance.item.name} · {balance.businessUnit.name} ·{" "}
            {balance.item.unit}
          </p>
        </div>
        <Tabs defaultValue={available[0]?.value}>
          <TabsList
            className="w-full flex-wrap justify-start"
            aria-label="Operações de estoque"
          >
            {available.map((operation) => (
              <TabsTrigger key={operation.value} value={operation.value}>
                {operation.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {available.map((operation) => (
            <TabsContent key={operation.value} value={operation.value}>
              {operation.value === "MINIMUM" ? (
                <InventoryMinimumForm
                  balance={balance}
                  onDone={done}
                  onSuccess={success}
                />
              ) : operation.value === "TRANSFER" ? (
                <InventoryTransferForm
                  item={balance.item}
                  fromBusinessUnitId={balance.businessUnit.id}
                  currentOnHand={balance.onHand}
                  lockOrigin
                  onOpenChange={onOpenChange}
                  onSuccess={success}
                />
              ) : (
                <InventoryMovementForm
                  kind={operation.value}
                  showCurrentStockBelowQuantity={operation.value === "ENTRY"}
                  item={balance.item}
                  businessUnitId={balance.businessUnit.id}
                  currentOnHand={balance.onHand}
                  onOpenChange={onOpenChange}
                  onSuccess={success}
                />
              )}
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
