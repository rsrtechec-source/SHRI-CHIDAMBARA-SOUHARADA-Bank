CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE branches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),code text UNIQUE NOT NULL,name text NOT NULL);
CREATE TABLE users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),username text UNIQUE NOT NULL,password_hash text NOT NULL,name text NOT NULL,
 role text NOT NULL CHECK(role IN('admin','manager','officer','cashier','accountant','auditor')),branch_id uuid REFERENCES branches,status text NOT NULL DEFAULT 'active');
CREATE SEQUENCE member_seq START 1001; CREATE SEQUENCE account_seq START 100001;
CREATE TABLE members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),member_number text UNIQUE NOT NULL DEFAULT 'M'||nextval('member_seq'),
 name text NOT NULL,phone text,email text,pan_masked text,address text,kyc_status text NOT NULL DEFAULT 'pending',status text NOT NULL DEFAULT 'active',
 branch_id uuid REFERENCES branches,created_by uuid REFERENCES users,created_at timestamptz DEFAULT now());
CREATE TABLE accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_number text UNIQUE NOT NULL DEFAULT 'A'||nextval('account_seq'),
 member_id uuid NOT NULL REFERENCES members,type text NOT NULL CHECK(type IN('savings','current','fd','rd','pigmy')),
 balance bigint NOT NULL DEFAULT 0 CHECK(balance>=0),status text NOT NULL DEFAULT 'active',branch_id uuid REFERENCES branches,created_at timestamptz DEFAULT now());
CREATE TABLE transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid NOT NULL REFERENCES accounts,
 type text NOT NULL CHECK(type IN('deposit','withdrawal')),amount bigint NOT NULL CHECK(amount>0),description text,
 maker_id uuid NOT NULL REFERENCES users,checker_id uuid REFERENCES users,status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','posted','rejected')),
 created_at timestamptz DEFAULT now());
CREATE TABLE vouchers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),txn_id uuid NOT NULL REFERENCES transactions,gl_account text NOT NULL,
 debit bigint NOT NULL DEFAULT 0 CHECK(debit>=0),credit bigint NOT NULL DEFAULT 0 CHECK(credit>=0));
CREATE TABLE loans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),member_id uuid NOT NULL REFERENCES members,product text NOT NULL,
 principal bigint NOT NULL CHECK(principal>0),rate numeric NOT NULL,months int NOT NULL CHECK(months>0),emi bigint NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','sanctioned','rejected')),maker_id uuid REFERENCES users,checker_id uuid REFERENCES users,created_at timestamptz DEFAULT now());
CREATE TABLE audit_events(id bigserial PRIMARY KEY,actor_id uuid,action text NOT NULL,entity_type text,entity_id text,detail jsonb,at timestamptz DEFAULT now());
CREATE FUNCTION no_change() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'audit_events is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_ro BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION no_change();
