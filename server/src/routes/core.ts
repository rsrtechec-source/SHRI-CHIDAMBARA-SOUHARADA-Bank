import { Router } from 'express';
import { auth, me } from '../auth.js';
import { audit, pool, wrap } from '../db.js';
import { HttpError } from '../errors.js';

export const coreRouter = Router();

coreRouter.get(
  '/dashboard/summary',
  auth(),
  wrap(async (req, res) => {
    const branchId = req.query.branch_id as string | undefined;
    const bf = branchId ? ' WHERE branch_id=$1' : '';
    const params = branchId ? [branchId] : [];
    const r = await pool.query(
      `SELECT
        (SELECT count(*) FROM members${bf}) members,
        (SELECT count(*) FROM accounts${bf}) accounts,
        (SELECT COALESCE(sum(balance),0) FROM accounts${bf}) deposits,
        (SELECT COALESCE(sum(principal),0) FROM loans WHERE status='sanctioned'${branchId ? ' AND member_id IN (SELECT id FROM members WHERE branch_id=$1)' : ''}) loans,
        (SELECT count(*) FROM transactions WHERE status='pending')+(SELECT count(*) FROM loans WHERE status='pending') pending,
        (SELECT COALESCE(sum(amount),0) FROM transactions WHERE status='posted' AND created_at::date=current_date) today,
        (SELECT count(*) FROM loans WHERE npa_status='npa') npa_count`,
      params
    );
    const wk = await pool.query(
      `SELECT to_char(d,'Dy') AS "day", COALESCE(sum(t.amount),0) total
       FROM generate_series(current_date-6,current_date,'1 day'::interval) d
       LEFT JOIN transactions t ON t.created_at::date=d::date AND t.status='posted'
       GROUP BY d ORDER BY d`
    );
    const byType = await pool.query(
      `SELECT type, count(*) count, COALESCE(sum(balance),0) total FROM accounts GROUP BY type ORDER BY count DESC`
    );
    const recent = await pool.query(
      `SELECT t.id, t.type, t.amount, t.status, t.created_at, a.account_number, m.name member_name
       FROM transactions t JOIN accounts a ON a.id=t.account_id JOIN members m ON m.id=a.member_id
       ORDER BY t.created_at DESC LIMIT 5`
    );
    res.json({
      ...r.rows[0],
      week: wk.rows,
      accountTypes: byType.rows,
      recentTransactions: recent.rows,
    });
  })
);

// Members & KYC
coreRouter.get(
  '/members',
  auth(),
  wrap(async (req, res) => {
    const u = me(req);
    const t = `%${req.query.q || ''}%`;
    const canViewAll = ['admin', 'auditor'].includes(u.role);
    const branchFilter = canViewAll
      ? ''
      : ' AND m.branch_id=$2';
    const r = await pool.query(
      `SELECT m.*, b.name branch_name FROM members m
       LEFT JOIN branches b ON b.id=m.branch_id
       WHERE (m.name ILIKE $1 OR m.member_number ILIKE $1 OR m.phone ILIKE $1)${branchFilter}
       ORDER BY m.created_at DESC LIMIT 100`,
      canViewAll ? [t] : [t, u.branch_id]
    );
    res.json(r.rows);
  })
);

