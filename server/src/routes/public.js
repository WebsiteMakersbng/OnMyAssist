import { vehicleImageHandler } from '../driver-vehicle-images.js';
import { Router } from 'express';
import { query } from '../db.js';
import { DRIVER_ASSIST_SLUG } from '../driver-booking.js';
import { tokenFrom, userForToken } from '../middleware.js';
import { checkBooking } from '../requests.js';
import { serviceFromRow } from '../services.js';

export const publicRouter = Router();

publicRouter.get('/services', async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM services WHERE slug = ? AND is_active = 1',
      [DRIVER_ASSIST_SLUG]
    );

    res.set('Cache-Control', 'no-store').json({
      services: rows.map((row) => {
        const { sortOrder, isActive, ...service } = serviceFromRow(row);
        return service;
      })
    });
  } catch (error) {
    next(error);
  }
});

publicRouter.get('/services/:id/vehicle-images/:imageId', vehicleImageHandler());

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
publicRouter.post('/booking/check', async (req, res, next) => {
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
    const { failure, service, quote, ratePerKmPaise, checkout } = await checkBooking(req.body, { booker, submitting: false });
    if (failure) return res.status(failure.status).json(failure.body);
    return res.json({
      ok: true, quote,
      ...(checkout ? { checkout, driverBookingSettings: service.driverBookingSettings } : { ratePerKmPaise }),
      driverVehicleOptions: service.driverVehicleOptions
    });
  } catch (error) {
    return next(error);
  }
});
