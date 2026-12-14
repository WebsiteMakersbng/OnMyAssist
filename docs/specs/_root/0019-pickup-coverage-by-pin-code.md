# 0019. Pickup coverage by PIN code

**Date**: 2026-12-14
**Status**: In Progress

## Summary

Admins can add PIN codes to the areas they already manage. When you confirm a pickup, Driver Assist checks the postal code reported for that point. A supported code routes the trip to the configured area even when the pickup has a different locality name.

## Context

Spec 0017 matches typed area names. A pickup lookup can return several names for the same point, including a neighborhood, suburb, and ward. A correct pickup can therefore reach the unmatched coverage branch and show the review unavailable message. The booking and assignment system already uses the area ID to connect requests with drivers and availability. Existing area records and submitted trips depend on those IDs.

This spec covers new structured Driver Assist bookings, the Areas admin screen, and the shared booking checks. Specs 0003, 0017, and 0018 still define the map controls, staff review lifecycle, and Home entry flow. PIN mode replaces the name and area ID coverage checks from spec 0017 for new Driver Assist bookings.

## Requirements

- **AC-1** Authorized area admins can add, view, and update names and PIN codes, including on existing areas. Each code maps to one dispatch area. Invalid and conflicting codes produce field errors, including when two admins save at once.
- **AC-2** Confirming a pickup found by search, current location, or the map displays its verified PIN code when available. A new confirmed point replaces the displayed code. Cancelling the picker keeps the current selection.
- **AC-3** Booking check and submission match coverage by verified PIN code alone. With a supported code, booking proceeds through ordinary dispatch even with a different or blank locality label and with staff coverage review disabled. The server resolves the area ID from the current mapping.
- **AC-4** Missing, unsupported, and expired lookup results give a specific action on Location. If the PIN code is missing or unsupported, you can correct your pickup or request staff review when review is enabled. A request submitted for review waits for staff approval before dispatch.
- **AC-5** A coverage change after Review returns the draft for another review before saving or opening payment. Retrying a saved PIN mode submission returns the original booking even after the mapping changes or lookup evidence expires, with checkout on or off.
- **AC-6** Existing reservations, staff decisions, driver area assignments, and availability keep their saved routing. Old drafts and rebook links can open the form and confirm a fresh pickup. Existing payment, refund, and assignment gates also apply to PIN code bookings.

## Options considered

1. **One PIN code on each area record.** This makes the editor and lookup small, but an area covering several codes would need duplicate area rows or driver assignment changes.
2. **Several PIN codes on an existing area, with one owner per code.** This keeps driver assignments intact and gives each supported code a single routing result. Admins must decide which area owns a code that spans several neighborhoods.
3. **Allow several areas per PIN code and route across them.** This covers overlapping fleets directly, but changes eligibility and assignment for ordinary requests, and makes routing outcomes depend on more than the code.

## Decision

Use option 2. Store the PIN code as a six digit string and let each area own zero or more codes. Keep the area name as a familiar label. Reuse the existing pickup provider, its structured `address.postcode` field, and the existing Areas and booking interfaces.

**Implementation skills**: Ponytail and Graphify, as described in `AGENTS.md`.

## Rationale

A distinct PIN code mapping lets you extend geography without renaming a neighborhood or moving drivers around. A single area ID preserves the existing assignment model and the guarantees for staff review and checkout. The server can verify that it looked up the submitted coordinates without calling the lookup provider during the transaction that saves a booking.

## Feature design

### Area catalog and saved bookings

Add `area_postal_codes` with `postal_code CHAR(6)` as its primary key, and indexed `area_id` referencing `areas.id` with `ON DELETE CASCADE`. Validate a trimmed string against `^[1-9][0-9]{5}$`. Repeated codes within one list are a field validation error. Track admin edits with a new `areas.postal_coverage_revision` counter that starts at zero. A stale revision returns `409 area_coverage_changed` with the current area. A unique key collision on a name or PIN returns 409 keyed to the relevant field. A conflicting PIN identifies its owner to authorized area admins.

