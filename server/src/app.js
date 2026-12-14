import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { checkDatabase } from './db.js';
import { limitPerMinute } from './rate-limit.js';
import { publicRouter } from './routes/public.js';
import { enquiriesRouter } from './routes/enquiries.js';
import { authRouter } from './routes/auth.js';
import { payoutsRouter } from './routes/payouts.js';
import { adminHiringRouter } from './routes/adminHiring.js';
import { adminRouter } from './routes/admin.js';
import { hiringRouter } from './routes/hiring.js';
import { customerRouter } from './routes/customer.js';
import { isPaymentRequest, limitPaymentRequests, mountRazorpayWebhook, WEBHOOK_PATH } from './routes/payments.js';
import { employeeRouter } from './routes/employee.js';
import { issuesRouter } from './routes/issues.js';
import { createPickupRouter, isPickupLookup, pickupLookupMetadata } from './routes/pickup.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.join(here, '..', '..', 'client', 'dist');
const fingerprintedAsset = /[-_][\w-]{8,}\.(?:js|css|png|jpe?g|webp|avif|svg|woff2?)$/i;

const isServiceUpdate = (req) => req.method === 'PUT' && /^\/api\/admin\/services\/[^/]+\/?$/i.test(req.path);
const isBookingImage = (req) => /^\/api\/(admin\/)?services\/[^/]+\/(vehicle-images|trip-category-images)\//i.test(req.path);
const isSameOrigin = (origin, host) => {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
};

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustedProxies);

  app.use(pickupLookupMetadata);
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id', req.requestId);
    next();
  });
  app.use(morgan(config.env === 'production'
    ? (tokens, req, res) => JSON.stringify({
      event: 'http_request',
      requestId: req.requestId,
      method: req.method,
      route: typeof req.route?.path === 'string' ? req.route.path : undefined,
      status: Number(tokens.status(req, res)) || null,
      durationMs: Number(tokens['response-time'](req, res)) || null
    })
    : 'dev', { skip: isPickupLookup }));
  // CSP (AUD-003). Complete directive list (no helmet defaults, so no
  // upgrade-insecure-requests on local http). Every non-'self' origin below
  // is one the client actually loads:
  // - checkout.razorpay.com: checkout.js script (razorpayCheckout.js)
  // - api.razorpay.com: the checkout iframe and its API calls
  // - fonts.googleapis.com/fonts.gstatic.com: Plus Jakarta Sans (index.html)
  // - *.locationiq.com: map tiles {s}-tiles.locationiq.com (PickupMap.jsx);
  //   place search stays server-proxied under /api, so no connect-src entry.
  // - 'unsafe-inline' styles (incl. style attributes): Leaflet and
  //   react-easy-crop set inline styles; data:/blob: images cover the SVG
  //   background in styles.css and crop previews.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
        styleSrcAttr: ["'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.locationiq.com'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        connectSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
        frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"]
      }
    }
  }));
  app.use(
    cors((req, callback) => callback(null, {
      // The session cookie is httpOnly; credentialed CORS lets the deployed
      // web origin (and the Vite dev proxy origin) send it (AUD-003).
      // Same-origin production requests (this app serves the static client)
      // pass when the Origin host exactly matches the Host header.
      credentials: true,
      origin(origin, originCallback) {
        if (!origin || config.corsOrigins.includes(origin) || isSameOrigin(origin, req.headers.host)) {
          return originCallback(null, true);
        }
        return originCallback(new Error('Not allowed by CORS'));
      }
    }))
  );
  mountRazorpayWebhook(app);
  app.use(limitPaymentRequests);
  const parseJson = express.json({ limit: '64kb' });
  app.use((req, res, next) => isServiceUpdate(req) ? next() : parseJson(req, res, next));

  // Liveness stays trivial; readiness pings the database (AUD-033).
  app.get('/api/health/live', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ status: 'ok' });
  });

  app.get('/api/health', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let timer;
    try {
      await Promise.race([
        checkDatabase(),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Database check timed out')), 3000);
          timer.unref?.();
        })
      ]);
      return res.json({ status: 'ok', database: 'up' });
    } catch {
      return res.status(503).json({ status: 'unavailable', database: 'down' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/client-error', limitPerMinute(120, () => 'client-error'), limitPerMinute(5, (req) => req.ip), (req, res) => {
    const kind = req.body?.kind;
    if (kind !== 'render' && kind !== 'chunk_load') return res.sendStatus(400);
    console.warn(JSON.stringify({ event: 'client_error', requestId: req.requestId, kind }));
    return res.sendStatus(204);
  });

  app.use('/api/booking/pickup', createPickupRouter());
  app.use('/api/hiring', hiringRouter);
  app.use('/api', publicRouter);
  app.use('/api/enquiries', enquiriesRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/admin/hiring', adminHiringRouter);
  app.use('/api/admin/payouts', payoutsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api/employee', employeeRouter);
  app.use('/api/requests', issuesRouter);

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(compression());
  app.use(express.static(clientDist, {
    setHeaders(res, file) {
      if (path.dirname(file) === path.join(clientDist, 'assets') && fingerprintedAsset.test(path.basename(file))) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  }));
  app.use('/assets', (req, res) => {
    res.set('Cache-Control', 'no-store').sendStatus(404);
  });

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (path.extname(req.path)) return next();
    if (!/^\/(?:services\/?|about\/?|contact\/?|book\/?)?$/i.test(req.path)) {
      res.set('X-Robots-Tag', 'noindex');
    }
    res.sendFile(path.join(clientDist, 'index.html'), (error) => {
      if (error) next();
    });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (req.path.toLowerCase().replace(/\/$/, '') === WEBHOOK_PATH && error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: 'Invalid webhook request.' });
    }
    if (isPickupLookup(req) && error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: 'Invalid pickup lookup request.' });
    }
    const bookingRequest = ['/api/booking/check', '/api/customer/requests']
      .includes(req.path.toLowerCase().replace(/\/$/, ''));
    const serviceUpdate = isServiceUpdate(req);
    const paymentRequest = isPaymentRequest(req);
    if (serviceUpdate && (error.type === 'entity.too.large' || error.status === 413)) {
      return res.status(413).json({ error: 'This update is too large. Save image changes in smaller batches.' });
    }
    if (req.path.toLowerCase().startsWith('/api/hiring/') && (error.type === 'entity.too.large' || error.status === 413)) {
      return res.status(413).json({ error: 'Uploaded files exceed the allowed size limit (5 MiB per file, 10 MiB combined).' });
    }
    if (error.type === 'entity.too.large' || error.status === 413) {
      return res.status(413).json({ error: 'Request body too large.' });
    }
    if (error.type === 'entity.parse.failed'
      || (error instanceof SyntaxError && error.status === 400 && 'body' in error)) {
      return res.status(400).json({ error: 'Invalid request body.' });
    }
    const status = error.message === 'Not allowed by CORS' ? 403 : 500;
    if (status === 500) {
      // Log only the error code/name and route, never the error object (AUD-073).
      const label = isPickupLookup(req) ? 'Pickup lookup failed'
        : paymentRequest ? 'Payment request failed'
        : bookingRequest ? 'Booking request failed'
        : serviceUpdate ? 'Service update failed'
        : isBookingImage(req) ? 'Booking image read failed'
        : 'Request failed';
      console.error(JSON.stringify({
        event: 'http_error',
        requestId: req.requestId,
        operation: label,
        method: req.method,
        route: typeof req.route?.path === 'string' ? req.route.path : undefined,
        code: error.code || error.name || 'Error'
      }));
      if (isPickupLookup(req)) return res.status(503).json({ error: 'Pickup lookup is unavailable.' });
    }
    res.status(status).json({ error: status === 403 ? 'Origin not allowed' : 'Server error' });
  });

  return app;
}
