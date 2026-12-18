# 20 — CN-04 conversations: implemented contract

Status: implemented on `feat/cn-04-conversas` (base `integration/connect`).
Report: [21](21-cn04-completion-report.md). Previous step:
[17](17-cn03-service-requests-contract.md).

This is the contract as built, not a proposal. Where it differs from CN-00,
§12 says so.

## 1. Scope

- One **contextual conversation per request recipient**: a consumer (Party)
  and one company talk about one service request. There is no free chat, no
  company-to-company or consumer-to-consumer channel, and no conversation
  without a request.
- Both Party **visitors** (guest sessions) and Party **accounts** can
  converse. Merging a visitor into an account keeps every conversation.
- Text, photos (normalised to WebP) and PDFs. System lines record lifecycle
  facts.
- Read state, unread counters, incremental polling with backoff, and push as
  a content-free signal.
- Out of scope: proposals, quotes, contracts, matching, AI agents, CN-05.

## 2. Data model (migration `20261220100000_cn04_connect_conversations`)

All ids are UUIDv7. Every table has **forced RLS**; writes go through
`SECURITY DEFINER` functions owned by `orbit_connect_definer`.

| Table | Purpose |
|---|---|
| `connect_conversations` | One row per `recipient_id` (unique). `status` OPEN / READ_ONLY / CLOSED, `status_reason` (null only while OPEN), `last_seq`, per-side counters, `version`. |
| `connect_conversation_participants` | PARTY and COMPANY rows with `last_read_seq`. |
| `connect_messages` | `seq` (dense per conversation), `kind` TEXT / SYSTEM, `sender_side`, `client_key` + `payload_hash` (idempotency), body, redaction fields. |
| `connect_message_attachments` | Private object key, MIME (`image/webp`, `application/pdf`), size, safe file name. |
| `connect_conversation_events` | Append-only audit: CREATED, MESSAGE_SENT, IMPLICIT_ACKNOWLEDGED, REPORTED, READ_ONLY, CLOSED, CONTENT_PURGED, OWNERSHIP_MERGED, ERASED. |
| `connect_conversation_reports` | Abuse reports: SPAM, HARASSMENT, FRAUD, INAPPROPRIATE, PERSONAL_DATA, OTHER. |
| `connect_conversation_outbox` | Notification queue, coalesced per conversation and audience. |
| `connect_party_devices` | Party push tokens per device instance. |
| `connect_provider_terms_acceptances` | Immutable history of company acceptances of the provider terms (version + SHA-256). |

Triggers:

- A recipient insert creates the conversation, its two participants and a
  `CONVERSATION_STARTED` system line.
- A recipient status change out of DELIVERED / ACKNOWLEDGED makes the
  conversation READ_ONLY with `RECIPIENT_DECLINED`, `RECIPIENT_EXPIRED` or
  `REQUEST_CANCELLED`.

## 3. Lifecycle

```
OPEN ──(decline | expiry | cancel)──▶ READ_ONLY ──(retention | erasure)──▶ CLOSED
```

| State | Party | Company | Polling hint |
|---|---|---|---|
| OPEN (request SUBMITTED, recipient DELIVERED/ACKNOWLEDGED) | read + send | read + send | 5 s |
| READ_ONLY | full history, cannot send | **own messages only**; Party text and attachments are hidden by RLS; `hiddenMessageCount` says how many | 60 s |
| CLOSED | tombstones (bodies redacted, attachments deleted) | tombstones | none (0) |

- **The company loses Party content** as soon as the conversation leaves
  OPEN. The policy checks `status = 'OPEN'` for every COMPANY read of PARTY
  messages and attachments, so this does not depend on application code.
- Retention: `app_connect_conversation_retention(limit, days)` closes
  READ_ONLY conversations older than `CONNECT_CONVERSATION_RETENTION_DAYS`
  (default 90). Closing redacts bodies, deletes attachment rows and queues
  their objects for deletion.
- Party erasure (`app_party_erase`, redefined) closes all the Party's
  conversations with `PARTY_ERASED`.
