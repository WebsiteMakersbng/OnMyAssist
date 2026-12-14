# 0018. Home hero search bar

**Date**: 2026-12-13
**Status**: Proposed

## Summary

Turn the search bar in the Home hero into a booking bar with three parts in order. You pick a service from a dropdown that opens with Driver Assist selected, you may type a location next to it, and you press Book Now to open booking for the chosen service. If the typed location matches a supported area exactly, the bar carries that area into booking through the existing area link preset. Otherwise booking asks for the pickup again on its Location step, as it does today.

## Context

Feature 21 (spec 0017) replaced the Home hero area selector with `ServiceSearch`, a plain service name search field plus a Book Now button. On Home its results, including the no match message, float below the bar so the page layout does not move. The Services page uses the same component with results shown in place.

The user now wants the Home hero bar itself to act as the booking entry: a service dropdown, a location field, and a Book Now button, in that order, left to right. Book Now simply redirects to the booking page for the chosen service. Driver Assist is currently the only bookable service, so the dropdown opens with Driver Assist selected.

This change touches only the Home hero. The Services page keeps its current `ServiceSearch` field unchanged, and booking keeps collecting and validating pickup details as it does today.

## Requirements

- **AC-1** — The Home hero bar shows, in order, a service dropdown, a location field, and a Book Now button. The dropdown opens with Driver Assist selected when Driver Assist is in the bookable list. The Services page search field is unchanged.
- **AC-2** — Book Now (and Enter in the location field) opens `/book?service=<slug>` for the service chosen in the dropdown, with no other required input. Empty or unmatched location text never blocks this redirect.
- **AC-3** — When the typed location exactly matches one supported area under the shared normalized matching from spec 0017, the redirect also carries `?area=<id>`, which the existing booking preset already consumes. When there is no exact match, the area list fails to load, or the field is empty, the redirect carries no area parameter and booking collects the pickup on its Location step.
- **AC-4** — Dropdown choices come from the existing public services list, bookable services only, in catalog order. While services are loading, have failed to load, or none are bookable, Book Now is disabled and no redirect happens. If Driver Assist is absent, the first bookable service is selected by default.
- **AC-5** — Home no longer shows the service name search field, its results list, or its floating results panel. The floating hero results behaviour from feature 21 ends on Home. Services keeps showing its results in place, unchanged.
- **AC-6** — On a wide screen the three parts sit in one row. On a narrow screen they stack full width in the same order. Both controls have visible labels, work fully from the keyboard, and show a visible focus state. Book Now shows a disabled state when it cannot be used.

## Options considered

1. **A small new Home hero component beside `ServiceSearch`.** Home renders the new bar. `ServiceSearch` stays as the Services page field, untouched. New code is limited to the hero bar, its styles, and reusing the services and areas hooks.
2. **Extend `ServiceSearch` with a hero mode.** One component gains a dropdown mode and a search mode. This keeps a single component but adds mode branching to a component the Services page must not change behaviour in.
3. **Turn the location field into an area suggestions picker.** Typing filters supported areas and you pick one. This needs a custom combobox with its own keyboard and screen reader behaviour, and it duplicates matching that booking already does.

## Decision

Use option 1. Build a small sibling component for the Home hero bar only. The dropdown is a native select element. The location field is a plain text input with no suggestions list. On submit the bar redirects to `/book?service=<slug>` for the chosen service, adding `?area=<id>` only when the shared exact match from spec 0017 resolves the typed location to one supported area.

**Implementation skills**: Ponytail and Graphify, as described in `AGENTS.md`.

## Rationale

The user asked for a simple redirect to booking, so the bar should not grow a second matching or validation path. A native select gives keyboard support and screen reader behaviour from the browser, with no custom dropdown code. Carrying the location only through the existing area preset means booking needs no change at all: it already applies a valid area link, shows the canonical area name, and otherwise asks on the Location step. Unmatched text is dropped rather than carried as new booking input, because booking owns typed pickup text and its coverage rules under spec 0017.

Sourcing choices from the public services list, instead of fixing one Driver Assist entry in code, keeps the bar correct if a second bookable service appears. Bookable services only, because Book Now must always be able to open booking for the selected choice. Keeping `ServiceSearch` untouched for Services honours the settled decision that only Home changes, and the floating panel on Home goes away with the search field that needed it.

## Feature design

### Hero bar shape

Home renders the new component in place of its current `ServiceSearch`, inside the same hero copy block and with the same typed checks below it. The form keeps the existing booking bar look: a white pill bar on wide screens (`.booking__bar` styles), the Book Now button as the existing galaxy button with the translated Book Now label, and labels in the existing small uppercase label style.

Left to right: the service select, the location text input, then Book Now. Pressing Book Now or Enter in either field submits the form. Submit prevents the default reload, resolves the target from the current dropdown value, and navigates with the router to the booking link. No booking, account, or tracking request happens from the bar itself.

### Service choices and default

