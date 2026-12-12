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
| 15 | Customer dashboard redesign | Customer dashboard | in-progress |
| 16 | Employee dashboard redesign | Employee dashboard | in-progress |
| 17 | Employee service eligibility | Employee dashboard | done |
| 3 | Driver Assist booking settings | Earlier work | in-progress |
| 4 | Trip choices and rider details | Earlier work | in-progress |
| 5 | Map pickup | Earlier work | in-progress |
| 6 | Driver preference | Earlier work | planned |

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

## Earlier work

Use the tested pieces that fit the next release. Review the earlier rollout requirements for distance rates, map pickup, and favorite drivers against the new booking brief before taking them up again.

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

## Decisions for the earlier specs

Define what counts as Mini Outstation or Outstation, which trip choices affect pricing or coverage, and what pickup now promises about timing. Decide how customers get favorites, what dispatch does when a favorite is unavailable, and how configuration changes affect drafts already in progress.

## Legend

`existing` is available in the current app. `planned` is queued for design and build. The first unticked box is the suggested next step for each feature.
