import type { Request } from "express";
import type { AuthenticatedRequest, SessionUser, UserRole } from "./auth";
export { authRouter, authenticate, ensureDemoAccounts, requireRole } from "./auth";
export type { AuthenticatedRequest, SessionUser, UserRole } from "./auth";
export function currentUser(req: Request): SessionUser { return (req as AuthenticatedRequest).user; }
