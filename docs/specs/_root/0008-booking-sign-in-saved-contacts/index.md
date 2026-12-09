# 0008 Booking sign in and saved trip contacts

**Date**: 2026-12-07

**Status**: In Progress

## Summary

Open a customer sign in popup when you visit booking while signed out. On the Details step, choose yourself, a saved contact, or a new rider. Booking uses the number it already has for the chosen rider and removes the general **Contact phone** field. Saving adds the rider to your account immediately, and removing a saved contact keeps their details for the active trip and submitted bookings.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | A signed out visitor opening `/book` or a direct booking link sees the customer sign in popup before the booking form. A signed in customer sees the booking options. Successful sign in opens the requested booking route, applying the normal step rules, without sending a new booking. Closing the entry popup takes you to Services. |
| AC-2 | Details asks **Is the trip for you or a contact?** in both Driver Assist modes. You can choose yourself, pick a saved contact, or choose **Add a contact**. There is no general **Contact phone** field. **For me** uses your account mobile. If it is missing or invalid, Details asks for **Your mobile number** for this trip and requires a valid number to continue. A saved contact or **This trip only** rider uses the copied mobile. Adding a contact still asks for their mobile. Review shows the rider and their number, and self bookings have no rider city. |
| AC-3 | **Save contact** saves valid name, mobile number, and city immediately and selects the contact for the trip. The contact is available in later bookings on your account even if you leave or discard this booking. Canceling the add form restores your previous choice. |
| AC-4 | **Remove contact** removes the contact from your account list, including on later visits. If that contact is selected for your current trip, keep the rider details and mark the choice **This trip only**. Removing a contact never changes a submitted booking. |
| AC-5 | Only a signed in customer can list, save, or remove contacts for their own account. Switching accounts never shows the previous account's contact list, restores its rider details into the new account's booking, or runs a pending action under the new account. Existing access rules govern who can see the rider on a submitted request. |
| AC-6 | A failed save or remove keeps the prior confirmed list and selection and offers a retry. Refresh and reauthentication in the same account preserve the active draft. Returning to Details, returning focus to its tab, or opening the dropdown refreshes the list. A saved choice removed elsewhere disappears after a successful refresh. If you had already selected it, you can finish with that copy for this trip only. A delayed retry of the original save cannot restore the contact. Existing requests and pending submissions remain readable and recoverable. |

## Decision

Extend the existing React booking flow and customer session. Store saved contacts in MySQL under the customer account and copy the chosen rider details into the booking, using the existing request snapshot.

Use the rider's number as the primary contact. Collect a number for yourself only when your account has no valid number. If someone else is riding, dispatch can use a valid, distinct account number as a backup when available.

## Rationale

[Decision history and rationale](rationale.md).

[Verification checklist](verify.md).

## Feature design

### Booking entry and Details

1. Gate the booking form with the existing auth context and customer session check. While a cached session is being checked, show a loading state. Show the entry dialog when there is no valid customer session. An employee or admin session can use the same dialog to switch to a customer account. A failed network check offers a retry and a `401` follows the existing sign out path. Reuse the dialog's keyboard and focus behavior. Use **Sign in to book** and **Sign in** in entry mode. Close and Escape go to `/services`. Stay on the original booking URL on success, then apply the normal draft and step rules.
2. Put the rider selection in Details and remove the corresponding rider control from structured Location. In structured mode, use the configured visibility and default of `self` and `add_contact`, and apply the existing read only rule if only one option is allowed. In basic mode, default to **For me** and allow contacts. The Details step stays available even if the configured service has no other Details fields. Exclude `contact_phone` from the regular form in both modes, even if the service configuration includes it. For **For me**, display the valid account number as text, or show the required **Your mobile number** field if the account number is absent or invalid. For another rider, show their copied number and ask for a mobile only inside **Add a contact**. Remove the old hint that refers to an editable booking phone. Review's rider edit returns to Details. When dispatch has a distinct account number as backup, label it separately from the rider number in Review and the allowed request views.
3. When booking for another person, list saved contacts in a labeled dropdown with a name and mobile number so people with the same name can be told apart. Show an empty state with **Add a contact** available. Save adds the returned contact and selects it. A separate **Remove contact** button opens a confirmation with **Cancel** and **Remove contact**. Focus returns to an available control after add or remove and status messages announce the result. If loading contacts fails, offer retry and allow the customer to continue with **For me**, where service settings permit it, or with an already copied rider.
4. Save the draft under the customer ID, including the selected contact ID and a copy of the rider values. Reconcile a selected ID only after successfully loading the current account's list or getting a successful removal response. If it is absent, clear the ID and retain the rider copy as **This trip only**. A different rider choice replaces or clears the active rider. Keep an entered self number only in the active account's draft. Send it only for self when needed. When restoring an older unsent draft, use its old `contact_phone` as the self field value only if the draft is owned by the signed in customer, the restored rider is self, and the account still needs a number. Strip the old `answers.contact_phone` from every restored unsent draft after this step. In a draft with an owner that differs from the session, use a fresh booking. For an older draft without an owner, restore ordinary trip choices and vehicle details and choose the rider again. Already sent recovery records keep their existing account binding and payload.
5. Refresh contacts on Details entry, on window focus while Details is open, and when the dropdown opens. Coalesce overlapping refreshes. Ignore responses from a previous account or from a list request started before a confirmed save or removal. If a contact is removed while its save result is pending, reload the list and show **This contact was removed**. Keep the previous rider selection. You can add the contact again through a new explicit Save action.

