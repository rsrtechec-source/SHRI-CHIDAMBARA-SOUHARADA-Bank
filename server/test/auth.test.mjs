import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-secret-with-more-than-32-characters';
process.env.DATABASE_URL = 'postgres://localhost/coopsphere';
const { auth, authRouter } = await import('../src/auth.ts');
const { pool } = await import('../src/db.ts');

test('login and token handling', async (t) => {
  const hash = await bcrypt.hash('correct-password', 4);
  const originalQuery = pool.query;
  let unavailable = false;
  pool.query = async (sql, params) => {
    if (unavailable) throw Object.assign(new Error('database unavailable'), { code: '28P01' });
    if (sql.startsWith('SELECT')) {
      return {
        rows: params[0] === 'admin'
          ? [{ id: 'user-id', name: 'Admin', role: 'admin', branch_id: 'branch-id', password_hash: hash }]
          : [],
      };
    }
    return { rows: [] };
  };
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.get('/protected', auth('admin'), (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (data) => fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

  try {
    await t.test('valid credentials return a usable token', async () => {
      const response = await login({ username: 'admin', password: 'correct-password' });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.user.role, 'admin');
      const protectedResponse = await fetch(`${base}/protected`, {
        headers: { Authorization: `Bearer ${body.token}` },
      });
      assert.equal(protectedResponse.status, 200);
    });
    await t.test('incorrect password is rejected', async () => {
      const response = await login({ username: 'admin', password: 'incorrect' });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error, 'Invalid username or password');
    });
    await t.test('unknown username is rejected', async () => {
      const response = await login({ username: 'missing', password: 'incorrect' });
      assert.equal(response.status, 401);
    });
    await t.test('missing password is rejected', async () => {
      const response = await login({ username: 'admin' });
      assert.equal(response.status, 400);
    });
    await t.test('database failure is sanitized and returns 503', async () => {
      unavailable = true;
      const response = await login({ username: 'admin', password: 'correct-password' });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, 'Database service temporarily unavailable');
    });
    await t.test('missing, malformed and expired tokens are rejected', async () => {
      const expired = jwt.sign({ id: 'user-id', role: 'admin' }, process.env.JWT_SECRET, { expiresIn: -1 });
      for (const token of ['', 'malformed', expired]) {
        const response = await fetch(`${base}/protected`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        assert.equal(response.status, 401);
      }
    });
  } finally {
    pool.query = originalQuery;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await pool.end();
  }
});
