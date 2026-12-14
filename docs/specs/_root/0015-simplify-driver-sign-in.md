# 0015. Simplify Driver sign in

**Date**: 2026-12-12

**Status**: Accepted

## Summary

Drivers enter their email or mobile number and a separate password. Each login contact identifies one Driver account, and drivers may share a name. Local demo drivers get login mobile numbers so they can use the same form.

## Context

The Driver tab from spec 0014 asks drivers to pick Username, Mobile number, or Email address before signing in. Drivers approved through hiring already have login contacts. Drivers created by an admin and the seeded demo drivers can currently have both login contact fields empty.

The current local accounts are dummy data and can be updated. The database already has unique login email and mobile columns. It also stores a repeatable human name in `display_name` and a separate unique account key in `username`.

## Requirements

- **AC-1**. The Driver tab shows one **Email or mobile number** field and a separate required **Password** field. Drivers can enter either contact directly. The Customer and Admin tabs and the booking popup keep their existing forms.
- **AC-2**. A driver can sign in with any stored login email or mobile number and the correct password. Email case and accepted Indian mobile formatting do not change which account is selected. A staff username or display name alone cannot sign in through the Driver form.
- **AC-3**. Each normalized login email and each normalized login mobile identifies at most one Driver account. A matching username on any account cannot shadow that contact. The Driver path never opens a Customer or Admin account. Unknown contacts, wrong passwords, and credentials from another role return the same generic `401`. A correct password for a deactivated Driver still returns the current `403` office message.
- **AC-4**. Demo Driver accounts can sign in on both a fresh setup and an existing local demo database after setup runs. The development form prefills the main demo Driver's seeded mobile number. Rerunning setup preserves existing passwords and first sign in state when adding missing login contacts.
- **AC-5**. An admin can create a Driver with a name, at least one unique login contact, and the existing password and service fields. An admin can also assign or correct login contacts for an existing Driver. Two drivers can share a display name. Invalid or duplicate login contacts produce a field error and leave the account and service assignment unchanged.
- **AC-6**. The form sends one identifier without a method flag. Existing explicit employee sign in API calls and password recovery continue to work. Customer and Admin sign in and employee profile contact editing retain their current behavior.

## Options considered

### Option 1. Require a login contact in the Driver form

Update the localhost demo data and provision login contacts through the existing admin employee form. The Driver sign in form has two fields and the server looks up one account. New drivers created outside hiring need a login contact before the office can create their account.

### Option 2. Keep a separate staff username sign in link

A second form would let username only accounts keep signing in without preparing their contacts. Current accounts are dummy data, so the extra form would serve a need that can be handled in local setup and admin provisioning instead.

### Option 3. Accept staff usernames in the same field

This would preserve the current untyped username fallback. The label would hide a supported input and a numeric username could overlap a login mobile, requiring the server to decide which account the driver meant.

## Decision

**Chosen option**. Require an email or mobile login contact in the Driver form. The form has no staff username route. Seed the existing demo drivers with login mobiles and use the admin employee form to set login contacts for manually managed drivers.

## Rationale

The two supported contact formats are distinct, and storing a canonical value for each makes a lookup deterministic. Reusing the current login contact columns and password check keeps the change inside existing account flows. A unique internal username still supports existing account references while `display_name` remains free to repeat.

## Feature design

### Driver form and sign in

Use a Driver specific translation key for **Email or mobile number**, with English, Telugu, and Hindi text. Keep a text input with `autocomplete="username"` so password managers recognize the sign in identifier. Remove the sign in method controls and send `role: 'employee'`, `identifier`, and `password` to `POST /api/auth/login`. Keep the existing identifier error and focus wiring. For this request shape an empty identifier returns **Enter your email or mobile number**.

For untyped employee identifiers, trim the input. An email recognized by `normalizeLoginEmail` matches `login_email`. An Indian mobile recognized by `indianMobileDigits` matches `login_mobile` as ten digits. Hiring and admin provisioning store the same canonical forms. Scope both lookups to `role = 'employee'`. Use the current dummy password check on a miss, the normal password check on a match, and the current session creation after validation. Apply the employee role guard before returning any account status, including on explicit employee API requests. Keep the current rate limits and generic failure response. Preserve the explicit `identifierType` and legacy `username` request shapes for existing API callers. The Driver form sends neither. Recovery keeps its current form and channel selection.

### Contact provisioning

- **Admin employee form.** Add **Login email** and **Login mobile number** to create and edit. These values populate `users.login_email` and `users.login_mobile` independently of profile `email` and `phone`. Use the submitted employee name for `display_name`. Generate a unique internal `username` for new accounts using an `emp_` prefix and random suffix. Keep existing internal usernames on edits. Preserve first sign in password rotation and the current service assignment behavior.
- **Admin API.** Return `loginEmail` and `loginMobile` in the authorized employee list and create or edit response. Accept both fields on `POST /api/admin/employees` and `PUT /api/admin/employees/:id`. Validate any supplied login contact with the same normalizers as Driver sign in. On edit, omission keeps the saved contact and an empty value clears that contact. Require at least one contact on create and after edits that change login contacts. Existing contactless rows can still be edited by callers that omit both login fields. Report a contact conflict against its field and keep the write in the existing employee transaction. Use the current unique indexes to handle concurrent writes.
- **Local demo data.** Use the existing demo fixture phones for `employee`, `ravi`, and `sana`, normalized to ten digits. In the existing demo seed path, set `login_mobile` on new rows and fill it on existing seeded Employee rows with neither login contact, preserving account IDs, saved passwords, and service links. If a fixture key is already held by another account, report the conflict and leave that account's contact intact. The main demo form prefill uses `9000011111` and the existing seeded password. For any other local dummy drivers, assign a fixture contact through the admin employee form before testing the new login.

### Critical test scenarios

- Verify the exact Driver label, required password, request without a method flag, and preserved Customer, Admin, booking, and recovery behavior. Covers AC-1 and AC-6.
- Sign in with normalized email and mobile for a hired Driver and an admin created Driver. Try a duplicate display name, a matching numeric username, an inactive account from another role, and a deactivated Driver. Check that unknown contacts and incorrect passwords return the same response. Covers AC-2 and AC-3.
- Run demo setup on a fresh and an existing isolated local database. Repeat it and confirm that demo credentials and existing account state are preserved. Covers AC-4.
- Create and edit drivers with one or two login contacts. Try duplicate contacts, variants of the same number, concurrent writes, and clearing the last contact. Check that failed writes preserve account and service data. Covers AC-5.

## Build plan

Build on a tree with the spec 0014 hiring and typed authentication changes.

1. Deliver the email and mobile sign in path for existing hired drivers. Update the Driver form and translations, switch the employee lookup, and add client and server coverage for role boundaries, error responses, and existing API callers. Covers AC-1, AC-2, AC-3, and AC-6.
2. Add login contact provisioning to the admin employee form and API. Verify that a newly created driver and a driver whose contact was assigned later can sign in. Covers AC-2 and AC-5.
3. Update the demo seed and development prefill. Run setup and both test suites against their appropriate local databases. Covers AC-4 and AC-6.

## Consequences

Drivers sign in with two fields and can have the same name. Before deploying to an environment with real drivers, count active Driver accounts without a login contact and provision one for each before switching the form. The current localhost data can use the demo seed and admin provisioning. The database schema and environment settings already support this design.
