# 22 — CN-05 proposals, negotiation and contracting: implemented contract

Status: implemented on `feat/cn-05-orcamentos` (base `integration/connect`
after the CN-04 merge). Report: [23](23-cn05-completion-report.md).
Previous step: [20](20-cn04-conversations-contract.md).

This is the contract as built, not a proposal. Where it differs from CN-00,
§13 says so.

## 1. Scope

- A company answers a request recipient with a **structured, versioned
  proposal**: a service quote (`SERVICE_QUOTE`) or a technical-visit
  proposal (`TECHNICAL_VISIT`).
- Each proposal has items (`SERVICE`, `LABOR`, `MATERIAL`, `VISIT`, `FEE`)
  with quantity, unit price and per-item discount. It also carries a global
  discount and its reason, payment terms and methods, maximum installments,
  validity, start date, availability, duration, warranty, materials, notes
  and limitations.
- **Negotiation** goes through the CN-04 conversation. The consumer asks for
  an adjustment; the company may issue a new version. There are no automatic
  counter-offers, auctions or AI.
- **Contracting**:
  - a Party **account** accepts exactly the version it saw, with explicit
    confirmation and consent to share its contact;
  - visitors browse and negotiate, but must sign up to accept;
  - only one active contract is allowed per request.
- After acceptance, the **contracted company** receives the exact contact
  and address. It schedules, completes, cancels and, on demand, converts the
  contract into an ERP customer, an approved quote and optionally a
  work order (OS). No financial entries are posted.
- Out of scope:
  - payments, charges and invoices;
  - regional matching (CN-07);
  - CN-06;
  - AI that drafts or sends proposals.

## 2. Data model (migration `20261221100000_cn05_connect_proposals`)

| Table | Role |
|---|---|
| `connect_proposals` | One row per **version**, keyed by recipient and version number. Holds status, content columns, the totals (`subtotal`, `fees_total`, `discount`, `total` as `numeric(14,2)`), `content_hash`, `policy_version`, `engine_version`, `source`, `row_version`, `adjustment_requested_at` and the decline reason. |
| `connect_proposal_items` | Lines. A database CHECK enforces `total = round(quantity × unit_price, 2) − discount`. |
| `connect_proposal_events` | Append-only domain events: CREATED, SENT, VIEWED, SUPERSEDED, WITHDRAWN, EXPIRED, DECLINED, ACCEPTED, ADJUSTMENT_REQUESTED, OWNERSHIP_MERGED. |
| `connect_contracts` | The contract. A partial unique index allows one ACTIVE contract per request. Stage is `CONTRACTED → SCHEDULED → COMPLETED`, or `CANCELLED`. |
| `connect_contract_contacts` | Contact and address disclosed at acceptance, plus the consent version (`connect.contract-contact.v1`). Visible only to the contracted company and to the Party. |
| `connect_contract_events` | Append-only: ACCEPTED, SCHEDULED, COMPLETED, CANCELLED, ERP_CONVERTED, CONTACT_REDACTED, OWNERSHIP_MERGED. |
| `connect_erp_links` | Traceable link from a contract to the ERP customer, quote and operation it created. Carries `status` (IN_PROGRESS/DONE), `claimed_until` (a 3-minute reservation) and the per-step results. |
| `connect_messages.proposal_id` | Links a conversation message to the version it negotiates. |

Every table has `FORCE ROW LEVEL SECURITY`. Policies are split by side:

- **Company**: same organization **and** an accessible business unit.
  - Drafts can be written under RLS.
  - Every transition after the draft goes through definer functions.
- **Party**: own rows only.
  - Drafts are never visible.
  - Contract contacts are readable only by the owner.

Guards are triggers:

- a sent version is immutable;
- items of a non-draft version are immutable;
- a recipient with an active contract cannot be declined, expired or
  cancelled.

The CN-03 functions `app_connect_request_cancel` and
`app_connect_request_expire` are redefined, each with one extra condition.
`CONNECT_OPPORTUNITY_CONTRACTED` blocks the cancellation of a contracted
request.

## 3. Lifecycle

