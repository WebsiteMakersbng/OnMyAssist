# 0011. Employee dashboard redesign

**Date**: 2026-12-09
**Status**: In Progress

## Summary

This decision applies the customer dashboard redesign (spec `0010`) to the driver dashboard. The single long page at `/dashboard/employee` splits into an overview page and four focused subpages for New offers, Current jobs, Availability, and Job history. The overview shows an urgent new-offer banner, four redirect cards, an assignment status donut chart, and a monthly activity bar chart built from the existing `GET /api/employee/assignments` and `GET /api/employee/availability` data. Each job subpage adds URL synced search and filters so a driver can find an offer, a current job, or a past assignment without scrolling one long list. No server API changes are needed.

## Context

Today `EmployeeDashboard.jsx` renders three summary metrics, New offers, Current jobs, Availability, and Job history on one scrolling page at `/dashboard/employee`. Navigation uses in page hash jumps (`#job-offers`, `#current-jobs`, `#availability`, `#job-history`) through `DashboardJump`, with no search inputs, no status or payment filters, and no visual summary of assignment outcomes or monthly activity. The component polls `/employee/assignments` every 10 seconds and on window focus, beeps when a fresh offer appears after first load, and prefixes the document title with the pending offer count.

Spec `0010` already solved the same problem for customers: `CustomerDashboard.jsx` splits into Overview plus `current`, `history`, and `contacts` subpages through `DashboardPage.jsx`, with `NavLink` sidebar items, per page titles, redirect (bento) cards, accessible inline SVG donut and 6 month bar charts, URL synced search and filter toolbars with pre-status chip counts, `Reset filters`, legacy hash reconciliation, `{ token, userId }` identity gating, and independent initial versus stale polling errors. The shared visual primitives (`.customer-bento`, `.customer-kpi-pill`, `.customer-charts`, `.customer-toolbar`, `.customer-chips`, `.customer-empty-card`, chart classes) live in `client/src/dashboards/admin.css`, and generic helpers (`kolkataMonthKey`, `recentKolkataMonths`, `VALID_MONTH_RE`, `clearSectionQueryParams`, `customerGreeting`, payment filter options) live in `client/src/dashboards/customer/customerUtils.js`.

The employee data differs from the customer data in three ways. First, `GET /api/employee/assignments` returns three groups (`pending`, `active`, `history`) from `loadEmployeeAssignments` in `server/src/requests.js`, limited to 100 rows with history restricted to assignments from the last 30 days plus any still pending or accepted. Second, each item carries both an assignment (`status`: `pending`, `accepted`, `declined`, `cancelled`) and its request (`status`: `assigned`, `accepted`, `in_progress`, `completed`, `cancelled`), so outcomes need a group aware mapping: pending group is New offers, active group splits by request status into Accepted and In progress, and history splits into Completed (request completed), Declined (assignment declined), and Withdrawn (everything else, including assignments dispatch cancelled when reassigning). Third, rider contact details are stripped from non-active assignments server side, so search simply cannot match them there.

## Requirements

**User stories**:
- As a driver, I want an overview page with redirect cards and summary charts so that I can see offers, current jobs, and recent activity at a glance and open the exact list I need.
- As a driver, I want separate New offers, Current jobs, and Job history pages with search and filter controls so that I can reply to offers quickly and locate past trips without scrolling.
- As a driver, I want Availability on its own page with an online count visible from the overview so that going online stays one tap away without crowding the job lists.