coreRouter.post(
  '/members',
  auth('officer', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const b = req.body;
    if (!b.name?.trim()) throw new HttpError('Name is required');
    if (b.phone) {
      const branchFilter = u.role === 'admin' ? '' : ' AND branch_id=$2';
      const d = await pool.query(
        `SELECT member_number FROM members WHERE phone=$1${branchFilter}`,
        u.role === 'admin' ? [b.phone] : [b.phone, u.branch_id]
      );
      if (d.rows.length && !b.confirmDuplicate) {
        return res.status(409).json({
          error: `Possible duplicate of ${d.rows[0].member_number}. Confirm to continue.`,
        });
      }
    }
    const pan = b.pan ? String(b.pan).replace(/.(?=.{4})/g, 'X') : null;
    const aadhaar = b.aadhaar
      ? String(b.aadhaar).replace(/.(?=.{4})/g, 'X')
      : null;
    const r = await pool.query(
      `INSERT INTO members(name,phone,email,pan_masked,aadhaar_masked,dob,address,nominee_name,nominee_relation,kyc_doc_type,branch_id,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        b.name,
        b.phone || null,
        b.email || null,
        pan,
        aadhaar,
        b.dob || null,
        b.address || null,
        b.nominee_name || null,
        b.nominee_relation || null,
        b.kyc_doc_type || 'PAN+Aadhaar',
        u.role === 'admin' ? b.branch_id || u.branch_id : u.branch_id,
        u.id,
      ]
    );
    await audit(pool, u.id, 'create', 'member', r.rows[0].id, { name: b.name });
    res.status(201).json(r.rows[0]);
  })
);

coreRouter.post(
  '/members/:id/kyc',
  auth('officer', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const status = req.body.status === 'verified' ? 'verified' : 'rejected';
    const branchFilter = u.role === 'admin' ? '' : ' AND branch_id=$4';
    const r = await pool.query(
      `UPDATE members SET kyc_status=$1, kyc_verified_by=$2 WHERE id=$3
       ${branchFilter} RETURNING *`,
      u.role === 'admin'
        ? [status, u.id, req.params.id]
        : [status, u.id, req.params.id, u.branch_id]
    );
    if (!r.rows.length) throw new HttpError('Member not found', 404);
    await audit(pool, u.id, `kyc_${status}`, 'member', req.params.id);
    res.json(r.rows[0]);
  })
);

// Accounts
coreRouter.get(
  '/accounts',
  auth(),
  wrap(async (req, res) => {
    const u = me(req);
    const canViewAll = ['admin', 'auditor'].includes(u.role);
    const r = await pool.query(
      `SELECT a.*, m.name member_name, m.member_number, b.name branch_name
       FROM accounts a
       JOIN members m ON m.id=a.member_id
       LEFT JOIN branches b ON b.id=a.branch_id
       ${canViewAll ? '' : 'WHERE a.branch_id=$1'}
       ORDER BY a.created_at DESC LIMIT 100`,
      canViewAll ? [] : [u.branch_id]
    );
    res.json(r.rows);
  })
);

coreRouter.post(
  '/accounts',
  auth('officer', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const {
      member_id,
      type,
      interest_rate,
      tenure_months,
      joint_holder_name,
      opening_balance,
    } = req.body;
    if (!member_id || !['savings', 'current', 'fd', 'rd', 'pigmy'].includes(type)) {
      throw new HttpError('Valid member_id and account type are required');
    }
    const rawOpening = opening_balance === undefined || opening_balance === '' ? 0 : Number(opening_balance);
    if (!Number.isFinite(rawOpening) || rawOpening < 0) {
      throw new HttpError('Opening balance must be a valid non-negative number');
    }
    const rate = Number(interest_rate) || (type === 'fd' ? 7.5 : type === 'rd' ? 7.0 : 4.0);
    const tenure = tenure_months ? Number(tenure_months) : null;
    const matDate =
      tenure && ['fd', 'rd'].includes(type)
        ? new Date(Date.now() + tenure * 30 * 86400000).toISOString().slice(0, 10)
        : null;
    const bal = Math.round(rawOpening * 100);
    const r = await pool.query(
      `INSERT INTO accounts(member_id,type,balance,interest_rate,tenure_months,maturity_date,joint_holder_name,branch_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        member_id,
        type,
        bal,
        rate,
        tenure,
        matDate,
        joint_holder_name || null,
        u.branch_id,
      ]
    );
    await audit(pool, u.id, 'create', 'account', r.rows[0].id, {
      type,
      opening_balance: bal,
    });
    res.status(201).json(r.rows[0]);
  })
);

