# 0012. Employee service eligibility

**Date**: 2026-12-09
**Status**: Accepted

## Summary

An admin assigns one service to each employee. A Driver Assist employee receives and can accept only Driver Assist offers. Verify the rule with fresh demo data so rollout needs no conversion of old employee records or jobs.

## Context

The admin employee form currently allows zero or several service selections. Dispatch checks whether an employee is online for the request's service. The acceptance route checks offer ownership and status, and currently skips service eligibility.

This change spans the React employee form, the Express dispatch and acceptance routes, and the MySQL employee service table. The current admin catalog contains Driver Assist. Home Help is a second service to use in an isolated test fixture. Scope item 17 uses the Beta workflow and Journey build approach.

## Requirements

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | You can create or edit an employee with exactly one service in the admin form. Creating with a missing service, or saving an empty or multiple selection, produces a service field error. A second service row for an employee is rejected by the database. |
| AC-2 | Dispatch lists only active employees who are online for the exact service on the request. A direct attempt to assign a Home Help request to a Driver Assist employee returns `409` and leaves the request and offer history as they were. The same active employee remains eligible for a Driver Assist request when online. |
| AC-3 | The employee sees only matching pending offers, including in dashboard counts. A matching current offer can be accepted. A direct attempt to accept an old offer for the wrong or missing service returns `409` without changing either status. |
| AC-4 | The demo database seeds each employee with one Driver Assist service. Each employee can change availability for their own service. Repeating setup preserves saved services and availability. |

## Options considered

1. **Keep the existing employee service table and enforce one row per employee.** This retains service IDs, availability, and the API shape. The application must still create the employee and their required service together.
2. **Store the service and availability on the user record.** This puts the assignment beside the employee account. It would also move availability into a table shared by admins and customers and change the existing service queries and fixtures.
3. **Restrict only the admin selector.** This is the smallest form change. Direct requests and existing offers could still violate the product rule.

## Decision

Keep `employee_services`. In a fresh schema, make `employee_id` the primary key, so the database accepts at most one service row for an employee. Create the required row in the same transaction as the employee. Keep the existing API arrays with one element for configured employees, and render a single service selector in the admin form.

## Rationale

The service table already holds the exact ID and availability dispatch uses. Retaining it gives MySQL a direct way to prevent a second selection, while the existing API shape keeps the availability and dashboard callers compatible. An acceptance check against the current row covers offers issued before the employee's eligibility changed.

## Feature design

| Entity | Key and relationships |
| --- | --- |
| `users` | `id` is the primary key. An employee created through the admin API has exactly one `employee_services` row. |
| `employee_services` | `employee_id` is the primary key and references `users.id`. Required `service_id` references `services.id`. Keep `is_online` with a default of `0` and keep the index on `(service_id, is_online)`. |
| `service_requests` | `service_id` identifies the job's service. A null service makes a request ineligible for new offers and acceptance. |
| `request_assignments` | `employee_id`, `request_id`, and assignment status identify the offer and its owner. |

### Admin setup and availability

Use a labeled select in the existing employee forms. Choices and labels come from the existing admin service catalog. Use the existing `serviceIds` field and validate it as a list containing one valid ID, including rejection of two copies of the same ID. Creation requires the field. On an update, omission keeps the current service if one exists. An edit with the same service preserves availability. A service change starts the employee offline for their new service. The employee availability API keeps `{ services }` and accepts updates only for the employee's assigned service.

To keep routine service edits simple, return `409` on a service change while that employee has a current pending offer. The admin can return that request to the queue through the existing action and retry the edit. Use the employee row lock already shared by admin edits, assignment writes, offer responses, and availability updates. Check the current pending offer after taking that lock. Keep the request then employee lock order in dispatch and offer responses. Existing start and complete actions continue to use the ownership and status of the accepted assignment.

### Dispatch and acceptance

Dispatch keeps its active employee, active service, online, payment, and request state checks. Match on the stored service ID. Recheck on the write, including the same employee retry path. The retry path may return the existing matching offer even if the employee has since gone offline.

