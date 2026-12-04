# 0002 Trip choices and rider details

**Date**: 2026-01-26

**Status**: In Progress

## Summary

Driver Assist collects trip choices, route details, and the rider contact on the Location step. Choosing a trip category updates its per kilometre rate immediately. Review shows the hourly subtotal and the distance rate. Dispatch confirms the billable distance and total by phone or message.

## Context

OnMyAssist uses React, Express, and MySQL. The booking form collects generic service answers, calculates an hourly quote, and keeps unfinished work in the current browser tab. The same server check runs before sign in and during submission. The request then follows the existing assignment flow.

Driver Assist booking settings give the choices stable identities and let admins control which ones appear. Trip choices need rules that generic fields cannot express, such as which dates apply, who to contact, and which rate goes with a selected category. The request views currently show a single price, so they need to distinguish an hourly subtotal from the amount dispatch will confirm.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | Location shows the configured timing, trip type, rider, and trip category choices. Pickup now requests the earliest available driver. Dispatch confirms availability before giving a pickup estimate. Schedule requires a future pickup date and time within one calendar month of booking. |
| AC-2 | Both trip types require a pickup address and a destination. Round trip returns to the pickup address and can include a return time. One way has no return fields. |
| AC-3 | For me uses the booker as the rider. Add a contact requires a rider name and phone for this request. Dispatch contacts the rider first and uses the booker as a backup. The booker and dispatch can see the contact throughout. The current driver can see it after accepting and while the trip is active. |
| AC-4 | Admins manage descriptions and rates for In City, Mini Outstation, and Outstation in Driver Assist settings. Customers choose a category using those descriptions. The rate updates on Location when the selection changes. Review shows the hourly subtotal and distance rate. Dispatch confirms the category, billable kilometres, and total by phone or message. |
| AC-5 | A customer can go back, refresh the same tab, or sign in from Review and keep their draft. A relevant settings or price change keeps applicable trip and contact input and requires another review before submission. |
| AC-6 | The booking check and submission enforce the same trip rules. A saved request shows its original choices, applicable trip details, and pricing breakdown even after settings change. Older requests and other services continue to display their own saved terms. |

## Options considered

1. **Extend the structured booking and have dispatch confirm the total.** The app shows the price components and records what the customer reviewed. Dispatch handles the final amount by phone or message, so request history carries the booking terms and users refer to that conversation for the agreed amount.
2. **Have dispatch confirm the total in the app.** The customer could look up the agreed amount on the request. This adds a dispatch entry screen, a saved total, and rules for correcting an amount already shown to the customer.
3. **Estimate from a calculated route during booking.** Customers see a trip estimate before submitting. The app needs a road routing service, usable locations for both ends, and a way to handle routes with missing information.

## Decision

Extend the existing Driver Assist booking flow. Show the trip category rate immediately and keep the hourly booking charge. Use this formula when dispatch confirms the price: hourly subtotal plus the agreed billable kilometres multiplied by the per kilometre rate. Reuse the current sign in, assignment, and service settings flows.

## Rationale

The trip category affects the price but a manual address gives the app no reliable road distance. Showing the rate up front lets customers compare the categories while giving dispatch the route and price terms it needs to confirm a total. Saving those terms with the request prevents a rate edit from changing what dispatch or the customer sees later.

The app already stores a copy of the selected booking choices on the request. Keeping conditional details and the distance rate there gives them the same lifetime as the trip and leaves the existing hourly quote available for older callers. A separate pricing or rider table would add write paths and lookups without serving another use at launch.

## Feature design

### Location and Review

Use the visible choices, order, display labels, and defaults from Driver Assist settings. Use the stable IDs to apply the rules below. Keep the existing pickup coverage check based on `areaId`. The customer chooses the trip category manually. Its description tells them what to pick, and dispatch verifies the category when confirming the price. Category selection adds no distance threshold or separate coverage gate.

