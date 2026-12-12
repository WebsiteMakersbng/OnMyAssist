# OnMyAssist — Three-Dashboard Improvement Audit

**Date:** 2026-12-10 · **Method:** six parallel sub-agents audited the codebase by lens
(user dashboard, employee/driver dashboard, admin dashboard, design/UX/accessibility,
security/reliability/edge cases, missing features), then a synthesis pass deduplicated
and prioritized their findings. Every finding cites `file:line` evidence inspected in
the working tree. No files were changed by the audit itself.

**Product as found:** Hyderabad vetted-driver service. Driver Assist is the only live
bookable service (protection and home help are advertised but paused). React/Vite site
with customer, driver (employee), and admin dashboards; Express/MySQL server; manual
dispatch; Razorpay test-mode online payment plus offline payment; admin-recorded
driver payouts; contact-enquiry intake.

## How to use this document

- Work top-down: P0 → P1 → P2 → P3. Fix order with dependencies is in §9.
- IDs (`AUD-001` … `AUD-075`) are stable. Reference them in commits, tickets, and specs.
- Each finding: **severity · evidence · impact · recommended fix · effort**.
- Effort: **S** = small (hours–1 day), **M** = medium (days), **L** = large (week+ or multi-part).
- Severity: **P0** = takeover / money-loss / core loop broken · **P1** = major gap in a
  daily journey · **P2** = important improvement · **P3** = polish / hygiene.

## Counts

| Severity | Count | IDs |
| --- | --- | --- |
| P0 | 3 | AUD-001, AUD-002, AUD-004 |
| P1 | 20 | AUD-003, AUD-005–AUD-023 |
| P2 | 41 | AUD-024–AUD-064 |
| P3 | 11 | AUD-065–AUD-075 |
| **Total** | **75** | |

| Area (§) | Count |
| --- | --- |
| §2 User (customer) dashboard | 10 |
| §3 Employee (driver) dashboard | 15 |
| §4 Admin dashboard | 13 |
| §5 Cross-cutting design / UX / accessibility | 18 |
| §6 Security, reliability, edge cases | 12 |
| §7 Missing features and product gaps | 7 |

## 1. Executive summary

The dispatch and payment state machines are rigorous — assign guards (server/src/routes/admin.js:226-273),
signed and revalidated payments (server/src/routes/payments.js:43-54,
server/src/driver-payment-state.js:112-263), server-side pricing with idempotent
submission (server/src/routes/customer.js:108-128), owner-scoped authorization with no
IDOR found, and parameterized SQL throughout. **Keep all of that.**

Around that core, the product is still demo-shaped:

- Seeded demo passwords ship and are prefilled on the login form (AUD-001, P0).
- Login has no throttling, so guessing is unbounded (AUD-002, P0).
- There are no out-of-app notifications: offers, assignments, and payment deadlines
  are invisible when the tab is closed (AUD-004, P0).
- A driver payout can be recorded for a job the customer never paid for (AUD-005, P1).
- Contact enquiries fall into a write-only database table nobody can read (AUD-014, P1).
- Customers and drivers have almost no self-service: no cancel/edit booking, no
  password reset, no earnings view, no profile editing (AUD-006/007/009/010).

### Top 5 risks

1. **AUD-001 + AUD-002** — credential takeover (`admin123` ships seeded; no login limit).
2. **AUD-004** — missed offers and payment deadlines with the tab closed.
3. **AUD-005** — payout recorded against an unpaid booking (ledger integrity).
4. **AUD-014** — marketing leads silently lost.
5. **AUD-003 + AUD-018** — fragile in-memory sessions and unbounded list loads/polling.

### Quick wins (S effort, high value)

- AUD-008 — add Sign up to `/login`.
- AUD-022 — per-field errors on LoginPage (pattern already exists in LoginDialog).
- AUD-023 — `role="status"` on admin loading states.
- AUD-029 — preserve `returnTo` through login; show "session ended" notice.
- AUD-030 — "Start over" for a stale booking draft.
- AUD-062 — shared EmptyState with a call to action for admin panels.
- AUD-065 — show the full min–max range in the quantity hint.

### Strengths to preserve (auditor-verified)

- Booking wizard: URL steps, server check before advancing, focus moved to the first
  invalid field (client/src/pages/BookPage.jsx:518-556).
- Saved trip contacts lifecycle (client/src/dashboards/customer/ContactsPanel.jsx:141-267).
- Stale-while-revalidate dashboards: last good data stays visible with a retry banner.
- Charts with screen-reader paths: legend links, `aria-live` tooltips, focusable month links.
- `prefers-reduced-motion` respected globally; skip link and focus-visible primitives exist.
- Privacy minimization: driver phone hidden from customers until acceptance; rider
  contact stripped for drivers until a job is active.
- No SQL injection, no IDOR found in inspected routes; scrypt hashing with timing-safe compare.

## 2. User (customer) dashboard

### AUD-006 [P1] No cancel, edit, or reschedule for a sent booking — Effort M

- **Evidence:** client/src/dashboards/customer/CustomerBookingCard.jsx:43-71 renders only
  payment actions; server/src/routes/customer.js has no cancel (admin-only,
  server/src/routes/admin.js:283-324).
- **Impact:** a wrong pickup time/address can only be fixed by calling the office; a
  paid customer cannot trigger the refund flow themselves.
- **Fix:** Cancel with reason + refund copy (paid → refund-due), Edit allowed before
  assignment, clear cut-off rules per state.

### AUD-008 [P1] Sign-up exists only inside the booking gate; booking is gated before price — Effort S/M

- **Evidence:** client/src/pages/LoginPage.jsx:94-188 has no Sign up control;
  client/src/components/LoginDialog.jsx:213-217 has sign-up only in entry mode;
  client/src/pages/BookPage.jsx:1014,1033-1040 gates the whole form before any price.
