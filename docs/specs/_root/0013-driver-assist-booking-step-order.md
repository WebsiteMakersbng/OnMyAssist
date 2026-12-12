# 0013. Driver Assist booking step order

**Date**: 2026-12-11

**Status**: In Progress

## Summary

Selecting the Driver Assist card opens Plan your trip immediately. Plan your trip becomes step 2 and asks for car type and transmission. Location becomes step 3 and keeps the current trip controls. Existing booking links and saved input continue to work.

## Context

Scope item 18 changes the existing React booking wizard. Its delivery approach is Journey and its verification tier is Beta. The server already supplies both vehicle lists in structured and legacy Driver Assist modes. This change uses that existing React, Express, and MariaDB contract.

Today `buildSteps` puts vehicle and structured trip controls together on `where`. `ServicePicker` advances only through a separate submit button. Its radio uses `onChange`, so activating the already selected sole service does nothing. Progress is stored as a numeric `reached`, which cannot be reused unchanged when a step is inserted.

This is a new enhancement decision for item 18. Keep spec 0006 as the historical record of shipped item 10. This spec changes its AC-1 entry behavior, its combined planner composition, its instruction to retain the old step numbers, and its manual Next action after service selection. It also changes spec 0005's placement of vehicle controls on Location. Their validation, pricing, settings, and snapshot contracts still apply. The current Details rider behavior from spec 0008 takes precedence over spec 0006's older planner rider placement.

## Requirements

As a customer, you can select Driver Assist, choose your vehicle, then enter your locations and finish the booking.

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | Activating the Driver Assist card at `/book?service=driver-assist&step=service` opens step 2 immediately, including when the card is already selected. Mouse, touch, and keyboard activation work once per action. Back returns to Service and the same card can advance again. |
| AC-2 | In both structured and legacy Driver Assist modes, step 2 is Plan your trip and contains the configured Car type and Transmission controls. Step 3 is Location. Both vehicle choices are required before continuing, including when each list has only one choice. |
| AC-3 | Location retains all current nonvehicle trip and location inputs for its mode. The remaining Duration or Schedule, Details, Review, sign in, and payment journey keeps its current order and behavior. Review separates vehicle choices from Location and its Edit actions open the owning step. |
| AC-4 | Existing entry links, explicit step links, browser history, refresh, sign in, and Book again retain compatible input. Older numeric progress cannot skip an incomplete new Plan step. Presets still apply to their original fields. |
| AC-5 | Validation and changed settings send you to the earliest affected prerequisite in flow order. Vehicle problems belong to Plan, trip and pickup problems belong to Location, rider problems belong to Details, and rate or payment confirmation retains its current owner. No future field blocks completion of an earlier page. Submission still requires a fully checked booking. |
| AC-6 | An unavailable service or failed settings request prevents progression and preserves the stored draft. Recovery uses the same selection and input. No extra booking, payment, account, or location request results from choosing a service card. |

## Options considered

1. **Adapt the current wizard.** Insert one vehicle page and reuse its state, controls, validation, and routes. This requires explicit progress conversion but keeps one booking path. Recommended.
2. **Run a second wizard beside the current one.** Gradual routing could isolate the change, but both paths would need the same account, draft, and payment recovery rules.
3. **Replace the wizard directly.** A new state machine could remove numeric progress throughout the app, but that expands a small navigation change into a booking rewrite.

## Decision

Use option 1. Add stable step ID `plan` before `where` for Driver Assist. Reuse `VehicleFields` and keep `DriverTripFields` together on Location. Keep the existing UI, translations, dropdown thumbnails, and form styling. No new library, server endpoint, database field, environment variable, or rollout flag is needed.

The following are proposed assumptions inferred from the request and current code. Only vehicle controls move. Timing, schedule, trip type, return details, trip area, distance estimate, and driver preference remain on Location. Rider and saved contacts remain on Details. Applying the same split to legacy mode makes the requested order work before structured booking is enabled. A smaller structured only change would leave the supported legacy journey inconsistent.

## Rationale