Each catalog write uses one transaction. Set `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ` on the checked out connection before beginning it. For create, lock the requested PIN keys by exact primary key in ascending order with `FOR UPDATE`, including gaps for missing keys. Then insert the area and all its mappings in the same order. If an insert fails, roll back the area and all its codes before returning the field error.

For edit or delete, first read the current area revision and code list without locks. Lock the union of existing and requested PIN keys in ascending order, then lock the area row. Verify its current revision against that initial read and, for edit, `expectedRevision`. If the revision changed, roll back and return the current area with `409 area_coverage_changed`. Otherwise apply only changed mapping rows, and increment the revision when saving an edit. A delete still runs the existing deletion guards before removing the area and its mappings. This lock order also applies when an area has no codes. On a deadlock or lock timeout, roll back and retry the whole catalog transaction once. If it cannot complete within the request timeout, return `503 area_coverage_busy` and tell the admin to retry. Write the audit record within the catalog transaction and return success after commit.

Save a verified code when available as nullable `service_requests.pickup_postal_code`. Save the area ID and coverage state in the existing request fields, and save `pickupCoverageMode: 'postal_code'` in the booking snapshot so a pending PIN mode request without a code remains distinguishable from an older request. Store null in `pickup_area_text` for PIN mode submissions. Use `trip.pickupAddress` for the pickup address in review and on staff screens. Changes to the catalog affect new submissions. Existing requests receive no backfill.

### Confirmed pickup and coverage

Keep candidates in the picker until you confirm. The reverse lookup endpoint issues a signed receipt for a point when the provider responds successfully, including when the response has no usable code. Use reverse lookup on a selected search result as well. Extract `address.postcode` if it passes validation and the provider identifies India (`address.country_code = in`). Otherwise sign a null code. Sign the version, service ID, coordinates, code or null, and expiry (30 minutes) with HMAC SHA256. Use the same JSON array serialization of finite numeric latitude and longitude for signing and verification, without rounding.

Booking check and submission both receive the coordinates at `body.driverBooking.pickupPin` as `{lat, lng}` and the receipt string at `body.pickupPostalProof`. The server checks the signature, service ID, expiry, and exact coordinate pair. It derives the PIN code only from the verified receipt. The code included in `body.reviewedPickupCoverage.postalCode` on submission is what the customer reviewed and serves only as a comparison value. A provider outage returns no receipt. A missing receipt can lead only to explicit staff review. A supplied invalid or expired receipt returns the proof error even when review was selected. Changing or clearing the point or replacing the pickup address discards the receipt. Returning to a draft with an expired receipt, or a missing receipt for a saved point, offers a fresh lookup.

In PIN mode the client omits `pickupAreaText` and `areaId` from booking check and submission. The server ignores both fields for coverage if an older client sends them. Neither can resolve a booking, and their disagreement with the receipt causes no conflict. Area names and IDs may still label or rank search results.

| Location result | Booking response |
| --- | --- |
| Verified code currently maps to an area | Use its area ID, with ordinary booking and driver assignment rules. |
| Verified code has no mapping | Explain that the PIN code is outside supported coverage. Offer the existing staff review when enabled. Otherwise return `422 pickup_postal_code_unsupported` with guidance to adjust the pickup on Location. |
| Provider has no code, is unavailable, or the pickup has no point | Offer retry or a corrected pickup. If review is enabled, let the customer explicitly request staff review with a valid pickup address. A request with no point is eligible only when the service's existing `mapPickup.pinRequired` setting is false. When it is true, keep the current keyed pickup pin validation and prompt the customer to confirm a point. Save an eligible review request with a null PIN code, null area ID, and pending coverage. Where review is disabled, return `422 pickup_postal_code_required` with Location guidance. |
| Receipt expired, invalid, or bound to an earlier pickup | Return `409 pickup_postal_proof_invalid` with Location guidance and require a new lookup for the point. |