**Acceptance criteria**:
- **AC-1**: Employee routes resolve at `/dashboard/employee` (Overview), `/dashboard/employee/offers` (New offers), `/dashboard/employee/current` (Current jobs), `/dashboard/employee/availability` (Availability), and `/dashboard/employee/history` (Job history), while any unknown `/dashboard/employee/:section` path redirects to `/dashboard/employee`. The `/dashboard/driver` alias keeps its section when redirecting to `/dashboard/employee`. `DashboardLayout` navigation uses `NavLink` items (Overview, New offers with a pending count badge when positive, Current jobs with an active count badge when positive, Availability, Job history) and updates the document title (keeping the `(n)` pending prefix) and header title and intro per page. One unified hash reconciliation rule runs after assignments load: legacy `#job-offers`, `#current-jobs`, `#availability`, and `#job-history` redirect to their subpages, and `#offer-<assignmentId>` or `#job-<assignmentId>` redirects to the owning subpage, clears section filters hiding that card while preserving router state, scrolls and focuses the card once, or shows a dismissible inline missing notice if the ID does not exist in that group.
- **AC-2**: Before initial load completes, Overview renders loading placeholders without flashing zero counts or empty states. Once loaded, Overview shows an urgent new-offer banner above the cards only when at least one pending offer exists, linking to `/dashboard/employee/offers#offer-<firstPendingId>`. Below that banner (or first when none is pending), Overview renders four redirect cards linking to New offers, Current jobs, Job history, and Availability. Each card shows live counts and brief context: New offers shows the pending count plus an awaiting reply badge (or an all caught up pill at zero); Current jobs shows the active count plus in progress and accepted counts; Job history shows the history count plus completed and closed out counts; Availability shows the online service count (or an add a service prompt when the account has no services, or a go online prompt at zero online). Assignment load failure and availability load failure fail independently: the failed card shows an inline error and `Try again` instead of zero counts. The header keeps a primary action across pages (Review offers when offers are pending, otherwise View current jobs when jobs are active, otherwise Manage availability) plus an Overview back pill on subpages.
- **AC-3**: Overview displays an accessible inline SVG donut chart beside the monthly bar chart built from the loaded assignment groups, with the total assignment count centered inside the ring. The donut covers all six outcomes (New offers, Accepted, In progress, Completed, Declined, Withdrawn) paired with an HTML legend listing all six labels, counts, and independently rounded share percentages (`Math.round`). Every legend link remains keyboard focusable outside the `aria-hidden` SVG and regardless of zero slice size, and clicking a slice or legend item opens `/dashboard/employee/offers`, `/dashboard/employee/current?status=accepted|in_progress`, or `/dashboard/employee/history?status=completed|declined|withdrawn`. When total assignments equal zero after loading, the chart panel shows an empty state with a `Manage availability` link.
- **AC-4**: Overview displays an accessible inline SVG bar chart covering the last 6 calendar months ending on the current month in `Asia/Kolkata` timezone, counting all loaded assignments by `assignedAt` month and keeping zero height slots for empty months (guarding zero maxima during scaling). Each bar shows its monthly count, exposes open (offers plus current), completed, and closed out breakdown counts in hover or focus tooltips and an accessible summary outside the `aria-hidden` SVG, keeps all six month links keyboard focusable, and offers All, Open, Completed, and Closed out series spotlight pills. Activating a month bar or link opens `/dashboard/employee/history?month=YYYY-MM` when that month has finished assignments, `/dashboard/employee/current?month=YYYY-MM` when it has only current jobs, `/dashboard/employee/offers?month=YYYY-MM` when it has only offers, and `/dashboard/employee/history?month=YYYY-MM` when the month has zero assignments, with secondary offers and current links when those groups also exist in the month. When total assignments equal zero after loading, the panel shows an empty state with a `Manage availability` link; when loaded assignments exist outside the trailing 6 month window, the panel displays a `No assignments in the last 6 months` notice alongside the zero bars.
- **AC-5**: `/dashboard/employee/offers` lists pending assignments in server order with the existing offer card features (`TripSummary`, `JobFacts` with assigned time, `PaymentStatus`, expandable `AnswerList` job details, Accept job, and Decline with optional reason), the `Last checked` time, and the fresh-offer beep. URL synced controls (`?q=`, `?payment=`, `?month=`) parse the first query value, trim whitespace only `q`, validate the payment enum and `YYYY-MM` format (ignoring invalid values), and match text across `reference`, `serviceName`, `area.name`, `customer.displayName`, `customer.username`, trip `pickupAddress` and `destination` when visible, legacy `answers` (`pickup_address`, `destination`), and the assignment `note`. The payment dropdown offers `All payments`, `Online payment pending`, `Paid`, and `Pay offline`. An active month shows a dismissible month pill with cross links to Current jobs and Job history for the same month. Zero offers shows the existing empty message with a Manage availability action; active filters matching zero rows show a clear empty filter message with a one click `Reset filters` button that clears section owned query params with `replace: true` while keeping hash and router state.
- **AC-6**: `/dashboard/employee/current` lists accepted and in progress assignments in server order with the existing current job features (`TripSummary`, `JobFacts`, `PaymentStatus`, rider call link and Maps pickup link when visible, expandable `AnswerList` details, Start job, and confirmed Mark completed). URL synced controls (`?q=`, `?status=`, `?payment=`, `?month=`) follow the same parsing rules, and status filter chips (`All`, `Accepted`, `In progress`) compute each chip count after applying search, payment, and month filters before applying the status filter. The month pill cross links to New offers and Job history for the same month. `/dashboard/employee/history` lists past assignments in server order with compact history cards (outcome badge, booking details when a trip snapshot exists, decline note when present), URL synced controls (`?q=`, `?status=`, `?month=`) with chip counts (`All`, `Completed`, `Declined`, `Withdrawn`) computed after search and month filters before applying status, a month dropdown populated newest first from history `assignedAt` months plus any valid unmatched `?month=` value as a zero match option, and an inline link to Current jobs when the selected month also has open assignments. Both subpages show the same distinct empty and no-match states with `Reset filters` (`replace: true`, preserving hash and router state).
- **AC-7**: `/dashboard/employee/availability` renders the existing availability panel (service rows with Online, Offline, or Inactive badges and Go online or Go offline toggles) as its own subpage. Availability data moves into a parent owned hook (`useEmployeeAvailability`) mirroring the customer contacts hook: it polls every 10 seconds, pauses while a change is saving, aborts superseded responses, and feeds both the Availability page and the Overview availability card. Load failure shows the error with `Try again` on the page and on the overview card independently.
- **AC-8**: Only authenticated `employee` accounts can open `/dashboard/employee/*` or call `/api/employee/*`, scoped strictly to `req.user.id` (unchanged server behavior; this redesign adds no server routes). The parent dashboard gates rendered assignments, availability, `lastChecked`, and action errors synchronously by matching `{ token, userId }` so no previous account data flashes after a cross tab account switch; fresh-offer beep state (`knownPending`, first-load flag) resets per account. Assignment and availability loads fail independently on initial load (separate `Try again` actions with no zero masking), while failed background polls keep prior same account data visible with a stale notice and `Try again`. Accept, decline, start, and complete actions keep the existing endpoints, busy disabling across all job cards, per-card failure messages, and immediate reload after settling.

