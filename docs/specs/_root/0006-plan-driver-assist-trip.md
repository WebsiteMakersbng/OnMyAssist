# 0006 Plan a Driver Assist trip

**Date**: 2026-12-05

**Status**: Accepted

## Summary

Choosing Driver Assist opens **Plan your trip** when structured booking is available. Customers choose when to leave, the route, who is riding, and which vehicle they have. The page leads into the existing duration, contact, and review steps. When booking for another rider, customers also provide that rider's city.

## Context

Scope item 10 covers the trip planning page in the React web booking flow. The current `/book` route can open the Location step when a link names the service. That step combines configured choices, pickup controls, and vehicle options. Express validates booking details before review and again on submission. MySQL stores a snapshot of the booking terms.

[Spec 0001](0001-driver-assist-booking-settings.md) defines the service settings and revision checks. [Spec 0002](0002-trip-choices-rider-details.md) defines the structured trip and review rules. [Spec 0003](0003-map-pickup.md) owns pickup confirmation and map fallbacks. [Spec 0005](0005-driver-assist-rates-vehicle-options.md) owns vehicle choices and the hourly rate. Scope item 11 owns the later price and payment journey.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | Selecting an available Driver Assist service opens Plan your trip directly when structured booking is enabled. Existing links continue to work. Before cutover the service uses the current legacy journey. An unavailable service explains the problem and keeps the draft. |
| AC-2 | Plan your trip shows three labeled dropdowns for timing, trip type, and rider. Pickup now uses the existing dispatch availability process. Schedule later asks for a date and time in the existing booking window. Both trip types require pickup and destination. Round trip returns to the pickup and allows an optional return date and time. |
| AC-3 | Customers can pick In City, Mini Outstation, or Outstation and see the configured descriptions and distance rates. Get my location uses the existing pickup confirmation flow. The pickup area still controls service availability. |
| AC-4 | Both vehicle lists use the current admin choices, thumbnails, and placeholders. Neither is selected on a new draft. Customers must choose one from each before continuing. |
| AC-5 | Another contact requires the rider's name, mobile number, and city. Review and saved request views show the city wherever the rider contact is visible. For me uses the existing booker contact rules. Older requests open without a rider city. |
| AC-6 | Customers can go back, refresh in the same tab, or sign in without losing applicable input. The booking check and submission enforce the same rules. Changed terms go through the existing review and confirmation flow. |

## Options considered

1. **Adapt the structured Location step.** Keep the current route and draft, and give the trip its own page composition inside the booking flow. The layout must leave room for existing pickup, availability, and validation controls.
2. **Add a standalone route backed by the existing booking state.** Give the planner its own URL and shell. This makes the layout easier to isolate, but adds route state and navigation handoffs for old links, drafts, and sign in.
3. **Keep the current Location layout.** Add the city field and update the entry links. This needs the least UI work, but leaves the planning controls spread through the existing generic layout.

## Decision

Adapt the structured Location step to become **Plan your trip** on the existing `/book` route. Use the existing React, Express, and MySQL stack. Continue from the planner to the existing booking steps. Use an original layout built from the app's typography, form controls, and spacing.

## Rationale

The booking flow already opens Location from a service link, owns tab drafts, and sends a common payload for both checks. Keeping that entry and state together lets the page changes reach current links and restored drafts without requiring a second booking path. Adding the city to the rider contact gives it the same lifecycle and access rules as the other contact fields.

## Feature design

### Page entry and layout

Use `/book?service=<slug>` from the catalog and home page. In structured mode, keep the `where` step ID and the **Location** progress and Review edit labels. Use **Plan your trip** as the page heading and **Continue** as its primary button. Keep **Service** as the first step and keep the existing Back action and numbered progress so saved `reached` values still refer to the same steps. When the service picker opens, choosing an option changes the selection and **Next** advances to the selected service's first booking step.

A fresh `/book` visit without a service or step parameter starts at the planner when the service list contains only Driver Assist and its mode is `structured`. If that sole service is `unavailable`, show the existing unavailable message immediately. While the selected service reports `unavailable`, skip draft writes so stored progress and fields survive recovery. Keep the existing entry for legacy mode and multiple services. Preserve valid existing `area` and `date` inputs, and apply the existing progress checks to direct links and restored steps.

Use this reading order on the planner.

1. Show **Plan your trip**, then the timing, trip type, and rider dropdowns. Group them in one row when there is room and stack them in the same order on narrow screens. Show date and time beneath timing for Schedule later. Show the rider name, mobile number, and city beneath the rider dropdown for Another contact.
2. Show the pickup area, pickup address and available pickup actions, then destination. For Round trip, indicate that the return is to the pickup address. Put the optional return date and time after the destination.
3. Keep the trip area as a labeled dropdown. List the configured category descriptions and per kilometre rates beneath it and make the selected rate visible. Explain that dispatch confirms the billable distance and total under spec 0002. Show **Driver preference** below the trip area details.
4. Show car type and transmission using the existing vehicle controls. Render any remaining admin configured Location fields after the vehicle controls in their existing order, then show **Continue**. Use the existing booking progress and summary styles. Continue to Duration and the remaining booking steps in their current order.