- Party merge (`app_party_complete_account`, redefined) moves
  conversations, participants, messages, attachments, events, reports and
  push devices to the surviving Party, and records `OWNERSHIP_MERGED` per
  conversation.

## 4. Sending (`app_connect_message_send`)

Inputs: conversation, side, Party or user, message id, `client_key`, payload
hash, body, attachments (jsonb) and limits (jsonb). In one transaction it
re-checks state, idempotency and limits, then assigns `seq`.

| Outcome | HTTP / code |
|---|---|
| SENT | 201 (`replayed: false`) |
| same key + same payload | 201 with the original message (`replayed: true`) |
| same key + different payload | 409 `IDEMPOTENCY_MISMATCH` |
| NOT_FOUND | 404 `CONNECT_CONVERSATION_NOT_FOUND` |
| READ_ONLY | 409 `CONNECT_CONVERSATION_READ_ONLY` |
| RATE_LIMITED | 429 `CONNECT_MESSAGE_RATE_LIMITED` (`retryAfterSeconds`) |
| AWAITING_REPLY | 429 `CONNECT_MESSAGE_AWAITING_REPLY` |
| ATTACHMENT_LIMIT | 429 `CONNECT_ATTACHMENT_LIMIT_REACHED` |

Limits (environment, positive integers):

| Variable | Default | Meaning |
|---|---|---|
| `CONNECT_MESSAGE_BURST` / `_WINDOW_SECONDS` | 10 / 600 | Messages per side in the window |
| `CONNECT_MESSAGE_DAILY_PARTY` | 60 | Party messages per day |
| `CONNECT_MESSAGE_DAILY_COMPANY` | 500 | Company messages per day |
| `CONNECT_MESSAGE_BEFORE_REPLY` | 5 | Party messages before the company first replies |
| `CONNECT_MESSAGE_DAILY_ATTACHMENTS` | 10 | Attachments per side per day |

Body rules: trimmed, invisible and control characters removed, at most 2,000
characters, at most 3 links. Files: at most 700,000 decoded bytes; JPEG, PNG,
WebP and HEIC become WebP (metadata stripped); PDFs are rebuilt with
pdf-lib (at most 20 pages). A file that is too large, has too many pages
or cannot be read → 400 `CONNECT_ATTACHMENT_INVALID`.
The object is uploaded before the definer call and removed if the call
fails.

**Implicit acknowledgement**: the company's first message on a DELIVERED
recipient sets it to ACKNOWLEDGED (`acknowledged_by_user_id` = sender) and
records `IMPLICIT_ACKNOWLEDGED`. The web and app footers say so.

## 5. Reading

- Messages are paginated by `seq`: `after` (newer, for polling) or `before`
  (older, for scrolling back), `limit` ≤ 50. Each page carries `latestSeq`,
  `hasOlder`, the conversation read model and `pollAfterMs`.
- `POST …/read {seq}` only moves `last_read_seq` forward. Unread count =
  messages not sent by the reader (other side and system lines) with
  `seq > last_read_seq`, **except system lines the reader caused**
  (`connect_messages.actor_side`): delivery and cancellation are caused by
  the Party, decline by the company; expiry and retention by the platform
  (count for both). A new conversation is therefore unread for the company
  and not for the consumer.
- `readByOther` (ticks) comes from the other participant's `last_read_seq`.

## 6. Notifications

The outbox is coalesced: one pending row per (conversation, audience) no
matter how many messages arrive. The worker (`CONNECT_CONVERSATION_INTERVAL_MS`,
default 15 s, batch 50) sends:

| Audience | Channel | Content |
|---|---|---|
| COMPANY | in-app `CONNECT_MESSAGE_RECEIVED` + management push | generic text; deep link `/field/connect/opportunities/<recipientId>` |
| PARTY | push to `connect_party_devices` | generic text, **no message content**; `data = {audience: 'CONNECT_PARTY', type: 'CONNECT_MESSAGE_RECEIVED', conversationId}`, deep link `/connect/conversations/<id>` |