- **Impact:** first-time visitors tapping "Sign in" dead-end, and users must create an
  account before checking fields or total — a classic abandon point.
- **Fix:** Sign up tab on `/login`; let signed-out users explore all steps and estimate,
  gate only at Review → Send.

### AUD-024 [P2] No "Book again" from history — Effort M/S

- **Evidence:** client/src/dashboards/customer/CustomerBookingCard.jsx:15-92 and
  HistoryBookingsPanel.jsx:145-149 show a snapshot but no rebook action.
- **Fix:** "Book again" seeds a fresh draft from the snapshot (revalidated; no payment/status copied).

### AUD-025 [P2] Tracking is a status label only — Effort M

- **Evidence:** client/src/dashboards/customer/customerUtils.js:26-33 maps statuses to
  labels; server/src/routes/customer.js:13-17 hides the driver until acceptance;
  client/src/components/booking/DriverTripFields.jsx:163 promises a pickup estimate that
  is never shown.
- **Fix:** timeline with "what happens next", expected coordinator response window, and
  a Call coordinator action on every active card.

### AUD-027 [P2] Offline price is a subtotal; the real total comes later by phone — Effort M

- **Evidence:** client/src/components/booking/Review.jsx:149-157 ("Hourly subtotal");
  DriverTripFields.jsx:167-179 lists per-km rates with no trip estimate.
- **Fix:** show an estimated range, or state plainly "distance billed on actuals" and
  multiply the per-km rate by an entered approximate distance.

### AUD-028 [P2] No pay instructions, receipt, or invoice — Effort M/S

- **Evidence:** client/src/dashboards/PaymentStatus.jsx:4-12,18-27 reduces offline_due
  to "Payment due after the trip"; CustomerBookingCard.jsx:36-39 shows an amount only.
- **Fix:** Amount-due panel (amount, accepted methods, paid date) and a downloadable invoice/receipt.

### AUD-029 [P2] Deep links lost across sign-in; session expiry is silent — Effort S

- **Evidence:** client/src/pages/DashboardPage.jsx:30-32 drops section/search/hash on
  redirect; LoginPage.jsx:47-49 lands signed-in users on the dashboard root;
  AuthContext.jsx:31-36 and CustomerDashboard.jsx:59-63 clear the session with no notice.
- **Fix:** preserve a same-origin `returnTo` through login; show a "Your session ended" notice.

### AUD-030 [P2] No "Start over" escape from a stale booking draft — Effort S

- **Evidence:** client/src/components/booking/steps.js:62-67 stores the draft;
  BookPage.jsx:230-236 auto-restores it per account; clearDraft runs only after a
  successful booking (BookPage.jsx:986-993).
- **Fix:** quiet, confirmed "Start over" action; keep auto-restore.

### AUD-031 [P2] Sign-up verifies nothing; weak mobile validation — Effort M

- **Evidence:** server/src/routes/auth.js:126-167 creates the account with no OTP/email
  verification; shared/account.mjs:37-38 accepts any 7+ digit mobile.
- **Impact:** a typo'd mobile becomes the load-bearing booking contact, unreachable,
  with no recovery path (see AUD-007).
- **Fix:** OTP activation; validate a 10-digit Indian mobile.

### AUD-065 [P3] Quantity hint shows the minimum but not the maximum — Effort S

- **Evidence:** client/src/pages/BookPage.jsx:850-851 sets min/max; :867 renders only
  "Minimum …". **Fix:** show the full range (e.g. "2 to 24 hours").

## 3. Employee (driver) dashboard

### AUD-009 [P1] Drivers cannot see earnings or payout status — Effort M/S

- **Evidence:** server/src/routes/payouts.js:7 is admin-only; the only payout UI is
  admin PayoutsPanel.jsx:44-80; JobCards.jsx:42-44 shows only the customer price.
- **Impact:** drivers complete jobs blind to take-home pay and must phone the office to
  reconcile pay.
- **Fix:** `GET /employee/payouts` scoped to the driver (own rows + pending-to-pay),
  plus an Earnings section with monthly totals.

### AUD-010 [P1] No driver onboarding, verification, or profile self-service — Effort L/M

- **Evidence:** server/src/routes/auth.js:126-151 registration hardcodes role customer;
  drivers are created only by admin (EmployeesPanel.jsx:41-65); auth.js:16-24 returns
  phone only for customers; schema.sql `users` has no licence/document/verification columns.
- **Fix:** admin invite with forced password change on first login; driver-editable
  profile; verification fields (licence, documents, status).

### AUD-011 [P1] Availability is a single online/offline boolean — Effort L

- **Evidence:** schema `employee_services` has only `is_online`; EmployeeAvailability.jsx:28-50
  is one toggle per service; server/src/routes/employee.js:26-56 checks active/service only.
- **Impact:** no working hours, days off, breaks, or coverage areas; a driver can go
  offline mid-queue with no guardrail.
- **Fix:** availability windows (weekday, start/end, areas) evaluated at dispatch; block
  or warn on going offline with pending/active jobs.

### AUD-012 [P1] No way to message the customer or booker — Effort M

- **Evidence:** JobCards.jsx:150-168 offers a rider `tel:` link only on active jobs;
  server/src/requests.js:71,143 never exposes the booker phone; OfferCard (:107-143) has
  no contact action at all.
- **Fix:** booker phone or masked relay on active jobs; SMS/WhatsApp templates
  ("on my way", "arrived", "delayed"); per-job "Ask dispatch".

### AUD-013 [P1] Job execution has only Start and Complete — Effort M

- **Evidence:** server/src/routes/employee.js:132-150 implements only start/complete;
  the status enum has no arrived/stranded states; JobCards.jsx:182-190 renders only those two.
