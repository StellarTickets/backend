# Error handling

`GlobalExceptionFilter` is registered in `src/main.ts` and handles every
uncaught exception at the HTTP boundary. Known Nest HTTP exceptions retain
Nest's `{ statusCode, message, error }` response shape. Unexpected errors are
sanitised and returned as:

```json
{
  "statusCode": 500,
  "code": "INTERNAL_ERROR",
  "message": "Internal server error",
  "error": "Internal Server Error",
  "requestId": "<request id>"
}
```

The request id is taken from `X-Request-Id` when supplied; otherwise the
filter generates one. Unexpected errors are logged server-side with the
request method and URL, but their internal message and stack are never
exposed to callers.

`ValidationPipe` (registered globally in `main.ts`) rejects any
request body that doesn't match its DTO's `class-validator` decorators
before the request ever reaches a controller method.

Prisma and domain errors are mapped to stable status codes and public error
messages by the same filter. See `docs/OBSERVABILITY.md` for production
monitoring guidance.

## Troubleshooting common Soroban errors

Every on-chain write follows the non-custodial pattern in
[NON_CUSTODIAL.md](NON_CUSTODIAL.md): the API **builds** an unsigned envelope
(simulating it first), the client **signs** it in the wallet, and the API
**submits** the signed envelope and polls for the result. Where an error
surfaces tells you which step failed:

| Where it surfaces | Response | What it means |
|---|---|---|
| A `build*Tx` / `POST …/build` call | 4xx/5xx with `error: "<CONTRACT_CODE>"` and a plain `message` | The contract rejected the call during simulation. Nothing was signed or sent. The tables below map each code. |
| A `POST …/confirm` (submit) call | `500 INTERNAL_ERROR` with a `requestId` | The signed envelope was refused or failed on-chain. The cause is only in the server log, next to the same `requestId` (see the next section). |
| Any call | `503` / slow responses | Soroban RPC is unreachable or slow (see the RPC section). |

### Transaction-level errors (submit / confirm)

`StellarService.submitSignedTransaction` (`src/stellar/stellar.service.ts`) logs
`Soroban submission failed: <errorResult>` when the RPC rejects the envelope.
Search the log for the request id, then match the result code:

| Result code | Cause | Fix |
|---|---|---|
| `txTOO_LATE` | The envelope's time-bound passed before it was submitted. Every `build*Tx` envelope is valid for `TRANSACTION_BUILD_TIMEOUT_SECONDS` (default 300). The user took longer than that to sign, or the client sat on the signed XDR. | Call the build endpoint again and sign straight away. If users routinely need longer (hardware wallets, multisig), raise `TRANSACTION_BUILD_TIMEOUT_SECONDS`. |
| `txTOO_EARLY` | The server or device clock is behind the network. | Fix NTP on the API host; rebuild. |
| `txBAD_SEQ` | The source account's sequence number moved after the envelope was built: another transaction from the same wallet landed first, or the same envelope was signed twice. | Rebuild and sign again. Do not reuse an old signed XDR. |
| `txBAD_AUTH` | The signature does not match: the wrong wallet signed, the wallet was on another network, or the XDR was changed after signing. | Sign with the account the envelope was built for, on the network in `STELLAR_NETWORK`. |
| `txINSUFFICIENT_BALANCE` / `txINSUFFICIENT_FEE` | The wallet cannot pay the fee or the ticket price. | Fund the wallet. With `FEATURE_FEE_BUMP=true` the platform pays the fee, up to `FEE_BUMP_MAX_FEE_STROOPS`. |
| `txSOROBAN_INVALID` / resource errors | The envelope was not prepared for the current ledger state (stale footprint or fees). | Rebuild: the build step re-simulates and refreshes the footprint. |
| `Transaction <hash> failed on-chain` | It was accepted, then failed when applied, usually because state changed between build and submit (sold out, sale window closed, ticket transferred). | Rebuild. If the contract now rejects it, the build call returns the matching contract code. |
| `Timed out waiting for transaction <hash> to land` | It was submitted but no result arrived within `TRANSACTION_POLL_TIMEOUT_SECONDS` (default 15). It **may still land.** | Do not sign a new one straight away. Check the hash on a Stellar explorer. Once its time-bound has passed, a rebuild is safe. |
| `TRY_AGAIN_LATER after N retries` | The RPC node refused new transactions (load). The service already retried. | Retry after a short wait; check RPC health. |
| `DUPLICATE` (log only) | The same envelope was submitted twice. | Nothing to do: the API polls the existing hash. |

