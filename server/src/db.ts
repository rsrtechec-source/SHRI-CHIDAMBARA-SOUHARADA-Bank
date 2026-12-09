import './env.js';
import { Request, Response } from 'express';
import pg from 'pg';
import { HttpError } from './errors.js';

pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

const DB_UNAVAILABLE_CODES = new Set([
  '28P01',
  '28000',
  '3D000',
  '3F000',
  '53300',
  '57P01',
  '57P02',
  '57P03',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
]);

export function createPool(connectionString = process.env.DATABASE_URL): pg.Pool {
  const useSsl =
    process.env.DATABASE_SSL === 'true' ||
    process.env.PGSSLMODE === 'require' ||
    (connectionString ? /[?&]sslmode=require/i.test(connectionString) : false);

  const dbPool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    ...(useSsl
      ? {
          ssl: {
            rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
          },
        }
      : {}),
  });

  dbPool.on('error', (err) => {
    console.error('Unexpected idle PostgreSQL client error', {
      code: extractErrorCode(err),
    });
  });

  return dbPool;
}

export const pool = createPool();

export function extractErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const obj = err as { code?: unknown; errors?: unknown[] };
    if (typeof obj.code === 'string' && obj.code) {
      return obj.code;
    }
    if (Array.isArray(obj.errors)) {
      for (const nested of obj.errors) {
        const nestedCode = extractErrorCode(nested);
        if (nestedCode !== 'unknown') return nestedCode;
      }
    }
  }
  return 'unknown';
}

export function isDatabaseUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; errors?: unknown[] };
  if (typeof obj.code === 'string') {
    if (obj.code.startsWith('08') || DB_UNAVAILABLE_CODES.has(obj.code)) {
      return true;
    }
  }
  if (Array.isArray(obj.errors) && obj.errors.some((nested) => isDatabaseUnavailableError(nested))) {
    return true;
  }
  if (
    typeof obj.message === 'string' &&
    /connection timeout|timeout expired|connection terminated unexpectedly|cannot use a pool after calling end/i.test(
      obj.message
    )
  ) {
    return true;
  }
  return false;
}

export async function checkDatabaseReady(
  targetPool: Pick<pg.Pool, 'query'> = pool
): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    await targetPool.query('SELECT 1');
    return { ok: true };
  } catch (error) {
    return { ok: false, code: extractErrorCode(error) };
  }
}

export async function closeDatabasePool(targetPool: Pick<pg.Pool, 'end'> = pool): Promise<void> {
  await targetPool.end();
}

export const wrap =
  (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response) =>
    fn(req, res).catch((err) => {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      if (isDatabaseUnavailableError(err)) {
        console.error('Database connection unavailable', {
          code: extractErrorCode(err),
        });
        res.status(503).json({ error: 'Database service temporarily unavailable' });
        return;
      }
      if (err?.code || !(err instanceof Error)) {
        console.error('Unhandled API route error', {
          name: err?.name || typeof err,
          code: err?.code,
        });
        res.status(500).json({ error: 'Internal server error' });
        return;
      }
      console.error('Unhandled API route error', { name: err.name });
      res.status(500).json({ error: 'Internal server error' });
    });

export const audit = (
  client: pg.Pool | pg.PoolClient,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  detail: any = {}
) =>
  client.query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,detail) VALUES($1,$2,$3,$4,$5)',
    [actorId, action, entityType, entityId, detail]
  );
