# 0017. Type your pickup area

**Date**: 2026-12-13
**Status**: In Progress

## Summary

Find services by name on Home and Services, then type your pickup area in the Driver Assist booking form. When the area cannot be matched, you can still book and choose online or offline payment. Dispatch staff can approve that pickup as an exception, opening it to eligible drivers across all areas, or decline it and use the existing refund process.

## Context

Home and Services collect an optional area through separate selectors. The Driver Assist Location step requires a supported area ID when the area catalog has entries. Driver routing relies on that ID, and confirmed online payment can already release a booking to dispatch.

Accepting an unmatched area adds a coverage decision independent of payment. A null area ID alone cannot express that decision because older bookings can already have a null area. The booking needs to record the typed area and whether dispatch staff have reviewed it.

## Requirements

- **AC-1** — Home and Services each have one plain search field that finds services by name. Booking a result opens that service without an area parameter. The existing booking action is available with an empty search.
- **AC-2** — The structured Driver Assist Location step has a plain **Pickup area** text field. A customer can type an area, leave the step, and return with their text intact. A unique supported name matches regardless of capitalization or extra spaces and uses existing area routing.
- **AC-3** — A valid entry with no unique match can be submitted. Location and Review explain that staff will confirm coverage. Both existing payment choices remain available when enabled and eligible. My bookings shows the typed area and pending coverage after submission.
- **AC-4** — Dispatch staff can see and approve or decline a pending pickup. Approval applies to this booking only. Once approved and payment permits dispatch, the booking appears automatically in Open jobs for eligible drivers across all areas. A stale or competing claim cannot create a second assignment.
- **AC-5** — Declining coverage closes the booking and explains the reason in My bookings. A captured payment enters the existing full refund flow. Offline and unpaid bookings close through the existing cancellation flow, including handling a late capture.
- **AC-6** — Existing matched bookings, valid area links and saved drafts continue to work. A booking pending coverage stays unavailable to drivers, even if payment clears or someone calls a dispatch action directly.

## Options considered

1. Require a supported name before booking. This preserves the current dispatch contract and leaves new pickup locations to staff outside the booking flow.
2. Accept unmatched text and record a coverage review on the booking. This lets customers submit requests outside the catalog and gives dispatch a clear decision before drivers see them.

## Decision

Use option 2. Keep the existing service and area catalogs, booking flow, dispatch queue, Open jobs, and payment and refund logic. Scope the coverage review to structured Driver Assist bookings submitted with typed pickup areas.

**Implementation skills**: Ponytail and Graphify, as described in `AGENTS.md`.

## Rationale

An exact normalized match preserves the existing routing key and avoids guessing from a partial name. An explicit coverage state gates dispatch regardless of when payment clears. Staff can approve a specific pickup without adding a supported area or expanding coverage for future bookings.

## Feature design

### Public search and booking

Search all services in the public catalog on both pages. Match the text against displayed service names using case insensitive substring matching after trimming and collapsing spaces. Show results in the page with accessible links and an empty results message. Show unavailable services with their existing availability label and without a booking link. An empty search keeps the existing default booking action and service browsing.

Use a labeled text input on Location. Reject Unicode control characters, including tabs and line breaks, before trimming. Require 2 to 120 Unicode code points after trimming. Match against the same area rows the public catalog exposes. Use the same JavaScript normalization on both sides for input and catalog names: trim, collapse whitespace matched by `\s` to one space, and apply `toLowerCase()`. Exactly one match yields its canonical area ID and name. Zero or multiple matches require review. While the catalog is loading or has failed to load, pause area resolution and retain draft text and preset IDs. Offer Retry on failure. A successfully loaded empty catalog can produce a pending coverage request.

Keep typed text in the existing tab draft through back navigation, refresh, and sign in. Prefill older drafts, rebook actions, and existing `?area=<id>` links from the current catalog when the ID still exists. Rebooking an exception prefills its text and checks coverage again. A saved or preset ID that is no longer valid leaves the field for the customer to fill. Once the customer edits the text, discard any old resolved ID. The map search uses the resolved ID as an optional hint. The pickup address, map pin, and rider city keep their existing roles.

### Data and lifecycle

| Record | Fields and relationships |
| --- | --- |
| Catalog area | Reuse `areas.id` and `areas.name`. Each matching booking points to one area through the existing `service_requests.area_id`. |
| Booking | Add nullable `pickup_area_text` (`VARCHAR(120)`) and `pickup_coverage_state` (`pending`, `approved`, `declined`, or null). Null state uses ordinary routing and displays the canonical area name when an ID exists. Only pending, approved, and declined exceptions store trimmed pickup area text. They keep the area ID null. |
| Dispatch audit | Record review outcome, staff user, and time through the existing booking audit mechanism. Keep free text out of audit messages and operational logs. |

On submit, a unique match uses normal dispatch. An unmatched entry creates a booking in `pending` coverage. A dispatch decision changes pending to `approved` or `declined` while holding the booking lock. Repeating the saved decision returns 200 with the current booking without writing another audit record or triggering dispatch, notifications, or refunds again. Opposite decisions and decisions on any closed booking that has no saved review outcome return a conflict.

When the booking is open, approved, and payment permits dispatch, the existing Open jobs refresh makes it visible. This works in either order, whether coverage approval or payment clearance comes first. Use ordinary Open jobs claiming and its existing offer acceptance flow. Approval does not create a targeted assignment or send a separate driver alert. For an approved exception, skip geographic filters on the driver's home area and availability windows, while keeping active driver and service, online status, window day and time, prior declines, and assignment rules. Use the same Open jobs eligibility for listing, claiming, and accepting. Staff assignment keeps its own existing eligibility rules with only geographic constraints lifted for approved exceptions. Recheck the applicable rules under the booking lock on any write. If no driver qualifies, the booking stays visible to dispatch and enters drivers' Open jobs when they become eligible. Show the typed area to eligible drivers so they can assess the pickup.

