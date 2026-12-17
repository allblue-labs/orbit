# Connect web/mobile UX flows and visual specification

Status: proposed. The attached reference ("Orbit Connect — Exploração e
atendimento", four screens: Explorar, Empresa, Propostas, Acesso profissional)
sets the visual direction. This document refines it with the existing Orbit
design systems; it is not a pixel contract.

## 1. What the reference establishes, and what changes

| Reference element | Keep | Refinement |
|---|---|---|
| Full-bleed dark map, blue markers with a snowflake glyph, blue user dot | Map-first, restrained branding | Map follows the app theme (light map in light mode, dark map in dark mode); marker glyph reflects the primary category, snowflake is the default; approximate-location profiles show a soft area halo instead of a pin |
| Search pill + chips "Instalação, Manutenção, Reparos" | Yes | Chips come from the taxonomy (`GET /connect/taxonomy`); a "Filtros" chip opens the full filter sheet; chips scroll horizontally |
| Recenter button | Yes | Becomes "Usar minha localização" when permission is not granted; never requests permission on launch |
| Sheet "Precisa de um serviço? / Solicitar orçamentos" | Yes as the collapsed state | Collapsed sheet also shows the count of companies in view ("12 empresas nesta área") |
| Company sheet: name, category, rating, distance, description, "Ver perfil" / "Solicitar serviço" | Yes | Adds response-time badge and coverage confirmation ("Atende o seu endereço"); "Solicitar serviço" starts a **direct** request |
| "Meus pedidos" with proposals as radio rows sorted with prices, "Comparar" / "Solicitar este serviço" | Yes | Each proposal shows its **kind** (Preço fechado / Estimativa / Visita técnica), validity and first available date; default order is arrival, not price; primary action reads "Contratar esta proposta" and triggers the account step (04 §7) |
| "Conta → Acesso profissional" login with "Voltar à exploração" | Yes | Account tab holds both the consumer account and professional access; professional login reuses the existing login screen and Customer Portal path unchanged |
| Floating bottom navigation Explorar / Pedidos / Toolkit / Conta | Yes | Badge on Pedidos for unread quotes/messages; Toolkit content is owned by Toolkit (T-01) |

Colours in the reference (`#1565C0`-like blue on dark navy) match the existing
brand closely: mobile `OrbitColors.brand #156CDD` and web
`--primary: oklch(0.55 0.19 258)` [OBSERVED]. No new brand colour is introduced.

## 2. Information architecture

### 2.1 Mobile (Flutter, go_router)

Proposed public routes (pt-BR, no collision with existing routes
[OBSERVED `orbit_router.dart`]):

| Route | Screen |
|---|---|
| `/explorar` | Map + sheet (tab 1) |
| `/explorar/empresas/:slug` | Company profile (pushed within tab) |
| `/explorar/solicitar` | Request wizard (full-screen, above the shell) |
| `/pedidos` | Request centre (tab 2) |
| `/pedidos/:requestId` | Request detail + proposals |
| `/pedidos/:requestId/comparar` | Comparison |
| `/pedidos/:requestId/propostas/:quoteId` | Proposal detail, counteroffer, accept |
| `/pedidos/:requestId/conversa/:threadId` | Thread (full-screen) |
| `/pedidos/contratos/:engagementId` | Engagement tracking |
| `/toolkit` | Toolkit tab root (Toolkit-owned subtree) |
| `/conta` | Account tab |
| `/conta/verificar-email`, `/conta/entrar` | Consumer verification / account step |

Router rules (changes to the redirect in `orbit_router.dart`, all behind
`features.public` from `/connect/config`):

1. Restoring → splash (unchanged).
2. Professional session active → existing behaviour: workspace (`/inicio`),
   forced password change, etc. (unchanged). The public routes stay reachable
   from the workspace (e.g. a Toolkit link), but the app does not land there.
3. Portal session active → `/cliente` (unchanged).
4. No professional/portal session:
   - flag off → `/login` (today's behaviour);
   - flag on → public shell; initial location `/explorar`; `/login` stays
     reachable from Conta → Acesso profissional.
5. `/privacy` and `/terms` remain open (unchanged).

Shell: `StatefulShellRoute.indexedStack` with four branches, so each tab
keeps its own stack, scroll and sheet state. The map widget lives in the
Explorar branch and is never rebuilt on tab switches.

State: a `ConnectRuntime` provider scope (D-18) holds the Connect HTTP client,
party session, caches and the map camera. It is created at app start and is
independent from the professional `SessionRuntime`
[OBSERVED `mobile/docs/session-isolation.md`].

### 2.2 Web (Next.js)

| Route | Audience | Notes |
|---|---|---|
| `/` | Public | Landing unchanged; adds "Encontrar um serviço" CTA when the flag is on |
| `/explorar` | Public | Map + list; SSR shell, client map |
| `/empresas/[slug]` | Public | Server-rendered profile, SEO metadata, cacheable |
| `/pedidos`, `/pedidos/[id]`, `/pedidos/[id]/comparar`, `/pedidos/contratos/[id]` | Party (cookie) | Client data via `/api/connect/**` |
| `/conta` | Party | Account status, email verification, sign-in |
| `/connect/perfil` | Company (protected) | Profile editor, services, coverage, preview, publish |
| `/connect/oportunidades`, `/connect/oportunidades/[id]` | Company | Inbox, detail, quote composer, thread |
| `/connect/contratos/[id]` | Company | Engagement and ERP conversion |
| `/connect/avaliacoes` | Company | Reviews and replies |
| `/connect/politica-de-precos` | Company | Pricing policy |

`/connect` is added to `PROTECTED_PREFIXES`; public consumer routes are not
[OBSERVED `frontend/src/lib/routes.ts`]. The ERP sidebar gets a "Connect"
group visible only with `CONNECT_MARKETPLACE` and a `connect.*` permission.

## 3. Mobile shell specification

### 3.1 Layout

```
┌──────────────────────────────┐  status bar (map draws beneath, scrim 24% for legibility)
│ [🔍 Encontre um serviço   ⚙] │  search pill, 48 dp high, 16 dp side gutter, top = safe area + 8
│ (Instalação)(Manutenção)(…)  │  chips row, 36 dp, horizontal scroll
│                              │
│          MAP                 │  markers, clusters, user dot
│                          (◎) │  locate button 48 dp, 16 dp from right, above sheet
│ ╭──────────────────────────╮ │
│ │ ─── handle               │ │  bottom sheet (detents §3.2)
│ │ Precisa de um serviço?   │ │
│ │ 12 empresas nesta área   │ │
│ │ [ Solicitar orçamentos → ]│ │
│ ╰──────────────────────────╯ │
│ ╭──────────────────────────╮ │  floating nav: 64 dp, inset 12 dp, radius 24, elevation shadow
│ │ Explorar Pedidos Toolkit Conta│
│ ╰──────────────────────────╯ │
└──────────────────────────────┘
```

Gutter 16 dp is the observed mobile standard
[OBSERVED `mobile/docs/mobile-enterprise-ux-v2.md`].

### 3.2 Bottom sheet detents

| Detent | Height | Content | Map |
|---|---|---|---|
| Collapsed | handle + 132 dp (above nav) | Context headline + one primary action | Fully interactive |
| Intermediate | 46 % of screen | Ranked list of companies in view (cards), or selected company summary | Interactive above the sheet; camera pads its bottom inset so markers stay visible |
| Expanded | screen − safe top − 56 dp | Full list with sort; search results; filter controls | Hidden behind; search bar stays pinned |

Behaviour:

- Drag between detents; fling velocity > 700 dp/s skips to the next detent.
- Tapping a marker opens the company summary at Intermediate and centres the
  marker in the visible area above the sheet.
- Panning the map collapses an Expanded sheet to Intermediate.
- Back gesture: Expanded → Intermediate → Collapsed → exit confirmation is
  **not** shown (system back leaves the app as usual on the tab root).
- Detent and selection persist per tab; returning to Explorar restores both.
- Accessibility: the handle is a button ("Expandir lista de empresas") that
  cycles detents; all detents reachable without drag gestures.

### 3.3 Map

| Topic | Specification |
|---|---|
| Library | MapLibre (`maplibre_gl` on Flutter, MapLibre GL JS on web), vector tiles (B-02) |
| Styles | Two styles from `/connect/config`: light (muted greys, blue water `#D6E4F5`) and dark (navy `#101828` land, `#1B2A44` roads) — labels Inter |
| Markers | 36 dp teardrop, brand fill, white glyph; selected 44 dp with 3 dp white ring + shadow; visited state 70 % opacity |
| Approximate profiles | 120 m radius halo, no pin tip |
| Clusters | Above 50 markers in view; brand circle with count, size steps 32/40/48 dp |
| User location | 14 dp brand dot, 2 dp white ring, pulsing halo (static under reduced motion) |
| Camera persistence | Last camera rounded to 3 decimals saved locally; never synced to server |
| Region fallback | Without permission: preferred region from party, else last region, else "Escolha sua região" prompt with CEP or city search |
| Viewport queries | Debounced 350 ms after camera idle; cancel in-flight on new query; ≤ 200 markers, `truncated` shows "Aproxime o mapa para ver mais" |

### 3.4 Location permission

- Never requested on launch. First tap on "◎" explains the benefit in a sheet
  ("Usamos sua localização só para mostrar empresas perto de você. Ela não é
  compartilhada com as empresas.") then calls the OS prompt.
- Denied → manual region selector (CEP via `/connect/regions/resolve`, or city
  search) and a settings deep link; the button stays available.
- Request wizard uses the typed address, not device location, for the site;
  device location may prefill the CEP lookup with consent.

### 3.5 Search and filters

- Search pill opens Expanded sheet with a text field focused; suggestions
  combine categories, equipment types and company names.
- Filters sheet: categoria, tipo de equipamento, residencial/comercial,
  "Atende meu endereço", "Disponível esta semana", avaliação mínima.
- Active filter count shows on the "Filtros" chip; "Limpar" resets.

## 4. Consumer journeys

### 4.1 Discover → direct request

1. Explorar → tap marker → company summary (Intermediate).
2. "Ver perfil" → profile: header (logo, name, rating, distance, response
   time), services with indicative prices only if the company chose to show
   them, coverage, availability summary, reviews, "Salvar".
3. "Solicitar serviço" → wizard (full screen):
   1. Serviço: category + equipment type + quantity.
   2. Detalhes: description, photos (≤ 6), urgency, property type.
   3. Quando: date range + period.
   4. Endereço: CEP lookup, number, complement, access notes; privacy note
      "A empresa só verá o endereço completo se você contratar".
   5. Contato: name, phone; option to share first name.
   6. Revisão: summary + consent with terms version → "Enviar pedido".
   Guest session is created lazily at step 2 (first photo) or at submit.
4. Success: "Pedido enviado para Climatização Horizonte" + prompt to verify
   email ("Receba respostas mesmo se trocar de celular").

### 4.2 Regional request

Same wizard started from "Solicitar orçamentos" (collapsed sheet). Step 6
explains: "Vamos enviar para até 3 empresas bem avaliadas que atendem seu
endereço. Você recebe as propostas aqui e escolhe sem compromisso." Requires a
verified email (inline verification step if missing).

### 4.3 Request centre, comparison, negotiation

- Pedidos tab: segmented "Em andamento" / "Concluídos". Cards show code,
  title, recipients and status line ("2 propostas recebidas · 1 aguardando").
- Request detail: header + timeline + recipients list. Each recipient row
  shows status; with a quote: kind badge, total (or range, or visit fee),
  validity, first available date, rating.
- Comparison: up to 3 proposals side by side (horizontal scroll on phones):
  kind, total, what is included/excluded, warranty, availability, validity,
  rating, response time. No colour judgement on price.
- Proposal detail: items, terms, company message, revision history ("Revisão
  2 — preço ajustado"), actions: "Conversar", "Fazer contraproposta",
  "Recusar", "Contratar esta proposta".
- Counteroffer sheet: target value and/or preferred dates + comment. Copy
  makes clear the proposal is private to that company.
- Accept: confirmation sheet restating kind, value, date and that payment is
  arranged directly with the company → account step if guest → success
  "Serviço contratado". Other companies are informed automatically.

### 4.4 Tracking and review

- Engagement screen: status steps (Contratado → Agendado → Em atendimento →
  Concluído), company contact (revealed now), scheduled date, technician first
  name, thread, "Cancelar" while allowed.
- After completion: review prompt (stars + 3 aspects + comment).

## 5. Company journeys

### 5.1 Web (primary)

1. **Ativar Connect** (`/connect/perfil`): checklist card — dados públicos,
   serviços, área de atendimento, disponibilidade, termos do Connect →
   preview exactly as public → "Publicar perfil".
2. **Oportunidades** inbox: filters by unit/status/category; rows show
   category, equipment, district + city (L1), desired window, urgency, due-in
   countdown, mode badge (Direto / Regional). Empty state explains how
   discovery works.
3. **Opportunity detail**: request content, photos, approximate map (L1
   halo), thread, actions "Preparar proposta" / "Recusar".
4. **Quote composer**: choose kind; add items from catalog (`Product` kind
   `SERVICE`) or custom; live validation panel (02 §9.4) with findings by
   severity; preview of the consumer view; "Enviar proposta". Revisions reuse
   the composer with a diff summary.
5. **Contrato** (engagement): L2 site and contact, accepted snapshot,
   conversion wizard: match customer within own tenant (suggestions with
   reasons) or create, create ERP quote and optional service order, schedule.
   After conversion, links open the existing ERP screens.
6. **Avaliações**: list, reply once.

### 5.2 Mobile (owners and commercial members)

Inside the existing workspace (not the public shell):

- New "Oportunidades" entry in the owner area (`/inicio/area-proprietario`
  [OBSERVED]) with badge; detail, thread and decline.
- Quote submission on mobile limited to `INSPECTION` and simple
  `FIXED_PRICE` with catalog items (CN-05); full composer stays on web.
- Push notifications route to these screens through the existing notification
  deep-link pattern [OBSERVED `owner_notification_record_screen.dart`].

## 6. Account tab and professional access

| Situation | Conta tab content |
|---|---|
| Anonymous | "Você está explorando como visitante" + "Entrar ou criar conta" (consumer) + card "Acesso profissional" |
| Guest party | Party status, "Verifique seu e-mail" (if not verified), saved companies, notification preferences, "Criar conta" |
| Consumer account | Email, sessions/devices, data export and deletion, sign out of Connect |
| Professional session present on device | Top card "Área de trabalho — {nome}, {organização}" → one tap to `/inicio` (no re-login) |

"Acesso profissional" pushes the existing `LoginScreen` [OBSERVED] with a
leading "Voltar à exploração". Its behaviour, biometrics and Customer Portal
entry are unchanged.

## 7. Visual tokens

### 7.1 Mobile

Reuse `OrbitColors` and `OrbitFont` [OBSERVED]. Connect needs a dark scheme
(the app runs `ThemeMode.light` today). Proposed dark values, chosen to mirror
the web `.dark` tokens:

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
| border | `#171F30` @ 12 % | `#FFFFFF` @ 12 % |
| success / warning / danger | observed | lightened to ≥ 4.5:1 on dark canvas |

Scope: the dark scheme applies to Connect public surfaces first; the
professional workspace stays light until it is reviewed separately. Theme
follows the system setting with a manual override in Conta.

Typography: Space Grotesk for sheet titles and company names (20/24 semibold),
Inter for body (15/22), captions (13/18). Minimum 13 sp.

Shape: sheets radius 24 top corners; cards radius 16; buttons 12, height 52 dp
primary; chips 18 (pill).

### 7.2 Web

Reuse `globals.css` tokens and shadcn components [OBSERVED]: `Drawer` (vaul)
for the mobile-width sheet with snap points, `Sheet` for desktop side panels,
`Card`, `Badge`, `Tabs`, `RadioGroup`, `Dialog`. Dark mode via the existing
`.dark` class.

## 8. Responsive web layouts

| Width | `/explorar` layout |
|---|---|
| < 768 px | Same as app: full map, top search, vaul drawer with three snap points (0.18, 0.46, 0.92), bottom navigation bar (Explorar, Pedidos, Toolkit, Conta) |
| 768–1279 px | Map full width; list drawer as left floating panel 360 px; top bar with search and account |
| ≥ 1280 px | Split: list panel 420 px (search, filters, results) + map; profile opens in the panel; "Solicitar" opens a dialog wizard |

Company pages use the existing ERP layout and sidebar.

## 9. Accessibility (WCAG 2.2 AA)

- Every map capability has a list equivalent; screen readers land on the list
  ("12 empresas nesta área, ordenadas por distância").
- Markers are focusable on web with names "Climatização Horizonte, 4,8
  estrelas, 2,3 km"; on mobile the map is a single semantics node with a
  "Ver como lista" action.
- Touch targets ≥ 48 dp; focus order: search → chips → list → nav.
- Contrast ≥ 4.5:1 text, ≥ 3:1 markers and focus rings on both map styles.
- Dynamic type up to 200 % without truncating actions (sheet grows to
  Expanded).
- Reduced motion: no marker pulse, sheet snaps without spring, map camera
  jumps instead of flying [OBSERVED web `prefers-reduced-motion` block; mobile
  `orbit_motion.dart`].
- Audio messages show duration and a transcript placeholder "Áudio de 0:42";
  playback controls labelled.
- Status is never colour-only (badges include text).

## 10. Native interactions

- Haptics: light impact on detent change and marker selection; success on
  request sent and engagement confirmed.
- Pull to refresh on Pedidos and threads.
- Share profile link (`share_plus` [OBSERVED dependency]) to
  `https://<host>/empresas/{slug}`; app links open the profile in-app
  (extends existing `.well-known` association files [OBSERVED]).
- Photo picker via `image_picker` [OBSERVED]; audio recorder press-and-hold
  with slide-to-cancel (new dependency, CN-04, B-08).

## 11. States and copy

| State | Copy (pt-BR) |
|---|---|
| No companies in view | "Nenhuma empresa nesta área ainda." + "Ampliar a busca" |
| Offline | "Sem conexão. Mostrando o que já foi carregado." |
| Map failed | "Não foi possível carregar o mapa." + "Ver como lista" |
| Guest writes paused | "Pedidos estão temporariamente indisponíveis. Tente novamente em alguns minutos." |
| Provider unavailable | "Esta empresa não está recebendo pedidos no momento." |
| Quote expired | "Esta proposta expirou. Peça uma nova revisão na conversa." |
| Revision changed while accepting | "A empresa atualizou a proposta. Confira a nova versão antes de contratar." |
| Already awarded | "Você já contratou outra proposta para este pedido." |
| Account step | "Para contratar, confirme seu e-mail. Seus pedidos continuam com você." |
| Unserved | "Nenhuma empresa respondeu a tempo. Quer enviar para outras empresas?" |

## 12. Motion

Follow `orbit_motion.dart` durations [OBSERVED file; values to be read in
CN-01]. Sheet: spring with critical damping, ≤ 300 ms; marker selection: 150 ms
scale; route transitions: existing `OrbitPageRoute` [OBSERVED].
