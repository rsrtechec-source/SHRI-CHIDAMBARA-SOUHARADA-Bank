import { Router } from 'express';
import { auth, me } from '../auth.js';
import { audit, pool, wrap } from '../db.js';
import { HttpError } from '../errors.js';

export const financeRouter = Router();

// Chart of Accounts & Financial Statements
financeRouter.get(
  '/accounting/coa',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query('SELECT * FROM chart_of_accounts ORDER BY code');
    res.json(r.rows);
  })
);

financeRouter.get(
  '/accounting/journals',
  auth(),
  wrap(async (_req, res) => {
    const entries = await pool.query(
      `SELECT j.*, u.name actor,
        (SELECT json_agg(json_build_object('gl_code',l.gl_code,'gl_name',c.name,'debit',l.debit,'credit',l.credit))
         FROM journal_lines l JOIN chart_of_accounts c ON c.code=l.gl_code WHERE l.entry_id=j.id) lines
       FROM journal_entries j LEFT JOIN users u ON u.id=j.created_by
       ORDER BY j.created_at DESC LIMIT 50`
    );
    res.json(entries.rows);
  })
);

financeRouter.post(
  '/accounting/journals',
  auth('accountant', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const { narration, debit_code, credit_code, amount } = req.body;
    const amt = Math.round(Number(amount) * 100);
    if (!narration?.trim() || !(amt > 0) || debit_code === credit_code) {
      throw new HttpError('Provide narration, positive amount, and distinct GL accounts');
    }
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const e = (
        await c.query(
          'INSERT INTO journal_entries(narration,branch_id,created_by) VALUES($1,$2,$3) RETURNING *',
          [narration, u.branch_id, u.id]
        )
      ).rows[0];
      await c.query(
        'INSERT INTO journal_lines(entry_id,gl_code,debit,credit) VALUES($1,$2,$3,0),($1,$4,0,$3)',
        [e.id, debit_code, amt, credit_code]
      );
      await c.query(
        'UPDATE chart_of_accounts SET balance=balance+$1 WHERE code=$2',
        [amt, debit_code]
      );
      await c.query(
        'UPDATE chart_of_accounts SET balance=balance-$1 WHERE code=$2',
        [amt, credit_code]
      );
      await audit(c, u.id, 'journal_post', 'journal', e.id, {
        debit_code,
        credit_code,
        amount: amt,
      });
      await c.query('COMMIT');
      res.status(201).json(e);
    } catch (err) {
      await c.query('ROLLBACK');
      throw err;
    } finally {
      c.release();
    }
  })
);

financeRouter.get(
  '/accounting/statements',
  auth(),
  wrap(async (_req, res) => {
    const coa = (await pool.query('SELECT * FROM chart_of_accounts ORDER BY code'))
      .rows;
    const sumCat = (cat: string) =>
      coa.filter((a) => a.category === cat).reduce((s, a) => s + Number(a.balance), 0);
    const income = Math.abs(sumCat('Income'));
    const expense = Math.abs(sumCat('Expense'));
    const netProfit = income - expense;
    res.json({
      coa,
      pnl: { income, expense, netProfit },
      balanceSheet: {
        assets: sumCat('Asset'),
        liabilities: sumCat('Liability'),
        equity: sumCat('Equity'),
      },
    });
  })
);

// Cash Counter Management
financeRouter.get(
  '/cash-counters',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query(
      `SELECT cc.*, u.name teller_name, b.name branch_name
       FROM cash_counters cc
       LEFT JOIN users u ON u.id=cc.teller_id
       LEFT JOIN branches b ON b.id=cc.branch_id
       ORDER BY cc.opened_at DESC LIMIT 30`
    );
    res.json(r.rows);
  })
);

financeRouter.post(
  '/cash-counters/open',
  auth('cashier', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const opening = Math.round(Number(req.body.opening_cash || 0) * 100);
    const r = await pool.query(
      'INSERT INTO cash_counters(branch_id,teller_id,opening_cash) VALUES($1,$2,$3) RETURNING *',
      [u.branch_id, u.id, opening]
    );
    await audit(pool, u.id, 'counter_open', 'cash_counter', r.rows[0].id);
    res.status(201).json(r.rows[0]);
  })
);

financeRouter.post(
  '/cash-counters/:id/close',
  auth('cashier', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const closing = Math.round(Number(req.body.closing_cash || 0) * 100);
    const r = await pool.query(
      'UPDATE cash_counters SET closing_cash=$1, status=\'reconciled\', closed_at=now() WHERE id=$2 RETURNING *',
      [closing, req.params.id]
    );
    await audit(pool, u.id, 'counter_close', 'cash_counter', req.params.id, {
      closing,
    });
    res.json(r.rows[0]);
  })
);

