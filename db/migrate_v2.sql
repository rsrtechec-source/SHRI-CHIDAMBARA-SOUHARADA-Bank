-- CoopSphere Phase 2 Enterprise Migration (idempotent)
ALTER TABLE branches ADD COLUMN IF NOT EXISTS city text DEFAULT 'Bengaluru';
ALTER TABLE branches ADD COLUMN IF NOT EXISTS ifsc text DEFAULT 'COOP0000001';
ALTER TABLE branches ADD COLUMN IF NOT EXISTS cash_balance bigint NOT NULL DEFAULT 50000000;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';

ALTER TABLE members ADD COLUMN IF NOT EXISTS aadhaar_masked text;
ALTER TABLE members ADD COLUMN IF NOT EXISTS dob date;
ALTER TABLE members ADD COLUMN IF NOT EXISTS nominee_name text;
ALTER TABLE members ADD COLUMN IF NOT EXISTS nominee_relation text;
ALTER TABLE members ADD COLUMN IF NOT EXISTS kyc_doc_type text DEFAULT 'PAN+Aadhaar';
ALTER TABLE members ADD COLUMN IF NOT EXISTS kyc_verified_by uuid REFERENCES users;

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS interest_rate numeric NOT NULL DEFAULT 4.0;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS tenure_months int;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS maturity_date date;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS joint_holder_name text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE loans ADD COLUMN IF NOT EXISTS disbursed_at timestamptz;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS paid_amount bigint NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS overdue_amount bigint NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS npa_status text NOT NULL DEFAULT 'standard';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS closed_at timestamptz;

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  code text PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('Asset','Liability','Equity','Income','Expense')),
  balance bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  narration text NOT NULL,
  branch_id uuid REFERENCES branches,
  created_by uuid REFERENCES users,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES journal_entries ON DELETE CASCADE,
  gl_code text NOT NULL REFERENCES chart_of_accounts(code),
  debit bigint NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit bigint NOT NULL DEFAULT 0 CHECK (credit >= 0)
);

CREATE TABLE IF NOT EXISTS cash_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid REFERENCES branches,
  teller_id uuid REFERENCES users,
  business_date date NOT NULL DEFAULT current_date,
  opening_cash bigint NOT NULL DEFAULT 0,
  cash_in bigint NOT NULL DEFAULT 0,
  cash_out bigint NOT NULL DEFAULT 0,
  closing_cash bigint,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','reconciled')),
  opened_at timestamptz DEFAULT now(),
  closed_at timestamptz
);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no text UNIQUE NOT NULL DEFAULT 'PAY-' || substr(md5(random()::text), 1, 8),
  member_id uuid REFERENCES members,
  loan_id uuid REFERENCES loans,
  account_id uuid REFERENCES accounts,
  purpose text NOT NULL CHECK (purpose IN ('emi','deposit','fee','other')),
  channel text NOT NULL CHECK (channel IN ('UPI','NEFT','RTGS','IMPS','Cash','Cheque')),
  amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','failed')),
  collected_by uuid REFERENCES users,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emp_code text UNIQUE NOT NULL,
  name text NOT NULL,
  department text NOT NULL,
  designation text NOT NULL,
  branch_id uuid REFERENCES branches,
  salary bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active',
  joined_at date DEFAULT current_date
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  leave_type text NOT NULL,
  days int NOT NULL CHECK (days > 0),
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('SMS','Email','WhatsApp')),
  recipient text NOT NULL,
  category text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'sent',
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_docs (
  id serial PRIMARY KEY,
  title text NOT NULL,
  category text NOT NULL,
  content text NOT NULL
);

INSERT INTO chart_of_accounts (code, name, category, balance) VALUES
  ('1001', 'Cash in Hand', 'Asset', 50000000),
  ('1002', 'Bank Balances', 'Asset', 120000000),
  ('1101', 'Loans & Advances', 'Asset', 0),
  ('2001', 'Member Deposits', 'Liability', 0),
  ('3001', 'Share Capital', 'Equity', 170000000),
  ('4001', 'Interest Income', 'Income', 0),
  ('4002', 'Processing & Service Fees', 'Income', 0),
  ('5001', 'Interest Expense', 'Expense', 0),
  ('5002', 'Staff & Operating Expenses', 'Expense', 0)
ON CONFLICT (code) DO NOTHING;

INSERT INTO knowledge_docs (title, category, content) VALUES
  ('Customer Registration & KYC', 'Members', 'Open Members -> Add Member. Enter full name, phone, PAN, Aadhaar, and nominee details. A Manager or Officer can then verify KYC status from the member row.'),
  ('Opening Accounts & Deposits', 'Accounts', 'First ensure the Member exists. Open Accounts -> select Member, Account Type (savings, current, fd, rd, pigmy), interest rate, and tenure for FD/RD.'),
  ('Maker-Checker Teller Workflow', 'Transactions', 'Cashiers or Officers submit deposits/withdrawals in Transactions. A Branch Manager must approve or reject pending transactions; makers cannot approve their own entries.'),
  ('Loan Sanction & NPA Policy', 'Loans', 'Officers create loan applications (personal, gold, business, agricultural, vehicle, mortgage). Managers sanction loans and disburse funds. Overdue loans > 90 days are flagged as NPA.'),
  ('Double-Entry Accounting', 'Finance', 'Every posted transaction and manual journal entry must balance total debits and credits across the Chart of Accounts (Assets, Liabilities, Equity, Income, Expense).')
ON CONFLICT DO NOTHING;
