# OnMyAssist Operations Runbook

How to deploy, verify, back up, and recover the single-server production
deployment. Companion to [README.md](../../README.md) (local development)
and [server/.env.example](../../server/.env.example) (every env var).

**Run exactly one server process.** Rate limits and background workers are
in-process; running two instances duplicates workers and splits rate-limit
counters. See [Single-instance limits](#single-instance-limits) before
scaling out.

## Release gates in CI

Every push and pull request runs [.github/workflows/ci.yml](../../.github/workflows/ci.yml):

| Job | What it proves |
| --- | --- |
| Build and client tests | `npm run build` passes, client Vitest passes, `npm audit --omit=dev` reports no production vulnerabilities |
| Server tests | Full server suite (221 tests) passes against a disposable MySQL 8 service container |
| E2E smoke | Playwright smoke passes against the production build (Express serving `client/dist`) backed by a disposable fixture database |

Do not deploy a commit whose CI run is red. Do not merge a pull request
with a failing job.

### Test database trap

Server suites create random `onmyassist_test_*` databases from
`server/sql/schema.sql` and need a disposable MySQL/MariaDB reachable via
`OMA_TEST_DB_HOST`, `OMA_TEST_DB_PORT`, `OMA_TEST_DB_USER`,
`OMA_TEST_DB_PASSWORD`. **The password must be non-empty.** Seven suites
read the password with `|| 'oma-test'` instead of `??`, so an empty value
silently becomes `oma-test` and fails against a passwordless instance with
`Access denied for user 'root'@'localhost'`. Local example against a
disposable instance on port 3399:

```bash
OMA_TEST_DB_HOST=127.0.0.1 OMA_TEST_DB_PORT=3399 \
OMA_TEST_DB_USER=oma_test OMA_TEST_DB_PASSWORD=oma-test \
npm test --workspace server
```

Never point `OMA_TEST_DB_*` at the development or production database.
The suites drop their databases afterwards, but they need `CREATE` /
`DROP DATABASE` rights.

## Staging and live gates

Money and messaging are **off by default** and each has an explicit owner
gate. Enable them in this order, on staging first. A flag flip takes
effect on server restart; there is no hot reload.

### 1. Notification delivery (do this first)

State today: the outbox worker drains rows through the first configured
sender — injected (tests), then `NOTIFY_WEBHOOK_URL`, then SMTP, then
console outside production. With no provider configured in production,
rows fail after 3 attempts (`no_destination`) and are never delivered.
Password-reset and phone-OTP codes use the legacy
`PASSWORD_RESET_WEBHOOK_URL` / `PHONE_OTP_WEBHOOK_URL` webhooks when
`NOTIFY_WEBHOOK_URL` is unset.

Gate to live:

1. Configure `NOTIFY_WEBHOOK_URL` plus `NOTIFY_WEBHOOK_SECRET` (sent as
   `x-notify-secret`), or the full `SMTP_*` set, on staging.
2. Trigger each message type end to end on staging: booking created,
   offer sent, payment deadline reminder, password reset (both email and
   SMS for employee mobile recovery), hiring contact verification (both
   email and SMS), and hiring approval email. Test phone verification
   codes if you use them.
3. Confirm rows land as `sent` (check the `notifications` table status
   and your provider's logs), then repeat on live.
4. Keep `NOTIFY_WORKER_INTERVAL_MS` at the default 30000. Setting it to
   `0` disables the drain worker **and** the offer-expiry and retention
   sweeps that ride the same tick.

### 2. Phone verification (optional)

Customer signup works without a verification code at either setting.
`OTP_ENABLED` is false by default. Set it to true to advertise phone
verification in the code request response after confirming that codes
arrive on staging.

### 3. Razorpay payments (sandbox, then live)

`DRIVER_ASSIST_STRUCTURED_BOOKING=false` and `LIVE_PAYMENTS_ENABLED=false`
by default. With the live flag off, only `rzp_test_` sandbox keys are
accepted and live keys are ignored entirely; the server alone decides
which key checkout receives.

Sandbox gate:

1. Set `DRIVER_ASSIST_CHECKOUT=sandbox`, `RAZORPAY_TEST_KEY_ID`,
   `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and
   `RAZORPAY_TEST_MAX_AMOUNT_PAISE` (minimum 100) on staging.
2. Point the Razorpay Test Mode webhook at
   `https://<staging-host>/api/payments/razorpay/webhook` with automatic
   capture enabled.
3. Complete one small online payment and one refund end to end. Confirm
   booking payment state moves correctly in the admin finance queue.

Live gate (owner decision, never automatic):

1. Create live keys; set `RAZORPAY_LIVE_KEY_ID`, `RAZORPAY_LIVE_KEY_SECRET`,
   `RAZORPAY_LIVE_WEBHOOK_SECRET` (or reuse `RAZORPAY_WEBHOOK_SECRET`), and
   `RAZORPAY_LIVE_MAX_AMOUNT_PAISE` on live.
2. Point the **live** webhook at `/api/payments/razorpay/webhook` with
   automatic capture enabled, using the live webhook secret.
3. On a restricted deployment, set `LIVE_PAYMENTS_ENABLED=true` and restart
   so the authorized tester can make one small live payment and verify its
   refund end to end.
4. Enable the live flag on the public deployment after that verification.
   To disable live checkout, set the flag to `false` and restart.

Also confirm the legal pages (privacy, terms, refund policy) are
published before live onboarding; the payment gateway requires them.

### 4. Platform commission

`PLATFORM_COMMISSION_PERCENT` is unset by default, meaning 0%: the driver
share shown equals the full booking price. The commission is
informational — the recorded payout amount rules.

Gate: the owner sets the real percent deliberately before live payouts
are recorded, then verifies one assigned job shows the expected
commission and driver share in both the employee earnings view and the
admin payouts view. Changing it later only affects jobs read afterwards.

For month-end reconciliation, use the `Asia/Kolkata` calendar month and
compare admin and employee payout records by booking reference, payout
reference, and recorded amount. Exclude voided payouts from the paid total
and track pending jobs separately. Record any difference and resolve it
before closing the month.

### 5. Driver push notifications (optional)

Web Push is disabled while `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` are
empty; subscriptions are still stored but nothing is sent. Generate a
pair (`npx web-push generate-vapid-keys`), set all three `VAPID_*`
values, restart, and confirm an offer alert arrives on a real Android
device with the dashboard tab closed.

## Pre-deploy checklist

Run through this on the target host before every deploy:

- `NODE_ENV=production` and a strong `DB_PASSWORD` are set (the server
  refuses to start in production without `DB_PASSWORD`).
- `CORS_ORIGIN` contains the exact browser origin (scheme + host + port),
  comma-separated if needed. Same-origin production serving also passes
  when the Origin host matches the Host header, but behind a proxy or on
  a port variant the exact origin must be listed.
- `DEMO_SEED` is unset or `false`, and no demo accounts exist on live.
  Demo seeding is ignored in production, but accounts seeded earlier in
  development must not reach live. Check:
  `SELECT username FROM users WHERE username IN ('customer','employee','admin','ravi','sana');`
  (keep `admin` only if it is the real named administrator with a rotated
  password).
- `ADMIN_PASSWORD` was set for first-time `db:setup` and the seeded admin
  signed in and changed the generated or supplied password. Seeded
  accounts are flagged `must_change_password` until they do.
- `TRUSTED_PROXY_IPS` lists the reverse proxy when the server sits behind
  one, so rate limiting keys on the real client IP.
- A fresh backup exists and the restore test below passed within the
  last month (and always immediately before `db:setup`).
- Confirm production database backup retention is configured for a rolling
  30-day maximum for backups containing hiring data (both on-host and off-host
  copies), while keeping at least 7 daily backups.
- Confirm both email and SMS delivery providers succeeded on staging for
  hiring verification codes, approval notifications, and employee mobile/email
  password resets.
- Set `VITE_PUBLIC_SITE_URL` in the client build environment to the confirmed
  HTTPS origin. The build uses it for the sitemap, social links, and canonical
  URLs. A build without it opts out of indexing.
- Set `VITE_PRIVACY_POLICY_URL`, `VITE_TERMS_URL`, and
  `VITE_REFUND_POLICY_URL` to approved HTTPS pages. Review the footer and the
  booking review step after building. Sample policy drafts use dummy details
  and are available in development or with `VITE_SHOW_POLICY_DRAFTS=true` on
  staging. Keep that flag off for the public build. Razorpay expects merchants
  to disclose their cancellation or refund terms when customers purchase.
  [Razorpay merchant terms](https://razorpay.com/terms/)

## Backup and tested restore

Schema changes are hand-rolled `ALTER`/`CREATE` statements inside
`server/scripts/setup.js`; there is no schema-version table. A backup is
the rollback plan, so take one before every `db:setup` and keep daily
backups thereafter.

Backup:

```bash
mkdir -p backups
mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p \
  --single-transaction --routines --triggers \
  "$DB_NAME" | gzip > "backups/onmyassist-$(date +%F-%H%M).sql.gz"
sha256sum "backups/onmyassist-$(date +%F-%H%M).sql.gz" > backups/LATEST.sha256
```

Ship backups off the host (object storage or a second machine), keep
at least 7 daily copies, and enforce a **rolling 30-day maximum** for any
backup copy (on-host and off-host) that contains hiring application data or
private uploaded documents. Configure lifecycle expiry on off-host object
storage and prune local copies older than 30 days. A backup that only lives on
the same disk does not survive the failures that matter.

Tested restore (always into a throwaway database first):

```bash
# 1. Create a scratch database (never the live one)
mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p \
  -e "CREATE DATABASE onmyassist_restore_test CHARACTER SET utf8mb4"

# 2. Restore the newest backup into it
gunzip -c backups/onmyassist-<timestamp>.sql.gz | \
  mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p onmyassist_restore_test

# 3. Sanity-check contents, then point a staging server at it and smoke it
mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p onmyassist_restore_test \
  -e "SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM service_requests;"

# 4. Drop the scratch database when the test passes
mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p \
  -e "DROP DATABASE onmyassist_restore_test"
```

Record the date, backup file, and row counts of each restore test in the
release notes. An untested backup is a hope, not a plan.

Real restore to live: stop the server, restore over `DB_NAME` as above,
run `npm run db:setup` only if the code version changed, run the retention
sweep (`npm run retention:sweep --workspace server`) **before reopening the
restored app** so any hiring applications, documents, or personal data whose
retention deadlines passed after the backup was taken are expired and purged,
start the server, and run the deployment smoke below.

## Deployment procedure and smoke

1. Take a backup (above) and confirm CI is green on the exact commit.
2. `npm ci --include=dev && npm run build` on the target host.
3. `npm run db:setup` with the production `server/.env`. This applies
   `server/sql/schema.sql` and runs the in-code migrations. It preserves
   existing rows and service assignments.
4. Run `NODE_ENV=production npm run release:check` with the target server
   configuration. It checks flags, provider configuration, and key schema
   dependencies without sending messages or making payments. Use staging
   delivery and payment checks to verify provider behavior.
5. Start the single server: `NODE_ENV=production npm start` (port from
   `PORT`, default 4000). The same process serves the API and the built
   site.
6. Smoke, in order:

```bash
curl -fsS http://127.0.0.1:4000/api/health/live   # {"status":"ok"}
curl -fsS http://127.0.0.1:4000/api/health        # {"status":"ok","database":"up"}
curl -fsS http://127.0.0.1:4000/api/services      # active services JSON
```

7. Open the site in a browser: home page loads, `/login` shows all three
   role tabs, and a **real named admin** (never a demo account) can sign
   in and see the dispatch queue. Booking, payment, and notification
   checks follow the staging/live gates above.
8. Watch the first minutes of logs: the server must print its MySQL
   connection line with no `MySQL connection failed` error coming from
   `checkDatabase()`.

Playwright equivalent on a disposable fixture (what CI runs):

```bash
# Seed a throwaway database, then let Playwright start the prod server
PLAYWRIGHT_WEB_SERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:4417 \
PORT=4417 npm run test:e2e --workspace client
```

Without `PLAYWRIGHT_WEB_SERVER=1` the config keeps the manual flow
(start `npm run dev` yourself; base URL defaults to
`http://localhost:5180`).

## Webhook failures (Razorpay)

Endpoint: `POST /api/payments/razorpay/webhook` (raw JSON body, no
session auth). Responses:

| Response | Meaning | Operator action |
| --- | --- | --- |
| `204` | Signature valid, event processed | None. Processing is idempotent; replays are safe. |
| `400` Invalid webhook signature | `x-razorpay-signature` did not match the configured webhook secret, or no Razorpay config is selected | Confirm the secret in the Razorpay dashboard matches the active mode's secret (sandbox vs live). Check which mode is selected: live only when `LIVE_PAYMENTS_ENABLED=true`. |
| `400` Invalid webhook event | Body was not valid JSON | Check the sender; Razorpay retries should not produce this. |
| `503` Test payment verification is unavailable | No valid provider config: missing key/secret/webhook secret, or max amount missing/invalid, for the selected mode | Fix the `RAZORPAY_*` values for the active mode and restart. This is the gate in [server/.env.example](../../server/.env.example): keys must match `rzp_test_` / `rzp_live_` and max amount must be an integer of at least 100 paise. |
| `503` Payment verification is temporarily unavailable | Event accepted but processing failed (logged as `Razorpay payment notification failed` with provider IDs and error code) | Check logs and database health, then replay the event from the Razorpay dashboard. The 60-second payment sweep also reconciles due payments as a backstop. |
| `429` | More than 30 invalid-signature attempts per minute from one IP | Expected under attack or a misconfigured sender hammering; fix the sender secret. |

Failed invalid-signature attempts are rate-limited per IP
(`limitPerMinute(30, ...)` in `server/src/routes/payments.js`); valid
webhooks are not throttled by it. To diagnose: confirm mode, keys,
webhook secret, and max amount; send a test webhook from the Razorpay
dashboard; watch for `204` and the booking's payment state advancing.

## Expired offers

A pending driver offer expires after `OFFER_TTL_MINUTES` (default 45),
or `OFFER_TTL_URGENT_MINUTES` (default 15) when the trip is scheduled
within 2 hours. Expiry is handled by an in-process sweep on the
notification worker tick (default every 30 s) and lazily on dashboard
list reads. On expiry the assignment closes, the booking returns to the
unassigned queue exactly as after a decline, the driver gets an
`offer_expired` notification, and a system audit row is written.
Accepted assignments are never expired.

Operator playbook when offers keep expiring unanswered:

1. Open the admin dashboard: bookings sitting in `new` with SLA breach
   badges are the unassigned queue. Reassign or broadcast from there.
2. Check notification delivery (gate 1 above): if `offer_sent` rows are
   `failed`, drivers never learned about the offers. Fix the provider
   before blaming drivers.
3. Check push: without VAPID keys configured, a driver with the app
   closed sees nothing until they reopen it.
4. Confirm `NOTIFY_WORKER_INTERVAL_MS` is not `0`. With the worker
   disabled, offers only expire when someone loads a dashboard list.
5. Check the audit log for `offer_expired` system rows to confirm the
   sweep is running; absence of new rows while the clock passes TTLs
   means the worker tick is down (check server logs for worker
   warnings).

## Monitoring

There is no metrics endpoint; monitoring is health checks plus logs
plus three database queries. Set up an external uptime check against
both health URLs:

- `GET /api/health/live` — process liveness only. Alert if it fails.
- `GET /api/health` — readiness: pings the database with a 3 s timeout.
  Returns `503 {"status":"unavailable","database":"down"}` when the
  database is unreachable. Alert on any sustained failure.

Logs: production uses morgan `combined` format to stdout. Errors are
logged by route and error code/name only (never payloads or secrets).
Watch for `Notification drain failed`, deadline/payment sweep warnings,
and repeated `Razorpay payment notification failed` lines.

Database checks operators should run daily (adapt credentials):

```sql
-- Notifications that exhausted their 3 attempts (provider missing/down)
SELECT type, channel, COUNT(*) FROM notifications
WHERE status = 'failed' GROUP BY type, channel;

-- Bookings stuck awaiting dispatch beyond the SLA window
SELECT id, status, created_at FROM service_requests
WHERE status IN ('new','assigned') ORDER BY created_at LIMIT 20;

-- Unpaid online bookings past their payment deadline
SELECT id, payment_status, payment_deadline FROM service_requests
WHERE payment_status = 'online_pending'
  AND payment_deadline IS NOT NULL
  AND payment_deadline < UTC_TIMESTAMP() LIMIT 20;
```

The retention sweep runs on the notification worker tick: expired
sessions/resets/OTPs and hiring verification proofs are deleted, old
notifications purged (`RETENTION_NOTIFICATION_DAYS`, default 90), closed
enquiries anonymised after `RETENTION_ENQUIRY_DAYS` (default 365),
declined/cancelled assignment addresses stripped after
`RETENTION_ASSIGNMENT_DAYS` (default 30), pending hiring applications expired
after 180 days (closure timestamp set to their scheduled expiry), hiring
documents and file metadata deleted 90 days after closure, and hiring
applicant names, contacts, answers, and submission attempt digests removed 12
calendar months after closure (retaining job ID, outcome, timestamps, reviewer
ID, and employee link). Owner/legal sign-off is required before treating those
defaults as policy.

## Single-instance limits

The production shape is one Node process serving API + built site, with
in-process background work. Known limits until reworked:

- **Rate limits are per-process memory** (`server/src/rate-limit.js`):
  fixed per-minute `Map` counters reset on restart and are not shared.
  Two instances would double every limit and lose counts on restart.
- **Workers are in-process timers**: the notification drain, offer
  expiry sweep, retention sweep, payment deadline sweep (60 s), and
  payment reconciliation all run inside the server process
  (`server/src/index.js`). Two instances would race the same queues.
- **Dashboard polling**: dashboards poll every 10–15 s (paused in hidden
  tabs). Fine at launch volume; plan push/SSE before many concurrent
  dispatchers.

Do not scale to multiple instances until rate-limit counters move to a
shared store (Redis/DB) and workers get single-leader execution. Until
then, scale vertically and keep restarts rare and deliberate: every
restart clears rate-limit counters.

## Rollback

- **Flag rollback (preferred):** flip the relevant gate flag back
  (`LIVE_PAYMENTS_ENABLED=false`,
  `PLATFORM_COMMISSION_PERCENT=` unset) and restart the single server.
- **Code rollback:** redeploy the previous commit, rebuild, and start.
  Because migrations are in-code with no schema-version table, check
  whether the newer code changed the schema before rolling back:
  `db:setup` from older code does not downgrade columns. Restore the
  pre-deploy backup if the schema moved incompatibly.
- **Data rollback:** stop the server, restore the pre-deploy backup
  (see above), start, and smoke.

## Incident quick reference

| Symptom | First checks |
| --- | --- |
| `/api/health` returns 503 | Database down or unreachable: check MySQL process, credentials in `server/.env`, and pool errors in logs. `/api/health/live` still returns ok. |
| No notification emails/messages | `notifications.status = 'failed'` rows; `NOTIFY_WEBHOOK_URL`/`SMTP_*` config; worker interval not `0`. |
| Drivers never see offers | Push VAPID unset (app closed), plus notification failures above. |
| Offers expire unanswered | Expiry playbook above; check audit log and admin SLA badges. |
| Razorpay webhook 503 | Active-mode keys/secret/max amount in env; restart after fixing. |
| Razorpay webhook 400 signature | Dashboard webhook secret vs server secret for the active mode. |
| 429 responses spike | Per-process rate limits by design; check for abuse or a broken client retry loop. |
| Site loads but API calls 403 Origin not allowed | `CORS_ORIGIN` missing the exact browser origin; add it and restart. |