Filter a current pending offer with a missing or different service out of the employee assignment query before the list limit, so it contributes to neither new offer counts nor history. Keep existing accepted and historical assignments on their current display paths. On accept, check the same stored service match inside the existing transaction after locking the request and the employee. Preserve the ability to accept matching offers after going offline. If a current owned pending offer fails the service check, return `409` with `This offer is no longer available for your service.` An offer belonging to someone else still returns `404`.

### API surface

| Action | Inputs | Result and errors |
| --- | --- | --- |
| `POST /api/admin/employees`, `PUT /api/admin/employees/:id` | Admin account, existing profile fields, `serviceIds` when setting service | Existing employee response. `400` with `details.serviceIds` for invalid selection, `409` for a service change blocked by a pending offer. |
| `GET /api/admin/requests/:id/eligible-employees`, `POST /api/admin/requests/:id/assign` | Admin account, request ID, existing assignment inputs on write | Existing eligible list and assignment response. `409` on ineligible assignment. |
| `GET /api/employee/availability`, `PUT /api/employee/availability` | Signed in employee, `serviceId` and `isOnline` on write | Existing availability response. `409` for a service outside the account's assignment. |
| `GET /api/employee/assignments`, `POST /api/employee/assignments/:id/accept` | Signed in employee, assignment ID on accept | Existing groups and acceptance response. `409` for a stale or mismatched offer and `404` for an offer owned by another employee. |

### Value sourcing

| Value | Source |
| --- | --- |
| Selected service and label | Saved `employee_services.service_id` and the matching `services` row. Form options come from `GET /api/admin/services`. |
| Dispatch service and availability | `service_requests.service_id`, `employee_services.service_id`, `employee_services.is_online`, `users.is_active`, and `services.is_active`. |
| Current pending offer and acceptance eligibility | `request_assignments.employee_id` and status, the signed in employee ID, current request assignment and status, and equality between the request and employee service IDs. |
| Demo employee service | `services.id` looked up by the existing `driver-assist` slug after service seeding. |

## Build plan

1. Complete the admin setup journey. Update the fresh schema, seed each demo employee with one service, preserve the existing API shape, and replace the checkboxes with a single select and field validation. Cover the employee availability toggle and the pending offer guard on service edits (`AC-1`, `AC-4`).
2. Complete the dispatch journey. Apply the exact service match to the eligible list and the locked assign path, including retries. Verify that matching Driver Assist offers are created and a direct mismatched assign leaves request state intact (`AC-2`).
3. Complete the employee offer journey. Filter stale mismatches before dashboard grouping and validate again in the accept transaction. Verify successful matching acceptance, cross service rejection, and existing ownership behavior (`AC-3`).

## Critical test scenarios

1. Create an employee in the form, then verify the API rejects missing, empty, duplicate, and multiple selections, and the database rejects a second row. Check that a pending offer blocks a service edit and allows a retry after returning the request to the queue (`AC-1`).
2. In an isolated database with Driver Assist and Home Help fixtures, compare candidate lists and submit direct assign requests for both a match and a mismatch. Check request and assignment state after the mismatch (`AC-2`).
3. Seed a mismatched pending offer directly. Confirm it disappears from the dashboard counts and a direct accept returns `409` with the database unchanged. Accept a separate matching offer and verify another employee receives `404` when trying to accept it (`AC-3`).
4. Repeat demo setup after saving availability, and check that the seed creates a service for every demo employee and preserves each saved setting on rerun (`AC-4`).
5. Race a service edit against creation of an offer for the old service. If dispatch gets the employee lock first, the edit sees the pending offer and returns `409`. If the edit gets the lock first, dispatch sees the new service and returns `409` (`AC-1`, `AC-2`).

## Rollout

Use a fresh disposable database for development and verification. Update setup, demo scripts, and test fixtures that write `employee_services` to use the single row rule. For an existing dummy database, point setup at a fresh database when you next reset the demo. The feature adds no automation to delete or convert the current data.

## Consequences

The service match applies at both dispatch and acceptance. An admin who needs to change an employee's service while an offer is pending first returns that request to the queue. Fresh demo setup replaces the need to classify old employee records or resolve old demo jobs during rollout.
