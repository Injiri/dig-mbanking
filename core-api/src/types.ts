import type { Request } from "express";

export type Role = "customer" | "teller" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  full_name: string;
  phone_number: string | null;
  national_id_last4: string | null;
  kyc_status: "unverified" | "pending" | "verified" | "rejected";
}

export type AuthRequest = Request & { user?: AuthUser };