```
DRAFT ─send─▶ SENT ─view─▶ VIEWED
SENT|VIEWED ─▶ SUPERSEDED  (the same company sends a newer version)
            ─▶ WITHDRAWN   (company)
            ─▶ DECLINED    (consumer; or another proposal was accepted)
            ─▶ EXPIRED     (validity passed: worker, or found at accept time)
            ─▶ ACCEPTED    (consumer account, explicit confirmation)
```

- A recipient has **at most one draft**. A new draft can copy the latest
  version (`fromLatest`), with validity reset.
- Sending:
  1. re-evaluates the content with the engine (§5);
  2. writes the hash;
  3. marks the previous live version SUPERSEDED.

  The first send also records the CN-03 acknowledgement
  (`IMPLICIT_FIRST_PROPOSAL`) in the same transaction, when the recipient
  was still DELIVERED.
- Reads show EXPIRED as soon as `validUntil` passes, even before the worker
  writes it. `acceptable` is computed by the server.
- Acceptance (`app_connect_proposal_accept`) locks the request and:
  - is idempotent per consumer key;
  - checks that the hash equals what the consumer saw (else
    `CONNECT_PROPOSAL_STALE`);
  - checks status and validity (`_SUPERSEDED`, `_WITHDRAWN`, `_EXPIRED`,
    `_NOT_LIVE`);
  - checks company eligibility (`CONNECT_COMPANY_INELIGIBLE`), using the
    profile's `eligible_until` mark and the organization and unit status.

  Then, in a single transaction, it:
  - creates the contract and contact rows;
  - declines the other live proposals of the request with
    `ANOTHER_PROPOSAL_ACCEPTED`;
  - writes informative conversation lines (`PROPOSAL_ACCEPTED` to the
    winner, `PROPOSAL_NOT_SELECTED` to the others).

  An expiry found during acceptance is committed before the refusal is
  returned.
- Contract stages: `SCHEDULE` (with a date), `COMPLETE` and `CANCEL` (with
  a reason). Each writes an event and an informative line
  (`CONTRACT_SCHEDULED`, `CONTRACT_COMPLETED`, `CONTRACT_CANCELLED`).
- Read models reflect the contract without changing CN-03 states:
  - the request carries `contracted: true` and `statusLabel` "Contratada";
  - the consumer is no longer offered `CANCEL`;
  - the company opportunity offers no actions (no `DECLINE`).
- Party merge moves proposals, contracts, contacts and events to the
  surviving Party. Party erasure redacts the contract contact and cancels
  the active contract.

## 4. Negotiation

`POST /connect/proposals/:id/adjustments` (with `Idempotency-Key`):

1. Sends the consumer's text through the **CN-04 conversation**, as
   `Pedido de ajuste — versão N: …`, subject to the same limits and
   anti-abuse rules.
2. Links that message to the version.
3. Marks `adjustment_requested_at`.

The message itself is the informative line; there is no duplicate system
line. Repeating the call with the same key is a no-op. The company sees the
pending adjustment and answers with a new version. Nothing is generated
automatically.

Declining (`reason` ∈ `PRICE`, `TIMING`, `SCOPE`, `CHOSE_ANOTHER`,
`GAVE_UP`, `OTHER`, plus an optional note) is private to the consumer: the
company sees only `CONSUMER_DECLINED`.

## 5. Money and the pricing engine

- Money travels as **decimal strings** (`"285.00"`), never floats. The
  database stores money as `numeric(14,2)` and quantities as
  `numeric(14,3)`.
- `connect-proposal.engine.ts` is **deterministic**: decimal.js, `HALF_UP`
  rounding to cents line by line (the same rule as the database CHECK).
  - `subtotal` is the sum of non-FEE lines.
  - `feesTotal` is the sum of FEE lines.
  - `total = max(subtotal − discount, 0) + feesTotal`. The global discount
    cannot exceed the subtotal, so fees are never discounted.
  - It returns field-level issues (`items.2.unitPrice`, …).
