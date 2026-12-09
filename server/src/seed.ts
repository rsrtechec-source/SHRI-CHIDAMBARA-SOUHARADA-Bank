import './env.js';
import bcrypt from 'bcryptjs';
import { parseDatabaseUrl } from './config.js';
import { closeDatabasePool, pool } from './db.js';

const DEFAULT_USERS = [
  ['admin', 'Administrator', 'admin'],
  ['manager', 'Branch Manager', 'manager'],
  ['officer', 'Operations Officer', 'officer'],
  ['cashier', 'Cashier', 'cashier'],
  ['accountant', 'Accountant', 'accountant'],
  ['auditor', 'Auditor', 'auditor'],
] as const;

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is required in server/.env');
  }
  parseDatabaseUrl(process.env.DATABASE_URL);

  const pw = process.env.SEED_PASSWORD;
  if (!pw || pw.length < 10) {
    throw new Error('Set SEED_PASSWORD (10+ chars) - no default credentials are created');
  }

  await pool.query(
    "INSERT INTO branches(code, name) VALUES('HO', 'Head Office, Bengaluru') ON CONFLICT (code) DO NOTHING"
  );
  const branchResult = await pool.query("SELECT id FROM branches WHERE code = 'HO'");
  const branchId = branchResult.rows[0]?.id;
  if (!branchId) {
    throw new Error('Head Office branch (HO) could not be found or created');
  }

  const hash = await bcrypt.hash(pw, 12);
  const created: string[] = [];
  const existing: string[] = [];

  for (const [username, name, role] of DEFAULT_USERS) {
    const inserted = await pool.query(
      `INSERT INTO users(username, password_hash, name, role, branch_id)
       VALUES($1, $2, $3, $4, $5)
       ON CONFLICT (username) DO NOTHING
       RETURNING username`,
      [username, hash, name, role, branchId]
    );
    if (inserted.rows.length > 0) {
      created.push(username);
    } else {
      existing.push(username);
    }
  }

  if (created.length > 0) {
    console.log(`Seeded users: ${created.join(', ')}`);
  }
  if (existing.length > 0) {
    console.log(`Preserved existing users: ${existing.join(', ')}`);
  }
}

try {
  await main();
} finally {
  await closeDatabasePool();
}
