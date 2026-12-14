import { Router } from 'express';
import {
  createAdminHiringJob,
  decideHiringApplication,
  getAdminHiringApplication,
  getAdminHiringDocument,
  listAdminHiringApplications,
  listAdminHiringJobs,
  parseHiringCursor,
  parseHiringId,
  parseHiringLimit,
  updateAdminHiringJob
} from '../hiring.js';
import { requireRole, requireSuperAdmin } from '../middleware.js';
import { HIRING_APPLICATION_STATES } from '../../../shared/hiring.mjs';

export const adminHiringRouter = Router();

// Super admin only for ALL reads and writes (spec 0014): readonly, dispatch,
// and finance roles are explicitly refused even on GET and document routes.
adminHiringRouter.use(requireRole('admin'));
adminHiringRouter.use(requireSuperAdmin());

adminHiringRouter.get('/jobs', async (req, res, next) => {
  try {
    const { limit, invalid: limitInvalid } = parseHiringLimit(req.query.limit, 25, 100);
    const { cursor, invalid: cursorInvalid } = parseHiringCursor(req.query.cursor);
    if (limitInvalid || cursorInvalid) {
      return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send valid pagination parameters.' } });
    }
    const result = await listAdminHiringJobs({ limit, cursor });
    return res.set('Cache-Control', 'no-store').json(result);
  } catch (error) {
    return next(error);
  }
});

adminHiringRouter.post('/jobs', async (req, res, next) => {
  try {
    const outcome = await createAdminHiringJob(req.body || {}, req);
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

adminHiringRouter.patch('/jobs/:id', async (req, res, next) => {
  try {
    const jobId = parseHiringId(req.params.id);
    if (!jobId) return res.status(404).json({ error: 'Job not found.' });
    const outcome = await updateAdminHiringJob(jobId, req.body || {}, req);
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});

adminHiringRouter.get('/applications', async (req, res, next) => {
  try {
    const { limit, invalid: limitInvalid } = parseHiringLimit(req.query.limit, 25, 100);
    const { cursor, invalid: cursorInvalid } = parseHiringCursor(req.query.cursor);
    if (limitInvalid || cursorInvalid) {
      return res.status(400).json({ error: 'Validation failed', details: { cursor: 'Send valid pagination parameters.' } });
    }
    const jobIdRaw = req.query.jobId;
    const jobId = jobIdRaw ? parseHiringId(String(jobIdRaw)) : null;
    if (jobIdRaw && !jobId) {
      return res.status(400).json({ error: 'Validation failed', details: { jobId: 'Choose a valid job.' } });
    }
    const state = req.query.state ? String(req.query.state).trim() : '';
    if (state && !HIRING_APPLICATION_STATES.includes(state)) {
      return res.status(400).json({ error: 'Validation failed', details: { state: 'Choose a valid application state.' } });
    }
    const result = await listAdminHiringApplications({ jobId, state, limit, cursor });
    return res.set('Cache-Control', 'no-store').json(result);
  } catch (error) {
    return next(error);
  }
});

adminHiringRouter.get('/applications/:id', async (req, res, next) => {
  try {
    const appId = parseHiringId(req.params.id);
    if (!appId) return res.status(404).json({ error: 'Application not found.' });
    const application = await getAdminHiringApplication(appId);
    if (!application) return res.status(404).json({ error: 'Application not found.' });
    return res.set('Cache-Control', 'no-store').json({ application });
  } catch (error) {
    return next(error);
  }
});

adminHiringRouter.get('/applications/:id/documents/:documentId', async (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  try {
    const appId = parseHiringId(req.params.id);
    if (!appId) return res.status(404).json({ error: 'Document not found.' });
    const doc = await getAdminHiringDocument(appId, req.params.documentId, req);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    res.set('Content-Disposition', `attachment; filename="${doc.safe_filename}"`);
    res.type(doc.media_type);
    return res.send(doc.contents);
  } catch (error) {
    return next(error);
  }
});

adminHiringRouter.post('/applications/:id/decision', async (req, res, next) => {
  try {
    const appId = parseHiringId(req.params.id);
    if (!appId) return res.status(404).json({ error: 'Application not found.' });
    const outcome = await decideHiringApplication(appId, req.body || {}, req.user, req);
    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    return next(error);
  }
});
