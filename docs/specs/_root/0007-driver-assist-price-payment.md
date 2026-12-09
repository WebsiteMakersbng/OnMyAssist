# 0007 Driver Assist price and payment

**Date**: 2026-12-05

**Status**: In Progress

## Summary

Customers see a final hourly price before they book Driver Assist. They can pay offline after the trip or pay online using Razorpay in test mode. Dispatch can assign online bookings once the app verifies payment.

## Context

Scope item 11 adds checkout to the existing React booking journey, Express API, and MySQL request history. The current structured flow saves an hourly subtotal and per kilometre rate and leaves the total to dispatch. The new checkout uses the hourly rate alone. Requests placed under the earlier terms keep their original pricing and labels.

The current app uses demo accounts and in memory sessions. This release uses Razorpay Test Mode with synthetic payment data. Razorpay collects payment details in hosted checkout. Keeping card data out of OnMyAssist limits the app's exposure under PCI DSS. Production accounts and any applicable merchant compliance review belong to a later live release.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | A customer can enter whole hours from the existing configured minimum through 24. Review shows the hours, hourly rate, final INR total, Pay online, Pay offline, and Book now. New checkout bookings carry no distance charge. The server requires review again if the agreed price or applicable booking terms change before submission. |
| AC-2 | Pay offline creates one booking and shows its amount and payment due after the trip. Dispatch can assign it immediately. Once the trip is completed, an admin can record one collection with a reference. The owner sees the payment as paid. |
| AC-3 | Pay online creates one pending booking and opens Razorpay Test Mode. Its price and trip survive dismissal, a failed attempt, sign in, or refresh. The owner can retry from My bookings against the same provider order. Dispatch cannot assign the booking until the server confirms a captured payment for the exact amount and currency. |
| AC-4 | Dispatch can cancel an unpaid online booking. Retries also end at the scheduled pickup time or 30 minutes after creation for Pickup now. Closed bookings stay visible in history. If the app verifies an online payment after cancellation or the deadline, the trip stays closed and dispatch sees that it owes a full refund. |
| AC-5 | Cancelling a paid online booking makes a full refund due. Staff issue it from the Razorpay dashboard and record its reference. The customer sees the refund status. The app marks it refunded only after verifying that Razorpay processed the full amount for that payment. |
| AC-6 | Double clicks, lost responses, simultaneous retries, repeated notifications, and events received out of order cannot create a second booking or dispatch a closed one. Customers can act only on their own bookings. Staff actions are attributable. Prior booking history still renders using its stored terms. |
| AC-7 | Only test checkout can run in this release. If test configuration or online checkout is unavailable, show the problem and keep the draft or existing booking recoverable. Customers who have yet to book can still choose offline payment. |

## Options considered

1. Extend the existing booking with hosted checkout. Reuse Review and My bookings. Add auditable payment state and provider attempts so dispatch and customers can resolve interrupted checkout.
2. Continue taking payment outside the app. This avoids provider integration and gives dispatch flexibility, while leaving customers without online checkout or payment status in the app.
3. Add a separate order and checkout journey. This could serve more services later, at the cost of another order lifecycle and new pages for this release.

## Decision

Use option 1 with Razorpay Standard Checkout in Test Mode. Collect payment choice beside the total on Review. Save the booking before opening online checkout. Reuse one Razorpay order for every attempt on that booking.

## Rationale

The booking already stores the selected service, duration, price, and trip. Keeping payment terms there leaves one reference for customers and dispatch. One provider order allows multiple payment attempts while letting Razorpay enforce a single paid order. Cashfree Hosted Checkout is a viable alternative with its own payment sessions. Razorpay supports the selected order reuse and dashboard refund flow.

## Feature design

### Pricing and booking screens

Enable the new flow for structured Driver Assist through the sandbox checkout setting below. Reuse the existing minimum derived from the service duration and cap the allowed quantity at 24. Require an explicit integer quantity on checkout submission. Continue computing the quote on the server under the existing service row lock. Keep the selected trip category for dispatch. Remove its distance rate and subtotal wording from all new checkout surfaces, including price summaries and staff views. Apply the existing revision and relevant choice checks. For checkout, a change only to a distance rate may refresh the revision without asking the customer to accept a new price.

