# OnMyAssist

Marketing site for OnMyAssist, a Hyderabad service that places **vetted drivers, protection
officers, and home help** with families and businesses.

Four public pages, one enquiry form, a role-based demo sign-in, and a small API that reads
services from MySQL. Bookings can be paid online via Razorpay or offline. Sign-in is demo-only: three
seeded accounts, scrypt-hashed passwords, and database-backed session tokens in an httpOnly cookie.

## Stack

- **React 19 + Vite 7** with React Router
- **Node.js + Express 5**
- **MariaDB / MySQL** for services and enquiries

## Layout

```
client/                 React app
  public/images/        Photography used on the site
  src/
    api.js              Fetch wrapper and rate formatting
    auth/               AuthContext: session state and user-profile persistence
    components/         Header, Footer, Wordmark, Icons
    pages/              Home, Services, About, Contact, Login, Dashboard, NotFound
    styles.css          Design tokens and all styling
server/
  scripts/setup.js      Creates the database, schema, seeds services and demo users
  sql/schema.sql        services + enquiries + users tables
  src/
    auth.js             Password hashing (node:crypto scrypt) and session store
    routes/             public services, enquiry intake, auth
    app.js              Express app factory
```

## Run it

```bash
npm install --include=dev
cp server/.env.example server/.env
npm run db:setup
npm run dev
```

- Site: http://localhost:5180
- API: http://localhost:4000
- Health: http://localhost:4000/api/health

Vite proxies `/api` to Express. For a single production server:

```bash
npm run build
NODE_ENV=production npm start
```

Express serves the built site and API on the configured `PORT`, which defaults to `3000`
in production and `4000` in development. The example `server/.env` sets `4000`.

CI (`.github/workflows/ci.yml`) runs the build, client tests, server tests
against a disposable MySQL, and a Playwright smoke test on every push.
Deployment, staging/live gates, backups, and incident handling for the
production server are documented in
[docs/operations/runbook.md](docs/operations/runbook.md).

## Deploy on Hostinger

In hPanel, choose **Websites → Create site → Web App → Import your Git repository**
and select this repository. The Git integration for PHP/HTML sites publishes the source
files directly and cannot run the Express server. For an existing Node.js Web App, open
**Websites → Manage site → Redeploy → Edit** to change its build settings.

Set the branch to `main`, the framework preset to **Express**, the runtime to **Node.js**,
the build version to **20.x** (20.19 or newer), and the package manager to **npm**. Set the
root directory to `./`, the build command to **None**, and the entry file to `app.js`.
Enable auto-deployment for `main` on the Web App.

Hostinger assigns a new `hostingersite.com` address when you choose a temporary domain.
If you need to retain an existing temporary address, confirm whether Hostinger can move
it to the Web App before removing the old site.

The root `postinstall` script runs `npm run build` after npm installs dependencies. The
client declares Vite and its React plugin as regular dependencies so the build also works
when npm omits development dependencies. The deployment logs should show `postinstall`
and `vite build` during installation.

Vite writes the browser bundle to `client/dist`. Express serves that directory and handles
direct visits to React Router pages. Keep the whole repository as the app root so the
server can load both workspaces and `shared/`.

Under **Environment Variables**, set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and
`DB_NAME` from the existing database connection. For MySQL on the same Hostinger plan,
use `127.0.0.1` and `3306` with the full hPanel database and user names. Set `CORS_ORIGIN`
to the public HTTPS origin, without a trailing slash. Keep the existing feature variables
for booking, payments, and LocationIQ where those features are enabled. The browser variable
`VITE_LOCATIONIQ_TILE_TOKEN` is read during the build.

After deployment, check that `/`, `/book`, and `/api/health` return HTTP 200, and that
`/api/services` returns the configured catalog from MySQL. `/api/health` checks the Express
process. `/api/services` also checks the database connection and catalog.


## Database

`server/.env` defaults to port **3311**, which is the isolated MariaDB instance used by this
project. Adjust the credentials there if your setup differs.

```bash
npm run db:setup
```

