import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { publicRouter } from './routes/public.js';
import { enquiriesRouter } from './routes/enquiries.js';
import { authRouter } from './routes/auth.js';
import { payoutsRouter } from './routes/payouts.js';
import { adminRouter } from './routes/admin.js';
import { customerRouter } from './routes/customer.js';
import { isPaymentRequest, limitPaymentRequests, mountRazorpayWebhook, WEBHOOK_PATH } from './routes/payments.js';
import { employeeRouter } from './routes/employee.js';
import { createPickupRouter, isPickupLookup, pickupLookupMetadata } from './routes/pickup.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.join(here, '..', '..', 'client', 'dist');

const isServiceUpdate = (req) => req.method === 'PUT' && /^\/api\/admin\/services\/[^/]+\/?$/i.test(req.path);
const isVehicleImage = (req) => /^\/api\/(admin\/)?services\/[^/]+\/vehicle-images\//i.test(req.path);

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustedProxies);

  app.use(pickupLookupMetadata);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || config.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS'));
      }
    })
  );
  mountRazorpayWebhook(app);
  app.use(limitPaymentRequests);
  const parseJson = express.json({ limit: '64kb' });
  app.use((req, res, next) => isServiceUpdate(req) ? next() : parseJson(req, res, next));
  app.use(morgan(config.env === 'production' ? 'combined' : 'dev', { skip: isPickupLookup }));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/booking/pickup', createPickupRouter());
  app.use('/api', publicRouter);
  app.use('/api/enquiries', enquiriesRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/admin/payouts', payoutsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api/employee', employeeRouter);

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(express.static(clientDist));

  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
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
    if (serviceUpdate && error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'This update is too large. Save image changes in smaller batches.' });
    }
    if ((bookingRequest || serviceUpdate || paymentRequest) && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid request body.' });
    }
    const status = error.message === 'Not allowed by CORS' ? 403 : 500;
    if (status === 500) {
      if (isPickupLookup(req)) return res.status(503).json({ error: 'Pickup lookup is unavailable.' });
      if (paymentRequest) console.error('Payment request failed', req.path, error.code || error.name);
      else if (bookingRequest) console.error('Booking request failed', error.code || error.name);
      else if (serviceUpdate || isVehicleImage(req)) console.error(serviceUpdate ? 'Service update failed' : 'Vehicle image read failed', error.code || error.name);
      else console.error(error);
    }
    res.status(status).json({ error: status === 403 ? 'Origin not allowed' : 'Server error' });
  });

  return app;
}
