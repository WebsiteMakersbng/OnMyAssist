# 0001 Driver Assist booking settings

**Date**: 2026-12-04

**Status**: In Progress

## Summary

Add a Driver Assist booking settings section to the existing admin service editor. Admins can rename, hide, reorder, and set defaults for built in choices. Each choice keeps its booking behavior. Saving takes effect immediately, and customers with affected drafts review the change before submitting.

## Context

OnMyAssist uses React, Express, and MySQL across the client and server workspaces. The Services panel already edits service fields. The booking page gets service data from the API, keeps a draft in the browser tab, checks it before sign in, and checks it again on submission. Generic form fields can collect answers but do not define shared trip behavior for the admin editor, booking page, and dispatch.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | An admin can edit labels, visibility, order, and the default within each Driver Assist group, and can choose whether map pickup is available and whether a pin is required. Every requested choice is initially visible. |
| AC-2 | The editor and API reject invalid settings and keep the last saved settings live. Only admins can update settings. The public booking payload exposes only what customers need to book. |
| AC-3 | A successful save makes the new settings available on the next booking fetch. The public booking check and authenticated request submission enforce the same active choice and map rules. |
| AC-4 | An open draft keeps valid choices and unrelated inputs. Changes affecting a selected choice or entered pickup are explained and reviewed before submission. |
| AC-5 | Once submitted, a request keeps the original choice IDs and display labels even when an admin renames, hides, or reorders choices. |
| AC-6 | Two concurrent Driver Assist service edits cannot silently overwrite any field in the service editor. A settings change that races a booking submission cannot save a choice under the wrong settings. |

## Options considered

1. Add typed settings to the existing Driver Assist service. This uses the current save flow and gives booking validation stable IDs to check.
2. Use the generic field builder for everything. This reuses the editor, but field labels and free text options would need a separate mapping back to each trip behavior.
3. Create a standalone rules editor and normalized tables. This would support shared catalogs across services, with additional save flows and joins for one service today.

## Decision

Extend the existing service editor and API with structured settings scoped to the service slug `driver-assist`. Persist one settings document and revision per service. Keep the choice catalog in server code, with stable IDs for validation and behavior. Save settings with the other service edits in a single transaction. Reuse the app's existing admin role checks and form styles.

## Feature design

### Choice catalog

The order below is the initial display order. The first choice in each group is the proposed initial default. Admins can select any visible choice as the default. Existing users can change their selection.

| Group ID | Choice ID and initial label |
| --- | --- |
| `timing` | `pickup_now` Pickup now, `schedule` Schedule |
| `tripType` | `round_trip` Round trip, `one_way` One way |
| `rider` | `for_me` For me, `add_contact` Add a contact |
| `tripArea` | `in_city` In City, `mini_outstation` Mini Outstation, `outstation` Outstation |
| `driverPreference` | `on_demand` On demand driver, `favorite` Select your favorite driver |

Each group stores `defaultId` and an ordered `choices` array of `{ id, label, visible }`. Keep every catalog ID exactly once, including hidden choices. Labels are plain text, trimmed, 1 to 60 characters, and unique among visible choices in the group after case folding. Each group has at least one visible choice. The default must be visible. If you hide the default, the editor asks you to choose a visible replacement before saving. Display a group with one choice as a read only value. Keep On demand driver visible because a customer may arrive signed out or have no eligible favorite. The editor explains this rule. Favorite can still be configured as the default. If it is unavailable to the customer, show why and ask the customer to select On demand driver before continuing. The Driver preference spec supplies the eligibility check and the availability rules.

Store `mapPickup: { enabled, pinRequired }`. Start with map pickup enabled and the pin optional. A disabled map requires `pinRequired: false` and leaves the pickup address entry available. An enabled map with a required pin requires a valid confirmed latitude and longitude. Editing the confirmed pickup address clears its pin. The UI explains when missing coordinates prevent submission. The map picker spec defines how a customer confirms or enters coordinates. `tripArea` records a trip category and remains distinct from `areaId`, which identifies an existing service area.

### Data model

| Entity | Key | Addition |
| --- | --- | --- |
| Service | `services.id` | Nullable `driver_booking_settings` JSON and two unsigned integer revisions, both default 1. `driver_service_revision` protects the full editor save. `driver_booking_revision` tracks booking settings. A null document reads as the catalog defaults. |
| Request | `service_requests.id` | Nullable `driver_booking_snapshot` JSON containing the validated revision, one `{ id, label }` per selected group, and confirmed pickup coordinates if supplied. Each submitted Driver Assist request has its own snapshot. |

Add the columns to the schema and the existing local setup migration. Existing service rows and requests require no rewrite. A request with a null snapshot renders through the existing answers display.

### API and authorization

| Surface | Contract |
| --- | --- |
| Admin services list and update | The existing admin GET and PUT return full `driverBookingSettings` on Driver Assist, including hidden choices and the booking `revision`, plus an admin only `driverServiceRevision`. Every Driver Assist PUT after launch must submit the service revision. When settings are present, require the full document and its booking revision. Omitted settings preserve the stored settings. Respond with 400 and field errors for invalid settings, or 409 for an omitted or stale revision with guidance to reload the admin app. Reject a settings payload for other services. |
| Public and customer service lists | Return Driver Assist `driverBookingSettings` containing visible choices in display order, the default IDs, map policy, and revision. Revalidate these reads on fetch so a save does not depend on a cache expiring. |
| Booking check and request submission | The structured flow sends `driverBooking: { revision, choices, pickupPin? }`. Both endpoints validate all group IDs against the current visible choices. Coordinates must be finite numbers within latitude and longitude bounds. Reject a pin when map pickup is disabled, or a missing pin when required. Return 400 with field errors for invalid inputs and 409 with the current public settings for a stale revision. |
| Saved request reads | Return the saved snapshot through the existing request serializers and access rules. Use it for labels in request views. Access to contact and precise pickup data follows the request's existing role and ownership rules. |

