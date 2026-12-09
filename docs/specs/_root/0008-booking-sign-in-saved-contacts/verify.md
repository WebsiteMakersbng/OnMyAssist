# Verify booking sign in and saved trip contacts

Checklist for [spec 0008](index.md), updated 2026-12-08. Use test accounts and a disposable database. Run the booking checks with `DRIVER_ASSIST_STRUCTURED_BOOKING=false` and again with `DRIVER_ASSIST_STRUCTURED_BOOKING=true`.

## Browser

- [ ] Open `/book` and a direct Driver Assist step link while signed out. Confirm the sign in dialog gets focus before the form appears. Check that Escape and Close return to Services. Sign in from the direct link and confirm it resumes under the normal step rules without submitting a request. Open booking again as a signed in customer. **AC-1**
- [ ] Choose **For me** with a valid account mobile. Confirm Details shows the number as text, Review shows it as the rider number, and the submitted booking stores the customer name and number without a rider city. Use Review's rider edit to return to Details. **AC-2**
- [ ] Repeat as a customer with a missing account phone and as one with an invalid phone. Confirm **Your mobile number** appears only for self, rejects an invalid entry, survives reload, and supplies the Review and submitted number. Submit and confirm the account phone is unchanged. **AC-2**, **AC-6**
- [ ] Add a contact with a name, mobile number, and city. Check field errors and that **Cancel** restores the prior choice. Save valid details, discard the booking, start a new one, and select the contact from the dropdown. Confirm the booking uses the saved mobile without a separate phone input. **AC-2**, **AC-3**
- [ ] For a contact booking, compare an account with a distinct valid mobile, one with the same digits in different formatting, and one with no valid mobile. Confirm only the distinct valid number appears as backup in Review and the authorized request view. Confirm the assigned driver sees the primary rider only after acceptance and while assigned to the active trip, and never sees the backup. **AC-2**, **AC-5**
- [ ] Remove a selected contact and confirm **This trip only** retains the name, mobile, and city after reload. Submit, reopen the picker in a new booking, and check both the missing list entry and the intact booking snapshot. Remove a selected contact in another tab and confirm focus or dropdown open refreshes the list while preserving that trip's copy. **AC-4**, **AC-6**
- [ ] Switch customer accounts in another tab while Details is open. Confirm the previous draft and contacts stay hidden while the new identity is checked. Verify a pending response from the old account does not update the new account's form. **AC-5**, **AC-6**
- [ ] With a self booking draft open, make its account phone invalid before checking or submitting. Confirm the phone error returns you to Details and preserves the draft. Simulate a failed account refresh, retry it, and confirm **Your mobile number** appears. Repeat with a different valid account mobile and confirm submission stores the current account number. **AC-2**, **AC-5**, **AC-6**
- [ ] Resume a previously sent submission with the same account and confirm recovery keeps the original request. Exercise an older unsent self draft with `answers.contact_phone` and confirm the value appears only as the trip number when the owning account needs it. **AC-5**, **AC-6**

## Commands

- [ ] Run `npm run build` and confirm the production client builds.
- [ ] Run `npm test --workspace server` against disposable MySQL 8 or newer. Review `planner-draft.test.mjs` for draft restoration and conditional phone validation. Review `trip-contacts.test.mjs` for contact ownership, delayed save retry after removal, authenticated booking checks, legacy public checks, and replay of a submitted request. **AC-1** through **AC-6**

## Acceptance criteria coverage

| Criteria | Evidence to capture |
| --- | --- |
| **AC-1** | Sign in popup, close behavior, and continuation on a direct booking link. |
| **AC-2** | Details, Review, and submitted rider numbers for self, saved contacts, and removed contacts. |
| **AC-3** | Field validation, cancel, immediate save, and reuse in a new booking. |
| **AC-4** | Removal in both tabs and the rider copy in active and submitted bookings. |
| **AC-5** | Account switch, request ownership, and driver visibility. |
| **AC-6** | Draft reload, refresh retry, legacy callers, and recovery of sent bookings. |
