# Driver Assist booking scope

Customers can plan a driver trip from `/book?service=driver-assist&step=where`. Admins can manage the booking choices for Driver Assist from the admin panel.

**Build approach:** Journey (finish the trip request from admin setup through customer submission).
**Workflow:** Beta (verify the booking in the app and test the rules). This is the suggested default for this scope.

## At a glance

| # | Feature | Phase | Status |
| --- | --- | --- | --- |
| 1 | Booking and review | Current | existing |
| 2 | Service form settings | Current | existing |
| 7 | Driver Assist only | Current | done |
| 8 | Driver Assist admin catalog | Next booking release | in-progress |
| 9 | Driver Assist rates and vehicle options | Next booking release | in-progress |
| 10 | Plan a Driver Assist trip | Next booking release | done |
| 11 | Driver Assist price and payment | Next booking release | in-progress |
| 12 | Booking sign in and saved trip contacts | Next booking release | in-progress |
| 13 | Booking popup sign up | Next booking release | in-progress |
| 14 | Remove Discard draft option | Next booking release | in-progress |
| 18 | Driver Assist booking step order | Next booking release | in-progress |
| 21 | Type your pickup area | Next booking release | in-progress |
| 22 | Home hero search bar | Next booking release | done |
| 23 | Pickup coverage by PIN code | Next booking release | in-progress |
| 15 | Customer dashboard redesign | Customer dashboard | in-progress |
| 6 | Driver preference | Customer dashboard, then next booking release | done |
| 16 | Employee dashboard redesign | Employee dashboard | in-progress |
| 17 | Employee service eligibility | Employee dashboard | done |
| 19 | Employee job applications | Employee hiring | done |
| 20 | Simplify Driver sign in | Employee hiring | done |
| 3 | Driver Assist booking settings | Earlier work | in-progress |
| 4 | Trip choices and rider details | Earlier work | in-progress |
| 5 | Map pickup | Earlier work | in-progress |

## Current

### 1. Booking and review · existing

Customers can enter service fields, use browser location or enter coordinates, and review a request before sending it. Requests go through the existing assignment flow.

Code area: `client/src/pages/BookPage.jsx`, `client/src/components/ServiceFields.jsx`, `server/src/routes/customer.js`, and `server/src/routes/admin.js`.

### 2. Service form settings · existing

Admins can edit the fields shown for each service.

Code area: `client/src/dashboards/admin/ServicesPanel.jsx` and `server/src/services.js`.

### 7. Driver Assist only · done · Prototype

Offer Driver Assist to customers and pause generic service creation while you design a separate booking flow for each service.

**Done when** both public booking bars offer only Driver Assist and take you to its existing booking page. Customers can only start new bookings for Driver Assist. The admin panel has no option to create a service, and admins can still manage existing services and requests.

- [x] Build it: `/develop Driver Assist only`

Code in `client/src/components/BookingCard.jsx`, `client/src/pages/ServicesPage.jsx`, and `server/src/routes/public.js`.

## Next booking release

### 8. Driver Assist admin catalog · in-progress

Keep Driver Assist as the only service shown in the admin dashboard. Preserve request history for Personal Protection and Home Help.

Code in `server/src/routes/admin.js`, `client/src/dashboards/admin/ServicesPanel.jsx`, and `server/scripts/setup.js`.

**Done when** you see only Driver Assist in the admin service catalog and staff can still find requests for the removed services with their original details.

- [x] Design it (spec): [0004](../../specs/_root/0004-driver-assist-admin-catalog.md)
- [x] Build it: `/develop Driver Assist admin catalog`
  - [x] Clean up the two local demo services and verify request history (`AC-2`, `AC-4`).
  - [x] Keep only Driver Assist in the admin catalog and fresh setup (`AC-1`, `AC-3`, `AC-4`).
- [ ] Verify it: `/check verify Driver Assist admin catalog`
- [ ] Test it: `/test Driver Assist admin catalog`

### 9. Driver Assist rates and vehicle options · in-progress

Set the hourly charge, car types, and transmission types in Driver Assist settings.

**Done when** you can save the hourly rate and manage the car type and transmission choices. You can upload a square image for each choice, and customers see the saved choices with small square images.

- [x] Design it (spec): [0005](../../specs/_root/0005-driver-assist-rates-vehicle-options.md)
- [x] Build it: `/develop Driver Assist rates and vehicle options`
  - [x] Save the hourly rate, vehicle lists, and cropped images together in the admin editor (`AC-1`, `AC-2`, `AC-3`).
  - [x] Show both choices in booking and check current selections and rates before submission (`AC-1`, `AC-4`, `AC-5`, `AC-6`).
  - [x] Show the saved vehicle labels in request history (`AC-6`).
- Code: [Admin editor](../../../client/src/dashboards/admin/VehicleOptionsEditor.jsx), [image storage](../../../server/src/driver-vehicle-images.js), [booking](../../../client/src/pages/BookPage.jsx), [request history](../../../client/src/dashboards/AnswerList.jsx)
- [x] Verify it: `/check verify Driver Assist rates and vehicle options`
  - An isolated app and database verified admin saves, keyboard cropping, image access, visitor booking through sign in, rate reconfirmation, hidden choice replacement, old draft recovery, and request history. A second isolated run with structured booking enabled covered the rest of spec 0005: hourly subtotal following the rate, per category distance rates, staff and customer history with the structured snapshot stable through renames and deletions, thumbnail replacement of an open draft without reconfirmation, rename and rate reconfirmation, the outdated client reload flow, and concurrent save and submit in both row lock orders against real MySQL.
- [x] Test it: `/test Driver Assist rates and vehicle options`
  - Durable coverage in `server/tests/driver-booking.test.mjs` and `server/tests/vehicle-draft.test.mjs` (`npm test --workspace server`, needs an isolated MySQL via `OMA_TEST_DB_*`, defaults to `127.0.0.1:3399`): vehicle id, visibility, and rate validation with fresh ids on creation, failed saves preserving live lists and image bytes, image access per role, image refreshes keeping checked bookings valid, hidden and renamed choices forcing re-review with stale rate recovery, snapshots stable through renames, deletions, and both lock orders, pre-release request readability, and the draft review rules.

