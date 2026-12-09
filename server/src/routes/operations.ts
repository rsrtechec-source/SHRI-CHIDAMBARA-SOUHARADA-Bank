import { Router } from 'express';
import { auth, me } from '../auth.js';
import { audit, pool, wrap } from '../db.js';
import { HttpError } from '../errors.js';

export const operationsRouter = Router();

// Branches
operationsRouter.get(
  '/branches',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query(`
      SELECT b.*,
        (SELECT count(*) FROM members m WHERE m.branch_id=b.id) member_count,
        (SELECT count(*) FROM accounts a WHERE a.branch_id=b.id) account_count,
        (SELECT COALESCE(sum(a.balance),0) FROM accounts a WHERE a.branch_id=b.id) total_deposits
      FROM branches b ORDER BY b.code`);
    res.json(r.rows);
  })
);

operationsRouter.post(
  '/branches',
  auth('admin', 'manager'),
  wrap(async (req, res) => {
    const u = me(req);
    const { code, name, city, ifsc } = req.body;
    if (!code?.trim() || !name?.trim()) {
      throw new HttpError('Branch code and name required');
    }
    const r = await pool.query(
      'INSERT INTO branches(code,name,city,ifsc) VALUES($1,$2,$3,$4) RETURNING *',
      [code.toUpperCase(), name, city || 'Bengaluru', ifsc || 'COOP0000001']
    );
    await audit(pool, u.id, 'create', 'branch', r.rows[0].id, { code, name });
    res.status(201).json(r.rows[0]);
  })
);

// Employees & HR
operationsRouter.get(
  '/hr/employees',
  auth(),
  wrap(async (_req, res) => {
    const emps = await pool.query(
      'SELECT e.*, b.name branch_name FROM employees e LEFT JOIN branches b ON b.id=e.branch_id ORDER BY e.emp_code'
    );
    const leaves = await pool.query(
      'SELECT l.*, e.name emp_name, e.emp_code FROM leave_requests l JOIN employees e ON e.id=l.employee_id ORDER BY l.created_at DESC LIMIT 50'
    );
    res.json({ employees: emps.rows, leaves: leaves.rows });
  })
);

operationsRouter.post(
  '/hr/employees',
  auth('admin', 'manager'),
  wrap(async (req, res) => {
    const u = me(req);
    const { emp_code, name, department, designation, salary } = req.body;
    const sal = Math.round(Number(salary || 0) * 100);
    const r = await pool.query(
      'INSERT INTO employees(emp_code,name,department,designation,branch_id,salary) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
      [emp_code, name, department, designation, u.branch_id, sal]
    );
    await audit(pool, u.id, 'create', 'employee', r.rows[0].id, { name });
    res.status(201).json(r.rows[0]);
  })
);

operationsRouter.post(
  '/hr/leaves',
  auth(),
  wrap(async (req, res) => {
    const { employee_id, leave_type, days, reason } = req.body;
    const r = await pool.query(
      'INSERT INTO leave_requests(employee_id,leave_type,days,reason) VALUES($1,$2,$3,$4) RETURNING *',
      [employee_id, leave_type, Number(days), reason || null]
    );
    res.status(201).json(r.rows[0]);
  })
);

operationsRouter.post(
  '/hr/leaves/:id/:decision',
  auth('admin', 'manager'),
  wrap(async (req, res) => {
    const decision = req.params.decision;
    if (!['approve', 'reject'].includes(decision)) {
      throw new HttpError('Invalid leave decision');
    }
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const r = await pool.query(
      'UPDATE leave_requests SET status=$1 WHERE id=$2 RETURNING *',
      [status, req.params.id]
    );
    if (!r.rows.length) throw new HttpError('Leave request not found', 404);
    res.json(r.rows[0]);
  })
);

// Reports & Analytics
operationsRouter.get(
  '/reports/summary',
  auth(),
  wrap(async (_req, res) => {
    const accounts = await pool.query(
      'SELECT type, count(*) count, COALESCE(sum(balance),0) total FROM accounts GROUP BY type'
    );
    const loans = await pool.query(
      'SELECT status, npa_status, count(*) count, COALESCE(sum(principal),0) total FROM loans GROUP BY status, npa_status'
    );
    const dailyTxns = await pool.query(
      `SELECT t.created_at::date dt, t.type, count(*) count, COALESCE(sum(t.amount),0) total
       FROM transactions t WHERE t.status='posted' GROUP BY 1,2 ORDER BY 1 DESC LIMIT 30`
    );
    res.json({
      accounts: accounts.rows,
      loans: loans.rows,
      dailyTxns: dailyTxns.rows,
    });
  })
);

operationsRouter.get(
  '/reports/export/:kind',
  auth('accountant', 'manager', 'admin', 'auditor', 'officer'),
  wrap(async (req, res) => {
    const kind = req.params.kind;
    if (!['members', 'accounts', 'loans', 'transactions'].includes(kind)) {
      throw new HttpError('Unsupported export type');
    }
    let rows: any[] = [];
    if (kind === 'members') {
      rows = (
        await pool.query(
          'SELECT member_number,name,phone,email,kyc_status,status,created_at FROM members ORDER BY created_at DESC'
        )
      ).rows;
    } else if (kind === 'accounts') {
      rows = (
        await pool.query(
          'SELECT account_number,type,balance,interest_rate,status,created_at FROM accounts ORDER BY created_at DESC'
        )
      ).rows;
    } else if (kind === 'loans') {
      rows = (
        await pool.query(
          'SELECT id,product,principal,rate,months,emi,status,npa_status,created_at FROM loans ORDER BY created_at DESC'
        )
      ).rows;
    } else {
      rows = (
        await pool.query(
          'SELECT id,type,amount,status,description,created_at FROM transactions ORDER BY created_at DESC'
        )
      ).rows;
    }
    const safeCell = (val: unknown) => {
      const str = String(val ?? '');
      const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return JSON.stringify(neutralized);
    };
    const headers = rows.length ? Object.keys(rows[0]) : ['empty'];
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => safeCell(r[h])).join(',')),
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="shri-chidambara-bank-${kind}.csv"`
    );
    res.send(csv);
  })
);

// Notifications
operationsRouter.get(
  '/notifications',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query(
      'SELECT * FROM notifications ORDER BY created_at DESC LIMIT 50'
    );
    res.json(r.rows);
  })
);

operationsRouter.post(
  '/notifications',
  auth('officer', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const { channel, recipient, category, message } = req.body;
    if (!recipient?.trim() || !message?.trim()) {
      throw new HttpError('Recipient and message are required');
    }
    const r = await pool.query(
      'INSERT INTO notifications(channel,recipient,category,message) VALUES($1,$2,$3,$4) RETURNING *',
      [channel || 'SMS', recipient, category || 'General', message]
    );
    await audit(pool, u.id, 'send_notification', 'notification', r.rows[0].id, {
      channel,
      category,
    });
    res.status(201).json(r.rows[0]);
  })
);