When review is enabled and the customer has yet to choose it, booking check returns `422 pickup_staff_review_required` for a missing or unsupported code. Location uses that response to show **Request staff review** alongside the option to correct the pickup. Set `requestPickupCoverageReview` to `true` only when the customer selects it. Clear that choice when the pickup changes. Booking check and submission require this choice and a valid pickup address before allowing a pending request. An expired or invalid receipt still requires a new lookup.

Retain the code or null, coverage status, and area ID shown on Review. Compare them with a fresh check before sending. Before beginning a PIN mode submission transaction, issue `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ` on the same checked out connection, regardless of its session default. Inside it, use `LOCK IN SHARE MODE` by the exact `area_postal_codes` primary key before taking any area lock. This holds an existing mapping or its index gap until the request insert commits. The admin transaction locks the same keys first, before locking the area. Compare the locked result with what the customer reviewed. If it changed, return a conflict and show the current result for another confirmation. For a database deadlock, retry the rolled back transaction with the original UUID and payload within the existing request timeout.

### Interfaces and value sources

| Interface | Contract and source |
| --- | --- |
| `GET /api/admin/areas` and `POST /api/admin/areas` | Keep current permissions, names, and counts. Return `postalCodes` in ascending order and `revision` from `areas.postal_coverage_revision`. Create accepts `name` and `postalCodes` and saves them in a single transaction. Invalid codes return a field error and duplicate ownership rolls back the full create and returns 409. |
| `PATCH /api/admin/areas/:id` | Require `superOnly`, as for area creation and deletion. Accept `name`, the complete `postalCodes` list, and `expectedRevision` from the loaded area. Return the saved area and new revision. Record the actor and change through the existing area audit. |
| `GET /api/services` | Expose `pickupPinCodeCoverageEnabled` on Driver Assist from `DRIVER_ASSIST_PIN_CODE_COVERAGE`. The existing coverage review switch controls whether new exceptions are accepted. The public area list still supplies labels and search hints. |
| `POST /api/booking/pickup/reverse` | Extend the address and area name response with `pickupPostalCode` and `pickupPostalProof`. A successfully completed provider lookup without a usable code returns a null code and a receipt signed with that null value. Keep existing lookup limits and access checks. |
| `POST /api/booking/check` | Read `body.driverBooking.pickupPin` (`{lat, lng}`), `body.pickupPostalProof` (signed receipt string), and `body.requestPickupCoverageReview` (explicit opt in). Return `pickupCoverage` with `postalCode`, `status` (`matched` or `pending`), `areaId`, and `label`. A match uses the mapped area name. Pending uses the verified code when one exists, otherwise the validated `trip.pickupAddress`. Gate at Location and Review so opening Location never depends on a pickup. |
| `POST /api/customer/requests` | Use the same body fields as booking check, plus `body.reviewedPickupCoverage` copied from the displayed Review result. Compare its code, status, and area ID with the server result. Return `409 pickup_coverage_changed` with the current result for a changed mapping or coverage mode. Point and code errors use the Location responses above. Keep the client supplied receipt out of the saved snapshot and logs. |
| Existing staff queue, booking reads, and edit routes | Staff see the saved PIN code and snapshot pickup address. Shared booking field edits construct an internal edit context from the locked request row, with its saved PIN, coverage state, area ID, and snapshot mode. The validator uses that context for routing while validating the other edited fields. It performs no new receipt check or catalog match. The public booking routes cannot supply an edit context. Preserve the snapshot mode and stored coverage on save. Address notes or text corrections retain the confirmed point. Moving the confirmed point after submission requires cancellation and rebooking under current rules. |

### Checkout, access, and rollout controls

Require and persist the existing submission UUID and payload digest for every new PIN mode structured submission, including when checkout is off. The client uses the current save and recovery path for both. Look up an existing customer and UUID first, before validating receipt, feature readiness, or catalog mapping. Retrying the exact payload can then recover a saved request without fresh location data. A definitive coverage refusal returns the draft for correction and a newly reviewed payload uses a new UUID. The named `pickup_pin_coverage_not_ready` refusal also confirms that the server saved no new request. A transport or service outage that leaves submission uncertain keeps the exact payload for recovery. No pickup geocoder call runs during a request write transaction.

