# Connect UX flows and visual specification

Status: approved direction (CN-00.A, ADR-015). The attached reference
("Orbit Connect — Exploração e atendimento": Explorar, Empresa, Propostas,
Acesso profissional) sets the visual direction of the **mobile** Public App
Shell. It is refined with the existing Orbit design system; it is not a pixel
contract. Web is the professional portal only and has no map.

> **CN-01 revision.** The Toolkit tab shows benefits and the CTAs
> "Experimentar grátis por 15 dias" and "Já sou cliente Orbit" only; there
> are no `/toolkit/**` public screens. No geocoding: manual navigation uses
> Orbit's own city list ("Escolher cidade"). The shell is compiled only with
> `ORBIT_CONNECT_SHELL=true` and is enabled only when `/connect/config`
> answers. No custom telemetry switch: the SDK's own opt-out is kept.

## 1. Reference interpretation

| Reference element | Keep | Refinement |
|---|---|---|
| Full-bleed dark map, blue markers with snowflake glyph, blue user dot | Yes | Mapbox styles *Orbit Dark* / *Orbit Light* follow the app theme; glyph reflects primary category (snowflake default); approximate profiles show a soft halo instead of a pin tip |
| Search pill + chips | Yes | Search matches Orbit data (companies, services); chips from `/connect/taxonomy`; "Filtros" chip opens filters |
| Recenter button | Yes | "Usar minha localização"; never requests permission on launch |
| Collapsed sheet "Precisa de um serviço?" | Yes | Adds "12 empresas nesta área" |
| Company sheet | Yes | Adds response time and "Atende o seu endereço" when a site is known |
| Proposals list with prices | Yes | Kind badge (Preço fechado / Estimativa / Visita técnica), validity, first available date; default order = arrival; primary action "Contratar esta proposta" with account step |
| Conta → Acesso profissional | Yes | Conta holds Party status and professional access; existing login unchanged |
| Floating nav Explorar / Pedidos / Toolkit / Conta | Yes | Badge on Pedidos; Toolkit tab = benefits + CTAs to the existing trial sign-up and login |

Colours match the existing brand (`OrbitColors.brand #156CDD` [OBSERVED]).

## 2. Information architecture

### 2.1 Mobile routes (pt-BR, no collision with existing routes [OBSERVED])

| Route | Screen |
|---|---|
| `/explorar` | Map + sheet (tab 1) |
| `/explorar/empresas/:slug` | Company profile |
| `/explorar/solicitar` | Request wizard (above the shell) |
| `/pedidos`, `/pedidos/:requestId`, `/pedidos/:requestId/comparar`, `/pedidos/:requestId/propostas/:quoteId`, `/pedidos/:requestId/conversa/:threadId`, `/pedidos/contratos/:engagementId` | Request centre and children |
| `/toolkit` | Toolkit benefits and CTAs (no Toolkit feature) |
| `/conta`, `/conta/verificar-email`, `/conta/entrar`, `/conta/privacidade` | Party account, verification, sign-in, privacy (telemetry switch, data export, deletion) |
| `/inicio/area-proprietario/connect/**` | **Professional**: opportunities, threads, simple quotes, **location and coverage editor** |

Router rules (changes to `orbit_router.dart` redirect, gated by
`features.public` from `/connect/config`):

1. Restoring → splash (unchanged).
2. Professional session → existing workspace behaviour (unchanged); public
   routes reachable from the workspace (e.g. Toolkit).
3. Portal session → `/cliente` (unchanged).
4. No professional/portal session: flag off → `/login` (today); flag on →
   Public App Shell at `/explorar`; `/login` reachable from Conta.
5. `/privacy`, `/terms` open (unchanged).

Shell: `StatefulShellRoute.indexedStack` with four branches; the Explorar
branch owns the single `MapWidget`, never rebuilt on tab switches. Party state
lives in `PartyRuntime` (09 §9), separate from the professional
`SessionRuntime`.

### 2.2 Web (professional portal only)

