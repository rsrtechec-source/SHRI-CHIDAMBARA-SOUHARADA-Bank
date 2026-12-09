import assert from 'node:assert/strict';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-secret-with-more-than-32-characters';
process.env.DATABASE_URL = 'postgres://localhost:5432/coopsphere';
process.env.LOGIN_RATE_LIMIT = '100';

const { createApp } = await import('../src/app.js');
const { checkDatabaseReady, createPool, isDatabaseUnavailableError, pool } = await import('../src/db.js');

test('database availability error detection', () => {
  assert.equal(isDatabaseUnavailableError({ code: '28P01' }), true);
  assert.equal(isDatabaseUnavailableError({ code: '3D000' }), true);
  assert.equal(isDatabaseUnavailableError({ code: '08001' }), true);
  assert.equal(isDatabaseUnavailableError({ code: 'ECONNREFUSED' }), true);
  assert.equal(
    isDatabaseUnavailableError(new AggregateError([Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })], 'Aggregate')),
    true
  );
  assert.equal(
    isDatabaseUnavailableError(new Error('Connection terminated due to connection timeout')),
    true
  );
  assert.equal(isDatabaseUnavailableError(new Error('ordinary validation error')), false);
});

test('health, readiness, authentication, logout, and RBAC integration', async (t) => {
  const hash = await bcrypt.hash('correct-password', 4);
  const originalQuery = pool.query.bind(pool);
  let dbError: Error | null = null;

  (pool as any).query = async (sql: string, params?: any[]) => {
    if (dbError) throw dbError;
    if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (sql.includes('FROM users u')) {
      const username = params?.[0];
      if (username === 'admin') {
        return {
          rows: [{
            id: 'user-admin',
            name: 'Administrator',
            role: 'admin',
            branch_id: 'branch-ho',
            branch_name: 'Head Office, Bengaluru',
            status: 'active',
            password_hash: hash,
          }],
        };
      }
      if (username === 'inactive_admin') {
        return {
          rows: [{
            id: 'user-inactive',
            name: 'Inactive Admin',
            role: 'admin',
            branch_id: 'branch-ho',
            branch_name: 'Head Office, Bengaluru',
            status: 'inactive',
            password_hash: hash,
          }],
        };
      }
      return { rows: [] };
    }
    return { rows: [] };
  };

  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  const login = (data: Record<string, unknown>) =>
    fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

  try {
    await t.test('health endpoint returns 200', async () => {
      const res = await fetch(`${base}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, 'ok');
    });

    await t.test('readiness endpoint returns 200 when SELECT 1 succeeds', async () => {
      dbError = null;
      const res = await fetch(`${base}/api/ready`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { status: 'ready', database: 'connected' });
    });

    await t.test('readiness endpoint returns 503 on 28P01, 3D000, and recovers when DB returns', async () => {
      for (const code of ['28P01', '3D000', 'ECONNREFUSED']) {
        dbError = Object.assign(new Error('db fail'), { code });
        const res = await fetch(`${base}/api/ready`);
        assert.equal(res.status, 503);
        const body = await res.json();
        assert.equal(body.status, 'not_ready');
        assert.equal(body.database, 'unavailable');
      }
      dbError = null;
      const recovered = await fetch(`${base}/api/ready`);
      assert.equal(recovered.status, 200);
    });

    await t.test('valid admin login succeeds and returns JWT + user profile', async () => {
      const res = await login({ username: ' admin ', password: 'correct-password' });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.token);
      assert.equal(body.user.role, 'admin');
      assert.equal(body.user.branch_name, 'Head Office, Bengaluru');

      const meRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${body.token}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = await meRes.json();
      assert.equal(meBody.user.id, 'user-admin');
    });

    await t.test('invalid username, invalid password, missing fields, and inactive account are rejected', async () => {
      const badUser = await login({ username: 'unknown', password: 'correct-password' });
      assert.equal(badUser.status, 401);
      assert.equal((await badUser.json()).error, 'Invalid username or password');

      const badPass = await login({ username: 'admin', password: 'wrong-password' });
      assert.equal(badPass.status, 401);
      assert.equal((await badPass.json()).error, 'Invalid username or password');

      const missingUser = await login({ username: '   ', password: 'correct-password' });
      assert.equal(missingUser.status, 400);

      const missingPass = await login({ username: 'admin' });
      assert.equal(missingPass.status, 400);

      const inactive = await login({ username: 'inactive_admin', password: 'correct-password' });
      assert.equal(inactive.status, 401);
      assert.equal((await inactive.json()).error, 'Invalid username or password');
    });

    await t.test('expired, malformed, and missing tokens return 401', async () => {
      const expired = jwt.sign(
        { id: 'user-admin', role: 'admin', branch_id: 'branch-ho', name: 'Admin' },
        process.env.JWT_SECRET!,
        { expiresIn: -10 }
      );

      const expRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${expired}` },
      });
      assert.equal(expRes.status, 401);
      assert.match((await expRes.json()).error, /expired/i);

      for (const token of ['', 'not-a-jwt']) {
        const res = await fetch(`${base}/api/audit-events`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        assert.equal(res.status, 401);
      }
    });

    await t.test('logout endpoint succeeds for authenticated user', async () => {
      const token = jwt.sign(
        { id: 'user-admin', role: 'admin', branch_id: 'branch-ho', name: 'Admin' },
        process.env.JWT_SECRET!,
        { expiresIn: '1h' }
      );
      const res = await fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
    });

    await t.test('role-based access control is enforced across roles', async () => {
      const tokenFor = (role: string) =>
        jwt.sign(
          { id: `u-${role}`, role, branch_id: 'branch-ho', name: role },
          process.env.JWT_SECRET!,
          { expiresIn: '1h' }
        );

      // Cashier cannot view audit events or create branches, can view transactions
      const cashierAudit = await fetch(`${base}/api/audit-events`, {
        headers: { Authorization: `Bearer ${tokenFor('cashier')}` },
      });
      assert.equal(cashierAudit.status, 403);

      const cashierTxns = await fetch(`${base}/api/transactions`, {
        headers: { Authorization: `Bearer ${tokenFor('cashier')}` },
      });
      assert.equal(cashierTxns.status, 200);

      // Auditor can view audit events, cannot create members
      const auditorAudit = await fetch(`${base}/api/audit-events`, {
        headers: { Authorization: `Bearer ${tokenFor('auditor')}` },
      });
      assert.equal(auditorAudit.status, 200);

      const auditorMemberCreate = await fetch(`${base}/api/members`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenFor('auditor')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Test Member' }),
      });
      assert.equal(auditorMemberCreate.status, 403);

      // Accountant can view statements, cannot create branches
      const accStmt = await fetch(`${base}/api/accounting/statements`, {
        headers: { Authorization: `Bearer ${tokenFor('accountant')}` },
      });
      assert.equal(accStmt.status, 200);

      const accBranch = await fetch(`${base}/api/branches`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenFor('accountant')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'BR02', name: 'Test Branch' }),
      });
      assert.equal(accBranch.status, 403);

      // Officer cannot approve transactions
      const officerApprove = await fetch(`${base}/api/transactions/tx-1/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenFor('officer')}` },
      });
      assert.equal(officerApprove.status, 403);

      // Manager and Admin can view audit events
      for (const role of ['manager', 'admin']) {
        const res = await fetch(`${base}/api/audit-events`, {
          headers: { Authorization: `Bearer ${tokenFor(role)}` },
        });
        assert.equal(res.status, 200);
      }
    });

    await t.test('real PostgreSQL invalid credential check returns sanitized 28P01 status', async () => {
      const badPool = createPool('postgres://postgres:invalid_password_check@127.0.0.1:5432/coopsphere');
      try {
        const res = await checkDatabaseReady(badPool);
        assert.equal(res.ok, false);
        assert.equal(res.code, '28P01');
      } finally {
        await badPool.end();
      }
    });
  } finally {
    (pool as any).query = originalQuery;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await pool.end();
  }
});
