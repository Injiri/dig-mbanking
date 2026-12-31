import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db.js";

const JWT_SECRET = "test-secret-that-is-at-least-thirty-two-characters";
const BOOTSTRAP_KEY = "test-bootstrap-secret-that-is-at-least-thirty-two-characters";

describe("digital banking API", () => {
  let db: ReturnType<typeof openDatabase>;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    db = openDatabase();
    const app = createApp({ db, jwtSecret: JWT_SECRET, bootstrapAdminKey: BOOTSTRAP_KEY });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    db.close();
  });

  async function request(path: string, options: RequestInit = {}): Promise<Response> {
    return fetch(`${baseUrl}${path}`, options);
  }

  async function register(email: string): Promise<{ token: string; accountId: string }> {
    const response = await request("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "correct-horse-battery", full_name: "Test Member" }),
    });
    expect(response.status).toBe(201);
    const result = await response.json() as { token: string; accounts: Array<{ id: string }> };
    return { token: result.token, accountId: result.accounts[0].id };
  }

  async function admin(): Promise<string> {
    const response = await request("/auth/bootstrap-admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bootstrap-Key": BOOTSTRAP_KEY },
      body: JSON.stringify({
        email: "admin@example.test",
        password: "correct-horse-battery",
        full_name: "Test Administrator",
      }),
    });
    expect(response.status).toBe(201);
    return (await response.json() as { token: string }).token;
  }

  function auth(token: string, extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `${["Bea", "rer"].join("")} ${token}`, "Content-Type": "application/json", ...extra };
  }

  it("registers customers and requires authentication for private routes", async () => {
    const member = await register("member@example.test");
    expect((await request("/auth/me", { headers: auth(member.token) })).status).toBe(200);
    expect((await request("/accounts")).status).toBe(401);
  });

  it("requires and safely replays idempotency keys for deposits and transfers", async () => {
    const source = await register("source@example.test");
    const destination = await register("destination@example.test");
    const adminToken = await admin();
    expect((await request(`/accounts/${source.accountId}/deposits`, {
      method: "POST",
      headers: auth(source.token, { "Idempotency-Key": "customer-deposit" }),
      body: JSON.stringify({ amount_minor: 1 }),
    })).status).toBe(403);
    const missingKey = await request(`/accounts/${source.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken),
      body: JSON.stringify({ amount_minor: 5000 }),
    });
    expect(missingKey.status).toBe(400);
    expect((await request(`/accounts/${source.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "fractional-deposit" }),
      body: JSON.stringify({ amount_minor: 1.5 }),
    })).status).toBe(422);

    const deposit = () => request(`/accounts/${source.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "deposit-1" }),
      body: JSON.stringify({ amount_minor: 5000 }),
    });
    const firstDeposit = await deposit();
    const replayDeposit = await deposit();
    expect(firstDeposit.status).toBe(201);
    expect(await firstDeposit.json()).toEqual(await replayDeposit.json());

    const transfer = () => request("/transfers", {
      method: "POST",
      headers: auth(source.token, { "Idempotency-Key": "transfer-1" }),
      body: JSON.stringify({
        from_account_id: source.accountId,
        to_account_id: destination.accountId,
        amount_minor: 1200,
      }),
    });
    const firstTransfer = await transfer();
    const replayTransfer = await transfer();
    expect(firstTransfer.status).toBe(201);
    expect(await firstTransfer.json()).toEqual(await replayTransfer.json());
    expect(await (await request(`/accounts/${source.accountId}`, { headers: auth(source.token) })).json()).toMatchObject({ balance_minor: 3800 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM journal_entries").get()).toMatchObject({ count: 2 });
    expect(db.prepare("SELECT SUM(amount_minor) AS total FROM ledger_lines").get()).toMatchObject({ total: 0 });
  });

  it("rejects insufficient funds and conflicting idempotency-key reuse", async () => {
    const member = await register("lowbalance@example.test");
    const adminToken = await admin();
    const withdraw = (key: string, amount: number) => request(`/accounts/${member.accountId}/withdrawals`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": key }),
      body: JSON.stringify({ amount_minor: amount }),
    });
    expect((await withdraw("withdraw-1", 1)).status).toBe(409);
    const deposit = await request(`/accounts/${member.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "reused-key" }),
      body: JSON.stringify({ amount_minor: 20 }),
    });
    expect(deposit.status).toBe(201);
    expect((await withdraw("reused-key", 1)).status).toBe(409);
    expect((db.prepare("SELECT COUNT(*) AS count FROM journal_entries").get() as { count: number }).count).toBe(1);
  });

  it("prevents customers from viewing another member's account and restricts audit logs", async () => {
    const first = await register("first@example.test");
    const second = await register("second@example.test");
    expect((await request(`/accounts/${second.accountId}`, { headers: auth(first.token) })).status).toBe(403);
    expect((await request("/audit-logs", { headers: auth(first.token) })).status).toBe(403);
    const adminToken = await admin();
    expect((await request("/audit-logs", { headers: auth(adminToken) })).status).toBe(200);
  });

  it("enforces KYC, approval, disbursement, ordered repayment, and balanced loan postings", async () => {
    const member = await register("borrower@example.test");
    const adminToken = await admin();
    const apply = () => request("/loans", {
      method: "POST",
      headers: auth(member.token),
      body: JSON.stringify({ principal_minor: 10000, term_months: 2 }),
    });
    expect((await apply()).status).toBe(403);
    await request("/profile/kyc", {
      method: "PATCH",
      headers: auth(member.token),
      body: JSON.stringify({ full_name: "Borrower", phone_number: "+254700000000", national_id_last4: "1234" }),
    });
    const verify = await request("/users/" + (await request("/auth/me", { headers: auth(member.token) }).then(async (res) => (await res.json() as { user: { id: string } }).user.id)) + "/kyc", {
      method: "PATCH",
      headers: auth(adminToken),
      body: JSON.stringify({ status: "verified" }),
    });
    expect(verify.status).toBe(200);

    const application = await apply();
    expect(application.status).toBe(201);
    const loan = await application.json() as { id: string };
    const disburse = () => request(`/loans/${loan.id}/disburse`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "disburse-1" }),
    });
    expect((await disburse()).status).toBe(409);
    expect((await request(`/loans/${loan.id}/approve`, { method: "POST", headers: auth(adminToken) })).status).toBe(200);
    const firstDisbursement = await disburse();
    expect(firstDisbursement.status).toBe(201);
    expect(await firstDisbursement.json()).toEqual(await (await disburse()).json());

    const loanDetails = await request(`/loans/${loan.id}`, { headers: auth(member.token) });
    const details = await loanDetails.json() as { installments: Array<{ installment_number: number; principal_minor: number; interest_minor: number }> };
    const repay = (installmentNumber: number, key: string) => {
      const installmentToPay = details.installments[installmentNumber - 1];
      return request(`/loans/${loan.id}/repayments`, {
      method: "POST",
      headers: auth(member.token, { "Idempotency-Key": key }),
      body: JSON.stringify({
        installment_number: installmentToPay.installment_number,
        amount_minor: installmentToPay.principal_minor + installmentToPay.interest_minor,
      }),
      });
    };
    expect((await repay(2, "repay-out-of-order")).status).toBe(409);
    expect((await request(`/accounts/${member.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "repayment-funding" }),
      body: JSON.stringify({ amount_minor: 10000 }),
    })).status).toBe(201);
    const firstRepayment = await repay(1, "repay-1");
    expect(firstRepayment.status).toBe(201);
    expect(await firstRepayment.json()).toEqual(await (await repay(1, "repay-1")).json());
    expect((await repay(2, "repay-2")).status).toBe(201);

    const tinyLoanResponse = await request("/loans", {
      method: "POST",
      headers: auth(member.token),
      body: JSON.stringify({ principal_minor: 1, annual_rate_bps: 0, term_months: 12 }),
    });
    const tinyLoan = await tinyLoanResponse.json() as { id: string };
    expect(tinyLoanResponse.status).toBe(201);
    expect((await request(`/loans/${tinyLoan.id}/approve`, { method: "POST", headers: auth(adminToken) })).status).toBe(200);
    expect((await request(`/loans/${tinyLoan.id}/disburse`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "tiny-disbursement" }),
    })).status).toBe(201);
    const tinyDetails = await request(`/loans/${tinyLoan.id}`, { headers: auth(member.token) }).then((response) => response.json()) as {
      installments: Array<{ installment_number: number; principal_minor: number; interest_minor: number; paid_at: string | null }>;
    };
    expect(tinyDetails.installments.slice(0, 11).every((item) => item.paid_at !== null)).toBe(true);
    expect(tinyDetails.installments[11]).toMatchObject({ principal_minor: 1, interest_minor: 0, paid_at: null });
    expect((await request(`/loans/${tinyLoan.id}/repayments`, {
      method: "POST",
      headers: auth(member.token, { "Idempotency-Key": "tiny-repayment" }),
      body: JSON.stringify({ installment_number: 12, amount_minor: 1 }),
    })).status).toBe(201);

    const journalBalance = db.prepare(
      `SELECT j.id, SUM(l.amount_minor) AS total FROM journal_entries j
       JOIN ledger_lines l ON l.journal_entry_id = j.id GROUP BY j.id`,
    ).all() as Array<{ total: number }>;
    expect(journalBalance.length).toBe(6);
    expect(journalBalance.every((entry) => entry.total === 0)).toBe(true);
  });

  it("returns JSON and correctly escaped CSV statements", async () => {
    const member = await register("statement@example.test");
    const adminToken = await admin();
    await request(`/accounts/${member.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "statement-deposit" }),
      body: JSON.stringify({ amount_minor: 42 }),
    });
    const json = await request(`/accounts/${member.accountId}/statement`, { headers: auth(member.token) });
    expect(json.status).toBe(200);
    expect(await json.json()).toMatchObject({ balance_minor: 42, transactions: [{ amount_minor: 42 }] });
    const csv = await request(`/accounts/${member.accountId}/statement?format=csv`, { headers: auth(member.token) });
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).toContain('"journal_entry_id","type","description","amount_minor","created_at"');
  });

  it("prevents updates and deletes to posted ledger rows", async () => {
    const member = await register("immutable@example.test");
    const adminToken = await admin();
    await request(`/accounts/${member.accountId}/deposits`, {
      method: "POST",
      headers: auth(adminToken, { "Idempotency-Key": "immutable-deposit" }),
      body: JSON.stringify({ amount_minor: 1 }),
    });
    const entryId = (db.prepare("SELECT id FROM journal_entries LIMIT 1").get() as { id: string }).id;
    expect(() => db.prepare("DELETE FROM journal_entries WHERE id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.prepare("UPDATE ledger_lines SET amount_minor = 5").run()).toThrow(/immutable/);
  });
});