- **Fix:** Arrived, Report issue (no-show, breakdown, wrong address, unsafe),
  Request cancel — all written to an assignment audit trail.

### AUD-043 [P2] Drivers cannot record cash/UPI collected on offline jobs — Effort M

- **Evidence:** PaymentStatus.jsx:14-27 is read-only; employee complete
  (employee.js:142-150) only flips status; offline closure lives in admin code.
- **Fix:** on Complete for offline jobs, prompt amount + method and record atomically.

### AUD-046 [P2] Work discovery is dispatch-push only — Effort L

- **Evidence:** no browse/claim endpoint exists; offers originate only from admin
  assignment (planned in docs/scope/_root/scope.md:294-300).
- **Fix:** open-request queue filtered by service + area when broadcast mode is on.

### AUD-047 [P2] History silently truncated at 100 rows / 30 days — Effort M

- **Evidence:** server/src/requests.js:127,132; client/src/dashboards/employee/employeeUtils.js:98-126
  derives charts only from loaded groups.
- **Fix:** cursor pagination + server-side lifetime summary; label the window in the UI until then.

### AUD-049 [P2] Offers are accepted blind and not sorted by pickup time — Effort M

- **Evidence:** server/src/requests.js:145 strips contact for pending offers;
  ordering is by `assigned_at` (requests.js:132), not the scheduled pickup;
  TripSummary.jsx:10-16 shows the schedule only if present.
- **Fix:** Today/Upcoming grouping sorted by pickup; show area/locality and approximate
  distance pre-acceptance without exposing phone numbers.

### AUD-050 [P2] Desktop layout reused on mobile; polling never pauses — Effort M

- **Evidence:** employee.css:100-169 only collapses grids; DashboardLayout.jsx:47-71
  sidebar collapses to a Menu button with no bottom nav; EmployeeDashboard.jsx:103 polls
  every 10s even when the tab is hidden.
- **Fix:** mobile bottom tab bar with offer badge, pause polling when hidden, 48px primary actions.

### AUD-052 [P2] Completion needs no proof and can happen before pickup — Effort M/S

- **Evidence:** server/src/routes/employee.js:142-150 checks only assignment/request
  status, never the trip schedule (server/src/driver-trip.js:63-69); admin can also
  complete (admin.js:298-316); no OTP/photo/geo proof anywhere.
- **Fix:** time gate (no start/complete before the window) + OTP or photo/geo proof,
  `started_at`/`completed_at` timestamps, customer dispute window.

### AUD-066 [P3] Overview charts count jobs, not pay — Effort M

- **Evidence:** employeeUtils.js:113-199 counts assignments only. **Fix:** after AUD-009,
  add gross booked, payout paid, and payout pending.

### AUD-067 [P3] First-run dead ends for incompletely set up drivers — Effort S

- **Evidence:** EmployeeAvailability.jsx:26 and EmployeeOverview.jsx:165-172 state a
  problem with no contact action.
- **Fix:** office contact action in empty states + a short onboarding checklist until
  the first accepted job.

### AUD-068 [P3] Decline/complete accessibility friction — Effort S

- **Evidence:** JobCards.jsx:82-88 decline textarea auto-focuses with no `maxLength`
  (server truncates at 255, employee.js:118); confirm at :174-181 moves no focus and
  announces nothing.
- **Fix:** character counter, focus management, `role="status"` confirmation.

### AUD-075 [P3] No installable driver experience (PWA) — Effort M

- **Evidence:** client/public has no manifest/service worker; alerts need an open tab
  (EmployeeDashboard.jsx:103). **Fix:** PWA manifest + worker + push, together with AUD-004.

## 4. Admin dashboard

### AUD-014 [P1] Contact enquiries are a write-only black hole — Effort M/S

- **Evidence:** server/src/routes/enquiries.js:27 exposes POST only; the status enum is
  never updated; no Enquiries section (admin/sections.js:2, AdminDashboard.jsx:14), while
  ContactPage.jsx:85 promises a reply within the working day.
- **Fix:** admin Enquiries section — list/detail/search, status transitions
  (new/contacted/closed), acknowledgement to the submitter.

### AUD-015 [P1] No customer management — Effort M

- **Evidence:** server/src/routes/admin.js has employee CRUD (:392-482) but no customer route.
- **Fix:** Customers section — search, booking history, contact details, activate/suspend.

### AUD-016 [P1] No refund / payment-exception queue — Effort M

- **Evidence:** RequestsPanel.jsx:129 shows exceptions only inside expanded rows;
  filters (:253-260) never filter by payment status; AdminOverview.jsx:41 counts
  awaiting-payment only within status "new".
- **Fix:** Finance section filtering by payment status and exception code, with totals
  due and inline verify/collect/refund actions.

### AUD-017 [P1] No revenue analytics or export — Effort L/M

- **Evidence:** AdminOverview.jsx:35-49 shows counts only; server/src/routes/admin.js:165-170
  supports only a status filter; no export exists anywhere.
- **Fix:** aggregate endpoints (revenue collected vs due, completions, declines, average
  assignment latency) with date ranges, charts, and CSV export.

### AUD-018 [P1] Unbounded list loads and full polling — Effort L/M

- **Evidence:** admin.js:169-170 loads with `limit: null`; useRequestMonitor.js:67-71
  refetches everything every 10s; RequestsPanel.jsx:307-312 renders all rows; the same
  pattern in customer.js:99-106 and payouts.js:9-18.
- **Fix:** cursor pagination, server-side filters, delta polling or SSE; cap rendered rows.

### AUD-019 [P1] No visible audit trail — Effort M

- **Evidence:** `assigned_by` (admin.js:266) and `recorded_by` (payouts.js:27) are stored
  but never selected or shown (requests.js:36-76, panels); status/employee/service
  mutations write no actor trail.
