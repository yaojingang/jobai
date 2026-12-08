import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Db } from "../db/pool.js";
import { hmac, safeEqual, sha256Hex } from "../services/crypto.js";
import { clientIp } from "./context.js";

export const SESSION_COOKIE = "hire_admin";
/** 浏览器 Cookie Max-Age 上限为 400 天（RFC 6265bis）；配合后台滑动续期实现永久保持登录态 */
export const COOKIE_MAX_AGE_S = 400 * 24 * 3600;
const COOKIE_RENEW_AFTER_S = 24 * 3600;

export type AdminRole = "super_admin" | "hr";

export interface AdminUser {
  id?: number;
  device_id?: number;
  username?: string;
  name: string;
  role: AdminRole;
  title?: string;
  via: "password" | "feishu" | "cli";
}

interface SessionPayload extends AdminUser {
  iat?: number;
  exp?: number;
  pv?: string;
}

/** 根据密码哈希派生不可逆短指纹，用于改密/重置密码后立即失效其他旧会话 */
export function passwordVersion(secret: string, passwordHash: string): string {
  return hmac(secret, `pv:${passwordHash}`).slice(0, 16);
}

export function signSession(
  secret: string,
  user: Omit<AdminUser, "role"> & { role?: AdminRole },
  now = Date.now(),
  ttlSeconds?: number,
  pv?: string,
): string {
  const iat = Math.floor(now / 1000);
  const normalized: SessionPayload = {
    ...user,
    role: user.role ?? "super_admin",
    iat,
    ...(typeof ttlSeconds === "number" ? { exp: iat + ttlSeconds } : {}),
    ...(pv ? { pv } : {}),
  };
  const payload = Buffer.from(JSON.stringify(normalized)).toString("base64url");
  return `${payload}.${hmac(secret, payload)}`;
}

export function inspectSession(
  secret: string,
  token: string | undefined,
  now = Date.now(),
): { user: AdminUser; iat?: number; hasExp: boolean; pv?: string } | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, hmac(secret, payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<SessionPayload>;
    if (!data.name || !data.via) return null;
    if (typeof data.exp === "number" && data.exp * 1000 < now) return null;
    const role: AdminRole = data.role === "hr" ? "hr" : "super_admin";
    const user: AdminUser = { name: data.name, role, via: data.via };
    if (typeof data.id === "number") user.id = data.id;
    if (typeof data.username === "string") user.username = data.username;
    if (typeof data.title === "string") user.title = data.title;
    return {
      user,
      iat: typeof data.iat === "number" ? data.iat : undefined,
      hasExp: typeof data.exp === "number",
      pv: typeof data.pv === "string" && data.pv ? data.pv : undefined,
    };
  } catch {
    return null;
  }
}

export function verifySession(secret: string, token: string | undefined, now = Date.now()): AdminUser | null {
  return inspectSession(secret, token, now)?.user ?? null;
}

export function setSessionCookie(
  c: Context,
  secret: string,
  user: AdminUser,
  secure: boolean,
  now = Date.now(),
  pv?: string,
) {
  setCookie(c, SESSION_COOKIE, signSession(secret, user, now, undefined, pv), {
    httpOnly: true,
    sameSite: "Lax",
    secure,
    path: "/",
    maxAge: COOKIE_MAX_AGE_S,
  });
}

export function clearSessionCookie(c: Context) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function currentUser(c: Context, secret: string): AdminUser | null {
  return verifySession(secret, getCookie(c, SESSION_COOKIE));
}

function extractBearer(c: Context): string | null {
  const auth = c.req.header("authorization");
  if (!auth) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  return m?.[1] ?? null;
}

