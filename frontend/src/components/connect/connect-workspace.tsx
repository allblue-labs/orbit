"use client";

/**
 * Orbit Connect — área profissional no portal web (CN-02, CN-03).
 *
 * Aqui a empresa adere, monta o perfil comercial, o catálogo HVAC-R, as
 * certificações declaradas e os horários, e decide quando publicar, pausar
 * ou despublicar. O portal NÃO tem mapa nem descoberta pública: a
 * localização e as áreas de atendimento são definidas no app (com mapa e
 * GPS), e aqui aparecem só como resumo em texto.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  BadgeCheck,
  CheckCircle2,
  CircleDashed,
  Eye,
  History,
  Loader2,
  MapPin,
  PauseCircle,
  PlayCircle,
  Rocket,
  ShieldAlert,
  Smartphone,
  Store,
  Undo2,
  Upload,
} from "lucide-react";

import { MutationError } from "@/components/artifact-studio/mutation-error";
import { ConnectOpportunities } from "@/components/connect/connect-opportunities";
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
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useApiMutation, useApiQuery } from "@/hooks/api";
import { useDateFormatters } from "@/hooks/use-date-formatters";
import { ApiError } from "@/lib/api-error";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/session-provider";
import { useActiveScope } from "@/providers/use-active-scope";
import {
  connectService,
  type BusinessHoursInterval,
  type ConnectCommercialMode,
  type ConnectCompanyProfile,
  type ConnectIneligibleReason,
  type ConnectProfileStatus,
  type ConnectServiceEntry,
  type ConnectServiceMode,
  type ConnectTaxonomy,
  type ConnectTransition,
  type ConnectWeekday,
} from "@/services/connect.service";

const STATUS: Record<ConnectProfileStatus, { label: string; tone: string }> = {
  DRAFT: { label: "Rascunho", tone: "bg-muted text-muted-foreground" },
  PUBLISHED: {
    label: "Publicado",
    tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  PAUSED: {
    label: "Pausado",
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  UNPUBLISHED: {
    label: "Despublicado",
    tone: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
  },
};

const VISIBILITY: Record<
  ConnectCompanyProfile["visibility"]["reason"],
  string
> = {
  VISIBLE: "Visível no mapa do Orbit Connect",
  PAUSED: "Pausado — fora do mapa até você retomar",
  NOT_PUBLISHED: "Fora do mapa — o perfil não está publicado",
  INELIGIBLE: "Fora do mapa — a assinatura atual não inclui o Connect",
};

const INELIGIBLE: Record<ConnectIneligibleReason, string> = {
  SUBSCRIPTION_INACTIVE:
    "A assinatura não está ativa. Regularize o plano para publicar.",
  PLAN_EXCLUDES_CONNECT: "O plano contratado não inclui o Orbit Connect.",
  ORGANIZATION_SUSPENDED: "A organização está suspensa.",
  ORGANIZATION_CLOSED: "A organização foi encerrada.",
  UNIT_INACTIVE: "Esta unidade está inativa.",
};

const MISSING: Record<string, string> = {
  displayName: "Nome comercial",
  description: "Descrição (pelo menos 30 caracteres)",
  specialties: "Ao menos uma especialidade",
  services: "Ao menos um serviço no catálogo",
  businessHours: "Horário de atendimento (ou atendimento 24 h)",
  coverage: "Área de atendimento (defina no app)",
  storefront: "Endereço do estabelecimento (defina no app)",
};

const SERVICE_MODES: { value: ConnectServiceMode; label: string }[] = [
  { value: "ON_SITE", label: "Atendimento no local do cliente" },
  { value: "STOREFRONT", label: "Estabelecimento aberto ao público" },
  { value: "BOTH", label: "Os dois" },
];

const WEEKDAYS: { value: ConnectWeekday; label: string }[] = [
  { value: "MON", label: "Segunda" },
  { value: "TUE", label: "Terça" },
  { value: "WED", label: "Quarta" },
  { value: "THU", label: "Quinta" },
  { value: "FRI", label: "Sexta" },
  { value: "SAT", label: "Sábado" },
  { value: "SUN", label: "Domingo" },
];

const ACTION_LABEL: Record<string, string> = {
  CREATED: "Adesão (rascunho criado)",
  PUBLISHED: "Publicado",
  REPUBLISHED: "Alterações publicadas",
  PAUSED: "Pausado",
  RESUMED: "Retomado",
  UNPUBLISHED: "Despublicado",
};

const money = (cents: number | null) =>
  cents == null
    ? ""
    : (cents / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ConnectWorkspace() {
  const session = useSession();
  const canManageProfile =
    session.hasPermission("connect.profile.read") &&
    session.hasCapability("connect.profile.read");
  // Sem o perfil, a tela é só a caixa de oportunidades (CN-03): ninguém
  // precisa gerenciar a presença comercial para atender um pedido.
  if (!canManageProfile) return <OpportunitiesOnly />;
  return <ProfileWorkspace />;
}

/** Atendimento sem gestão do perfil: a caixa, e nada do que exige o perfil. */
function OpportunitiesOnly() {
  const session = useSession();
  const { businessUnitId } = useActiveScope();
  const taxonomy = useApiQuery(
    connectService.keys.taxonomy(),
    (options) => connectService.taxonomy(options),
    { staleTime: 60 * 60 * 1000 },
  );
  if (!session.hasCapability("connect.request.read"))
    return (
      <section className="glass-panel rounded-xl p-6 text-sm text-muted-foreground">
        O plano atual não inclui as oportunidades do Orbit Connect.
      </section>
    );
  if (taxonomy.isLoading) return <PanelSkeleton />;
  if (taxonomy.error)
    return (
      <section className="glass-panel rounded-xl p-6">
        <MutationError error={taxonomy.error} />
      </section>
    );
  if (!taxonomy.data) return null;
  return (
    <ConnectOpportunities
      businessUnitId={businessUnitId}
      taxonomy={taxonomy.data}
    />
  );
}