| Choice | Location behavior |
| --- | --- |
| `pickup_now` | Show that the request is for the earliest available driver and that dispatch will confirm availability. Keep the scheduled pickup value absent. |
| `schedule` | Require a date and time in Hyderabad time (`Asia/Kolkata`). Use the local calendar date and minute from the server clock at each check. The pickup must be after that minute and at or before the same local hour and minute one calendar month later. Clamp the day to the last day of a shorter month. For example, January 31 at 14:30 in a year with 28 February days allows February 28 at 14:30 and rejects 14:31. |
| `one_way` | Require a pickup address and destination. |
| `round_trip` | Require the same two addresses. Show that the return is to the pickup address. If a return time is supplied, collect both its date and time so overnight trips are clear. For Schedule it must be strictly after the requested pickup. For Pickup now it must be in the future at submission. The scheduling window limits pickup only. |
| `for_me` | Use the booker's account display name and the booking contact phone. Keep the booking contact phone required. Review shows “For me” before sign in and can show the account display name once it is available. |
| `add_contact` | Require a rider name and phone in addition to the booking contact phone. Show who dispatch will contact first. Saving this request creates no reusable contact. |

Use labeled controls and link errors to their fields. Show each visible category's description and rate. Announce a changed rate to screen readers without moving focus. Review shows the selected labels, applicable details, the hourly rate and booked hours, the hourly subtotal, the selected per kilometre rate, and “Dispatch will confirm the total.” The price summary and saved request views use “Hourly subtotal” for these requests. The review Edit action for the trip returns to Location.

### Data model

| Record | Key and relationship | Stored values |
| --- | --- | --- |
| Service | `services.id`, existing relation from requests | Add `description` and `ratePerKmPaise` to each of the three existing `tripArea.choices` entries in `driver_booking_settings`. For a complete configuration, require a plain text description of 1 to 240 characters and a positive integer rate of at most `1000000000` paise for every category. Require three distinct rates. The booking revision covers both attributes. |
| Tab draft | Existing `oma.booking` entry keyed by the active service slug | Store structured choice inputs, applicable and temporarily hidden input while editing, last reviewed pricing, and settings review flags. Remove the draft after successful submission or discard. Keep only active details in the booking payload. |
| Request | `service_requests.id`, existing `service_id` and `customer_id` links | Extend `driver_booking_snapshot` with `trip` and `pricing`. Store `trip.pickupAddress`, `trip.destination`, optional `trip.scheduleAt` and `trip.returnAt` as UTC instants, and `trip.riderContact: { name, phone }` for the primary rider. Keep the booker's phone in the existing `contact_phone` request answer. `pricing` stores `ratePerKmPaise` and `status: "dispatch_confirmation_pending"`. The existing `quote` stores hourly rate, quantity, and subtotal, and `price_amount` mirrors the subtotal for existing consumers. |

Admin inputs accept rupees per kilometre with up to two decimal places. Convert the entered decimal to integer paise exactly for storage and API requests. Format the rate as INR using the `en-IN` locale and at most two decimal places, followed by “per km.” Use the `pricing` object to identify new requests in price views. Existing saved requests without the new fields use the existing rendering. On the new pricing surfaces use “Hourly subtotal” and “Dispatch will confirm the total by phone or message.” On saved requests use “Contact dispatch for the confirmed total.” The confirmation leaves the submitted pricing snapshot intact.

### API and validation

| Surface | Contract |
| --- | --- |
| Existing admin services GET and PUT | Full settings include descriptions and rates for all categories. Apply the existing service revision check to editor saves. Increment the booking revision for a change to pricing or descriptions. Use 400 field errors for invalid values and 409 for stale writes. |
| `GET /api/services` and `GET /api/customer/services` | For Driver Assist, return `driverBookingMode` as `legacy`, `structured`, or `unavailable` under the rollout rules. In `structured` mode expose the visible category description and rate with each choice ID and label. Keep the existing cache and revision behavior. |
| `POST /api/booking/check` | Accept the existing service ID, area, quantity, answers, and `driverBooking` choices, revision, and optional pin. Add `driverBooking.trip` with `pickupAddress`, `destination`, `schedule?` and `return?` as local `{ date, time }` pairs, and `riderContact?` as `{ name, phone }` for Add a contact. Return `{ ok: true, quote, ratePerKmPaise }` for Review. The public check neither saves nor returns contact data. |
| `POST /api/customer/requests` | Require the same inputs plus top level `quote` and `ratePerKmPaise` exactly as the check returned them. Use the signed in customer as the booker. Recheck scheduling and pricing at submission. Save the server validated values and return the saved request. Reject missing or malformed review fields with 400. |
| Existing admin, customer, and employee request reads | Read trip and pricing details from the saved snapshots and hourly quote. Apply the contact visibility rules before sending the response to the browser. |