Retain the quote and payment choice in the existing tab draft through sign in. Use the normal server price check before Book now. Display the server verified total as INR in the existing locale. Keep payment choice explicit, and show when each choice is due. When Book now is pressed, save a submission UUID and the complete reviewed payload before the first POST. Disable editing and duplicate submission while the outcome is unknown. On refresh, renewed sign in, or a lost response, recover by resending the same payload and UUID. After a definitive rejection with no booking, unlock the draft and use a new UUID for a changed payload. A transient or unknown outcome never enables a new submission or a switch to offline.

After successful booking creation, route the customer to the booking in My bookings and open Razorpay for online checkout. If the overlay closes or fails, leave the booking visible with the last verified result and a status refresh action. Offer Retry only when the server reports it is eligible. Recheck checkout eligibility before opening the overlay, and allow one overlay per page at a time. Use accessible payment labels and announce status changes. Load the provider script on demand.

Use `pricingVersion: "hourly_v1"` for this checkout contract. Public service settings and the public check advertise the version and available methods. Require the version on new submissions when sandbox checkout is enabled. Return 409 `booking_client_outdated` for old clients that omit it. When checkout is disabled, requests with the new version receive 409 `booking_checkout_changed` and fresh service terms so the customer can review again. Plain legacy submissions continue through the earlier contract when checkout is disabled. Resolve an existing submission UUID before applying these checks so flag changes cannot break recovery.

### Stored records

| Record | Fields and constraints |
| --- | --- |
| Existing booking | Reuse `service_requests.id`, customer, trip, quote, `price_amount` in whole rupees, and `duration_minutes`. Add nullable `payment_method` and `payment_status`. Both are null on earlier bookings. Keep the submitted quote and payment method fixed. Keep the snapshot's earlier distance pricing shape only for earlier requests. |
| Submission and checkout fields on booking | Store a submission UUID and a digest of the canonical request payload. Enforce uniqueness on customer and submission UUID. For online only, store the UTC payment deadline, unique provider receipt, nullable unique Razorpay order ID, and nullable order creation claim token and expiry. Store a nullable captured payment ID and enforce that it references an attempt for this booking through a composite foreign key on booking ID and payment ID. Generate the receipt once from a UUID using ASCII and at most 40 characters. Compare provider identifiers case sensitively. |
| Online payment attempt | One row per Razorpay payment ID, with a required foreign key to the booking and a unique key on booking ID and payment ID. Store measured provider amount in integer paise, currency, normalized status, provider creation time, and server verification time for a capture. All attempts reference the one order on the booking. An overlay without a provider payment ID leaves the booking pending. |
| Reconciliation fields on booking | Store nullable UTC fields `payment_closed_at` and `next_payment_check_at`, and nullable `payment_exception_code`. Record closure time once from the database clock. Index next check time with booking ID. Persist exceptions for ambiguous orders, provider communication failures that block recovery, and amount, currency, or payment ID mismatches. The dispatch queue displays these exceptions and bookings with `refund_due` or `refund_pending`. |
| Refund evidence and staff record on booking | Store the current verified provider refund ID, status, and amount separately from the staff record so evidence can arrive first. Record staff action, user ID, UTC time, and reference. For collection the reference is a receipt or dispatch ledger ID. For a refund it is the verified provider refund ID, unique across bookings. Keep an audit list of prior staff refund references with their user IDs and timestamps when replacing a failed refund. |

Retain payment details with the booking for this test release. If sandbox data is explicitly purged, clear the captured payment reference before deleting the booking and its attempts. Keep provider order and payment IDs out of driver responses and expose the refund reference only to dispatch. Logs use booking and provider references, with no receipt contents, secrets, payment payloads, or rider contact details.

### State and reconciliation

