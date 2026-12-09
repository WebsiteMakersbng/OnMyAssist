# Decision history for booking sign in and saved trip contacts

## Context

The React booking page opens from `/book` or from links with service and step parameters. It now requires customer sign in before showing the booking form. There is also a separate recovery path for a submission whose result was interrupted.

Both Driver Assist modes now ask you to choose a rider on Details, and both still show a separate phone field. A saved contact already has a mobile number. A customer account may have a number, but the account field is optional. Dispatch needs a valid primary number for the chosen rider. Specs 0002 and 0006 describe the structured trip. This revision governs how both modes collect and store the booking numbers.

## Options considered

1. **Extend the current flow and add an account contact table.** Reuse sign in, the booking checks, and booking snapshots. Both Driver Assist modes share the new Details controls and access rules.
2. **Keep contacts in the booking browser.** This avoids a server migration. Contacts would be tied to a device and would need extra safeguards on a shared browser.
3. **Build a separate booking flow and address book.** This gives the new experience its own screens. It also creates a second path for pricing, draft recovery, and submitting requests.

## Rationale

The contact list and the trip have different lifetimes. A saved contact follows your account. A copy belongs to the active trip and later to the submitted request. That separation makes removal work without rewriting request history or blocking a trip already in progress. Reusing the booking flow keeps pricing, payment, and recovery on their existing paths.

Asking for a number only when it is missing lets customers with incomplete accounts finish a self booking. Requiring an account update first would add a separate task before they can continue. The number entered for a self booking belongs to that trip. You may need to enter it again on a later booking if your account still has no valid number.
