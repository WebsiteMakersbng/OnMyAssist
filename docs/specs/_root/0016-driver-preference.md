# 0016. Driver preference

**Date**: 2026-12-13
**Status**: Accepted

## Summary

You can save drivers from completed trips and give one or more of them first chance at a Driver Assist booking. Favorites get five minutes for a trip starting in less than one hour and 30 minutes for a trip starting at least one hour away. Once the trip appears in Open jobs, any eligible driver can accept, including a favorite. The first successful acceptance puts the trip on that driver's schedule.

## Context

The customer dashboard already has a favorite button on completed trip cards. Booking reads the saved list and accepts a single driver ID. Admin dispatch can see which drivers the customer has saved. The existing offer and expiry paths assume a single pending driver, and Open jobs reserves a trip first and asks the driver to accept separately.

This change spans the customer booking flow, driver Offers and Open jobs, and dispatch. It uses the existing service and availability rules, payment gate, and assignment history. Scope item 6 uses the Journey build approach and Beta workflow.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | You can save and remove more than one driver from your completed Driver Assist trips in Booking history. A driver from another customer's trip or an unfinished trip cannot be saved on that basis. |
| AC-2 | During booking, you can skip favorites or choose one or more saved drivers and review the choices before submitting. Refreshing or going back keeps valid selections. You can continue through ordinary dispatch if you skip favorites or have none. |
| AC-3 | While favorite offers are waiting to start, the trip is hidden from Open jobs and cannot be claimed or manually assigned. Once dispatch starts, all selected drivers who can receive the offer see it in Offers and have exclusive access for five minutes for Pickup now or a scheduled trip less than one hour away, and 30 minutes at one hour or more. |
| AC-4 | The trip moves to Open jobs when the window ends without acceptance, when all issued favorite offers have been declined, or immediately if no selected driver can receive it. Any eligible driver can then accept directly, including a favorite who declined or did not answer. |
| AC-5 | If several drivers accept at once, exactly one acceptance succeeds and only that driver gets the trip on their schedule. An acceptance racing expiry, cancellation, or another acceptance cannot create a second winner or revive a closed trip. |
| AC-6 | Dispatch can see the selected drivers, the offer status, the deadline, and when the trip opened to all eligible drivers. Restarting the server or retrying payment or dispatch does not restart the window or duplicate offers. Existing bookings and bookings without a favorite selection retain their dispatch paths. |

## Options considered

1. **Extend existing offers and Open jobs.** Reuse saved favorites, the driver offer cards, and existing assignment records. This adds a shared deadline and requires existing offer queries to handle several pending drivers for one trip.
2. **Build a separate driver matching queue.** A separate queue could serve future routing features. It would also need its own lifecycle, visibility rules, and reconciliation with the existing assignment and payment paths.

## Decision

Extend existing offers and Open jobs. Keep the dispatch phase and deadline in the booking database so the same rules apply across server processes and restarts. Reuse the current notification worker for retries and expiry, and keep availability and acceptance checks on the server.

## Rationale

The current customer and driver screens already cover both ways to receive a booking. Extending them keeps the same trip records and payment rules. A shared database lock on the booking makes the first successful acceptance final across both driver actions. Updating the dispatch phase under that lock gives deadline handling, retries, and acceptance the same source of truth.

## Feature design

### Data and state

| Record | Proposed design |
| --- | --- |
| `customer_favourites` | Keep the unique pair `(customer_id, employee_id)` and the existing account references. Check that an active driver completed a Driver Assist trip for the signed in customer before adding the pair. |
| `service_requests` | Store `favoriteEmployeeIds` in `driver_booking_snapshot` as a list of distinct positive driver IDs. Add nullable `favorite_dispatch_state` with values `waiting`, `priority`, `open`, and `finished`, and nullable UTC `DATETIME(6)` columns `favorite_dispatch_expires_at` and `favorite_dispatch_opened_at`. Add an index on state, expiry, and request ID for the worker. Null state identifies ordinary and older bookings. |
| `request_assignments` | Keep the existing request and employee references and response statuses. Add `is_favorite_priority` with a false default. Priority rows share the booking deadline in `expires_at`. Ordinary assignments and direct Open jobs acceptances use the false default. |

