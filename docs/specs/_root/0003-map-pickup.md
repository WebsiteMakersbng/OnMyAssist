# 0003 Map pickup

**Date**: 2026-12-04

**Status**: In Progress

## Summary

Let customers find a Hyderabad address or landmark, adjust a pickup point, and confirm it on the Driver Assist Location step. Use LocationIQ for place search and map data and Leaflet to display the interactive map. Keep manual address and coordinate entry available when the map or location permission is unavailable. Save the confirmed pickup with the existing booking.

## Context

Specs 0001 and 0002 define the Driver Assist map policy, address, saved coordinates, and draft behavior. The current React form accepts an address and coordinates and offers browser location. The Express booking API already checks the address and coordinates and records them in the MySQL request snapshot. Customers need to see where the driver should meet them and adjust that point before sending.

Service areas are records with names. Dispatch coverage depends on the selected area, and the area records carry no boundaries. A search for a nearby landmark can help a customer find the right street or gate while keeping the existing coverage decision.

## Requirements

As a customer, I want to show the driver exactly where to meet me and check what I sent. As a dispatcher, I want to read the confirmed pickup from the saved request.

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | On Location, customers can search Hyderabad street addresses, apartment complexes, and named pickup spots. The selected service area takes priority in search results and remains the basis for the existing availability check. |
| AC-2 | Customers can select a result, place or adjust a candidate pin, and explicitly confirm the pickup. They can also choose to start from their current location. A moved pin or a location fix can suggest an address, and the customer decides whether to use it. |
| AC-3 | Customers can enter an address manually when permission is denied, there are no results, or the map fails. When a pin is required, they can explicitly confirm valid manual coordinates. The Location step explains whether a pin is optional or required. |
| AC-4 | The confirmed address and point survive navigation, refresh, and sign in. Review and the saved request show the values the customer confirmed. Editing the committed address clears its confirmed point. |
| AC-5 | Booking check and submission apply the current admin map policy and the existing revision rules. Bookings can be checked and saved using valid manual input while the provider is unavailable. Precise pickup data follows the existing request access rules. |
| AC-6 | Customers can search, enter coordinates, confirm, and cancel with a keyboard or touch. Status and validation messages are available to assistive technology. Late responses cannot overwrite newer input or a confirmed pickup. |

## Options considered

1. Add LocationIQ and Leaflet to the existing pickup field. One provider supplies search, nearby addresses, and map tiles. Search quality depends on the addresses and landmarks indexed for Hyderabad.
2. Use Geoapify with Leaflet. It supplies address and place suggestions, allows result storage with attribution, and offers map tiles. It would use its own ranking and attribution rules, and its Hyderabad results would also need a sample check.
3. Keep the address and coordinate fields with an external map link. This minimizes integration work but sends customers away from booking to find and adjust an exact point.

## Decision

Add a LocationIQ and Leaflet pickup picker to the existing structured Driver Assist Location step. Keep the existing trip and booking contracts and use the same confirmation for map coordinates and manually entered coordinates.

## Rationale

LocationIQ supplies address and point of interest suggestions, reverse lookup (a nearby address for coordinates), and tiles (the images that make up the map). Its terms allow saving response data with the request. Leaflet can render the raster map and a movable marker without introducing a separate application or replacing the booking form.

Keep the address and point in the existing snapshot so Review, dispatch, and saved requests can read them even when the provider is unavailable. Reuse the selected area and sort local matches first. This gives customers better search results without introducing area boundaries for dispatch to maintain.

## Feature design

### Data model

| Record | Key and relationship | Pickup fields and lifetime |
| --- | --- | --- |
| Service | `services.id`, Driver Assist identified by slug | Existing `driver_booking_settings.mapPickup` with `enabled` and `pinRequired`, and the existing booking revision. |
| Service area | `areas.id`, existing optional link from a request | Existing `name` used to prefer matching suggestions. Area availability uses the existing service rules. |
| Booking draft | Existing browser tab draft for the selected service | `driver.trip.pickupAddress` and optional `driver.pin: { lat, lng }` hold committed values. Candidate point, candidate address, search results, and browser accuracy live in the open picker. |
| Request | `service_requests.id`, existing links to service, area, and customer | `driver_booking_snapshot.trip.pickupAddress` is a trimmed string of 1 to 500 characters for structured requests. Optional `driver_booking_snapshot.pickupPin: { lat, lng }` holds finite numbers. Older requests can have no snapshot or no pin. |

Each request owns one saved pickup address and at most one exact point. Existing request retention applies. No schema migration or backfill is needed.

### Location and confirmation

