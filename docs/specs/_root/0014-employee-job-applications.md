# 0014. Employee job applications

**Date**: 2026-12-12

**Status**: Accepted

## Summary

Applicants choose a job, complete its form, and verify their mobile number and email before sending their application and documents. An admin approves the application to activate the employee account. The applicant receives an approval email and uses **Forgot password?** with either verified contact to choose their first password.

## Context

The employee sign in tab currently says Driver. It offers sign in and password recovery. Employee accounts are created by admins and require one service assignment. Employee sign in currently looks up usernames, and password recovery sends email.

Hiring needs its own records. Admins must be able to change the questions for each job while preserving the answers and documents they have already received. The job an applicant selects also needs a clear link to the service the employee may work on after approval.

## Requirements

- **AC-1**. Only the employee sign in tab shows the small **Create an account** link below the form. It opens `/apply`, where the applicant chooses an open job before seeing its form. Verify both mobile and email before accepting a submission or reserving a pending application. A saved application displays **“Your application is waiting.”** and grants no employee access.
- **AC-2**. Super admins can add, edit, open, and close jobs and link each job to one service. For each job they can add, edit, remove, and reorder questions and document requests, set labels and choices, and mark each custom field required or optional. The form always collects name, mobile number, and email so an approved applicant can use either contact for access.
- **AC-3**. The server validates the submitted form and files against the selected job and form revision. An older submission keeps the job title, questions, answers, and document labels it used. Closing a job stops new submissions and leaves existing applications available for review. When a form changes during entry, keep answers and selected files whose field IDs still exist and which pass the revised rules. Tell the applicant which fields need attention before submitting again.
- **AC-4**. Super admins can see pending applications, read the saved answers, download documents privately, and approve or reject each pending application. Approval creates one active employee account, assigns one service, and queues one approval email. Repeated approvals return the same account. Rejected and pending applications have no employee accounts.
- **AC-5**. Approved applicants can use **Forgot password?** on the employee tab with either mobile or email. The reset goes to that contact by SMS or email. The same flow sets a first password or resets an existing one. After setting a password, the employee can sign in using either contact. Existing username sign in and customer and admin flows keep their current behavior.
- **AC-6**. Development demo setup creates one open, editable job linked to the seeded Driver Assist service. The form includes the three contact fields, a driving experience question, and a driving licence upload. Rerunning setup preserves the job, its open or closed state, and all admin edits.
- **AC-7**. Expire applications that are still pending after 180 days. Delete documents 90 days after approval, rejection, or expiry. Remove application answers and contact details 12 calendar months after that decision or expiry.

## Options considered

### Create the account on approval

Keep applications separate until review. Approval provisions the employee and lets the applicant choose a password through the existing recovery entry point. Pending applicants stay outside employee authentication and dispatch. This requires extending recovery to deliver employee resets by SMS and to resolve employee contact details.

### Create an inactive account on submission

Reserve a login identity as soon as the user applies. This gives applications a stable user record early, but adds inactive users to account management and makes applicant records depend on employee authentication before review.

## Decision

Use a separate hiring flow and provision the employee on approval. Reuse MariaDB, the existing employee service assignment rules, and the existing email and SMS delivery configuration. Keep documents in bounded private database records so the application and its files can save together and deploy on the current hosting setup.

## Rationale

The employee role has permissions that are independent of the profile verification flag. Keeping pending applicants outside the employee table avoids making hiring decisions depend on that flag. Saving approval, the employee, the service assignment, and the queued approval email together keeps retries from creating duplicate accounts or duplicate queued emails.

## Feature design

### Records and states

| Record | Key fields and relationships |
| --- | --- |
| Hiring job | ID, title, description, open or closed state, one service ID, current revision, ordered field definitions with stable IDs, timestamps, optional unique demo key. New jobs start closed. |
| Application | ID, job ID, submitted revision, snapshot of job title, original service ID and label, and field definitions. Save verified mobile and email, name, answers keyed by field ID, state, submitted and closure times, reviewer, approved service ID, and optional uniquely linked employee ID and approval notification ID. |
| Application document | ID, application ID, field ID, safe filename, detected media type, byte count, and file bytes. One file per document field. |
| Contact verification | Short lived records scoped to the application attempt and normalized destination. Each channel has a hashed code, expiry, attempt count, and verification time. |
| Submission attempt | Unique job ID and random attempt key pair, canonical payload digest, and saved generic success. Remove the digest and attempt record when the associated application's personal data is purged. |
| Employee and approval email | The employee uses the existing user and service assignment records. Approval inserts one email in the existing `notifications` queue in the same transaction and saves that row's ID on the application. |

