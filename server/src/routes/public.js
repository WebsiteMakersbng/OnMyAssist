import { vehicleImageHandler } from '../driver-vehicle-images.js';
import { Router } from 'express';
import { query } from '../db.js';
import { DRIVER_ASSIST_SLUG } from '../driver-booking.js';
import { tokenFrom, userForToken } from '../middleware.js';
import { checkBooking } from '../requests.js';
import { limitPerMinute } from '../rate-limit.js';
import { serviceFromRow } from '../services.js';

export const publicRouter = Router();
// Booking checks are cheap, stateless preflights the booking page makes
// repeatedly; 600/min/IP still throttles abuse while normal browsing (and
// the in-process test suites) stay well under it. Override with
// BOOKING_CHECK_RATE_LIMIT.
const bookingCheckLimit = Number(process.env.BOOKING_CHECK_RATE_LIMIT);
const bookingCheckLimiter = limitPerMinute(
  Number.isInteger(bookingCheckLimit) && bookingCheckLimit > 0 ? bookingCheckLimit : 600,
  (req) => req.ip,
  'Too many booking checks. Try again in a moment.'
);

publicRouter.get('/services', async (req, res, next) => {
  try {
    // Driver Assist (bookable) plus paused services flagged
    // bookable: false for the waitlist (AUD-021). Booking still rejects
    // non-active services in checkBooking.
    const rows = await query(
      `SELECT * FROM services
       WHERE (slug = ? AND is_active = 1) OR is_active = 0
       ORDER BY sort_order ASC, id ASC`,
      [DRIVER_ASSIST_SLUG]
    );

    res.set('Cache-Control', 'no-store').json({
      services: rows.map((row) => {
        const { sortOrder, isActive, ...service } = serviceFromRow(row);
        return { ...service, bookable: Boolean(row.is_active) && row.slug === DRIVER_ASSIST_SLUG };
      })
    });
  } catch (error) {
    next(error);
  }
});

publicRouter.get('/services/:id/vehicle-images/:imageId', vehicleImageHandler());
publicRouter.get('/services/:id/trip-category-images/:imageId', vehicleImageHandler(false, true));

publicRouter.get('/areas', async (req, res, next) => {
  try {
    const areas = await query('SELECT id, name FROM areas ORDER BY name ASC');
    res.json({ areas });
  } catch (error) {
    next(error);
  }
});

// Lets the booking page report form mistakes before asking the visitor to sign in.
// Nothing is saved here; POST /api/customer/requests creates the request.
publicRouter.post('/booking/check', bookingCheckLimiter, async (req, res, next) => {
  try {
    const authHeader = req.get('authorization');
    const ownerHeader = req.get('x-booking-customer-id');
    let booker;
    if (authHeader !== undefined || ownerHeader !== undefined) {
      const user = await userForToken(tokenFrom(req));
      if (!user) return res.status(401).json({ error: 'Sign in again.' });
      if (user.role !== 'customer') return res.status(403).json({ error: 'You do not have access to this.' });
      if (ownerHeader !== undefined && (!/^\d+$/.test(ownerHeader) || Number(ownerHeader) !== user.id)) {
        return res.status(403).json({ error: 'This booking belongs to another account.', code: 'booking_account_changed' });
      }
      booker = user;
    } else if (req.body && typeof req.body === 'object' && Object.hasOwn(req.body, 'selfPhone') && req.body.selfPhone !== undefined) {
      return res.status(401).json({ error: 'Sign in again.' });
    }
    const { failure, service, quote, ratePerKmPaise, checkout, pickupArea, pickupCoverage } = await checkBooking(req.body, { booker, submitting: false });
    if (failure) return res.status(failure.status).json(failure.body);
    return res.json({
      ok: true, quote,
      ...(pickupArea && { pickupArea }),
      ...(pickupCoverage && { pickupCoverage }),
      ...(checkout ? { checkout, driverBookingSettings: service.driverBookingSettings } : { ratePerKmPaise }),
      driverVehicleOptions: service.driverVehicleOptions
    });
  } catch (error) {
    return next(error);
  }
});