### 10. Plan a Driver Assist trip · done

Open Plan your trip directly when a customer selects Driver Assist in structured booking mode. Use the original layout in spec 0006, built from the app's existing styles.

**Done when** you can choose Pickup now or Schedule later, One way or Round trip, and For me or Another contact in three dropdowns. Schedule later asks for a pickup date and time. Another contact asks for their name, mobile number, and city. Get my location uses the existing GPS coordinates flow, and you can select a car type and transmission type from the admin choices.

- [x] Design it (spec): [0006](../../specs/_root/0006-plan-driver-assist-trip.md)
- [x] Build it: `/develop Plan a Driver Assist trip`
  - [x] Open the planner from the existing booking entry and complete a Pickup now request for the booking customer with the existing pickup and vehicle controls (`AC-1`, `AC-2`, `AC-3`, `AC-4`, `AC-6`).
  - [x] Complete a scheduled round trip for another rider, including city validation, draft recovery, and authorized request views (`AC-2`, `AC-5`, `AC-6`).
  - [x] Verify existing links, GPS fallback, changed rates and choices, and legacy and unavailable modes before structured rollout (`AC-1`, `AC-3`, `AC-4`, `AC-5`, `AC-6`).
- [x] Verify it: `/check verify Plan a Driver Assist trip`
  - Both journeys and all four critical checks ran against an isolated app and database with structured booking on and synthetic rates: catalog, older links, sole structured, sole unavailable, and legacy entries; availability recovery without a draft write; area and date presets; the Pickup now and scheduled round trip submissions through sign in; city validation on both endpoints; draft restore to the city field; For me switching; category rates; renamed driver preference with confirmation; the disabled Favorite fallback; an extra Location field after the vehicle controls; GPS single initiation per click with a resolving browser fixture, denied permission, manual coordinates, independent search, and clear pin; disabled map and required pin configurations; and rate and hidden vehicle changes during review recovering to submission. A multiple service list could not be exercised at runtime because both service list APIs only ever return Driver Assist (the finished Driver Assist only scope item), so the Service picker advance was verified with a sole service in legacy mode instead.
- [x] Test it: `/test Plan a Driver Assist trip`
  - Durable coverage in `server/tests/rider-city.test.mjs` and `server/tests/planner-draft.test.mjs` (`npm test --workspace server`, needs an isolated MySQL via `OMA_TEST_DB_*`, defaults to `127.0.0.1:3399`): identical keyed rider city errors on the check and submission, the 120 UTF-16 unit boundary with trimming and Unicode city names, For me ignoring a supplied rider contact, pre-city snapshots readable by the booker, dispatch, and the assigned driver, and the client planner step composition plus draft rider contact preservation across rider switches and settings refreshes. The React page branches (entry modes and the restore to the city field) stay covered by the runtime verification because the suite tests pure modules only.

### 11. Driver Assist price and payment · in-progress · GA

Show the price before you book and let you choose how to pay.

**Done when** you can enter the duration in hours, see the total calculated as the saved hourly rate multiplied by those hours, choose Pay online or Pay offline, and use Book now to submit. The booking shows the payment option and amount, and an online payment is marked paid only after confirmation.

- [x] Design it (spec): [0007](../../specs/_root/0007-driver-assist-price-payment.md)
- [x] Build it: `/develop Driver Assist price and payment`
  - [x] Show the final hourly total, submit an offline booking, and record collection after the trip (`AC-1`, `AC-2`, `AC-6`, `AC-7`).
  - [x] Complete Razorpay sandbox checkout, including confirmed payment, retry from My bookings, and the dispatch assignment guard (`AC-3`, `AC-6`, `AC-7`).
  - [x] Handle payment deadlines, cancellations, late captures, and dashboard refunds (`AC-4`, `AC-5`, `AC-6`).
- [ ] Verify it: `/check verify Driver Assist price and payment`
  - Both journeys verified against an isolated app and MySQL on 127.0.0.1:3399 with a mocked Razorpay API: the full payment fixture (offline collection, submission dedup, order creation claims, capture, webhooks, refunds, deadlines, late captures, amount mismatches, flag changes, and rollback) and a mobile Chromium smoke (review totals, lost response recovery through reload, checkout dismissal, same order retry, and a failed attempt). Direct checks confirmed the whole hour and 24 hour caps, the provider maximum excluding online, and the live schema (payment columns, `fk_request_capture`, submission, receipt, and deadline indexes). Real Razorpay Test Mode and a public webhook were not reachable locally, so checkout ran through the mocked provider and overlay; contacting the real provider stays the open item for this box.
- [x] Test it: `/test Driver Assist price and payment`
  - Durable coverage in `server/tests/driver-payments.test.mjs` (`npm test --workspace server`, needs an isolated MySQL via `OMA_TEST_DB_*`, defaults to `127.0.0.1:3399`): the checkout terms contract and whole hour boundaries, one booking per submission UUID including reordered concurrent sends and reused UUID conflicts, offline collection rules, provider order reuse across claims and concurrent checkouts, signed capture verification, dispatch holds until paid, cancellation and the deadline sweep, late capture refunds, refund processing with a failed replacement and its audit trail, configuration flag changes, and webhook signature rejection. 76 tests pass in total.
- [x] Review it (fresh model): `/check review Driver Assist price and payment`
  - Reviewed by a fresh model against the builder's: Approve, no blockers or majors, five minors recorded in [2026-12-05-main.md](../../reviews/2026-12-05-main.md).
- [x] Document it: `/document pr`
  - PR description drafted as “Add Driver Assist checkout pricing and Razorpay test payments.”

Code in `client/src/pages/BookPage.jsx`, `client/src/dashboards/CustomerDashboard.jsx`, `client/src/dashboards/admin/RequestsPanel.jsx`, `server/src/routes/payments.js`, and `server/src/driver-payments.js`.