Release the admin controls and the customer flow in the same coordinated rollout. The structured flow must support every enabled option before the controls are available. Until rollout, legacy requests use existing validation and have null snapshots. After rollout, both booking endpoints require the structured payload and every new Driver Assist request records a snapshot. A missing payload after rollout returns 409 with a `booking_client_outdated` code and a message to reload the entire page. The reload loads the updated client, which restores compatible tab draft inputs. Other services continue using their existing form validation.

### Save and draft behavior

For an admin save, lock the service row before comparing revisions. Increment the service revision on every successful Driver Assist PUT. Increment the booking revision only if normalized booking settings changed. On a stale edit, retain the admin's input and let the admin reload the current values before reapplying changes. On network failure, keep the unsaved editor values and show the error. Use labeled inputs and keyboard accessible reorder buttons.

Store the most recent public settings and a list of fields awaiting review with the existing tab draft. Restore both when reopening the draft. Merge new changes into the pending list on a settings refresh or a 409. Fetching the latest settings does not clear the list. Clear a pending field only when the customer confirms the new value or supplies a valid replacement. If there was no prior settings document in the draft, initialize the structured choices from current defaults and keep existing compatible inputs. If a selected choice is hidden, clear it and ask you to choose again. If its label changed, show the new label and ask you to confirm. If the map policy changes, preserve the address, remove a pin when disabled, and ask you to review pickup when the new policy affects its validity. Order and default changes alone keep current valid values. Preserve unrelated inputs and bring the customer back to the location step when fields need review. For an unrelated revision change, refresh the draft and rerun the preflight check.

At submission, take a shared lock on the Driver Assist service row in the same transaction as the request insert. Compare the validated booking revision and active status again under that lock. If the admin save commits first, return 409 with current public settings, or use the existing 404 for an unavailable service. If submission holds the lock first, it can commit its valid snapshot before the admin update takes effect. Build snapshot labels from validated server settings.

### Value sourcing

| Value | Source |
| --- | --- |
| Choice identity and behavior | Server catalog keyed by group and choice ID |
| Choice label, visibility, order, and default | Saved settings or initial catalog defaults |
| Map availability and pin requirement | Saved map policy or initial map defaults |
| Selected choice and pickup point | The customer's current input or compatible draft input |
| Whether a draft needs review | Last seen public settings compared with current settings for selected choices and pickup, plus pending review fields stored in the tab draft |
| Historical choice label and point | The immutable request snapshot |

## Build plan

1. Complete the admin save path. Add the catalog, schema migration, service serialization, settings validation, and revision check. Add the settings section to the existing service editor and verify save, reload, invalid input, and competing edits. Covers AC-1, AC-2, and AC-6.
2. Complete the booking contract. Publish the public settings, add shared structured validation and revision conflict responses, and save the snapshot under the service row lock. Verify the legacy form during the transition. Covers AC-2, AC-3, AC-5, and AC-6.
3. Complete the draft and history integration as the structured booking step is connected. Reconcile saved drafts, switch both endpoints to require the structured payload, and render historical labels from the snapshot. Verify a save while a customer has the location step open, a save between check and submit, and a receipt after a choice rename. Covers AC-3, AC-4, AC-5, and AC-6.

### Critical checks

| Scenario | Expected result |
| --- | --- |
| Admin hides the current default and tries to save | The editor identifies the group and the live settings stay unchanged. AC-1, AC-2 |
| Two admins start with the same service revision and both edit ordinary service fields | The first save succeeds. The second receives a conflict and keeps the unsaved edit. AC-6 |
| A customer opens a draft after a selected choice is hidden and the pickup pin is made required | The draft keeps its address and other valid inputs and requests a new choice and a valid pin. AC-3, AC-4 |
| A setting changes after preflight and the admin holds the lock first | Submission returns the current settings and creates no request from the stale selection. When submission holds the lock first, its valid snapshot commits before the admin change. AC-3, AC-6 |
| The customer reloads with a renamed choice still pending review | The choice still needs confirmation. AC-4 |
| The customer edits an address with a confirmed pin | The old pin is cleared and the new address follows the configured pin requirement. AC-3, AC-4 |
| The old client tries to submit after rollout | The API asks for a full reload. The new client keeps compatible draft inputs. AC-3, AC-4 |
| An admin renames a choice after a booking | The saved request still displays the original label, and a new booking displays the new label. AC-5 |

## Rationale

The existing service row is the write boundary for service edits. A typed settings document keeps the edit atomic and lets the server attach stable behavior to editable labels. The revision makes conflicts detectable. The request snapshot records what the customer saw without copying the full service settings on every booking.

## Consequences

When a group has one visible choice, it remains part of the booking and its value is saved. Changes to labels and defaults are live after a successful save. Dispatch rules use choice IDs, while request views use snapshot labels. The admin editor controls the availability of favorite driver selection. Actual favorite eligibility comes from the driver preference feature.

## Follow-up

The Trip choices, Map pickup, and Driver preference specs define conditional trip inputs, map selection, and favorite availability. Pricing, trip distance thresholds, and matching rules belong to those decisions. The first two build milestones can be verified as a settings contract. Customer acceptance closes when the location step consumes it.
