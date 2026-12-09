# 0005 Driver Assist rates and vehicle options

**Date**: 2026-12-05

**Status**: In Progress

## Summary

Admins can set one hourly rate, manage two vehicle lists, and crop and save a square image for each choice. Customers pick their car type and transmission in the current booking form. The app checks both selections and the reviewed rate before saving the booking.

## Context

Driver Assist is the service that sends a driver for the customer's own car. The React service editor and Express API already save a whole rupee rate in MySQL. The booking form currently asks for transmission through a generic field seeded with Manual and Automatic. It has no managed car type list or choice images.

Scope item 9 covers these settings and their use in the current booking journey. Spec 0001 defines the shared settings, revision checks, and booking history. Scope items 10 and 11 cover the later trip page and payment choices. The existing structured booking mode keeps its current trip category pricing rules, and this release does not turn that mode on.

## Requirements

As an admin, you can update the rate and publish the vehicle choices you support. As a customer, you can recognize and confirm both vehicle details before booking. As staff, you can read the choices originally saved on a request.

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | An admin can save one positive whole rupee hourly rate. The app uses it for every car type and transmission. |
| AC-2 | An admin can add, rename, reorder, hide, restore, and delete choices in each list. Each list keeps at least one visible choice and all its names are unique regardless of case or surrounding spaces. Hatchback, Sedan, and SUV start the car list. Manual and Automatic start the transmission list. |
| AC-3 | An admin can crop, preview, replace, and remove one square image per choice. Settings and images take effect together on Save. A failed or conflicting save preserves the live values and leaves the admin's edits available to retry or reapply. |
| AC-4 | Customers see both lists in the current booking step before sign in. Each list is a dropdown where every visible choice shows its label and small square image or placeholder. Neither group starts selected. Customers must choose one option per group, and any visible pair is valid. |
| AC-5 | Both booking checks use current settings. Changes to the hourly rate prompt the customer to review and confirm the new rate. Hidden or deleted selections require a replacement, while image changes keep valid selections. Older clients are asked to reload, and old drafts keep compatible details with both new choices empty. |
| AC-6 | Submitted requests keep the original ID and label for each selection. A later rename or deletion never changes what request readers see. Requests created before the release stay readable. |

## Options considered

### 1. Extend the existing service settings

Use the service editor and its revision checks. Keep choice lists in the settings document and save image bytes in MySQL. Rate, lists, and images share one transaction. Thumbnail storage adds to the database and its backups.

### 2. Run a separate vehicle catalog beside the service editor

Separate records and a new admin screen would make it easier to reuse options across services or delegate catalog management. This adds an administration path and requires coordination between rate and catalog writes for one service.

### 3. Replace the current field with generic booking fields

The form builder already supports text choices, so two fields would require less initial UI work. Generic fields use labels as their values, which makes renames ambiguous in drafts. Crop uploads and stable identities would require changing the shared form builder.

## Decision

Extend the existing Driver Assist service editor, settings document, and request snapshot. Use React Easy Crop and browser Canvas to make the crop, Sharp to verify and encode it, and MySQL to store the thumbnail. Keep customer booking and admin editing on their existing routes, with image reads on dedicated routes.

## Rationale

The app already locks the service record during edits and during request creation. Using that boundary makes it possible to publish the rate, options, and images together and record the exact labels a customer confirmed. The two lists are independent, so saving them together needs no relationship between individual car and transmission choices.

MySQL lets the app save the thumbnail alongside its option and use the existing backups. A separate disk volume would need its own backups and a way to reconcile file operations after a failed save. React Easy Crop provides the positioning controls. Building them with Canvas alone would also require implementing touch and keyboard behavior. Sharp provides decoded image validation and encoding through the current Node server. ImageMagick would add an executable to install and manage on the host.

## Feature design

### Data model

| Record | Key and relationship | Values |
| --- | --- | --- |
| Driver Assist service | `services.id` | Existing `rate_amount`, `rate_unit`, and revision fields. Add `vehicleOptions` to `driver_booking_settings`. It contains the ordered `carTypes` and `transmissions` arrays. |
| Vehicle choice | `id`, unique across both arrays for this service | `id`, `label`, `visible`, and nullable `imageId`. Array position determines order. An existing ID stays in its original group. The server generates a UUID for a new choice. |
| Vehicle thumbnail | `driver_vehicle_images.id`, a UUID. `service_id` references `services.id` and cascades on service removal. | One current row per choice with an image. `contents` is a `MEDIUMBLOB` of a normalized WebP. The choice points to its row by `imageId`. No original file is stored. |
| Booking snapshot | Existing `service_requests.id` | Add `vehicle: { carType: { id, label }, transmission: { id, label } }` inside the existing `driver_booking_snapshot`. The saved quote continues to hold the booked hourly rate and quantity. |