1. Keep the pickup address editable on Location. When map pickup is enabled, label the pin policy and offer **Choose pickup on map** and **Enter coordinates**. When it is disabled, show the address field alone and apply the settings review behavior in spec 0001. Keep the address, search, coordinate fields, and confirmation controls in the booking form. Load only the Leaflet map panel and its tiles when the customer opens the picker. If either fails to load, show the map error in that panel and keep those controls available. Start at the existing confirmed pin if available, otherwise center on Hyderabad at latitude 17.3850, longitude 78.4867, zoom 11.
2. Provide address and landmark search inside the picker. Start after three trimmed characters and 350 ms without new input. Show the result name and its address and allow arrow keys, Enter, Escape, and touch to operate the results. Selecting a result sets a candidate point. If the candidate address is blank, fill it with the result address. Otherwise preserve the address and offer the result address through **Use suggested address**. Selecting and confirming are separate actions.
3. **Use my current location** requests browser permission only when pressed. Start the candidate at the returned point and show the reported accuracy while it applies. Clicking the map or dragging its marker adjusts the candidate. After a click, drag end, or location fix, offer a nearby address from reverse lookup. The customer can choose **Use suggested address** or keep the address already in the picker. After each map adjustment, discard the previous suggestion. Show manual address entry when lookup has no usable result.
4. Open the picker with the current address and pin. Keep edits inside it until **Confirm pickup** commits a valid address and explicit point together. The customer can edit the candidate address before confirming. Cancel or Escape closes the picker and restores focus to the opener, leaving the committed pair as it was when opened. Editing the main address after confirmation clears its pin and any open candidate. **Clear pickup pin** preserves the address and asks for a new point when required.
5. **Enter coordinates** exposes labelled latitude and longitude fields using the same candidate and confirmation rules. Accept decimal numbers, including zero, within latitude ±90 and longitude ±180. A blank input is missing. A partial or invalid candidate never reaches the booking payload. A customer can cancel it and continue with an address alone when the pin is optional.
6. Render the committed address and optional coordinates in Review and on authorized request views. Keep the existing map link for saved coordinates and the existing return address for round trips. Preserve compatible saved drafts under spec 0002. A draft restored with a compatible valid pair continues to show that pair. Invalid saved coordinates are cleared and the customer is directed to Location when a pin is required.

Use visible focus, labelled fields, accessible search suggestions and status updates. Keyboard users can complete the whole journey through search, location permission, or manual coordinates without operating the map gestures.

### API and provider behavior

| Surface | Inputs and outputs | Access and errors |
| --- | --- | --- |
| `POST /api/booking/pickup/search` | Accept `{ serviceId, areaId?, query }`. Require a trimmed query of 3 to 120 characters. Return `{ results: [{ label, address, lat, lng }] }` with up to five usable results. | Available before sign in for active structured Driver Assist with map pickup enabled. Use 400 for invalid input, including a supplied area ID absent from the current booking areas, 404 for unavailable service or disabled map, 429 when the client reaches the app limit, and 503 when lookup is unconfigured, exceeds the provider quota, or fails. A successful lookup with zero matches returns an empty array. |
| `POST /api/booking/pickup/reverse` | Accept `{ serviceId, lat, lng }` with valid numeric coordinates. Return `{ address }` with a usable address string or null. | Same service and access checks and status codes. A provider no match response returns null. |
| `POST /api/booking/check` and `POST /api/customer/requests` | Keep the existing `areaId`, `driverBooking.trip.pickupAddress`, and optional `driverBooking.pickupPin`. Both run the current shared booking validator. Submission saves the normalized pair in the existing snapshot. | Check is public and saves nothing. Submission requires the existing customer session. Use existing 400 field errors and 409 revision conflicts. The booking validator depends on the input and service policy, so provider errors cannot prevent validation of a valid manual pickup. |

Use LocationIQ Autocomplete with country `in`, an unbounded Hyderabad preference box `78.20,17.25,78.75,17.65`, and a provider result limit of ten. If the customer supplies an area ID, require a positive integer present in the same area list returned by `GET /api/areas`. Use its stored name for ranking. With no area ID, use the Hyderabad preference box alone. Leave service availability to the booking validator. Rank candidates with an exact case and whitespace normalized match in their structured neighbourhood, suburb, city district, locality, or city fields first. Preserve provider order within each group. All remaining results are eligible. Use the provider name and formatted address as distinct display values, falling back to the formatted address for an unnamed result. Discard malformed results or addresses beyond the booking field limit before returning them. Expose coordinates as finite numbers, with LocationIQ longitude mapped to `lng`. Reverse lookup uses the candidate coordinates and returns the provider formatted address. Prefer the search result address itself when a search result is first selected.

Set a five second timeout for upstream lookup calls. Trigger reverse lookup after a point is placed, geolocation succeeds, or a drag ends, with the same debounce. Ignore or abort obsolete searches and reverse lookups on input changes, committed address edits, area changes for search, picker close, and settings changes. Ignore both success and error callbacks from a location request after the customer selects a result, clicks or moves the pin, starts editing either coordinate field, starts another location request, or closes the picker. Retire pending location feedback when the request is superseded. A point from search, the map, or manual coordinates clears browser reported accuracy. Keep manual controls usable during loading and after errors. If tiles fail to load, the address, manual coordinates, and any existing valid candidate remain available.