### Data model

| Record | Key and relationship | Data and lifetime |
| --- | --- | --- |
| Customer | Existing `users.id`. One customer owns zero or more saved contacts. | Existing display name and valid `users.phone` supply the rider details for **For me** when available. Booking never updates the account number. |
| Saved contact | `customer_trip_contacts.id` UUID primary key. `customer_id` is required and references `users.id` with cascade on customer deletion. | Required `name VARCHAR(120)`, `phone VARCHAR(20)`, `city VARCHAR(120)`. Use `utf8mb4` for name and city and index `customer_id` for list and ownership checks. Delete the row when removed. |
| Removal record | `customer_trip_contact_removals` uses `(customer_id, contact_id)` as its primary key. `customer_id` references `users.id` with cascade on customer deletion. | Keep only the owner ID and removed contact UUID for the life of the account. The record prevents a retry from restoring the deleted row and contains no name, phone, or city. |
| Active draft | Existing tab draft, with customer owner ID and selected contact ID when applicable. | Copy the rider name, phone, and city on selection. Keep the copy when the saved contact is removed. |
| Submitted booking | Existing `service_requests.id` and customer relationship. | Store the rider copy in `driver_booking_snapshot.trip.riderContact` in either mode. Structured requests retain their existing snapshot shape. A basic request may have a trip object containing only the rider contact. For a contact booking, store the valid account mobile as the existing `contact_phone` answer only if its digits differ from the rider number. Store the backup as an answer with `key: 'contact_phone'`, `label: 'Contact phone'`, `type: 'phone'`, and the trimmed account number as `value`. New self bookings store the number only in the rider snapshot. The saved contact ID has no role in request history. |

Use the existing rider name, phone, and city validation for both save and booking. Trim outer whitespace. Require 1 to 120 characters for name and city, using the existing JavaScript limits. Require a phone of at most 20 characters that passes the existing booking phone validator. Apply the same phone rule to the account number and to the self number entered for a trip. Keep the input phone formatting after trimming. City is required for another rider. Self bookings take the customer name and resolved self number and omit the `city` property from the request snapshot, even if a client sends a city. Use the contact UUID generated on the client for one Save action and reuse it on retry. If the action already saved the same values, return the saved contact. A different payload for the same ID returns a conflict. If the account has a removal record for that ID, return the removed result. Separate contact entries can share a phone number. Serialize saves and removals for the same owner by locking the existing user row within each transaction. Removing a contact deletes its row and writes the removal record in the same transaction.

### API and access

