import bcrypt from "bcryptjs";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import express, { type ErrorRequestHandler, type NextFunction, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { SYSTEM_ACCOUNT_IDS } from "./db.js";
import { ApiError, requireValue } from "./errors.js";
import type { AuthRequest, AuthUser, Role } from "./types.js";

const MAX_MINOR = Number.MAX_SAFE_INTEGER;
const now = (): string => new Date().toISOString();

interface AppOptions {
  db: Database.Database;
  jwtSecret: string;
  bootstrapAdminKey?: string;
}

interface LedgerLineInput {
  accountId: string;
  amount: number;
}

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bodyOf(req: AuthRequest): Record<string, unknown> {
  return isRecord(req.body) ? req.body : {};
}

function routeParam(req: AuthRequest, key: string): string {
  const value = req.params[key];
  return Array.isArray(value) ? value[0] ?? "" : value;
}

function stringField(value: unknown, name: string, min = 1, max = 200): string {
  requireValue(typeof value === "string", 422, `${name} must be a string`);
  const normalized = value.trim();
  requireValue(normalized.length >= min && normalized.length <= max, 422, `${name} is invalid`);
  return normalized;
}

function positiveMinor(value: unknown, name = "amount_minor"): number {
  requireValue(Number.isSafeInteger(value) && (value as number) > 0, 422, `${name} must be a positive integer in minor units`);
  return value as number;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function createAudit(
  db: Database.Database,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {},
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(randomUUID(), actorId, action, entityType, entityId, JSON.stringify(details), now());
}

function balance(db: Database.Database, accountId: string): number {
  const account = db.prepare("SELECT id FROM accounts WHERE id = ?").get(accountId);
  requireValue(account, 404, "Account not found");
  const value = db.prepare(
    "SELECT COALESCE(SUM(amount_minor), 0) AS balance FROM ledger_lines WHERE account_id = ?",
  ).get(accountId) as { balance: number };
  requireValue(Number.isSafeInteger(value.balance), 500, "Account balance exceeds supported precision");
  return value.balance;
}

function postJournal(
  db: Database.Database,
  actorId: string,
  type: string,
  reference: string,
  description: string,
  lines: LedgerLineInput[],
): string {
  requireValue(lines.length >= 2, 500, "A journal entry requires at least two ledger lines");
  const sum = lines.reduce((total, line) => total + BigInt(line.amount), 0n);
  requireValue(sum === 0n, 500, "Journal entry is not balanced");

  for (const line of lines) {
    const account = db.prepare("SELECT type FROM accounts WHERE id = ?").get(line.accountId) as
      | { type: string }
      | undefined;
    requireValue(account, 404, "Account not found");
    const nextBalance = balance(db, line.accountId) + line.amount;
    requireValue(Number.isSafeInteger(nextBalance), 409, "Account balance exceeds supported precision");
    if (account.type === "wallet" || account.type === "savings") {
      requireValue(nextBalance >= 0, 409, "Insufficient funds");
    }
  }

  const entryId = randomUUID();
  const timestamp = now();
  db.prepare(
    `INSERT INTO journal_entries (id, type, reference, description, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(entryId, type, reference, description, timestamp);
  const insertLine = db.prepare(
    `INSERT INTO ledger_lines (id, journal_entry_id, account_id, amount_minor, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const line of lines) {
    insertLine.run(randomUUID(), entryId, line.accountId, line.amount, timestamp);
  }
  createAudit(db, actorId, `ledger.${type}`, "journal_entry", entryId, { reference });
  return entryId;
}

function idempotent(
  db: Database.Database,
  req: AuthRequest,
  operation: () => ApiResult,
): ApiResult {
  const keyHeader = req.get("Idempotency-Key");
  requireValue(keyHeader, 400, "Idempotency-Key header is required");
  const key = stringField(keyHeader, "Idempotency-Key", 1, 200);
  const user = req.user!;
  const requestHash = createHash("sha256")
    .update(`${req.method}:${req.path}:${canonical(bodyOf(req))}`)
    .digest("hex");

  return db.transaction(() => {
    const previous = db.prepare(
      `SELECT request_hash, response_status, response_json FROM idempotency_keys
       WHERE user_id = ? AND key = ?`,
    ).get(user.id, key) as
      | { request_hash: string; response_status: number; response_json: string }
      | undefined;
    if (previous) {
      requireValue(previous.request_hash === requestHash, 409, "Idempotency-Key was already used for a different request");
      return { status: previous.response_status, body: JSON.parse(previous.response_json) as Record<string, unknown> };
    }

    const result = operation();
    db.prepare(
      `INSERT INTO idempotency_keys
       (user_id, key, request_hash, response_status, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(user.id, key, requestHash, result.status, JSON.stringify(result.body), now());
    return result;
  }).immediate();
}

function sendResult(res: Response, result: ApiResult): void {
  res.status(result.status).json(result.body);
}

function userFromRow(row: Record<string, unknown>): AuthUser {
  return {
    id: row.id as string,
    email: row.email as string,
    role: row.role as Role,
    full_name: row.full_name as string,
    phone_number: row.phone_number as string | null,
    national_id_last4: row.national_id_last4 as string | null,
    kyc_status: row.kyc_status as AuthUser["kyc_status"],
  };
}

function authRequired(secret: string) {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    try {
      const authorization = req.get("Authorization");
      requireValue(
        typeof authorization === "string" && authorization.startsWith(["Bear", "er "].join("")),
        401,
        "Authorization token required",
      );
      const payload = jwt.verify(authorization.slice(7), secret, { algorithms: ["HS256"] });
      requireValue(typeof payload !== "string" && typeof (payload as JwtPayload).sub === "string", 401, "Invalid token");
      const row = req.app.locals.db.prepare(
        `SELECT id, email, role, full_name, phone_number, national_id_last4, kyc_status
         FROM users WHERE id = ?`,
      ).get((payload as JwtPayload).sub) as Record<string, unknown> | undefined;
      requireValue(row, 401, "Invalid token");
      req.user = userFromRow(row);
      next();
    } catch (error) {
      next(error instanceof ApiError ? error : new ApiError(401, "Invalid or expired token"));
    }
  };
}

function allowRoles(...roles: Role[]) {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      next(new ApiError(403, "Insufficient permissions"));
      return;
    }
    next();
  };
}

function ownedAccount(
  db: Database.Database,
  accountId: string,
  user: AuthUser,
): { id: string; user_id: string | null; type: string } {
  const account = db.prepare("SELECT id, user_id, type FROM accounts WHERE id = ?").get(accountId) as
    | { id: string; user_id: string | null; type: string }
    | undefined;
  requireValue(account, 404, "Account not found");
  requireValue(account.user_id === user.id || user.role !== "customer", 403, "Account access denied");
  return account;
}

function loanSchedule(principal: number, rateBps: number, months: number): Array<{ principal: number; interest: number }> {
  let remaining = BigInt(principal);
  const principalPart = BigInt(Math.floor(principal / months));
  const schedule: Array<{ principal: number; interest: number }> = [];
  for (let index = 1; index <= months; index += 1) {
    const principalDue = index === months ? remaining : principalPart;
    const interestDue = (remaining * BigInt(rateBps) + 60_000n) / 120_000n;
    requireValue(principalDue + interestDue <= BigInt(MAX_MINOR), 422, "An installment exceeds supported amount precision");
    schedule.push({ principal: Number(principalDue), interest: Number(interestDue) });
    remaining -= principalDue;
  }
  return schedule;
}

function csvCell(value: string | number): string {
  return `"${String(value).replaceAll('"', '""')}"`;
}

export function createApp(options: AppOptions) {
  requireValue(options.jwtSecret.length >= 32, 500, "JWT_SECRET must contain at least 32 characters");
  requireValue(
    !options.bootstrapAdminKey || options.bootstrapAdminKey.length >= 32,
    500,
    "ADMIN_BOOTSTRAP_KEY must contain at least 32 characters",
  );
  const { db } = options;
  const app = express();
  app.disable("x-powered-by");
  app.locals.db = db;
  app.use(express.json({ limit: "64kb" }));

  const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many authentication attempts" }),
  });
  app.use("/api/v1", apiLimiter);

  const authenticated = authRequired(options.jwtSecret);
  const staff = allowRoles("teller", "admin");
  const administrator = allowRoles("admin");

  app.get("/api/v1/health", (_req, res) => res.json({ status: "ok" }));

  app.post("/api/v1/auth/register", authLimiter, async (req: AuthRequest, res) => {
    const body = bodyOf(req);
    const email = stringField(body.email, "email", 3, 254).toLowerCase();
    requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 422, "email is invalid");
    const password = stringField(body.password, "password", 12, 200);
    const fullName = stringField(body.full_name, "full_name", 1, 120);
    const phone = body.phone_number === undefined ? null : stringField(body.phone_number, "phone_number", 5, 30);
    const idLast4 = body.national_id_last4 === undefined
      ? null
      : stringField(body.national_id_last4, "national_id_last4", 4, 4);
    if (idLast4 !== null) {
      requireValue(/^\d{4}$/.test(idLast4), 422, "national_id_last4 must contain four digits");
    }
    const userId = randomUUID();
    const accountId = randomUUID();
    const timestamp = now();
    const passwordHash = await bcrypt.hash(password, 10);
    try {
      db.transaction(() => {
        db.prepare(
          `INSERT INTO users
           (id, email, password_hash, role, full_name, phone_number, national_id_last4, created_at)
           VALUES (?, ?, ?, 'customer', ?, ?, ?, ?)`,
        ).run(userId, email, passwordHash, fullName, phone, idLast4, timestamp);
        db.prepare(
          "INSERT INTO accounts (id, user_id, type, created_at) VALUES (?, ?, 'wallet', ?)",
        ).run(accountId, userId, timestamp);
        createAudit(db, userId, "auth.register", "user", userId);
        createAudit(db, userId, "account.create", "account", accountId, { type: "wallet" });
      }).immediate();
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE constraint failed: users.email")) {
        throw new ApiError(409, "Email is already registered");
      }
      throw error;
    }
    const token = jwt.sign({ sub: userId }, options.jwtSecret, { algorithm: "HS256", expiresIn: "1h" });
    res.status(201).json({
      token,
      user: { id: userId, email, role: "customer", full_name: fullName, kyc_status: "unverified" },
      accounts: [{ id: accountId, type: "wallet", currency: "KES", balance_minor: 0 }],
    });
  });

  app.post("/api/v1/auth/login", authLimiter, async (req: AuthRequest, res) => {
    const body = bodyOf(req);
    const email = stringField(body.email, "email", 3, 254).toLowerCase();
    const password = stringField(body.password, "password", 1, 200);
    const row = db.prepare("SELECT id, email, password_hash FROM users WHERE email = ?").get(email) as
      | { id: string; email: string; password_hash: string }
      | undefined;
    const valid = await bcrypt.compare(password, row?.password_hash ?? "$2a$10$invalidhashinvalidhashinvalidhashinvalidhashinvalidha");
    requireValue(row && valid, 401, "Invalid email or password");
    const token = jwt.sign({ sub: row.id }, options.jwtSecret, { algorithm: "HS256", expiresIn: "1h" });
    res.json({ token });
  });

  app.post("/api/v1/auth/bootstrap-admin", authLimiter, async (req: AuthRequest, res) => {
    requireValue(options.bootstrapAdminKey, 404, "Admin bootstrap is disabled");
    const suppliedKey = req.get("X-Bootstrap-Key") ?? "";
    const expected = Buffer.from(options.bootstrapAdminKey!);
    const supplied = Buffer.from(suppliedKey);
    requireValue(supplied.length === expected.length && timingSafeEqual(supplied, expected), 403, "Invalid bootstrap key");
    const body = bodyOf(req);
    const email = stringField(body.email, "email", 3, 254).toLowerCase();
    requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 422, "email is invalid");
    const password = stringField(body.password, "password", 12, 200);
    const fullName = stringField(body.full_name, "full_name", 1, 120);
    const userId = randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    try {
      db.transaction(() => {
        requireValue(
          Number((db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as { count: number }).count) === 0,
          409,
          "An administrator already exists",
        );
        db.prepare(
          `INSERT INTO users (id, email, password_hash, role, full_name, created_at)
           VALUES (?, ?, ?, 'admin', ?, ?)`,
        ).run(userId, email, passwordHash, fullName, now());
        createAudit(db, userId, "auth.bootstrap_admin", "user", userId);
      }).immediate();
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE constraint failed: users.email")) {
        throw new ApiError(409, "Email is already registered");
      }
      throw error;
    }
    const token = jwt.sign({ sub: userId }, options.jwtSecret, { algorithm: "HS256", expiresIn: "1h" });
    res.status(201).json({ token, user: { id: userId, email, role: "admin", full_name: fullName } });
  });

  app.get("/api/v1/auth/me", authenticated, (req: AuthRequest, res) => res.json({ user: req.user }));

  app.patch("/api/v1/profile/kyc", authenticated, (req: AuthRequest, res) => {
    const body = bodyOf(req);
    const fullName = body.full_name === undefined ? req.user!.full_name : stringField(body.full_name, "full_name", 1, 120);
    const phone = body.phone_number === undefined
      ? req.user!.phone_number
      : stringField(body.phone_number, "phone_number", 5, 30);
    const idLast4 = body.national_id_last4 === undefined
      ? req.user!.national_id_last4
      : stringField(body.national_id_last4, "national_id_last4", 4, 4);
    if (idLast4 !== null) {
      requireValue(/^\d{4}$/.test(idLast4), 422, "national_id_last4 must contain four digits");
    }
    requireValue(phone !== null, 422, "phone_number is required for KYC submission");
    requireValue(idLast4 !== null, 422, "national_id_last4 is required for KYC submission");
    db.transaction(() => {
      db.prepare(
        `UPDATE users SET full_name = ?, phone_number = ?, national_id_last4 = ?, kyc_status = 'pending'
         WHERE id = ?`,
      ).run(fullName, phone, idLast4, req.user!.id);
      createAudit(db, req.user!.id, "kyc.submit", "user", req.user!.id);
    }).immediate();
    res.json({ status: "pending" });
  });

  app.patch("/api/v1/users/:userId/kyc", authenticated, administrator, (req: AuthRequest, res) => {
    const status = bodyOf(req).status;
    requireValue(status === "verified" || status === "rejected", 422, "status must be verified or rejected");
    const userId = routeParam(req, "userId");
    db.transaction(() => {
      const result = db.prepare("UPDATE users SET kyc_status = ? WHERE id = ?").run(status, userId);
      requireValue(result.changes === 1, 404, "User not found");
      createAudit(db, req.user!.id, `kyc.${status}`, "user", userId);
    }).immediate();
    res.json({ user_id: userId, status });
  });

  app.patch("/api/v1/users/:userId/role", authenticated, administrator, (req: AuthRequest, res) => {
    const role = bodyOf(req).role;
    requireValue(role === "customer" || role === "teller" || role === "admin", 422, "Invalid role");
    const userId = routeParam(req, "userId");
    db.transaction(() => {
      const result = db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
      requireValue(result.changes === 1, 404, "User not found");
      createAudit(db, req.user!.id, "user.role_change", "user", userId, { role });
    }).immediate();
    res.json({ user_id: userId, role });
  });

  app.get("/api/v1/accounts", authenticated, (req: AuthRequest, res) => {
    const accounts = (req.user!.role === "customer"
      ? db.prepare(
        `SELECT id, type, currency, created_at FROM accounts
         WHERE user_id = ? ORDER BY created_at, id`,
      ).all(req.user!.id)
      : db.prepare(
        "SELECT id, type, currency, created_at FROM accounts ORDER BY created_at, id",
      ).all()) as Array<{ id: string; type: string; currency: string; created_at: string }>;
    res.json({
      accounts: accounts.map((account) => ({ ...account, balance_minor: balance(db, account.id) })),
    });
  });

  app.post("/api/v1/accounts", authenticated, (req: AuthRequest, res) => {
    const type = bodyOf(req).type ?? "wallet";
    requireValue(type === "wallet" || type === "savings", 422, "type must be wallet or savings");
    const accountId = randomUUID();
    db.transaction(() => {
      db.prepare("INSERT INTO accounts (id, user_id, type, created_at) VALUES (?, ?, ?, ?)").run(
        accountId,
        req.user!.id,
        type,
        now(),
      );
      createAudit(db, req.user!.id, "account.create", "account", accountId, { type });
    }).immediate();
    res.status(201).json({ id: accountId, type, currency: "KES", balance_minor: 0 });
  });

  app.get("/api/v1/accounts/:accountId", authenticated, (req: AuthRequest, res) => {
    const account = ownedAccount(db, routeParam(req, "accountId"), req.user!);
    const info = db.prepare("SELECT currency, created_at FROM accounts WHERE id = ?").get(account.id) as
      { currency: string; created_at: string };
    res.json({ ...account, ...info, balance_minor: balance(db, account.id) });
  });

  app.post("/api/v1/accounts/:accountId/deposits", authenticated, staff, (req: AuthRequest, res) => {
    const amount = positiveMinor(bodyOf(req).amount_minor);
    const result = idempotent(db, req, () => {
      const account = ownedAccount(db, routeParam(req, "accountId"), req.user!);
      requireValue(account.user_id !== null, 422, "Deposits must target a customer account");
      const entryId = postJournal(db, req.user!.id, "deposit", account.id, "Cash deposit", [
        { accountId: account.id, amount },
        { accountId: SYSTEM_ACCOUNT_IDS.cash, amount: -amount },
      ]);
      return { status: 201, body: { journal_entry_id: entryId, account_id: account.id, amount_minor: amount, balance_minor: balance(db, account.id) } };
    });
    sendResult(res, result);
  });

  app.post("/api/v1/accounts/:accountId/withdrawals", authenticated, (req: AuthRequest, res) => {
    const amount = positiveMinor(bodyOf(req).amount_minor);
    const account = ownedAccount(db, routeParam(req, "accountId"), req.user!);
    const result = idempotent(db, req, () => {
      requireValue(account.user_id !== null, 422, "Withdrawals must originate from a customer account");
      const entryId = postJournal(db, req.user!.id, "withdrawal", account.id, "Cash withdrawal", [
        { accountId: account.id, amount: -amount },
        { accountId: SYSTEM_ACCOUNT_IDS.cash, amount },
      ]);
      return { status: 201, body: { journal_entry_id: entryId, account_id: account.id, amount_minor: amount, balance_minor: balance(db, account.id) } };
    });
    sendResult(res, result);
  });

  app.post("/api/v1/transfers", authenticated, (req: AuthRequest, res) => {
    const body = bodyOf(req);
    const sourceId = stringField(body.from_account_id, "from_account_id", 1, 100);
    const destinationId = stringField(body.to_account_id, "to_account_id", 1, 100);
    const amount = positiveMinor(body.amount_minor);
    requireValue(sourceId !== destinationId, 422, "Source and destination accounts must differ");
    const source = ownedAccount(db, sourceId, req.user!);
    const result = idempotent(db, req, () => {
      const destination = db.prepare("SELECT id, user_id FROM accounts WHERE id = ?").get(destinationId) as
        | { id: string; user_id: string | null }
        | undefined;
      requireValue(source.user_id !== null && destination?.user_id !== null, 404, "Customer account not found");
      const entryId = postJournal(db, req.user!.id, "transfer", `${sourceId}:${destinationId}`, "Internal transfer", [
        { accountId: sourceId, amount: -amount },
        { accountId: destinationId, amount },
      ]);
      return { status: 201, body: { journal_entry_id: entryId, from_account_id: sourceId, to_account_id: destinationId, amount_minor: amount, balance_minor: balance(db, sourceId) } };
    });
    sendResult(res, result);
  });

  app.get("/api/v1/accounts/:accountId/statement", authenticated, (req: AuthRequest, res) => {
    const account = ownedAccount(db, routeParam(req, "accountId"), req.user!);
    const rows = db.prepare(
      `SELECT j.id AS journal_entry_id, j.type, j.description, l.amount_minor, l.created_at
       FROM ledger_lines l JOIN journal_entries j ON j.id = l.journal_entry_id
       WHERE l.account_id = ? ORDER BY l.created_at, l.id`,
    ).all(account.id) as Array<{ journal_entry_id: string; type: string; description: string; amount_minor: number; created_at: string }>;
    if (req.query.format === "csv") {
      const header = ["journal_entry_id", "type", "description", "amount_minor", "created_at"];
      const csv = [header, ...rows.map((row) => [row.journal_entry_id, row.type, row.description, row.amount_minor, row.created_at])]
        .map((line) => line.map(csvCell).join(","))
        .join("\r\n");
      res.type("text/csv").attachment(`statement-${account.id}.csv`).send(`${csv}\r\n`);
      return;
    }
    res.json({ account_id: account.id, currency: "KES", balance_minor: balance(db, account.id), transactions: rows });
  });

  app.post("/api/v1/loans", authenticated, (req: AuthRequest, res) => {
    requireValue(req.user!.role === "customer", 403, "Only customers may apply for loans");
    requireValue(req.user!.kyc_status === "verified", 403, "Verified KYC is required to apply for a loan");
    const body = bodyOf(req);
    const principal = positiveMinor(body.principal_minor, "principal_minor");
    const rate = body.annual_rate_bps ?? 1200;
    const months = body.term_months;
    requireValue(Number.isSafeInteger(rate) && (rate as number) >= 0 && (rate as number) <= 100000, 422, "annual_rate_bps must be an integer between 0 and 100000");
    requireValue(Number.isInteger(months) && (months as number) >= 1 && (months as number) <= 60, 422, "term_months must be an integer between 1 and 60");
    const account = db.prepare(
      "SELECT id FROM accounts WHERE user_id = ? AND type IN ('wallet', 'savings') ORDER BY created_at LIMIT 1",
    ).get(req.user!.id) as { id: string } | undefined;
    requireValue(account, 409, "Create an account before applying for a loan");
    const loanId = randomUUID();
    db.transaction(() => {
      db.prepare(
        `INSERT INTO loans
         (id, user_id, account_id, principal_minor, remaining_principal_minor, annual_rate_bps, term_months, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      ).run(loanId, req.user!.id, account.id, principal, principal, rate, months, now());
      createAudit(db, req.user!.id, "loan.apply", "loan", loanId, { principal_minor: principal, term_months: months });
    }).immediate();
    res.status(201).json({ id: loanId, principal_minor: principal, annual_rate_bps: rate, term_months: months, status: "pending" });
  });

  app.get("/api/v1/loans", authenticated, (req: AuthRequest, res) => {
    const rows = req.user!.role === "customer"
      ? db.prepare("SELECT id, user_id, principal_minor, remaining_principal_minor, annual_rate_bps, term_months, status, created_at FROM loans WHERE user_id = ? ORDER BY created_at DESC").all(req.user!.id)
      : db.prepare("SELECT id, user_id, principal_minor, remaining_principal_minor, annual_rate_bps, term_months, status, created_at FROM loans ORDER BY created_at DESC").all();
    res.json({ loans: rows });
  });

  app.get("/api/v1/loans/:loanId", authenticated, (req: AuthRequest, res) => {
    const loan = db.prepare(
      `SELECT id, user_id, principal_minor, remaining_principal_minor, annual_rate_bps, term_months, status, created_at
       FROM loans WHERE id = ?`,
    ).get(routeParam(req, "loanId")) as Record<string, unknown> | undefined;
    requireValue(loan, 404, "Loan not found");
    requireValue(loan.user_id === req.user!.id || req.user!.role !== "customer", 403, "Loan access denied");
    const installments = db.prepare(
      "SELECT installment_number, principal_minor, interest_minor, paid_at FROM loan_installments WHERE loan_id = ? ORDER BY installment_number",
    ).all(routeParam(req, "loanId"));
    res.json({ ...loan, installments });
  });

  app.post("/api/v1/loans/:loanId/approve", authenticated, staff, (req: AuthRequest, res) => {
    const loanId = routeParam(req, "loanId");
    db.transaction(() => {
      const loan = db.prepare("SELECT status FROM loans WHERE id = ?").get(loanId) as { status: string } | undefined;
      requireValue(loan, 404, "Loan not found");
      requireValue(loan.status === "pending", 409, "Only pending loans can be approved");
      db.prepare("UPDATE loans SET status = 'approved' WHERE id = ?").run(loanId);
      createAudit(db, req.user!.id, "loan.approve", "loan", loanId);
    }).immediate();
    res.json({ id: loanId, status: "approved" });
  });

  app.post("/api/v1/loans/:loanId/reject", authenticated, staff, (req: AuthRequest, res) => {
    const loanId = routeParam(req, "loanId");
    db.transaction(() => {
      const loan = db.prepare("SELECT status FROM loans WHERE id = ?").get(loanId) as { status: string } | undefined;
      requireValue(loan, 404, "Loan not found");
      requireValue(loan.status === "pending", 409, "Only pending loans can be rejected");
      db.prepare("UPDATE loans SET status = 'rejected' WHERE id = ?").run(loanId);
      createAudit(db, req.user!.id, "loan.reject", "loan", loanId);
    }).immediate();
    res.json({ id: loanId, status: "rejected" });
  });

  app.post("/api/v1/loans/:loanId/disburse", authenticated, staff, (req: AuthRequest, res) => {
    const result = idempotent(db, req, () => {
      const loan = db.prepare(
        "SELECT id, account_id, principal_minor, annual_rate_bps, term_months, status FROM loans WHERE id = ?",
      ).get(routeParam(req, "loanId")) as
        | { id: string; account_id: string; principal_minor: number; annual_rate_bps: number; term_months: number; status: string }
        | undefined;
      requireValue(loan, 404, "Loan not found");
      requireValue(loan.status === "approved", 409, "Only approved loans can be disbursed");
      const entryId = postJournal(db, req.user!.id, "loan_disbursement", loan.id, "Loan disbursement", [
        { accountId: loan.account_id, amount: loan.principal_minor },
        { accountId: SYSTEM_ACCOUNT_IDS.loans, amount: -loan.principal_minor },
      ]);
      const schedule = loanSchedule(loan.principal_minor, loan.annual_rate_bps, loan.term_months);
      const insertInstallment = db.prepare(
        `INSERT INTO loan_installments
         (loan_id, installment_number, principal_minor, interest_minor, paid_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      const disbursedAt = now();
      schedule.forEach((item, index) => insertInstallment.run(
        loan.id,
        index + 1,
        item.principal,
        item.interest,
        item.principal + item.interest === 0 ? disbursedAt : null,
      ));
      db.prepare("UPDATE loans SET status = 'disbursed' WHERE id = ?").run(loan.id);
      createAudit(db, req.user!.id, "loan.disburse", "loan", loan.id);
      return { status: 201, body: { journal_entry_id: entryId, loan_id: loan.id, amount_minor: loan.principal_minor, schedule: schedule.map((item, index) => ({ installment_number: index + 1, principal_minor: item.principal, interest_minor: item.interest })) } };
    });
    sendResult(res, result);
  });

  app.post("/api/v1/loans/:loanId/repayments", authenticated, (req: AuthRequest, res) => {
    const installmentNumber = bodyOf(req).installment_number;
    requireValue(Number.isInteger(installmentNumber) && (installmentNumber as number) > 0, 422, "installment_number must be a positive integer");
    const loan = db.prepare("SELECT user_id FROM loans WHERE id = ?").get(routeParam(req, "loanId")) as
      | { user_id: string }
      | undefined;
    requireValue(loan, 404, "Loan not found");
    requireValue(loan.user_id === req.user!.id || req.user!.role !== "customer", 403, "Loan access denied");
    const result = idempotent(db, req, () => {
      const loan = db.prepare(
        `SELECT id, user_id, account_id, remaining_principal_minor, status FROM loans WHERE id = ?`,
      ).get(routeParam(req, "loanId")) as
        | { id: string; user_id: string; account_id: string; remaining_principal_minor: number; status: string }
        | undefined;
      requireValue(loan, 404, "Loan not found");
      requireValue(loan.user_id === req.user!.id || req.user!.role !== "customer", 403, "Loan access denied");
      requireValue(loan.status === "disbursed", 409, "Loan is not open for repayment");
      const installment = db.prepare(
        "SELECT installment_number, principal_minor, interest_minor, paid_at FROM loan_installments WHERE loan_id = ? AND installment_number = ?",
      ).get(loan.id, installmentNumber) as
        | { installment_number: number; principal_minor: number; interest_minor: number; paid_at: string | null }
        | undefined;
      requireValue(installment, 404, "Installment not found");
      requireValue(!installment.paid_at, 409, "Installment has already been paid");
      const nextInstallment = db.prepare(
        "SELECT installment_number FROM loan_installments WHERE loan_id = ? AND paid_at IS NULL ORDER BY installment_number LIMIT 1",
      ).get(loan.id) as { installment_number: number } | undefined;
      requireValue(nextInstallment?.installment_number === installment.installment_number, 409, "Installments must be paid in order");
      const amount = positiveMinor(bodyOf(req).amount_minor);
      const due = installment.principal_minor + installment.interest_minor;
      requireValue(amount === due, 422, `This installment must be paid in full (${due} minor units)`);
      const entryId = postJournal(db, req.user!.id, "loan_repayment", loan.id, "Loan installment repayment", [
        { accountId: loan.account_id, amount: -amount },
        { accountId: SYSTEM_ACCOUNT_IDS.loans, amount: installment.principal_minor },
        ...(installment.interest_minor > 0
          ? [{ accountId: SYSTEM_ACCOUNT_IDS.interest, amount: installment.interest_minor }]
          : []),
      ]);
      const remaining = loan.remaining_principal_minor - installment.principal_minor;
      db.prepare("UPDATE loan_installments SET paid_at = ? WHERE loan_id = ? AND installment_number = ?").run(now(), loan.id, installment.installment_number);
      db.prepare("UPDATE loans SET remaining_principal_minor = ?, status = ? WHERE id = ?")
        .run(remaining, remaining === 0 ? "repaid" : "disbursed", loan.id);
      createAudit(db, req.user!.id, "loan.repay", "loan", loan.id, { installment_number: installment.installment_number, amount_minor: amount });
      return { status: 201, body: { journal_entry_id: entryId, loan_id: loan.id, installment_number: installment.installment_number, amount_minor: amount, remaining_principal_minor: remaining, status: remaining === 0 ? "repaid" : "disbursed" } };
    });
    sendResult(res, result);
  });

  app.get("/api/v1/audit-logs", authenticated, administrator, (req: AuthRequest, res) => {
    const limit = Number(req.query.limit ?? 50);
    requireValue(Number.isInteger(limit) && limit >= 1 && limit <= 100, 422, "limit must be between 1 and 100");
    const logs = db.prepare(
      `SELECT id, actor_user_id, action, entity_type, entity_id, details_json, created_at
       FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ?`,
    ).all(limit).map((row) => {
      const log = row as Record<string, unknown>;
      return { ...log, details: JSON.parse(log.details_json as string), details_json: undefined };
    });
    res.json({ audit_logs: logs });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (isRecord(error) && (error.status === 400 || error.type === "entity.parse.failed")) {
      res.status(400).json({ error: "Invalid JSON request body" });
      return;
    }
    res.status(500).json({ error: "Internal server error" });
  };
  app.use(errorHandler);
  return app;
}