- **Fix:** surface actor names now; add an append-only audit table written by every admin
  mutation, with a viewer page.

### AUD-037 [P2] Payouts are irreversible and commission-blind — Effort M

- **Evidence:** payouts.js:22,27-34 is insert-only (any amount, duplicate → 409, no
  method/reference); GET (:9-18) is unpaged; no `recorded_by` shown; no commission concept.
- **Fix:** void/edit with reason, method + reference fields, per-employee totals, and an
  explicit commission rule (owner decision, §10).

### AUD-038 [P2] One all-powerful admin role — Effort L

- **Evidence:** server/src/middleware.js:20-25 checks a single role string;
  admin.js:15 gates pricing, refunds, and deletions identically.
- **Fix:** dispatch / finance / read-only sub-roles enforced server-side and reflected in nav.

### AUD-039 [P2] No SLA signal; offers never expire — Effort S/M

- **Evidence:** RequestsPanel.jsx:118 shows no elapsed wait; schema assignments have no
  expiry; employee.js:124-128 leaves silence stranded forever.
- **Fix:** wait-time badges + sort by age, configurable SLA highlight, offer TTL with
  automatic return to the queue (owner decision on TTL value, §10).

### AUD-040 [P2] Admin cannot correct a booking — Effort L

- **Evidence:** admin.js:283-324 allows only status changes; no safe-field edit, no
  internal notes field (employee.js:118-121 writes decline notes only).
- **Fix:** safe-field edit re-validated via `checkBooking`, plus an internal notes thread.

### AUD-041 [P2] Deleting an area silently erases history links — Effort S

- **Evidence:** admin.js:519-523 NULLs `area_id` on users and requests;
  AreasPanel.jsx:36 confirm hides affected-request counts.
- **Fix:** block deletion (or require reassignment) when referenced; show affected counts.

### AUD-042 [P2] No dispute / escalation workflow — Effort M

- **Evidence:** RequestsPanel.jsx:135-176 offers assign/complete/cancel only;
  schema.sql:127 has no issue state.
- **Fix:** issue flags with reason categories, an open-issues queue, resolution notes.

### AUD-071 [P3] Service catalog is frozen (deliberate today) — Effort L

- **Evidence:** admin.js:51 lists only the Driver Assist slug; no create endpoint;
  ServicesPanel.jsx:7-15 uses presets and free-text timing. Recorded as deliberate
  (scope item 7) — revisit when a second service launches: create-service + enums.

## 5. Cross-cutting design, UX, accessibility

### AUD-022 [P1] LoginPage errors are not tied to their fields — Effort S

- **Evidence:** LoginPage.jsx:89 keeps only the first error; inputs (:132-153) have no
  `aria-invalid`/`aria-describedby`, unlike LoginDialog.jsx:186-208 and ContactPage.jsx:124-198.
- **Fix:** mirror the LoginDialog pattern; focus the first invalid field after a failure.

### AUD-023 [P1] Admin loading states are invisible to assistive tech — Effort S

- **Evidence:** AreasPanel.jsx:56, EmployeesPanel.jsx:294, RequestsPanel.jsx:303,
  ServicesPanel.jsx:457 render a bare note; PayoutsPanel.jsx:51 correctly uses `role="status"`.
- **Fix:** one shared LoadingState/skeleton component for every panel.

### AUD-026 [P2] No in-context help or support path — Effort S/M

- **Evidence:** DashboardLayout.jsx:63-70 footer has only View website/Sign out;
  ContactPage.jsx:7-16,184-199 starts empty with no booking reference;
  CustomerDashboard.jsx:305-323 has no Help section.
- **Fix:** per-booking/per-job "Get help" prefilled with the reference; office
  phone/WhatsApp in the sidebar footer.

### AUD-048 [P2] One global busy flag freezes every action — Effort S

- **Evidence:** EmployeeDashboard.jsx:215 + JobCards `disabled={busy}` on all cards;
  RequestsPanel.jsx:192,211,230 the same for the whole queue.
- **Fix:** busy scoped per item id, with `aria-busy` on the acted row/card only.

### AUD-054 [P2] No dark mode — Effort L

- **Evidence:** styles.css:6-71 defines light tokens only; no `prefers-color-scheme`
  anywhere; index.html pins a light theme-color.
- **Fix:** dark token overrides + persisted toggle in DashboardLayout (needs product
  evidence it is wanted — owner decision, §10).

### AUD-055 [P2] Dashboard palette bypasses the token system — Effort M

- **Evidence:** admin.css:1007-1035,1419-1527 hardcodes status/bento/pill colors
  (duplicated again as chart gradient stops) instead of styles.css:6-37 tokens.
- **Fix:** `--status-*` tokens in `:root`, referenced by admin.css and charts.

### AUD-056 [P2] Chart components duplicated per persona — Effort M

- **Evidence:** customer OverviewCharts.jsx (530 lines) vs employee OverviewCharts.jsx
  (537 lines) — same geometry, skeleton, legend, and tooltip logic.
- **Fix:** extract shared Donut/MonthlyBars components; keep only data builders per persona.

### AUD-057 [P2] Clicking a donut slice silently navigates away — Effort S

- **Evidence:** customer OverviewCharts.jsx:147-153,189-191 puts navigate-on-click inside
  an `aria-hidden` svg (mirrored for employees).
- **Fix:** click pins the tooltip; navigation stays on legend links.

### AUD-058 [P2] Touch targets below 44px — Effort S

- **Evidence:** styles.css:2567-2570 `.icon-btn` 36px; :391-392 `.btn--small` 40px;
  admin.css:308 panel link 34px.
- **Fix:** 44px minimum hit areas globally.

### AUD-059 [P2] Breakpoint sprawl — Effort M

- **Evidence:** 20+ distinct media values from 360–1250px (admin.css:494/504/559,
  employee.css:139-149, one rem outlier at styles.css:1322).
