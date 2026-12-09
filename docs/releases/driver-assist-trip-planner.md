# Driver Assist trip planner

_Not yet released_

With structured booking enabled, **Plan your trip** gathers the timing, trip type, rider, pickup, destination, and vehicle choices in one place. It then takes you through the remaining booking steps.

## Highlights

- **Plan your trip in one place**: When structured booking is switched on, selecting Driver Assist opens Plan your trip directly, and when Driver Assist is the only service the booking page opens there on its own. Three dropdowns cover when to leave (Pickup now or Schedule later), the trip type (One way or Round trip), and who is riding (For me or Another contact). A round trip returns you to your pickup address, with an optional return date and time. Existing links to the booking page still work.
- **Two ways to book**: Pickup now asks dispatch for the earliest available driver, and dispatch confirms availability and gives you a pickup estimate. Schedule later lets you pick a date and time up to one calendar month ahead, in Hyderabad time.
- **Confirm your pickup point.** Get my location starts from your device location. Choose pickup on map and Enter coordinates let you set the point yourself. Confirm the point to use it for your booking. If location permission is denied or the map is unavailable, enter the pickup address by hand and confirm manual coordinates if a pin is required.
- **Choose your vehicle.** Pick one car type and one transmission type to continue. Each option shows a picture when available and a placeholder otherwise.
- **Booking for someone else**: Choose Another contact and you add the rider's name, mobile number, and city. The city appears on the saved request wherever the rider contact is shown, for you and for dispatch. Choose For me and the request uses your own contact details instead.

## Improvements

- The trip area dropdown shows In City, Mini Outstation, and Outstation with each category's description and its rate per kilometre, and the rate for your selected category stays visible while you book. Dispatch confirms the billable distance and total with you after you send the request.
- Your entries survive a page refresh, going back a step, or signing in part way through. If an older draft is missing the rider city, the page takes you back to that field with your other entries intact.
- If Driver Assist is temporarily unavailable, the page explains it and keeps what you have already entered.

## Upgrade notes

For whoever prepares the release:

- The planner and its new validation ship behind the `DRIVER_ASSIST_STRUCTURED_BOOKING` switch, which is off by default. Until it is turned on, Driver Assist keeps the previous booking flow, so current customers see no change. No deployment has been performed for this update yet.
- Before enabling the switch, approve the category descriptions and rates and check that every enabled choice can be completed, then enable structured booking and the planner entry together. Turning the switch off again returns new bookings to the previous flow, and existing requests keep their saved details, including the rider city.
- The rider city is an addition inside the saved request details, so no database migration or backfill is needed. Requests saved before this change open without a rider city.
- The changes were verified on an isolated test app and database, and automated tests cover the rider city rules and the draft recovery behaviour.