| Event | Booking result |
| --- | --- |
| Offline booking submitted | Request status `new`, payment status `offline_due`. Existing assignment and trip transitions apply. |
| Admin records offline collection | Require trip status `completed`, payment status `offline_due`, and a reference of 1 to 120 characters after trimming. Set `paid` with staff identity and time. A repeated write with the same reference returns the established result. Cancelling before collection sets `closed_unpaid`. |
| Online booking submitted | Request status `new`, payment status `online_pending`. It is visible to its owner and dispatch, but not assignable or eligible for manual completion. |
| Verified online capture | Under the booking lock, use current database UTC time to evaluate the deadline. Confirm a matching payment once and record its ID. Before cutoff an open pending booking becomes `paid`. At or after cutoff, or after dispatch cancellation, it becomes `refund_due` with request status `cancelled`. Repeated evidence for the same capture updates only missing attempt evidence and preserves paid and refund states. Unexpected amount, currency, order, or a different captured payment ID creates a dispatch exception and prevents another checkout. Authorization alone leaves payment pending. |
| Checkout dismissed, failed, or still processing | Leave the booking `online_pending` and reconcile the order. An unresolved authorization or unavailable status shows Payment processing with Refresh status, without a Retry action. Retry the same order only when the booking is open and a fresh lookup finds no capture or unresolved payment. If the authorization remains unresolved through cutoff, close the booking and continue reconciliation for a late capture. |
| Unpaid booking cancelled or deadline reached | Under the booking lock, change only `online_pending` to `closed_unpaid` and request status `cancelled`. At cutoff a matching verified capture follows the late capture transition even if the sweep has yet to close the booking. |
| Paid online trip cancelled, or capture verified for a closed booking | Keep or set request status `cancelled` and set `refund_due`. Flag it in the dispatch queue. Automatic capture can still complete in a checkout already opened when the app closes the retry window. |
| Provider refund evidence arrives | Match the captured payment and full amount. Store verified evidence even if staff have yet to record the reference. Update the customer status to `refund_pending`, `refunded`, or `refund_due` for a failed refund. A partial or unmatched refund creates a dispatch exception. A new refund ID may replace the current one only after the provider verifies the current refund failed. Ignore state regressions for a processed refund and status events for superseded refund IDs. |
| Staff record a refund reference | Fetch and match the refund against that booking's captured payment and full amount. Allow staff to record the matching reference after a webhook has already confirmed it. A repeated save of that reference returns the original audit record. A new staff reference requires a verified failed prior refund. Preserve prior staff attribution in the audit list. |

For a scheduled booking, use the validated pickup UTC instant. For Pickup now, add 30 minutes to the booking creation time. A booking can become payable for dispatch only through a verified capture recorded while it is open and before its deadline. A capture first verified later uses the refund process even if the payment started earlier.

Use automatic capture in Razorpay Test Mode. Under the booking lock, acquire a persisted order creation claim for up to 30 seconds if there is no stored order ID and the booking can still pay. Concurrent callers without the claim get a processing response. Use a 10 second timeout on each provider call outside the database lock. Create the order for the locked total in paise, currency INR, and `partial_payment: false`. A caller taking over an expired claim must first look up the original receipt. Accept exactly one order with matching receipt, amount, and currency. After a successful lookup that returns no order, retry create with the same receipt. Razorpay documents rejection of duplicate create calls for that receipt. On duplicate rejection, recover by receipt, keeping the booking in processing if lookup is temporarily empty or unavailable. Conflicting results trigger a dispatch exception and hold checkout. Never mint a replacement receipt.