// Payments & Collections
financeRouter.get(
  '/payments',
  auth(),
  wrap(async (_req, res) => {
    const r = await pool.query(
      `SELECT p.*, m.name member_name, l.product loan_product, a.account_number
       FROM payments p
       LEFT JOIN members m ON m.id=p.member_id
       LEFT JOIN loans l ON l.id=p.loan_id
       LEFT JOIN accounts a ON a.id=p.account_id
       ORDER BY p.created_at DESC LIMIT 100`
    );
    res.json(r.rows);
  })
);

financeRouter.post(
  '/payments',
  auth('cashier', 'officer', 'manager', 'admin'),
  wrap(async (req, res) => {
    const u = me(req);
    const { member_id, loan_id, account_id, purpose, channel } = req.body;
    const amt = Math.round(Number(req.body.amount) * 100);
    const paymentPurpose = purpose || 'emi';
    const paymentChannel = channel || 'UPI';
    if (!(amt > 0) || !Number.isSafeInteger(amt)) {
      throw new HttpError('Payment amount must be a positive valid amount');
    }
    if (!['emi', 'deposit', 'fee', 'other'].includes(paymentPurpose)) {
      throw new HttpError('Invalid payment purpose');
    }
    if (!['UPI', 'NEFT', 'RTGS', 'IMPS', 'Cash', 'Cheque'].includes(paymentChannel)) {
      throw new HttpError('Invalid payment channel');
    }
    if (paymentPurpose === 'emi' && !loan_id) {
      throw new HttpError('Select a loan for an EMI payment');
    }
    if (paymentPurpose === 'deposit' && !account_id) {
      throw new HttpError('Select an account for a deposit payment');
    }
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const isAdmin = u.role === 'admin';
      const accountBranchFilter = isAdmin ? '' : ' AND branch_id=$2';
      const loanBranchFilter = isAdmin ? '' : ' AND m.branch_id=$2';
      const memberBranchFilter = isAdmin ? '' : ' AND branch_id=$2';
      let relatedMemberId = member_id || null;
      if (account_id) {
        const account = (
          await c.query(
            `SELECT member_id FROM accounts
             WHERE id=$1 AND status='active'${accountBranchFilter}
             FOR UPDATE`,
            isAdmin ? [account_id] : [account_id, u.branch_id]
          )
        ).rows[0];
        if (!account || (relatedMemberId && relatedMemberId !== account.member_id)) {
          throw new HttpError('Account not found or not associated with the selected member');
        }
        relatedMemberId = account.member_id;
      }
      if (loan_id) {
        const loan = (
          await c.query(
            `SELECT l.member_id FROM loans l
             JOIN members m ON m.id=l.member_id
             WHERE l.id=$1 AND l.status='sanctioned'${loanBranchFilter}
             FOR UPDATE OF l`,
            isAdmin ? [loan_id] : [loan_id, u.branch_id]
          )
        ).rows[0];
        if (!loan || (relatedMemberId && relatedMemberId !== loan.member_id)) {
          throw new HttpError('Loan not found or not associated with the selected member');
        }
        relatedMemberId = loan.member_id;
      }
      if (relatedMemberId) {
        const member = (
          await c.query(
            `SELECT id FROM members WHERE id=$1${memberBranchFilter}`,
            isAdmin ? [relatedMemberId] : [relatedMemberId, u.branch_id]
          )
        ).rows[0];
        if (!member) throw new HttpError('Member not found in your branch');
      }
      const r = (
        await c.query(
          `INSERT INTO payments(member_id,loan_id,account_id,purpose,channel,amount,collected_by,status)
           VALUES($1,$2,$3,$4,$5,$6,$7,'pending') RETURNING *`,
          [
            relatedMemberId,
            loan_id || null,
            account_id || null,
            paymentPurpose,
            paymentChannel,
            amt,
            u.id,
          ]
        )
      ).rows[0];
      await audit(c, u.id, 'payment_pending', 'payment', r.id, {
        channel: paymentChannel,
        amt,
        purpose: paymentPurpose,
      });
      await c.query('COMMIT');
      res.status(201).json(r);
    } catch (err) {
      await c.query('ROLLBACK');
      throw err;
    } finally {
      c.release();
    }
  })
);
