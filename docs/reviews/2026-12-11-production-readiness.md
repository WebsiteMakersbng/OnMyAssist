# OnMyAssist — Production Readiness Review

**Date:** 2026-12-11 · **Scope:** customer, employee (driver), and admin
experiences end to end · **Method:** code inspection of the working tree,
production build, client test run, dependency audit, and config review.
No live browser, device, or screen-reader pass was done; no server test
suite was run (it needs a disposable MySQL — see Blockers).

## Verdict

**Not production-ready yet — close, but the remaining work is operational,
not cosmetic.** The Dec 10 audit's 75 findings are implemented in the
working tree (111 files changed, ~12k insertions, uncommitted). The
security and dispatch core is genuinely strong. What still blocks a
professional launch is: unproven deployment path, money and messaging
switched off by default, no CI, and missing legal/trust pages.

What was verified in this review:

- `npm run build` passes (Vite 7). One 1.1 MB JS chunk (281 KB gzip).
- Client Vitest: **25/25 pass** (8 files).
- `npm audit --omit=dev`: **0 vulnerabilities**.
- Server tests **could not run**: `Access denied for user 'root'@'localhost'`
  — the suites need `OMA_TEST_DB_*` on a disposable MySQL (port 3399)
  that is not provisioned here. Playwright smoke exists but was not run
  (needs `npx playwright install chromium` plus a dev server).

## P0 — blockers before real customers or real money

| # | Blocker | Evidence | Fix |
| --- | --- | --- | --- |
| B1 | Work is uncommitted; no CI | 111 modified files + ~50 untracked in `git status`; no `.github/workflows/` | Commit in reviewed slices; add CI: build + client tests + server tests against a MySQL service container |
| B2 | Live payments off by default | `LIVE_PAYMENTS_ENABLED=false`, `DRIVER_ASSIST_STRUCTURED_BOOKING=false` in [server/.env.example](/home/gopi/programming/OnMyAssist/server/.env.example); live keys accepted only behind the flag in [checkout-terms.js](/home/gopi/programming/OnMyAssist/server/src/checkout-terms.js) | Owner: approve pricing, configure live Razorpay keys + webhook + max amount, run one small live payment and refund end to end, then flip flags |
| B3 | No notification delivery in production | Outbox fails after 3 attempts with no provider in [notifications.js](/home/gopi/programming/OnMyAssist/server/src/notifications.js); reset/OTP undeliverable without webhook/SMTP in [auth.js](/home/gopi/programming/OnMyAssist/server/src/routes/auth.js) | Configure `NOTIFY_WEBHOOK_URL` (SMS/WhatsApp/email gateway) or `SMTP_*`; test booking, offer, payment-reminder, reset, and OTP messages |
| B4 | Signup OTP off by default | `OTP_ENABLED=false`; enforced only when the flag is set ([config.js](/home/gopi/programming/OnMyAssist/server/src/config.js)) | Enable only after B3 works; until then phone numbers are unverified |
| B5 | Database migration is hand-rolled and silent | ~39 `ALTER`/`CREATE` statements in [setup.js](/home/gopi/programming/OnMyAssist/server/scripts/setup.js); code probes columns and degrades gracefully ([auth.js](/home/gopi/programming/OnMyAssist/server/src/auth.js), [middleware.js](/home/gopi/programming/OnMyAssist/server/src/middleware.js)) | Run `npm run db:setup` on the target database, verify schema, take a backup first; add a schema-version table before the next change |
| B6 | Rate limits are per-process memory | In-memory `Map` counters in [rate-limit.js](/home/gopi/programming/OnMyAssist/server/src/rate-limit.js) reset on restart and do not share across instances | Single instance is acceptable for launch; move to Redis/DB counters before scaling out |
| B7 | No privacy, terms, or refund-policy pages | Pages are Home/Services/About/Contact/Book/Login only ([App.jsx](/home/gopi/programming/OnMyAssist/client/src/App.jsx)) | Publish Privacy Policy, Terms, and Cancellation/Refund policy — required for payment-gateway onboarding and DPDP compliance; link from footer and checkout |