An exception enters general dispatch directly. Review explains this if the customer previously selected favorites. The server drops any favorite IDs on a submission that resolves to pending coverage and never starts a favorite dispatch window for an exception. A uniquely matched area retains the existing favorite driver behavior. Pending coverage blocks driver queue visibility, manual assignment, completion, claims, and the favorite dispatch sweep, regardless of payment state. Declined coverage stays closed to every dispatch path.

Decline coverage by committing cancellation and the existing payment transition under the same booking lock. A paid online booking becomes refund due. An unpaid or offline booking closes without collection. Staff handle any refund through the existing process after cancellation commits, with no payment provider call inside the coverage decision. A later verified capture uses the existing late payment refund flow. For an unpaid online booking, compare the stored deadline with the database UTC clock under the lock. At or past the deadline, approval returns 409 and the existing expiry process closes the booking. Approval keeps the payment deadline and does not reopen a cancelled booking. Cancelling a pending booking through another existing path prevents later approval.

### API surface and value sources

| Surface | Contract and source |
| --- | --- |
| `GET /api/services`, `GET /api/areas` | Public. Reuse catalog service names, slugs and bookable status, and supported area IDs and names. The structured Driver Assist service advertises `pickupCoverageReviewEnabled` from the server switch. |
| `POST /api/booking/check` | Public. Accept `pickupAreaText` for structured Driver Assist. Return `pickupArea: { status, areaId, label }` with `status: matched` and canonical ID and name, or `status: pending`, null ID, and trimmed text. Validate malformed text or typed fields on other services or booking modes with 400 and a keyed `pickupAreaText` error. Retain ID based validation for older clients. If text and a non-null `areaId` are both sent and the ID differs from the resolved area, return 409 `pickup_area_changed` with the current result. |
| `POST /api/customer/requests` | Signed in customer. The typed flow sends `pickupAreaText` and `reviewedPickupArea: { status, areaId }` copied from the successful check. Require either `matched` with a positive integer ID or `pending` with a null ID. Use the same service, text and ID rules as booking check. Keep older `areaId` only submissions on existing validation in both routes. Recompute the match from current catalog data. A changed result or conflicting ID with typed text returns 409 `pickup_area_changed` with the current result so the customer can review again before saving or opening payment. Digest the new fields in the existing submission UUID flow where checkout is enabled, and resolve a saved UUID before revalidating catalog data or checking the switch. |
| Booking reads | Owners see the stored text on exceptions. My bookings maps `pending` to “Pickup coverage pending”, `approved` to “Pickup coverage confirmed”, and `declined` to “Pickup coverage declined” with “We couldn't confirm driver coverage for your pickup area.” The decline explanation comes from the saved `declined` state. Show payment and refund status through the existing view. Dispatch staff see the trimmed entry and can filter with `pickupCoverage=pending`. Drivers see the approved typed area through existing Open jobs or assignment access. Render typed text as text and localize the new labels through the existing translation setup. |
| `POST /api/admin/requests/:id/pickup-coverage` | Existing dispatch permission. Accept `decision: approve` or `decline`, return the updated booking, and audit the authenticated staff user and database time. Return 400 for an invalid decision, 404 for an unknown request, and 409 when the requested transition is unavailable. |
| Open jobs and assignment | Driver eligibility comes from current service enrollment, online and availability state, saved coverage approval, and existing assignment state. Payment permission comes from the saved payment state. The server never takes coverage approval or eligibility from the customer or driver. |

### Configuration

`DRIVER_ASSIST_PICKUP_COVERAGE_REVIEW=true` enables new pending exceptions. Its default is off. While off, both booking check and new submissions return 503 `pickup_coverage_review_unavailable` for an unmatched area, with guidance to enter a supported area or retry later. Matched and older ID based requests continue through their existing paths. Turning the switch off preserves draft input and leaves review, recovery, payment, refund, and dispatch gates active for saved bookings.

## Build plan

1. Replace the two public area selectors with catalog search. Preserve the booking links. Verify matching, empty results, and booking entry from both pages. **AC-1**
2. Add the typed Location field, shared exact matching, draft recovery, and server review. Add the nullable booking fields and prove both matched and pending submissions through Review and My bookings. **AC-2**, **AC-3**, **AC-6**
3. Add the staff queue and decision action. Wire the coverage gate through payment reconciliation and every assignment path. Verify approval with offline and verified online payment, visibility across different driver areas, time and service eligibility, and concurrent claims. **AC-3**, **AC-4**, **AC-6**
4. Wire coverage decline into cancellation and refunds. Verify captured and late payments, repeat and conflicting decisions, and unauthorized review attempts. **AC-5**, **AC-6**

## Consequences

Dispatch staff need to review pending pickups and handle refunds when they decline paid bookings. Automatic availability for approved exceptions uses the booking's review state instead of geography. Existing rows need no backfill.

## Migration plan

1. Add the nullable booking columns using the existing database setup process. Deploy readers and gates for coverage state in dispatch and payment before enabling typed exception submissions.
2. With new exceptions disabled, verify the gate on pending bookings across driver reads and writes with offline and online payment. Then enable the switch when the client, server, and workers are compatible.

For rollback, disable the switch on all submission servers first. Keep coverage aware readers and dispatch gates active until all pending and approved exceptions are closed. An older dispatch worker could expose a pending exception by treating it as an ordinary booking with no area.