| Route | Content |
|---|---|
| `/connect/perfil` | Profile texts, logo, services, availability, publication checklist, preview. Location and coverage shown as text with the note "Defina a localização e a área de atendimento pelo aplicativo Orbit" |
| `/connect/oportunidades`, `/connect/oportunidades/[id]` | Inbox, detail (L1 shown as "Pinheiros, São Paulo · aprox. 2 km da sua base"), quote composer, thread |
| `/connect/contratos/[id]` | Engagement, L2 data, ERP conversion |
| `/connect/avaliacoes` | Reviews and replies |
| `/connect/politica-de-precos` | Pricing policy |

`/connect` joins `PROTECTED_PREFIXES` [OBSERVED `frontend/src/lib/routes.ts`];
the sidebar shows a "Connect" group only with `CONNECT_MARKETPLACE` and a
`connect.*` permission. No public route, landing change, cookie, BFF or CSP
change is added to web.

## 3. Mobile Public App Shell

### 3.1 Layout

```
┌──────────────────────────────┐  map draws under status bar with 24 % scrim
│ [🔍 Encontre um serviço   ⚙] │  search pill 48 dp, gutter 16 dp
│ (Instalação)(Manutenção)(…)  │  chips 36 dp, horizontal scroll
│ ⓘ mapbox                     │  attribution/logo repositioned per detent (§3.3)
│            MAP               │
│                          (◎) │  locate 48 dp above the sheet
│ ╭──────────────────────────╮ │
│ │ ─── Precisa de um serviço?│ │  bottom sheet (§3.2)
│ │ 12 empresas nesta área   │ │
│ │ [ Solicitar orçamentos → ]│ │
│ ╰──────────────────────────╯ │
│ ╭──────────────────────────╮ │  floating nav 64 dp, inset 12 dp, radius 24
│ │ Explorar Pedidos Toolkit Conta│
│ ╰──────────────────────────╯ │
└──────────────────────────────┘
```

### 3.2 Bottom sheet detents

| Detent | Height | Content | Map |
|---|---|---|---|
| Collapsed | handle + 132 dp above nav | Headline + primary action | Interactive |
| Intermediate | 46 % | Ranked list in view, or selected company | Interactive above; camera padding = sheet height |
| Expanded | screen − safe top − 56 dp | Full list, sort, search results, filters | Covered; search pinned |

Drag between detents; fling > 700 dp/s skips; marker tap → Intermediate with
marker centred above the sheet; panning collapses Expanded → Intermediate;
detent and selection persist per tab; the handle is a button cycling detents
(accessibility).

### 3.3 Map (Mapbox Maps SDK for Flutter)

| Topic | Specification |
|---|---|
| Styles | *Orbit Light*: muted greys, water `#D6E4F5`, labels Inter. *Orbit Dark*: land `#101828`, roads `#1B2A44`. URIs from `/connect/config`; theme switch swaps style URI on the same map instance |
| Data | One GeoJSON source fed by `/connect/discovery/viewport`, `cluster: true`; symbol layer for markers, circle layer for clusters; selected state via feature-state |
| Markers | 36 dp brand teardrop with white glyph; selected 44 dp with white ring; visited 70 % opacity; approximate: 120 m halo |
| Clusters | Brand circles 32/40/48 dp with count; tap zooms to expansion |
| User location | Mapbox location component, brand puck; pulsing disabled under reduced motion |
| Ornaments | Logo + attribution always visible: margins above the collapsed sheet; moved to top-left below chips when Intermediate/Expanded |
| Camera persistence | Last camera rounded to 3 decimals, local only |
| Requests | Debounce 350 ms after camera idle, cancel in-flight, 1 concurrent, sequence check (10 §5) |
| Region without permission | Last area, else "Escolher cidade" from Orbit's own city list; no geocoding |
| Failure | Style/tiles failure → list mode "Não foi possível carregar o mapa." + "Ver como lista" |
| SDK init | Token set and map created only when Explorar or the location editor opens |

### 3.4 Location permission