Use the configured choice labels, order, and defaults. The launch labels **Schedule later** and **Another contact** come from admin settings for `schedule` and `add_contact`. Use the stable IDs for conditional fields and retain the built in defaults from spec 0001. When a trip choice group has one visible value, apply the existing read only rule in spec 0001. Keep pickup area separate from trip area and from the other rider's city.

When Favorite is hidden, show the configured On demand driver label as a read only value and send `driverBooking.choices.driverPreference: "on_demand"`. If settings change the label during the draft, keep the existing confirmation action beside that value. If Favorite is visible while scope item 6 is unfinished, put the existing preference dropdown in the same position with Favorite disabled and the existing hint. A draft with Favorite selected must choose On demand driver before continuing.

When `mapPickup.enabled` is false, show the pickup address alone and apply the existing settings rules for any stored pin. When enabled, show **Get my location** alongside **Choose pickup on map** and **Enter coordinates**. Show **Clear pickup pin** when a confirmed pin exists. The search and coordinate actions open the picker without requesting browser location. The Get my location click opens or keeps the picker open in map mode and invokes its current location action once from the click handler. Keep the result as a candidate until the customer confirms it. Preserve the existing optional or required pin rules and manual entry when permission is denied or the map fails.

Move focus to the heading on step changes and to the first invalid control on a failed Continue. Keep labels, errors, and location status available to assistive technology. Support the same flow with touch and keyboard on narrow and wide screens.

### Data model

| Record | Key and relationship | Values |
| --- | --- | --- |
| Service settings | Existing `services.id` | Use the existing groups, map policy, vehicle options, hourly rate, and revisions. |
| Browser tab draft | Existing `oma.booking` value for the active service slug | Keep the rider city alongside the existing trip, area, and vehicle selections. Preserve temporarily hidden rider details if the customer switches back. |
| Submitted request | One `service_requests` row linked to the existing service and booking customer | Extend `driver_booking_snapshot.trip.riderContact` with `city`. The `city` property is present for new Another contact requests, omitted for For me, and may be absent on earlier snapshots. For me keeps the existing rider name and phone. The request keeps one rider contact and uses the existing booker phone field. |

For Another contact, require a string. Reject control characters and line or paragraph separators anywhere in the submitted value using `/[\p{Cc}\u2028\u2029]/u`. Trim outer whitespace and require 1 to 120 UTF-16 code units, measured with JavaScript `.length`, to match the existing rider name limit and the input's `maxLength`. Accept Unicode city names with internal spaces and punctuation. Return errors on `driverBooking.trip.riderContact.city`. Keep the existing name and phone limits. Ignore the supplied rider city when For me is active, including direct requests. Label the value **Rider city** in Review and authorized request views, and omit that row when the field is absent.

### Booking interfaces

| Surface | Inputs and output | Access and failure |
| --- | --- | --- |
| `GET /api/services`, `GET /api/customer/services` | Use the current `driverBookingMode`, settings, vehicle options, and rate to select the page and render choices. | Use the existing visibility and availability rules. `unavailable` shows the existing configuration message. |
| `POST /api/booking/check` | Add `city` to `driverBooking.trip.riderContact` for Another contact. Use the existing payload and return the existing quote and distance rate. | Public check. Return keyed field errors for invalid city and keep existing revision, rate, and outdated client responses. The check does not echo rider contact values. |
| `POST /api/customer/requests` | Validate the same active rider fields and write the normalized city with the rider name and phone. Resolve the current terms and vehicle labels under the existing row lock. | Signed in customer. Keep existing transaction and in flight behavior. Invalid or stale terms do not create a request. |
| Existing request views | Read the city from the saved snapshot and show it with rider contact details when present. | Use the current customer ownership, staff, and employee assignment rules. |

Reuse the existing validator for both booking writes and checks. Keep the current service, settings, and vehicle conflict responses. Map the city error to the planner, retain input, and let the customer retry once corrected. If an Another contact draft restores to a later step with a missing or invalid city, return to the planner immediately and focus the city field. Keep the name, phone, and other draft input. Switching the rider choice clears errors under `driverBooking.trip.riderContact.*` and preserves hidden entries in the tab draft. An older client that sends an otherwise valid active rider contact without a city receives the keyed `400`. Reloading the current page exposes the field. An old client missing the structured booking payload follows the existing `booking_client_outdated` path.

### Value sourcing

