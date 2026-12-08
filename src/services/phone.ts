import { hmac } from "./crypto.js";

const CN_MOBILE_RE = /^1[3-9]\d{9}$/;

/** 清理并标准化中国大陆 11 位手机号（支持 +86、空格、短横线、括号等格式） */
export function normalizePhone(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/[\s\-_().·\u00a0\u3000\u200b-\u200f\ufeff]/g, "");
  let candidate = stripped;
  if (candidate.startsWith("+86")) candidate = candidate.slice(3);
  else if (candidate.startsWith("0086")) candidate = candidate.slice(4);
  else if (candidate.startsWith("86") && candidate.length === 13) candidate = candidate.slice(2);
  return CN_MOBILE_RE.test(candidate) ? candidate : trimmed;
}

/** 校验是否为合法中国大陆 11 位手机号 */
export function isValidCnPhone(raw: string): boolean {
  return CN_MOBILE_RE.test(normalizePhone(raw));
}

/** 从简历正文中提取首个合法中国大陆 11 位手机号（兼容 138 0013 8000 / 138-0013-8000 / +86 等分隔） */
export function extractCnPhoneFromText(text: string): string {
  if (!text) return "";
  const re = /(?<!\d)(?:\+?86[\s\-_]*)?(1[3-9]\d)[\s\-_·]?(\d{4})[\s\-_·]?(\d{4})(?!\d)/g;
  const match = re.exec(text);
  if (!match) return "";
  const digits = `${match[1]}${match[2]}${match[3]}`;
  return CN_MOBILE_RE.test(digits) ? digits : "";
}

/** 计算标准化手机号的 HMAC 指纹，用于密文存储场景下的精准匹配 */
export function computePhoneHash(secret: string, raw: string): string | null {
  const norm = normalizePhone(raw);
  if (!CN_MOBILE_RE.test(norm)) return null;
  return hmac(secret, `phone:${norm}`);
}

/** 标准化候选人姓名（合并多余空白，并清除 PDF 抽取常见的纯中文字符间空格如 "林 晓" -> "林晓"） */
export function normalizeCandidateName(raw: string): string {
  const collapsed = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (/^[\u4e00-\u9fa5·]+(?:\s+[\u4e00-\u9fa5·]+)+$/.test(collapsed)) {
    return collapsed.replace(/\s+/g, "");
  }
  return collapsed;
}