- **Fix:** document a 3–4 step rem-based breakpoint scale; consolidate queries to it.

### AUD-060 [P2] Heading and label drift between dashboards — Effort M

- **Evidence:** DashboardLayout.jsx:32/75 customer gets a light heading while admin
  (admin.css:139-156) and employee (employee.css:106-108 hack) keep a dark panel;
  labels differ — Bookings / Driver workspace / Operations.
- **Fix:** one heading treatment (persona accent color only); align workspace names to tasks.

### AUD-061 [P2] No localization; en-IN formatting is hardcoded — Effort L

- **Evidence:** index.html `lang="en"`; api.js:40 and DashboardLayout.jsx:6-8 force
  en-IN/Asia/Kolkata; no i18n library in client/package.json.
- **Fix:** lightweight i18n, `navigator.language` with en-IN default, starting with
  navigation/login/status strings (owner decision on Telugu/Hindi need, §10).

### AUD-062 [P2] Admin empty states are bare text — Effort S

- **Evidence:** AreasPanel.jsx:78, AdminOverview.jsx:103 — contrast customer
  OverviewCharts.jsx:125-130 which includes a CTA.
- **Fix:** shared EmptyState (title, guidance, primary action); filtered-empty gets
  a "Clear filters" action.

### AUD-063 [P2] Text-input focus ring is faint — Effort S

- **Evidence:** styles.css:2121-2128 removes the outline, leaving a 0.18-alpha shadow,
  overriding the global ring at :147-150.
- **Fix:** 2px solid outline (or shadow meeting 3:1) on `:focus-visible` for fields.

### AUD-064 [P2] Amber text fails contrast — Effort S

- **Evidence:** styles.css:19 `--amber #c9a651` = 2.32:1 on white, used as text at :927;
  the darker `#88651c` used at :264 = 5.35:1.
- **Fix:** `--amber-text` token for any small text; reserve `--amber` for fills/borders.

### AUD-069 [P3] Toasts drop events; success feedback is admin-only — Effort S/M

- **Evidence:** useRequestMonitor.js:103 exposes only `toasts[0]`; AdminDashboard.jsx:65
  drains one per 6s; EmployeeDashboard.jsx:113-135 confirms nothing after accept/decline.
- **Fix:** stacked shared toasts + a declined-needs-reassignment count.

### AUD-070 [P3] Admin focus styling needs verification — Effort S

- **Evidence:** auditors disagreed — no `:focus-visible` found in admin.css vs the global
  ring cited from styles.css:147-150; AssignDialog.jsx:90-105 relies on native behavior.
- **Fix:** one instrumented keyboard pass; add the ring wherever it is missing.

### AUD-074 [P3] "Driver" vs "Employee" wording conflict — Effort S

- **Evidence:** LoginPage.jsx:10-12 "Employee" vs EmployeeDashboard.jsx:255 "Driver";
  App.jsx:25 and AdminDashboard.jsx:17-18 mixed.
- **Fix:** standardize copy on "Driver" (keep the `/employee` route for compatibility).

## 6. Security, reliability, edge cases

### AUD-001 [P0] Seeded demo credentials ship and are prefilled — Effort M

- **Evidence:** server/scripts/setup.js:154-158,263-276,290-293,326-343 seeds
  `admin123`/`customer123`/`employee123` with no `NODE_ENV` gate;
  client/src/auth/demoAccounts.js:2-6 + LoginPage.jsx:22 prefill them.
- **Fix:** gate seeding behind `DEMO_SEED=true` (unsettable in production), generate a
  one-time admin password at setup, de-prefill forms, force rotation on first login.
  *Severity assumes production use; if this stays demo-only, downgrade after confirming
  what is actually deployed (§10).*

### AUD-002 [P0] Login/register have no throttling or lockout — Effort M

- **Evidence:** server/src/routes/auth.js:80-167 mounts no limiter (payments/pickup are
  limited, app.js:41,50); password length unbounded at auth.js:85 (64kb body,
  app.js:42); employee minimum 6 chars (admin.js:373) vs 8 for customers
  (shared/account.mjs:5-6).
- **Fix:** per-IP + per-identifier limits with backoff, cap password at 64, minimum 8
  everywhere, reject common/breached passwords.

### AUD-003 [P1] Fragile, unrevoked sessions; tokens in localStorage; CSP off — Effort L/M

- **Evidence:** server/src/auth.js:8,25-40 in-memory Map (24h, unbounded, lost on
  restart); admin.js:441,465-468 changes a password without purging sessions;
  middleware.js:9-17 has no credential version; AuthContext.jsx:32/api.js:7 keep the
  bearer token in localStorage; app.js:29 disables CSP while razorpayCheckout.js:11
  loads the Razorpay CDN script.
- **Fix:** DB/Redis-backed or signed sessions with a `session_version` incremented on
  every password change (purge all sessions then); httpOnly cookies for browsers;
  CSP allowing only the Razorpay origins actually needed.

### AUD-005 [P1] Payout can be recorded for unpaid jobs, in any amount — Effort S

- **Evidence:** payouts.js:20-31 requires only `status='completed'` (:27-29) — never
  `payment_status='paid'`, never a cap against the booking price.
- **Fix:** require paid/collected before payout; cap at booking price unless a stored
  override with reason + reference.

### AUD-032 [P2] Account enumeration and login timing leak — Effort S

- **Evidence:** auth.js:105 skips password verification on unknown identifiers
  (timing oracle); :113-117 names the real role in a 403; :131-158 confirms existing accounts.
- **Fix:** dummy-hash verification on miss; one generic credential error; generic
  register response when the identifier exists.

### AUD-033 [P2] Health endpoint reports OK while the database is down — Effort S