When the stored `vehicleOptions` is absent, read these visible defaults in order with null images. Car types are `hatchback` (Hatchback), `sedan` (Sedan), and `suv` (SUV). Transmissions are `manual` (Manual) and `automatic` (Automatic). If the entire settings document is absent, existing defaults from spec 0001 still apply. Absence uses the defaults, and an explicitly empty list fails validation. Read current rate and duration from the service row. A fresh setup keeps the existing ₹349 per hour and two hour minimum.

### Admin editing and images

The existing editor shows the rate in whole rupees per hour. Driver Assist keeps the hourly unit. Reuse the existing maximum of ₹1,00,00,000 and the existing duration and quote size checks. Treat an invalid saved hourly configuration as unavailable for new bookings and retain the editor access needed to fix it.

Each vehicle list shows the saved order. Provide a labeled name input, visibility control, keyboard accessible reorder controls, delete control, and image preview with Replace and Remove actions. Confirm a deletion in the editor before removing the row from the draft. Save is what publishes the change. Trim names, require 1 to 60 characters, and compare names using the existing case folding rule. Check uniqueness across the full group, including hidden choices. Reject unknown IDs, repeated IDs, and IDs moved across groups. An omitted ID creates a new choice. Keep at least one visible choice per list, including after any deletion. There is no fixed count of choices.

Accept static JPEG, PNG, and WebP originals up to 10 MiB and 24 million pixels in the editor. Let the admin position and zoom a square crop with touch, mouse, or keyboard. Preview the crop and keep the previous draft image if the admin cancels. Export a 256 by 256 PNG with Canvas. Send the crop as raw Base64 without a `data:` prefix. Reject malformed Base64 or encoded strings longer than 699,052 characters before decoding, and reject decoded images over 512 KiB. Verify the PNG format, exact dimensions, and a single frame with Sharp, then reencode to WebP at quality 80 without copying metadata. Check the admin role before running the 8 MiB JSON parser for the service update. Skip the global parser for this route and keep its existing 64 KiB limit elsewhere. Return 413 for an oversized service update and explain that admins can save large sets of image changes in smaller batches.

Accept `driverBookingSettings.vehicleOptions` with both complete ordered lists. Each input choice carries `id` when existing, `label`, `visible`, and optional `image`. Missing `image` keeps the current image or leaves a new choice without one. `image: null` removes it. A Base64 value replaces it. The server alone generates image IDs. A PUT that omits `vehicleOptions` preserves the saved lists and image references. When rendering the editor, exclude the legacy `transmission` field from the generic fields it can edit and preserve the stored fallback field for rollback.

Validate and process crop bytes before obtaining the service row lock. Under the lock, compare the admin service revision and the settings revision. Resolve the current lists with the same reader used by the admin GET, including the five launch choices when stored lists are absent. Validate the proposed lists against those resolved choices. Update settings, rate, and image rows in one transaction. Delete the prior bytes after replacement, removal, or choice deletion within that transaction. Hiding keeps the image available to admins. Increment `driver_service_revision` on every successful save. Increment `driver_booking_revision` for vehicle membership, visibility, or label changes and for the existing spec 0001 reasons. Order and image changes alone do not advance the booking revision. Return fresh saved values after commit. A stale edit returns 409, keeps the editor draft and crops, and offers a reload of the current values before reapplying. An invalid entry returns field errors. A network failure keeps the draft. If a retry finds that the first save committed, use the same conflict and reload flow.

### Booking, drafts, and history

In both current booking modes, show Car type and Transmission as two labeled dropdowns side by side on the current location step. Use listbox dropdown controls that work with a keyboard, with each choice showing its thumbnail and label in the opened list and the selected choice reprised in the closed trigger. Display thumbnails at 48 by 48 CSS pixels or smaller, with an empty image alternative because the label names the choice. Show the same square placeholder when there is no image or the image fails to load. During settings load, show a loading state with progression disabled. If settings cannot load, preserve the form and offer a retry. Keep the one remaining visible choice unselected until the customer picks it.

