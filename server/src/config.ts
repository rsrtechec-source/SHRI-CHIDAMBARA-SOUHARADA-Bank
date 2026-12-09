export type DatabaseTargetInfo = {
  host: string;
  port: number;
  database: string;
  user: string;
};

export function parseDatabaseUrl(rawUrl = process.env.DATABASE_URL || ''): URL {
  let databaseUrl: URL;
  try {
    databaseUrl = new URL(rawUrl);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }

  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)) {
    throw new Error('DATABASE_URL must use the postgres or postgresql protocol');
  }

  if (!databaseUrl.hostname) {
    throw new Error('DATABASE_URL must include a database host');
  }

  const dbName = databaseUrl.pathname.replace(/^\/+/, '');
  if (!dbName) {
    throw new Error('DATABASE_URL must include a database name');
  }

  return databaseUrl;
}

export function getDatabaseTargetInfo(rawUrl = process.env.DATABASE_URL || ''): DatabaseTargetInfo {
  const databaseUrl = parseDatabaseUrl(rawUrl);
  return {
    host: databaseUrl.hostname,
    port: databaseUrl.port ? Number(databaseUrl.port) : 5432,
    database: decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, '')),
    user: decodeURIComponent(databaseUrl.username || ''),
  };
}

export function validateConfig() {
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter(
    (key) => !process.env[key]?.trim()
  );
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if ((process.env.JWT_SECRET || '').length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long');
  }

  parseDatabaseUrl(process.env.DATABASE_URL || '');
}