- `DEFAULT_PRICING_POLICY` (`connect.pricing-policy.v1`):

  | Limit | Value |
  |---|---|
  | `maxItems` | 40 |
  | `maxQuantity` | 99,999 |
  | `maxUnitPrice` | R$ 999,999.99 |
  | `maxTotal` | R$ 9,999,999.99 |
  | Validity | 24 h to 90 days |
  | `maxWarrantyDays` | 3,650 |
  | `maxInstallments` | 24 |

- `POST /connect/company/proposals/preview` returns totals and issues
  without saving. Web and mobile only display them; the client never
  computes totals.

## 6. Versioned contracts for future AI (no LLM in CN-05)

`connect-proposal.contracts.ts`, `CONNECT_PROPOSAL_CONTRACT_VERSION = 1`:

| Contract | Schema |
|---|---|
| Commercial context (request, recipient, history and policy, given to the author) | `orbit.connect.commercial-context` v1, `GET …/opportunities/:id/commercial-context` |
| Pricing policy | `orbit.connect.pricing-policy` v1 |
| Structured proposal (author input) | `orbit.connect.structured-proposal` v1 |
| Provenance on every version | `source` (`HUMAN` today), `policyVersion`, `engineVersion` (`PRICING_ENGINE_VERSION = '1'`) |

A future assistant can only fill a draft through these contracts. Sending
is always a human action.

## 7. ERP conversion (`connect.contract.convert`)

`POST /connect/company/contracts/:id/erp-conversion` with
`{ createOperation, customerId? }`:

1. Claims the link (3 minutes). A concurrent call gets
   `CONNECT_ERP_CONVERSION_IN_PROGRESS`.
2. Customer:
   - the one given; else
   - one reused by e-mail or by the last 11 digits of the phone; else
   - a new `INDIVIDUAL` customer with the service address.
3. Quote: created through `QuoteService` with the same lines (FEE becomes
   "Taxa — …"), the discount, and the origin in the notes. It is sent and
   then approved. Approval creates only the **pending forecast** that
   already exists in the ERP; nothing is posted or charged.
4. Optional work order, from the quote.
5. Records each step and a `ERP_CONVERTED` event with `totalsMatch`.

Repeating the call returns the same link. A failure releases the claim.

## 8. API (`/api/v1`, OpenAPI `openapi/party-connect-v1.openapi.json`)

Party (`PartyGuard`, visitor or account):

| Method | Path | Notes |
|---|---|---|
| GET | `/connect/proposals[?requestId]` | Current and previous sent versions |
| GET | `/connect/proposals/:id` | Detail; marks VIEWED |
| POST | `/connect/proposals/:id/decline` | Reason plus a private note |
| POST | `/connect/proposals/:id/adjustments` | `Idempotency-Key` |
| POST | `/connect/proposals/:id/accept` | Account only; `Idempotency-Key`; `contentHash`, `confirmed`, `shareContact`, `fullName`, `phone`, `address`, `email?` |
| GET | `/connect/contracts[?requestId]`, `/connect/contracts/:id` | Tracking |

Company (`@MobileManagement('connect')`, RLS by organization and unit):

| Method | Path | Permission |
|---|---|---|
| GET | `/connect/company/opportunities/:id/proposals` | `connect.request.read` |
| GET | `/connect/company/opportunities/:id/commercial-context` | `connect.request.read` |
| POST | `/connect/company/opportunities/:id/proposals` | `connect.proposal.manage` |
| POST | `/connect/company/proposals/preview` | `connect.proposal.manage` |
| GET/PATCH/DELETE | `/connect/company/proposals/:id` | read / manage (PATCH uses `expectedRowVersion`) |
| POST | `/connect/company/proposals/:id/send`, `…/withdraw` | `connect.proposal.manage` |
| GET | `/connect/company/contracts[?opportunityId]`, `…/:id` | `connect.request.read` |
| POST | `/connect/company/contracts/:id/stage` | `connect.proposal.manage` |
| POST | `/connect/company/contracts/:id/erp-conversion` | `connect.contract.convert` |

New public errors:

- `CONNECT_PROPOSAL_NOT_FOUND`, `_INVALID`, `_NOT_SENDABLE`,
  `_NOT_EDITABLE`, `_STALE`, `_EXPIRED`, `_SUPERSEDED`, `_WITHDRAWN`,
  `_NOT_LIVE`;
- `CONNECT_OPPORTUNITY_CLOSED`, `CONNECT_OPPORTUNITY_CONTRACTED`;
- `CONNECT_ACCOUNT_REQUIRED`, `CONNECT_COMPANY_INELIGIBLE`;
- `CONNECT_CONTRACT_NOT_FOUND`, `CONNECT_CONTRACT_NOT_ACTIVE`;
- `CONNECT_CONTACT_INVALID`;
- `CONNECT_ERP_CONVERSION_IN_PROGRESS`.

## 9. Flags, plans and permissions

- `CONNECT_PROPOSALS_ENABLED`:
  - effective only with `CONNECT_CONVERSATIONS_ENABLED`;
  - exposed to apps as `features.proposals` in `/connect/config`;
  - with the flag off, the routes are not registered (404) and both apps
    hide the blocks.
- Commercial eligibility uses the existing billing, RBAC and entitlements.
  - Connect is available on every plan that already grants
    `connect.request.read`, including **Essencial** and the **15-day
    trial**.
  - The migration adds `connect.proposal.manage` and
    `connect.contract.convert` where `connect.request.read` exists: in plans,
    in subscription snapshots (current and pending) and in the
    ADMINISTRATOR role. `team-roles.ts` and `plan-route-permissions.ts`
    match.
- There are **no commercial message or proposal quotas**. The limits are
  anti-abuse only (CN-03/CN-04) and the policy maxima above.
- Provider terms: `assertCommercial` requires accepted terms when
  `CONNECT_PROVIDER_TERMS_REQUIRED=true`. While the legal text is not
  approved (B-06), nothing is published and the public release stays
  blocked.

## 10. Worker

The CN-04 conversation worker tick also expires due proposals, in batches
and only when the flag is on, before notifying and closing:
`tick → { notified, closed, expired }`.

## 11. Security and data protection

- A Party sees only its own requests' sent versions. A company sees only its
  own versions, so **competitors never see each other's prices**: RLS is per
  recipient organization and unit. A competitor learns only "not selected".
- Exact contact and address exist only after acceptance, only for the
  contracted company, and only with consent (versioned). Before that, the
  company sees the CN-03 approximate locality.
- Cross-Party, cross-tenant and cross-unit access returns 404.
- Management tokens cannot use Party routes, and the reverse.
- Party erasure redacts the contact and records `CONTACT_REDACTED`.

## 12. Clients

- **Public app (Flutter)**:
  - proposal blocks in the Pedidos tab and in the request detail;
  - commercial detail (items, totals, conditions, validity), version
    history and events;
  - adjustment and decline sheets;
  - contracting screen:
    - visitors see the account step (code by e-mail) only here;
    - account holders fill contact and address, then give explicit
      confirmation and consent;
    - the idempotency key stays the same on retry;
  - confirmation and tracking card.

  The screens support light and dark themes.
- **Professional area (Flutter)**: proposals block in the opportunity, with:
  - draft composition and server preview;
  - send, new version and withdraw;
  - states, and the adjustment-requested notice;
  - contract card with contact, schedule/complete and ERP conversion.
- **Web portal**: the same professional features inside the opportunity
  detail (`connect-proposals.tsx`). It has no map and no public journey.

## 13. Differences from the CN-00 proposals

- Acceptance requires a Party **account**. Visitors can read and negotiate.
  CN-00 left the identity level for contracting open.
- Eligibility at acceptance reads the profile's eligibility mark instead
  of billing. Billing is not readable under Party RLS, and the mark is
  renewed by the worker and invalidated by subscription triggers.
- ERP conversion approves the quote so the existing pending forecast
  appears. It posts no definitive financial entries and creates no
  charges.
- Contracting keeps the CN-03 request in SUBMITTED and the recipient in
  ACKNOWLEDGED. The contract is its own aggregate, and a guard protects the
  recipient.