- **Evidence:** app.js:46-48 returns `{status:'ok'}` unconditionally; index.js:13-19
  keeps listening when MySQL fails; logging is morgan/console only (app.js:44,93-96).
- **Fix:** readiness check that pings the DB and returns 503; structured, searchable logs.

### AUD-034 [P2] Public endpoints are unthrottled — Effort S

- **Evidence:** enquiries.js:27-54 inserts every POST; public.js:42-68 runs full booking
  checks unauthenticated; only payments/pickup have limiters.
- **Fix:** limiters (e.g. enquiries 5/min, booking-check 30/min) + a honeypot field.

### AUD-035 [P2] Personal data retained indefinitely, no deletion path — Effort L

- **Evidence:** enquiries.js:35-45 has no delete/retention; trip-contacts.js:157-178
  snapshots are never touched; auth.js has no account deletion.
- **Fix:** retention windows (purge/anonymise), account deletion/anonymisation endpoint.
  Periods need an owner/legal decision (§10).

### AUD-036 [P2] Real-looking DB password committed in the example env — Effort S

- **Evidence:** server/.env.example:7 `oma-local-7K2p9X` (tracked in git);
  config.js:3-9,23 allows an empty DB password silently.
- **Fix:** blank the example, require `DB_PASSWORD` in production (fail fast), rotate
  the published value.

### AUD-053 [P2] No client tests; server tests need a disposable MySQL — Effort M

- **Evidence:** client/package.json scripts are dev/build/preview only (no Vitest/
  Playwright); the 11 server suites require `OMA_TEST_DB_*` on 127.0.0.1:3399.
- **Fix:** Vitest + Testing Library for client logic/pages; Playwright smoke for
  login → book → assign → accept. Also provision the test MySQL so the existing
  server suite can actually run in CI.

### AUD-072 [P3] Job-end personal-data exposure — Effort S

- **Evidence:** requests.js:121-157 keeps declined/cancelled trip addresses visible for
  30 days (contact stripped at :143-146); customer.js:13-17 exposes the driver phone forever.
- **Fix:** strip address from declined history; drop driver phone after completion.

### AUD-073 [P3] Generic 500 handler logs full errors (incl. SQL values) — Effort S

- **Evidence:** app.js:91-98 falls through to `console.error(error)` (:96); mysql2
  errors carry SQL text and bound values.
- **Fix:** log error code/name + route class only, on every path; scrub DB errors.

## 7. Missing features and product gaps

### AUD-004 [P0] No out-of-app notifications — the core loop needs an open tab — Effort M/L

- **Evidence:** no mail/push/WebSocket/worker dependency exists; EmployeeDashboard.jsx:20-39,74,103
  beeps (autoplay-blocked) and polls every 10s in-tab only; CustomerDashboard.jsx:126-128
  polls every 15s; useRequestMonitor.js:69 polls admin in-page; enquiries.js:27-49 only
  inserts, despite ContactPage.jsx:85 promising a reply.
- **Impact:** a driver who closes the tab misses offers; customers learn of assignment,
  completion, or payment deadlines only by reopening the dashboard; dispatch phones everyone.
- **Fix:** transactional SMS/WhatsApp + email on booking created, offer sent/accepted/
  declined, assigned, completed, cancelled, payment pending/deadline, refund, enquiry
  received — with per-user preferences. Push (AUD-075) as a secondary channel.

### AUD-007 [P1] No account self-service — Effort M

- **Evidence:** server/src/routes/auth.js exposes only login/register/me/logout;
  DashboardLayout.jsx:63-70 has no profile/settings; requests.js:304-309 re-asks for the
  phone on every booking when the account phone is unusable; employee edits are admin-only
  (admin.js:433-482).
- **Fix:** forgot/reset password (OTP or email), change password, edit profile
  (name/phone/email), close account. Identity first (AUD-003) — reset must revoke sessions.

### AUD-020 [P1] Structured booking and live payment are gated test-only — Effort M

- **Evidence:** services.js:55-56,83-85 expose structured mode only behind env flags;
  checkout-terms.js:5-15 accepts only sandbox + `rzp_test_` keys; payments.js:45 same;
  scope pricing rollout remains unchecked.
- **Fix:** approve pricing (owner), flip structured mode deliberately, accept `rzp_live_`
  keys behind an explicit flag with the same validation/state machine; surface the mode
  on the admin overview so operators know which product customers see.

### AUD-021 [P1] Only Driver Assist is bookable while three services are advertised — Effort S now / L later

- **Evidence:** public.js:11-17, customer.js:78-84, admin.js:49-52, requests.js:182-185
  all lock to the Driver Assist slug; scope.md:44-52 records the others as paused while
  the README/marketing describe protection and home help.
- **Fix (now):** waitlist/enquiry capture for paused services, or trim public copy to
  Driver Assist. **Fix (later):** generalize booking beyond the hardcoded slug.

### AUD-044 [P2] No ratings, reviews, or complaint loop — Effort M

- **Evidence:** HomePage.jsx:43 and About claim post-assignment review, but no rating
  table/route/UI was found; JobHistoryPanel.jsx:129-146 shows outcome only.
- **Fix:** post-completion rating (1–5 + tags + optional note) and report-an-issue;
  driver-visible aggregate; admin repeat-issue counts. Keep marketing claims only once real.

### AUD-045 [P2] Favourite driver is a visible dead end — Effort L

- **Evidence:** DriverTripFields.jsx:155,158 disabled with "currently unavailable";
  driver-booking.js:199-201 rejects the choice; no favorites table/route exists.
- **Fix:** build it properly (favourites from completed jobs, picker, dispatch
  visibility, unavailable-favourite fallback) or remove the disabled option from the form.

### AUD-051 [P2] No live-trip experience — Effort L

