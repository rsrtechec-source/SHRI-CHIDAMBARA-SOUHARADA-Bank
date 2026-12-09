import { Router } from 'express';
import { auth } from '../auth.js';
import { pool, wrap } from '../db.js';
import { HttpError } from '../errors.js';

export const aiRouter = Router();

const fmtInr = (paise: number) =>
  '₹' + (Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

aiRouter.post(
  '/ai/chat',
  auth(),
  wrap(async (req, res) => {
    const q = String(req.body.question || '').trim();
    if (!q) throw new HttpError('Ask a question');
    const ql = q.toLowerCase();

    // 1. Live natural-language reporting queries
    if (ql.includes('deposit') && (ql.includes('today') || ql.includes('total') || ql.includes('show'))) {
      const r = await pool.query(
        `SELECT
          (SELECT COALESCE(sum(amount),0) FROM transactions WHERE type='deposit' AND status='posted' AND created_at::date=current_date) today_dep,
          (SELECT COALESCE(sum(balance),0) FROM accounts) total_dep,
          (SELECT count(*) FROM accounts WHERE type IN ('fd','rd')) fdrd_count`
      );
      const row = r.rows[0];
      return res.json({
        answer: `Today's posted deposits: ${fmtInr(row.today_dep)}. Total deposit base across all accounts: ${fmtInr(row.total_dep)} (${row.fdrd_count} FD/RD accounts).`,
        sources: ['Live PostgreSQL: transactions, accounts'],
      });
    }

    if (ql.includes('pending') || ql.includes('approval')) {
      const r = await pool.query(
        `SELECT
          (SELECT count(*) FROM transactions WHERE status='pending') txns,
          (SELECT count(*) FROM loans WHERE status='pending') loans`
      );
      const row = r.rows[0];
      return res.json({
        answer: `There are currently ${row.txns} pending teller transactions and ${row.loans} pending loan applications awaiting Manager approval.`,
        sources: ['Live PostgreSQL: transactions, loans'],
      });
    }

    if (ql.includes('npa') || ql.includes('overdue') || ql.includes('loan')) {
      const r = await pool.query(
        `SELECT
          (SELECT count(*) FROM loans WHERE status='sanctioned') sanctioned,
          (SELECT COALESCE(sum(principal),0) FROM loans WHERE status='sanctioned') total_principal,
          (SELECT count(*) FROM loans WHERE npa_status='npa') npa_count`
      );
      const row = r.rows[0];
      return res.json({
        answer: `Loan portfolio: ${row.sanctioned} sanctioned loans totaling ${fmtInr(row.total_principal)}, with ${row.npa_count} account(s) flagged as NPA.`,
        sources: ['Live PostgreSQL: loans'],
      });
    }

    if (ql.includes('member') || ql.includes('customer') || ql.includes('kyc')) {
      if (ql.includes('how') || ql.includes('register') || ql.includes('add')) {
        // fall through to RAG
      } else {
        const r = await pool.query(
          `SELECT count(*) total, count(*) FILTER (WHERE kyc_status='verified') verified, count(*) FILTER (WHERE kyc_status='pending') pending FROM members`
        );
        const row = r.rows[0];
        return res.json({
          answer: `Total registered members: ${row.total} (${row.verified} KYC verified, ${row.pending} KYC pending).`,
          sources: ['Live PostgreSQL: members'],
        });
      }
    }

    if (ql.includes('branch') || ql.includes('profit') || ql.includes('balance sheet')) {
      const b = await pool.query('SELECT count(*) c FROM branches');
      const coa = await pool.query(
        `SELECT category, COALESCE(sum(balance),0) total FROM chart_of_accounts GROUP BY category`
      );
      const summary = coa.rows
        .map((x: any) => `${x.category}: ${fmtInr(Math.abs(x.total))}`)
        .join(' | ');
      return res.json({
        answer: `Active branches: ${b.rows[0].c}. General Ledger summary — ${summary}.`,
        sources: ['Live PostgreSQL: branches, chart_of_accounts'],
      });
    }

    // 2. RAG knowledge-base search
    const words = ql.split(/\W+/).filter((w) => w.length > 2);
    const docs = (await pool.query('SELECT * FROM knowledge_docs')).rows;
    const ranked = docs
      .map((d: any) => {
        const txt = `${d.title} ${d.category} ${d.content}`.toLowerCase();
        const score = words.reduce((s, w) => s + (txt.includes(w) ? 1 : 0), 0);
        return { ...d, score };
      })
      .filter((d: any) => d.score > 0)
      .sort((a: any, b: any) => b.score - a.score);

    if (ranked.length > 0) {
      return res.json({
        answer: `${ranked[0].title}: ${ranked[0].content}`,
        sources: ranked.slice(0, 2).map((d: any) => `KB: ${d.title}`),
      });
    }

    return res.json({
      answer:
        'I can help with CoopSphere workflows and live banking insights! Try asking: "Show today\'s deposits", "How many pending approvals?", "Loan and NPA summary", "How do I register a customer?", or "Show branch & GL summary".',
      sources: ['CoopSphere AI Assistant'],
    });
  })
);