An application starts pending and can move once to approved, rejected, or expired. Closing or editing a job leaves its existing applications available for review. Show the service saved on the submission and check that it is still available in the approval transaction. If unavailable, require the reviewer to choose an available replacement. Save the final service ID on the application and audit the decision. A new hire starts offline and uses the existing availability controls.

Name, mobile, and email stay required on every job. Admins can edit the labels and help text for these fields. Custom field types are short text, long text, number, date, single choice, multiple choice, checkbox, and document. A form can contain up to 30 fields, including up to three document fields. Accept PDF, JPEG, and PNG with a limit of 5 MiB per file and 10 MiB combined. Apply a separate request size limit before processing file bytes.

Use `indianMobileDigits` and `normalizeLoginEmail` for the new hiring contacts. Send a separate code to each normalized destination. Use short expiry, send and guess limits, and single use proof at submission. A contact edit invalidates its proof. Bind verified contacts to the same application attempt and recheck both in the submission transaction. Purge expired proof records and keep code values out of logs. Use the existing email and SMS delivery configuration.

Enforce one pending application per job and normalized mobile, and separately per job and normalized email, with database uniqueness active only in the pending state. A rejected or expired applicant can apply again. At approval, reserve both login contacts using the existing account uniqueness rules in the same transaction as account creation. Conflicts with existing accounts, including a concurrent approval for a different job, leave the application pending with a clear admin error. The admin can reject a duplicate and make any authorized service change through existing employee management. Applications never merge accounts or change an existing account.

### Submission retries and email status

Bind a random client attempt key to the selected job and the canonical submitted payload, including the revision, normalized contacts, answers, and digests of files and their submitted names. On an exact replay, return the saved generic success before checking current job state or proof expiry. Return `409` if that job and key are reused with different content. Use a fresh key and verify contacts for a revised submission after a saved outcome. For a concurrent verified submission blocked by pending uniqueness, store the same generic success against its own key and link it to the existing pending record internally. Save the outcome, application, and files atomically.

The decision response and admin detail read email status from the saved notification ID. Show queued, accepted by provider, or failed or skipped as appropriate. Provider acceptance does not confirm inbox delivery. Let the notification worker retry according to its existing policy. A repeated approval returns the recorded decision without queuing a second email. Recovery remains available through either verified contact when the approval email fails. When routine notification cleanup removes the row, display that delivery history has expired.

### Interfaces

