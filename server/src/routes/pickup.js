import { Router } from 'express';
import { performance } from 'node:perf_hooks';
import { query } from '../db.js';
import { DRIVER_ASSIST_SLUG, driverBookingMode, driverBookingSettingsFromRow } from '../driver-booking.js';
import { reversePickup, searchPickup, validPickupPoint } from '../pickup-lookup.js';
import { pinCodeCoverageEnabled, pinCoverageReadyFor, signPostalProof } from '../pickup-postal.js';

const WINDOW_MS = 60_000;
const MAX_LOOKUPS = 30;
const PATH = /^\/api\/booking\/pickup\/(search|reverse)\/?$/i;
const UNAVAILABLE = 'Pickup lookup is unavailable. You can enter your pickup manually.';

const pickupPath = (req) => req.originalUrl.split('?', 1)[0];
export const isPickupLookup = (req) => req.method === 'POST' && PATH.test(pickupPath(req));

export function pickupLookupMetadata(req, res, next) {
  if (isPickupLookup(req)) {
    const [, operation] = pickupPath(req).match(PATH);
    const start = performance.now();
    res.set('Cache-Control', 'no-store');
    res.once('finish', () => {
      console.info('Pickup lookup', {
        operation: operation.toLowerCase(),
        elapsedMs: Math.round(performance.now() - start),
        outcome: res.statusCode
      });
    });
  }
  next();
}

export function createPickupRouter() {
  const router = Router();
  const clients = new Map();
  let sweepAt = 0;

  function limitLookups(req, res, next) {
    const now = Date.now();
    if (now >= sweepAt) {
      for (const [ip, window] of clients) {
        if (window.until <= now) clients.delete(ip);
      }
      sweepAt = now + WINDOW_MS;
    }

    let window = clients.get(req.ip);
    if (!window || window.until <= now) {
      window = { count: 0, until: now + WINDOW_MS };
      clients.set(req.ip, window);
    }
    if (window.count >= MAX_LOOKUPS) {
      return res.set('Retry-After', String(Math.ceil((window.until - now) / 1000)))
        .status(429).json({ error: 'Too many pickup lookups. Try again shortly or enter your pickup manually.' });
    }
    window.count += 1;
    next();
  }

  function handleLookup(operation) {
    return async (req, res) => {
      const { serviceId, areaId, query: raw, lat, lng } = req.body ?? {};
      const search = operation === 'search';
      const term = typeof raw === 'string' ? raw.trim() : '';
      const positiveId = (value) => Number.isSafeInteger(value) && value > 0;
      if (!positiveId(serviceId) || (search
        ? term.length < 3 || term.length > 120 || (areaId !== undefined && !positiveId(areaId))
        : !validPickupPoint({ lat, lng }))) {
        return res.status(400).json({ error: 'Invalid pickup lookup input.' });
      }

      try {
        const [row] = await query('SELECT * FROM services WHERE id = ? AND slug = ? AND is_active = 1', [
          serviceId, DRIVER_ASSIST_SLUG
        ]);
        if (!row || driverBookingMode(row) !== 'structured' || !driverBookingSettingsFromRow(row).mapPickup.enabled) {
          return res.status(404).json({ error: 'Map pickup is unavailable for this service.' });
        }
        if (!search) {
          const { postalCode, ...addressInfo } = await reversePickup({ lat, lng });
          if (!pinCodeCoverageEnabled()) return res.json(addressInfo);
          // A completed provider lookup signs a receipt for the exact
          // point, null code included. No proof is issued while PIN
          // mode is not ready (missing schema, secret, or service).
          const ready = await pinCoverageReadyFor(row);
          const proof = ready
            ? signPostalProof({ serviceId, lat, lng }, postalCode)
            : null;
          return res.json({
            ...addressInfo,
            pickupPostalCode: postalCode ?? null,
            pickupPostalProof: proof
          });
        }

        let areaName;
        if (areaId !== undefined) {
          const [area] = await query('SELECT name FROM areas WHERE id = ?', [areaId]);
          if (!area) return res.status(400).json({ error: 'Choose a current pickup area.' });
          areaName = area.name;
        }
        return res.json({ results: await searchPickup(term, areaName) });
      } catch {
        return res.status(503).json({ error: UNAVAILABLE });
      }
    };
  }

  router.post('/search', limitLookups, handleLookup('search'));
  router.post('/reverse', limitLookups, handleLookup('reverse'));
  return router;
}
