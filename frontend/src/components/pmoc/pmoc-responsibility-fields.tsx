import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { PmocResponsibilityRecord } from "@/types/contracts/modules/pmoc/pmoc.read-models";

export function PmocResponsibilityFields({
  id,
  record,
  onRecordChange,
  reviewRequired,
  onReviewChange,
}: {
  id: string;
  record: PmocResponsibilityRecord | null;
  onRecordChange: (record: PmocResponsibilityRecord | null) => void;
  reviewRequired: boolean;
  onReviewChange: (required: boolean) => void;
}) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-medium">
        Responsabilidade técnica
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-kind`}>Documento de responsabilidade</Label>
          <Select
            value={record?.type ?? "none"}
            onValueChange={(type) =>
              onRecordChange(
                type === "ART" || type === "TRT" ? { type, number: "" } : null,
              )
            }
          >
            <SelectTrigger
              id={`${id}-kind`}
              aria-describedby={`${id}-kind-hint`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Não informado</SelectItem>
              <SelectItem value="ART">ART — engenheiro (CREA)</SelectItem>
              <SelectItem value="TRT">TRT — técnico (CFT)</SelectItem>
            </SelectContent>
          </Select>
          <p id={`${id}-kind-hint`} className="text-xs text-muted-foreground">
            O documento que o responsável técnico emitiu no conselho dele para
            este PMOC. Se ainda não tiver, deixe «Não informado».
          </p>
        </div>
        {record ? (
          <div className="space-y-2">
            <Label required htmlFor={`${id}-number`}>
              Número da {record.type}
            </Label>
            <Input
              id={`${id}-number`}
              value={record.number}
              required
              maxLength={100}
              placeholder="Como está impresso no documento"
              onChange={(event) =>
                onRecordChange({ ...record, number: event.target.value })
              }
            />
          </div>
        ) : null}
      </div>
      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id={`${id}-required`}
          checked={reviewRequired}
          onCheckedChange={onReviewChange}
          aria-describedby={`${id}-hint`}
        />
        <div className="space-y-1">
          <Label htmlFor={`${id}-required`}>
            Exigir aprovação técnica dos relatórios
          </Label>
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            O PDF final fica disponível após a aprovação do responsável técnico
            desta execução.
          </p>
        </div>
      </div>
    </fieldset>
  );
}