### 12. Booking sign in and saved trip contacts · in-progress

Ask customers to sign in when they open booking. In the Driver Assist Details step, ask “Is the trip for you or a contact?” and let customers reuse contacts they have saved to their account.

**Done when** opening `/book` or a direct booking link while signed out opens a login popup before showing booking options. After signing in, you continue from the booking link you opened. If you are already signed in as a customer, you see the booking options immediately. The Details step lets you book for yourself, choose a saved contact from a dropdown, or add a new contact. Booking for yourself uses your account phone and asks for a number for this trip only if the account number is missing or invalid. A saved contact uses their saved mobile number. When you add a contact, you enter their mobile number with their other details. A saved contact appears in future bookings for your account. You can remove a contact from the dropdown, and it stays removed in future bookings. Submitted bookings keep their original rider details.

- [x] Design it (spec) [0008](../../specs/_root/0008-booking-sign-in-saved-contacts/index.md), including the approved phone field revision.
- [x] Build it with `/develop Booking sign in and saved trip contacts`
  - [x] Open booking after customer sign in and complete a self booking through Details and Review (`AC-1`, `AC-2`, `AC-5`, `AC-6`).
  - [x] Save and reuse account contacts and carry the chosen rider into the request (`AC-2`, `AC-3`, `AC-5`, `AC-6`).
  - [x] Remove contacts and preserve the active trip through refresh, retries, and account changes (`AC-4`, `AC-5`, `AC-6`).
  - [x] Use the account mobile for self bookings and ask for a trip number only when needed. Keep previously sent requests retryable (`AC-2`, `AC-5`, `AC-6`).
  - [x] Use the copied rider mobile for contact bookings and remove the general phone field in both modes (`AC-2`, `AC-3`, `AC-4`, `AC-6`).
- [ ] Verify it with `/check verify Booking sign in and saved trip contacts`
- [ ] Test it with `/test Booking sign in and saved trip contacts`

Code in `client/src/pages/BookPage.jsx`, `client/src/components/booking/RiderFields.jsx`, `client/src/components/booking/riderDraft.js`, `client/src/components/booking/useTripContacts.js`, `server/src/trip-contacts.js`, `server/src/requests.js`, `server/src/routes/public.js`, and `server/src/routes/customer.js`.

### 13. Booking popup sign up · in-progress

Add a **Sign up** option inside the booking popup for new customers. Returning customers use **Sign in** with their existing credentials.

**Done when** **Sign up** opens a form in the same popup that requires full name, an Indian mobile number, and password, with email optional. Customers enter their mobile number directly without choosing or entering a country code. On both the sign up page and in the booking popup, customers can create an account without requesting or entering a mobile verification code. Registration accepts the mobile number without a verification token. After signing up, the customer is signed in and can continue booking. Returning customers sign in with their password and mobile number or email, or with their existing username.

- [x] Build it: `/develop Booking popup sign up`
  - [x] Add the nullable unique mobile and email sign in columns and generate collision free customer usernames (`AC-5`, `AC-6`).
  - [x] Add registration and mobile, email, or username sign in within customer accounts (`AC-3`, `AC-4`, `AC-5`).
  - [x] Add the **Sign up** mode in the booking popup and the shared identifier field on both customer forms (`AC-1`, `AC-2`, `AC-3`, `AC-4`).
  - [x] Verify account isolation, empty contact lists, and no create action under a switched account (`AC-6`, `AC-7`).
- [x] Update the sign up mobile field for India only: `/develop Booking popup sign up`
- [x] Remove mobile verification from customer sign up with `/develop Booking popup sign up`

Code in `client/src/components/LoginDialog.jsx`, `client/src/pages/LoginPage.jsx`, `server/src/routes/auth.js`, and `shared/account.mjs`.

Spec [0009](../../specs/_root/0009-booking-popup-login-form.md), migration in `server/sql/schema.sql` and `server/scripts/setup.js`. Regression coverage in `server/tests/account-signup.test.mjs`.

### 14. Remove Discard draft option · in-progress

Take the **Discard draft** choice off the booking page and remove the code that served only that choice, so nothing else in booking changes.

**Done when** no step of the booking page shows a Discard draft choice. Draft save and restore still work, and the draft still clears after a successful booking. Shared draft code and shared styles stay in place. Booking, review, and sending still work in the app check, and the test suite passes.

- [x] Build it: `/develop Remove Discard draft option`
- [x] Verify it: `/check verify Remove Discard draft option`
  - An isolated app and database (fresh `oma_verify14` database on the test MySQL at 127.0.0.1:3399, app on 127.0.0.1:4414) drove a signed in legacy Driver Assist booking through the public UI. No Discard draft choice appeared on the Service, Location, Schedule, Details, or Review step, and the built client bundle contains no Discard draft text. Draft values (area, car type, transmission, coordinates, addresses, date, time, and rider mobile) survived a browser refresh on the Location step and on Review, and survived moving back and forward between steps. Sending the request from Review created booking REQ-00001 (₹698, status new) in the isolated database and landed on the customer dashboard showing the received booking. The saved draft was cleared by that booking, and the next booking visit started blank. Structured mode was not driven separately; the removed choice sat in the one shared booking form render, and the bundle search covers both modes.
- [x] Test it: `/test Remove Discard draft option`
  - Durable coverage in `server/tests/planner-draft.test.mjs` (`npm test --workspace server`, needs an isolated MySQL via `OMA_TEST_DB_*`, defaults to `127.0.0.1:3399`): four feature 14 tests pin the shared draft helpers that stayed after the choice was removed, namely a saved draft reading back unchanged, clearing leaving nothing to restore, empty or corrupt storage reading as an empty draft, and blocked storage being tolerated. The full suite passes with 97 tests. The React page branch (no Discard draft choice on any step) stays covered by the runtime verification above because the suite tests pure modules only.

Code in `client/src/pages/BookPage.jsx`.

### 18. Driver Assist booking step order · in-progress