| Endpoint | Input and output | Access and errors |
| --- | --- | --- |
| `GET /api/auth/me` and `POST /api/auth/login` | Reuse the existing session check and customer sign in response. The booking return path comes from the active router URL. | Existing auth rules and errors. |
| `GET /api/customer/trip-contacts` | Return `{ contacts: [{ id, name, phone, city }] }` sorted by name, then ID. | Customer only. Scope every row to the authenticated customer. Use `Cache-Control: no-store` on contact responses. |
| `POST /api/customer/trip-contacts` | Accept `{ id, name, phone, city }`. Return `{ contact }` with `201` for a new contact and `200` for the same save retried. | Customer only. Derive the owner from the session. Return `400` for invalid fields, `409` with `trip_contact_removed` for that customer's previously removed ID, and a generic `409` for an ID already in use with no disclosure of the owning account. |
| `DELETE /api/customer/trip-contacts/:id` | Delete the row for the given ID and account. Return `204` if a valid ID is already absent from that account's list. | Customer only. Return `400` for malformed ID. Use the same absent response for an ID owned by another account. |
| `POST /api/booking/check` and `POST /api/customer/requests` | In structured mode, retain `driverBooking.choices.rider` and `driverBooking.trip.riderContact`. In basic mode, use `rider` with `{ kind: 'self' }` or `{ kind: 'contact', name, phone, city }`. The updated browser omits `answers.contact_phone` and sends top level `selfPhone` only for the number entered when the account phone is invalid or missing. Both endpoints validate the active rider with the same rules. | The updated browser authenticates the check and binds it to the verified customer with `X-Booking-Customer-Id`. Apply the same account matching rule as submission. The check keeps its response shape and omits rider values. Submission requires the customer role. Review and submit send the current rider choice and draft values. Neither endpoint resolves the rider through a saved contact ID. |

On `POST /api/booking/check`, the presence of either `Authorization` or `X-Booking-Customer-Id` requires a valid customer session before booking validation. Missing, invalid, or expired credentials return `401`. A valid session with a role other than customer returns `403`. Check the owner header when present. An invalid or mismatched owner returns `403 booking_account_changed`. These failures use the sign in or account change flow. With neither header, the endpoint uses its existing public validation and returns `401` if the caller sends `selfPhone`, which requires a customer session.

For authenticated checks and first submissions with an explicit rider choice, use the new rules only when `answers` has no own property named `contact_phone`. An empty string or `null` under that key follows the existing validation rules for older callers, as does a basic booking without `rider`. Under the new rules, exclude any configured `contact_phone` field from regular answer validation in both modes. For self, resolve the number from the current server account record first and use `selfPhone` only if the account number fails validation. For another rider, validate the rider copy and derive any backup from the current account record.

Review reflects the verified account data the browser has when it renders. A first submission uses the current server account number for self or the optional backup, even if the account number changed after Review. If the server cannot resolve a valid self number, return a `400` field error at `selfPhone`. On that error from a check, submission, or recovery, return to Details and refresh the verified account with `GET /api/auth/me` without remounting the form or losing the draft. Reevaluate whether to show **Your mobile number** once the refresh succeeds. If the refresh fails with a network error, show a retry and preserve the draft and error. An expired session or account switch uses the existing account handling. A definitive rejection during recovery allows the customer to edit the draft and submit a corrected booking with a new submission ID.

For a sent booking with the same submission ID and digest, return the existing request before rechecking phone rules. An older pending submission that has no request yet uses its original payload and the old phone handling.

The customer and authorized staff request views use the stored rider copy. A driver sees it only after accepting and while assigned to the active trip, under the existing structured visibility rule. Apply that rule to the basic snapshot as well. Base request view conditions for route rows and map credits on route or map data so a rider only snapshot does not display map content. Keep rider data out of URLs, logs, contact discovery through public responses, and shared caches. Discard contact request results when the active account changes. Reuse the submitted payload and its existing submission ID during payment or response recovery. A same account recovery may retry a request already sent. The entry dialog itself only establishes the session.

When an action starts, capture the verified customer ID and bearer token together and check them again before retrying or applying its result. Send the draft or action owner as `X-Booking-Customer-Id` on contact saves and removals and on booking checks and submissions, including recovery. Require it on the new contact mutations. The booking check and submission endpoints still accept older clients without this header. When present, require a valid customer ID that matches the authenticated user, and return `403` with `booking_account_changed` before validation or writes if it is invalid or differs. The header stays outside the saved payload and submission digest. Listen for browser `storage` events for the existing `oma.auth` key. On a change from another tab, invalidate the booking session and hide the previous draft and contacts until the new identity is verified. An action started under one account can resume only under that same verified account.

### Value sourcing