The server validates booking values independently of their page. Moving the vehicle controls therefore needs no payload change. A stable `plan` ID preserves `where` links as Location links and lets Review follow the same page definitions. Keeping the current nonvehicle controls together avoids splitting schedule and return dependencies or changing rider and pricing rules.

## Feature design

### Step ownership and composition

| Step ID | Progress title and heading | Owned input |
| --- | --- | --- |
| `service` | Existing Service text | Service activation |
| `plan` | Plan your trip | Car type, then Transmission, using `VehicleFields` |
| `where` | Location, with the existing location heading | Area and current Location fields. In structured mode, all current `DriverTripFields` controls, including timing and itinerary |
| `when` | Existing Duration or Schedule text | Existing quantity and date or time fields, when applicable |
| `details` | Existing Details text | Rider, saved contacts, self phone, and remaining configured fields |
| `review` | Existing Review text | Existing price confirmation, payment method, and submission |

For Driver Assist, include `plan` and `where` in that order even if Location has no configured fields or service areas. This keeps Location as step 3. An empty Location can continue normally. Keep the existing rule for omitting an empty `when`. Other services retain their existing step builder behavior.

Use `asksVehicle` only on `plan`, `asksTrip` only on structured `where`, and `asksArea` only on `where`. Keep existing generic field classification and structured field exclusions. No legacy transmission answer is reintroduced. The new Plan title needs a progress label in every supported locale. Use the current Plan your trip translation for its heading. Location no longer uses that heading.

Review uses these same page definitions. Vehicle rows appear once under Plan your trip. Trip rows and pickup area appear under Location. Their Edit buttons use stable step ownership rather than old numeric constants. Duration, Details, pricing, and payment rows retain their current composition.

### Card activation and navigation

Use one explicit activation handler per card that receives the target service slug. The handler selects that service and opens its first booking page using steps built for the target service. Do not use the previous service's step array. For Driver Assist the destination is `plan`. A card already selected must still activate, so `onChange` alone is insufficient. Keep an accessible native control or button, a visible focus state, a selected indication, and one navigation per click or keyboard action. Avoid nested interactive controls and duplicate label or input handlers.

If the selected service is unavailable, activation opens the existing unavailable message at `plan`, but it does not mark Plan complete or change stored progress. No booking controls or Continue action become available until the current service data permits booking.

Advance with a pushed history entry from Service to Plan. Browser Back must return to Service rather than leave booking. Revisiting the same card retains that service's entries and reached progress. Changing services resets only the target progress to its first page and retains each service's in memory entries under its slug. Clear obsolete errors, not answers. The service activation path does not call `runBooking`, booking check, submission, or payment creation. Remove the redundant Next button from the Driver Assist Service page. Other pages keep their current Continue or Next action.

Preserve entry behavior unless the new prerequisite changes the destination. A named service without `step` opens `plan`. A fresh `/book` with only a structured Driver Assist service opens `plan`; a fresh legacy visit retains its current Service entry. Explicit `step=service` always opens Service. `step=where`, `when`, `details`, and `review` retain their meanings, subject to reached progress and prerequisite checks. Unknown or omitted page IDs resolve through the existing safe entry rule, never through a negative array index. Normalize redirected URLs with `replace` so Back does not loop through rejected steps.

Keep `area` and `date` in the URL while services or areas are loading, while the required settings could not load, or while the selected service is unavailable. Once the data is ready, use the existing preset rules to apply valid values to their original fields, including the legacy date field or structured schedule. Save the draft with the applied values before removing the resolved parameters with `replace`. Remove invalid parameters only after the data needed to validate them is available. If draft storage is blocked, keep valid parameters in the URL and remember their application for the current page session so they do not overwrite later edits in that session.

A `where` link with no prior progress stops at Plan until vehicle choices are complete. Completing Plan then permits Location. A `where` link backed by compatible, complete stored progress still opens Location.

### Draft data and progress conversion

The browser tab retains its existing `oma.booking` object, owner rules, and all existing booking fields. Add `flowVersion: 2` and `reachedStep`, a stable step ID from the active flow. Continue writing numeric `reached` in the old layout's numbering for compatibility with the immediately preceding client. Neither new field goes into a booking API payload.