Advance as soon as the customer selects a service card. Give vehicle choices and location their own steps.

**Done when** selecting the Driver Assist card on `/book?service=driver-assist&step=service` opens **Plan your trip** immediately. Step 2 shows the configured car type and transmission type choices. Step 3 is **Location**, where you choose the trip locations. Going back or refreshing keeps your selections, and you can still complete the booking through review.

- [x] Design it (spec). [0013](../../specs/_root/0013-driver-assist-booking-step-order.md)
- [x] Build it with `/develop Driver Assist booking step order`
  - [x] Complete the legacy journey with immediate card navigation, a vehicle plan, and a separate Location step (`AC-1`, `AC-2`, `AC-3`, `AC-4`, `AC-5`).
  - [x] Complete the structured journeys with the current trip controls and validation on their owning pages (`AC-2`, `AC-3`, `AC-4`, `AC-5`).
  - [x] Verify recovery across older drafts, settings changes, sign in, and checkout in both modes (`AC-1`, `AC-4`, `AC-5`, `AC-6`).
- [ ] Verify it with `/check verify Driver Assist booking step order`
- [ ] Test it with `/test Driver Assist booking step order`

Code in `client/src/pages/BookPage.jsx`, `client/src/components/booking/steps.js`, `client/src/components/booking/ServicePicker.jsx`, `client/src/components/booking/VehicleFields.jsx`, `client/src/components/booking/RiderFields.jsx`, `client/src/i18n.js`, and `client/src/styles.css`.

### 21. Type your pickup area · in-progress

Find services by name in a plain search field on Home and Services. Type your pickup area on the Location step of a Driver Assist booking.

**Done when** Home and Services let you find and book a service without choosing an area. The **Pickup area** text field matches supported names regardless of capitalization or extra spaces. You can submit an unmatched pickup with either available payment method. Dispatch staff can approve that booking for eligible drivers across all areas or decline it and use the existing refund process. Home hero search results, including the no match message, float below the search bar without pushing the page layout.

- [x] Design it (spec) in [0017. Type your pickup area](../../specs/_root/0017-type-your-pickup-area.md)
- [x] Build it: `/develop Type your pickup area`
  - [x] Replace the public Location selectors with service name search (`AC-1`).
  - [x] Float Home hero search results below the search bar without pushing layout, for matches and the no match message alike (`AC-1`).
    - Verified live: on Home, a match and the no match message both float 8px below the bar with the hero checks unmoved, and the result link opens booking. On Services, results still show in place as before.
  - [x] Build typed pickup entry, exact matching, and pending coverage through booking and My bookings (`AC-2`, `AC-3`, `AC-6`).
    - Verified live and in tests: the Location step takes typed pickup text and shows the staff coverage note when it does not match. Submitting an unmatched pickup waits hidden from drivers, and My bookings shows the typed area with its pending label. Matched text keeps ordinary routing. Coverage in `server/tests/pickup-coverage.test.mjs` and the client booking suite.
  - [x] Build staff coverage decisions, dispatch across areas after approval, and cancellation and refunds after decline (`AC-4`, `AC-5`, `AC-6`).
    - Verified live and in tests: the admin queue filter finds pending pickups. Approve opens the booking to drivers across areas, a repeat returns the booking unchanged, and the opposite decision is refused. Decline cancels the booking and My bookings shows the declined label with its explanation.
- [x] Verify it: `/check verify Type your pickup area`
  - Verified at runtime on the live app: every acceptance criterion in spec 0017 exercised in the browser and through the public API, including the floating hero panel, typed pickup with draft retention, pending privacy, approve and decline outcomes, and the coverage switch in both states.
- [x] Test it: `/test Type your pickup area`
  - Suites green after this pass: client 107 of 107 and server 285 of 285. Coverage by criterion lives in `server/tests/pickup-coverage.test.mjs`, the booking page tests, the review tests, and the floating panel style pins.
- [x] Review it (fresh model): `/check review Type your pickup area`
  - Verdict Blocked with 3 blockers and 4 majors. See [2026-12-13-main.md](../../reviews/2026-12-13-main.md).

Code in `client/src/components/ServiceSearch.jsx`, `client/src/styles.css`, `client/src/pages/BookPage.jsx`, `shared/pickup-area.mjs`, and `server/src/pickup-coverage.js`.

### 22. Home hero search bar · done

Turn the search bar in the home page hero section into a booking bar with three parts in order. Customers pick a service from a dropdown, search a location, and press Book Now to reach booking.

**Done when** the home hero bar shows a service dropdown, a location search field, and a Book Now button in that order, and the dropdown opens with Driver Assist selected. Book Now opens the booking page for the chosen service.

- [x] Design it (spec): [0018](../../specs/_root/0018-home-hero-search-bar.md)
- [x] Build it: `/develop Home hero search bar`
  - [x] Build the hero bar with the service dropdown, location field, and Book Now button in order, redirect to booking for the chosen service, and disable Book Now while services load or none are bookable (`AC-1`, `AC-2`, `AC-4`).
  - [x] Carry an exactly matched location into booking through the existing area preset, and drop empty or unmatched location text (`AC-3`).
  - [x] Retire the Home floating results panel and its dead hero styles, keep the Services search unchanged, and finish narrow screen stacking and keyboard access (`AC-5`, `AC-6`).
- [x] Verify it: `/check verify Home hero search bar`
  - Verified live in an isolated app (127.0.0.1:4422) and disposable database (`oma_verify22` on the test MySQL at 3399, dropped after): the bar runs Service, Location, Book now in one row wide and stacked full width at 375px with a 44px button. Empty, unmatched, and Enter submits all opened `/book?service=driver-assist`; mixed case text with extra spaces (`  bAnJaRa   HiLlS `) carried `area=1` into booking and the signed in draft held Banjara Hills on the Location step, while empty text reached that step with no area saved. The dropdown held Driver Assist only, typing on Home showed no results panel, Services kept its in place search results, and Tab ran service, location, button with visible outlines. Disabled Book now states rest on the component suite (6 of 6 rerun here), not a live forced failure. See [2026-12-13-verify-0018.md](../../reviews/2026-12-13-verify-0018.md).