coreRouter.post(
  '/accounts/:id/status',
  auth('manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const { status } = req.body;
    if (!['active', 'frozen', 'closed'].includes(status)) {
      throw new HttpError('Invalid status');
    }
    const r = await pool.query(
      'UPDATE accounts SET status=$1, closed_at=CASE WHEN $1=\'closed\' THEN now() ELSE closed_at END WHERE id=$2 RETURNING *',
      [status, req.params.id]
    );
    if (!r.rows.length) throw new HttpError('Account not found', 404);
    await audit(pool, u.id, `account_${status}`, 'account', req.params.id);
    res.json(r.rows[0]);
  })
);

coreRouter.post(
  '/accounts/:id/interest',
  auth('manager', 'accountant', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const a = (
      await pool.query('SELECT * FROM accounts WHERE id=$1', [req.params.id])
    ).rows[0];
    if (!a || a.status !== 'active') throw new HttpError('Account must be active');
    const monthlyInterest = Math.round((a.balance * (Number(a.interest_rate) / 100)) / 12);
    if (monthlyInterest <= 0) throw new HttpError('Balance too low for interest credit');
    await pool.query('UPDATE accounts SET balance=balance+$1 WHERE id=$2', [
      monthlyInterest,
      a.id,
    ]);
    await audit(pool, u.id, 'interest_credit', 'account', a.id, {
      amount: monthlyInterest,
    });
    res.json({ credited: monthlyInterest });
  })
);

coreRouter.get(
  '/accounts/:id/statement',
  auth(),
  wrap(async (req, res) => {
    const r = await pool.query(
      `SELECT t.*, u.name maker FROM transactions t
       LEFT JOIN users u ON u.id=t.maker_id
       WHERE t.account_id=$1 ORDER BY t.created_at DESC LIMIT 50`,
      [req.params.id]
    );
    res.json(r.rows);
  })
);

// Transactions & Teller
coreRouter.get(
  '/transactions',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query(
      `SELECT t.*, a.account_number, m.name member_name, u.name maker
       FROM transactions t
       JOIN accounts a ON a.id=t.account_id
       JOIN members m ON m.id=a.member_id
       JOIN users u ON u.id=t.maker_id
       ORDER BY t.created_at DESC LIMIT 100`
    );
    res.json(r.rows);
  })
);

coreRouter.post(
  '/transactions',
  auth('cashier', 'officer'),
  wrap(async (req, res) => {
    const u = me(req);
    const { account_id, type, description } = req.body;
    const rawAmount = Number(req.body.amount);
    const amount = Number.isFinite(rawAmount) ? Math.round(rawAmount * 100) : NaN;
    if (!account_id || !Number.isSafeInteger(amount) || !(amount > 0) || !['deposit', 'withdrawal'].includes(type)) {
      throw new HttpError('Enter a valid account, amount, and type');
    }
    if (amount > 50000000) {
      throw new HttpError('Single teller transaction limit (₹5,00,000) exceeded');
    }
    const a = await pool.query('SELECT status, balance FROM accounts WHERE id=$1', [
      account_id,
    ]);
    if (a.rows[0]?.status !== 'active') throw new HttpError('Account is not active');
    if (type === 'withdrawal' && a.rows[0].balance < amount) {
      throw new HttpError('Insufficient account balance');
    }
    const r = await pool.query(
      'INSERT INTO transactions(account_id,type,amount,description,maker_id) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [account_id, type, amount, description || null, u.id]
    );
    await audit(pool, u.id, 'create', 'transaction', r.rows[0].id, {
      type,
      amount,
    });
    res.status(201).json(r.rows[0]);
  })
);