### Soroban RPC problems

| Symptom | Cause | Fix |
|---|---|---|
| `Soroban RPC circuit breaker is open` in the log, requests failing fast | Three consecutive RPC failures opened the breaker; calls are refused for 30 s, then one probe is allowed. | Check `SOROBAN_RPC_URL` and the provider's status page. It closes on its own once a probe succeeds. |
| Timeouts on every Soroban call | The RPC is slow or unreachable. Each call times out after `SOROBAN_RPC_TIMEOUT_MS` (default 10000) and is retried. | Use a closer or less loaded RPC provider, or raise the timeout. |
| `Soroban simulation failed for <fn>` without a contract code | A host error that is not a ticketing-contract error, for example wrong contract arguments or a missing ledger entry. | Check that `TICKETING_CONTRACT_ID` is deployed on `STELLAR_NETWORK`, and that the API and contract versions match. |
| Boot fails: RPC URL / network mismatch | `SOROBAN_RPC_URL` points at a different network than `STELLAR_NETWORK`, or mainnet without https. | Fix the pair. See [CONFIGURATION.md](CONFIGURATION.md). |

### Contract errors seen most often

| Code | Error | HTTP | Usual cause and fix |
|---|---|---|---|
| 35 | `TierPriceNotSet` → `TIER_PRICE_NOT_SET` | 409 | The tier has no primary sale price on-chain. The organizer must set the tier price before tickets in that tier can be bought or issued. |
| 50 / 59 | `SoldOut` / `TierSoldOut` | 409 | Event or tier capacity reached. Raise the capacity (organizer) or pick another tier. |
| 88 / 89 | `SaleNotStarted` / `SaleEnded` | 409 / 410 | Outside the ticket type's sale window. Check the window times (UTC) against the ledger time. |
| 16 / 70 | `PurchaseTooSoon` / `PurchaseLimitExceeded` | 429 | Per-wallet purchase cooldown or limit. Wait, or buy from another wallet if the event allows it. |
| 71 | `NotOnAllowlist` | 403 | Presale is on and the wallet is not on the allowlist. |
| 58 | `EventCancelled` | 410 | The event was cancelled on-chain; only refunds remain. |
| 6 | `NotOrganizer` | 403 | The signing wallet is not the event's organizer wallet. |
| 41 | `OrganizerNotApproved` | 403 | The organizer wallet has not been approved by the contract admin. |
| 67 | `ContractPaused` | 503 | The contract admin paused the contract. |
| 2 | `NotInitialized` | 503 | `TICKETING_CONTRACT_ID` points at a contract that was never initialized, often a fresh deploy or the wrong network. |
| 3 | `EventNotFound` | 404 | The event was never published on-chain, or the contract id changed. |

### Every contract error

The source of truth is `src/stellar/soroban-errors.ts` (the API mapping) and
`src/stellar/generated/ticketing/types.ts` (the numeric codes). The API returns
`error` as the machine code, plus the status and message below.