Each request has at most one priority window. Create a request that uses favorites in `waiting`. Exclude it from Open jobs and reject ordinary Claim, direct Open jobs acceptance, and manual assignment while it is waiting, including when payment has cleared and a worker retry is pending. Start favorite dispatch as part of creating a dispatchable booking or applying its verified online payment. The existing worker also retries eligible `waiting` rows and closes expired priority windows.

Under the request lock, verify that the booking is open and dispatchable, then take the database UTC time. Read `driver_booking_snapshot.trip.scheduleAt`, the UTC timestamp the booking validator saved from the customer's scheduled pickup. Compare the two UTC instants without converting through browser or database session time. An absent scheduled time uses the Pickup now rule. Exactly one hour uses 30 minutes. Calculate the deadline from the same database time used to start the window when offers are recorded, even if payment verification or notification delivery happened at a different time.

Use the existing driver account, exact service, online, and area availability rules to choose recipients. Insert an offer for each eligible selected driver in the same transaction as the move to `priority`. Keep the request `new` and its assignee empty until a driver accepts. If none can receive the offer, move directly to `open`. For a partial match, offer to the eligible subset and count only issued offers when deciding whether all recipients declined. Send an existing offer notification to each recipient after commit. A notification failure leaves the offer visible in Offers.

During `priority`, only owners of current pending priority offers see the trip in Offers, with its expiry time. Keep the trip out of Open jobs and block manual assignment. A decline closes only that driver's offer. The final decline moves the request to `open` in the same transaction. At the deadline, close all pending priority offers and move the trip to `open`. Treat `now >= deadline` as expired in every acceptance path, even before the worker has run. Open jobs reads and the direct acceptance action can apply an overdue transition under the same lock. Every transition to `open` records the database UTC time in `favorite_dispatch_opened_at` in the same transaction, including immediate release with zero recipients. Preserve the recorded time on retries and after acceptance. Once open, ignore earlier priority declines and expiries when checking who can take the trip. A favorite can use Open jobs even if their earlier priority offer is closed.

For a priority offer response, use the assignment ID and verify ownership. Recheck active account and exact service when accepting, consistent with existing pending offers. For a direct Open jobs acceptance, recheck the full current Open jobs eligibility. Both actions lock the request first and verify payment, phase and current request status before any assignment changes. Sample the deadline clock after taking the lock. Reuse the current acceptance work to record the accepted assignment, set the assignee and request status, generate the trip code, and send the acceptance notification. Mark the dispatch phase `finished` and close any remaining priority offers in the same transaction. A repeat from the winning driver returns their existing acceptance without regenerating the trip code or notification. A different driver or a stale offer gets `409`. The driver schedule continues to come from the existing accepted assignment.

Cancellation closes outstanding offers under the request lock and ends dispatch. Staff can still manage the booking under the existing cancellation and post acceptance rules. Block manual assignment during `waiting`, `priority`, and `open`. Prevent pickup time or area changes during `priority` so pending offers keep their terms. Other edits retain existing rules. An explicitly reopened booking after acceptance returns to ordinary dispatch without creating another favorite window.

### Booking and display

Reuse the history card action and show consistent saved status across cards for the same driver. In the existing preference control, default to On demand and reveal a labeled list of checkboxes when the customer chooses favorites. Show loading, empty, and error states with On demand available. Guests can continue with On demand. Signed in customers can review selected driver names before submitting. Validate the full selection at booking check and at submission. Show a field error for stale favorites, inactive or mismatched drivers, invalid IDs, or a payload containing both the singular and list fields. Let the customer correct the selection or proceed with On demand. Current online availability is evaluated at dispatch, so going offline before dispatch does not force a booking edit. Read an older singular favorite as a one element list for draft recovery and history. For new submissions, write the list and retain the existing submission retry checks. Rebooking starts with On demand so the customer can make a fresh choice.