## P1 — major gaps for a professional launch

1. **Performance.** Single eager bundle: no route code-splitting, so every
   visitor downloads all three dashboards ([App.jsx](/home/gopi/programming/OnMyAssist/client/src/App.jsx) imports every page statically).
   `express.static` serves assets with no cache or compression headers
   ([app.js](/home/gopi/programming/OnMyAssist/server/src/app.js)). The hero video is 7.7 MB
   ([HomePage.jsx](/home/gopi/programming/OnMyAssist/client/src/pages/HomePage.jsx)) — it respects
   `prefers-reduced-motion`, but will hurt mobile-data users.
   Fix: `React.lazy` per route, split Leaflet/map code, long cache for
   hashed assets plus gzip/brotli (or a CDN), poster-first video on
   mobile, `fetchpriority` on the hero image.
2. **SEO and sharing.** [index.html](/home/gopi/programming/OnMyAssist/client/index.html) has a
   description but no Open Graph/Twitter cards, canonical URL, structured
   data, `robots.txt`, or sitemap. Fix: add meta tags and generate
   `sitemap.xml`/`robots.txt` for the static marketing routes.
3. **No client error boundary or error reporting.** A render error means a
   white screen; the server logs via morgan/`console` only
   ([app.js](/home/gopi/programming/OnMyAssist/server/src/app.js)). Fix: React error boundary with a
   recovery action, plus Sentry (or equivalent) on client and server,
   and uptime alerts on `/api/health`.
4. **PWA installability.** Manifest icons declare a non-square 240×107
   image and miss 192/512 entries ([manifest.webmanifest](/home/gopi/programming/OnMyAssist/client/public/manifest.webmanifest));
   `start_url` is driver-only. Fix icons; confirm install prompt on Android.
5. **Unverified surfaces.** Dark mode and the Telugu/Hindi strings exist
   ([styles.css](/home/gopi/programming/OnMyAssist/client/src/styles.css), [i18n.js](/home/gopi/programming/OnMyAssist/client/src/i18n.js))
   but were never browser- or native-speaker-verified. Service images use
   empty `alt=""` throughout — confirm each is truly decorative.
   Fix: one device + screen-reader pass; native review of `te`/`hi`.
6. **Polling ceiling.** Dashboards now use delta polling that pauses in
   hidden tabs (good), but every open dashboard still polls every
   10–15 s. Fine for launch volume; plan SSE or push-first delivery
   before adding concurrent dispatchers.
7. **Advertised vs bookable services.** Only Driver Assist is bookable;
   Protection and Home Help are paused with waitlist capture
   ([public.js](/home/gopi/programming/OnMyAssist/server/src/routes/public.js)). Audit every marketing
   claim so paused services never read as bookable, and remove the
   unused rental/car-wash imagery if those services are not planned.

## Per-persona findings

### Customer (`/dashboard/customer`, `/book`)

Works now: explore-then-sign-in booking with server-side price checks,
cancel with refund-due copy, edit before assignment, book-again,
ratings, printable invoice, saved contacts, profile/settings, password
reset, session-expiry notice, stale-data retry banners
([CustomerBookingCard.jsx](/home/gopi/programming/OnMyAssist/client/src/dashboards/customer/CustomerBookingCard.jsx)).

Still to improve:

- Confirm the customer side of live-trip sharing: drivers can broadcast
  location ([JobCards.jsx](/home/gopi/programming/OnMyAssist/client/src/dashboards/employee/JobCards.jsx));
  verify customers see an ETA/timeline, and that the driver phone
  disappears after completion (coded, needs a real-trip check).
- Offline bookings still settle the exact distance charge later; make
  the estimate/range wording unmistakable at review (see Dec 10 AUD-027).
- No self-serve payment retry beyond the card actions — confirm the
  deadline reminder arrives without reopening the dashboard (needs B3).

### Employee / driver (`/dashboard/employee`)