The existing `quote` contains `rateUnit: "hour"`, `rateAmount` in whole rupees per hour, `quantity` in whole hours, `priceAmount` in whole rupees for the hourly subtotal, and `durationMinutes`. The selected rate is an integer in paise per kilometre. Both endpoints return 409 with `{ error, code: "driver_booking_review_required", driverBookingSettings, quote, ratePerKmPaise }` for a stale settings revision or a valid but stale reviewed quote. `driverBookingSettings` is the latest public settings. Set `quote` to null if the submitted quantity is invalid under the current service terms, and set `ratePerKmPaise` to null if the selected category is unavailable. Keep `booking_client_outdated` for a missing structured booking payload after cutover.

Trim addresses and rider names. Require 1 to 500 characters for each address and 1 to 120 for the name. Use the existing phone answer format and require at least seven digits after counting only digits. Validate dates as real calendar dates and times as 24 hour `HH:mm` values. Reject an active field with an invalid type or value. Treat an optional return as absent when both fields are empty. If either is supplied, both must be valid. Ignore inactive conditional details when normalizing so hidden input never reaches the request. Return 400 with field paths in `details`, such as `driverBooking.trip.schedule.date`, `driverBooking.trip.return.time`, and `driverBooking.trip.riderContact.phone`. Surface Location errors on Location and use the existing step mapping for unrelated service fields.

The structured Driver Assist flow owns `pickup_location`, `pickup_address`, `destination`, `service_date`, and `start_time`. Exclude those legacy form keys from client rendering and generic server validation for structured requests. Copy `pickup_address` into an empty pickup address, `destination` into an empty destination, and valid coordinates from `pickup_location` into an empty pin under the existing map policy. Restore no legacy pin if the draft already has a different structured pickup address.

Restore a home page or legacy `service_date` only when Schedule is available and its real `YYYY-MM-DD` date falls within the current Hyderabad date range. Leave existing structured input in place. For an empty schedule, prefer a valid home page date over a legacy date. Selecting Schedule from a home page date leaves time empty. When restoring the legacy date, restore `start_time` only if it is `HH:mm` and the combined value is within the window. Otherwise keep the valid date and ask for a time. Ignore malformed or out of window dates. Both endpoints still enforce the exact time window. Carry forward the booking contact and other service answers, including transmission. Keep generic validation for other services. Keep the draft through field errors, sign in, and network failure. In the same tab, restore temporarily hidden return and rider details when the customer switches back to their corresponding choice.

Apply the settings conflict rules from spec 0001. When the selected category's rate or description changes, or any reviewed hourly quote field changes, show the new terms on Review, show the old price components when available, keep valid inputs, and require a new Send action. If the category is hidden, another selection or pickup field needs attention under spec 0001, or the quote is unavailable because the quantity is invalid, return the customer to the step with that input. For unrelated settings changes, including an unselected category's new rate, refresh the review data and rerun the booking check without adding a confirmation requirement. Recompute both the hourly quote and current category rate from the service row under the submission lock. Check the revision and compared values before inserting. Keep the existing in flight guard for the Send action.

### Access and dispatch

Use the existing admin role and customer request ownership checks. Dispatch sees the rider as the primary contact and the booker as the backup when they differ. For me uses the same booking phone for both roles. Before serializing any new structured request to an employee, remove `driverBookingSnapshot.trip.riderContact` unless that employee's own assignment is accepted, the request still names them as the assigned driver, and the request is `accepted` or `in_progress`. Apply this rule to all employee request responses, including offers, history, cancellations, and reassignment. In these responses always omit the `contact_phone` answer and any booker phone from joined account data. Keep rider contact values out of public check responses and application logs.

Dispatch uses the saved itinerary and terms to agree the billable distance and total. For a one way trip the itinerary ends at the destination. For a round trip it includes the return to the pickup address. If dispatch finds a different category is appropriate, they explain the change and confirm the rate and total with the customer through the same conversation. The submitted request keeps the terms the customer reviewed. Payment collection and the agreed total are handled through that dispatch process.

### Value sourcing

| Action | Value | Source |
| --- | --- | --- |
| Show Location | Visible choices, help text, and live distance rate | Current public Driver Assist settings, keyed by selected choice ID. |
| Open Driver Assist booking | Legacy flow, structured flow, or unavailable message | Server rollout switch and completeness of the active Driver Assist settings and hourly configuration. |
| Validate itinerary | Addresses, return point, dates, and booking window | Customer input, pickup address for the return point, Hyderabad time, and the server clock. |
| Show Review | Hours, hourly subtotal, distance rate, and rider display | Existing server quote from the configured hourly rate and selected hours, the category rate from current settings, and the entered rider name, signed in account display name, or “For me.” |
| Save request | Contact identities, itinerary, prices, and labels | Signed in account for the booker and For me rider name, entered contact numbers and added rider name, validated itinerary, server quote, and current settings under the service row lock. |
| Confirm price | Billable kilometres and final charge | Dispatch agrees the distance from the itinerary with the customer, then applies the hourly subtotal and agreed per kilometre rate. |
| Show a saved request | Original labels, pricing, trip and allowed contact details | Saved trip and pricing snapshot, hourly quote, `contact_phone` answer, and current assignment and ownership. |

