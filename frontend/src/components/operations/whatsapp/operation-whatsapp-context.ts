import type { OperationListItem } from "@/types/operations";
import { operationKindLabel } from "../operation-badges";
import type {
  WhatsappMessageKind,
  WhatsappOperationContext,
} from "./whatsapp-message";

/** "Rua das Flores, 10 - Boa Vista, Recife/PE" */
export function addressLine(
  address: OperationListItem["customerAddress"],
): string | null {
  if (!address) return null;
  const street = [address.street, address.number].filter(Boolean).join(", ");
  const city = [address.city, address.stateCode].filter(Boolean).join("/");
  return [street, address.district, city].filter(Boolean).join(" - ") || null;
}

/** O texto de conclusão vale para o concluído; o resto recebe o de agenda. */
export function whatsappKindFor(
  operation: Pick<OperationListItem, "status">,
): WhatsappMessageKind | null {
  if (operation.status === "CANCELLED") return null;
  return operation.status === "COMPLETED" ? "completed" : "scheduled";
}

export function operationWhatsappContext(
  operation: OperationListItem,
  timeZone: string,
): Omit<WhatsappOperationContext, "organizationName"> {
  return {
    customerName:
      operation.customer?.tradeName ?? operation.customer?.legalName ?? null,
    title: operation.title,
    kindLabel: operationKindLabel(operation.kind),
    reference: operation.serviceOrderCode ?? operation.code,
    scheduledStart: operation.scheduledStart,
    completedAt: operation.completedAt,
    timeZone,
    address: addressLine(operation.customerAddress),
    technicianName: operation.responsibleFieldTechnician?.displayName ?? null,
    assets: operation.assets.map((asset) => asset.name),
  };
}