Reuse the staff decision rules in spec 0017. Pending requests drop favorite selections and stay out of driver dispatch. Approval opens ordinary dispatch across areas when payment permits it. Decline uses the existing cancellation and refund rules. Approval applies to the booking and creates no mapping in the area catalog.

Reuse existing public map lookup protection and customer booking roles. Keep point coordinates and receipts out of operational logs and area audits. Introduce `DRIVER_ASSIST_PIN_CODE_COVERAGE`, default off, and `PICKUP_POSTAL_PROOF_SECRET`, a shared base64 secret that decodes to at least 32 bytes. While PIN mode is on, verify that the mapping table and the needed area, coverage, PIN, and submission columns are present using the existing schema probe pattern. Also require an active structured Driver Assist service with map pickup enabled and a valid signing secret. Booking check and new submissions return `503 pickup_pin_coverage_not_ready` when any requirement is missing. Reverse lookup issues no proof in that state. Reject admin changes that disable map pickup or downgrade Driver Assist to legacy while PIN mode is on. Toggling modes invalidates an unfinished review and preserves saved submission recovery.

### Critical test scenarios

- **AC-1** Assign two PIN codes to one existing area. Check duplicate entries, rename collisions, simultaneous claims on one code, and stale revisions during replacement. Try creating an area with one free code and one owned code and verify that neither the area nor the free mapping persists. Check that an admin deadlock retry leaves one complete change or a retryable failure.
- **AC-2, AC-3** Book a location whose neighborhood differs from its configured area. Switch pickups and verify Location and Review show the new code. Try changing the evidence or coordinates separately and verify the server rejects it.
- **AC-4** Check a signed null code, provider outage, unsupported code, expired receipt, required pin, and disabled staff review. Verify that only an explicit review choice creates a pending request and that it stays out of driver dispatch until approved.
- **AC-5, AC-6** Start with a `READ COMMITTED` connection default. Race a catalog move against a matched submission and a catalog add against a pending submission for an absent code. Verify the catalog write waits for the booking transaction or the booking detects the changed mapping and returns a conflict. Retry rejected and saved submissions with checkout on and off and verify no duplicate. Exercise historical edits with a missing or remapped code. Check that missing schema, an invalid secret, or map pickup disabled prevents new PIN mode submissions.

## Build plan

1. Add the mapping and request fields. Implement the Areas editor and admin tests while the booking flag stays off. **AC-1, AC-6**
2. Carry verified PIN codes from the picker through the draft, Location, and Review. Match by code at the server check and cover the failure paths. **AC-2, AC-3, AC-4**
3. Add transaction validation, checkout recovery, and historical read and edit coverage. Verify the complete booking journey with both supported and pending pickups. **AC-3, AC-4, AC-5, AC-6**

## Migration plan

1. Deploy additive schema, compatible readers, and the Areas editor with enforcement off. Populate codes from an admin approved list and resolve ownership of shared codes. Existing areas keep their IDs and can remain without mapped codes until configured.
2. Verify mappings for the current service region in an isolated environment. Deploy compatible code and the signing secret everywhere before enabling PIN code coverage together on booking servers. Name based and older ID based payloads cannot bypass PIN mode on new structured requests. An old client must reload or reconfirm its pickup.
3. To roll back, disable PIN code coverage on all booking servers first. Retain mappings, stored codes, and existing dispatch gates. Recover saved submissions through the existing UUID path.

## Consequences

Admins will need to maintain supported codes and agree on the dispatch area for each one. Ordinary coverage depends on the provider returning an Indian PIN code for the selected point. When staff review is enabled, dispatch can assess pickups the lookup could not verify.

## Follow-up

Load the operator approved area and PIN code list before local or production enforcement.