- **Evidence:** no ETA/location/chat/extend anywhere; contact is `tel:` only
  (CustomerBookingCard.jsx:79-83, JobCards.jsx:165); DriverTripFields.jsx:163 promises a
  phone estimate. Depends on completion proof (AUD-052) for extend/no-show handling.
- **Fix:** location/ETA share from accepted to completed (or at minimum ETA text +
  call-from-card), in-trip extension at the hourly rate, no-show flow.

## 8. Edge-case checklist (acceptance tests per persona)

Use these as test cases when implementing the fixes above.

**User:** cancel paid / unpaid / assigned / completed booking incl. refund copy ·
edit refused cleanly after assignment · OTP wrong/expired (AUD-031) · explore booking
signed-out, gate at send (AUD-008) · draft auto-restore + Start over (AUD-030) ·
quantity below min / above max (AUD-065) · session expiry mid-task returns to the
intended page with a notice (AUD-029) · Book again after a rate change (AUD-024) ·
driver phone disappears after completion (AUD-072) · payment deadline visible without
reopening the dashboard (AUD-004/028).

**Employee:** double-accept race stays refused · decline → re-offer works · going
offline with active jobs is blocked/warned (AUD-011) · complete before scheduled pickup
refused, cash/open-amount mismatch handled (AUD-052/043) · history beyond 100 rows /
30 days (AUD-047) · offer arrives with the tab closed (AUD-004) · one slow action does
not freeze other cards (AUD-048) · decline/complete via keyboard + screen reader
(AUD-068) · zero-service account gets a contact action, not a dead end (AUD-067) ·
beep blocked by autoplay still surfaces a visible/live cue.

**Admin:** payout blocked for unpaid job, duplicate payout, void with reason (AUD-005/037) ·
area delete with references (AUD-041) · two admins editing conflict → 409 restore flow
(preserve) · assign-unpaid stays blocked (preserve) · enquiry lifecycle new→contacted→closed
(AUD-014) · refund/exception totals reconcile (AUD-016) · every mutation shows its actor
(AUD-019) · 1,000-row queue pages and polls sanely (AUD-018) · stale request ageing/SLA
highlight (AUD-039) · first-run with zero areas/employees shows a checklist (AUD-062).

**All roles:** login throttling lockout behaves per IP and per account (AUD-002) ·
password reset revokes all old sessions (AUD-003/007) · server restart does not silently
drop everyone (AUD-003) · health returns 503 with the DB down (AUD-033) · enquiry/spam
throttles (AUD-034) · CSP allows Razorpay and nothing else unnecessary (AUD-003) ·
forced 500 logs no SQL values/PII (AUD-073) · focus visible on every interactive
element incl. admin panels (AUD-063/070).

## 9. Suggested fix order

- **Phase 0 — stop the bleeding (independent, mostly S/M):**
  AUD-001 demo-seed gate + de-prefill · AUD-002 login throttling · AUD-036 example-env
  password · AUD-005 payout-paid guard. Also the S quick wins: AUD-008, AUD-022, AUD-023,
  AUD-029, AUD-030, AUD-062, AUD-065.
- **Phase 1 — identity + notifications foundation:**
  AUD-003 sessions/CSP · AUD-004 transactional notifications (start here; reset flows in
  AUD-007 depend on a working channel) · AUD-007 + AUD-031 self-service + OTP.
- **Phase 2 — money and leads:**
  AUD-016 finance queue · AUD-014 enquiries inbox · AUD-037 payout void/commission ·
  AUD-028 pay instructions/invoice · AUD-043 driver cash recording · AUD-009 driver earnings
  (unblocks AUD-066).
- **Phase 3 — dispatch scale and operability:**
  AUD-018 pagination · AUD-039 SLA + offer TTL · AUD-019 audit trail (before AUD-038
  sub-roles make attribution matter more) · AUD-015 customers · AUD-017 analytics/export ·
  AUD-040 booking correction · AUD-042 disputes · AUD-013 + AUD-052 job states + proof.
- **Phase 4 — product depth:**
  AUD-006 cancel/edit (needs Phase 2 refund path) · AUD-020 live payments (needs pricing
  decision) · AUD-021 paused-service capture/copy · AUD-010 driver onboarding ·
  AUD-011 availability windows · AUD-012 messaging · AUD-044 ratings · AUD-045 favourites ·
  AUD-051 live trip · AUD-024/025/026 rebook/tracking/help — then design P2s
  (AUD-054–064, AUD-056) and remaining P3s.

Rationale: security → identity → money/leads → dispatch scale → features/polish.
AUD-018 (pagination) should land before SLA/queue features build on the queue;
AUD-003 before AUD-007 so password reset actually revokes sessions.

## 10. Unresolved items and owner decisions

### Verification limits (what this audit did not do)

- **No test suite was executed.** Server tests need a disposable MySQL
  (`OMA_TEST_DB_*`, 127.0.0.1:3399) that was not provisioned; the client has no test
  suite. Findings rest on code inspection.
- **No browser, mobile-device, or screen-reader pass.** Accessibility/responsive claims
  are derived from code/CSS, not observed rendering (see AUD-070).
- **Production environment unknown:** structured-mode flag, checkout sandbox flag, live
  Razorpay keys/webhooks, whether demo seeding or the example DB password were ever used
  live, LocationIQ token restriction. P0 severities assume production use — confirm the
  deployment state, then re-rate AUD-001/002/003/020/036 accordingly.
- **Working tree had 22 uncommitted files** at audit time; findings describe that tree,
  which may diverge from HEAD.
- Partial reads: DriverBookingEditor/VehicleOptionsEditor bodies; admin.css read in part.
- Unverified suspicion (not a claimed bug): lock-order deadlock risk between
  employee.js:79-85 and admin.js:443; retry currently covers only `ER_CHECKREAD`
  (requests.js:379-406 includes the relevant path).