That command creates the database if needed, applies `server/sql/schema.sql`, and seeds
Driver Assist and the demo users. On a fresh database it assigns each demo employee
(`employee`, `ravi`, and `sana`) one service, Driver Assist. Running setup again preserves
existing service assignments and saved availability instead of replacing them. The primary
key rule that allows only one service for each employee applies to fresh databases. A
database created before this change keeps its old form and will still accept a second
service for an employee. Recreate that database or point setup at a fresh `DB_NAME` before
you run `npm run db:setup` if you need the database rule. The app still allows only one
service for each employee in that older database.

### Review Driver Assist checkout locally

Build the client, then start the demo with `npm run demo:checkout --workspace server`.
Set `DB_NAME=onmyassist_checkout_demo` and provide your local MySQL connection settings.
The command creates a separate database and serves the demo on `http://127.0.0.1:4498`.
Sign in with `customer` / `customer123` for sample bookings, or `admin` / `admin123`
for the dispatch queue. You can make a new offline booking. Sample online payments
show pending, paid, and refunded states without contacting Razorpay.

## Booking

`/book` is a step-by-step form: service, location, schedule, details and review. The fields the
admin set for a service are sorted into those steps by type and name, and a step with nothing to
ask is skipped. The current step is in the address (`?step=`), and an unfinished booking is kept in
the browser tab. **Send request** on the review step checks the details first. A visitor who is not signed in as a customer then gets a sign-in dialog,
and the request is sent as soon as they sign in. It appears in the admin dashboard and on the
customer's own dashboard, which lists requests only.

## Sign in

`/login` has three tabs — Customer, Driver, Admin — backed by the seeded demo accounts below.
Pick the tab that matches the account; signing in with valid credentials under the wrong tab
returns the generic 401 for bad credentials. Sessions are database-backed tokens with a 24 hour
TTL, sent to browsers as an httpOnly cookie; only the user profile is kept in `localStorage`
under `oma.auth`.

| Role | Username | Password |
| --- | --- | --- |
| Customer | customer | customer123 |
| Driver | employee | employee123 |
| Admin | admin | admin123 |

Dashboards live at `/dashboard/customer`, `/dashboard/driver`, and `/dashboard/admin`.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Liveness check |
| GET | `/api/services` | Active services, ordered, with their booking form fields |
| GET | `/api/areas` | Service areas |
| POST | `/api/booking/check` | Validates a booking without saving it |
| POST | `/api/customer/requests` | Creates a booking request (customer sign-in) |
| POST | `/api/enquiries` | Contact form submission |
| POST | `/api/auth/login` | Role-based sign-in, returns `{ token, user }` |
| GET | `/api/auth/me` | Current user, requires the session cookie or `Authorization: Bearer <token>` |
| POST | `/api/auth/logout` | Invalidates the session token |

`POST /api/auth/login` takes `{ role, username, password }` and returns `401` for bad
credentials, including when the credentials are valid but the account's role differs from the
selected tab, `403` when the account is switched off, and `400` with per-field `details` when
input is missing.

`POST /api/enquiries` validates server-side and returns `400` with a per-field `details`
object when input is invalid:

```json
{
  "error": "Validation failed",
  "details": {
    "email": "Enter a valid email address",
    "message": "Add a little more detail, at least 10 characters"
  }
}
```

A successful submission returns `201` with a reference:

```json
{ "ok": true, "reference": "ENQ-00001" }
```

## Content

Service names, taglines, descriptions, rates, and inclusion lists are stored in the database.
Edit them in `server/scripts/setup.js` before the first setup, or directly in the `services`
table afterwards.

Photography lives in `client/public/images` and is served from `/images/...`. The original
five photos are from Unsplash under the Unsplash licence. `service-rental.jpg` and
`service-carwash.jpg` are public-domain (CC0) images from rawpixel. Both are credited in the
site footer.

`client/public/images/vehicle-icons/` holds the Hatchback, Sedan, SUV, Manual, and
Automatic icons shown on the booking form when no crop is uploaded. The car bodies are
from IconOven and the gear levers are from Tabler Icons, both MIT licensed with
attribution kept in that folder's `LICENSE.txt`.