| Action | Value shown or saved | Source |
| --- | --- | --- |
| Open the planner | Active service and entry step | Existing service link or selected catalog row, service mode from the server, and tab progress. |
| Enter trip details | Choice labels and date or return requirements | Configured options from spec 0001 and the Hyderabad date window and itinerary rules from spec 0002. |
| Set pickup and destination | Service area, addresses, and confirmed pickup point | Existing service areas, customer input, and the picker confirmation from spec 0003. |
| Choose trip area | Description and rate per kilometre | The selected category's configured description and `ratePerKmPaise`. |
| Choose vehicle | Labels and square images | Public `driverVehicleOptions` and the fallback in spec 0005. |
| Review and submit | Booked trip, current rate and quote, and rider contact | Existing server validation and terms checks, current service rate times duration for the hourly subtotal, current category rate, and the applicable normalized contact inputs. |
| Read a submitted request | Original choices and rider city when present | The saved request snapshot. |

### Contact access and recovery

Apply the same access rules to city as to rider name and phone. The booking customer and authorized dispatch staff can see it. The current assigned driver can see it after accepting and while the trip is active under spec 0002. Remove the whole rider contact from employee responses whenever the existing rules hide it. Keep these values out of URLs, public responses, and application logs.

Keep the draft when a request, settings refresh, or pickup lookup fails. Reuse the existing stale choice, rate review, and retry behavior. Hidden trip or vehicle choices send the customer back to the corresponding control. A thumbnail replacement keeps the selected vehicle. Clearing an address follows spec 0003's rule for invalidating the confirmed point. Clear the draft on successful submission or explicit discard.

### Critical checks

1. Open the planner from the catalog, service selection, and older links in structured mode. Check fresh `/book` with a sole structured, sole unavailable, and multiple service lists. Check Back, restored step numbers, legacy mode, availability recovery without a draft write, and valid area and date presets. Covers AC-1 and AC-6.
2. Complete Pickup now, One way, For me from the planner through sign in and submission. Use keyboard and touch. Confirm an eligible vehicle pair is required and that a missing image shows a placeholder. Covers AC-2, AC-4, and AC-6.
3. Complete Schedule later, Round trip, Another contact with pickup, destination, return time, and rider city. Check the configured launch labels and stable IDs. Test empty, oversized, and multiline city input against both endpoints. Open an older draft directly at Review and confirm that it returns to the city field with its other input. Switch to For me and back and check that hidden errors clear, city stays in the draft, and For me excludes it from the request. Check saved labels, authorized reader visibility, and older requests. Covers AC-2, AC-5, and AC-6.
4. Try the three categories and compare their displayed rates. Verify the On demand driver value and confirmation after a rename, the disabled Favorite fallback, and placement of any additional Location fields. Confirm a GPS candidate, check one location request per click, and verify independent map search and manual coordinates. Deny permission and use manual pickup, then check the disabled map and required pin configurations. Change the category rate or hide the selected vehicle during review and confirm the draft recovers under the existing checks. Covers AC-2, AC-3, AC-4, and AC-6.

## Build plan

1. Complete the Pickup now and For me journey. Adapt booking entry and the planner layout, connect the existing settings, map and vehicle controls, then submit through Duration, Details, and Review. Covers AC-1, AC-2, AC-3, AC-4, and AC-6.
2. Complete the scheduled Round trip and Another contact journey. Place the conditional controls, extend the shared booking validator and snapshot, and display the city in Review and authorized request views. Verify tab recovery, role restrictions, and older requests. Covers AC-2, AC-5, and AC-6.
3. Verify existing links, GPS fallback, changed rates and choices, and legacy and unavailable modes. Confirm rollout settings and exercise the full journey on the release configuration before enabling it. Covers AC-1, AC-3, AC-4, AC-5, and AC-6.

## Consequences

- Reusing the current route keeps booking links, draft recovery, and sign in in one flow. The planner has to fit availability and recovery controls alongside the new layout.
- Requiring city adds an input for Another contact and a recovery step for unfinished drafts created before rollout. City is an additive field in existing JSON storage, so rollout requires no table migration or backfill.

## Migration plan

Use the existing `DRIVER_ASSIST_STRUCTURED_BOOKING` switch for the planner and structured validation.

1. Deploy the planner and validation together with the switch off. Verify the release against a complete test configuration.
2. Before production cutover, approve the category descriptions and rates, check the hourly rate and duration setup, and ensure every enabled choice can be completed per specs 0001 and 0002. In the service editor, save **Schedule later** for `schedule` and **Another contact** for `add_contact`. If Favorite driver is unfinished, set On demand driver as default and hide Favorite in settings.
3. Enable structured booking and the planner entry together. Incomplete settings can make Driver Assist unavailable, so verify availability and finish a booking in the release configuration.

For rollback, turn the switch off so new bookings use the legacy entry and validation. Existing structured requests retain their saved details, including city. A rolled back client version predating the city field can still open those requests and will show city again when the current reader is restored.

## Follow-up

- Scope item 11 will design the price and payment step. It can consume the current booking draft and hourly quote.
- Scope item 6 will define eligibility and availability before Favorite driver is exposed to customers.