### Critical checks

| Scenario | Expected result |
| --- | --- |
| Pickup now and Schedule are opened near a month boundary, including a shorter target month | Only Schedule asks for date and time. Both server checks enforce the same time window. AC-1, AC-6 |
| A customer switches from a round trip with a return time to one way | The destination survives. Review and the saved request omit the return. AC-2, AC-5 |
| A submitted request is offered, accepted, reassigned, and completed | Only the active accepted driver can get the primary phone. Dispatch and the booker can still see the contact. AC-3 |
| A customer switches trip categories on Location | The selected rate updates immediately. Review and request views distinguish the hourly subtotal, distance rate, and dispatch confirmation. AC-4, AC-6 |
| The rate changes between Review and Send, including during a concurrent admin save | The customer sees the updated terms, keeps the trip and rider details, and can submit after reviewing again. The previous terms cannot be written with a newer revision. AC-5, AC-6 |
| An admin changes an unselected category during booking | The booking check refreshes the settings while keeping the selected terms and preserving the customer's Review progress. AC-5 |
| A customer restores a legacy draft and opens an older request after rollout | Compatible draft input survives. The saved older request still shows its original terms. AC-5, AC-6 |
| The structured switch is on and a category rate is missing | Both service lists mark Driver Assist unavailable and both booking endpoints return a configuration error. Older requests still open. AC-4, AC-6 |

## Build plan

1. Complete the Pickup now journey for a one way trip booked for the customer. Add category descriptions and rates to the existing editor, carry them into Location and Review, validate both booking endpoints, and expose the saved terms to the booker and dispatch. Covers AC-1, AC-2, AC-4, and AC-6.
2. Complete the scheduled round trip journey with an added rider. Apply the scheduling and return rules and verify the driver contact through offer, acceptance, and trip completion. Covers AC-1, AC-2, AC-3, and AC-6.
3. Verify restoring drafts, changing choices, reviewing updated terms, and retrying after validation or sign in. Verify the revision race and older records, then coordinate the structured booking cutover with spec 0001. Covers AC-4, AC-5, and AC-6.

## Migration plan

Use the existing settings and snapshot columns. A server switch, `DRIVER_ASSIST_STRUCTURED_BOOKING`, defaults to off and controls both the public service mode and the booking endpoints. With the switch off, the lists report `legacy` and both endpoints use the legacy booking contract. A stale structured client receives the existing `booking_client_outdated` reload response so it can reopen the legacy flow. Admins can save existing settings with new pricing fields omitted or null before cutover. Validate supplied descriptions and rates immediately and enforce distinctness among supplied rates. The editor shows any missing values as empty and identifies what is needed to launch.

Enable the switch only after admins save complete descriptions and rates for all three categories, verify the Driver Assist hourly setup, and verify the enabled choices under the coordinated release in spec 0001. With the switch on, admin updates must preserve a complete valid configuration and the service lists return `structured`. Both booking endpoints then require the structured payload. If an active service row has missing or invalid pricing settings or lacks a valid hourly setup with the switch on, both service lists report `unavailable` for Driver Assist. The booking page shows “Driver Assist booking is temporarily unavailable” and preserves the draft. Both booking endpoints return 503 with `code: "driver_booking_unconfigured"` and the same message, and never fall back to legacy validation in this mode.

To pause the rollout, turn the switch off and restore the legacy entry path. Preserve configured rates, draft input, and both snapshot shapes throughout. Existing requests remain readable regardless of switch state.

## Consequences

Rate changes take effect for new quotes while submitted requests keep their original terms. Dispatch handles the final amount outside the app, so the request history cannot serve as a record of the final agreement. Map pickup and favorite driver behavior follow their own specs and the coordinated release rules in spec 0001.

## Follow-up

Enter the three launch rates and category descriptions in Driver Assist settings before cutover. Use the business's actual category definitions and prices.