| Draft field | Type and rule |
| --- | --- |
| `flowVersion` | Integer `2` on new writes. Absence means the previous numeric layout |
| `reachedStep` | The furthest earned step ID, before temporary access restrictions. Valid only with `flowVersion: 2`; unknown or missing values use conservative recovery |
| `reached` | Nonnegative integer in the layout before this change, retained for rollback |

Convert after account ownership filtering and current service resolution, before the first draft write or navigation. In both modes, the old `where` owned vehicle fields. The two possible old lists are `service, where, when, details, review` and `service, where, details, review`. The numeric draft carries no record of whether `when` was present. For a valid old index, read its step ID from each list that contains that index. For each candidate missing from the current list, use its nearest earlier step still present in the same old list. Resolve the candidates in the new list and use the earlier one if they differ. For example, old index `3` can mean Details or Review, so restore earned progress at Details. Old `0` and `1` unambiguously mean Service and Location. Current settings cannot establish the old layout. This conversion estimates the furthest earned page and leaves every answer intact.

Clamp invalid, fractional, negative, oversized, or unmappable stored progress to Service or the permitted first booking page under the entry rule. A version 2 `reachedStep` that is no longer present also takes this conservative fallback; do not guess a later page. For an unknown future flow version, retain input and restart eligible progress at the first booking page. Book again remains a new draft with initial progress and copied compatible choices, never a copied payment or booking status.

After conversion, calculate the currently accessible pages separately from `reachedStep`. Restrict navigation at the earliest incomplete or pending prerequisite, using the ownership rules below, and keep the earned ID for recovery. An old draft that reached Location but lacks a vehicle choice opens at Plan. When earned progress and an old link point to an unambiguous later page, valid prerequisites allow it to reopen. Converting progress preserves answers, rider copies, self phone, quantity, pin, vehicle IDs and labels, pending confirmations, and pricing state.

On version 2 writes, derive old numeric `reached` from `reachedStep`: Service maps to old Service; Plan maps to old Location, which contained the vehicle controls; Location and later pages map to their matching old ID. Persist IDs rather than new indexes as the source of truth. A rollback can render the combined old Location page with the same input and its existing validation.

Keep the existing guest adoption, account isolation, and unowned draft contact stripping from spec 0008. Do not migrate `oma.booking.checkout`, resubmit a pending request, or regenerate a payment key. Skip draft writes while required service settings or areas are loading or failed, and while the selected service is unavailable. Retain the previous stored draft exactly. Resume conversion and preset handling once the required data is available.

### Validation and recovery

Use one page ownership mapping for forward checks, restored progress, Review edits, settings refresh errors, and server failures. The ordering is the actual built step list, not the order of error keys returned by the server.

| Error or pending state | Owner |
| --- | --- |
| `vehicle.carTypeId`, `vehicle.transmissionId`, missing selection, rename or hidden selection confirmation | `plan` |
| Other actionable `vehicle.*` selection errors | `plan` |
| `areaId`, `driverBooking.*` except rider contact fields | `where` |
| Any active configured field error | The built page whose `keys` contains that field's error key, including `where`, `when`, and `details` |
| `bookingQuantity` | Existing `when` page |
| `rider`, `rider.*`, `selfPhone`, `driverBooking.trip.riderContact.*` | `details` |
| `paymentMethod`, hourly rate confirmation, checked quote and checkout terms | Existing Review handling |

Plan Continue explicitly requires both current vehicle selections and no pending vehicle confirmations in both modes. Do not retain the current exception that allows initially empty structured vehicle selections through. Trip and pickup pending state must not block Plan, since its controls are on Location. Location Continue validates its own inputs and active trip pending state. Details validates rider input there. Any failed earlier prerequisite found while on a later page returns to its owner. With simultaneous vehicle and trip problems, Plan wins. On Plan itself, show only its errors and allow correction before evaluating Location.