### Access and configuration

Keep existing request visibility for the owner, dispatch, and employees with an assignment that the current request rules expose. Use server lookup routes with requests sent in the body. Send LocationIQ only search text or candidate coordinates and provider options. Keep contact data, booking identifiers, raw search text, coordinates, and credentials out of lookup logs. Record operation, elapsed time, and outcome. Return `Cache-Control: no-store` on lookup responses.

Use a server token `LOCATIONIQ_SEARCH_TOKEN` for autocomplete and reverse lookup and a separate browser token `VITE_LOCATIONIQ_TILE_TOKEN` for street tiles. Restrict the tile token to the booking site and approved development origins. Display LocationIQ and OpenStreetMap contributor credit on the map. Show the linked credit **Search by LocationIQ.com** beside search and nearby address suggestions and in the pickup section on Review and authorized structured request views, which can display provider derived addresses or coordinates. Use the provider attribution page for the accompanying data source credit on those screens. Apply the same credit wherever the structured pickup section is shown so the snapshot needs no provider source field. Keep this credit on every plan so the free plan attribution is covered. Limit the two public lookup routes to 30 lookups per minute per client IP combined per API instance using the trusted proxy configuration for the deployment. Return 429 with `Retry-After` and leave manual entry available. Missing lookup or tile configuration degrades the respective lookup or map surface. It does not change the admin pin policy.

### Value sourcing

| Action | Display or saved value | Source |
| --- | --- | --- |
| Open Location | Map controls and pin requirement | Current public Driver Assist map policy. |
| Search | Ranked label, address, and point | Customer query, validated selected area name, Hyderabad preference box, and LocationIQ result. |
| Locate or adjust | Candidate point, reported accuracy, and nearby address | Browser location fix, Leaflet click or marker position, or manually entered coordinates. Accuracy comes from the browser. Nearby address comes from reverse lookup of the current candidate. |
| Confirm | Pickup address and optional point | Customer accepted candidate address and point, or the manually entered address with an optional confirmed point. |
| Review and submit | Address, coordinates, and availability | Committed draft values and existing service area validation. Submission validates against the current policy under the existing booking revision rules. |
| Read request | Historical pickup and map link | Saved request snapshot and a link built from the saved coordinates. |

### Critical checks

| Scenario | Expected result |
| --- | --- |
| Search for a Hyderabad street address, an apartment complex, and a named landmark while an area is selected | Use a representative staging sample. Local matches rank first. Search without an area uses Hyderabad. An unknown supplied area ID receives 400. A selectable result outside the selected area leaves availability to the existing area rule. AC-1 |
| Select a place over an existing typed address, drag to an entrance, receive a nearby suggestion, keep the address you typed, and confirm | Selecting a result and adjusting the point both preserve the typed address. Review, the customer request, and dispatch show the same saved pair and the lookup credit. AC-2, AC-4 |
| Deny permission, block the Leaflet module, fail map tiles or lookup, and complete manual entry with the pin optional, required, and disabled | The flow gives the correct instructions. Both endpoints accept valid manual input under the policy and reject missing or invalid required coordinates. AC-3, AC-5 |
| Refresh or sign in after confirmation, edit the address, then change the map policy while Review is open | Valid committed values restore. Editing clears the previous point. A relevant settings change preserves the address and prompts review on Location. AC-4, AC-5 |
| Use keyboard controls, edit search while lookup is pending, and let a location fix return after result selection and after the first manual coordinate edit. Cancel one picker session. | The controls and status are accessible. A late fix cannot replace the selected result or partial manual input, and obsolete results cannot appear. Cancellation leaves the committed values as they were. AC-2, AC-6 |
| Attempt to read another customer's saved request, then submit a valid manual pickup during an outage | Existing roles control request visibility. Booking check and submission work with the provider unavailable. AC-5 |

## Build plan

1. Complete the search and map journey from Location through the saved request. Add the lookup surface, Leaflet picker, explicit confirmation, and accessible search controls. Verify local ranking and the saved address and pin in the customer and dispatch views. Covers AC-1, AC-2, AC-4, and AC-6.
2. Complete the current location and adjusted pin journeys. Add permission feedback and the nearby address suggestion, with protection against late results. Verify that the customer can keep their address or select the suggestion, then confirm the exact point. Covers AC-2, AC-3, and AC-6.
3. Complete the manual and recovery journeys. Verify both booking endpoints with all map policies, pending settings review, older drafts, provider failures, and existing request access. Verify real Hyderabad sample results and the booking flow on staging before using the coordinated rollout in specs 0001 and 0002. Covers AC-1, AC-3, AC-4, AC-5, and AC-6.

## Consequences

Customers can specify a gate or entrance and dispatch can recover the point from the saved request. Accuracy and search coverage depend on the device fix and the provider's local data. OnMyAssist operates the provider credentials and quota. If the interactive map needs to be switched off, the existing admin map settings can disable it and allow address entry. Saved requests keep their original pickup.
