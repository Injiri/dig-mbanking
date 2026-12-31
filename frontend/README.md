# Kijani Digital Banking

A mobile-first React + Vite + TypeScript + Tailwind application. It is isolated
from the legacy Laravel Mix/Blade application; no existing backend views or routes
are changed.

## Run

Use Node.js 22.12+ (or 24+) and npm:

```sh
cd /home/runner/work/dig-mbanking/dig-mbanking/frontend
npm install
npm run dev
```

Open the URL printed by Vite. For a production build and tests:

```sh
npm run build
npm test
npm run lint
npm run preview
```

The build is emitted to `frontend/dist/`. Serve it as a standalone static site.
Tests use Vitest, jsdom and React Testing Library; `npm run test:watch` enables
watch mode.

## Demo Mode

Without `VITE_API_URL`, the app starts immediately with realistic, fictional
member data. Switch between **Customer banking** and **Teller / Admin** at the top.

- KES/USD wallets; M-Pesa requests, transfers and withdrawals.
- Searchable transactions with type, status, currency and inclusive date filters.
  CSV exports include all matching rows, not just the dashboard preview.
- Loan repayment progress, repayments and applications.
- KYC reviews, loan approval/rejection, read-only ledger and daily KES liquidity.
- Empty states, retryable service errors, accessible modal dialogs and responsive
  navigation.

Demo mutations live only in memory and reset on a page reload. Transfers,
withdrawals and repayments debit the selected wallet. M-Pesa deposits remain
pending and never credit unconfirmed money. Loan applications and approvals do
not disburse funds. There are no real phone prompts, document checks or payments.
The opening balance and opening liquidity represent prior activity not fully
included in the sample ledger.

## Live integration

Set `VITE_API_URL` in `frontend/.env.local`, then restart Vite (or rebuild):

```dotenv
VITE_API_URL=https://your-banking-host.example/api
```

This selects live mode, with **no fallback to demo data** on failure. Use HTTPS in
production. `VITE_` variables are public build-time settings: never put credentials
or API secrets in them.

**The current Laravel backend only exposes `/api/user`. The banking endpoints
below are an integration contract, not implemented backend functionality.** Live
mode requires a backend implementing this contract and an authenticated session.
The frontend is not a replacement authentication or authorization system.

| Method | Path relative to `VITE_API_URL` | Request | Response |
| --- | --- | --- | --- |
| GET | `/dashboard` | — | `Dashboard` |
| POST | `/banking/actions` | `ActionRequest` | `{ "message": "..." }` |
| PATCH | `/admin/kyc/:id` | `{ "decision": "approved" \| "rejected" }` | `{ "message": "..." }` |
| PATCH | `/admin/loans/:id` | `{ "decision": "approved" \| "rejected" }` | `{ "message": "..." }` |

The exact shapes are in `src/types.ts`; responses are plain JSON, not wrapped in
`data`. All monetary values are **integer minor units** (100 = KES 1.00 / USD 1.00).
Transaction amounts are unsigned; `direction` distinguishes credit/debit.
Timestamps use ISO 8601; transaction date filtering uses the UTC calendar date.
`liquidity` contains daily settled KES inflow/outflow, current KES available funds
and the active member count; USD must be accounted for separately by the backend.
`updatedAt` is the dashboard snapshot time.

`ActionRequest.action` is `deposit`, `transfer`, `withdrawal`, `loan` or `repayment`.
Every action includes `currency` and `amount`. Deposits require a Kenyan M-Pesa
`recipient` and KES; transfers require a `recipient`; loans require `purpose` and
`termMonths` (1–60); repayments require `loanId`. A successful mutation is followed
by a dashboard refresh. A deposit request is not proof of settled funds.

The client sends `credentials: include` and `Accept: application/json`. Establish
the session through your existing login flow. For CSRF-protected mutations, the
client sends `X-CSRF-TOKEN` from an injected `<meta name="csrf-token">`, or
`X-XSRF-TOKEN` from a readable `XSRF-TOKEN` cookie. Initialize the CSRF session using
your backend's supported flow before use. Cross-origin hosting requires an exact
allowed origin, credentialed CORS and appropriate secure cookie settings; same
origin hosting is recommended.

The backend must enforce authentication, role/ownership checks, KYC eligibility,
balance and loan limits, idempotent payment handling, atomic ledger updates,
auditable reviews and M-Pesa settlement verification. Only `teller`/`admin` roles
see the console; this UI gating is not a security boundary. Customer dashboards
must return only their own records, with empty `ledger`/`kyc` arrays and only their
own loan applications. Teller/admin dashboards may return authorized audit and
review records. Review document contents remain in the authorized back-office
system; this frontend shows only document metadata.

Use HTTP 401/403/419 for session/permission errors and a JSON `{ "message": "..." }`
body for validation/service errors. Never include sensitive server diagnostics.
