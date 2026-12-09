import { FormEvent, useEffect, useState } from 'react';
import { api, Chip, EmptyRow, fd, inr, Row, useList } from '../api';

export function Dashboard({ onNav, userName }: { onNav: (v: string) => void; userName?: string }) {
  const [s, set] = useState<Row | null>(null);
  const [branches] = useList('/branches');
  const [branchId, setBranchId] = useState('');

  useEffect(() => {
    api('/dashboard/summary' + (branchId ? `?branch_id=${branchId}` : ''))
      .then(set)
      .catch(() => {});
  }, [branchId]);

  if (!s) return <p>Loading dashboard...</p>;
  const max = Math.max(1, ...s.week.map((w: Row) => w.total));

  return (
    <>
      <div className="top-row">
        <div>
          <div className="eyebrow">BANKING OVERVIEW</div>
          <h2 style={{ marginBottom: 2 }}>Good day, {userName || 'Administrator'}</h2>
          <span className="muted">Here is what is happening across your cooperative bank today.</span>
        </div>
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">All Branches (Head Office View)</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>{b.code} · {b.name}</option>
          ))}
        </select>
      </div>

      <div className="cards">
        <div className="card g1">Members<b>{s.members}</b></div>
        <div className="card g2">Accounts<b>{s.accounts}</b></div>
        <div className="card g3">Total deposits<b>{inr(s.deposits)}</b></div>
        <div className="card g4">Loans sanctioned<b>{inr(s.loans)}</b></div>
        <div className="card g1">Today's postings<b>{inr(s.today)}</b></div>
        <div className="card g2">Pending approvals<b>{s.pending}</b></div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <h3>Weekly banking activity</h3>
          <div className="bars">
            {s.week.map((w: Row) => (
              <div key={w.day}>
                <i style={{ height: Math.max(6, (w.total / max) * 110) }} />
                {w.day}
              </div>
            ))}
          </div>
        </div>
        <div className="panel">
          <h3>Quick actions</h3>
          <div className="quick-grid">
            <button className="btn sm" onClick={() => onNav('Members')}>+ New Member</button>
            <button className="btn sm" onClick={() => onNav('Accounts')}>+ Open Account</button>
            <button className="btn sm" onClick={() => onNav('Transactions')}>Deposit / Withdraw</button>
            <button className="btn sm" onClick={() => onNav('Loans')}>+ Loan Application</button>
            <button className="btn sm alt" onClick={() => onNav('Payments')}>Collect EMI / UPI</button>
            <button className="btn sm alt" onClick={() => onNav('Reports')}>View Reports</button>
          </div>
          <h4 style={{ marginTop: 16 }}>Account Mix</h4>
          <div className="mix">
            {(s.accountTypes || []).map((t: Row) => (
              <span key={t.type} className="chip">{t.type.toUpperCase()}: {t.count}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="panel">
        <h3>Recent transactions</h3>
        <table>
          <thead>
            <tr><th>Date</th><th>Account</th><th>Member</th><th>Type</th><th className="num">Amount</th><th>Status</th></tr>
          </thead>
          <tbody>
            {!(s.recentTransactions || []).length && <EmptyRow cols={6} msg="No transactions yet — record a deposit or withdrawal in Transactions." />}
            {(s.recentTransactions || []).map((r: Row) => (
              <tr key={r.id}>
                <td>{new Date(r.created_at).toLocaleString()}</td>
                <td>{r.account_number}</td>
                <td>{r.member_name}</td>
                <td>{r.type}</td>
                <td className="num">{inr(r.amount)}</td>
                <td><Chip s={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Members({ role }: { role: string }) {
  const [rows, load] = useList('/members');
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');

  const add = async (e: FormEvent) => {
    const f = fd(e);
    const form = e.currentTarget as HTMLFormElement;
    try {
      await api('/members', 'POST', f);
      setErr('');
      form.reset();
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };

  const verifyKyc = async (id: string, status: string) => {
    try {
      await api(`/members/${id}/kyc`, 'POST', { status });
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };

  return (
    <>
      <h2>Members & KYC</h2>
      {['officer', 'manager', 'admin'].includes(role) && (
        <form className="panel row" onSubmit={add}>
          <label>Name<input name="name" required /></label>
          <label>Phone<input name="phone" /></label>
          <label>Email<input name="email" type="email" /></label>
          <label>PAN<input name="pan" /></label>
          <label>Aadhaar<input name="aadhaar" /></label>
          <label>DOB<input name="dob" type="date" /></label>
          <label>Nominee<input name="nominee_name" /></label>
          <label>Relation<input name="nominee_relation" /></label>
          <label>Address<input name="address" /></label>
          <button className="btn">+ Add member</button>
          {err && <div className="err" role="alert">{err}</div>}
        </form>
      )}
      <div className="panel">
        <label>
          Search
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              load('/members?q=' + encodeURIComponent(e.target.value));
            }}
            placeholder="Name, number or phone"
          />
        </label>
        <br /><br />
        <table>
          <thead>
            <tr><th>No.</th><th>Name</th><th>Phone</th><th>PAN</th><th>Aadhaar</th><th>Nominee</th><th>KYC</th><th /></tr>
          </thead>
          <tbody>
            {!rows.length && <EmptyRow cols={8} msg="No members found — use the form above to register a member." />}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.member_number}</td>
                <td>{r.name}</td>
                <td>{r.phone || '—'}</td>
                <td>{r.pan_masked || '—'}</td>
                <td>{r.aadhaar_masked || '—'}</td>
                <td>{r.nominee_name ? `${r.nominee_name} (${r.nominee_relation || ''})` : '—'}</td>
                <td><Chip s={r.kyc_status} /></td>
                <td>
                  {['officer', 'manager', 'admin'].includes(role) && r.kyc_status === 'pending' && (
                    <>
                      <button className="btn sm alt" onClick={() => verifyKyc(r.id, 'verified')}>Verify</button>{' '}
                      <button className="btn sm no" onClick={() => verifyKyc(r.id, 'rejected')}>Reject</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Accounts({ role }: { role: string }) {
  const [rows, load] = useList('/accounts');
  const [ms] = useList('/members');
  const [err, setErr] = useState('');
  const [stmt, setStmt] = useState<Row[] | null>(null);

  const setStatus = async (id: string, status: string) => {
    try {
      await api(`/accounts/${id}/status`, 'POST', { status });
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };

  const calcInterest = async (id: string) => {
    try {
      const r = await api(`/accounts/${id}/interest`, 'POST');
      setErr(`Credited monthly interest: ${inr(r.credited)}`);
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };

  return (
    <>
      <h2>Accounts & Deposits (Savings / Current / FD / RD / Pigmy)</h2>
      {['officer', 'manager', 'admin'].includes(role) && (
        <form
          className="panel row"
          onSubmit={async (e) => {
            const f = fd(e);
            const form = e.currentTarget as HTMLFormElement;
            try {
              await api('/accounts', 'POST', f);
              setErr('');
              form.reset();
              load();
            } catch (x: any) {
              setErr(x.message);
            }
          }}
        >
          <label>
            Member
            <select name="member_id" required>
              {ms.map((m) => (
                <option key={m.id} value={m.id}>{m.member_number} · {m.name}</option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select name="type">
              {['savings', 'current', 'fd', 'rd', 'pigmy'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>Opening Balance (₹)<input name="opening_balance" type="number" min="0" step="0.01" defaultValue="0" /></label>
          <label>Interest %<input name="interest_rate" type="number" step="0.1" defaultValue="4.0" /></label>
          <label>Tenure (mo, FD/RD)<input name="tenure_months" type="number" min="1" /></label>
          <label>Joint Holder<input name="joint_holder_name" /></label>
          <button className="btn">+ Open account</button>
          {err && <div className="err">{err}</div>}
        </form>
      )}
      <div className="panel">
        <table>
          <thead>
            <tr><th>Account</th><th>Member</th><th>Type</th><th>Rate</th><th>Maturity</th><th className="num">Balance</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {!rows.length && <EmptyRow cols={8} msg="No accounts yet — open a Savings, Current, FD, RD, or Pigmy account above." />}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.account_number}</td>
                <td>{r.member_name}{r.joint_holder_name ? ` & ${r.joint_holder_name}` : ''}</td>
                <td>{r.type.toUpperCase()}</td>
                <td>{r.interest_rate}%</td>
                <td>{r.maturity_date ? r.maturity_date.slice(0, 10) : '—'}</td>
                <td className="num">{inr(r.balance)}</td>
                <td><Chip s={r.status} /></td>
                <td>
                  <button className="btn sm" onClick={() => api(`/accounts/${r.id}/statement`).then(setStmt)}>Statement</button>{' '}
                  {['manager', 'accountant', 'admin'].includes(role) && r.status === 'active' && (
                    <button className="btn sm alt" onClick={() => calcInterest(r.id)}>+ Interest</button>
                  )}{' '}
                  {['manager', 'admin'].includes(role) && r.status === 'active' && (
                    <button className="btn sm no" onClick={() => setStatus(r.id, 'frozen')}>Freeze</button>
                  )}
                  {['manager', 'admin'].includes(role) && r.status === 'frozen' && (
                    <button className="btn sm alt" onClick={() => setStatus(r.id, 'active')}>Unfreeze</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {stmt && (
        <div className="panel">
          <div className="top-row">
            <h3>Account Statement</h3>
            <button className="btn sm no" onClick={() => setStmt(null)}>Close</button>
          </div>
          <table>
            <thead><tr><th>Date</th><th>Type</th><th className="num">Amount</th><th>Description</th><th>Status</th></tr></thead>
            <tbody>
              {stmt.map((t) => (
                <tr key={t.id}>
                  <td>{new Date(t.created_at).toLocaleString()}</td>
                  <td>{t.type}</td>
                  <td className="num">{inr(t.amount)}</td>
                  <td>{t.description || '—'}</td>
                  <td><Chip s={t.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function Transactions({ role }: { role: string }) {
  const [rows, load] = useList('/transactions');
  const [counters, loadCounters] = useList('/cash-counters');
  const [as] = useList('/accounts');
  const [err, setErr] = useState('');

  const decide = async (id: string, d: string) => {
    try {
      await api(`/transactions/${id}/${d}`, 'POST');
      setErr('');
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };

  return (
    <>
      <h2>Teller & Cash Counter Operations</h2>
      {['cashier', 'manager', 'admin'].includes(role) && (
        <div className="panel">
          <h3>Daily Cash Counter</h3>
          <form
            className="row"
            onSubmit={async (e) => {
              const f = fd(e);
              await api('/cash-counters/open', 'POST', f);
              loadCounters();
            }}
          >
            <label>Opening Cash (₹)<input name="opening_cash" type="number" defaultValue="100000" required /></label>
            <button className="btn sm alt">Open Counter</button>
          </form>
          {counters.slice(0, 3).map((c) => (
            <div key={c.id} style={{ marginTop: 8, fontSize: 13 }}>
              {c.teller_name} · Opened: {inr(c.opening_cash)} · Status: <Chip s={c.status} />{' '}
              {c.status === 'open' && (
                <button
                  className="btn sm"
                  onClick={async () => {
                    await api(`/cash-counters/${c.id}/close`, 'POST', { closing_cash: c.opening_cash / 100 });
                    loadCounters();
                  }}
                >
                  Close & Reconcile
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {['cashier', 'officer'].includes(role) && (
        <form
          className="panel row"
          onSubmit={async (e) => {
            const f = fd(e);
            const form = e.currentTarget as HTMLFormElement;
            try {
              await api('/transactions', 'POST', f);
              setErr('');
              form.reset();
              load();
            } catch (x: any) {
              setErr(x.message);
            }
          }}
        >
          <label>
            Account
            <select name="account_id" required>
              {as.map((a) => (
                <option key={a.id} value={a.id}>{a.account_number} · {a.member_name}</option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select name="type">
              <option>deposit</option>
              <option>withdrawal</option>
            </select>
          </label>
          <label>Amount (₹)<input name="amount" type="number" min="1" step="0.01" required /></label>
          <label>Description / Cheque No.<input name="description" /></label>
          <button className="btn">Submit for approval</button>
        </form>
      )}
      {err && <div className="err" role="alert">{err}</div>}
      <div className="panel">
        <table>
          <thead>
            <tr><th>Date</th><th>Account</th><th>Member</th><th>Type</th><th className="num">Amount</th><th>Maker</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {!rows.length && <EmptyRow cols={8} msg="No teller transactions yet — sign in as cashier or officer to submit one." />}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.created_at).toLocaleString()}</td>
                <td>{r.account_number}</td>
                <td>{r.member_name}</td>
                <td>{r.type}</td>
                <td className="num">{inr(r.amount)}</td>
                <td>{r.maker}</td>
                <td><Chip s={r.status} /></td>
                <td>
                  {['manager', 'admin'].includes(role) && r.status === 'pending' && (
                    <>
                      <button className="btn sm alt" onClick={() => decide(r.id, 'approve')}>Approve</button>{' '}
                      <button className="btn sm no" onClick={() => decide(r.id, 'reject')}>Reject</button>
                    </>
                  )}
                  {['manager', 'admin'].includes(role) && r.status === 'posted' && (
                    <button className="btn sm no" onClick={() => decide(r.id, 'reverse')}>Reverse</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Loans({ role }: { role: string }) {
  const [rows, load] = useList('/loans');
  const [ms] = useList('/members');
  const [err, setErr] = useState('');
  const [sch, setSch] = useState<Row[]>([]);
  const [elig, setElig] = useState<{ maxEmi: number; maxPrincipal: number } | null>(null);

  const decide = async (id: string, d: string) => {
    try {
      await api(`/loans/${id}/${d}`, 'POST');
      setErr('');
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };

  return (
    <>
      <h2>Loans & Recovery Management</h2>
      <div className="panel">
        <h3>Loan Eligibility Calculator</h3>
        <form
          className="row"
          onSubmit={async (e) => {
            const r = await api('/loans/eligibility', 'POST', fd(e));
            setElig(r);
          }}
        >
          <label>Monthly Income (₹)<input name="monthly_income" type="number" defaultValue="50000" required /></label>
          <label>Existing EMI (₹)<input name="existing_emi" type="number" defaultValue="0" /></label>
          <label>Rate % p.a.<input name="rate" type="number" step="0.1" defaultValue="10.5" /></label>
          <label>Months<input name="months" type="number" defaultValue="36" /></label>
          <button className="btn sm alt">Check Eligibility</button>
        </form>
        {elig && (
          <p style={{ marginTop: 10 }}>
            Eligible Max EMI: <b>₹{elig.maxEmi.toLocaleString('en-IN')}</b> · Max Principal: <b>₹{elig.maxPrincipal.toLocaleString('en-IN')}</b>
          </p>
        )}
      </div>

      {['officer', 'manager', 'admin'].includes(role) && (
        <form
          className="panel row"
          onSubmit={async (e) => {
            const f = fd(e);
            const form = e.currentTarget as HTMLFormElement;
            try {
              await api('/loans', 'POST', f);
              setErr('');
              form.reset();
              load();
            } catch (x: any) {
              setErr(x.message);
            }
          }}
        >
          <label>
            Member
            <select name="member_id" required>
              {ms.map((m) => (
                <option key={m.id} value={m.id}>{m.member_number} · {m.name}</option>
              ))}
            </select>
          </label>
          <label>
            Product
            <select name="product">
              {['personal', 'gold', 'business', 'agricultural', 'vehicle', 'mortgage'].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>Principal (₹)<input name="principal" type="number" min="1" required /></label>
          <label>Rate % p.a.<input name="rate" type="number" step="0.01" required /></label>
          <label>Months<input name="months" type="number" min="1" required /></label>
          <button className="btn">+ New application</button>
        </form>
      )}
      {err && <div className="err" role="alert">{err}</div>}
      <div className="panel">
        <table>
          <thead>
            <tr><th>Member</th><th>Product</th><th className="num">Principal</th><th className="num">EMI</th><th className="num">Paid</th><th>Status</th><th>NPA</th><th /></tr>
          </thead>
          <tbody>
            {!rows.length && <EmptyRow cols={8} msg="No loan applications yet — create one using the form above." />}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.member_name}</td>
                <td>{r.product}</td>
                <td className="num">{inr(r.principal)}</td>
                <td className="num">{inr(r.emi)}</td>
                <td className="num">{inr(r.paid_amount)}</td>
                <td><Chip s={r.status} /></td>
                <td><Chip s={r.npa_status === 'npa' ? 'rejected' : 'active'} /></td>
                <td>
                  <button className="btn sm" onClick={() => api(`/loans/${r.id}/schedule`).then(setSch)}>Schedule</button>{' '}
                  {['manager', 'admin'].includes(role) && r.status === 'pending' && (
                    <>
                      <button className="btn sm alt" onClick={() => decide(r.id, 'approve')}>Sanction</button>{' '}
                      <button className="btn sm no" onClick={() => decide(r.id, 'reject')}>Reject</button>
                    </>
                  )}
                  {['manager', 'admin'].includes(role) && r.status === 'sanctioned' && !r.disbursed_at && (
                    <button className="btn sm alt" onClick={() => decide(r.id, 'disburse')}>Disburse</button>
                  )}{' '}
                  {['manager', 'admin'].includes(role) && r.status === 'sanctioned' && (
                    <button className="btn sm no" onClick={() => decide(r.id, 'npa')}>
                      {r.npa_status === 'npa' ? 'Clear NPA' : 'Flag NPA'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sch.length > 0 && (
        <div className="panel">
          <h3>Repayment schedule</h3>
          <table>
            <thead><tr><th>#</th><th className="num">Principal</th><th className="num">Interest</th><th className="num">Balance</th></tr></thead>
            <tbody>
              {sch.map((s) => (
                <tr key={s.no}>
                  <td>{s.no}</td>
                  <td className="num">{inr(s.principal)}</td>
                  <td className="num">{inr(s.interest)}</td>
                  <td className="num">{inr(s.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
