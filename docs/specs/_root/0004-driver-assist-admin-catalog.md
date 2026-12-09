# 0004 Driver Assist admin catalog

**Date**: 2026-06-07

**Status**: In Progress

## Summary

Keep Driver Assist as the only service in the admin catalog. Cancel the three open demo requests for Personal Protection and Home Help, then delete those two services from the local database. Staff can still find the old requests and their details in request history.

## Context

The admin catalog still lists three services. The public booking flow already offers only Driver Assist. The two other services have four demo requests in the local database, three of which are open. The existing delete action blocks deletion while a service has open requests.

This is a catalog change across React, Express, and MySQL. The approval to delete existing rows applies to the local demo database. Scope item 8 uses the Journey approach with Beta verification.

## Requirements

As an admin, you can open the service catalog and edit Driver Assist. As a staff member with existing request access, you can still read requests for the two removed services.

| ID | Acceptance criterion |
| --- | --- |
| AC-1 | The admin catalog and its API list only Driver Assist. An admin can open and save its existing settings. The catalog offers neither a create nor a delete action. Direct create and delete requests return 404, as does a direct update for any other service. |
| AC-2 | After the approved local cleanup, `bodyguard` and `home-help` have no service rows. Their open demo requests are cancelled through the existing request action. All four request records remain accessible with their original details and assignment history. Driver Assist requests retain their existing data. |
| AC-3 | Fresh database setup seeds only Driver Assist. Running setup again preserves the existing Driver Assist service and settings. |
| AC-4 | The existing public and signed in booking entry points continue to offer only Driver Assist when active. Admins can still find the removed services' requests using the request queue filter. |

## Options considered

1. **Delete the demo service rows.** Reuse the existing local admin actions and remove both rows after closing their open requests. This removes staff eligibility links for the two services. Reopening them would require recreating those links.
2. **Keep the rows archived.** Preserve their service links and hide them from the catalog. This retains unused demo data and requires rules for which screens and actions can still use it.

## Decision

Use option 1 for the local demo database. Keep Driver Assist in the existing service editor and limit catalog reads and updates to its stable slug, `driver-assist`. Remove the generic delete action after the local cleanup so the sole catalog service cannot be deleted through the app.

**Implementation skills**: Ponytail (`~/.codex/skills/ponytail/`) and Graphify (`~/.codex/skills/graphify/`).

## Rationale

The two services are disposable demo data. The existing cancel and delete actions already handle open requests and preserve their saved details. Reusing those actions keeps the cleanup local and avoids adding a new table, archive state, or setup command that deletes existing data.

## Feature design

### Data model

| Entity | Key and relationship | Effect of local cleanup |
| --- | --- | --- |
| Service | `services.id` is the primary key. `services.slug` is required and unique. | Delete only the two service rows identified by the exact slugs `bodyguard` and `home-help`. Keep the Driver Assist ID and settings. |
| Request | `service_requests.id` is the primary key. A service can have many requests. `service_requests.service_id` is nullable. | The database clears the service ID when its service is deleted. The original name, price, duration, quote, answers, and request record remain. |
| Request assignment | `request_assignments.id` is the primary key. Each assignment points to one request. | Cancelling a request closes its pending or accepted offers using the existing rule. Assignment records stay in history. |
| Staff service eligibility | `employee_services` uses the employee ID and service ID as its combined primary key. | The database removes eligibility rows for the deleted service. Request assignment records are stored separately. |

### Interfaces and access

| Surface | Input and result | Access and errors |
| --- | --- | --- |
| `GET /api/admin/services` | Return the existing `services` array with just the row whose slug is `driver-assist`, including when it is hidden from customers. An absent row returns an empty array. | Admin only. Use the current load error in the dashboard. |
| `POST /api/admin/services` | The preceding catalog change already removed the route and its create button. | The API returns 404. |
| `PUT /api/admin/services/:id` | Use the existing editor payload and response for the Driver Assist ID. Check the slug when reading the row inside the save transaction. | Admin only. Return 404 for an invalid ID or any other service. Keep existing validation and revision conflict responses for Driver Assist. |
| `DELETE /api/admin/services/:id` | Use the existing action during the local cleanup. After the catalog update, the route and button are removed. | The current route is admin only and returns 409 if the service still has open requests. After removal, the request returns 404. |
| `PATCH /api/admin/requests/:id` | Send `{ "status": "cancelled" }` for each open demo request during cleanup. | Use the existing admin role check and request state rules. If a request has changed, reload it before deciding whether to retry. |
| `GET /api/admin/requests` | Return the existing request records and assignment history. The browser builds its filter from both the requests and the catalog and applies the `service` URL parameter locally. | Use existing admin access. Employee and customer request views retain their current access rules. |

### Value sourcing

| What the app shows or uses | Source |
| --- | --- |
| Driver Assist catalog row, name, visibility, and editable values | The service row with slug `driver-assist` and the existing admin serializer. |
| Historical request name, amount, duration, quote, and answers | Saved fields on the request. The shared request query reads these fields directly without joining `services`, so a null service ID still returns the request. |
| Historical filter label and key | `serviceName` from the saved request. The queue uses the name as its filter key when `serviceId` is null. |
| Request status and assignment history | The request row and its linked assignment rows. |
| Cleanup targets | The two exact local service slugs and the requests linked to their IDs before deletion. |

## Build plan

1. Complete the local cleanup before removing the delete route. Confirm the local database target and the two slugs. Sign in as a local admin, use Cancel in the request queue for each open demo request for those services, then use Delete in the service catalog for each service. If either action fails, reload the relevant panel and resume from the first unfinished action. Verify the request history and filter. Covers AC-2 and AC-4.
2. Complete the admin catalog journey. Filter the API and restrict updates to Driver Assist. Remove the delete button and route. Keep the existing edit, loading, empty, and error states. Verify that Driver Assist saves and that stale IDs cannot be edited. Covers AC-1 and AC-4.
3. Complete fresh setup. Remove both service fixtures and their unused default field and duration entries from `server/scripts/setup.js`. The setup script creates demo users and does not seed requests or staff service eligibility. In the Database section of `README.md`, say that setup seeds Driver Assist and three demo users. Verify both a fresh database and a repeat setup. Covers AC-3.

### Critical checks

| Scenario | Expected result |
| --- | --- |
| Finish local cleanup and reload the request queue | The retired rows are gone. All four requests can still be found by service name, with their saved details and assignment history. AC-2, AC-4 |
| Delete a service with an open request before cleanup is complete | The existing action returns 409 and preserves the service. After closing the request, the delete succeeds. AC-2 |
| Open the catalog, save Driver Assist, and try the removed actions | The catalog has one row. Save works for an admin. A stale service ID cannot be edited and Driver Assist cannot be deleted. AC-1 |
| Run setup twice and open the booking entry points | Only Driver Assist is seeded. The repeat run preserves it, and the public and signed in paths still lead to its existing booking flow. AC-3, AC-4 |

## Consequences

The local cleanup permanently removes the two service records and their staff eligibility links. Their request records keep their original details and lose the service link. Reverting the app code does not restore deleted rows. Database setup seeds the new catalog on fresh installs and carries out no deletion on existing databases.

## Migration plan

**Strategy**. Clean up the local demo database once using admin actions. The table definitions stay the same.

**Phases**. Complete and verify local cleanup first. Then remove the generic delete route and update the seed data.

**Rollback**. You can revert the app code independently. Restoring deleted service rows and eligibility links requires a copy of those rows from before cleanup.

**Risks**. A partial run can leave one service visible in the old catalog. The existing request status and service list show where to resume. Leave the cleanup pending if the database target is outside the local demo environment.
