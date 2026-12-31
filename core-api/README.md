# Digital Banking & SACCO Core API

Standalone TypeScript/Express API. It uses SQLite for durable local storage and `:memory:` for tests. It does not modify or depend on the legacy Laravel application.

## Run

Requires Node.js 20 or newer.

```sh
npm install
JWT_SECRET="$(openssl rand -hex 32)" ADMIN_BOOTSTRAP_KEY="$(openssl rand -hex 32)" npm start
```

By default, the server listens on port 3000 and persists data in `./data/core.sqlite`. Set `CORE_API_DB_PATH=:memory:` to use an in-memory database, and `PORT` to change the port. Set a random `ADMIN_BOOTSTRAP_KEY` (at least 32 characters) for first-admin provisioning, then remove it after creating the administrator:

```sh
curl -X POST http://localhost:3000/api/v1/auth/bootstrap-admin \
  -H 'Content-Type: application/json' -H "X-Bootstrap-Key: $ADMIN_BOOTSTRAP_KEY" \
  -d '{"email":"admin@example.test","password":"change-this-password","full_name":"Administrator"}'
```

Tokens are signed with HS256 and expire after one hour. `JWT_SECRET` must be at least 32 characters. API requests are limited to 120 per minute per client IP; registration, login, and admin bootstrap are additionally limited to 10 per 15 minutes. For multi-instance deployments, configure a shared rate-limit store and trusted proxy settings at the deployment layer. New registrations always receive the `customer` role. Admins can assign customer, teller, or admin roles; only admins can review KYC and view audit logs. KYC accepts a name, phone number, and only the last four digits of an identity number; raw identity documents and numbers are intentionally not retained.

## Money and ledger rules

All monetary request and response values are integer KES minor units (`amount_minor`); floating-point amounts are rejected. Every posting creates an immutable journal entry and signed ledger lines whose sum is zero. Customer wallet/savings balances are calculated from ledger lines and may never go below zero. SQLite triggers prohibit updates and deletes to journal entries, ledger lines, and audit events. Deposits and withdrawals post against the system cash account; loan disbursements and repayments post against loan-receivable and interest accounts.

Every deposit, withdrawal, transfer, loan disbursement, and repayment requires an `Idempotency-Key`. Keys are scoped to the authenticated user; an identical replay returns the original response, while reusing a key for a different request returns `409`.

Loan requests require verified KYC. The default annual nominal rate is 1,200 basis points (12%); a customer may request a rate of 0–100,000 basis points and a 1–60 month term. Installments use equal principal, with the final installment absorbing any remainder; monthly interest is rounded to the nearest minor unit (half up) on the outstanding principal. A repayment pays one full installment in order. Loan approval, rejection, and disbursement require teller/admin access.

## API

All routes are prefixed with `/api/v1`. Except registration, login, admin bootstrap, and health, routes require a JWT in the `Authorization` header.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Public | Create a customer and wallet |
| `POST` | `/auth/login` | Public | Obtain a one-hour token |
| `POST` | `/auth/bootstrap-admin` | Bootstrap key | Create the first administrator |
| `GET` | `/auth/me` | Authenticated | Current profile |
| `PATCH` | `/profile/kyc` | Customer | Submit/update KYC profile |
| `PATCH` | `/users/:userId/kyc` | Admin | Verify or reject KYC |
| `PATCH` | `/users/:userId/role` | Admin | Assign a role |
| `GET`, `POST` | `/accounts` | Authenticated | List or create wallet/savings account |
| `GET` | `/accounts/:accountId` | Owner/staff | Account and live ledger balance |
| `POST` | `/accounts/:accountId/deposits` | Teller/admin | Cash deposit `amount_minor` |
| `POST` | `/accounts/:accountId/withdrawals` | Owner/staff | Withdraw `amount_minor` |
| `POST` | `/transfers` | Authenticated | P2P with `from_account_id`, `to_account_id`, `amount_minor` |
| `GET` | `/accounts/:accountId/statement` | Owner/staff | JSON statement; add `?format=csv` for CSV |
| `POST`, `GET` | `/loans` | Customer / authenticated | Apply for a loan or list loans |
| `GET` | `/loans/:loanId` | Owner/staff | Loan and amortization schedule |
| `POST` | `/loans/:loanId/approve` | Teller/admin | Approve application |
| `POST` | `/loans/:loanId/reject` | Teller/admin | Reject application |
| `POST` | `/loans/:loanId/disburse` | Teller/admin | Disburse approved loan |
| `POST` | `/loans/:loanId/repayments` | Owner/staff | Pay `installment_number` and exact `amount_minor` |
| `GET` | `/audit-logs` | Admin | Read immutable audit trail |

## Check

```sh
npx tsc --noEmit
npm test
```
