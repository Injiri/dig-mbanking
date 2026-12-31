import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const SYSTEM_ACCOUNT_IDS = {
  cash: "system-cash",
  loans: "system-loans",
  interest: "system-interest",
} as const;

const schema = `
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('customer', 'teller', 'admin')),
    full_name TEXT NOT NULL,
    phone_number TEXT,
    national_id_last4 TEXT,
    kyc_status TEXT NOT NULL DEFAULT 'unverified'
      CHECK (kyc_status IN ('unverified', 'pending', 'verified', 'rejected')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id),
    type TEXT NOT NULL CHECK (type IN ('wallet', 'savings', 'system_cash', 'loan_receivable', 'interest_income')),
    currency TEXT NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS accounts_user_id_idx ON accounts(user_id);

  CREATE TABLE IF NOT EXISTS journal_entries (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    reference TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ledger_lines (
    id TEXT PRIMARY KEY,
    journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
    account_id TEXT NOT NULL REFERENCES accounts(id),
    amount_minor INTEGER NOT NULL CHECK (amount_minor != 0),
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ledger_lines_account_idx ON ledger_lines(account_id, created_at);

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    user_id TEXT NOT NULL REFERENCES users(id),
    key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT REFERENCES users(id),
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at);

  CREATE TABLE IF NOT EXISTS loans (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    account_id TEXT NOT NULL REFERENCES accounts(id),
    principal_minor INTEGER NOT NULL CHECK (principal_minor > 0),
    remaining_principal_minor INTEGER NOT NULL CHECK (remaining_principal_minor >= 0),
    annual_rate_bps INTEGER NOT NULL CHECK (annual_rate_bps BETWEEN 0 AND 100000),
    term_months INTEGER NOT NULL CHECK (term_months BETWEEN 1 AND 60),
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'disbursed', 'repaid', 'rejected')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS loan_installments (
    loan_id TEXT NOT NULL REFERENCES loans(id),
    installment_number INTEGER NOT NULL,
    principal_minor INTEGER NOT NULL,
    interest_minor INTEGER NOT NULL,
    paid_at TEXT,
    PRIMARY KEY (loan_id, installment_number)
  );

  CREATE TRIGGER IF NOT EXISTS journal_entries_no_update
    BEFORE UPDATE ON journal_entries BEGIN SELECT RAISE(ABORT, 'journal entries are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS journal_entries_no_delete
    BEFORE DELETE ON journal_entries BEGIN SELECT RAISE(ABORT, 'journal entries are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS ledger_lines_no_update
    BEFORE UPDATE ON ledger_lines BEGIN SELECT RAISE(ABORT, 'ledger lines are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS ledger_lines_no_delete
    BEFORE DELETE ON ledger_lines BEGIN SELECT RAISE(ABORT, 'ledger lines are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS audit_logs_no_update
    BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit logs are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete
    BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit logs are immutable'); END;
`;

export function openDatabase(path = ":memory:"): Database.Database {
  if (path !== ":memory:") {
    const absolutePath = resolve(path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    path = absolutePath;
  }

  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(schema);
  const now = new Date().toISOString();

  const insertSystemAccount = db.prepare(
    "INSERT OR IGNORE INTO accounts (id, user_id, type, created_at) VALUES (?, NULL, ?, ?)",
  );
  insertSystemAccount.run(SYSTEM_ACCOUNT_IDS.cash, "system_cash", now);
  insertSystemAccount.run(SYSTEM_ACCOUNT_IDS.loans, "loan_receivable", now);
  insertSystemAccount.run(SYSTEM_ACCOUNT_IDS.interest, "interest_income", now);

  return db;
}
