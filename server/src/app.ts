import './env.js';
import cors from 'cors';
import express, { ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { authRouter } from './auth.js';
import { checkDatabaseReady } from './db.js';
import { aiRouter } from './routes/ai.js';
import { coreRouter } from './routes/core.js';
import { financeRouter } from './routes/finance.js';
import { operationsRouter } from './routes/operations.js';

export function createApp() {
  const app = express();
  const rawOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  app.use(helmet());
  app.use(
    cors({
      origin: rawOrigins.length <= 1 ? rawOrigins[0] : rawOrigins,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get(['/health/live', '/api/health'], (_req, res) =>
    res.json({ status: 'ok', service: 'coopsphere-api' })
  );

  app.get(['/health/ready', '/api/ready'], async (_req, res) => {
    const result = await checkDatabaseReady();
    if (result.ok) {
      res.json({ status: 'ready', database: 'connected' });
      return;
    }
    console.error('Database readiness check failed', { code: result.code });
    res.status(503).json({
      status: 'not_ready',
      database: 'unavailable',
      error: 'Database service temporarily unavailable',
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', coreRouter);
  app.use('/api', financeRouter);
  app.use('/api', operationsRouter);
  app.use('/api', aiRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    if (status >= 500) {
      console.error('Unhandled API middleware error', {
        name: err?.name || typeof err,
        status,
      });
      res.status(500).json({ error: 'Internal server error' });
      return;
    }
    res.status(status).json({
      error: status === 413 ? 'Request body too large' : 'Invalid request',
    });
  };
  app.use(errorHandler);

  return app;
}
