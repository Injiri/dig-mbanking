# Dig-mBanking — Modern Digital Banking & SACCO Platform

Overhauled **Digital Banking, SACCO & Mobile Money Platform** featuring an immutable double-entry ledger core and modern React customer/admin web console.

## Architecture & Features
- **`core-api/` (Double-Entry Banking Ledger API — TypeScript / Node 20):** Immutable double-entry accounting (`accounts`, `journal_entries`, `ledger_lines`) using integer minor units (KES cents), mandatory `Idempotency-Key` replay protection, JWT auth + RBAC (`customer`, `teller`, `admin`), KYC profiles, wallets, deposits, withdrawals, P2P transfers, micro-loans & repayments, CSV statements, audit logs, and full Vitest suite.
- **`frontend/` (Digital Banking Web App & Teller/Admin Console — React + Vite + TypeScript):** Mobile-first customer wallet & loan dashboard, teller KYC approval queue, ledger audit explorer, CSV statement export, and built-in Demo Mode.