| Interface | Inputs and results | Access |
| --- | --- | --- |
| `GET /api/hiring/jobs` and `GET /api/hiring/jobs/:id` | List open jobs with pagination. Return the selected open job with its public field definitions and revision. Closed or unknown jobs are unavailable. | Public |
| `POST /api/hiring/verification/send` and `POST /api/hiring/verification/check` | Send a code for job ID, attempt key, channel, and destination. Check a submitted code against the same challenge and mark that contact verified for this attempt. Return a generic send result and a clear error for invalid or expired codes. | Public, with per contact and IP limits |
| `POST /api/hiring/applications` | Submit job ID, revision, attempt key, verified contacts, answers, and files as multipart form data. Return the same generic waiting response on an exact replay or verified pending duplicate. Return field errors, `413` for size limits, or `409` for a stale form, closed job, or changed payload under the same key. | Public, with rate limits |
| `GET` and `POST /api/admin/hiring/jobs`, `PATCH /api/admin/hiring/jobs/:id` | List with pagination, create, and edit job details, service, state, or form. Require the revision on edits and return `409` for stale writes. | Super admin |
| `GET /api/admin/hiring/applications` and `GET /api/admin/hiring/applications/:id` | List with pagination and filter by job and state. Detail returns the saved form, answers, file metadata, and review state. | Super admin |
| `GET /api/admin/hiring/applications/:id/documents/:documentId` | Check the document belongs to the application, then return it as a private attachment. Return `404` for a missing, purged, or mismatched document. | Super admin |
| `POST /api/admin/hiring/applications/:id/decision` | Accept approve or reject, with an optional replacement service when the original is unavailable. Return the saved decision and, when approved, the employee ID and email delivery state. An opposite decision after review returns `409`. | Super admin |
| Existing `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, and `POST /api/auth/login` | The employee tab sends an explicit identifier type for username, mobile, or email. The server limits these lookups to employees and checks the matching column. Keep legacy username paths and their current delivery behavior. Mobile and email recovery use the verified stored destination for the selected channel. Keep recovery responses generic and reset tokens short lived and single use. | Public, with existing rate limits extended to cover employee contact identifiers |

### Value sources and account setup

| Value | Source |
| --- | --- |
| Job options, labels, and required fields | Current open hiring jobs and their saved field definitions. |
| Review answers and document labels | Application snapshot and its attached documents. |
| New employee name and login contacts | The application's required name and two verified, normalized contacts. Generate a unique internal username and save the contacts in `login_mobile` and `login_email` using existing uniqueness constraints. |
| Initial credential | An inaccessible random password stored only as a hash. The employee chooses the usable password through recovery. Consume the recovery token and update the password together. |
| Approval email | The approved application's email address. The message links to employee sign in and explains **Forgot password?**. |
| Approval email status | The `notifications` row linked from the application. |
| Recovery destination | The employee's saved email or mobile, selected by the identifier they entered. A mobile reset goes through the existing SMS delivery configuration. |

### Access and document handling

Check the super admin role explicitly for hiring reads and writes. The existing admin guard allows some read only roles to reach GET routes, so cover direct document requests in the permission tests. Validate file type from contents, use safe names, and send downloads as attachments with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Keep documents outside public assets. Log review and download events without file contents, contact data, or reset secrets.

Use the existing scheduled retention worker. At 180 days after submission, close a still pending application as expired with its scheduled expiry time as the closure time. The approval endpoint enforces the same deadline even when the worker is late. At 90 days after closure, delete documents and their filenames and file metadata. At 12 calendar months after closure, remove the applicant name, contact details, answers, and submission digests. Keep job ID, outcome, timestamps, reviewer ID, and the employee link where applicable. Employee account records follow their own lifecycle. Audit entries retain action and record IDs without applicant contact data or file details.

Keep at least seven daily database backups, consistent with the runbook. Use a rolling 30 day maximum for backup copies containing hiring data, apply the retention sweep before reopening a restored app, and include off host copies in the expiry policy. Verify email and SMS delivery and the production backup expiry setting before release.

### Critical test scenarios

- Start from the employee tab, submit the demo form with a licence, approve it, and set a password using SMS. Sign in with email, then reset with email and sign in with mobile. Verify **AC-1**, **AC-4**, **AC-5**, and **AC-6**.
- Edit and close a job while an applicant fills out its form. Verify stale submission handling, saved history, and document validation under **AC-2** and **AC-3**.
- Repeat submissions with the same and different payloads after a form edit or closure. Race two verified submissions and two approvals, including for different jobs with the same contacts. Verify one pending application per job and contact, one employee, and one approval email under **AC-3** and **AC-4**.
- Try opening a private document as a signed out visitor, applicant, employee, and each admin role. Verify **AC-4**. Check that unknown, pending, rejected, and approved identifiers receive the same recovery response and that only eligible accounts get a token. Verify **AC-5**.
- Try submitting without both proofs, with an expired code, and after changing a verified contact. Verify **AC-1**. Simulate approval email failure and complete recovery anyway. Verify **AC-4** and **AC-5**.
- Advance a test clock across each retention deadline and verify the scheduled sweep deletes the intended data and preserves the review outcome. Verify **AC-7**.

## Build plan

1. Add the hiring records and demo seed. Build the admin job and form editor, revision checks, and the job chooser. Verify **AC-1**, **AC-2**, **AC-3**, and **AC-6**.
2. Add contact verification and form submission with bounded file handling and retry protection. Build the review queue, historical form detail, and private downloads. Verify **AC-1**, **AC-3**, and **AC-4**.
3. Add approval and rejection, transactional employee creation and email queueing, and recovery and sign in by either contact. Verify **AC-4** and **AC-5**.
4. Add the retention sweep and record backup expiry and restore handling in the runbook. Exercise the full journey with isolated test data. Verify **AC-1** through **AC-7**.

## Consequences

Admins can update hiring forms without a deployment, and older applications stay readable. Private files increase database and backup size. SMS recovery depends on the configured delivery provider, so deployment needs a successful delivery check for both channels.