Dispatch sees selected driver names, which offers are pending, declined, expired, or accepted, and the window deadline. It can also tell when the trip opened to everyone. The customer sees the chosen names in review and the confirmed driver through the existing booking status. Other drivers see their own offer or eligible Open jobs entry. Use existing trip and contact visibility rules, and omit the selected driver IDs and names from driver payloads.

### Authorization and operations

Only the booking owner can select from their saved list. Drivers can respond to their own priority offers or accept jobs for which they qualify. Keep customer and rider contact details on their current access paths and keep dispatch details behind the dispatch role. Store choices with the existing booking record so they follow its retention rules. Audit priority start, release, and acceptance with the request and assignment IDs. Reuse the existing worker configuration and monitor failed dispatch transitions in server logs. A worker retry must use the existing phase and deadline.

### API surface

| Action | Inputs and outcomes |
| --- | --- |
| `GET /api/customer/favourites`, `POST /api/customer/favourites`, `DELETE /api/customer/favourites/:employeeId` | Signed in customer. Keep the current list, save and remove shapes. Save uses `employeeId` and returns `400` if there is no qualifying completed trip. |
| `POST /api/booking/check`, `POST /api/customer/requests` | Existing booking fields plus `driverBooking.favoriteEmployeeIds` for favorite bookings. Signed in customer required for favorite selection. Keep singular input compatibility and return a keyed validation error for invalid or unauthorized selections. Customer history and legacy snapshots remain readable. |
| `GET /api/employee/assignments`, `POST /api/employee/assignments/:id/accept`, `POST /api/employee/assignments/:id/decline` | Signed in driver. Use the existing response shapes. An offer owned by another driver returns `404`. A closed or ineligible offer returns `409`. Ordinary pending offer behavior stays on its existing path. |
| `GET /api/employee/open-requests`, `POST /api/employee/open-requests/:id/accept` | Signed in driver. The list identifies favorite bookings in `open` and shows Accept for those jobs. The new action returns `{ ok: true, assignmentId, status: 'accepted', requestStatus: 'accepted' }`, `404` for a missing request, and `409` when the booking is unavailable or the driver is ineligible. The existing claim action is for ordinary dispatch and returns `409` in `waiting`, `priority`, and `open`. |
| Existing admin request lists and request mutation routes | Dispatch role. Add the favorite phase, deadline, Open jobs release time as `favoriteDispatchOpenedAt` (UTC or null), and per driver outcome to admin request views. The assign and edit actions return `409` for operations blocked by active favorite dispatch. |

### Value sourcing

| Display or decision | Source |
| --- | --- |
| Saved driver and display name | Customer ID from the session, driver ID from the completed request and saved pair, name from `users.display_name`. |
| Booking selection and dispatch readiness | Validated driver IDs from the booking snapshot and readiness from the existing request and verified payment state. |
| Recipient eligibility and deadline | Existing service, account and availability records, the booking's area, saved UTC `driver_booking_snapshot.trip.scheduleAt`, and database UTC time when priority offers are recorded. |
| Driver offer status and dispatch history | Booking phase, deadline, and recorded release time `favorite_dispatch_opened_at`, priority assignment rows and their response times, plus selected IDs without assignment rows for drivers skipped at dispatch. |
| Open jobs eligibility and winner | Existing active service, area, account and availability checks, booking phase and payment state, and the accepted assignment recorded under the request lock. |

### Critical test scenarios