Works now: offers with TTL and expiry, open-jobs queue, accept/decline,
arrived/start/complete with trip OTP and time gates, cash/UPI recording
on offline jobs, issue reports and ask-dispatch, earnings and payout
history, availability windows, licence/profile editing, push
subscription plumbing ([JobCards.jsx](/home/gopi/programming/OnMyAssist/client/src/dashboards/employee/JobCards.jsx), [EarningsPanel.jsx](/home/gopi/programming/OnMyAssist/client/src/dashboards/employee/EarningsPanel.jsx)).

Still to improve:

- Drivers still miss offers with the tab closed until B3 (SMS/push with
  VAPID keys) is configured — this is the single biggest driver-experience
  gap. Push keys are empty in [server/.env.example](/home/gopi/programming/OnMyAssist/server/.env.example).
- Completion proof is OTP + time window only (no photo/geo proof);
  decide if that is enough before scaling, and verify the
  offline-with-active-jobs guard on a real device.
- History pagination exists; confirm monthly earnings totals reconcile
  with admin payouts for one full month before drivers rely on them.

### Admin (`/dashboard/admin`)

Works now: request queue with wait/SLA badges and offer TTL, manual and
broadcast assignment, booking correction, customers, enquiries inbox,
finance queue, payout void/override with reason, issues queue,
append-only audit log, analytics with CSV export, area deletion guards,
and dispatch/finance/read-only sub-roles enforced server-side
([AdminDashboard.jsx](/home/gopi/programming/OnMyAssist/client/src/dashboards/AdminDashboard.jsx), [RequestsPanel.jsx](/home/gopi/programming/OnMyAssist/client/src/dashboards/admin/RequestsPanel.jsx)).

Still to improve:

- One `super` role still sees and can do everything; acceptable only
  with named admin accounts (never shared) — enforce this operationally.
- Service catalog remains frozen (no create-service); fine for one
  service, but adding Home Help later is a code change, not admin work.
- Commission defaults to 0% (`PLATFORM_COMMISSION_PERCENT` unset), so
  driver share equals full price. Owner must set the real share before
  payouts are recorded against live bookings.
- Add a first-run/operations runbook: backups, restore test, webhook
  failures, and what to do when offers expire unanswered.

## Cross-cutting professional gaps

- **Trust and legal:** privacy/terms/refund pages (B7), a monitored
  support inbox/phone on every dashboard, and review claims in marketing
  copy that match the real rating flow.
- **Operations:** structured logs with alerting, uptime checks, backup
  schedule with a tested restore, and a deploy checklist
  (`NODE_ENV=production`, `DB_PASSWORD` set, `CORS_ORIGIN` exact,
  `DEMO_SEED` unset, secrets rotated, demo accounts absent).
- **Release hygiene:** commit the working tree, tag a release, run the
  full server suite in CI with a disposable MySQL service, and run the
  Playwright smoke (login → book → assign → accept) before each deploy.
- **Accessibility polish:** verify 44px targets, focus rings, and
  contrast on a real Android phone in light and dark modes; give
  informative images real alt text.

## Strengths to preserve

Server-side pricing with revalidation, signed Razorpay webhooks with
idempotent state machines, payout guards (paid-only, capped, voidable),
scrypt passwords with timing-safe verification, database sessions with
`session_version` revocation and httpOnly/Secure cookies, strict CSP,
per-route throttling, parameterized SQL throughout, owner-scoped
authorization, privacy minimization (phones hidden until needed), and
stale-while-revalidate dashboards. Do not trade any of this away for
visual polish.

## Recommended launch sequence

1. Commit the working tree; add CI with disposable MySQL; run Playwright.
2. Publish privacy/terms/refund pages; fix PWA icons and SEO meta.
3. Configure notifications (webhook/SMTP + VAPID); enable OTP; test resets.
4. Run `db:setup` on the target database with a backup; verify schema.
5. Configure live Razorpay; test one small payment and refund; flip
   `LIVE_PAYMENTS_ENABLED` and structured booking deliberately.
6. Performance pass: route splitting, asset caching/compression, hero media.
7. Error boundary + Sentry + uptime alerts; device/screen-reader pass.
8. Set commission, SLA, and retention values with the owner; sign off.

Items 2–5 are the difference between this codebase and a website a
business can professionally launch on. Everything else is polish.
