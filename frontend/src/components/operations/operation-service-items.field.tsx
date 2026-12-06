"use client";

/**
 * Os itens de cada serviço da OS.
 *
 * Um bloco por serviço — o primário e, quando existe, o secundário — com o
 * que se cobra nele:
 *
 * - **serviços do catálogo** ("Produtos e Serviços", tipo Serviço): o nome e
 *   o preço vêm do cadastro; quantidade e valor podem ser ajustados;
 * - **outros serviços**: o que não está no catálogo, descrito à mão com o
 *   valor, por "Adicionar outro serviço".
 *
 * Com itens, o valor da OS é a soma — o formulário deixa de oferecer o valor
 * manual, e o servidor grava a soma.
 */
import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { Badge } from "@/components/ui/badge";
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
import { useCatalogItems } from "@/hooks/catalog/use-catalog";
import { useSession } from "@/providers/session-provider";
import type { CatalogItem } from "@/types/catalog";
import { operationKindLabel } from "./operation-badges";
import {
  amountToInput,
  serviceItemLineTotal,
  serviceItemsTotal,
  type ServiceItemDraft,
} from "./operation-wizard.model";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

let sequencia = 0;
export const newServiceItemKey = () => `item-${Date.now()}-${++sequencia}`;

export function OperationServiceItemsField({
  items,
  onChange,
  businessUnitId,
  primaryKind,
  secondaryKind,
}: {
  items: readonly ServiceItemDraft[];
  onChange: (items: ServiceItemDraft[]) => void;
  businessUnitId: string;
  primaryKind: string;
  /** Vazio quando a OS tem um serviço só. */
  secondaryKind?: string;
}) {
  const session = useSession();
  const canReadCatalog = session.hasPermission("catalog.read");
  const catalog = useCatalogItems({
    kind: "SERVICE",
    status: "ACTIVE",
    limit: 100,
    businessUnitId: businessUnitId || undefined,
  });
  const servicos = canReadCatalog ? (catalog.data?.data ?? []) : [];

  const slots: { slot: ServiceItemDraft["slot"]; title: string }[] = [
    {
      slot: "PRIMARY",
      title: secondaryKind
        ? `Serviço primário — ${operationKindLabel(primaryKind)}`
        : `Serviço — ${operationKindLabel(primaryKind)}`,
    },
    ...(secondaryKind
      ? [
          {
            slot: "SECONDARY" as const,
            title: `Serviço secundário — ${operationKindLabel(secondaryKind)}`,
          },
        ]
      : []),
  ];

  const update = (key: string, patch: Partial<ServiceItemDraft>) =>
    onChange(
      items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  const remove = (key: string) =>
    onChange(items.filter((item) => item.key !== key));
  const add = (item: Omit<ServiceItemDraft, "key">) =>
    onChange([...items, { ...item, key: newServiceItemKey() }]);

  const total = serviceItemsTotal(items);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">Serviços da OS</p>
        <p className="text-xs text-muted-foreground">
          Opcional. Escolha serviços já precificados em Produtos e Serviços ou
          adicione outros. Com serviços, o valor da OS é a soma deles.
        </p>
      </div>

      {slots.map(({ slot, title }) => (
        <ServiceBlock
          key={slot}
          title={title}
          items={items.filter((item) => item.slot === slot)}
          catalog={servicos}
          catalogState={
            !canReadCatalog
              ? "Seu perfil não tem acesso ao catálogo; adicione os serviços como outros serviços."
              : catalog.isPending
                ? "Carregando o catálogo…"
                : catalog.error
                  ? "O catálogo não carregou. Adicione como outro serviço ou tente de novo mais tarde."
                  : servicos.length === 0
                    ? "Nenhum serviço ativo no catálogo desta unidade."
                    : null
          }
          onAddCatalog={(produto) =>
            add({
              slot,
              catalogItemId: produto.id,
              description: produto.name,
              unit: produto.unit,
              quantity: "1",
              unitPrice: amountToInput(produto.salePrice),
            })
          }
          onAddOther={() =>
            add({
              slot,
              description: "",
              unit: "UN",
              quantity: "1",
              unitPrice: "",
            })
          }
          onUpdate={update}
          onRemove={remove}
        />
      ))}

      {items.length > 0 ? (
        <div className="flex items-center justify-between rounded-lg bg-surface-strong px-3 py-2">
          <span className="text-sm font-medium">Valor da OS</span>
          <span className="text-sm font-semibold tabular-nums">
            {brl.format(total)}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function ServiceBlock({
  title,
  items,
  catalog,
  catalogState,
  onAddCatalog,
  onAddOther,
  onUpdate,
  onRemove,
}: {
  title: string;
  items: readonly ServiceItemDraft[];
  catalog: readonly CatalogItem[];
  catalogState: string | null;
  onAddCatalog: (item: CatalogItem) => void;
  onAddOther: () => void;
  onUpdate: (key: string, patch: Partial<ServiceItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const id = useId();
  /* O seletor volta ao vazio depois de cada escolha: é um "adicionar". */
  const [escolha, setEscolha] = useState("");
  const subtotal = serviceItemsTotal(items);

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-lg border border-border p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p id={`${id}-title`} className="text-sm font-medium">
          {title}
        </p>
        {items.length > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            Subtotal {brl.format(subtotal)}
          </span>
        ) : null}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nenhum serviço adicionado.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.key}
              className="grid grid-cols-[1fr_auto] gap-2 rounded-md bg-surface-strong/60 p-2 sm:grid-cols-[minmax(0,1fr)_5rem_7rem_6.5rem_auto] sm:items-end"
            >
              <div className="col-span-2 space-y-1 sm:col-span-1">
                <Label htmlFor={`${item.key}-desc`} className="text-xs">
                  {item.catalogItemId ? "Serviço do catálogo" : "Outro serviço"}
                </Label>
                {item.catalogItemId ? (
                  <p
                    id={`${item.key}-desc`}
                    className="flex min-h-9 items-center gap-2 text-sm"
                  >
                    <span className="truncate">{item.description}</span>
                    <Badge variant="outline" className="shrink-0">
                      {item.unit}
                    </Badge>
                  </p>
                ) : (
                  <Input
                    id={`${item.key}-desc`}
                    value={item.description}
                    maxLength={255}
                    placeholder="Descreva o serviço"
                    onChange={(event) =>
                      onUpdate(item.key, { description: event.target.value })
                    }
                  />
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${item.key}-qty`} className="text-xs">
                  Qtd.
                </Label>
                <Input
                  id={`${item.key}-qty`}
                  inputMode="decimal"
                  value={item.quantity}
                  onChange={(event) =>
                    onUpdate(item.key, { quantity: event.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${item.key}-price`} className="text-xs">
                  Valor unit. (R$)
                </Label>
                <Input
                  id={`${item.key}-price`}
                  inputMode="decimal"
                  placeholder="0,00"
                  value={item.unitPrice}
                  onChange={(event) =>
                    onUpdate(item.key, { unitPrice: event.target.value })
                  }
                />
              </div>
              <div className="space-y-1 text-right">
                <span className="block text-xs text-muted-foreground">
                  Total
                </span>
                <span className="flex min-h-9 items-center justify-end text-sm tabular-nums">
                  {brl.format(serviceItemLineTotal(item))}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remover ${item.description || "serviço"}`}
                onClick={() => onRemove(item.key)}
                className="self-end"
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select
          value={escolha}
          onValueChange={(value) => {
            const produto = catalog.find((item) => item.id === value);
            if (produto) onAddCatalog(produto);
            setEscolha("");
          }}
          disabled={catalog.length === 0}
        >
          <SelectTrigger
            aria-label={`Adicionar serviço do catálogo em ${title}`}
            className="sm:flex-1"
          >
            <SelectValue placeholder="Adicionar serviço do catálogo" />
          </SelectTrigger>
          <SelectContent>
            {catalog.map((produto) => (
              <SelectItem key={produto.id} value={produto.id}>
                {produto.name}
                {produto.salePrice
                  ? ` — ${brl.format(Number(produto.salePrice))}`
                  : " — sem preço"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" variant="outline" onClick={onAddOther}>
          <Plus className="size-4" />
          Adicionar outro serviço
        </Button>
      </div>
      {catalogState ? (
        <p className="text-xs text-muted-foreground">{catalogState}</p>
      ) : null}
    </section>
  );
}
