import assert from 'node:assert/strict';
import test from 'node:test';
import { getDatabaseTargetInfo, validateConfig } from '../src/config.js';

function withConfig(values: Record<string, string | undefined>, run: () => void) {
  const keys = ['DATABASE_URL', 'JWT_SECRET'];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const key of keys) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('requires a database URL and JWT secret', () => {
  withConfig({}, () => {
    assert.throws(() => validateConfig(), /DATABASE_URL, JWT_SECRET/);
  });
});

test('rejects short JWT secrets', () => {
  withConfig(
    {
      DATABASE_URL: 'postgres://localhost/coopsphere',
      JWT_SECRET: 'too-short',
    },
    () => assert.throws(() => validateConfig(), /at least 32 characters/)
  );
});

test('rejects non-PostgreSQL database URLs', () => {
  withConfig(
    {
      DATABASE_URL: 'https://localhost/coopsphere',
      JWT_SECRET: 'a-valid-test-secret-that-is-long-enough',
    },
    () => assert.throws(() => validateConfig(), /postgres or postgresql/)
  );
});

test('rejects database URLs without a database name', () => {
  withConfig(
    {
      DATABASE_URL: 'postgres://localhost:5432',
      JWT_SECRET: 'a-valid-test-secret-that-is-long-enough',
    },
    () => assert.throws(() => validateConfig(), /database name/)
  );
});

test('accepts valid PostgreSQL configuration and parses target info safely', () => {
  withConfig(
    {
      DATABASE_URL: 'postgres://coopsphere:p%40ss%3Aword%23@localhost:5432/coopsphere',
      JWT_SECRET: 'a-valid-test-secret-that-is-long-enough',
    },
    () => {
      assert.doesNotThrow(() => validateConfig());
      const info = getDatabaseTargetInfo();
      assert.deepEqual(info, {
        host: 'localhost',
        port: 5432,
        database: 'coopsphere',
        user: 'coopsphere',
      });
    }
  );
});