1. Save two drivers from completed trips, remove one, and try another customer's driver and an unfinished trip. Exercise no favorites, multiple selections, a guest, refresh, a stale ID, and an older singular draft (`AC-1`, `AC-2`, `AC-6`).
2. Use a controlled clock for Pickup now, 59 minutes, exactly 60 minutes, and more than 60 minutes. For online payment, verify that a booking created more than 60 minutes before pickup gets 30 minutes if offers start exactly 60 minutes before pickup after payment clears, and five minutes if worker recovery starts the offers just below that boundary. Exercise a partial match, zero matches, every favorite declining, and mixed decline and timeout. Verify the exact deadline and the recorded UTC release time for each way into Open jobs, including a late sweep and a retry (`AC-3`, `AC-4`, `AC-6`).
3. Accept from Open jobs as an ordinary eligible driver, a favorite who declined, and a favorite whose offer expired. Attempt direct calls during priority, from an ineligible driver, and through ordinary Claim. Race competing accepts, cancellation, and expiry, then retry as the winner and check the schedule, trip code, and notification (`AC-4`, `AC-5`, `AC-6`).
4. Restart with waiting, active, and expired windows, run concurrent workers, retry online payment, and compare ordinary dispatch and historical views. While a paid booking is still waiting for its offers, verify it is absent from Open jobs and that Claim, direct acceptance, and manual assignment return `409`. Confirm drivers cannot see the customer's selected list (`AC-3`, `AC-5`, `AC-6`).

## Build plan

1. Complete the customer journey from Booking history through optional selection, draft recovery, review, and submission. Extend validation, booking snapshots and customer reads. Cover `AC-1` and `AC-2`.
2. Complete the favorite driver journey from dispatchable booking to accepted trip. Add the schema and setup migration, reuse the offer and worker paths, enforce the deadlines, and show dispatch status. Cover `AC-3`, `AC-5`, and `AC-6`.
3. Complete the Open jobs journey from timeout, decline, or zero recipients to direct acceptance. Share the acceptance transaction, protect ordinary claims and admin actions, and verify the races and recovery paths. Cover `AC-4`, `AC-5`, and `AC-6`.

## Consequences

An urgent trip may wait five minutes before it reaches Open jobs. A scheduled trip with less than five minutes to pickup can reach Open jobs after the scheduled start if nobody responds. If the worker is delayed, a driver who refreshes Open jobs can still trigger the deadline transition. Priority offers add one assignment row per eligible selected driver, and staff gain a record of the outcome for each offer.

## Migration plan

Apply the additive schema through database setup before letting customers submit multiple favorites. Existing requests keep a null dispatch phase, so the change requires no historical backfill. Deploy readers for both snapshot forms before enabling Favorite in the existing booking settings. To pause new priority requests, hide Favorite and let existing windows and accepted trips settle before reverting code or removing support for the new snapshot form.

## Booking picker for drivers you rated five stars

**Status** In Progress

After you enter Driver Assist from **Book Now** in the main header, the Location step offers **Book your favorite driver**. You can give a driver one to five stars after a completed trip. Your five star ratings fill the booking picker automatically.

### Requirements for the update

| ID | Acceptance criterion |
| --- | --- |
| `Picker-1` | From the main header, choose Driver Assist and open a scrollable picker from Location. Fresh drafts start on demand. |
| `Picker-2` | You can rate your completed trip and see each currently eligible driver you rated five stars once in the picker. Earlier ratings count. Only your own ratings count, including when you are booking for another rider. |
| `Picker-3` | You can confirm one or more drivers, see their names on Review, and keep valid choices through Back and refresh. Cancel or Escape leaves your previous selection and trip details intact. An empty list, a failed load, or an empty selection still lets you book on demand. |
| `Picker-4` | Booking check and submission reject stale or unauthorized new selections and let you revise them. Existing bookings can still be retried or corrected under their existing rules. Valid new selections enter the priority dispatch described above. |

### Decision and rationale

Replace the Location step preference dropdown with the optional picker. Reuse the existing trip rating form and query the ratings directly. A list built separately from ratings would need to stay in sync whenever a customer edits a rating. Keeping manually saved drivers in the picker would include drivers who never received five stars from that customer.

