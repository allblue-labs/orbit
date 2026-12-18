"use client";

/**
 * Orbit Connect — caixa de oportunidades da empresa (CN-03).
 *
 * Solicitações diretas que consumidores enviaram a esta unidade pelo app.
 * A empresa lê o serviço, os detalhes, a descrição, as fotos e a região
 * aproximada; registra ciência ou recusa. Não é CRM: nada vira cliente,
 * orçamento ou OS automaticamente, e o consumidor não é identificado nesta
 * etapa (sem nome, contato ou endereço).
 *
 * CN-05: propostas versionadas e contratação na própria oportunidade; o
 * contato exato só aparece depois do aceite, para a empresa contratada.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Inbox,
  Loader2,
  MapPin,
  XCircle,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useApiMutation, useApiQuery } from "@/hooks/api";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/session-provider";
import { ConnectConversationPanel } from "./connect-conversation";
import { ConnectProposalsPanel } from "./connect-proposals";
import {
  connectService,
  type ConnectDeclineReason,
  type ConnectOpportunity,
  type ConnectOpportunityStatus,
  type ConnectTaxonomy,
} from "@/services/connect.service";

const STATUS_OPTIONS: { value: ConnectOpportunityStatus; label: string }[] = [
  { value: "DELIVERED", label: "Novas" },
  { value: "ACKNOWLEDGED", label: "Em análise" },
  { value: "DECLINED", label: "Recusadas" },
  { value: "EXPIRED", label: "Sem resposta" },
  { value: "CANCELLED", label: "Canceladas" },
];

const DECLINE_OPTIONS: { value: ConnectDeclineReason; label: string }[] = [
  { value: "OUTSIDE_AREA", label: "Fora da área de atendimento" },
  { value: "NO_CAPACITY", label: "Sem agenda no momento" },
  { value: "SERVICE_NOT_PROVIDED", label: "Serviço não realizado" },
  { value: "INSUFFICIENT_INFORMATION", label: "Informações insuficientes" },
  { value: "OTHER", label: "Outro motivo" },
];

const STATUS_TONE: Record<ConnectOpportunityStatus, string> = {
  DELIVERED: "bg-primary/15 text-primary",
  ACKNOWLEDGED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  DECLINED: "bg-muted text-muted-foreground",
  EXPIRED: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  CANCELLED: "bg-muted text-muted-foreground",
};

const ALL = "__all__";

/** UUID; qualquer outra coisa no parâmetro é ignorada. */
const OPPORTUNITY_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ConnectOpportunities({
  businessUnitId,
  taxonomy,
}: {
  businessUnitId: string | null;
  taxonomy: ConnectTaxonomy;
}) {
  const [status, setStatus] = useState<ConnectOpportunityStatus | undefined>();
  const [serviceCode, setServiceCode] = useState<string | undefined>();
  const [cursors, setCursors] = useState<string[]>([]);
  // Link de notificação: `?oportunidade=<id>` abre o detalhe. O id só
  // escolhe o que pedir à API — quem decide se a organização vê é ela.
  const linked = useSearchParams().get("oportunidade");
  const [selected, setSelected] = useState<string | null>(() =>
    linked && OPPORTUNITY_ID.test(linked) ? linked : null,
  );
  const cursor = cursors[cursors.length - 1];
  const filters = { status, serviceCode, cursor };
  const page = useApiQuery(
    connectService.keys.opportunities(businessUnitId, filters),
    (options) => connectService.opportunities(businessUnitId, filters, options),
    { refetchInterval: 60_000 },
  );
  // Não lidas por oportunidade: indicador da caixa (a conversa em si é
  // atualizada pelo painel aberto).
  const conversations = useApiQuery(
    connectService.keys.conversations(businessUnitId),
    (options) => connectService.conversations(businessUnitId, options),
    { refetchInterval: 30_000 },
  );
  const unread = new Map(
    (conversations.data?.items ?? []).map((c) => [
      c.recipientId,
      c.unreadCount,
    ]),
  );
  const { formatDateTime } = useDateFormatters();

  // Filtro novo: volta à primeira página e fecha o detalhe, que podia ser de
  // um item fora do filtro.
  const resetPaging = () => {
    setCursors([]);
    setSelected(null);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className="glass-panel space-y-4 rounded-xl p-4">
        <div className="flex flex-wrap gap-2">
          <Select
            value={status ?? ALL}
            onValueChange={(value) => {
              setStatus(
                value === ALL ? undefined : (value as ConnectOpportunityStatus),
              );
              resetPaging();
            }}
          >
            <SelectTrigger className="w-40" aria-label="Filtrar por situação">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas</SelectItem>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={serviceCode ?? ALL}
            onValueChange={(value) => {
              setServiceCode(value === ALL ? undefined : value);
              resetPaging();
            }}
          >
            <SelectTrigger className="w-56" aria-label="Filtrar por serviço">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os serviços</SelectItem>
              {taxonomy.services
                .filter((service) => !service.deprecated)
                .map((service) => (
                  <SelectItem key={service.code} value={service.code}>
                    {service.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>

        {page.isLoading ? (
          <div className="flex min-h-40 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : page.error ? (
          <MutationError error={page.error} />
        ) : (page.data?.items.length ?? 0) === 0 ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <Inbox className="size-6" />
            <p>Nenhuma oportunidade com estes filtros.</p>
            <p className="text-xs">
              Pedidos chegam quando o perfil está publicado e aceitando
              solicitações.
            </p>
          </div>
        ) : (
          <ul className="space-y-2" aria-label="Oportunidades recebidas">
            {page.data!.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setSelected(item.id)}
                  className={cn(
                    "w-full rounded-lg border p-3 text-left transition hover:bg-muted/50",
                    selected === item.id && "border-primary bg-muted/40",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {item.request.service.label}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-medium",
                        STATUS_TONE[item.status],
                      )}
                    >
                      {item.statusLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.request.code} · {formatDateTime(item.receivedAt)}
                    {item.request.localityLabel
                      ? ` · ${item.request.localityLabel}`
                      : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {!item.viewedAt && item.status === "DELIVERED" ? (
                      <Badge variant="secondary">Não aberta</Badge>
                    ) : null}
                    {unread.get(item.id) ? (
                      <Badge aria-label="Mensagens não lidas">
                        {unread.get(item.id) === 1
                          ? "1 mensagem nova"
                          : `${unread.get(item.id)} mensagens novas`}
                      </Badge>
                    ) : null}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={cursors.length === 0}
            onClick={() => setCursors((list) => list.slice(0, -1))}
          >
            Anteriores
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!page.data?.nextCursor}
            onClick={() =>
              page.data?.nextCursor &&
              setCursors((list) => [...list, page.data!.nextCursor!])
            }
          >
            Mais antigas
          </Button>
        </div>
      </section>

      {selected ? (
        <OpportunityDetail id={selected} />
      ) : (
        <section className="glass-panel flex min-h-60 items-center justify-center rounded-xl p-6 text-sm text-muted-foreground">
          Escolha uma oportunidade para ver os detalhes.
        </section>
      )}
    </div>
  );
}

function OpportunityDetail({ id }: { id: string }) {
  const session = useSession();
  const canRespond =
    session.hasPermission("connect.request.respond") &&
    session.hasCapability("connect.request.respond");
  const canPropose =
    session.hasPermission("connect.proposal.manage") &&
    session.hasCapability("connect.proposal.manage");
  const canConvert =
    session.hasPermission("connect.contract.convert") &&
    session.hasCapability("connect.contract.convert");
  const { formatDateTime } = useDateFormatters();
  const [declining, setDeclining] = useState(false);
  const detail = useApiQuery(connectService.keys.opportunity(id), (options) =>
    connectService.opportunity(id, options),
  );
  const acknowledge = useApiMutation(
    (opportunity: ConnectOpportunity) =>
      connectService.acknowledge(opportunity.id, opportunity.version),
    {
      invalidate: [connectService.keys.module()],
      notify:
        "Ciência registrada. O consumidor vê que a empresa está analisando.",
    },
  );

  if (detail.isLoading)
    return (
      <section className="glass-panel flex min-h-60 items-center justify-center rounded-xl p-6">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </section>
    );
  if (detail.error || !detail.data)
    return (
      <section className="glass-panel rounded-xl p-6">
        <MutationError error={detail.error} />
      </section>
    );
  const item = detail.data;
  const request = item.request;
  return (
    <section className="glass-panel space-y-5 rounded-xl p-6">
      <header className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {request.code} · {item.consumerLabel}
        </p>
        <h3 className="text-lg font-semibold">{request.service.label}</h3>
        <p className="text-sm text-muted-foreground">
          {[
            request.equipment?.label,
            request.equipmentCount ? `${request.equipmentCount} unid.` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-xs font-medium",
              STATUS_TONE[item.status],
            )}
          >
            {item.statusLabel}
          </span>
          {item.allowedActions.length ? (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="size-3.5" />
              Responder até {formatDateTime(item.respondBy)}
            </span>
          ) : null}
        </div>
      </header>

      {request.description !== null ? (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">Descrição do consumidor</h4>
          <p className="whitespace-pre-wrap text-sm">{request.description}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          A descrição e as fotos deixam de ficar disponíveis quando a
          oportunidade é encerrada.
        </p>
      )}

      {request.detailLines.length ? (
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {request.detailLines.map((line) => (
            <div key={line.key}>
              <dt className="text-xs text-muted-foreground">{line.label}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {request.localityLabel || request.approxLocation ? (
        <div className="flex items-start gap-2 text-sm">
          <MapPin className="mt-0.5 size-4 text-muted-foreground" />
          <div>
            <p>{request.localityLabel ?? "Região informada no app"}</p>
            {request.approxLocation ? (
              <p className="text-xs text-muted-foreground">
                Localização aproximada (precisão de ~
                {Math.round(request.approxLocation.precisionM / 100) / 10} km).
                O endereço só é compartilhado em etapas futuras, com autorização
                do consumidor.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {item.attachments?.length ? (
        <div className="space-y-2">
          <h4 className="flex items-center gap-1 text-sm font-medium">
            <ImageIcon className="size-4" /> Fotos
          </h4>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {item.attachments.map((photo) => (
              <PrivatePhoto key={photo.id} path={photo.contentPath} />
            ))}
          </div>
        </div>
      ) : null}

      {canRespond && item.allowedActions.length ? (
        <div className="flex flex-wrap gap-2">
          {item.allowedActions.includes("ACKNOWLEDGE") ? (
            <Button
              onClick={() => acknowledge.mutate(item)}
              disabled={acknowledge.isPending}
            >
              <CheckCircle2 className="mr-2 size-4" />
              Registrar ciência
            </Button>
          ) : null}
          {item.allowedActions.includes("DECLINE") ? (
            <Button variant="outline" onClick={() => setDeclining(true)}>
              <XCircle className="mr-2 size-4" />
              Recusar
            </Button>
          ) : null}
        </div>
      ) : null}
      {acknowledge.error ? <MutationError error={acknowledge.error} /> : null}
      <p className="text-xs text-muted-foreground">
        Ciência informa ao consumidor que a empresa está analisando; responder
        pela conversa ou enviar a primeira proposta também registra ciência.
      </p>

      <div className="border-t pt-4">
        <ConnectProposalsPanel
          opportunityId={item.id}
          opportunityOpen={
            item.status === "DELIVERED" || item.status === "ACKNOWLEDGED"
          }
          canPropose={canPropose}
          canConvert={canConvert}
        />
      </div>

      <div className="border-t pt-4">
        <ConnectConversationPanel
          opportunityId={item.id}
          canSend={canRespond}
        />
      </div>

      {item.history?.length ? (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Histórico</h4>
          <ol className="space-y-1 text-sm">
            {item.history.map((entry, index) => (
              <li key={`${entry.action}-${index}`} className="flex gap-2">
                <span className="text-muted-foreground">
                  {formatDateTime(entry.at)}
                </span>
                <span>
                  {entry.label}
                  {entry.reason && entry.action === "DECLINED"
                    ? ` — ${entry.reason}`
                    : ""}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <DeclineDialog
        opportunity={item}
        open={declining}
        onOpenChange={setDeclining}
      />
    </section>
  );
}

function DeclineDialog({
  opportunity,
  open,
  onOpenChange,
}: {
  opportunity: ConnectOpportunity;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState<ConnectDeclineReason>("NO_CAPACITY");
  const [note, setNote] = useState("");
  const decline = useApiMutation(
    () =>
      connectService.decline(opportunity.id, {
        expectedVersion: opportunity.version,
        reason,
        note: note.trim() || undefined,
      }),
    {
      invalidate: [connectService.keys.module()],
      notify: "Recusa registrada. O consumidor foi informado.",
      onSuccess: () => onOpenChange(false),
    },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Recusar a solicitação {opportunity.request.code}
          </DialogTitle>
          <DialogDescription>
            O consumidor verá que a empresa não pode atender e o motivo
            escolhido. A observação é opcional e também fica visível para ele.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>Motivo</Label>
            <Select
              value={reason}
              onValueChange={(value) =>
                setReason(value as ConnectDeclineReason)
              }
            >
              <SelectTrigger aria-label="Motivo da recusa">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DECLINE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="decline-note">Observação (opcional)</Label>
            <Textarea
              id="decline-note"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Sem dados pessoais ou contatos."
            />
          </div>
          {decline.error ? <MutationError error={decline.error} /> : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            onClick={() => decline.mutate()}
            disabled={decline.isPending}
          >
            Recusar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Foto privada: baixada com a sessão, exibida por URL local e liberada. */
function PrivatePhoto({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let local: string | null = null;
    connectService
      .attachment(path, controller.signal)
      .then((blob) => {
        local = URL.createObjectURL(blob);
        setUrl(local);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (local) URL.revokeObjectURL(local);
    };
  }, [path]);
  if (failed)
    return (
      <div className="flex aspect-square items-center justify-center rounded-lg border text-xs text-muted-foreground">
        Indisponível
      </div>
    );
  if (!url)
    return (
      <div className="flex aspect-square items-center justify-center rounded-lg border">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- blob local privado
    <img
      src={url}
      alt="Foto enviada pelo consumidor"
      className="aspect-square w-full rounded-lg border object-cover"
    />
  );
}