The existing full `/api/booking/check` may still be used for an intermediate Continue. A successful check advances one page. A `400` containing only recognized errors owned by future pages may also advance one page, as the current partial form flow does. Earlier or current page errors block and focus their earliest owner. Unknown keys, a general error without field details, `401`, `403`, `409`, `503`, and network failures never count as a successful partial check. Keep their current refresh, sign in, reload, or retry behavior. Before entering Review and before sending, require the complete check, including rider and current terms, as today.

The restored page and StepBar eligibility must respect both earned progress and the earliest incomplete prerequisite. Use current service choices, `syncVehicleDraft`, `syncDriverDraft`, rider validation, and the current shared field and trip rules as the sources of completeness. Revalidate active conditional fields only. Preserve hidden input when timing, trip type, or rider changes. Once a prerequisite is corrected, make earned pages available again in line with these checks.

Any attempt to enter Review, including Continue, StepBar, browser history, refresh, and a direct link, requires a complete `/api/booking/check` for the current answers, account, and service settings. A successful check can be reused while those inputs stay the same in the current page session. Refresh starts without that result. An edit to checked inputs, an account switch, or a settings refresh invalidates it. While the check runs, show the current checking state and hold Review. Field errors open their earliest owning page and focus the error. A network failure keeps the draft and shows a retry for the same Review check. Ignore a response if the route, account, or inputs changed while it was in flight. A Review entry check never submits the booking or requires a payment choice. Book now and Send still use their existing complete checks and submission behavior.

Replace the existing guard that skips all `asksTrip` pages and finds the first page with either vehicle or trip controls. It must distinguish the new owners and handle initial missing vehicles as well as pending changes. Use `replace` for automatic recovery navigation and focus the first invalid control on the destination page. User navigation focuses its heading. A direct link to a known booking step other than Service shows the unavailable message on that requested step, with no input, progression, or draft write while unavailable. Card activation opens the message on Plan as described above.

### API, access, and value sources

| Existing interface | Contract retained |
| --- | --- |
| `GET /api/services`, `GET /api/customer/services` | Existing service visibility, booking mode, settings, ordered visible vehicle choices, thumbnails, rates, and checkout configuration |
| `POST /api/booking/check` | Existing booking body, field errors, current settings, quotes, and stale terms responses. Public or current authenticated check as applicable |
| `POST /api/customer/requests` | Existing customer ownership, full validation, snapshots, and deduplication behavior |
| Existing pending checkout and payment interfaces | Existing recovery keys and request bodies, independent of wizard page IDs |

Service slug comes from the activated card, a link, or the owned draft. Page titles come from the current locale. Page order and error ownership come from `buildSteps` and its shared ownership mapping. Vehicle labels, order, IDs, and image URLs come from `driverVehicleOptions`; selected IDs, last seen labels, and confirmations come from the vehicle draft. Trip values and pending state come from the existing driver draft and current settings. Eligible progress comes from the converted draft bounded by current prerequisites. Review and submitted values keep the existing server checked quote and saved snapshot sources.

No request or persistent server data model changes. Keep rider data out of URLs, logs, and public responses. Account switching retains current draft ownership and contact privacy rules. A service card action does not submit a booking or authenticate a user. Existing sign in and sign up callbacks retain the route and draft, then revalidate under the current customer as today.

### Critical test scenarios