Never on launch. First tap on "◎" shows a rationale sheet ("Usamos sua
localização só para mostrar empresas perto de você. Ela não é compartilhada
com as empresas.") then the OS prompt. Denied → typed region + settings link.

### 3.5 Address and pin (consumer site and company base)

1. Type CEP → street/district/city filled from the CEP proxy (text only).
2. The user pans the map to the place (no geocoding).
3. Full-screen pin picker: fixed centre pin, map moves under it; helper "Arraste
   o mapa até o local exato"; "Confirmar local" enabled only after the user
   moved the map or tapped "Está correto" (B-12 rule).
4. Optional "Usar minha localização" (GPS) with accuracy shown; blocked above
   100 m for company base.

### 3.6 Search and filters

Search text → Expanded sheet with Orbit results (companies, services). Filters:
categoria, equipamento, residencial/comercial, "Atende meu endereço" (uses the
site pin if one exists), "Disponível esta semana", avaliação mínima.

## 4. Consumer journeys (mobile)

### 4.1 Discover → direct request

Explorar → marker → summary → "Ver perfil" (services, indicative prices only
if shown by the company, coverage drawn on a small embedded map, reviews,
"Salvar") → "Solicitar serviço" → wizard: Serviço · Detalhes (photos ≤ 6) ·
Quando · Endereço + pin (§3.5) · Contato · Revisão + consent → "Enviar
pedido". Party session created lazily at the first photo or at submit. Success
suggests email verification.

### 4.2 Regional request

From the collapsed sheet; copy: "Vamos enviar para até 3 empresas bem
avaliadas que atendem seu endereço. Você escolhe sem compromisso." Requires
verified email (inline step).

### 4.3 Request centre, comparison, negotiation, acceptance

Pedidos tab ("Em andamento" / "Concluídos") → request detail (timeline,
recipients, quotes) → comparison of up to 3 (kind, total/range/fee, included,
warranty, availability, validity, rating, response time; no colour judgement on
price) → proposal detail (items, terms, revision history; "Conversar",
"Fazer contraproposta", "Recusar", "Contratar esta proposta") → confirmation
restating kind, value, date and that payment is arranged with the company →
account step if guest (04 §7) → "Serviço contratado".

### 4.4 Tracking and review

Contratado → Agendado → Em atendimento → Concluído (projected from ERP);
company contact revealed; thread; cancel while allowed; review prompt after
completion.

## 5. Company journeys

> **CN-02:** the implemented subset of this section is specified in
> [14-cn02-business-profiles-contract.md](14-cn02-business-profiles-contract.md).

### 5.1 Web portal (primary management)

1. **Ativar Connect** (`/connect/perfil`): checklist — dados públicos,
   serviços, disponibilidade, termos do Connect, **localização e área (feito
   no app)** with status "Pendente no app" / "Definida em 12/01 por Ana";
   preview as text; "Publicar perfil" enabled when all items pass.
2. **Oportunidades**: filters by unit, status, category; rows with category,
   equipment, L1 label, distance band from base (computed server-side), window,
   urgency, due countdown, Direto/Regional badge.
3. **Detail**: content, photos, thread, "Preparar proposta" / "Recusar".
4. **Quote composer** with live validation panel (02 §9.4) and consumer preview.
5. **Contrato**: L2 data, conversion wizard (customer match within own tenant,
   ERP quote, optional service order, schedule).
6. **Avaliações**: reply once.

### 5.2 Mobile (professional workspace, owner area)

| Screen | Permission | Content |
|---|---|---|
| Localização da empresa | `connect.profile.location.manage` | Pin picker (§3.5) on Orbit Light/Dark, GPS option with accuracy, precision choice "Mostrar local exato" / "Mostrar região aproximada", address text |
| Área de atendimento | same | Draw radius (centre + slider 1–150 km) or polygon (tap vertices, drag, undo, close); live validation (vertices ≤ 200, area ≤ 20 000 km²); list of areas with labels; save with `expectedVersion` |
| Oportunidades | `connect.opportunities.read` | Inbox, detail, decline |
| Conversa | `connect.messages.reply` | Thread |
| Proposta rápida | `connect.quotes.submit` | `INSPECTION` or `FIXED_PRICE` from catalog items |

Push notifications deep-link into these screens using the existing owner
notification pattern [OBSERVED `owner_notification_record_screen.dart`].

## 6. Conta tab and professional access

| Situation | Content |
|---|---|
| Anonymous | "Você está explorando como visitante", "Entrar ou criar conta", card "Acesso profissional" |
| Guest Party | Status, "Verifique seu e-mail", saved companies, notifications, "Criar conta" |
| Party account | Email, devices, Privacidade (telemetria do mapa, exportar dados, excluir conta), sair |
| Professional session on device | Card "Área de trabalho — {nome}, {organização}" → `/inicio` without re-login |

"Acesso profissional" pushes the existing `LoginScreen` [OBSERVED] with
"Voltar à exploração"; its behaviour, biometrics and portal path are unchanged.

## 7. Visual tokens (mobile)

Reuse `OrbitColors`/`OrbitFont` [OBSERVED]. Dark scheme for the Public App
Shell (the workspace stays light until reviewed):

| Token | Light [OBSERVED] | Dark [PROPOSED] |
|---|---|---|
| canvas | `#FFFFFF` | `#0F1626` |
| surfaceMuted | `#F7F8FA` | `#161F33` |
| surfaceSunken | `#EEF0F3` | `#1C2740` |
| ink | `#171F30` | `#F3F5F9` |
| inkMuted | `#3F4A5F` | `#C3CAD6` |
| inkSubtle | `#5A6474` | `#98A1B2` |
| brand | `#156CDD` | `#4A8FEA` |
| brandSoft | `#EAF1FD` | `#1A2D4D` |
| border | ink @ 12 % | white @ 12 % |

Typography: Space Grotesk 20/24 semibold for sheet titles and company names;
Inter 15/22 body; 13/18 captions. Shape: sheet top radius 24, cards 16,
buttons 12 (height 52 dp), chips pill. Gutter 16 dp [OBSERVED].

## 8. Accessibility (WCAG 2.2 AA)

- Every map capability has a list equivalent; the map is one semantics node
  with "Ver como lista"; list announces "12 empresas nesta área".
- Pin picker and coverage editor have non-gesture alternatives: typed address
  + "Usar minha localização"; radius via slider with numeric value; polygon
  editing offers "Usar raio" as accessible alternative.
- Touch targets ≥ 48 dp; contrast ≥ 4.5:1 text, ≥ 3:1 markers on both styles.
- Dynamic type to 200 %; reduced motion disables pulses, springs, camera
  flights [OBSERVED `orbit_motion.dart`].
- Status never colour-only; audio messages labelled with duration.

## 9. Native interactions

Haptics on detent change, marker selection, success states; pull to refresh
on Pedidos and threads; photos via `image_picker` [OBSERVED]; audio
press-and-hold with slide-to-cancel (CN-04, B-08). Profile sharing is
deferred (ADR-015).

## 10. States and copy

| State | Copy (pt-BR) |
|---|---|
| No companies in view | "Nenhuma empresa nesta área ainda." + "Ampliar a busca" |
| Offline | "Sem conexão. Mostrando o que já foi carregado." |
| Map failed | "Não foi possível carregar o mapa." + "Ver como lista" |
| GPS imprecise | "Sua localização está imprecisa (±240 m). Ajuste o pino no mapa." |
| Invalid coverage | "A área desenhada se cruza. Ajuste os pontos para continuar." |
| Writes paused | "Pedidos estão temporariamente indisponíveis. Tente novamente em alguns minutos." |
| Provider unavailable | "Esta empresa não está recebendo pedidos no momento." |
| Revision changed | "A empresa atualizou a proposta. Confira a nova versão antes de contratar." |
| Already awarded | "Você já contratou outra proposta para este pedido." |
| Account step | "Para contratar, confirme seu e-mail. Seus pedidos continuam com você." |
| Unserved | "Nenhuma empresa respondeu a tempo. Quer enviar para outras empresas?" |
| Web location pending | "Defina a localização e a área de atendimento pelo aplicativo Orbit." |
