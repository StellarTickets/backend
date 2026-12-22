# Bruno API collection

Generated [Bruno](https://www.usebruno.com/) request collection for the
StellarTickets backend. Requests are grouped into an area directory per
controller (for example `docs/bruno/refunds/Create.bru`).

> **Do not hand-edit the `.bru` files.** They are generated from the NestJS
> controllers and DTOs. Regenerate with `npm run docs:api`; `npm run docs:check`
> fails if the committed collection drifts from the source.

See [`docs/API.md`](../API.md) for full request/response examples and
[`docs/REFUNDS.md`](../REFUNDS.md) for refund eligibility rules.

## Using the collection

1. In Bruno, choose **Open Collection** and select `docs/bruno/`.
2. Configure the collection variables below (in a Bruno environment or the
   collection's variable editor):

| Variable | Description | Example |
|---|---|---|
| `baseUrl` | API origin, without the `/v1` suffix | `http://localhost:3000` |
| `accessToken` | JWT from `POST /v1/auth/login` (`auth/Login.bru`) | `eyJhbGciOi...` |
| `ticketId` | Ticket UUID | `6f0a2c4e-8b1d-4f3a-9e5c-7d8e9f0a1b2c` |
| `id` | Refund UUID for `PATCH /v1/refunds/:id/complete` | `e4a2d3c1-0b5e-4f7a-8c9d-1e2f3a4b5c6d` |
| `eventId`, `organizationId`, `slug`, `listingId`, `deviceId`, `gateId`, `promoCodeId`, `webhookId`, `ticketTypeId`, `hash`, `chainTicketId`, `publicKey`, `qrSecret` | Resource identifiers and placeholders used by other areas | see the request that uses them |

3. Authenticated requests use the `Authorization: Bearer {{accessToken}}`
   header (`auth: bearer` in the `.bru` file). Send `auth/Login.bru` first to
   obtain a token.

## Refunds

The primary-sale refund endpoints are admin-only: the token must belong to a
user with the `PLATFORM_ADMIN` role. See [`REFUNDS.md`](../REFUNDS.md) for
eligibility and lifecycle details.

| Request | `.bru` file | Notes |
|---|---|---|
| `POST /v1/refunds` | [`refunds/Create.bru`](refunds/Create.bru) | Body `{ "ticketId": "<uuid>" }`. Creates a `PENDING` refund for an eligible ticket; rejects used, already-refunded, or post-start non-revoked tickets with `400`. |
| `PATCH /v1/refunds/:id/complete` | [`refunds/Complete.bru`](refunds/Complete.bru) | Set `id` to the refund UUID. Marks the refund `COMPLETED` and records `completedAt`. |

## Batch issuing

| Request | `.bru` file | Notes |
|---|---|---|
| `POST /v1/tickets/issue-batch` | [`tickets/Build Issue Batch.bru`](tickets/Build%20Issue%20Batch.bru) | Caller must be a member of the event's organization. Body `{ "ticketTypeId": "<uuid>", "recipients": [{ "toUserId" \| "toPublicKey", "seat"? }] }`, up to `ISSUE_BATCH_MAX_SIZE` recipients (default 50). Returns one unsigned `issue_ticket` envelope per recipient; sign each and send it to `tickets/Confirm Issue.bru`. |

## Organization invitations

Set `id` to the organization UUID. Both requests need an `OWNER` or `ADMIN`
of that organization.

| Request | `.bru` file | Notes |
|---|---|---|
| `GET /v1/organizations/:id/invitations` | [`organizations-invitations/List.bru`](organizations-invitations/List.bru) | Lists invites newest first, each with a derived `status` (`PENDING`, `ACCEPTED`, `EXPIRED`). Add `?pending=true` to list only open invites. Token hashes are never returned. |
| `POST /v1/organizations/:id/invitations` | [`organizations-invitations/Create.bru`](organizations-invitations/Create.bru) | Body `{ "email", "role"? }`. Returns the raw invite `token` once. |
| `POST /v1/organizations/invitations/accept` | [`organizations-invitations/Accept.bru`](organizations-invitations/Accept.bru) | Body `{ "token" }`, as the invited user. |

## Regenerating

```bash
npm run docs:api     # rewrite docs/bruno/ from src/**/*.controller.ts + DTOs
npm run docs:check   # CI gate: fails if the collection is stale
```