## Options considered

### Option 1: Split into Overview plus four dedicated subpage routes mirroring spec 0010 (chosen)

Keep the existing dashboard shell (`DashboardLayout`), allow employee section routes (`offers`, `current`, `availability`, `history`) in `DashboardPage.jsx`, compute overview cards and inline SVG charts in the browser from `GET /employee/assignments` and `GET /employee/availability`, and reuse the customer design primitives and generic helpers instead of duplicating them.

**Pros**:
- Mirrors the proven customer redesign, including accessibility patterns for charts, legend links, and month links, with no extra frontend dependencies.
- Keeps Overview counts, subpage lists, 10 second polling, and the beep consistent through one shared parent data layer.
- No server changes: existing grouping, privacy stripping, and action endpoints stay untouched.

**Cons**:
- Charts and filters cover only the loaded assignments (100 row cap, 30 day history window), so monthly activity is a recent window rather than lifetime totals.
- Reusing `customer-*` CSS class names for shared primitives (as `PayoutsPanel` already reuses `.customer-bookings`) keeps two dashboards visually identical at the cost of slightly generic class names.

### Option 2: Keep Availability pinned on the Overview and split only the three job lists

Overview plus `offers`, `current`, and `history` subpages, with the availability panel still rendered on the overview below the charts.

**Pros**:
- Going online stays visible without navigation, and the overview grid keeps three cards like the customer page.

**Cons**:
- The overview becomes a working panel again instead of a summary, and availability has no URL of its own to link from charts or empty states.
- Diverges from the customer pattern the request asks to copy.

### Option 3: Improve the single employee page in place with search inputs and collapsible sections

Keep `/dashboard/employee` as one route, insert search and filter controls above each existing section, and keep hash jump navigation.

**Pros**:
- Requires no changes to `DashboardPage.jsx` or `App.jsx`.
- Keeps every list visible on one screen.

**Cons**:
- Fails the core requirement for redirect cards leading to dedicated subpages.
- Leaves offers, current jobs, availability, and history competing for space on one long page, especially on mobile.

## Decision

**Chosen option**: Option 1: Split into Overview plus four dedicated subpage routes mirroring spec 0010, with client side charts and filters over the existing assignment groups and no server changes.

## Feature design

**Data model sketch** (unchanged):
- `request_assignments`: `id`, `request_id`, `employee_id`, `status` (`pending`, `accepted`, `declined`, `cancelled`), `note`, `assigned_at`, `responded_at`.
- `service_requests`: `id`, `status` (`new`, `assigned`, `accepted`, `in_progress`, `completed`, `cancelled`), `assigned_employee_id`, `payment_method`, `payment_status`, snapshot and answers JSON, `created_at`.
- Outcome mapping (client side, group aware): pending group → `offers`; active group → `accepted` or `in_progress` by request status; history group → `completed` when the request completed, `declined` when the assignment was declined, otherwise `withdrawn`.

**API surface**: unchanged. `GET /api/employee/assignments`, `POST /api/employee/assignments/:id/accept|decline|start|complete`, `GET|PUT /api/employee/availability`, all behind `requireRole('employee')` scoped to `req.user.id`.