Publish `driverVehicleOptions: { revision, carTypes, transmissions }` in the existing available Driver Assist service payload in both modes. Each public list contains only visible `{ id, label, imageUrl }` in saved order, using `null` for absent images. `revision` is `driver_booking_revision`. The admin service payload returns the full lists under `driverBookingSettings.vehicleOptions`, including visibility and admin image URLs. The public serializer for other structured groups remains unchanged. Omit the generic `transmission` field from public booking form fields and exclude it from booking answer validation. In Review, show the selected names, hourly rate, and hourly quote from `quoteBooking`, which multiplies `services.rate_amount` by the number of hours in both modes. In legacy mode the hourly amount is the booking total. In structured mode it is the hourly subtotal. Show the current distance rate separately and keep the existing dispatch confirmation of billable distance. Vehicle choice has no effect on either rate. Keep the same visible names in Review after sign in unless a refresh requires a new choice or confirmation.

Keep the vehicle draft in the existing browser tab draft through refresh and sign in. Store selected IDs, last displayed labels, the last shown hourly rate, and any pending confirmations. Initial or older drafts leave both vehicle choices empty and drop only the old transmission answer. When refreshed settings hide or delete a selected choice, clear that choice, explain why, and return to the fields that need a replacement. A renamed selected choice keeps its ID and requires confirmation of the new label, per spec 0001. Image or order changes keep valid choices and require no confirmation. When the rate changes, show the old and current rates and the updated quote, then require an explicit action to confirm the current rate. Subsequent refreshes cannot clear pending review. Keep unaffected selections and unrelated inputs. After any required review, use the current policy revision and rerun the check before submission.

Both booking endpoints take `vehicle: { revision, carTypeId, transmissionId, reviewedRateAmount }` in addition to their existing inputs. Validate the vehicle terms in this order:

1. Check service availability. Return the existing 404 or 503 as applicable.
2. Return 409 `booking_client_outdated` with reload guidance if `vehicle` is absent. The existing checks for an older trip payload also apply.
3. Return 400 with errors keyed to the corresponding `vehicle` fields if the payload is malformed or either ID is empty. Expect positive integer `revision` and `reviewedRateAmount` and nonempty string IDs.
4. Compare `vehicle.revision` to `driver_booking_revision` and `vehicle.reviewedRateAmount` to `services.rate_amount` in both modes. If either is stale, return 409 `driver_vehicle_terms_changed` with current `driverVehicleOptions`, `rateAmount`, and the hourly `quote` for the supplied quantity, or `quote: null` when the quantity is invalid. If the existing structured checks also find a conflict, preserve their code and distance fields and add these vehicle and hourly fields to that response.
5. Resolve the IDs against the current visible choices. Return 400 with field errors for IDs that are unknown or hidden at the current revision.

Keep the existing structured trip and quote checks. Use the existing customer draft flow to distinguish changes the customer needs to review from unrelated revision changes.

Customer submission runs the same validation using the existing shared service row lock through request insertion. Build the snapshot from labels resolved on the server. With structured booking off, the snapshot contains `vehicle`. With it on, attach `vehicle` to the existing structured snapshot. Render those two labels in existing staff and customer request views. Render existing trip sections only when their fields exist. Older requests keep their current answer and snapshot rendering, including any legacy transmission label.

### API surface and access

| Endpoint | Method and input | Result | Access and errors |
| --- | --- | --- | --- |
| `/api/admin/services` | GET | Saved rate, complete option lists, image URLs, and existing revisions | Existing admin role only |
| `/api/admin/services/:id` | PUT with service fields, existing revisions, and optional vehicle lists and image changes | Saved service after atomic update | Admin only. 400 for invalid settings or crop, 404 for unknown service, 409 for stale revision, 413 for request size. |
| `/api/services`, `/api/customer/services` | GET | Rate and visible vehicle choices with image URLs | Public and existing customer role, respectively. Preserve existing service availability and no store headers. |
| `/api/services/:id/vehicle-images/:imageId` | GET with service and image IDs | Raw `image/webp` for a visible option on available Driver Assist | Public. 404 for hidden, missing, or obsolete images. |
| `/api/admin/services/:id/vehicle-images/:imageId` | GET with service and image IDs | Raw `image/webp` for an existing visible or hidden choice | Admin only. 404 for missing references. The editor uses its authenticated fetch for the preview. |
| `/api/booking/check` | POST with current booking fields and vehicle terms | Current quote and public vehicle options | Public. Uses the field and conflict errors above. Current public vehicle options on success allow thumbnail refresh. |
| `/api/customer/requests` | POST with the checked booking fields and vehicle terms | 201 with the saved request and its vehicle snapshot | Existing customer role. Uses the same field and conflict errors. |

