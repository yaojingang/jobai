import type { Context } from "hono";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import type { Brief } from "../services/brief.js";
import type { FetchFn } from "../services/feishu.js";
import type { ResumeParser } from "../services/resume-parser.js";

export interface AppDeps {
  db: Db;
  config: Config;
  brief: Brief;
  fetchFn?: FetchFn;
  resumeParser?: ResumeParser;
}

export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_FAILED"
  | "NOT_FOUND"
  | "JOB_INACTIVE"
  | "RESUME_NOT_FOUND"
  | "CONFLICT"
  | "EXPIRED"
  | "ALREADY_SUBMITTED"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "FEISHU_ERROR"
  | "INTERNAL_ERROR";

export function apiError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 500 | 502,
  code: ErrorCode,
  message: string,
  details?: unknown,
) {
  return c.json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (fwd) return fwd;
    const real = c.req.header("x-real-ip");
    if (real) return real;
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? "unknown";
}