**Value sourcing**:
- Overview banner, cards, donut, and bars derive from the loaded groups via `summarizeEmployeeOverview`, `buildOutcomeDonutData`, and `buildMonthlyAssignmentData` in `employeeUtils.js`, with months keyed by `assignedAt` in `Asia/Kolkata` and slice shares rounded independently per outcome.
- Subpage filters parse the first value per param from `useSearchParams()` (`q` trimmed, `status` and `payment` validated against allowed enums, `month` validated as `YYYY-MM`), match text across reference, service, area, customer, visible trip fields, legacy answers, and assignment notes, and compute chip counts after all non-status filters. `Reset filters` clears section owned params only.
- Availability services come from the parent `useEmployeeAvailability` hook (10 second poll paused while saving), feeding both the overview card and the Availability subpage.

**UI and visual design direction**:
- Reuse `DashboardLayout`, `TripSummary`, `PaymentStatus`, `AnswerList`, `Icons.jsx`, and the customer redesign primitives in `admin.css` (bento cards, KPI pills, chart panels, toolbars, chips, empty cards, month pills). Employee specific layout (four column card grid collapsing to two then one, current jobs two column list, card icon tones, scroll margins) lives in `client/src/dashboards/employee.css`.
- Overview order: optional new-offer banner, four redirect cards, then the donut and monthly bar chart grid collapsing to one column on narrow viewports. Charts keep the customer accessibility pattern: decorative SVG is `aria-hidden`, and every legend and month link is a real focusable HTML link outside the SVG.

**Key invariants**:
- Server grouping and privacy rules stay authoritative: pending and history items never expose `riderContact`, and actions still lock the assignment and request in the existing order (`server/src/routes/employee.js` unchanged).
- Background 10 second polling and window focus reloads stay mounted across employee sections, the beep fires only for genuinely new pending IDs after the first load of the current account, and supereded responses never overwrite the active account state.
- Legacy single page hashes keep working through one shot reconciliation after data loads, so bookmarks and older tabs transition to subpages without loops.

## Build plan

1. **Routing, shell, and shared cards**: add employee sections to `DashboardPage.jsx` (keeping the section on the `/dashboard/driver` alias), titles in `App.jsx`, `EMPLOYEE_SECTIONS` and route metadata in `employeeUtils.js`, and extract `JobFacts`, `DeclineControl`, and the offer, current, and history cards into `employee/JobCards.jsx` with stable `#offer-<id>`, `#job-<id>`, and `#history-<id>` anchors.
2. **Overview journey**: build `EmployeeOverview.jsx` (banner, four redirect cards with independent assignment and availability errors, sr pending status) and `employee/OverviewCharts.jsx` (outcome donut and monthly bars with focusable legend and month links), plus the `useEmployeeAvailability` hook and a presentational `EmployeeAvailability` panel.
3. **Subpages**: build `OffersPanel.jsx`, `CurrentJobsPanel.jsx`, and `JobHistoryPanel.jsx` with URL synced search, payment and month filters, pre-status chip counts, month cross links, distinct empty states, and `Reset filters`; rewire `EmployeeDashboard.jsx` as the gated parent owning polling, beep, actions, hash reconciliation, navigation badges, and per page titles. Satisfies **AC-5**, **AC-6**, **AC-7**, **AC-8**.

## Migration plan

**Strategy**: Client only deployment; no database or API changes, so rollback is reverting the client bundle. Legacy hashes (`#job-offers`, `#current-jobs`, `#availability`, `#job-history`) redirect to the new subpages, so open tabs and bookmarks keep working during rollout.

## Consequences

**Positive**:
- Drivers get the same at a glance overview as customers: urgent offers first, live counts, outcome and monthly charts, and searchable focused lists.
- No server risk: grouping, privacy, payment visibility, and action locking are untouched, and charts reuse tested customer helpers and styles.

**Negative / tradeoffs**:
- Overview charts reflect only loaded assignments (100 row cap, 30 day history window), unlike the customer full history; the monthly chart is explicitly the last 6 months of loaded data.
- Shared `customer-*` class names now serve the employee overview too, matching the existing `PayoutsPanel` precedent but worth renaming only if a future cleanup touches both dashboards.

**Neutral**:
- The `(n)` pending prefix in the document title, the fresh-offer beep, `Last checked` time, and all accept, decline, start, and complete flows behave as before.
- `.employee-panel` card styles in `admin.css` continue to serve the new subpages through the retained ancestor class.

## Follow-up

- [ ] Verify the redesign in the browser as the seeded driver (banner deep link, donut and month drilldowns, filter resets, legacy hashes, availability toggle) and tick the scope item.
- [ ] If drivers accumulate more than 100 assignments in the rolling window, consider a server side summary endpoint for lifetime charts before trusting overview totals.