function ProfileWorkspace() {
  const { businessUnitId } = useActiveScope();
  const eligibility = useApiQuery(
    connectService.keys.eligibility(businessUnitId),
    (options) => connectService.eligibility(businessUnitId, options),
  );
  const taxonomy = useApiQuery(
    connectService.keys.taxonomy(),
    (options) => connectService.taxonomy(options),
    { staleTime: 60 * 60 * 1000 },
  );
  const hasProfile = Boolean(eligibility.data?.profile);
  const profile = useApiQuery(
    connectService.keys.profile(businessUnitId),
    (options) => connectService.profile(businessUnitId, options),
    { enabled: hasProfile },
  );

  if (eligibility.isLoading || taxonomy.isLoading) return <PanelSkeleton />;
  if (eligibility.error || taxonomy.error)
    return (
      <section className="glass-panel rounded-xl p-6">
        <MutationError error={eligibility.error ?? taxonomy.error} />
      </section>
    );
  if (!eligibility.data || !taxonomy.data) return null;
  if (!hasProfile)
    return (
      <JoinPanel
        businessUnitId={businessUnitId}
        eligible={eligibility.data.eligible}
        reasons={eligibility.data.reasons}
      />
    );
  if (profile.isLoading || !profile.data) return <PanelSkeleton />;
  return (
    <ProfileManager
      businessUnitId={businessUnitId}
      profile={profile.data}
      taxonomy={taxonomy.data}
    />
  );
}

function PanelSkeleton() {
  return (
    <section className="glass-panel flex min-h-48 items-center justify-center rounded-xl p-6">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </section>
  );
}

function JoinPanel({
  businessUnitId,
  eligible,
  reasons,
}: {
  businessUnitId: string | null;
  eligible: boolean;
  reasons: ConnectIneligibleReason[];
}) {
  const join = useApiMutation(() => connectService.join(businessUnitId), {
    invalidate: [connectService.keys.module()],
    notify: "Rascunho criado. Nada foi publicado ainda.",
  });
  return (
    <section className="glass-panel grid gap-6 rounded-xl p-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Store className="size-5 text-primary" />
          <h2 className="text-lg font-semibold">
            Apareça para quem procura climatização e refrigeração
          </h2>
        </div>
        <p className="text-sm text-muted-foreground">
          O Orbit Connect mostra empresas HVAC-R no mapa do app para quem
          precisa de instalação, manutenção, PMOC e laudos. A participação é
          voluntária: você monta o perfil comercial, revisa a pré-visualização e
          só então decide publicar.
        </p>
        <ul className="space-y-2 text-sm">
          {[
            "Nada do cadastro interno é publicado sem você escolher.",
            "CNPJ, contatos e endereço da empresa não aparecem no perfil.",
            "Base de atendimento aparece de forma aproximada — ou não aparece.",
            "Você pode pausar ou despublicar a qualquer momento.",
          ].map((line) => (
            <li key={line} className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
              {line}
            </li>
          ))}
        </ul>
        {eligible ? null : (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>
              {reasons.map((reason) => INELIGIBLE[reason]).join(" ")} Você pode
              preparar o rascunho agora e publicar quando estiver regular.
            </span>
          </div>
        )}
        <MutationError error={join.error} />
        <Button onClick={() => join.mutate()} disabled={join.isPending}>
          {join.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Rocket className="size-4" />
          )}
          Aderir e criar rascunho
        </Button>
      </div>
      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        <p className="mb-2 flex items-center gap-2 font-medium text-foreground">
          <Smartphone className="size-4" /> No app Orbit
        </p>
        A localização comercial e as áreas de atendimento são definidas no
        aplicativo, com mapa e GPS. Aqui no portal você acompanha um resumo.
      </div>
    </section>
  );
}

