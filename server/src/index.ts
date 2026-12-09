import './env.js';
import { createApp } from './app.js';
import { validateConfig } from './config.js';
import { closeDatabasePool } from './db.js';

try {
  validateConfig();
} catch (error) {
  console.error(
    'Startup configuration error:',
    error instanceof Error ? error.message : 'Invalid environment configuration'
  );
  process.exit(1);
}

const app = createApp();
const port = Number(process.env.PORT || 4000);
const host = '0.0.0.0';
const server = app.listen(port, host, () => console.log(`API listening on ${host}:${port}`));
let shuttingDown = false;

const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const forceTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 5000);
  forceTimer.unref();

  server.closeIdleConnections?.();
  server.close(() => {
    closeDatabasePool()
      .then(() => {
        clearTimeout(forceTimer);
        process.exitCode = 0;
      })
      .catch(() => {
        clearTimeout(forceTimer);
        console.error('Failed to close PostgreSQL pool cleanly');
        process.exitCode = 1;
      });
  });
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