- Unknown: whether coordinators handle enquiries/cancellations in an external tool
  (CRM/phone/spreadsheet), and whether operators export data via direct DB access today.

### Decisions needed from the product owner

1. **Commission/payout-share rule** — what share of `priceAmount` (or fixed fee) is a
   driver's payout? Blocks AUD-009/037/066 amounts.
2. **Offer TTL + SLA targets** — e.g. 30–60 min for instant pickups; customer-facing
   response window promised in AUD-025.
3. **Cancel/edit cut-offs** — how long before pickup; what happens after assignment/paid
   (AUD-006, AUD-013).
4. **PII retention periods** — enquiries, booking snapshots, declined-job addresses,
   driver phone post-completion; account-deletion behaviour (AUD-035/072). Legal input advised.
5. **Intentional constraints** — single all-powerful admin (AUD-038) and frozen catalog
   (AUD-071) are recorded in scope items 7/8; confirm they remain launch constraints.
6. **Language/dark-mode/PWA demand** — Telugu/Hindi (AUD-061), dark mode (AUD-054),
   driver PWA (AUD-075) need user evidence before L-effort investment.
7. **Completion proof strength** — OTP vs photo vs geofence: what will drivers actually
   accept on the road? (AUD-052/051)
8. **Live-payment go/no-go** — pricing approval and the deliberate `rzp_live_` flip (AUD-020).

---

*Produced 2026-12-10 by six parallel audit agents + synthesis. Evidence lines reference
the working tree at audit time; re-check `file:line` before implementing each item.*

## 11. Implementation status (2026-12-10)

All 75 findings were implemented in 11 sequential sub-agent batches. Final verification
(parent-run): server suite **214 tests, 214 pass, 0 fail** (29 suites, disposable MySQL);
client build passes; client Vitest **10/10 pass**. Playwright smoke (AUD-053) is authored
but not run — it needs `npx playwright install chromium` and a dev server.

**Status per finding.** `Done` = implemented and covered by tests/build. `Partial` =
implemented to the funded boundary below; the remainder needs owner input or credentials.

- **Done:** AUD-001 (seed gate + generated admin password; rotation in AUD-003 batch),
  AUD-002, AUD-003 (DB sessions, httpOnly cookie, `session_version` revocation, CSP),
  AUD-005, AUD-006, AUD-007 (reset/change/profile/close; delivery via AUD-004),
  AUD-008, AUD-009, AUD-010, AUD-011, AUD-012, AUD-013, AUD-014, AUD-015, AUD-016,
  AUD-017, AUD-018, AUD-019, AUD-022, AUD-023, AUD-024, AUD-025, AUD-026, AUD-027,
  AUD-028, AUD-029, AUD-030, AUD-031 (10-digit enforced; OTP gated by `OTP_ENABLED`),
  AUD-032, AUD-033, AUD-034 (booking/check 600/min, env-tunable), AUD-035 (sweep +
  retention defaults below), AUD-036, AUD-037, AUD-038 (sub-roles; assignment via DB),
  AUD-039, AUD-040, AUD-041, AUD-042, AUD-043, AUD-044, AUD-045, AUD-046, AUD-047,
  AUD-048, AUD-049, AUD-050, AUD-052 (time gates + trip OTP), AUD-053 (Vitest; see above),
  AUD-055, AUD-056, AUD-057, AUD-058, AUD-059 (dashboard stylesheets), AUD-060,
  AUD-062, AUD-063, AUD-065, AUD-066, AUD-067, AUD-068, AUD-069, AUD-070, AUD-072,
  AUD-073, AUD-074, AUD-075 (PWA + push subscriptions; sending needs VAPID keys).
- **Partial — AUD-004:** notification outbox, worker, lifecycle events, preferences, and
  payment reminders are done. Real SMS/WhatsApp/email delivery needs provider credentials
  (`NOTIFY_WEBHOOK_URL` or `SMTP_*` in env).
- **Partial — AUD-020:** `rzp_live_` acceptance is implemented behind
  `LIVE_PAYMENTS_ENABLED=true`. Flipping it with real keys is an owner rollout step.
- **Partial — AUD-051:** trip OTP display, arrived/started timeline states, and hourly
  extension for unpaid bookings are done. Continuous GPS tracking was not built, and
  extending a paid online booking is refused (coordinator handles it).
- **Partial — AUD-054:** dark mode tokens + toggle are done but not browser-verified.
- **Partial — AUD-061:** i18n core (en/te/hi) covers nav, login, and status surfaces.
  Panel bodies, booking flow, and marketing pages remain English.
- **Partial — AUD-064:** `--amber-text` token added; audit found no amber small text on
  light backgrounds, so no call sites needed switching.
- **Deferred by design — AUD-071:** payment-timing is now an enum select. Create-service
  remains frozen per scope item 7.

**Owner actions still needed**

1. Run `npm run db:setup` on the target database once, so the new tables/columns exist
   (code degrades gracefully until then; voids, OTP, windows, etc. need the migration).
2. Set provider env: notifications (webhook/SMTP), VAPID keys for push, `OTP_ENABLED=true`
   only after SMS delivery works, `LIVE_PAYMENTS_ENABLED=true` only with live Razorpay keys.
3. Confirm defaults chosen during implementation: commission `PLATFORM_COMMISSION_PERCENT=0`
   (no deduction), offer TTL 45 min (15 min urgent), SLA display 60 min, payment reminder
   lead 24 h, retention 90 d notifications / 365 d enquiries / 30 d assignment addresses.
4. Rotate the previously published example DB password wherever it was ever used (AUD-036).

Behavior changes to note: demo seeding needs `DEMO_SEED=true`; booking/check limit is
600/min/IP; employee completion requires the trip OTP; three older test suites were
updated for these intentional contract changes. Everything is uncommitted in the working
tree for review.