/**
 * Cada formulário é remontado quando o servidor devolve uma nova versão do
 * perfil (`key={profile.version}`): o estado local nasce do dado salvo, sem
 * efeitos de ressincronização.
 */
function ProfileManager({
  businessUnitId,
  profile,
  taxonomy,
}: {
  businessUnitId: string | null;
  profile: ConnectCompanyProfile;
  taxonomy: ConnectTaxonomy;
}) {
  const session = useSession();
  // CN-03: pedidos recebidos. Leitura é permissão própria, separada da
  // gestão do perfil; quem só gerencia o perfil não vê a caixa.
  const canReadOpportunities =
    session.hasPermission("connect.request.read") &&
    session.hasCapability("connect.request.read");
  return (
    <div className="space-y-6">
      <StatusPanel businessUnitId={businessUnitId} profile={profile} />
      <Tabs
        defaultValue={canReadOpportunities ? "oportunidades" : "perfil"}
        className="space-y-4"
      >
        <TabsList className="flex-wrap">
          {canReadOpportunities ? (
            <TabsTrigger value="oportunidades">Oportunidades</TabsTrigger>
          ) : null}
          <TabsTrigger value="perfil">Perfil</TabsTrigger>
          <TabsTrigger value="catalogo">Catálogo</TabsTrigger>
          <TabsTrigger value="certificacoes">Certificações</TabsTrigger>
          <TabsTrigger value="horarios">Horários</TabsTrigger>
          <TabsTrigger value="areas">Áreas</TabsTrigger>
          <TabsTrigger value="previa">Pré-visualização</TabsTrigger>
          <TabsTrigger value="historico">Histórico</TabsTrigger>
        </TabsList>
        {canReadOpportunities ? (
          <TabsContent value="oportunidades">
            <ConnectOpportunities
              businessUnitId={businessUnitId}
              taxonomy={taxonomy}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="perfil">
          <ProfileForm
            key={profile.version}
            businessUnitId={businessUnitId}
            profile={profile}
            taxonomy={taxonomy}
          />
        </TabsContent>
        <TabsContent value="catalogo">
          <CatalogForm
            key={profile.version}
            businessUnitId={businessUnitId}
            profile={profile}
            taxonomy={taxonomy}
          />
        </TabsContent>
        <TabsContent value="certificacoes">
          <CertificationsForm
            key={profile.version}
            businessUnitId={businessUnitId}
            profile={profile}
            taxonomy={taxonomy}
          />
        </TabsContent>
        <TabsContent value="horarios">
          <HoursForm
            key={profile.version}
            businessUnitId={businessUnitId}
            profile={profile}
          />
        </TabsContent>
        <TabsContent value="areas">
          <AreasSummary profile={profile} />
        </TabsContent>
        <TabsContent value="previa">
          <PreviewPanel businessUnitId={businessUnitId} />
        </TabsContent>
        <TabsContent value="historico">
          <HistoryPanel businessUnitId={businessUnitId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function useProfileMutation<TInput>(
  fn: (input: TInput) => Promise<ConnectCompanyProfile>,
  notify: string,
) {
  return useApiMutation(fn, {
    invalidate: [connectService.keys.module()],
    notify,
  });
}

function StatusPanel({
  businessUnitId,
  profile,
}: {
  businessUnitId: string | null;
  profile: ConnectCompanyProfile;
}) {
  const transition = useProfileMutation(
    (action: ConnectTransition) =>
      connectService.transition(businessUnitId, action, {
        expectedVersion: profile.version,
      }),
    "Perfil atualizado.",
  );
  const status = STATUS[profile.status];
  const canPublish = profile.completeness.ready && profile.eligibility.eligible;
  const publishLabel =
    profile.status === "PUBLISHED" || profile.status === "PAUSED"
      ? "Publicar alterações"
      : "Publicar";
  const showPublish =
    profile.status === "DRAFT" ||
    profile.status === "UNPUBLISHED" ||
    profile.hasUnpublishedChanges;

  return (
    <section className="glass-panel rounded-xl p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{profile.displayName}</h2>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-medium",
                status.tone,
              )}
            >
              {status.label}
            </span>
            {profile.hasUnpublishedChanges && profile.publication ? (
              <Badge variant="outline">Alterações não publicadas</Badge>
            ) : null}
          </div>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Eye className="size-4" />
            {VISIBILITY[profile.visibility.reason]}
          </p>
          <p className="text-xs text-muted-foreground">
            Endereço público: <span className="font-mono">/{profile.slug}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {showPublish ? (
            <Button
              onClick={() => transition.mutate("publish")}
              disabled={!canPublish || transition.isPending}
            >
              <Rocket className="size-4" /> {publishLabel}
            </Button>
          ) : null}
          {profile.status === "PUBLISHED" ? (
            <Button
              variant="outline"
              onClick={() => transition.mutate("pause")}
              disabled={transition.isPending}
            >
              <PauseCircle className="size-4" /> Pausar
            </Button>
          ) : null}
          {profile.status === "PAUSED" ? (
            <Button
              variant="outline"
              onClick={() => transition.mutate("resume")}
              disabled={!profile.eligibility.eligible || transition.isPending}
            >
              <PlayCircle className="size-4" /> Retomar
            </Button>
          ) : null}
          {profile.status === "PUBLISHED" || profile.status === "PAUSED" ? (
            <Button
              variant="ghost"
              onClick={() => transition.mutate("unpublish")}
              disabled={transition.isPending}
            >
              <Undo2 className="size-4" /> Despublicar
            </Button>
          ) : null}
        </div>
      </div>
      <MutationError error={transition.error} className="mt-4" />
      {!profile.eligibility.eligible ? (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
          {profile.eligibility.reasons
            .map((reason) => INELIGIBLE[reason])
            .join(" ")}{" "}
          Seus dados e o histórico ficam guardados.
        </div>
      ) : null}
      {!profile.completeness.ready ? (
        <div className="mt-4">
          <p className="mb-2 text-sm font-medium">Para publicar, falta:</p>
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
            {profile.completeness.missing.map((item) => (
              <li key={item} className="flex items-center gap-2">
                <CircleDashed className="size-4 text-muted-foreground" />
                {MISSING[item] ?? item}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Chips({
  items,
  selected,
  onToggle,
}: {
  items: { code: string; label: string; deprecated?: boolean }[];
  selected: string[];
  onToggle: (code: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {items
        .filter((item) => !item.deprecated || selected.includes(item.code))
        .map((item) => {
          const active = selected.includes(item.code);
          return (
            <button
              key={item.code}
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(item.code)}
              className={cn(
                "rounded-full border px-3 py-1 text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              {item.label}
            </button>
          );
        })}
    </div>
  );
}

const toggle = (list: string[], code: string) =>
  list.includes(code) ? list.filter((c) => c !== code) : [...list, code];

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint ? (
          <span className="text-xs text-muted-foreground">{hint}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function ProfileForm({
  businessUnitId,
  profile,
  taxonomy,
}: {
  businessUnitId: string | null;
  profile: ConnectCompanyProfile;
  taxonomy: ConnectTaxonomy;
}) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [headline, setHeadline] = useState(profile.headline ?? "");
  const [description, setDescription] = useState(profile.description ?? "");
  const [slug, setSlug] = useState(profile.slug);
  const [segments, setSegments] = useState(profile.segments);
  const [specialties, setSpecialties] = useState(profile.specialties);
  const [serviceMode, setServiceMode] = useState(profile.serviceMode);
  const [accepting, setAccepting] = useState(profile.acceptingRequests);
  const [brandColor, setBrandColor] = useState(profile.brandColor);

  const save = useProfileMutation(
    () =>
      connectService.update(businessUnitId, {
        expectedVersion: profile.version,
        displayName: displayName.trim(),
        headline: headline.trim() || null,
        description: description.trim() || null,
        segments,
        specialties,
        serviceMode,
        acceptingRequests: accepting,
        brandColor,
        ...(profile.slugLocked || slug === profile.slug ? {} : { slug }),
      }),
    "Rascunho salvo.",
  );
  const logo = useProfileMutation(
    (dataUri: string) =>
      connectService.setLogo(businessUnitId, {
        expectedVersion: profile.version,
        dataUri,
      }),
    "Logotipo atualizado.",
  );

  return (
    <section className="glass-panel space-y-6 rounded-xl p-6">
      <div className="flex flex-wrap items-center gap-4">
        <div
          className="flex size-16 items-center justify-center overflow-hidden rounded-xl border bg-muted"
          style={brandColor ? { borderColor: brandColor } : undefined}
        >
          {profile.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL assinada do storage
            <img
              src={profile.logoUrl}
              alt="Logotipo"
              className="size-full object-cover"
            />
          ) : (
            <Store className="size-6 text-muted-foreground" />
          )}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/50">
          {logo.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Upload className="size-4" />
          )}
          Trocar logotipo
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (file) logo.mutate(await readFile(file));
              event.target.value = "";
            }}
          />
        </label>
        <div className="flex items-center gap-1.5" aria-label="Cor da marca">
          {taxonomy.brandColors.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`Cor ${color}`}
              aria-pressed={brandColor === color}
              onClick={() => setBrandColor(color)}
              className={cn(
                "size-6 rounded-full border-2",
                brandColor === color
                  ? "border-foreground"
                  : "border-transparent",
              )}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
      </div>
      <MutationError error={logo.error} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome comercial" htmlFor="connect-name">
          <Input
            id="connect-name"
            value={displayName}
            maxLength={120}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </Field>
        <Field
          label="Endereço público"
          htmlFor="connect-slug"
          hint={profile.slugLocked ? "Fixo após a 1ª publicação" : undefined}
        >
          <Input
            id="connect-slug"
            value={slug}
            disabled={profile.slugLocked}
            maxLength={80}
            onChange={(event) =>
              setSlug(
                event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
              )
            }
          />
        </Field>
      </div>
      <Field
        label="Chamada"
        htmlFor="connect-headline"
        hint={`${headline.length}/160`}
      >
        <Input
          id="connect-headline"
          value={headline}
          maxLength={160}
          placeholder="Ex.: Climatização residencial e comercial com PMOC"
          onChange={(event) => setHeadline(event.target.value)}
        />
      </Field>
      <Field
        label="Descrição"
        htmlFor="connect-description"
        hint={`${description.length}/2000`}
      >
        <Textarea
          id="connect-description"
          rows={5}
          maxLength={2000}
          value={description}
          placeholder="Conte o que a empresa faz, há quanto tempo e como atende. Não inclua telefone ou e-mail: os contatos chegam pelos pedidos do Connect."
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <Field label="Especialidades">
        <Chips
          items={taxonomy.specialties}
          selected={specialties}
          onToggle={(code) => setSpecialties((list) => toggle(list, code))}
        />
      </Field>
      <Field label="Segmentos atendidos">
        <Chips
          items={taxonomy.segments}
          selected={segments}
          onToggle={(code) => setSegments((list) => toggle(list, code))}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Como atende" htmlFor="connect-mode">
          <Select
            value={serviceMode}
            onValueChange={(value) =>
              setServiceMode(value as ConnectServiceMode)
            }
          >
            <SelectTrigger id="connect-mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SERVICE_MODES.map((mode) => (
                <SelectItem key={mode.value} value={mode.value}>
                  {mode.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
          <span>
            Disponível para receber solicitações
            <span className="block text-xs text-muted-foreground">
              Os pedidos pelo Connect chegam numa próxima etapa.
            </span>
          </span>
          <Switch checked={accepting} onCheckedChange={setAccepting} />
        </label>
      </div>
      <MutationError error={save.error} />
      <Button onClick={() => save.mutate(undefined)} disabled={save.isPending}>
        {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
        Salvar rascunho
      </Button>
    </section>
  );
}

function CatalogForm({
  businessUnitId,
  profile,
  taxonomy,
}: {
  businessUnitId: string | null;
  profile: ConnectCompanyProfile;
  taxonomy: ConnectTaxonomy;
}) {
  const [entries, setEntries] = useState<ConnectServiceEntry[]>(
    profile.services,
  );
  const byCode = useMemo(
    () => new Map(entries.map((entry) => [entry.serviceCode, entry])),
    [entries],
  );
  const categories = taxonomy.serviceCategories;
  const save = useProfileMutation(
    () =>
      connectService.services(businessUnitId, {
        expectedVersion: profile.version,
        services: entries,
      }),
    "Catálogo salvo.",
  );
  const patch = (code: string, change: Partial<ConnectServiceEntry>) =>
    setEntries((list) =>
      list.map((entry) =>
        entry.serviceCode === code ? { ...entry, ...change } : entry,
      ),
    );

  return (
    <section className="glass-panel space-y-6 rounded-xl p-6">
      <p className="text-sm text-muted-foreground">
        Escolha os serviços padronizados que a empresa oferece. Descrição e
        condições são suas; o valor é só referência — o orçamento acontece no
        pedido.
      </p>
      {categories.map((category) => {
        const services = taxonomy.services.filter(
          (service) =>
            service.category === category.code &&
            (!service.deprecated || byCode.has(service.code)),
        );
        if (!services.length) return null;
        return (
          <div key={category.code} className="space-y-3">
            <h3 className="text-sm font-semibold">{category.label}</h3>
            {services.map((service) => {
              const entry = byCode.get(service.code);
              return (
                <div
                  key={service.code}
                  className={cn(
                    "rounded-lg border p-3",
                    entry ? "border-primary/50 bg-primary/5" : "border-border",
                  )}
                >
                  <label className="flex items-center justify-between gap-3 text-sm font-medium">
                    {service.label}
                    <Switch
                      checked={Boolean(entry)}
                      onCheckedChange={(on) =>
                        setEntries((list) =>
                          on
                            ? [
                                ...list,
                                {
                                  serviceCode: service.code,
                                  equipmentTypes: [],
                                  description: null,
                                  conditions: null,
                                  commercialMode: "ON_QUOTE",
                                  priceFromCents: null,
                                },
                              ]
                            : list.filter(
                                (e) => e.serviceCode !== service.code,
                              ),
                        )
                      }
                    />
                  </label>
                  {entry ? (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <Select
                        value={entry.commercialMode}
                        onValueChange={(value) =>
                          patch(service.code, {
                            commercialMode: value as ConnectCommercialMode,
                            priceFromCents:
                              value === "VISIT_FEE" || value === "STARTING_AT"
                                ? (entry.priceFromCents ?? 0)
                                : null,
                          })
                        }
                      >
                        <SelectTrigger aria-label="Modalidade comercial">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {taxonomy.commercialModes.map((mode) => (
                            <SelectItem key={mode.code} value={mode.code}>
                              {mode.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {entry.commercialMode === "VISIT_FEE" ||
                      entry.commercialMode === "STARTING_AT" ? (
                        <Input
                          aria-label="Valor de referência (R$)"
                          inputMode="decimal"
                          value={
                            entry.priceFromCents == null
                              ? ""
                              : String(entry.priceFromCents / 100)
                          }
                          onChange={(event) => {
                            const value = Number(
                              event.target.value.replace(",", "."),
                            );
                            patch(service.code, {
                              priceFromCents: Number.isFinite(value)
                                ? Math.round(value * 100)
                                : 0,
                            });
                          }}
                        />
                      ) : (
                        <span />
                      )}
                      <Textarea
                        aria-label="Descrição do serviço"
                        rows={2}
                        maxLength={600}
                        placeholder="Descrição própria (opcional)"
                        value={entry.description ?? ""}
                        onChange={(event) =>
                          patch(service.code, {
                            description: event.target.value || null,
                          })
                        }
                      />
                      <Textarea
                        aria-label="Condições"
                        rows={2}
                        maxLength={600}
                        placeholder="Condições (opcional)"
                        value={entry.conditions ?? ""}
                        onChange={(event) =>
                          patch(service.code, {
                            conditions: event.target.value || null,
                          })
                        }
                      />
                      {service.equipmentTypes.length ? (
                        <div className="sm:col-span-2">
                          <Chips
                            items={taxonomy.equipmentTypes.filter((type) =>
                              service.equipmentTypes.includes(type.code),
                            )}
                            selected={entry.equipmentTypes}
                            onToggle={(code) =>
                              patch(service.code, {
                                equipmentTypes: toggle(
                                  entry.equipmentTypes,
                                  code,
                                ),
                              })
                            }
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        );
      })}
      <MutationError error={save.error} />
      <Button onClick={() => save.mutate(undefined)} disabled={save.isPending}>
        Salvar catálogo
      </Button>
    </section>
  );
}

interface CertificationDraft {
  id?: string;
  kind: string;
  title: string;
  issuer: string;
  identifier: string;
  validUntil: string;
  hasEvidence: boolean;
  verificationStatus?: string;
}

function CertificationsForm({
  businessUnitId,
  profile,
  taxonomy,
}: {
  businessUnitId: string | null;
  profile: ConnectCompanyProfile;
  taxonomy: ConnectTaxonomy;
}) {
  const initial = (): CertificationDraft[] =>
    profile.certifications.map((c) => ({
      id: c.id,
      kind: c.kind,
      title: c.title,
      issuer: c.issuer ?? "",
      identifier: c.identifier ?? "",
      validUntil: c.validUntil ?? "",
      hasEvidence: c.hasEvidence,
      verificationStatus: c.verificationStatus,
    }));
  const [rows, setRows] = useState<CertificationDraft[]>(initial);
  const save = useProfileMutation(
    () =>
      connectService.certifications(businessUnitId, {
        expectedVersion: profile.version,
        certifications: rows.map((row) => ({
          ...(row.id ? { id: row.id } : {}),
          kind: row.kind,
          title: row.title.trim(),
          issuer: row.issuer.trim() || null,
          identifier: row.identifier.trim() || null,
          validUntil: row.validUntil || null,
        })),
      }),
    "Certificações salvas.",
  );
  const evidence = useApiMutation(
    ({ id, dataUri }: { id: string; dataUri: string }) =>
      connectService.evidence(businessUnitId, id, dataUri),
    {
      invalidate: [connectService.keys.module()],
      notify: "Evidência enviada. Ela não é exibida publicamente.",
    },
  );
  const update = (index: number, change: Partial<CertificationDraft>) =>
    setRows((list) =>
      list.map((row, i) => (i === index ? { ...row, ...change } : row)),
    );

  return (
    <section className="glass-panel space-y-4 rounded-xl p-6">
      <p className="text-sm text-muted-foreground">
        Certificações aparecem como <strong>declaradas pela empresa</strong>. A
        evidência fica guardada com você e nunca é exibida no perfil público.
      </p>
      {rows.map((row, index) => (
        <div
          key={row.id ?? `new-${index}`}
          className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
        >
          <Select
            value={row.kind}
            onValueChange={(kind) => update(index, { kind })}
          >
            <SelectTrigger aria-label="Tipo de certificação">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {taxonomy.certificationKinds.map((kind) => (
                <SelectItem key={kind.code} value={kind.code}>
                  {kind.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            aria-label="Título"
            placeholder="Título"
            value={row.title}
            maxLength={160}
            onChange={(event) => update(index, { title: event.target.value })}
          />
          <Input
            aria-label="Emissor"
            placeholder="Emissor (opcional)"
            value={row.issuer}
            maxLength={160}
            onChange={(event) => update(index, { issuer: event.target.value })}
          />
          <Input
            aria-label="Validade"
            type="date"
            value={row.validUntil}
            onChange={(event) =>
              update(index, { validUntil: event.target.value })
            }
          />
          <Input
            aria-label="Número de registro (privado)"
            placeholder="Número de registro (não é publicado)"
            value={row.identifier}
            maxLength={80}
            onChange={(event) =>
              update(index, { identifier: event.target.value })
            }
          />
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <BadgeCheck className="size-4" />
              {row.verificationStatus === "VERIFIED"
                ? "Verificada pelo Orbit"
                : "Declarada"}
              {row.hasEvidence ? " · evidência enviada" : ""}
            </span>
            <div className="flex gap-2">
              {row.id ? (
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted/50">
                  <Upload className="size-3.5" /> Evidência
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    className="sr-only"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (file && row.id)
                        evidence.mutate({
                          id: row.id,
                          dataUri: await readFile(file),
                        });
                      event.target.value = "";
                    }}
                  />
                </label>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setRows((list) => list.filter((_, i) => i !== index))
                }
              >
                Remover
              </Button>
            </div>
          </div>
        </div>
      ))}
      <MutationError error={save.error ?? evidence.error} />
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={rows.length >= 15}
          onClick={() =>
            setRows((list) => [
              ...list,
              {
                kind: "NR10",
                title: "",
                issuer: "",
                identifier: "",
                validUntil: "",
                hasEvidence: false,
              },
            ])
          }
        >
          Adicionar certificação
        </Button>
        <Button
          onClick={() => save.mutate(undefined)}
          disabled={
            save.isPending || rows.some((row) => row.title.trim().length < 2)
          }
        >
          Salvar certificações
        </Button>
      </div>
    </section>
  );
}

function HoursForm({
  businessUnitId,
  profile,
}: {
  businessUnitId: string | null;
  profile: ConnectCompanyProfile;
}) {
  const [weekly, setWeekly] = useState<BusinessHoursInterval[]>(
    profile.businessHours.weekly,
  );
  const [emergency, setEmergency] = useState(
    profile.businessHours.emergency24h,
  );
  const save = useProfileMutation(
    () =>
      connectService.update(businessUnitId, {
        expectedVersion: profile.version,
        businessHours: { weekly, emergency24h: emergency },
      }),
    "Horários salvos.",
  );
  return (
    <section className="glass-panel space-y-4 rounded-xl p-6">
      {WEEKDAYS.map((day) => {
        const interval = weekly.find((entry) => entry.day === day.value);
        return (
          <div key={day.value} className="flex flex-wrap items-center gap-3">
            <label className="flex w-36 items-center gap-2 text-sm">
              <Switch
                checked={Boolean(interval)}
                onCheckedChange={(on) =>
                  setWeekly((list) =>
                    on
                      ? [
                          ...list,
                          { day: day.value, opens: "08:00", closes: "18:00" },
                        ]
                      : list.filter((entry) => entry.day !== day.value),
                  )
                }
              />
              {day.label}
            </label>
            {interval ? (
              <>
                <Input
                  type="time"
                  aria-label={`Abre ${day.label}`}
                  className="w-32"
                  value={interval.opens}
                  onChange={(event) =>
                    setWeekly((list) =>
                      list.map((entry) =>
                        entry.day === day.value
                          ? { ...entry, opens: event.target.value }
                          : entry,
                      ),
                    )
                  }
                />
                <span className="text-sm text-muted-foreground">às</span>
                <Input
                  type="time"
                  aria-label={`Fecha ${day.label}`}
                  className="w-32"
                  value={interval.closes}
                  onChange={(event) =>
                    setWeekly((list) =>
                      list.map((entry) =>
                        entry.day === day.value
                          ? { ...entry, closes: event.target.value }
                          : entry,
                      ),
                    )
                  }
                />
              </>
            ) : (
              <span className="text-sm text-muted-foreground">Fechado</span>
            )}
          </div>
        );
      })}
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={emergency} onCheckedChange={setEmergency} />
        Atendimento de emergência 24 horas
      </label>
      <MutationError error={save.error} />
      <Button onClick={() => save.mutate(undefined)} disabled={save.isPending}>
        Salvar horários
      </Button>
    </section>
  );
}

function AreasSummary({ profile }: { profile: ConnectCompanyProfile }) {
  return (
    <section className="glass-panel space-y-4 rounded-xl p-6">
      <div className="flex items-start gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
        <Smartphone className="mt-0.5 size-4 shrink-0" />
        Localização e áreas de atendimento são definidas no app Orbit (Área do
        proprietário → Orbit Connect), com mapa e GPS. Aqui você vê o resumo.
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Áreas de atendimento</h3>
        {profile.coverageSummary.length ? (
          <ul className="space-y-1.5 text-sm">
            {profile.coverageSummary.map((line) => (
              <li key={line} className="flex items-center gap-2">
                <MapPin className="size-4 text-primary" /> {line}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhuma área definida ainda.
          </p>
        )}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Pontos comerciais</h3>
        {profile.locations.length ? (
          <ul className="space-y-1.5 text-sm">
            {profile.locations.map((location) => (
              <li key={location.id}>
                <span className="font-medium">{location.label}</span> —{" "}
                {location.kind === "STOREFRONT"
                  ? `estabelecimento (${location.addressText ?? "endereço"}), aparece no ponto exato`
                  : location.publicDisplay === "APPROXIMATE"
                    ? "base de atendimento, aparece de forma aproximada (~1 km)"
                    : "base de atendimento, não aparece no mapa"}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhum ponto definido. Empresas que atendem só no local do cliente
            podem participar sem expor endereço.
          </p>
        )}
      </div>
    </section>
  );
}

function PreviewPanel({ businessUnitId }: { businessUnitId: string | null }) {
  const preview = useApiQuery(
    connectService.keys.preview(businessUnitId),
    (options) => connectService.preview(businessUnitId, options),
  );
  if (preview.isLoading) return <PanelSkeleton />;
  if (preview.error) return <MutationError error={preview.error} />;
  const profile = preview.data?.profile;
  if (!profile) return null;
  return (
    <section className="glass-panel rounded-xl p-6">
      <p className="mb-4 text-xs uppercase tracking-wide text-muted-foreground">
        Como o perfil aparece no app (rascunho atual)
      </p>
      <div className="mx-auto max-w-md space-y-4 rounded-2xl border bg-background p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div
            className="flex size-12 items-center justify-center overflow-hidden rounded-xl border"
            style={
              profile.brandColor
                ? {
                    backgroundColor: `${profile.brandColor}1A`,
                    borderColor: profile.brandColor,
                  }
                : undefined
            }
          >
            {profile.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- URL assinada do storage
              <img
                src={profile.logoUrl}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              <Store className="size-5 text-muted-foreground" />
            )}
          </div>
          <div>
            <p className="font-semibold">{profile.displayName}</p>
            {profile.headline ? (
              <p className="text-sm text-muted-foreground">
                {profile.headline}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {profile.specialties.map((item) => (
            <Badge key={item.code} variant="secondary">
              {item.label}
            </Badge>
          ))}
        </div>
        {profile.description ? (
          <p className="text-sm">{profile.description}</p>
        ) : null}
        <div className="space-y-1.5">
          {profile.services.map((service) => (
            <div
              key={service.serviceCode}
              className="flex justify-between gap-2 text-sm"
            >
              <span>{service.label}</span>
              <span className="text-muted-foreground">
                {service.priceFromCents != null
                  ? `${service.commercialMode.label} ${money(service.priceFromCents)}`
                  : service.commercialMode.label}
              </span>
            </div>
          ))}
        </div>
        {profile.certifications.length ? (
          <div className="space-y-1 text-sm">
            {profile.certifications.map((c) => (
              <p
                key={`${c.kind.code}-${c.title}`}
                className="flex items-center gap-1.5"
              >
                <BadgeCheck className="size-4 text-muted-foreground" />
                {c.title}{" "}
                <span className="text-xs text-muted-foreground">
                  (
                  {c.verification === "VERIFIED"
                    ? "verificada"
                    : "declarada pela empresa"}
                  )
                </span>
              </p>
            ))}
          </div>
        ) : null}
        {profile.areas.length ? (
          <p className="text-sm text-muted-foreground">
            Atende:{" "}
            {profile.areas
              .map((area) =>
                area.radiusKm
                  ? `${area.label} (raio de ${area.radiusKm} km)`
                  : (area.regionName ?? area.label),
              )
              .join(" · ")}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function HistoryPanel({ businessUnitId }: { businessUnitId: string | null }) {
  const { formatDateTime } = useDateFormatters();
  const history = useApiQuery(
    connectService.keys.history(businessUnitId),
    (options) => connectService.history(businessUnitId, options),
  );
  if (history.isLoading) return <PanelSkeleton />;
  return (
    <section className="glass-panel rounded-xl p-6">
      <ul className="space-y-3">
        {(history.data ?? []).map((row) => (
          <li key={row.id} className="flex items-start gap-3 text-sm">
            <History className="mt-0.5 size-4 text-muted-foreground" />
            <div>
              <p className="font-medium">
                {ACTION_LABEL[row.action] ?? row.action}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatDateTime(row.createdAt)}
                {row.reason ? ` · ${row.reason}` : ""}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {history.error ? (
        <MutationError
          error={history.error instanceof ApiError ? history.error : null}
        />
      ) : null}
    </section>
  );
}
