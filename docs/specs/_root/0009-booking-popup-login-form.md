# 0009. Booking popup sign up

**Date**: 2026-12-08

**Status**: In Progress

## Summary

Add a **Sign up** choice inside the booking popup for new customers. A visitor can create a customer account with their full name, mobile, password, and optional email, sign in automatically, and continue the same booking without submitting it. Returning visitors can still sign in with their mobile or email and password, and existing username sign in keeps working. Contact checking and password recovery stay out of this change.

## Context

The booking page gates unsigned visitors behind the existing Sign in popup from spec 0008 (visitor centric entry, gated booking form, and saved trip contacts). That popup only signs in an existing customer by username and password. A visitor who has no account must leave booking or ask the office to create one. Scope item 13 asks for **Sign up** beside **Sign in** in the same popup. Only new customers use this form. They provide their full name, mobile number, and password, with email optional. Returning customers enter their identifier and password. Phone verification and password recovery are deferred.

Customer accounts today live in `users` with a required unique `username`, a `display_name`, an optional `phone`, a role, and generic activation. Spec 0008 uses the signed in account phone for self bookings when valid, and saved contacts are separate rows under the customer. Login identifiers must therefore never silently merge a new account with a staff account, a legacy username, or a saved contact. Staff and admin accounts share the same `users` table, so any mobile and email sign in must stay scoped to customer accounts unless a separate staff decision allows broader lookup.

## Requirements

**User stories**:
- As a visitor in the booking popup, I want to create an account so I can finish my booking without leaving to ask the office for an account.
- As a returning customer, I want to sign in with my mobile or email so I do not need a username set for me.
- As an existing customer with a username, I want my current username sign in to keep working so nothing I already use breaks.

**Acceptance criteria** (the contract, each criterion is IDed and independently checkable):
- **AC-1**: In the booking entry popup, the visitor sees **Sign in** and **Sign up** choices. Selecting **Sign up** shows the new customer form in the same popup without closing it or navigating away.
- **AC-2**: The create form collects required full name, mobile, and password and optional email. A customer can enter an Indian mobile number without a country code. The form has one mobile input and shows no country code choice, prefix, or hint. It shows inline errors with nothing submitted when validation fails.
- **AC-3**: On successful creation, the server creates one active customer account, returns a usable session token, the client signs in through the existing auth context, and the original booking route and filled booking data are kept. The booking flow loads with normal draft and step rules. Account creation sends no booking request. The send and recovery dialogs keep their existing sign in behavior.
- **AC-4**: A returning customer can sign in with mobile or email plus password. Existing username plus password sign in keeps working unchanged. Wrong credentials return the existing generic invalid sign in response without revealing which field failed or whether the account exists.
- **AC-5**: The server rejects a create request whose mobile or email is already registered as a sign in identifier or matches a reserved username, returns a clear field error for that field, creates no account or session, and keeps the visitor signed out and on the create form. All other server failures return a generic error without creating a partial account.
- **AC-6**: Each normalized mobile and each normalized email can identify at most one new customer account. The create path never sets an existing username, reuses a profile contact, links a saved trip contact, sends a code or email, or offers password recovery.
- **AC-7**: Only the new customer can see or use the new account session and its saved contacts. Switching accounts never shows the previous account contacts or runs a pending create action under the new account.

## Options considered

### Option 1: Add nullable unique mobile and email login fields on users, scope them to customers, keep username sign in

Add `login_mobile` and `login_email` columns to `users` as nullable unique values. Registration writes full name to `display_name`, stores the entered mobile in `phone` and its digits in `login_mobile`, stores the trimmed email in `login_email`, and assigns a generated username that can never collide with a legacy username. New sign in accepts either mobile or email plus password, and registration rejects values that already belong to another customer.

**Pros**:
- Keeps one account table and one customer row per person, so saved contacts and booking ownership stay unchanged.
- MySQL unique keys enforce one account per mobile and per email under concurrent creates.
- Username sign in, session handling, and booking auth boundaries stay untouched.
- No account merging is needed, and no contact is linked or promoted.

**Cons**:
- A second migration must add the sign in columns, and legacy accounts stay username only until a later spec adds their identifiers.
- A generated username exists even though visitors never type it.

### Option 2: Put login identifiers on a separate credential table

Keep identifiers in a new table linked to `users`, with unique mobile and email rows and password hash there.

**Pros**:
- Keeps account details and credential details separated.