- [x] Test it: `/test Home hero search bar`
  - Durable coverage in `client/src/components/HeroBookingBar.test.jsx` (11 tests) and the style pins in `client/src/buttonStyles.test.js`: Driver Assist default with bookable services only, first bookable fallback when Driver Assist is absent, redirect for the chosen service, exact area match carrying `area`, and no area param for empty, unmatched, several matching, or failed to load areas. Book Now disabled while loading, after a failed load, and with none bookable. Style pins cover the retired floating panel, narrow stacking, the 44px button, and focus outlines. Client suite passes 119 of 119 in 23 files.

Code in `client/src/components/HeroBookingBar.jsx`, `client/src/pages/HomePage.jsx`, `client/src/i18n.js`, and `client/src/styles.css`, with coverage in `client/src/components/HeroBookingBar.test.jsx`.

### 23. Pickup coverage by PIN code · in-progress

Let admins manage area names and supported PIN codes in `/dashboard/admin/areas`. Use the confirmed pickup PIN code as the sole coverage match for new Driver Assist bookings. Area names remain useful labels for customers and staff.

**Done when** you can add or update PIN codes for existing and new areas. Confirming a pickup fills its PIN code when the location lookup supplies one. At review and submission, a supported PIN code proceeds through normal booking and dispatch even if the detected area name differs. If the code is missing or unsupported, you can correct the pickup or request staff review when enabled. A request under review waits for staff approval before dispatch. Existing bookings and driver area assignments carry across the change.

- [x] Design it (spec): [0019](../../specs/_root/0019-pickup-coverage-by-pin-code.md)
- [x] Build it: `/develop Pickup coverage by PIN code`
  - [x] Add area mappings and the admin editor (`AC-1`, `AC-6`).
  - [x] Carry verified PIN codes through Location, booking check, and Review (`AC-2`, `AC-3`, `AC-4`).
  - [x] Validate submission, recovery, and edits while preserving dispatch rules (`AC-3`, `AC-4`, `AC-5`, `AC-6`).
- [ ] Verify it: `/check verify Pickup coverage by PIN code`
- [ ] Test it: `/test Pickup coverage by PIN code`

Code in `client/src/dashboards/admin/AreasPanel.jsx`, `client/src/pages/BookPage.jsx`, `server/src/pickup-postal.js`, `server/src/requests.js`, and `server/src/routes/customer.js`.

## Customer dashboard

### 15. Customer dashboard redesign · in-progress

Split the single customer dashboard into an overview with three redirect cards and summary charts, paired with three dedicated sub dashboard pages for better search and organization.

**Done when:** the main customer dashboard displays three cards that redirect to individual pages for Current bookings, Booking history, and Saved trip contacts, alongside a booking status pie or donut chart and a monthly activity bar chart built from existing booking request data. Each of the three sub dashboard pages includes search and filter options so you can organize and find items easily.

- [x] Design it (spec): [0010](../../specs/_root/0010-customer-dashboard-redesign.md)
- [x] Build it: `/develop Customer dashboard redesign`
  - [x] Build the Overview route, navigation shell, account isolation, redirect cards, and interactive status donut and monthly bar charts (`AC-1`, `AC-2`, `AC-3`, `AC-4`, `AC-8`).
  - [x] Build the Current bookings and Booking history subpages with search, filters, checkout handoff, and polling (`AC-1`, `AC-5`, `AC-6`, `AC-8`).
  - [x] Build the Saved trip contacts subpage with search, city filter, sorting, and in place contact editing backed by `updated_at` (`AC-7`, `AC-8`).
- [ ] Verify it: `/check verify Customer dashboard redesign`
- [ ] Test it: `/test Customer dashboard redesign`

Code in `client/src/dashboards/CustomerDashboard.jsx`, `client/src/dashboards/customer/`, `client/src/dashboards/admin.css`, `client/src/auth/AuthContext.jsx`, `client/src/components/booking/useTripContacts.js`, `client/src/pages/DashboardPage.jsx`, `client/src/pages/BookPage.jsx`, `client/src/App.jsx`, `server/src/trip-contacts.js`, `server/src/routes/customer.js`, `server/sql/schema.sql`, and `server/scripts/setup.js`.

### 6. Driver preference · done

Let customers save drivers from their completed Driver Assist trips in the customer dashboard and give those drivers first chance at future bookings.

**Done when** you can save multiple drivers from your booking history and optionally select one or more of them when you book. If you skip the choice or have no favorites, the request follows normal dispatch. Selected favorites get five minutes for trips starting in less than an hour and 30 minutes for trips starting at least an hour away. If all favorite offers are declined or the window expires without acceptance, any eligible driver can accept directly from Open jobs, including your favorites. The first acceptance puts the trip on that driver's schedule. You can review your choices before submitting, and dispatch can see the offer status.

- [x] Design it (spec). [0016](../../specs/_root/0016-driver-preference.md)
- [x] Build it with `/develop Driver preference`
  - [x] Complete the customer journey from saving drivers to optional selection, review, and submission (`AC-1`, `AC-2`).
  - [x] Send favorite offers, enforce the priority window, and show dispatch status (`AC-3`, `AC-5`, `AC-6`).
  - [x] Release trips to Open jobs and verify that only the first eligible driver to accept gets the trip (`AC-4`, `AC-5`, `AC-6`).
- [x] Verify it with `/check verify Driver preference`
  - An isolated app (127.0.0.1:4416) and disposable MySQL database (`oma_verify16` on port 3399) passed 73 runtime checks across all six criteria: saving and removing two drivers from completed trips (other customer and unfinished trips refused), list and singular booking checks with keyed refusals, a pickup now window of five minutes, a scheduled trip 90 minutes away at thirty minutes, waiting and priority protections (hidden from Open jobs, claim and direct accept and manual assign all 409), release by final decline, expiry, and zero eligible recipients with direct acceptance by declining and silent favourites, one winner under concurrent accepts, dispatch views with state and deadline and release time and per driver outcomes, and restart recovery with no restarted window and no duplicate offers. The focused suite passes 11 of 11 and the client suite 94 of 94. Browser clicks were not used; the booking, history, offers, Open jobs, and dispatch paths ran through their APIs against the rebuilt client bundle. Dispatch start was verified by setting the booking to paid and running the sweep. Razorpay capture belongs to spec 0007.
