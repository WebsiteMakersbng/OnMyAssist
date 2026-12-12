# Employee service eligibility

_Not yet released_

Each employee now has one service. Dispatch and employees see only work that matches that service.

## Highlights

- **One service for each employee**: In staff setup you choose one service when you create or edit an employee. The form shows one dropdown for the service. Saving with no service or with more than one service shows a field error and does not save.
- **Dispatch shows only matching employees who are online**: Dispatch lists only active employees who are online for the exact service on the request. Trying to assign a request to an employee for a different service now fails. The request and its offer history stay unchanged.
- **Employees see only matching offers**: Your dashboard shows only pending offers for your service. Those offers also count in your dashboard totals. An older pending offer for a different service or with no service is hidden. Trying to accept it now fails and leaves both statuses unchanged.

## Improvements

- Saving an employee with the same service keeps the saved online or offline choice. Changing to a different service starts the employee offline for the new service.
- You can still change availability for your own assigned service. A change for a different service now fails.
- You can still accept a matching offer after you go offline. Dispatch can also return the same matching offer again on a retry after you go offline.
- Offers already accepted and past offers keep their usual place in your history. Only a current pending offer that no longer matches is hidden.

## Upgrade notes

For whoever prepares the release:

- Before you change an employee to a different service, return any current pending offer for that employee to the queue. Saving the new service fails while that offer is still pending. After you return the offer, you can save the change.
- For the database to allow only one service for each employee, use a fresh database. A database created before this change keeps its old form. The app still allows only one service in that older database, but the database alone will not reject a second service. Recreate the database or point setup at a fresh database name before you run setup again.
- No automatic conversion of older employee records or older jobs is included. Fresh setup gives a new demo employee one Driver Assist service. Running setup again keeps saved service and availability choices.