| Action | Value | Source |
| --- | --- | --- |
| Open or resume booking | Customer role, customer ID, destination | Verified session and current router URL. Closing the entry dialog uses `/services`. |
| Show Details and Review | Rider choice, name, primary phone, city, backup phone | Service settings or basic mode defaults. For self, use the verified account name and valid number, or the number entered for this trip. For a contact, use the active rider copy and show the verified account number as backup only when valid and distinct. |
| Check or create a booking | Validated primary and optional backup | Authenticated `users.phone`, `selfPhone` when needed for self, or the rider copy sent with the booking. Compare the digits of the account and rider numbers to decide whether to store the optional backup. |
| Save or remove a contact | Displayed contact list and active selection | Confirmed customer API data, one UUID per save action, the owner's removal record when present, and the draft copy of the current rider. |
| Submit or retry a write | Intended customer | The verified customer ID captured at action start, or the owner ID of an existing pending submission. The server checks it against the bearer session. |
| Read a booking later | Rider that dispatch, the customer, or the driver may see | Booking snapshot and the current reader's existing access rules. |

### Critical test scenarios

1. Open `/book` and a service link signed out. Fail sign in, close with Escape, sign in successfully, then revisit while signed in. Check that a new request appears only after explicit submission. Cover **AC-1**.
2. Submit a self booking and another rider booking in both modes. Verify Review, dispatch, and the active driver's view. Check that supplying city for self has no effect. Change accounts immediately before submitting and while a contact request is pending. Try to list or remove a contact that belongs to the first account. Cover **AC-2**, **AC-5**.
3. Save a contact and discard the booking. Find the contact on a fresh booking. Remove the selected contact, reload the draft, submit with the retained rider, and confirm the next dropdown and past history. Remove it from another tab and exercise focus and dropdown refresh without reloading the page. Cover **AC-3**, **AC-4**, **AC-6**.
4. Exercise invalid contact fields, a retry after a lost save response, a retry after that same contact has since been removed, a failing remove, an expired session, and recovery of a pending submission created before the release. Cover **AC-3**, **AC-5**, **AC-6**.
5. In both modes, book for yourself with a valid account number and confirm there is no phone input. Repeat with a missing and an invalid account number. Confirm the trip field is required, survives draft reload, supplies the number on Review and submission, and leaves the account unchanged. Change the account number after Review and verify that a valid current number is used at submission. Remove the number before a check or submit and verify that Details recovers without losing the draft, even if the first account refresh fails. Cover **AC-2**, **AC-5**, **AC-6**.
6. In both modes, choose a saved contact and a **This trip only** rider while the account has no number. Confirm neither asks for a second number, and the rider's number is saved. Repeat with a distinct account number and confirm the backup is saved but hidden from the driver. Verify an old request, a pending legacy payload with `contact_phone`, and an older unsent draft with the old answer stripped on restoration. Cover **AC-2**, **AC-4**, **AC-6**.
7. Check authentication on the booking check with an expired token, a missing token and an owner header, a session with the wrong role, and an owner mismatch. Verify that a legacy check without headers still works and that an unsigned check with `selfPhone` gets `401`. Cover **AC-1**, **AC-5**, **AC-6**.

## Build plan

1. Finish sign in and self booking from `/book` and direct links. Move the structured rider control to Details, map errors and review edits to Details, and cover basic and structured submission plus recovery. **AC-1**, **AC-2**, **AC-5**, **AC-6**.
2. Finish the new and returning contact journeys. Add both tables through the existing idempotent schema setup, add the protected list and save operations, and connect Details, Review, and request history. **AC-2**, **AC-3**, **AC-5**, **AC-6**.
3. Finish the removal journey and draft reconciliation. Verify removal from the same or another tab, retry handling, account switching, and old requests. **AC-4**, **AC-5**, **AC-6**.
4. Complete the self booking journey with the account number or the conditional trip number. Update Details, Review, the authenticated check, submission, and unsent draft restoration in both modes. Keep previously sent payloads retryable. **AC-2**, **AC-5**, **AC-6**.
5. Complete the contact journey with the copied mobile and the optional account backup. Remove the general phone field for contacts in both modes and verify Review, dispatch, and driver visibility. **AC-2**, **AC-3**, **AC-4**, **AC-6**.

## Consequences

The account list adds two tables and three customer operations. Apply the additive schema before deploying the app that uses it. It needs no backfill. Existing requests keep their data, and a rollback can leave both tables in place for the next deployment. Keep the existing session and service configuration.

The phone change uses the existing account, answer, and snapshot fields. It requires no schema change or backfill.