- [x] Test it with `/test Driver preference`
  - Durable coverage: `server/tests/driver-preference.test.mjs` 20/20 on the isolated test MySQL (the original 11 plus AC-1 save rules for inactive and other-service drivers with duplicate and bad-id handling, AC-2 malformed ids, submission revalidation with deduplicated storage, inactive and unserved favourites at booking check, mixed decline and expiry opening the trip with the declined offer staying closed, concurrent priority accepts leaving one winner, a cancellation racing an acceptance never leaving two winners or a live offer, the online payment-start window clock at 61 and 59 minutes, and singular snapshot dispatch with sweep idempotence and the dispatch deadline view). Client coverage in `client/src/pages/BookPage.test.jsx` (multiple favourite selection, switching to On demand and back, unpicking, refresh remount, and Back then forward all keep valid picks), `client/src/components/booking/Review.test.jsx` (review names every pick, id fallback, no row on demand), and `client/src/dashboards/customer/CustomerBookingCard.test.jsx` (history card save flips to saved, consistent saved status across cards for one driver, no save on unfinished trips). Full suites: client 101/101; server 276/277, the one failure being the pre-existing spec 0013 trip contacts guest check, reproduced unchanged on clean HEAD `ec3b156` in a throwaway worktree.

Code in `server/src/favorite-dispatch.js`, `server/src/driver-booking.js`, `server/src/requests.js`, `server/src/routes/customer.js`, `server/src/routes/employee.js`, `server/src/routes/admin.js`, `server/sql/schema.sql`, `server/scripts/setup.js`, `client/src/pages/BookPage.jsx`, `client/src/components/booking/DriverTripFields.jsx`, `client/src/dashboards/employee/OpenJobsPanel.jsx`, and `client/src/dashboards/admin/RequestsPanel.jsx`. Regression coverage in `server/tests/driver-preference.test.mjs` (20 tests: timing boundaries, state transitions, payment start, concurrent acceptance, save and selection edges, and race invariants) plus client tests in `BookPage.test.jsx`, `Review.test.jsx`, and `CustomerBookingCard.test.jsx`. Full server suite 276/277 on the isolated test MySQL; the one failure is the pre-existing spec 0013 trip contacts guest check, also failing on clean HEAD. Client suite 101/101 and the production build pass. Setup migration verified fresh, as an upgrade, and on rerun against an isolated database.

#### Booking update · done

Let you choose a favorite as part of a new Driver Assist booking started from **Book Now** in the main header. You can rate the driver from one to five stars after a completed trip. Giving five stars adds the driver to your booking choices automatically.

**Done when** you can choose Driver Assist and open **Book your favorite driver** during booking. The scrollable popup shows each eligible driver you gave five stars on a completed Driver Assist trip, once per driver. Each driver row shows a circular user profile icon, the number of completed trips, the number of ratings, and the average rating shown out of five stars. You can confirm your choices and see them on Review, or cancel the popup and keep your booking details and any previous selection. If you skip the popup or have no eligible drivers, you can continue with on demand booking.