coreRouter.post(
  '/transactions/:id/:decision',
  auth('manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const d = req.params.decision;
    if (!['approve', 'reject', 'reverse'].includes(d)) throw new HttpError('Bad decision');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const t = (
        await c.query('SELECT * FROM transactions WHERE id=$1 FOR UPDATE', [
          req.params.id,
        ])
      ).rows[0];
      if (!t) throw new HttpError('Transaction not found', 404);
      if (d === 'reverse') {
        if (t.status !== 'posted') throw new HttpError('Only posted transactions can be reversed');
        const acct = (
          await c.query('SELECT balance FROM accounts WHERE id=$1 FOR UPDATE', [t.account_id])
        ).rows[0];
        if (!acct) throw new HttpError('Account not found', 404);
        const revDelta = t.type === 'deposit' ? -t.amount : t.amount;
        if (acct.balance + revDelta < 0) {
          throw new HttpError('Insufficient account balance to reverse deposit');
        }
        await c.query('UPDATE accounts SET balance=balance+$1 WHERE id=$2', [
          revDelta,
          t.account_id,
        ]);
        await c.query(
          `UPDATE chart_of_accounts SET balance=balance+$1 WHERE code=$2`,
          [revDelta, '1001']
        );
        await c.query(
          `UPDATE chart_of_accounts SET balance=balance+$1 WHERE code=$2`,
          [revDelta, '2001']
        );
        await c.query('UPDATE transactions SET status=\'rejected\' WHERE id=$1', [
          t.id,
        ]);
        await audit(c, u.id, 'reverse', 'transaction', t.id, { amount: t.amount });
        await c.query('COMMIT');
        return res.json({ ok: true });
      }
      if (t.status !== 'pending') throw new HttpError('Request is not pending');
      if (t.maker_id === u.id) {
        throw new HttpError('Maker cannot approve their own entry');
      }
      if (d === 'approve') {
        const delta = t.type === 'deposit' ? t.amount : -t.amount;
        await c.query('UPDATE accounts SET balance=balance+$1 WHERE id=$2', [
          delta,
          t.account_id,
        ]);
        const dr =
          t.type === 'deposit'
            ? ['Cash in Hand', t.amount, 0]
            : ['Member Deposits', t.amount, 0];
        const cr =
          t.type === 'deposit'
            ? ['Member Deposits', 0, t.amount]
            : ['Cash in Hand', 0, t.amount];
        for (const l of [dr, cr]) {
          await c.query(
            'INSERT INTO vouchers(txn_id,gl_account,debit,credit) VALUES($1,$2,$3,$4)',
            [t.id, ...l]
          );
        }
        await c.query(
          `UPDATE chart_of_accounts SET balance=balance+$1 WHERE code=$2`,
          [t.type === 'deposit' ? t.amount : -t.amount, '1001']
        );
        await c.query(
          `UPDATE chart_of_accounts SET balance=balance+$1 WHERE code=$2`,
          [t.type === 'deposit' ? t.amount : -t.amount, '2001']
        );
      }
      await c.query(
        'UPDATE transactions SET status=$1,checker_id=$2 WHERE id=$3',
        [d === 'approve' ? 'posted' : 'rejected', u.id, t.id]
      );
      await audit(c, u.id, d, 'transaction', t.id, { amount: t.amount });
      await c.query('COMMIT');
      res.json({ ok: true });
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  })
);

// Loans
coreRouter.get(
  '/loans',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query(
      `SELECT l.*, m.name member_name, m.member_number
       FROM loans l JOIN members m ON m.id=l.member_id
       ORDER BY l.created_at DESC LIMIT 100`
    );
    res.json(r.rows);
  })
);

coreRouter.post(
  '/loans/eligibility',
  auth(),
  wrap(async (req, res) => {
    const monthlyIncome = Number(req.body.monthly_income || 0);
    const existingEmi = Number(req.body.existing_emi || 0);
    const rate = Number(req.body.rate || 10.5) / 1200;
    const months = Number(req.body.months || 36);
    const maxEmi = Math.max(0, monthlyIncome * 0.5 - existingEmi);
    const maxPrincipal =
      rate > 0
        ? Math.round(
            (maxEmi * (Math.pow(1 + rate, months) - 1)) /
              (rate * Math.pow(1 + rate, months))
          )
        : 0;
    res.json({ maxEmi: Math.round(maxEmi), maxPrincipal });
  })
);