This proposal replaces the manual save rule for new bookings in `AC-1`, `AC-2`, and the booking eligibility contract above. Remove the save and remove favorite controls from customer trip cards when the picker ships. Keep the existing saved rows and API for compatibility with the staff badge and earlier clients. Earlier booking selections, offers, and outcomes stay tied to their booking records.

### Booking interaction

Show the action where Driver preference is today, near the end of Location in structured Driver Assist booking. Use the existing Favorite visibility setting. Fresh drafts start on demand even if an older service setting defaults to Favorite. If sign in is needed, use the existing customer sign in flow, keep the draft, and open the picker on return. When sign in is dismissed, the customer can continue on demand wherever the booking flow allows a guest.

Use a labeled dialog with a scrollable checkbox list and visible **Cancel** and **Confirm** actions. Open it with a copy of the confirmed choices. Confirm applies the current choices and shows their names beside the action and on Review. Confirming with none switches to on demand. Cancel and Escape discard edits made in the dialog and return focus to the action. Use the same dialog when you edit a selection. Show loading, empty, and retry states inside it. Offer **Use on demand** when a selection needs to be cleared, including after the service hides Favorite. Clear the picker data and selected drivers if the signed in customer changes.

### Eligibility and booking contract

A driver qualifies when at least one current rating of five belongs to the signed in customer and comes from that customer's completed Driver Assist trip. Use `ratings.employee_id` for the rated driver and check that the driver is active and serves the booking's service. Show each driver once, ordered by the newest qualifying rating creation time, then by driver ID for ties. An edit below five removes that rating from consideration. Other five star ratings for the same driver can still qualify. Online status and pickup area are checked when dispatch begins.

| Action | Contract and data source |
| --- | --- |
| Load the picker | Add `GET /api/customer/booking-favourites` for signed in customers. Return `{ favourites: [{ employeeId, displayName }] }` from the eligibility rule and the driver's current `users.display_name`. Return an empty list when no drivers qualify and a retryable error when the list cannot load. |
| Check or submit a new booking | Share the eligibility rule with the picker and use the signed in booking account, even for a different rider. Reuse `driverBooking.favoriteEmployeeIds` and the existing singular input compatibility. Return the existing `driverBooking.favoriteEmployeeIds` field error for ineligible IDs and take the customer back to Location to revise or choose on demand. |
| Restore a draft and show Review | Keep confirmed IDs with the draft for its account. Resolve names from the current eligible list. When a saved selection no longer qualifies, show the field error and ask for a new confirmation or an explicit switch to on demand before submitting. |
| Retry or correct a submitted booking | Keep the existing submission retry check ahead of new eligibility validation. A correction may carry forward only the IDs read from that booking's trusted snapshot. It cannot replace them with IDs supplied by the edit request or restart priority dispatch. |

Existing ratings can be used as stored. This update needs no new tables, rating copies, or backfill.

### Build plan

1. Complete the journey from rating a trip to selecting drivers in the header booking flow and seeing their names on Review. Reuse the rating form, add the picker read, and replace the manual save controls and the booking dropdown. Cover `Picker-1`, `Picker-2`, and `Picker-3`.
2. Complete submission and recovery through the shared eligibility rule. Exercise rating edits, account changes, stale choices, on demand, and existing booking corrections and retries. Verify that eligible selections still receive priority dispatch. Cover `Picker-2`, `Picker-3`, and `Picker-4`.

### Verification

1. Start at the main header. Use existing and newly submitted five star ratings with multiple drivers. Cover a long list on mobile, keyboard navigation, Cancel, Escape, and Review. Verify Back and refresh. Check empty and failed loads, and book on demand. Cover `Picker-1`, `Picker-2`, and `Picker-3`.
2. Verify duplicate ratings for one driver, ratings from another customer or service, ratings below five, changed ratings, and inactive or unassigned drivers. Edit a rating between check and submit. Cover `Picker-2` and `Picker-4`.
3. Submit a valid favorite booking and check its priority offers. Retry and correct an earlier booking whose selected driver came from the manual list. Cover `Picker-4`.
