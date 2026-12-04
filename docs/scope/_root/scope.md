# Driver Assist booking scope

Customers can plan a driver trip from `/book?service=driver-assist&step=where`. Admins can manage the booking choices for Driver Assist from the admin panel.

**Build approach:** Journey (finish the trip request from admin setup through customer submission).
**Workflow:** Beta (verify the booking in the app and test the rules). This is the suggested default for this scope.

## At a glance

| # | Feature | Phase | Status |
| --- | --- | --- | --- |
| 1 | Booking and review | Current | existing |
| 2 | Service form settings | Current | existing |
| 3 | Driver Assist booking settings | Driver Assist trip request | in-progress |
| 4 | Trip choices and rider details | Driver Assist trip request | in-progress |
| 5 | Map pickup | Driver Assist trip request | in-progress |
| 6 | Driver preference | Driver Assist trip request | planned |

## Current

### 1. Booking and review · existing

Customers can enter service fields, use browser location or enter coordinates, and review a request before sending it. Requests go through the existing assignment flow.

Code area: `client/src/pages/BookPage.jsx`, `client/src/components/ServiceFields.jsx`, `server/src/routes/customer.js`, and `server/src/routes/admin.js`.

### 2. Service form settings · existing

Admins can edit the fields shown for each service.

Code area: `client/src/dashboards/admin/ServicesPanel.jsx` and `server/src/services.js`.

## Driver Assist trip request

### 3. Driver Assist booking settings · in-progress

Extend the service settings in the admin panel so admins can manage every Driver Assist option group, its choices, and map pickup. Ship with every requested choice available.

**Done when:** admins can edit labels, visibility, display order, and defaults for timing, trip type, rider, trip area, and driver preference choices, and can configure map pickup availability and whether a pin is required. Saved settings control what customers see and what requests accept. Invalid settings get a clear error, and existing requests keep their original choices.

- [x] Design it (spec): `/architect Driver Assist booking settings`
- [ ] Build it: `/develop Driver Assist booking settings`
  - [x] Admin editor and protected service saves (AC-1, AC-2, AC-6)
  - [x] Booking settings API, validation, and request snapshots (AC-2, AC-3, AC-5, AC-6)
  - [x] Draft review and request history integrated with the structured booking flow (AC-3, AC-4, AC-5, AC-6)
  - [ ] Approve launch pricing for In City, Mini Outstation, and Outstation. Each category needs a customer facing description and a distinct rate per kilometre. The existing ₹349 per hour and two hour minimum pass validation.
  - [ ] Save the approved pricing and enable structured booking once customers can complete every enabled choice (AC-3). Decide whether to hide Favorite for launch or finish Driver preference first.
- [x] Verify it: `/check verify Driver Assist booking settings`
  - AC-1, AC-2, AC-5, and AC-6 verified end to end, and the server half of AC-3/AC-4, on an isolated database with synthetic rates; the customer draft behaviors passed targeted headless checks earlier. Structured booking stays off until the rollout box above is done.
- [x] Test it: `/test Driver Assist booking settings`
  - Durable coverage in `server/tests/driver-booking.test.mjs` (`npm test --workspace server`, needs an isolated MySQL, defaults to `127.0.0.1:3399`): catalog defaults, settings validation and revisions, structured enforcement on both endpoints, map rules, snapshot labels, and the deterministic save/submission race in both directions.

Spec [0001](../../specs/_root/0001-driver-assist-booking-settings.md)

Code in `client/src/dashboards/admin/ServicesPanel.jsx`, `server/src/driver-booking.js`, and `server/src/requests.js`.

### 4. Trip choices and rider details · in-progress

Put the trip choices on the Driver Assist location step. Collect the details each choice needs and carry them through to review and submission.

**Done when:** you can choose Pickup now or Schedule, Round trip or One way, For me or Add a contact, and In City, Mini Outstation, or Outstation. Schedule collects a future date and time. Add a contact collects the rider's name and phone. Trip type and area show the relevant destination or return details. Your choices survive moving between steps and appear on the saved request.

- [x] Design it (spec): `/architect Trip choices and rider details`
- [x] Build it: `/develop Trip choices and rider details`
  - [x] Pickup now booking, live category rates, and review (AC-1, AC-2, AC-4, AC-6)
  - [x] Scheduled round trips and rider contact access (AC-1, AC-2, AC-3, AC-6)
  - [x] Draft recovery, pricing changes, and coordinated rollout (AC-4, AC-5, AC-6)
- [x] Verify it: `/check verify Trip choices and rider details`
  - Both the Pickup now one way journey and the scheduled round trip with an added rider passed against an isolated app with sample rates. Checks covered draft recovery through refresh and sign in, price changes before submission, saved terms, and rider contact visibility. Legacy draft restoration was not exercised in the browser, and the rate announcement was checked in the markup without a screen reader.
- [x] Test it: `/test Trip choices and rider details`
  - The 18 regression tests in `server/tests/trip-choices.test.mjs` cover scheduling limits, rider contact access, price changes before submission, and saved trip terms. Run them with `npm test --workspace server` against isolated MySQL.

Spec [0002](../../specs/_root/0002-trip-choices-rider-details.md)

Code in `client/src/pages/BookPage.jsx`, `client/src/components/booking/DriverTripFields.jsx`, `server/src/driver-trip.js`, and `server/src/requests.js`.

### 5. Map pickup · in-progress

Let customers choose and adjust the exact pickup point on a map on the location step.

**Done when:** you can find a pickup address, optionally start from your current location, move and confirm the pin, and check the saved address and point in the request. The flow offers a way to enter the pickup manually when location permission is denied or the map is unavailable, and explains when the service requires a pin.

- [x] Design it (spec): `/architect Map pickup`
- [x] Build it: `/develop Map pickup`
  - [x] Search, confirm, and save a pickup point (AC-1, AC-2, AC-4, AC-6)
  - [x] Start from current location, adjust the pin, and review nearby address suggestions (AC-2, AC-3, AC-6)
  - [x] Complete manual entry, draft recovery, and validation under the current map policy (AC-1, AC-3, AC-4, AC-5, AC-6)
- [ ] Verify it: `/check verify Map pickup`
- [ ] Test it: `/test Map pickup`

Spec [0003](../../specs/_root/0003-map-pickup.md)

Code area: `client/src/components/booking/PickupPicker.jsx`, `client/src/components/booking/PickupMap.jsx`, and `server/src/routes/pickup.js`.

### 6. Driver preference · planned · needs a decision

Offer an on demand driver or a favorite driver on the same location step. Carry the choice into review and dispatch.

**Done when:** you can choose On demand driver or Select your favorite driver, signed in customers can select an eligible favorite, and the request records the preference. The flow explains what happens when you have no favorites or your selected driver is unavailable, and dispatch can see the selection and its status.

- [ ] Design it (spec): `/architect Driver preference`

## Decisions for the specs

Define what counts as Mini Outstation or Outstation, which trip choices affect pricing or coverage, and what pickup now promises about timing. Decide how customers get favorites, what dispatch does when a favorite is unavailable, and how configuration changes affect drafts already in progress.

## Legend

`existing` is available in the current app. `planned` is queued for design and build. The first unticked box is the suggested next step for each feature.