Read the service settings and thumbnail bytes in one database query that joins `services` with `driver_vehicle_images` by service ID and matches the requested image ID. Check the current image reference in the joined settings before sending the bytes. The public route also checks that the service is available and the choice is visible. Both image reads use `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Apply the existing auth rules to all request reads. Keep image data and booking answers out of application logs. Report unexpected processing and database failures through existing server error logging with the operation and error code.

### Value sourcing

| Action | Values produced and their source |
| --- | --- |
| Load the lists | Saved order, IDs, labels, and visibility from `vehicleOptions` or the initial defaults. Image presence and URL from a saved `imageId`, using the route for the viewer's role. The placeholder comes from the booking component. |
| Save changes | Rate and edited labels, order, and visibility from admin input. New choice and image IDs from the server. Thumbnail pixels from the admin's chosen crop. Existing revisions from the locked service row. |
| Show the price and detect changes | Current rate from `services.rate_amount`; quote from the current rate, quantity, and existing duration rules. Previously shown values and pending review from the tab draft. |
| Refresh an open draft | Compare selected IDs and last seen labels to the current visible choices. Use the current image URL for a retained choice. The API signals a stale revision or rate even if the tab has not refreshed. |
| Save or read a request | IDs and labels from current server validated choices at insert time, then from the stored request snapshot. Earlier requests use their saved answers and existing snapshots. |

### Critical checks

1. Open a fresh and an existing database. Verify the five launch choices and save an edit to a launch choice before any vehicle lists exist in storage. Check the editable rate, absence of a duplicate transmission field, and exact same hourly quote for different valid vehicle pairs. Covers `AC-1`, `AC-2`, `AC-4`.
2. Rename, reorder, hide, restore, delete, and recreate choices. Check stable identity through rename and a new ID on recreation. Reject duplicates including hidden names and reject removing the last visible choice. Covers `AC-2`, `AC-5`.
3. Crop a wide photo using a keyboard, save it alongside a rate edit, and verify both are published after reload. Replace and remove it. Verify an invalid crop, oversized request, unauthorized upload, failed transaction, or stale admin revision leaves live data intact. Check hidden image visibility using both roles. Covers `AC-3`, `AC-4`.
4. Open a booking as a visitor and choose both options. Check a missing or broken image, reload through sign in, and submit. Test a direct request with missing or invalid choices and an older client without the vehicle payload. Covers `AC-4`, `AC-5`, `AC-6`.
5. Change the rate, rename or hide a selected choice, and replace a thumbnail in separate runs between booking check and submit. Verify renewed confirmation for a rate or name change, a replacement selection for a hidden or deleted choice, and image refresh without reconfirmation. With structured booking enabled, check that the hourly subtotal changes with the rate and that distance pricing still follows the trip category. Repeat the concurrent save and submit with both lock orders and confirm the request has the terms valid at commit. Covers `AC-3`, `AC-5`, `AC-6`.
6. Open a preexisting request and a new request after deleting the newer request's choices from the catalog. Check that customer and staff still see the original saved details. Verify with structured booking disabled and enabled using valid trip category settings. Covers `AC-6`.

## Build plan

1. Finish the admin setup journey. Extend settings defaults and validation, add the thumbnail table to fresh setup and the existing additive migration, build the rate and vehicle list editor, and connect crop handling to the existing service save. Verify storage, access, and the conflicting save path. Covers `AC-1`, `AC-2`, `AC-3`.
2. Finish the customer booking journey. Publish visible choices and images, connect both selectors and Review to the existing draft, validate the same terms at check and submit, and handle reload and reconfirmation. Verify signed out start through signed in submission in both modes. Covers `AC-1`, `AC-4`, `AC-5`, `AC-6`.
3. Finish the request history journey. Show saved vehicle labels in the existing request views and verify old requests and requests whose choices have since changed. Covers `AC-6`.

## Migration plan

Create the thumbnail table before deploying code that uses it. Initial list defaults are read from code until the first save. Existing service and request rows need no rewrite. Deploy the admin, public API, and booking client together. Confirm the saved hourly rate is valid before release. Older open tabs get the reload response and recover their compatible draft inputs.

If the release rolls back, keep the additive table and stored settings. The old app still has the generic transmission field for bookings it creates. Requests submitted during this release have the two vehicle choices in `driver_booking_snapshot.vehicle`, which the older app cannot display. Restore the new version to display those saved details and recover the vehicle editor. Pause Driver Assist admin saves while the old version is active because its settings writer does not preserve the vehicle keys.

## Consequences

Database backups include the current thumbnails. Photo changes and booking settings can ship together, and deleting a choice frees its stored image while preserving booking labels. The deploy must install Sharp for the server runtime. A large set of image changes may take more than one save.

## Follow-up

Optional tool discovery for React Easy Crop and Sharp can be revisited if the team wants implementation conventions or tool access. The later trip page can reuse the selectors and their contract. The payment scope can reuse the saved hourly rate and quote.