Invalid tokens are deactivated (`app_connect_party_device_invalid`). Push is
only a signal: the screen always reads from the API, and polling works
without push permission.

App side: the Party device is registered (`PUT /connect/devices`) when a
conversation is opened, not on app start. It is unregistered on Party
sign-out. A tap is accepted only if `audience = CONNECT_PARTY`, the link
matches `/connect/conversations/<uuid>` and `recipientUserId` equals the
active Party; it routes to `/pedidos/conversas/<id>`.

## 7. API (`/api/v1`, OpenAPI `openapi/party-connect-v1.openapi.json`)

Party (Party session; visitor or account):

| Method | Path |
|---|---|
| GET | `/connect/conversations` (`requestId`, `cursor`, `limit`) |
| GET | `/connect/conversations/:id` |
| GET / POST | `/connect/conversations/:id/messages` (POST needs `Idempotency-Key`) |
| POST | `/connect/conversations/:id/read` |
| GET | `/connect/conversations/:id/attachments/:attachmentId` |
| POST | `/connect/conversations/:id/reports` |
| PUT / DELETE | `/connect/devices`, `/connect/devices/:deviceInstanceId` |

Company (management session, web or `@MobileManagement('connect')`;
`connect.request.read` to read, `connect.request.respond` to send):

| Method | Path |
|---|---|
| GET | `/connect/company/conversations` (`businessUnitId`, `unread`, …) |
| GET | `/connect/company/opportunities/:id/conversation` |
| GET / POST | `/connect/company/conversations/:id/messages` |
| POST | `/connect/company/conversations/:id/read`, `…/reports` |
| GET | `/connect/company/conversations/:id/attachments/:attachmentId` |
| GET / POST | `/connect/company/provider-terms`, `…/provider-terms/accept` |

`GET /connect/config` now has `features.conversations`. Attachments are
never public URLs: images are served inline, PDFs as `attachment` with
`nosniff`, a sandbox CSP and `no-store`.

## 8. Contracts for future consumers (no AI in CN-04)

- `CONNECT_CONVERSATION_CONTRACT_VERSION = 1` on every read model.
- Commercial event v1 (`orbit.connect.commercial-event`): ids, codes, side,
  sequence; **no text, names, contacts or location**. Event names are
  listed in `CONNECT_COMMERCIAL_EVENT_TYPES`. A future agent must read
  content through the API with a participant's authorisation, never from
  events.

## 9. Provider terms (B-06 still blocked)

`CONNECT_PROVIDER_TERMS_VERSION` + `CONNECT_PROVIDER_TERMS_SHA256` publish a
version. `CONNECT_PROVIDER_TERMS_REQUIRED=true` makes acceptance mandatory
before a company sends. Acceptances are immutable and versioned. While the
legal text is not approved (B-06), nothing is published and `REQUIRED`
stays `false`. Turning it on without a published version is refused
(`CONNECT_PROVIDER_TERMS_NOT_PUBLISHED`).

## 10. Commercial entitlement (B-05 open)

Conversations are not metered or plan-gated. Whether conversations or
replies count towards a plan is still an open commercial decision (B-05).
The limits in §4 are anti-abuse, not billing.

## 11. Security and privacy

- RLS on every table, with policies split by side. A company sees only
  conversations of its organisation **and** of the business units the user
  can access. A Party sees only its own.
- Cross-tenant, cross-unit and cross-Party access returns 404, not 403, so
  ids cannot be probed.
- Party routes do not accept management tokens and the reverse.
- The privacy notice and a contact-sharing hint (phone, e-mail, CPF) are
  reminders only; they do not block sending.
- Reports keep the reported message id and reason; they do not copy content.

## 12. Differences from the CN-00 proposals

- Push: CN-00 left push open. CN-04 ships it as a content-free signal with
  a dedicated Party device table, separate from the management device
  registry.
- Retention: fixed at 90 days after READ_ONLY (configurable) instead of
  being tied to the request archive.
- Implicit acknowledgement: added. Replying is the strongest signal that the
  company has seen the request.