Before returning the order, lock the booking again. Only the current claim holder may store the returned order ID and clear its claim. A displaced holder discards its response and returns the current status. Save a recovered order reference even if dispatch cancelled during the call so that reconciliation can find it. Recheck status and cutoff under the lock before returning any checkout fields to the browser. [Razorpay order creation and duplicate receipts](https://razorpay.com/docs/api/orders/create)

Use one transactional reconciliation path for API checks and webhook notifications. Verify the browser signature against the stored order ID and fetch the provider payment status. Verify the webhook signature on the raw request body before parsing. Upsert provider attempts by payment ID, preserve capture evidence when stale events arrive, and apply booking state changes under a row lock. Acknowledge valid repeated events after the durable state is settled. A signed captured event or a server fetch showing a matching capture can establish payment. A refund event for an unknown capture triggers a provider lookup of that payment and verifies it before applying refund evidence.

Run a bounded sweep every minute in the existing server. Take due rows by oldest `next_payment_check_at`, then booking ID. Advance the check time after processing each row so unresolved rows cannot starve later ones. Check pending orders and verified pending refunds every minute. For refunds due, a manual refresh looks up refunds for the captured payment even before staff record a reference. Recheck closed unpaid orders every 15 minutes for seven days from closure. After an API failure, retry in five minutes. Clear the check time for terminal rows outside a remaining reconciliation window, and continue accepting signed late events. Enforce deadlines separately by selecting due `online_pending` bookings ordered by deadline and booking ID, supported by an index, even if the provider is down. Admins can see and refresh exceptions on the request view. Log provider reconciliation failures with IDs.

### API and permissions

| Endpoint | Contract |
| --- | --- |
| `GET /api/services` and customer service list | Add checkout availability and the effective duration cap for structured Driver Assist when sandbox checkout is enabled. Expose available payment methods and retain the existing public settings and revision payload. |
| `POST /api/booking/check` | Public. Reuse booking fields and revision checks. Return the current server quote and allowed methods. If a selected method is unavailable for the amount, return a keyed error, leaving offline available. Exclude the distance rate from checkout review. |
| `POST /api/customer/requests` | Customer. Send the existing trip and contact payload, reviewed quote, pricing version, payment method, and submission UUID. Canonicalize JSON object keys before hashing, excluding the UUID. On the first valid submission return 201 with the saved request. On repeat, compare the digest before applying current service terms or time checks. Resolve a concurrent insert through the unique customer and UUID key, then reload in a fresh transaction. Return 200 with the original booking when the digest matches, and 409 for a reused UUID with a different digest or for stale terms on an initial submission. |
| `POST /api/customer/requests/:id/payment/checkout` | Owner only. Use the stored booking amount. Return 200 with current status, deadline, and `retryAvailable`. When eligible, also return the test public key ID, provider order ID, amount in paise, and INR. For a completed payment or active reconciliation, return status without checkout fields. Use `processing: true` during order creation and unresolved authorization. Return 409 with current status if the booking is closed or offline, and 503 with a recoverable status if provider verification fails. |
| `POST /api/customer/requests/:id/payment/verify` | Owner only. Use an empty body for a status refresh, or accept the Razorpay order ID, payment ID, and signature together after checkout. Return the current payment status, deadline, and `retryAvailable` derived from the fresh provider result and booking lock. Return 400 for invalid signatures and references, and 503 with the last known status if the provider is unavailable. Admins can run the same refresh on their request view through `POST /api/admin/requests/:id/payment/verify` with an empty body. |
| `POST /api/payments/razorpay/webhook` | Razorpay. Verify the raw signature with the webhook secret. Reconcile payment and refund events through the shared state transitions. Return 2xx after durable handling and a retryable 5xx on transient processing failure. Ignore valid unrelated events. |
| Existing customer and admin request reads | Return stored amount, method, payment status, deadline, and relevant actions to the booking owner or admin. Admin reads additionally show provider IDs, audit fields, and payment or refund exceptions. Driver reads retain existing trip and assignment access. |
| Existing admin assignment and status actions | Admin only. Gate assignment and completion under the booking lock. Permit offline, paid online, and existing legacy requests. Apply the payment cancellation transition in the same transaction as the trip cancellation. |
| `POST /api/admin/requests/:id/payment/collection` and `POST /api/admin/requests/:id/payment/refund` | Admin only. Accept a collection or Razorpay refund reference. Fetch refund facts from Razorpay and derive amount from the locked booking. Return updated state. Use 400 for invalid input, 404 for a missing booking, 409 for invalid state or a conflicting reference, and 503 for a transient provider failure. |

Use existing session roles. Return 404 for another customer's booking. Only server verified payment events may mark an online booking paid. Rate limit checkout, status refresh, and repeated invalid requests. Send card inputs directly to Razorpay in its hosted checkout. Never store or log card data. Keep the API and webhook secrets on the server behind HTTPS.

### Value sourcing

| Value | Source |
| --- | --- |
| Duration, hourly rate, total | Submitted whole hours, configured service minimum and 24 hour cap, and saved hourly rate under the service lock. Use the resulting quote in the booking and convert its rupees to integer paise for Razorpay. |
| Payment method and deadline | Explicit Review selection, validated scheduled UTC pickup or saved request creation time plus 30 minutes. |
| Booking and retry identity | Customer session and submission UUID on initial creation, then ownership of the persisted booking and its unique provider receipt and order ID. |
| Online attempt and payment status | Verified Razorpay payment, order, amount, currency, and status, plus booking state and time under the DB lock. |
| Collection and refund status | Staff session and submitted reference, trip state for collection, and provider payment match, full amount, and refund state for refunds. |
| History and dispatch alerts | Saved quote, payment states and deadline, staff record, and provider reconciliation results. |

### Configuration

Enable new checkout with `DRIVER_ASSIST_CHECKOUT=sandbox` alongside structured booking. Configure `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` from the test account. Set `RAZORPAY_TEST_MAX_AMOUNT_PAISE` to its per order limit. Require a test key and valid amount configuration before offering online checkout. Use a ₹1 minimum and the configured provider maximum. If Razorpay rejects an amount within that range, show a clear failure and flag the mismatch to dispatch. The offline journey can run when the provider is unavailable.

## Migration plan

1. Update fresh setup and existing databases to add the payment fields and attempt table. Leave earlier rows without checkout fields.
2. Deploy with new checkout disabled. Verify earlier histories, then enable the sandbox in the test environment and verify both payment methods through dispatch.

For rollback, stop new checkout bookings through configuration while retaining reads, callbacks, retries for eligible existing bookings, dispatch guards, and reconciliation. Keep the additive schema and payment history. Rolling back to a server without the assignment guard would allow dispatch to assign outstanding unpaid bookings.

## Build plan

1. Complete the offline journey first. Add the schema and pricing rules, wire Review and Book now, validate deduplication, and finish assignment, trip completion, collection, and both history views. Verify the previous pricing views and rollout flag. Covers AC-1, AC-2, AC-6, AC-7.
2. Complete the online journey in Test Mode. Open checkout from Review, confirm capture on the server, enforce assignment rules, close the overlay on a failed attempt, then recover the same booking from My bookings. Verify lost responses and duplicate callbacks. Covers AC-3, AC-6, AC-7.
3. Complete the dispatch cancellation, deadline, late capture, and dashboard refund journeys. Verify customer status from refund due through refund processed. Covers AC-4, AC-5, AC-6.

## Critical test scenarios

1. Drive both methods with a valid hourly rate, the minimum and 24 hour boundaries, invalid duration, changed price, and an earlier request. Verify distance labels, final totals, and collection after completion. Covers AC-1, AC-2, AC-6.
2. Drive sandbox capture, dismissal, payment failure, retry from a new session, and a delayed webhook. Verify dispatch assignment is refused until confirmed. Exercise concurrent submission, a lost response before switching methods, a flag change, and a timed out order create with recovery by receipt. Verify unresolved authorizations never open another checkout. Covers AC-3, AC-6, AC-7.
3. Race both deadlines and dispatch cancellation against payment confirmation. Replay captures after payment and after refund. Record a dashboard refund both before and after its notification. Reject the wrong payment or amount, verify pending and failed outcomes, and show that a late event for a replaced refund cannot regress the processed replacement. Covers AC-4, AC-5, AC-6.
4. Try another customer's IDs, driver and customer calls to staff actions, bad signatures, a disabled or missing provider configuration, and a connection failure. Verify role checks, recoverability, and rejection of live credentials. Covers AC-6, AC-7.

## Consequences

Checkout fixes the price before submission. Dispatch must still verify availability and handle refund exceptions. The app needs a reachable sandbox webhook and durable payment history. Customer fee calculations and employee payouts are independent.

## Follow-up

Design real customer accounts and review provider onboarding and merchant payment obligations before any live charge. The first release uses test payments only.

## References

1. Scope item 11 and earlier specs describe the checkout brief and the existing booking contract. [Driver Assist scope](../../scope/_root/scope.md) · [Trip choices and rider details](0002-trip-choices-rider-details.md) · [Rates and vehicle options](0005-driver-assist-rates-vehicle-options.md) · [Plan a Driver Assist trip](0006-plan-driver-assist-trip.md)
2. [Razorpay Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps), [Create an order](https://razorpay.com/docs/api/orders/create), [Fetch orders by receipt](https://razorpay.com/docs/api/orders/fetch-all), and [Fetch payments for an order](https://razorpay.com/docs/api/orders/fetch-payments).
3. [Validate and test Razorpay webhooks](https://razorpay.com/docs/webhooks/validate-test), [Dashboard payment actions](https://razorpay.com/docs/payments/payments/dashboard/), and [Refund APIs](https://hdfcbank-collectnow-docs.razorpay.com/api/refunds/).
4. [Cashfree Hosted Checkout](https://www.cashfree.com/docs/payments/online/web/redirect).