/** 优先校验 CLI 永久 Bearer Token；否则校验 Cookie 会话并自动滑动续期 */
export async function resolveActiveUser(
  c: Context,
  secret: string,
  db: Db,
  secure = false,
  trustProxy = false,
  now = Date.now(),
): Promise<AdminUser | null> {
  const bearer = extractBearer(c);
  if (bearer) {
    const tokenHash = sha256Hex(bearer);
    const { rows } = await db.query<{ id: number; name: string; role: AdminRole; expires_at: Date | null }>(
      `SELECT id, name, role, expires_at
       FROM cli_devices
       WHERE token_hash = $1 AND status = 'active'
       LIMIT 1`,
      [tokenHash],
    );
    const dev = rows[0];
    if (!dev) return null;
    if (dev.expires_at && dev.expires_at.getTime() < now) return null;
    const ip = clientIp(c, trustProxy);
    void db.query("UPDATE cli_devices SET last_used_at = now(), last_ip = COALESCE(NULLIF($2, 'unknown'), last_ip) WHERE id = $1", [
      dev.id,
      ip,
    ]).catch(() => undefined);
    return {
      device_id: Number(dev.id),
      name: `CLI · ${dev.name}`,
      role: dev.role,
      title: "永久授权 CLI 设备",
      via: "cli",
    };
  }

  const inspected = inspectSession(secret, getCookie(c, SESSION_COOKIE), now);
  if (!inspected) return null;

  let resolved = inspected.user;
  let changed = false;
  let sessionPv = inspected.pv;

  if (resolved.id !== undefined) {
    const { rows } = await db.query<{
      id: number;
      username: string;
      name: string;
      role: AdminRole;
      title: string;
      status: string;
      password_hash: string;
    }>("SELECT id, username, name, role, title, status, password_hash FROM admin_users WHERE id = $1", [resolved.id]);
    const row = rows[0];
    if (!row || row.status !== "active") {
      clearSessionCookie(c);
      return null;
    }
    const expectedPv = passwordVersion(secret, row.password_hash);
    if (inspected.pv !== undefined && !safeEqual(inspected.pv, expectedPv)) {
      clearSessionCookie(c);
      return null;
    }
    const fresh: AdminUser = {
      id: Number(row.id),
      username: row.username,
      name: row.name,
      role: row.role,
      title: row.title,
      via: resolved.via,
    };
    changed =
      inspected.pv === undefined ||
      fresh.name !== resolved.name ||
      fresh.role !== resolved.role ||
      fresh.title !== resolved.title ||
      fresh.username !== resolved.username;
    resolved = fresh;
    sessionPv = expectedPv;
  } else if (
    resolved.via === "password" &&
    resolved.role === "super_admin" &&
    (!resolved.username || resolved.username.toLowerCase() === "admin")
  ) {
    const { rows } = await db.query<{
      id: number;
      username: string;
      name: string;
      role: AdminRole;
      title: string;
      status: string;
      password_hash: string;
    }>("SELECT id, username, name, role, title, status, password_hash FROM admin_users WHERE lower(username) = 'admin' LIMIT 1");
    const row = rows[0];
    if (row) {
      if (row.status !== "active") {
        clearSessionCookie(c);
        return null;
      }
      resolved = {
        id: Number(row.id),
        username: row.username,
        name: row.name,
        role: row.role,
        title: row.title,
        via: resolved.via,
      };
      sessionPv = passwordVersion(secret, row.password_hash);
      changed = true;
    }
  }

  const nowS = Math.floor(now / 1000);
  const needsRenew = inspected.hasExp || inspected.iat === undefined || nowS - inspected.iat >= COOKIE_RENEW_AFTER_S || changed;
  if (needsRenew) {
    setSessionCookie(c, secret, resolved, secure, now, sessionPv);
  }

  return resolved;
}

export function requireAdmin(
  secret: string,
  db?: Db,
  secure = false,
  trustProxy = false,
): MiddlewareHandler<{ Variables: { user: AdminUser } }> {
  return async (c, next) => {
    const user = db ? await resolveActiveUser(c, secret, db, secure, trustProxy) : currentUser(c, secret);
    if (!user) return c.json({ error: { code: "UNAUTHORIZED", message: "请先登录或授权凭证已失效" } }, 401);
    c.set("user", user);
    await next();
  };
}

export function requireSuperAdmin(): MiddlewareHandler<{ Variables: { user: AdminUser } }> {
  return async (c, next) => {
    const user = c.get("user");
    if (!user || user.role !== "super_admin") {
      return c.json({ error: { code: "FORBIDDEN", message: "仅超级管理员可执行此操作" } }, 403);
    }
    await next();
  };
}
