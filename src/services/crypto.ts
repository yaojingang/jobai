import crypto from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 面试码：{PREFIX}- 加 6 位，去掉易混淆的 I O 0 1 */
export function generateCode(prefix = "GEO"): string {
  const safePrefix =
    String(prefix || "GEO")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 6) || "GEO";
  const finalPrefix = safePrefix.length >= 2 ? safePrefix : "GEO";
  const bytes = crypto.randomBytes(6);
  return `${finalPrefix}-` + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** CLI 设备配对短码：HIR- 加 6 位 */
export function generateDeviceCode(): string {
  const bytes = crypto.randomBytes(6);
  return "HIR-" + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 16): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/** 联系方式字段级加密：AES-256-GCM */
export function encrypt(plain: string, keyB64: string): string {
  const key = Buffer.from(keyB64, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(":");
}

export function decrypt(token: string, keyB64: string): string {
  const [v, iv, tag, ct] = token.split(":");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("无法识别的密文格式");
  const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(keyB64, "base64"), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
}

export function hmac(secret: string, data: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** 管理员/HR 登录密码哈希（scrypt 随机盐） */
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString("base64");
  const key = crypto.scryptSync(plain, salt, 32).toString("base64");
  return `scrypt:${salt}:${key}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const [scheme, salt, key] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const derived = crypto.scryptSync(plain, salt, expected.length);
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}