| Code | Contract error | `error` | HTTP | `message` |
|---|---|---|---|---|
| 1 | `AlreadyInitialized` | `ALREADY_INITIALIZED` | 409 | The contract has already been initialized |
| 2 | `NotInitialized` | `NOT_INITIALIZED` | 503 | The ticketing contract is not initialized |
| 3 | `EventNotFound` | `EVENT_NOT_FOUND` | 404 | Event not found on-chain |
| 4 | `EventAlreadyExists` | `EVENT_ALREADY_EXISTS` | 409 | An event with this id already exists on-chain |
| 5 | `TicketNotFound` | `TICKET_NOT_FOUND` | 404 | Ticket not found on-chain |
| 6 | `NotOrganizer` | `NOT_ORGANIZER` | 403 | Only the event organizer can perform this action |
| 7 | `NotOwner` | `NOT_OWNER` | 403 | Only the ticket owner can perform this action |
| 8 | `AlreadyUsed` | `ALREADY_USED` | 409 | The ticket has already been checked in |
| 9 | `Revoked` | `REVOKED` | 410 | The ticket has been revoked |
| 10 | `NotForResale` | `NOT_FOR_RESALE` | 409 | The ticket is not listed for resale |
| 11 | `ResalePriceExceedsCap` | `RESALE_PRICE_EXCEEDS_CAP` | 400 | The resale price exceeds the event's resale cap |
| 12 | `InvalidPrice` | `INVALID_PRICE` | 400 | The price is invalid |
| 13 | `InvalidRoyalty` | `INVALID_ROYALTY` | 400 | The royalty exceeds 100% |
| 14 | `EscrowNotEnabled` | `ESCROW_NOT_ENABLED` | 400 | Escrow is not enabled for this event |
| 15 | `EventNotEnded` | `EVENT_NOT_ENDED` | 409 | The event has not reached its escrow release ledger |
| 16 | `PurchaseTooSoon` | `PURCHASE_TOO_SOON` | 429 | The purchase was made too soon after the previous one |
| 17 | `NotAdmin` | `NOT_ADMIN` | 403 | Only the contract admin can perform this action |
| 18 | `EventAlreadyStarted` | `EVENT_ALREADY_STARTED` | 409 | This action is only available before the event starts |
| 19 | `InvalidEventTime` | `INVALID_EVENT_TIME` | 400 | The event start time must be in the future |
| 20 | `TransfersFrozen` | `TRANSFERS_FROZEN` | 409 | Transfers are frozen for this event |
| 21 | `ResaleClosed` | `RESALE_CLOSED` | 409 | Resale listings are closed for this event |
| 22 | `InvalidLottery` | `INVALID_LOTTERY` | 400 | The lottery entrants or winner count are invalid |
| 23 | `GiftClaimNotFound` | `GIFT_CLAIM_NOT_FOUND` | 404 | No gift claim exists for this ticket |
| 24 | `GiftClaimExpired` | `GIFT_CLAIM_EXPIRED` | 410 | The gift claim has expired |
| 25 | `InvalidSecret` | `INVALID_SECRET` | 400 | The gift secret does not match the stored hash |
| 26 | `InvalidExpiry` | `INVALID_EXPIRY` | 400 | The expiry must be in the future |
| 27 | `EmptyBatch` | `EMPTY_BATCH` | 400 | The batch is empty |
| 28 | `BatchTooLarge` | `BATCH_TOO_LARGE` | 400 | The batch exceeds the maximum batch size |
| 29 | `InvalidPaymentToken` | `INVALID_PAYMENT_TOKEN` | 400 | The proposed payment token is not a valid token contract |
| 30 | `NoPendingPaymentToken` | `NO_PENDING_PAYMENT_TOKEN` | 409 | There is no pending payment token change |
| 31 | `TimelockNotElapsed` | `TIMELOCK_NOT_ELAPSED` | 409 | The payment token change timelock has not elapsed |
| 32 | `TicketsAlreadyIssued` | `TICKETS_ALREADY_ISSUED` | 409 | Tickets have already been issued for this event |
| 33 | `TransferLimitExceeded` | `TRANSFER_LIMIT_EXCEEDED` | 409 | The ticket has reached its event's transfer limit |
| 34 | `ResalePriceBelowFloor` | `RESALE_PRICE_BELOW_FLOOR` | 400 | The resale price is below the event's resale floor |
| 35 | `TierPriceNotSet` | `TIER_PRICE_NOT_SET` | 409 | No primary sale price is configured for this tier |
| 36 | `InvalidMultiplier` | `INVALID_MULTIPLIER` | 400 | The resale multiplier is below the face-value floor |
| 37 | `EmptyNameOrCategory` | `EMPTY_NAME_OR_CATEGORY` | 400 | The event name or category is empty |
| 38 | `StringTooLong` | `STRING_TOO_LONG` | 400 | A name, category, tier or seat exceeds the maximum length |
| 39 | `SelfTransfer` | `SELF_TRANSFER` | 400 | A ticket cannot be transferred to its current owner |
| 40 | `SelfPurchase` | `SELF_PURCHASE` | 400 | The seller cannot buy their own resale listing |
| 41 | `OrganizerNotApproved` | `ORGANIZER_NOT_APPROVED` | 403 | This organizer is not approved to create events |
| 42 | `ResaleListingActive` | `RESALE_LISTING_ACTIVE` | 409 | Cancel the active resale listing before performing this action |
| 43 | `InvalidTicketLifecycle` | `INVALID_TICKET_LIFECYCLE` | 409 | The stored ticket has an unknown lifecycle status |
| 44 | `SamePaymentToken` | `SAME_PAYMENT_TOKEN` | 400 | The proposed payment token is already active |
| 45 | `MathOverflow` | `MATH_OVERFLOW` | 400 | A financial calculation overflowed |
| 46 | `NotTransferable` | `NOT_TRANSFERABLE` | 409 | Tickets for this event are not transferable |
| 47 | `MetadataUriNotSet` | `METADATA_URI_NOT_SET` | 404 | This ticket has no metadata URI |
| 48 | `TicketNotUsed` | `TICKET_NOT_USED` | 409 | The ticket has not been checked in |
| 49 | `RetentionPeriodNotElapsed` | `RETENTION_PERIOD_NOT_ELAPSED` | 409 | The used ticket's retention period has not elapsed |
| 50 | `SoldOut` | `SOLD_OUT` | 409 | The event has reached its maximum ticket count |
| 51 | `InvalidCapacity` | `INVALID_CAPACITY` | 400 | The capacity is below the number of tickets already issued |
| 52 | `CheckInWindowClosed` | `CHECK_IN_WINDOW_CLOSED` | 410 | Check-in is outside the event window |
| 53 | `InvalidCheckInWindow` | `INVALID_CHECK_IN_WINDOW` | 400 | The check-in window ends before the event starts |
| 54 | `TicketExpired` | `TICKET_EXPIRED` | 410 | The ticket has passed its expiry time |
| 55 | `InvalidTicketExpiry` | `INVALID_TICKET_EXPIRY` | 400 | The ticket expiry must be in the future |
| 56 | `ReentryNotAllowed` | `REENTRY_NOT_ALLOWED` | 409 | This event does not allow re-entry |
| 57 | `ReentryLimitReached` | `REENTRY_LIMIT_REACHED` | 409 | The ticket has used all of its re-entries |
| 58 | `EventCancelled` | `EVENT_CANCELLED` | 410 | The event has been cancelled |
| 59 | `TierSoldOut` | `TIER_SOLD_OUT` | 409 | The tier has reached its issuance cap |
| 60 | `InvalidMaxUses` | `INVALID_MAX_USES` | 400 | The maximum uses is invalid |
| 66 | `GiftClaimAlreadyExists` | `GIFT_CLAIM_ALREADY_EXISTS` | 409 | A gift claim already exists for this ticket |
| 67 | `ContractPaused` | `CONTRACT_PAUSED` | 503 | The ticketing contract is paused |
| 68 | `RefundWindowExpired` | `REFUND_WINDOW_EXPIRED` | 410 | The refund window for this ticket has expired |
| 69 | `AlreadyRefunded` | `ALREADY_REFUNDED` | 409 | The ticket has already been refunded |
| 70 | `PurchaseLimitExceeded` | `PURCHASE_LIMIT_EXCEEDED` | 429 | The wallet has reached its purchase limit for this event |
| 71 | `NotOnAllowlist` | `NOT_ON_ALLOWLIST` | 403 | This wallet is not on the event presale allowlist |
| 72 | `PresaleNotStarted` | `PRESALE_NOT_STARTED` | 409 | The presale has not started |
| 73 | `PresaleEnded` | `PRESALE_ENDED` | 410 | The presale has ended |
| 74 | `InvalidPlatformFee` | `INVALID_PLATFORM_FEE` | 400 | The platform fee exceeds 100% |
| 75 | `AuctionNotFound` | `AUCTION_NOT_FOUND` | 404 | No auction exists for this ticket |
| 76 | `AuctionEnded` | `AUCTION_ENDED` | 409 | The auction has ended |
| 77 | `AuctionNotEnded` | `AUCTION_NOT_ENDED` | 409 | The auction is still open |
| 78 | `AuctionActive` | `AUCTION_ACTIVE` | 409 | Settle the active auction before performing this action |
| 79 | `AuctionHasBids` | `AUCTION_HAS_BIDS` | 409 | The auction already has bids and cannot be cancelled |
| 80 | `InvalidAuctionEnd` | `INVALID_AUCTION_END` | 400 | The auction end is invalid |
| 81 | `BidTooLow` | `BID_TOO_LOW` | 400 | The bid does not beat the highest bid or meet the reserve |
| 82 | `OfferNotFound` | `OFFER_NOT_FOUND` | 404 | No offer exists for this ticket |
| 83 | `OfferAlreadyExists` | `OFFER_ALREADY_EXISTS` | 409 | An offer already exists for this ticket |
| 84 | `NotApproved` | `NOT_APPROVED` | 403 | The caller is not the approved operator for this ticket |
| 85 | `ResaleFundsOutstanding` | `RESALE_FUNDS_OUTSTANDING` | 409 | Resale bids or offers are still held in escrow |
| 86 | `ZoneNotAllowed` | `ZONE_NOT_ALLOWED` | 403 | The ticket's tier may not enter this zone |
| 87 | `InvalidZones` | `INVALID_ZONES` | 400 | Too many zones, or a zone label is empty or too long |
| 88 | `SaleNotStarted` | `SALE_NOT_STARTED` | 409 | The primary sale has not started |
| 89 | `SaleEnded` | `SALE_ENDED` | 410 | The primary sale has ended |
| 90 | `InvalidSaleWindow` | `INVALID_SALE_WINDOW` | 400 | The sale window ends at or before it starts |
| 91 | `TicketNotYetValid` | `TICKET_NOT_YET_VALID` | 409 | The ticket's validity window has not opened |
| 92 | `TicketValidityEnded` | `TICKET_VALIDITY_ENDED` | 410 | The ticket's validity window has closed |
| 93 | `InvalidValidityWindow` | `INVALID_VALIDITY_WINDOW` | 400 | The validity window ends at or before it starts |
| 94 | `InvalidPerks` | `INVALID_PERKS` | 400 | Too many perks, or a perk label is empty or too long |
| 95 | `InvalidEventMetadata` | `INVALID_EVENT_METADATA` | 400 | An event metadata key or value is empty or too long |
| 96 | `EventMetadataFull` | `EVENT_METADATA_FULL` | 400 | The event already holds the maximum number of metadata entries |
| 97 | `NoPendingAdmin` | `NO_PENDING_ADMIN` | 409 | There is no pending admin transfer |
| 98 | `NotPendingAdmin` | `NOT_PENDING_ADMIN` | 403 | The caller is not the nominee for the pending admin transfer |