1. Activate the already selected sole card with pointer and keyboard, use Back, and activate again. Verify one history entry and zero booking or payment writes. Exercise named service entry and explicit Service entry in both modes. Covers AC-1, AC-2, AC-6.
2. Finish a legacy booking from Plan through Location, Schedule or Duration, Details, and Review. Repeat in structured mode with Pickup now and For me. Check a single choice list, missing vehicle choice, Review Edit destinations, browser history, sign in, and successful existing submission. Covers AC-2, AC-3, AC-4, AC-5.
3. Finish structured Schedule later, Round trip, and another rider with city, including saved contacts, optional return time, map confirmation, and the currently enabled driver preference. Refresh at Plan and Location and confirm every input survives. Covers AC-3, AC-4, AC-5.
4. Restore old drafts at every old step index, with and without `when`, in both modes. Test adding and removing `when` between writing and restoring, including index `3`. Check missing and valid vehicles, pending vehicle and trip changes together, malformed progress, a missing version 2 step, Book again, guest adoption, and another owner's draft. Check an old `where` URL cannot bypass Plan. Roll back with an actual `step=plan` URL and draft, edit a field in the preceding client, then redeploy and recover the latest input. Covers AC-4, AC-5.
5. Rename or hide a vehicle, change trip settings, invalidate the pin, change the hourly rate, and exercise changed checkout terms from a reached later page. Verify earliest owner priority and unchanged confirmation semantics. A missing required custom Details field in a Plan check must allow Plan to advance but block Details. Also check an unknown key, network failure, and stale terms response. Edit a checked field, then try Review via StepBar, history, refresh, and a direct link. Verify a fresh check, correct failure routing, and preserved earned progress. Covers AC-5, AC-6.
6. Open unavailable Driver Assist from its card and from a Location link. Compare stored draft bytes before and after both attempts. Restore availability and resume. Fail a required settings or areas load with valid area and date presets in the URL. Verify retry applies and saves them before removing them. Check default sole service entry, invalid step IDs, narrow screens, heading and error focus, all supported locales, and pending checkout recovery. Covers AC-1, AC-2, AC-4, AC-6.

## Build plan

1. Complete the legacy customer journey. Add Plan and shared ownership metadata, card activation, translated labels, safe progress conversion, Review grouping, and forward validation. Finish a booking through existing sign in and submission. Update the affected planner draft assertions and add focused card and navigation regression coverage. Covers AC-1, AC-2, AC-3, AC-4, AC-5.
2. Complete the structured customer journeys. Preserve all Location controls, complete Pickup now and scheduled Round trip bookings through Details and Review, and connect page ownership to stale settings recovery and direct links. Verify future field errors do not block Plan. Covers AC-2, AC-3, AC-4, AC-5.
3. Complete recovery and release verification. Exercise old drafts, account switching, Book again, unavailable service, sign in, pending checkout, history, and changed terms in both supported configurations. Run client regression tests, targeted pure booking helper tests, and the production build. Perform Beta browser verification of both full journeys and the critical keyboard and recovery cases. Record existing environment failures separately. Covers AC-1, AC-4, AC-5, AC-6.

## Consequences

You choose the vehicle before locations in both supported Driver Assist modes. Reusing the current wizard preserves submission and payment behavior. The extra page makes the journey one step longer. Progress conversion and page owned validation add client logic that needs regression coverage.

This is a client deployment with an additive tab draft change. No database setup or server migration is required. Rollback to the preceding client uses the retained numeric progress and booking values. Existing requests and pending checkout records remain readable.

## Migration plan

**Strategy**: Convert browser progress on restore while preserving the previous client's numeric progress format. Deploy as one client release against the existing API.

**Phases**:

1. Verify the new client with old drafts in legacy and structured mode, including unavailable services, incomplete vehicles, and pending checkout.
2. Deploy the client. Convert eligible tab drafts before their first new write. Preserve all input and write the versioned step ID alongside the compatible old numeric value.

**Rollback**. Restore the immediately preceding client bundle. It reads the retained numeric `reached` and existing input. Its current route lookup treats `step=plan` as unknown and renders Service. Use the existing Next action to reach the combined Location step with the retained answers. The preceding client replaces the whole `oma.booking` value when it saves, so any write removes `flowVersion` and `reachedStep`. If the new client is redeployed after an old client write, it reads the latest numeric progress and answers through the old draft conversion. If the old client never writes, the existing version 2 draft remains readable directly. No server data rollback is needed.

**Risks**: A changed configuration can remove an old step, and old indexes contain no historical layout. Conservative recovery can ask you to revisit a page. Incorrect conversion or a draft write during unavailability could lose progress, so those cases require explicit regression checks before release.

## Follow-up

The independent cross check clarified field ownership, Review entry checks, conservative draft conversion, rollback, and preset recovery. The design is confirmed and [scope item 18](../../scope/_root/scope.md#18-driver-assist-booking-step-order--in-progress) tracks the build, verification, and tests. The feature linked status stays Proposed until implementation begins.