**Cons**:
- Needs a new table, a new join in session and login paths, and a port of password checking, for no benefit at this scale.
- Creates a separate lifetime and migration for a one to three row relationship.

### Option 3: Reuse phone and add a free form email field without uniqueness

Store the mobile in the existing `phone` column and accept email as an unindexed display field stored without uniqueness.

**Pros**:
- Needs almost no schema change today.

**Cons**:
- Cannot enforce one account per mobile or email, so duplicate accounts and ambiguous sign in appear under races.
- Sign in by email needs a scan or a later fix, and uniqueness checks in app code are not reliable.

## Decision

**Chosen option**: Option 1: Nullable unique mobile and email login fields on users, scoped to customers, with username sign in preserved.

Add two nullable unique columns to `users` for new customer accounts. Registration always creates a customer row with a generated username, the contact fields filled, and an active status, then opens a session. Keep the legacy username request and lookup. Add a customer identifier request that checks the username first, then looks up one normalized customer mobile or email. The popup create form lives inside the existing dialog and uses the same signed in callbacks as sign in.

## Rationale

The product must not break legacy username sign in, must not connect saved contacts to accounts, and must keep booking checks and submissions bound to the verified customer. Option 1 meets all three with one additive migration, database enforced uniqueness, and no new table or merge logic. Option 2 adds a table and login join without a scale reason, and Option 3 cannot enforce the one account per mobile and per email rule this spec promises (AC-6). Scoping mobile and email sign in to customer accounts avoids exposing staff and admin accounts through a public lookup.

## Feature design

### Popup and create form

The existing `LoginDialog` gains a mode state inside the same `dialog` element: `signIn` (default) and `create`. A visible control under the sign in form reads **Sign up**. Selecting it swaps the form contents, moves focus to the first create field, and keeps `serviceName`, the `entry` mode copy, and the close behavior. A control on the create form reads **Back to sign in**. The dialog title and form submit button read **Sign up** in create mode. Error display reuses the existing alert region. The pending state disables both forms.

Fields in create mode:
- Full name: required text, saved to `display_name`, max 120 chars.
- Mobile: one required telephone input for customers in India. Show the label **Mobile number** with no country code choice, prefix, or hint. Accept an Indian mobile number entered without a country code. Use the existing `isBookingPhone` validation and keep the visitor's trimmed formatting in `phone`. Use `phoneDigits` for `login_mobile`. Add no prefix automatically.
- Email: optional email input, max 190 chars (fits `VARCHAR(190)` against the `utf8mb4_unicode_ci` collation), trimmed and lowercased before storage and lookup. A non empty value must match a simple email pattern (one `at` sign, non empty local and domain, a dot in the domain).
- Password: required, min 8 chars, max 64 chars. No other policy in this spec.

The client validates fields before sending. Field errors show under their own input and use the same field error styling as the booking form. The server revalidates every field and returns `{ error, details }` with the same shape as login validation. Error text stays generic on the server for credential failures and specific only for duplicate mobile or email (AC-5).

### Username assignment

The server generates the `username` for every new account. Use `customer_` followed by 32 lowercase hex characters from 16 random bytes. On a duplicate username key, retry with a fresh random value up to five times. If all retries fail, return a generic error without creating an account. A legacy username is any value already present in `users.username` before this release, including admin, employee, and customer names. The server never accepts a username from the client.

### Data model sketch

Alter `users` with two nullable columns (DDL only, additive, no backfill):
- `login_mobile VARCHAR(20) NULL` for ASCII digits, unique key `uniq_users_login_mobile`.
- `login_email VARCHAR(190) NULL`, unique key `uniq_users_login_email`.

Define the columns and keys in `server/sql/schema.sql` for new databases. In `server/scripts/setup.js`, add each missing column and each missing index for existing databases so rerunning setup can finish an interrupted migration. Existing rows keep `NULL` for both columns, so legacy accounts are unaffected. New customer rows always set `login_mobile` to the digits of the trimmed mobile and `login_email` to the trimmed lowercased email or `NULL` when omitted. `phone` is also set to the same trimmed mobile for spec 0008 self booking use. `display_name` is the trimmed full name. `role` is `customer` and `is_active` is `1`. `username` is the generated value. `password_hash` is the existing scrypt format from `hashPassword`.

Uniqueness in MySQL allows many `NULL` values, so two legacy rows can both have `NULL` without conflict, while a second non null mobile or email fails with a duplicate key error. The create handler maps that error to the matching field error.

