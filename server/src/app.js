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
import { adminRouter } from './routes/admin.js';
import { customerRouter } from './routes/customer.js';
import { employeeRouter } from './routes/employee.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.join(here, '..', '..', 'client', 'dist');

export function createApp() {
  const app = express();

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
  app.use(express.json({ limit: '64kb' }));
  app.use(morgan(config.env === 'production' ? 'combined' : 'dev'));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api', publicRouter);
  app.use('/api/enquiries', enquiriesRouter);
  app.use('/api/auth', authRouter);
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
    const status = error.message === 'Not allowed by CORS' ? 403 : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ error: status === 403 ? 'Origin not allowed' : 'Server error' });
  });

  return app;
}
