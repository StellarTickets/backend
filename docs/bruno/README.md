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

## Regenerating

```bash
npm run docs:api     # rewrite docs/bruno/ from src/**/*.controller.ts + DTOs
npm run docs:check   # CI gate: fails if the collection is stale
```
