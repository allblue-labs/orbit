# Shared integration decisions and blockers

Status: open. Toolkit (Codex) has no code or documents in the repository at
`staging` `660931fc`, so every Toolkit item below is a proposal awaiting its
owner's answer. Each item has a recommended default so CN work can continue if
the answer agrees.

## 1. Decisions to make with Toolkit

| ID | Topic | Question | Recommended default | Needed by |
|---|---|---|---|---|
| T-01 | Shell ownership | Who owns the public mobile shell and the Toolkit tab? | Connect owns the shell (router, `StatefulShellRoute`, navigation bar, `ConnectRuntime`). Toolkit owns everything under `/toolkit` and provides one root widget + route subtree registered through a small interface (`ToolkitEntry { routes, rootBuilder, badgeStream? }`). Web: Toolkit owns `/toolkit/**` pages; Connect owns the bottom nav on mobile-width web | CN-01 |
| T-02 | Consumer identity | Does Toolkit need a public (non-professional) identity? If yes, share the Connect party/account? | Share **one** public identity: `connect_parties` / `connect_accounts` renamed conceptually to "public party", with audience claim list `["orbit-connect", "orbit-toolkit"]`; each product keeps its own data tables and RLS. Professionals use their existing `User` in Toolkit | CN-01 |
| T-03 | Professional access to Toolkit | Does Toolkit require a professional session, a Toolkit-specific entitlement, or both? | Use existing internal JWT + a `PlanCapability` owned by Toolkit (ADR-006 two-gate rule); Connect only links to it | CN-01 |
| T-04 | Taxonomy | Are service categories and equipment types shared vocabulary? | One code-owned taxonomy module (`backend/src/contracts/taxonomy/`), versioned; Connect owns categories, Toolkit owns equipment knowledge and may extend equipment types; both read the same IDs | CN-02 |
| T-05 | RLS context keys | Toolkit may add its own `app.*` keys | Coordinate one PR that appends keys to `CONTEXT_KEYS` in a fixed order; never reorder existing keys | CN-01 |
| T-06 | Migrations | Both teams add migrations to the same `prisma/migrations` folder | Timestamped names prefixed `connect_` / `toolkit_`; rebase before merge; never edit the other team's migration; shared extension migrations (PostGIS) are created once by whoever needs them first, reviewed by both | Ongoing |
| T-07 | Outbox / jobs | Both need org-less async work | Each product has its own outbox table; a shared lease/claim helper extracted from `public-contact` only if both implement it (avoid premature abstraction) | CN-01 |
| T-08 | Media | Toolkit may host public media (manuals, diagrams) | Shared storage providers and image pipeline; separate tables and buckets/prefixes per product | CN-03 |
| T-09 | Push | Shared device installation for public party? | `connect_party_installations` keyed by `device_instance_id`, reusable by Toolkit through the shared public party (T-02) | CN-03 |
| T-10 | Deep links | `.well-known` files and app links | One owner (Connect) edits `apple-app-site-association` / `assetlinks.json`; Toolkit paths added through PRs reviewed by both | CN-02 |
| T-11 | Toolkit inside Connect journeys | Should consumers see Toolkit content (e.g. maintenance tips) in request flows? | Out of scope for this cycle; interface allows a later "related content" slot | — |

## 2. Infrastructure and platform blockers

| ID | Blocker | Impact | Owner | Recommended resolution |
|---|---|---|---|---|
| B-01 | Toolkit coordination channel | T-items cannot close | Product + both agents | Async decision log in this file; one sign-off per item |
| B-02 | Map tiles and SDK | No map without it; CSP and privacy depend on the provider | Product + infra | MapLibre + self-hosted vector tiles (Protomaps PMTiles) on the existing R2/CDN, no per-request vendor key, no third-party location sharing. Alternatives: MapTiler/Stadia (cost per load, data processor in LGPD terms). Adds `maplibre_gl` (Flutter) and `maplibre-gl` (web) dependencies |
| B-03 | PostGIS | CN-06 `postgis` backend | Infra | Switch CloudNativePG `imageName` to the PostGIS variant of the same PG major, local `POSTGRES_IMAGE` to `postgis/postgis:17-*`, verify backup/restore images, then `CREATE EXTENSION postgis` in a migration. Until then the `bbox` backend serves production (D-09) |
| B-04 | App attestation and bot protection | Guest issuance abuse | Infra + mobile | Play Integrity + App Attest via native code (new platform setup), Cloudflare Turnstile on web (CSP change); rollout in soft-fail mode |
| B-05 | Commercial packaging | Which plans include `CONNECT_MARKETPLACE`; whether regional distribution is a higher tier; limits (open opportunities) | Product/commercial | Proposal: Professional and above include direct requests; regional distribution in Professional+; no usage fee in this cycle |
| B-06 | Legal | Consumer terms, privacy notice, provider terms, review policy, DPIA, retention periods (01 §10) | Legal | Draft in time for CN-01 (consumer) and CN-02 (provider) |
| B-07 | Phone verification | SMS channel does not exist | Product + infra | Defer; email only in this cycle |
| B-08 | Audio | Recorder dependency, codec choice, transcoding, scanning | Mobile + infra | AAC/M4A recorded natively, server validates container/duration without transcoding; no malware scanner exists for any media today — acceptable for images (re-encoded) but audio is served as-is, so keep audio behind its flag until a scanning or re-mux decision |
| B-09 | Moderation operations | Who reviews reports, SLA, appeals | Product + support | Platform admins in the existing `/plataforma` area; SLA 2 business days; appeals by email |
| B-10 | Mobile dark theme scope | Dark tokens only for Connect surfaces or app-wide | Design | Connect surfaces first (05 §7.1) |
| B-11 | Mobile store review | Guest mode with location and contact data may change privacy labels | Mobile release | Update labels before the first flag-on release (CN-09) |

## 3. Decisions recorded here that do **not** need Toolkit

| ID | Decision | Reference |
|---|---|---|
| S-01 | Consumer principal separate from `User` and portal identity | 00 D-01, ADR-005 |
| S-02 | Connect quotations separate from ERP `Quote` until engagement | 00 D-05 |
| S-03 | No realtime transport this cycle | 00 D-07 |
| S-04 | Bounded regional fan-out (3 + 2) | 00 D-10 |
| S-05 | Live eligibility checks at every commercial boundary | 00 D-13 |
| S-06 | AI is contracts-only; validator applies to humans now | 00 D-17, 02 §9 |

## 4. Open questions with defaults

| Question | Default used in this package |
|---|---|
| Can a consumer request quotes for a business (CNPJ)? | Yes, `property_type = COMMERCIAL`; CNPJ collected only at ERP conversion |
| Should companies see the consumer's phone before engagement? | No (L2 only after engagement) |
| Do indicative prices on profiles bind the company? | No; labelled "a partir de" / "faixa de preço" |
| Can a consumer re-open an expired request? | No; "Pedir novamente" creates a prefilled new request |
| Should a portal customer (`/cliente`) see Connect history with the same company? | Not in this cycle; after conversion the company can invite the customer to the portal through the existing flow |
| Can a professional user also be a consumer on the same device? | Yes, as two separate identities (D-18) |