coreRouter.post(
  '/loans',
  auth('officer', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const { member_id, product, months } = req.body;
    const P = Math.round(Number(req.body.principal) * 100);
    const R = Number(req.body.rate) / 1200;
    const n = Number(months);
    if (!(P > 0 && n > 0 && R > 0)) {
      throw new HttpError('Principal, rate and tenure must be positive');
    }
    const emi = Math.round(
      (P * R * Math.pow(1 + R, n)) / (Math.pow(1 + R, n) - 1)
    );
    const r = await pool.query(
      'INSERT INTO loans(member_id,product,principal,rate,months,emi,maker_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [member_id, product, P, req.body.rate, n, emi, u.id]
    );
    await audit(pool, u.id, 'create', 'loan', r.rows[0].id, { P, emi, product });
    res.status(201).json(r.rows[0]);
  })
);

coreRouter.post(
  '/loans/:id/:decision',
  auth('manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const act = req.params.decision;
    if (!['approve', 'reject', 'disburse', 'npa'].includes(act)) {
      throw new HttpError('Bad decision');
    }
    if (act === 'disburse') {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const l = (await c.query('SELECT * FROM loans WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
        if (!l) throw new HttpError('Loan not found', 404);
        if (l.status !== 'sanctioned') throw new HttpError('Loan must be sanctioned first');
        if (l.disbursed_at) throw new HttpError('Loan has already been disbursed');
        await c.query('UPDATE loans SET disbursed_at=now() WHERE id=$1', [l.id]);
        await c.query('UPDATE chart_of_accounts SET balance=balance+$1 WHERE code=\'1101\'', [l.principal]);
        await audit(c, u.id, 'disburse', 'loan', l.id);
        await c.query('COMMIT');
        return res.json({ ok: true });
      } catch (err) {
        await c.query('ROLLBACK');
        throw err;
      } finally {
        c.release();
      }
    }
    const l = (await pool.query('SELECT * FROM loans WHERE id=$1', [req.params.id]))
      .rows[0];
    if (!l) throw new HttpError('Loan not found', 404);
    if (act === 'npa') {
      const next = l.npa_status === 'npa' ? 'standard' : 'npa';
      await pool.query('UPDATE loans SET npa_status=$1 WHERE id=$2', [next, l.id]);
      await audit(pool, u.id, `npa_${next}`, 'loan', l.id);
      return res.json({ ok: true, npa_status: next });
    }
    const d = act === 'approve' ? 'sanctioned' : 'rejected';
    if (l.status !== 'pending') throw new HttpError('Loan is not pending');
    if (l.maker_id === u.id) throw new HttpError('Maker cannot approve their own entry');
    await pool.query('UPDATE loans SET status=$1,checker_id=$2 WHERE id=$3', [
      d,
      u.id,
      l.id,
    ]);
    await audit(pool, u.id, d, 'loan', l.id);
    res.json({ ok: true });
  })
);

coreRouter.get(
  '/loans/:id/schedule',
  auth(),
  wrap(async (req, res) => {
    const l = (await pool.query('SELECT * FROM loans WHERE id=$1', [req.params.id]))
      .rows[0];
    if (!l) throw new HttpError('Loan not found', 404);
    let bal = l.principal;
    const r = l.rate / 1200;
    const out = [];
    for (let i = 1; i <= l.months; i++) {
      const int = Math.round(bal * r);
      const pr = i === l.months ? bal : l.emi - int;
      bal -= pr;
      out.push({ no: i, principal: pr, interest: int, balance: Math.max(0, bal) });
    }
    res.json(out);
  })
);

// Audit
coreRouter.get(
  '/audit-events',
  auth('auditor', 'admin', 'manager'),
  wrap(async (_req, res) => {
    const r = await pool.query(
      'SELECT e.*, u.name actor FROM audit_events e LEFT JOIN users u ON u.id=e.actor_id ORDER BY e.id DESC LIMIT 200'
    );
    res.json(r.rows);
  })
);