Choices come from `useServices`, the same public list Home already loads. Only entries with `bookable` not false become options, in catalog order, labelled with the service name and valued by slug. The initial value is the Driver Assist entry (slug `driver-assist`) when present, otherwise the first bookable entry. The selection is component state only. It is not stored, does not survive a reload, and does not write a booking draft.

While the list is loading or has failed, or when no bookable service exists, the select shows no selectable choice and Book Now is disabled. A load failure shows no new error copy in the bar; the rest of Home already reports service loading states, and the disabled button is the bar's signal. Once services arrive, the default rule above applies.

### Location field and carry into booking

The field is a plain text input. Typing shows no suggestions, no results panel, and no validation message, and the value never disables Book Now. Home also loads areas through the existing `useAreas` hook. On submit, the bar runs the shared `resolvePickupArea` helper from `shared/pickup-area.mjs` (the spec 0017 exact matching: trim, collapse spaces, case insensitive) over the trimmed typed text.

Exactly one match adds `&area=<id>` to the booking link. Zero matches, several matches, empty text, or a failed area load add nothing. Booking already handles the rest: a valid area preset fills the Pickup area field and leaves the address bar once saved, and unmatched pickups are typed again on the Location step with the coverage behaviour from spec 0017. No new URL parameter for free text is introduced, and `BookPage.jsx` does not change.

### Relation to `ServiceSearch` and feature 21 styles

`ServiceSearch` is not edited and stays on the Services page with its in place results. Home stops importing it for the hero. The hero floating results rules (`.service-search__results--hero` and the hero empty message positioning in `client/src/styles.css`) then have no caller and are removed during the build. The Services results styles stay.

### Responsive layout

Wide screens keep one row: select and location field share the bar width with the button fixed at the end, following the existing `.booking__bar` flex row. Fields keep `min-width: 0` so they shrink instead of overflowing.

At the existing narrow breakpoint (40rem) the hero bar stacks instead of staying a pill row: select first, location field second, Book Now third, each full width, with a rounded panel shape like the existing mobile booking bar and a button at least 44px tall. The current hero mobile rules that squeeze the old two part bar into one pill no longer apply to the new bar.

### Accessibility

Both fields get a visible label element tied to the control: a service label for the select and a location label for the text input. Reuse the existing `booking.location` translation for the location label and add the select label and the location placeholder through the existing translation setup in every locale. The placeholder is a hint only and never replaces the label.

Use native controls only: a native select for services and a native text input for location. Arrow keys, typing to jump to a choice, Tab order (service, location, button), Enter to submit, and Escape behaviour all come from the browser. No custom listbox, combobox, or aria-expanded state is needed. Focus outlines stay visible on both controls and the button. The disabled Book Now state is the native disabled attribute, so assistive tech announces it. The form keeps an accessible name for starting a booking, as the current hero search does.

### Values and sources

| Value | Source |
| --- | --- |
| Dropdown choices and order | `useServices` public list, bookable entries, catalog order |
| Default selection | Driver Assist entry by slug when present, else first bookable entry |
| Booking link service | Slug of the current dropdown value |
| Area parameter, when present | `areas.id` from `useAreas`, resolved by shared `resolvePickupArea` on the typed text |
| Labels and button text | Existing translations (`common.bookNow`, `booking.location`) plus new keys in the same setup |
| Service page unchanged | Existing `ServiceSearch` on Services; no edit |

No server, shared, or booking page changes are needed. No new endpoint, database field, environment variable, or rollout flag.

## Build plan

1. Build the hero bar component with the service dropdown, location field, and Book Now button in order, wire it into Home in place of the hero `ServiceSearch`, and redirect to `/book?service=<slug>` on submit. Cover the loading, failed, and empty bookable states. **AC-1**, **AC-2**, **AC-4**
2. Carry an exactly matched location into booking through the existing `?area=<id>` preset, and drop empty, unmatched, or unloadable location text silently. **AC-3**
3. Retire the Home floating results behaviour and its dead hero styles, keep Services results unchanged, and finish the narrow screen stacking, labels, keyboard behaviour, and focus states. Add component coverage for the default selection, the redirect, the area carry, and the disabled state. **AC-5**, **AC-6**

## Consequences

Home visitors can start booking from the hero without typing a service name, and a correctly typed supported area arrives prefilled in booking. The service name search remains available on Services. Typed locations that do not match are not carried over, so booking asks again; that is the plain consequence of the simple redirect the user asked for. The hero floating panel from feature 21 is gone from Home, and its styles are removed so they do not mislead the next reader.

## Follow-up

- [ ] Open point for the user to confirm: the location field carries into booking only on an exact supported area match, and otherwise booking collects the pickup again. If the user wants every typed location to arrive in booking as text, that needs a new booking preset for typed text and a follow up spec change.
- [ ] Open point for the user to confirm: the hero floating results panel from feature 21 is removed on Home, since the dropdown replaces the search that fed it.
