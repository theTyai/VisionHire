// Puts the backend together: security headers, cookies, JSON, then one router per feature.
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { config } from './config.js';
import { pool } from './db/client.js';
import { errorHandler, HttpError } from './lib/http.js';
import { limitPerUser } from './lib/rate-limit.js';
import { loadUser, requireAdmin, requireUser } from './auth/session.js';
import { authRouter } from './auth/routes.js';
import { assessmentsRouter } from './assessments/routes.js';
import { attemptsRouter } from './attempts/routes.js';
import { judgeRouter } from './submissions/judge-routes.js';
import { adminResultsRouter, resultsRouter } from './results/routes.js';
import { adminAssessmentsRouter } from './admin/assessments.js';
import { adminPeopleRouter } from './admin/people.js';
import { adminMonitorRouter } from './admin/monitor.js';
import { adminIntegrityRouter } from './admin/integrity.js';
import { adminSnapshotRouter, snapshotRouter } from './proctoring/snapshots.js';
import { adminPlagiarismRouter } from './plagiarism/routes.js';
import { adminAnnouncementsRouter, issuesRouter } from './admin/announcements.js';
import { adminBankRouter } from './admin/bank.js';
import { adminAnalyticsRouter } from './admin/analytics.js';

/**
 * Protection against cross-site requests (CSRF): every change must be sent as JSON.
 * A form on another website cannot send JSON to us without the browser asking our permission first,
 * and we never give that permission. Together with SameSite cookies this blocks forged requests.
 */
function jsonOnlyForChanges(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'];
  if (hasBody && !req.is('application/json')) {
    return next(new HttpError(415, 'JSON_ONLY', 'Send requests as JSON.'));
  }
  const origin = req.headers.origin;
  if (origin && origin !== config.WEB_ORIGIN && !req.path.startsWith('/judge/')) {
    return next(new HttpError(403, 'BAD_ORIGIN', 'Requests from other websites are not allowed.'));
  }
  next();
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 'loopback'); // Nginx in front of us, on the same machine
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cookieParser());

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Server-Time', new Date().toISOString()); // lets the browser correct its countdown
    next();
  });
  api.use(express.json({ limit: '4mb' }));
  api.use(jsonOnlyForChanges);

  api.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true, serverNow: new Date() });
  });
  api.use('/judge', judgeRouter);

  api.use(loadUser);
  api.use('/auth', authRouter);

  const signedIn = express.Router();
  signedIn.use(requireUser, limitPerUser(600, 60_000, 'general'));
  signedIn.use('/assessments', assessmentsRouter, resultsRouter);
  signedIn.use('/attempts', attemptsRouter, snapshotRouter, issuesRouter);
  api.use(signedIn);

  const admin = express.Router();
  admin.use(requireAdmin);
  admin.use('/assessments', adminAssessmentsRouter);
  admin.use(adminPeopleRouter, adminMonitorRouter, adminIntegrityRouter, adminSnapshotRouter, adminPlagiarismRouter, adminResultsRouter, adminAnnouncementsRouter, adminBankRouter, adminAnalyticsRouter);
  api.use('/admin', admin);

  api.use((_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'No such API route.')));
  api.use(errorHandler);
  app.use('/api', api);

  // In production the same server can also hand out the built website (web/dist),
  // though normally Nginx does that. Any non-API path gets index.html so React routes work.
  const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }
  return app;
}