- [x] Design the [booking update in spec 0016](../../specs/_root/0016-driver-preference.md#booking-picker-for-drivers-you-rated-five-stars).
- [x] Build it with `/develop Driver preference`.
  - [x] Use trip ratings to fill the picker and show the confirmed choices on Review (`Picker-1`, `Picker-2`, `Picker-3`).
  - [x] Check selections when booking and preserve submitted choices during corrections (`Picker-2`, `Picker-3`, `Picker-4`).
  - [x] Show the circular user profile icon beside the driver's completed trip count and rating details in the picker.
- [x] Verify it with `/check verify Driver preference`.
  - Verified live in an isolated app (127.0.0.1:4418) and disposable MySQL database (`oma_verify16b` on port 3399) with synthetic drivers. From the main header **Book now** into Driver Assist and the Location step, the picker opened after sign in and showed only the signed in customer's five star drivers, once each and newest first: Priya Nair (4.5 rating, (2), 3 trips completed) and Mohan Rao (4.7 rating, (3), 7 trips completed), each row with a 52px circular generic user icon, star row, and an accessible `Rated X out of 5` label. A four star only driver, an inactive driver, and another customer's driver were absent, and the other customer saw only their own five star driver. Confirming both showed their names on Location and on Review, and the choices survived Back, refresh, Cancel, and Escape with trip details intact. A forced load failure showed the error with Retry and Cancel, retry recovered the list, Use on demand cleared a selection, and an empty list and signed out booking still continued on demand. Booking check accepted valid list and singular selections and an other rider selection, and refused both forms together, stale, inactive, other customer, and guest selections with the keyed favourite error. Editing Priya Nair's rating down to four removed her and failed check, and restoring five brought both back. Submitting created REQ-00014 with snapshot favourites [9, 8] in priority dispatch with one pending priority offer per driver. Supporting suites: focused client tests 23/23 and the driver preference server suite pass within the full server run (274/277; the three failures sit outside the picker in scale analytics field edits and the known trip contacts guest check). Not exercised live: a long list scroll on a mobile viewport (the list computed style is scrollable), a five star rating from another service, and the browser other rider contact form completion (the other rider rule was proven through booking check).
- [x] Test it with `/test Driver preference`.
  - Durable coverage: `server/tests/driver-preference.test.mjs` 21/21 on the isolated test MySQL (20 existing plus a Picker-2 rating-edit test: one five edited below five still qualifies through another five, both edited below five removes the driver and refuses booking check with the keyed favourite error, a five from another service does not qualify, deactivating the driver removes them, and editing back to five restores eligibility; the added trips are cleaned up so later fixture tests keep their assumptions). Client coverage in `client/src/pages/BookPage.test.jsx` (18/18 in the file, 103/103 full client suite): one existing picker test plus Picker-3 tests for recovery after a failed load (error and Retry shown in the dialog, Retry loads the list, confirming applies the pick, and the typed pickup address survives) and for an empty list (explains itself, Cancel closes, trip details stay, booking continues on demand). Full server suite 275/278 on the isolated MySQL at `127.0.0.1:3399`; the three failures sit outside the picker (two AUD-040 scale analytics admin field edits returning 503 `driver_booking_unconfigured`, and the known spec 0013 trip contacts guest `areaId` check), the same set as the 274/277 live verification run before the new test. Keyboard and Escape behavior was checked live. Long list scrolling on mobile and completion of the other rider contact form in the browser remain unverified.

Closure verification passed in headless Chromium at a 390 px mobile viewport against an isolated app and database. The list held eight eligible drivers, scrolled to its last row, and kept the selected driver through Review. The customer saved another rider using the name, mobile number, and city fields, and Review showed the saved rider and selected driver. The server test for ratings from another service passed. The analytics tests now explicitly use legacy booking settings, and the trip contacts tests check area validation in structured mode and confirm that legacy mode leaves it optional. The affected suites passed 16 of 16, the full server suite passed 278 of 278, and the client suite passed 103 of 103. The production build passed.

## Employee dashboard

### 16. Employee dashboard redesign · in-progress

Apply the customer dashboard split to the driver dashboard: an overview with four redirect cards and summary charts, paired with dedicated sub dashboard pages for New offers, Current jobs, Availability, and Job history, each with search and filters.

**Done when:** the main employee dashboard displays four cards that redirect to individual pages for New offers, Current jobs, Availability, and Job history, alongside an assignment outcome donut chart and a monthly activity bar chart built from existing assignment data. Each job sub dashboard page includes search and filter options so drivers can organize and find items easily.

- [x] Design it (spec): [0011](../../specs/_root/0011-employee-dashboard-redesign.md)
- [x] Build it: employee subpage routing and navigation shell, job card split, overview cards and charts, offers/current/history subpages with search and filters, and the parent owned availability hook (`AC-1` to `AC-8`), with no server changes.
- [x] Verify it: drove the seeded driver account (`employee`) in the browser on 2026-12-09 through the overview banner deep link, donut and month drilldowns, offers search and reset, current and history chips, legacy hash and `/dashboard/driver` redirects, unknown section redirect, availability toggle (restored), and mobile layout.
- [x] Test it: pure helper coverage in `server/tests/employee-dashboard.test.mjs` (`node --test server/tests/employee-dashboard.test.mjs`): outcome mapping, donut and monthly chart aggregation, strict URL parsing, search fields, pre-status chip counts, month options, and hash reconciliation.

Code in `client/src/dashboards/EmployeeDashboard.jsx`, `client/src/dashboards/employee/`, `client/src/dashboards/EmployeeAvailability.jsx`, `client/src/dashboards/employee.css`, `client/src/pages/DashboardPage.jsx`, and `client/src/App.jsx`.

### 17. Employee service eligibility · done

Assign each employee one service type so they receive offers only for that type.

**Done when** each employee has exactly one service type, dispatch can offer jobs only to employees whose type matches the job, and the server refuses any attempt to accept an offer for a different type, including an older offer. For example, a Driver Assist employee can receive and accept Driver Assist jobs, and the server refuses their attempt to accept a Home Help job.

- [x] Design it (spec): [0012](../../specs/_root/0012-employee-service-eligibility.md)
- [x] Build it: `/develop Employee service eligibility`
  - [x] Require one service in employee setup and seed the demo accounts (`AC-1`, `AC-4`).
  - [x] Match the employee service when dispatch offers a job (`AC-2`).
  - [x] Show and accept only matching pending offers (`AC-3`).
- [x] Verify it: `/check verify Employee service eligibility`
  - Verified on isolated MariaDB 11.8 databases and built servers across all four acceptance criteria: Chromium browser flows (`EmployeesPanel` single select and field validation, `Home Help (current)` fallback, pending offer guard, queue return, availability persistence, Driver Assist booking, dispatch, and offer acceptance) plus 49 API/DB checks (`PRIMARY KEY (employee_id)` duplicate rejection, `POST`/`PUT` `serviceIds` validation, Home Help and null-service dispatch `409`, mismatched pending offer exclusion and `409` accept guard, `setup.js` rerun idempotency, and `checkout-demo.js` compatibility). Fixed an `ER_CHECKREAD` (`1020`) snapshot-isolation `500` on concurrent edit-vs-dispatch in [requests.js](../../../server/src/requests.js) and verified 40/40 assign-vs-edit, 15/15 accept-vs-edit, and 15/15 availability-vs-edit race rounds with zero `500`s and zero invariant violations.
- [x] Test it: `/test Employee service eligibility`
  - Durable coverage in `server/tests/employee-service-eligibility.test.mjs` (19 tests; `npm test --workspace server`, needs an isolated MySQL via `OMA_TEST_DB_*`, defaults to `127.0.0.1:3399`): the `employee_id` primary key, single service create and edit validation with the pending offer guard, dispatch matching with mismatched assign refusal, pending offer filtering before the list limit and the accept guard, demo setup seeding with rerun preservation, and deterministic lock order tests plus concurrent edit, assign, and accept race rounds with zero `500`s. The React employee form rendering stays covered by the runtime verification above because the client has no DOM test runner.
- [x] Review it (fresh model): `/check review Employee service eligibility`
  - Reviewed by a fresh model against the builder's: Approve with nits, no blockers or majors, three minors recorded in [2026-12-09-main.md](../../reviews/2026-12-09-main.md).
- [x] Document it: `/document pr` & release note
  - Release note in [employee-service-eligibility.md](../../releases/employee-service-eligibility.md). Database setup in [README.md](../../../README.md) records demo service seeding and the fresh database step. PR title drafted as "Require one service per employee for dispatch and offers".

Code in `client/src/dashboards/admin/EmployeesPanel.jsx`, `server/src/routes/admin.js`, `server/src/routes/employee.js`, `server/src/requests.js`, `server/sql/schema.sql`, and `server/scripts/setup.js`.

## Employee hiring

### 19. Employee job applications · done

Give applicants a way to apply from the employee sign in tab, which currently says Driver. Give admins control over which jobs are open and what each application asks for.

**Done when** the employee tab shows a small “Create an account” link below the sign in form. It opens a separate page that asks you to choose an open job first, then shows that job’s fields and document uploads. A successful submission displays “Your application is waiting.” Admins can add, edit, open, and close jobs, and can add, edit, reorder, or remove fields and upload requests, choose field types and choices, and mark items required or optional. Admins can review submitted answers and privately access their documents. Later form edits preserve what earlier applicants submitted. The editable Driver Assist demo job asks for name, phone, email, driving experience, and a driving licence upload.

- [x] Design it (spec). [0014](../../specs/_root/0014-employee-job-applications.md)
- [x] Build it with `/develop Employee job applications`
  - [x] Add hiring records, the editable demo job, the admin form editor, and the job chooser (`AC-1`, `AC-2`, `AC-3`, `AC-6`).
  - [x] Build contact verification, application submission, review, and private document downloads (`AC-1`, `AC-3`, `AC-4`).
  - [x] Connect approval to account activation, email delivery, and password recovery by mobile or email (`AC-4`, `AC-5`).
  - [x] Apply the hiring data retention rules and document backup expiry and restore handling (`AC-7`).
- [x] Verify it with `/check verify Employee job applications`
- [x] Test it with `/test Employee job applications`

Code in `shared/hiring.mjs`, `server/sql/schema.sql`, `server/scripts/setup.js`, `server/scripts/retention-sweep.js`, `server/scripts/release-check.js`, `server/src/hiring.js`, `server/src/retention.js`, `server/src/notifications.js`, `server/src/middleware.js`, `server/src/routes/hiring.js`, `server/src/routes/adminHiring.js`, `server/src/routes/auth.js`, `server/src/app.js`, `client/src/pages/LoginPage.jsx`, `client/src/pages/ApplyPage.jsx`, `client/src/dashboards/admin/HiringPanel.jsx`, `client/src/dashboards/AdminDashboard.jsx`, and `docs/operations/runbook.md`.

### 20. Simplify Driver sign in · done

Let drivers sign in without first choosing which kind of account detail to enter.

**Done when** the Driver tab has one **Email or mobile number** field and a separate **Password** field. Each login contact identifies one Driver account, driver names can repeat, admins can set login contacts, and local demo drivers can sign in with their seeded mobile numbers.

- [x] Design it (spec). [0015](../../specs/_root/0015-simplify-driver-sign-in.md)
- [x] Build it with `/develop Simplify Driver sign in`
  - [x] Let drivers sign in with email or mobile and cover role boundaries and existing API callers (`AC-1`, `AC-2`, `AC-3`, `AC-6`).
  - [x] Let admins set login contacts for new and existing drivers (`AC-2`, `AC-5`).
  - [x] Update local demo accounts and form defaults, then run both test suites (`AC-4`, `AC-6`).
  - New suite [driver-sign-in.test.mjs](../../../server/tests/driver-sign-in.test.mjs) passes 18/18 (sign in shapes, role boundaries, provisioning, demo rerun). Full server suite 255/256 and client suite 94/94; the one server failure (trip contacts guest area check) also fails on clean HEAD. Production build passes. Local demo setup filled `9000011111`/`9000022222`/`9000033333` on the development database with passwords preserved.
- [x] Verify it with `/check verify Simplify Driver sign in`
  - Verified against an isolated app (127.0.0.1:4415, demo prefill build) and fresh test database on the 3399 MySQL: browser Driver tab (one Email or mobile number field, no method choice, 9000011111 prefill, sign in to the driver dashboard), Customer and Admin tab labels unchanged, booking popup reached through the planner with its customer form unchanged, recovery channel choice intact, and admin Drivers create (duplicate contact field error, then valid create) and edit (new login email signs in, old one does not). Direct API checks covered email and mobile formats, username and display name rejection, cross role generic 401s, the deactivated driver 403, explicit sign in shapes, admin provisioning rollbacks, profile editing, end to end password recovery through the local outbox, fresh demo sign ins, and setup rerun preservation with the held number conflict reported. Suites: driver-sign-in 18/18, client 94/94, full server 255/256 with the known trip contacts guest failure kept distinct.
- [x] Test it with `/test Simplify Driver sign in`
  - Added the simultaneous duplicate login contact race to [driver-sign-in.test.mjs](../../../server/tests/driver-sign-in.test.mjs) (one 201, one 400 `loginMobile` field error, exactly one persisted account carrying the winner's services, winner signs in untyped) and required-field assertions to the client login test. Driver sign-in suite 19/19 and client suite 94/94 pass; full server suite 256/257, with the one failure being the pre-existing spec 0013 trip contacts guest check that also fails on clean HEAD.

Code in `client/src/pages/LoginPage.jsx`, `client/src/auth/demoAccounts.js`, `client/src/i18n.js`, `client/src/dashboards/admin/EmployeesPanel.jsx`, `server/src/routes/auth.js`, `server/src/routes/admin.js`, `server/scripts/setup.js`, and `server/tests/driver-sign-in.test.mjs`.

## Earlier work

Use the tested pieces that fit the next release. Review the earlier rollout requirements for distance rates and map pickup against the new booking brief before taking them up again.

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

## Decisions for the earlier specs

Define what counts as Mini Outstation or Outstation, which trip choices affect pricing or coverage, and what pickup now promises about timing. Decide how configuration changes affect drafts already in progress.

## Legend

`existing` is available in the current app. `planned` is queued for design and build. The first unticked box is the suggested next step for each feature.