### API surface

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/auth/register` | POST | `name` string req, `mobile` string req, `email` string opt, `password` string req | `token`, `user` (same shape as login) | none | `400` field errors, `409` duplicate mobile or email, `500` generic |
| `/api/auth/login` | POST | `role`, one of `username` or customer only `identifier`, `password` | `token`, `user` | none | `401` generic invalid sign in, `403` role mismatch or inactive |

Continue accepting `username` from existing callers for all roles. Accept `identifier` for the customer role only, up to 190 characters after trimming. Reject requests that send both. Check for an exact username under the existing database collation first. If found, use the existing password and role checks with no fallback. Otherwise, use the lowercased email key for valid email input or the digits key for valid mobile input, and require a customer row. Each branch selects at most one account. Use the same response and `publicUser` fields.

Registration flow in one handler:
1. Validate all fields. On failure return `400` with `details` and create nothing.
2. Check each normalized sign in key against its login column and legacy usernames in all roles. Compare email using the username collation and compare usernames that pass the mobile rule by digits. Return `409` for the conflicting field. Profile and saved contact values do not reserve a sign in key.
3. Generate a username per the rule above.
4. Hash the password with the existing `hashPassword`.
5. Insert the customer row. On a duplicate mobile or email key, return `409` for that field. On a duplicate username key, use the generation retry above. On any other database error, return a generic `500` and create no session.
6. Call the existing `createSession` and return `{ token, user }`.

The register route is added to `server/src/routes/auth.js` beside login. It does not touch booking, contacts, or payment routes.

### Client continuation

`LoginDialog` calls `api('/auth/register', ...)` with the create body. On success it reuses the exact success path of sign in: guard on `closed.current`, call `signIn({ token, user })` from the auth context, then call `onSignedIn(token, user)`. In entry mode, `BookPage` drops the gate and mounts `BookingFlow` on the same booking URL with normal draft and step rules. Offer creation only when `mode` is `entry`. Before applying the registration result, also check that the authentication state has stayed signed out since submit. Ignore the response if a different session became active. Send and recovery use sign in only. The existing `closed.current` guard prevents applying a late result after close. If the insert succeeded but the visitor closed the dialog or lost the response, they can reopen it and sign in with the credentials they entered.

Sign in changes from a username input to one **Mobile, email, or username** input. The same field supports all three. The booking dialog sends `identifier` with `role: 'customer'`. Add the same field and payload to the customer tab of `LoginPage` so customers can also return through the standard sign in page. Staff tabs continue sending `username`. The input keeps `autoComplete="username"` for password manager compatibility.

Contact and profile isolation (AC-6, AC-7): registration reads no contact table, sets no contact, and does not merge rows. Saved contacts keep their `customer_id` ownership. A new account starts with an empty contact list. No email or phone code is sent, no recovery link is offered, and no field asks for a username.

### Value sourcing

| Action | Value produced / displayed | Source |
|---|---|---|
| Show create form | Full name, mobile, email, and password labels | This spec, field rules above |
| Create account | `display_name` | Trimmed `name` input |
| Create account | `phone` and `login_mobile` | Trimmed `mobile` input and its digits, respectively |
| Create account | `login_email` | Trimmed lowercased `email` input, or `NULL` when empty |
| Create account | `username` | Server generated `customer_` value, never a client input |
| Create account | `password_hash` | Existing `hashPassword(password)` |
| Create account | Session `token` and `user` | Existing `createSession(newId)` and `publicUser(row)` |
| Sign in | `token` and `user` | Existing `createSession` and `publicUser`, resolved by the `identifier` lookup |
| Continue booking | Original booking route and filled data | Existing `onSignedIn` callback and router URL from spec 0008 |

### Key invariants

- One `login_mobile` belongs to at most one `users` row; one `login_email` belongs to at most one `users` row. Only customer accounts created through this popup set these columns.
- A generated username never equals a legacy username and never comes from the client.
- Registration never creates a session for a row that failed to insert, and never inserts a partial row on field validation failure.
- Mobile and email sign in resolve customer accounts only. Staff and admin accounts sign in by username through the existing path only.
- Plain passwords are never stored, logged, or returned. The existing scrypt format is the only password storage.
- Registration neither reads nor writes any trip contact row.

### Security model

Registration and login are public entry points and must not leak account existence for credential failures. Login failure responses stay the generic `Invalid username or password` text regardless of whether the identifier exists. Duplicate mobile and email return field errors only on registration, where the visitor just typed the value, so registration can reveal that an identifier is reserved. Keep the message the same for an existing login key and a legacy username. Rate limiting and lockout are out of scope for this spec, matching the current login behavior. Passwords are hashed with the existing scrypt helper, sessions use the existing in memory store, and booking endpoints keep their existing customer session checks from spec 0008.

### Configuration required

None. No new environment values or credentials.

### Critical test scenarios

- Happy path: open `/book` signed out and choose **Sign up**. Confirm the mobile field shows no country code choice, prefix, or hint. Create an account with full name, a local Indian mobile number without a country code, and password, leaving email blank. Check that the popup signs the customer in and resumes the booking route with its normal draft and step rules. Verify there is no booking request and no create option in send or recovery. Verifies **AC-1**, **AC-2**, **AC-3**.
- Failure case: create with a mobile already owned by another customer, then with an email already owned by another customer, and with an invalid password length. Confirm field errors, no account, no session, and staying on the create form. Verifies **AC-2**, **AC-5**.
- Auth/permission: sign in a new customer by mobile, by email, and a legacy customer by username. Check that equivalent mobile formats resolve to one key, and that a legacy username collision cannot claim another sign in key. Confirm wrong password returns the generic invalid response, staff accounts stay unreachable by mobile or email, and a new account starts with an empty contact list. Verifies **AC-4**, **AC-6**, **AC-7**.

## Migration plan

**Strategy**: additive schema, no backfill, no data transform.

**Phases**:
1. Add nullable `login_mobile` and `login_email` columns with unique keys to `users` through the idempotent schema setup. Deploy before or with the app code; the new login handler expects both columns even when no accounts have registered.
2. Deploy the register route, popup create form, and identifier login together.

**Rollback**: reverting the app code leaves the two nullable columns in place. Existing accounts keep working by username, and customers created during rollout lose self service sign in until the new code is restored because they have no known username. Keep the account data and restore compatible sign in before reopening registration.

**Risks**: a legacy account that later gets a mobile or email assigned by another change could collide with a new account. Accept the unique key error as the guard and resolve by hand at the office until a later spec assigns identifiers to legacy accounts.

## Build plan

1. [x] Extend the schema with nullable unique `login_mobile` and `login_email`, keep `username` unique, and generate customer usernames that never collide with legacy values. **AC-5**, **AC-6**.
2. [x] Add `POST /api/auth/register` with full field validation, duplicate checks, scrypt hashing, and session creation, and change `POST /api/auth/login` to resolve mobile, email, or username within customer accounts. **AC-3**, **AC-4**, **AC-5**.
3. [x] Add the **Sign up** mode inside the existing `LoginDialog` with required name, mobile and password, optional email, inline field errors, and the shared `signIn` and `onSignedIn` continuation. Use **Mobile, email, or username** in the booking popup and the customer tab of the standard sign in page. **AC-1**, **AC-2**, **AC-3**, **AC-4**.
4. [x] Verify account isolation: no contact link or promotion, empty contact list for new accounts, and pending create actions never running under a switched account. **AC-6**, **AC-7**.
5. [x] Remove the country code hint from the sign up mobile input and verify sign up with a local Indian mobile number. **AC-2**.

## Consequences

**Positive**:
- Visitors can create an account inside the popup and finish booking in one visit.
- One mobile and one email per customer account is enforced by the database, so duplicate accounts cannot appear under concurrent creates.
- Legacy username sign in, saved contacts, booking checks, and payment recovery keep their existing behavior.

**Negative / tradeoffs**:
- Legacy customers remain username only until a later spec assigns them mobile or email and adds recovery. They cannot use account recovery today.
- The generated username is invisible to customers, so office staff must match accounts by name, mobile, or email.
- An unverified mobile or email is a login identifier and contact detail only. The first registrant can reserve someone else’s contact value, and the contact value provides no proof of ownership.

**Neutral**:
- Two nullable columns and two unique indexes are added to `users` with no backfill. Existing rows keep `NULL` values.
- Customer forms send `identifier`. Existing integrations may keep sending `username` and receive the same response shape.

## Follow-up

- [ ] Add contact checking (SMS or WhatsApp code) in a later spec before dispatch treats the entered mobile as verified.
- [ ] Add password recovery and a path to assign mobile and email to legacy accounts, including what happens when a legacy mobile or email already belongs to a new account.
- [ ] Consider rate limiting on register and login once self service accounts grow beyond office assisted setup.
