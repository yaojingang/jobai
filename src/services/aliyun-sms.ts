import crypto from "node:crypto";
import type { Config } from "../config.js";
import {
  DEFAULT_SMS_REPORT_CONFIG,
  type PublicSmsReportConfig,
  type SmsReportConfigStored,
  type SmsTemplateMode,
} from "../contracts/candidate-report.js";
import type { RejectStage } from "../contracts/funnel.js";
import type { Db } from "../db/pool.js";
import { decrypt, encrypt, sha256Hex } from "./crypto.js";
import type { FetchFn } from "./feishu.js";
import { isValidCnPhone, normalizePhone } from "./phone.js";

const ALIYUN_SMS_VERSION = "2017-05-25";
const DEFAULT_ENDPOINT = "dysmsapi.aliyuncs.com";
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** RFC 3986 百分号编码（严格匹配阿里云 OpenAPI V3 签名规范） */
export function rfc3986Encode(str: string): string {
  return encodeURIComponent(str)
    .replace(/!/g, "%21")
    .replace(/'/g, "%27")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\*/g, "%2A");
}

/** 构造阿里云 OpenAPI V3 (ACS3-HMAC-SHA256) 已签名请求 */
export function signAliyunV3Request(opts: {
  accessKeyId: string;
  accessKeySecret: string;
  action: "SendSms" | "QuerySendDetails";
  query: Record<string, string | undefined>;
  endpoint?: string;
  now?: Date;
  nonce?: string;
}): { url: string; headers: Record<string, string>; canonicalRequest: string } {
  const host = (opts.endpoint || DEFAULT_ENDPOINT)
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "") || DEFAULT_ENDPOINT;
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.aliyuncs\.com$/i.test(host)) {
    throw new Error(`非法的阿里云短信接入域名：${host}`);
  }
  const isoDate = (opts.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const nonce = opts.nonce ?? crypto.randomUUID();

  const entries = Object.entries(opts.query)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => [k, String(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalQuery = entries.map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`).join("&");

  const headerMap: Record<string, string> = {
    host,
    "x-acs-action": opts.action,
    "x-acs-content-sha256": EMPTY_SHA256,
    "x-acs-date": isoDate,
    "x-acs-signature-nonce": nonce,
    "x-acs-version": ALIYUN_SMS_VERSION,
  };
  const signedHeaderKeys = Object.keys(headerMap).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headerMap[k]!.trim()}\n`).join("");
  const signedHeaders = signedHeaderKeys.join(";");

  const canonicalRequest = ["POST", "/", canonicalQuery, canonicalHeaders, signedHeaders, EMPTY_SHA256].join("\n");
  const hashedCanonicalRequest = sha256Hex(canonicalRequest);
  const stringToSign = `ACS3-HMAC-SHA256\n${hashedCanonicalRequest}`;
  const signature = crypto.createHmac("sha256", opts.accessKeySecret).update(stringToSign).digest("hex");

  const authorization = `ACS3-HMAC-SHA256 Credential=${opts.accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;

  return {
    url: `https://${host}/${canonicalQuery ? `?${canonicalQuery}` : ""}`,
    headers: {
      host,
      "x-acs-action": opts.action,
      "x-acs-version": ALIYUN_SMS_VERSION,
      "x-acs-date": isoDate,
      "x-acs-signature-nonce": nonce,
      "x-acs-content-sha256": EMPTY_SHA256,
      authorization,
    },
    canonicalRequest,
  };
}

export interface AliyunSendSmsResult {
  ok: boolean;
  code: string;
  message: string;
  bizId: string | null;
  requestId: string | null;
}

/** 调用阿里云 Dysmsapi SendSms 发送单条通知短信 */
export async function sendAliyunSms(
  opts: {
    accessKeyId: string;
    accessKeySecret: string;
    endpoint?: string;
    phoneNumber: string;
    signName: string;
    templateCode: string;
    templateParam: Record<string, string>;
    outId?: string;
  },
  fetchFn: FetchFn = fetch,
): Promise<AliyunSendSmsResult> {
  const phone = normalizePhone(opts.phoneNumber);
  if (!isValidCnPhone(phone)) {
    throw new Error("目标手机号格式无效，需为 11 位中国大陆手机号");
  }
  const signed = signAliyunV3Request({
    accessKeyId: opts.accessKeyId,
    accessKeySecret: opts.accessKeySecret,
    endpoint: opts.endpoint,
    action: "SendSms",
    query: {
      PhoneNumbers: phone,
      SignName: opts.signName,
      TemplateCode: opts.templateCode,
      TemplateParam: JSON.stringify(opts.templateParam),
      ...(opts.outId ? { OutId: opts.outId } : {}),
    },
  });

  const res = await fetchFn(signed.url, {
    method: "POST",
    headers: signed.headers,
    signal: AbortSignal.timeout(12_000),
  });
  const raw = await res.text();
  let data: { Code?: string; Message?: string; BizId?: string; RequestId?: string };
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    throw new Error(`阿里云短信接口返回无法解析（HTTP ${res.status}）`);
  }
  const code = String(data.Code || (res.ok ? "UNKNOWN" : `HTTP_${res.status}`));
  const message = String(data.Message || raw.slice(0, 160));
  return {
    ok: res.ok && code === "OK",
    code,
    message,
    bizId: data.BizId ? String(data.BizId) : null,
    requestId: data.RequestId ? String(data.RequestId) : null,
  };
}

export interface AliyunQueryReceiptResult {
  ok: boolean;
  code: string;
  message: string;
  requestId: string | null;
  /** 1=等待回执, 2=发送失败, 3=发送成功 */
  sendStatus: 1 | 2 | 3 | null;
  errCode: string | null;
  receiveDate: string | null;
  content: string | null;
}

/** 调用阿里云 Dysmsapi QuerySendDetails 查询真实运营商送达回执 */
export async function queryAliyunSmsDetails(
  opts: {
    accessKeyId: string;
    accessKeySecret: string;
    endpoint?: string;
    phoneNumber: string;
    sendDate: string; // yyyyMMdd (北京时区)
    bizId?: string | null;
  },
  fetchFn: FetchFn = fetch,
): Promise<AliyunQueryReceiptResult> {
  const phone = normalizePhone(opts.phoneNumber);
  const signed = signAliyunV3Request({
    accessKeyId: opts.accessKeyId,
    accessKeySecret: opts.accessKeySecret,
    endpoint: opts.endpoint,
    action: "QuerySendDetails",
    query: {
      PhoneNumber: phone,
      SendDate: opts.sendDate,
      PageSize: "5",
      CurrentPage: "1",
      ...(opts.bizId ? { BizId: opts.bizId } : {}),
    },
  });

  const res = await fetchFn(signed.url, {
    method: "POST",
    headers: signed.headers,
    signal: AbortSignal.timeout(12_000),
  });
  const raw = await res.text();
  let data: {
    Code?: string;
    Message?: string;
    RequestId?: string;
    SmsSendDetailDTOs?: {
      SmsSendDetailDTO?: {
        SendStatus?: number;
        ErrCode?: string;
        ReceiveDate?: string;
        Content?: string;
      }[];
    };
  };
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    throw new Error(`阿里云短信回执查询返回无法解析（HTTP ${res.status}）`);
  }
  const code = String(data.Code || (res.ok ? "UNKNOWN" : `HTTP_${res.status}`));
  const detail = data.SmsSendDetailDTOs?.SmsSendDetailDTO?.[0];
  const st = detail?.SendStatus;
  const sendStatus: 1 | 2 | 3 | null = st === 1 || st === 2 || st === 3 ? st : null;
  return {
    ok: res.ok && code === "OK",
    code,
    message: String(data.Message || ""),
    requestId: data.RequestId ? String(data.RequestId) : null,
    sendStatus,
    errCode: detail?.ErrCode ? String(detail.ErrCode) : null,
    receiveDate: detail?.ReceiveDate ? String(detail.ReceiveDate) : null,
    content: detail?.Content ? String(detail.Content) : null,
  };
}

// ---------- 短信变量清洗、脱敏与单条计费预览 ----------

export function maskPhone(raw: string): string {
  const norm = normalizePhone(raw);
  if (isValidCnPhone(norm)) {
    return `${norm.slice(0, 3)}****${norm.slice(-4)}`;
  }
  return "";
}

export function maskAccessKeyId(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

/** 清洗候选人称呼，避免特殊符号或超长导致阿里云 PARAM_LENGTH_LIMIT */
export function sanitizeSmsName(raw: string): string {
  const cleaned = String(raw || "")
    .replace(/[\r\n\t【】[\]<>《》http:/\\]/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!cleaned) return "同学";
  return cleaned.slice(0, 6);
}

/** 清洗岗位名称为精炼短信称谓（优先使用岗位自定义短信简称，自动去括号并截断至 ≤10 字） */
export function sanitizeSmsJobTitle(jobTitle: string, smsShortTitle?: string | null): string {
  const source = (smsShortTitle && smsShortTitle.trim()) || jobTitle || "相关岗位";
  const cleaned = source
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[\r\n\t【】[\]<>《》/\\]/g, "")
    .replace(/\s+/g, "")
    .trim();
  if (!cleaned) return "相关岗位";
  return cleaned.slice(0, 10);
}

export function normalizeReportDomain(reportDomain: string | undefined, publicBaseUrl: string): string {
  const raw = (reportDomain && reportDomain.trim()) || publicBaseUrl || "jobai.example.com";
  return raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

export function buildPassSmsContent(opts: {
  name: string;
  jobTitle: string;
  smsShortTitle?: string | null;
  shareToken: string;
  templateMode: SmsTemplateMode;
  signName: string;
  reportDomain: string;
  publicBaseUrl: string;
}): {
  templateParams: Record<string, string>;
  renderedPreview: string;
  charCount: number;
  segmentCount: number;
} {
  const name = sanitizeSmsName(opts.name);
  const job = sanitizeSmsJobTitle(opts.jobTitle, opts.smsShortTitle);
  const sign = (opts.signName || "JobAI").trim().replace(/^【|】$/g, "");
  const domain = normalizeReportDomain(opts.reportDomain, opts.publicBaseUrl);

  if (opts.templateMode === "nolink") {
    const templateParams = { name, job };
    const renderedPreview = `【${sign}】${name}您好，感谢参与${job}AI初面。本次暂未推进，您的个人能力报告已生成，在招聘页输姓名或手机号即可查看，期待未来合作！`;
    const charCount = renderedPreview.length;
    return {
      templateParams,
      renderedPreview,
      charCount,
      segmentCount: charCount <= 70 ? 1 : Math.ceil(charCount / 67),
    };
  }

  const code = opts.shareToken.trim();
  const templateParams = { name, job, code };
  const renderedPreview = `【${sign}】${name}您好，感谢参与${job}AI初面。本次暂未推进，个人报告：${domain}/r/${code} 期待未来合作！`;
  const charCount = renderedPreview.length;
  return {
    templateParams,
    renderedPreview,
    charCount,
    segmentCount: charCount <= 70 ? 1 : Math.ceil(charCount / 67),
  };
}

// ---------- system_settings 中的短信与报告配置读写 ----------

const VALID_TRIGGER_STAGES = new Set<RejectStage>(["agent_done", "first_pending", "first_done", "second_round"]);

function coerceStoredConfig(raw: unknown): SmsReportConfigStored {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const stagesRaw = Array.isArray(obj.trigger_stages) ? obj.trigger_stages : DEFAULT_SMS_REPORT_CONFIG.trigger_stages;
  const triggerStages = stagesRaw
    .map((x) => String(x) as RejectStage)
    .filter((x) => VALID_TRIGGER_STAGES.has(x));

  const delayMin = Number(obj.delay_minutes);
  const dailyLimit = Number(obj.daily_limit);
  const receiptMin = Number(obj.receipt_check_minutes);

  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_SMS_REPORT_CONFIG.enabled,
    dry_run: typeof obj.dry_run === "boolean" ? obj.dry_run : DEFAULT_SMS_REPORT_CONFIG.dry_run,
    access_key_id: typeof obj.access_key_id === "string" ? obj.access_key_id.trim() : "",
    access_key_secret_enc: typeof obj.access_key_secret_enc === "string" ? obj.access_key_secret_enc : "",
    sign_name: typeof obj.sign_name === "string" && obj.sign_name.trim() ? obj.sign_name.trim() : DEFAULT_SMS_REPORT_CONFIG.sign_name,
    template_code: typeof obj.template_code === "string" ? obj.template_code.trim() : "",
    template_mode: obj.template_mode === "nolink" ? "nolink" : "link",
    endpoint: typeof obj.endpoint === "string" && obj.endpoint.trim() ? obj.endpoint.trim() : DEFAULT_ENDPOINT,
    report_domain: typeof obj.report_domain === "string" ? obj.report_domain.trim() : "",
    delay_minutes: Number.isFinite(delayMin) ? Math.min(60, Math.max(1, Math.round(delayMin))) : DEFAULT_SMS_REPORT_CONFIG.delay_minutes,
    quiet_hours_enabled: typeof obj.quiet_hours_enabled === "boolean" ? obj.quiet_hours_enabled : DEFAULT_SMS_REPORT_CONFIG.quiet_hours_enabled,
    quiet_start: typeof obj.quiet_start === "string" && /^([01]\d|2[0-3]):([0-5]\d)$/.test(obj.quiet_start) ? obj.quiet_start : DEFAULT_SMS_REPORT_CONFIG.quiet_start,
    quiet_end: typeof obj.quiet_end === "string" && /^([01]\d|2[0-3]):([0-5]\d)$/.test(obj.quiet_end) ? obj.quiet_end : DEFAULT_SMS_REPORT_CONFIG.quiet_end,
    quiet_resume: typeof obj.quiet_resume === "string" && /^([01]\d|2[0-3]):([0-5]\d)$/.test(obj.quiet_resume) ? obj.quiet_resume : DEFAULT_SMS_REPORT_CONFIG.quiet_resume,
    trigger_stages: triggerStages.length ? [...new Set(triggerStages)] : ["agent_done"],
    daily_limit: Number.isFinite(dailyLimit) ? Math.min(10000, Math.max(1, Math.round(dailyLimit))) : DEFAULT_SMS_REPORT_CONFIG.daily_limit,
    receipt_check_minutes: Number.isFinite(receiptMin) ? Math.min(120, Math.max(5, Math.round(receiptMin))) : DEFAULT_SMS_REPORT_CONFIG.receipt_check_minutes,
    show_percentage: typeof obj.show_percentage === "boolean" ? obj.show_percentage : DEFAULT_SMS_REPORT_CONFIG.show_percentage,
    lookup_require_last4_on_name:
      typeof obj.lookup_require_last4_on_name === "boolean"
        ? obj.lookup_require_last4_on_name
        : DEFAULT_SMS_REPORT_CONFIG.lookup_require_last4_on_name,
    allow_report_on_agent_done:
      typeof obj.allow_report_on_agent_done === "boolean"
        ? obj.allow_report_on_agent_done
        : DEFAULT_SMS_REPORT_CONFIG.allow_report_on_agent_done,
  };
}

export async function getSmsReportConfigWithMeta(
  db: Db,
): Promise<{ stored: SmsReportConfigStored; updated_by: string | null; updated_at: string | null }> {
  try {
    const { rows } = await db.query<{ value: unknown; updated_by: string | null; updated_at: Date | null }>(
      "SELECT value, updated_by, updated_at FROM system_settings WHERE key = 'sms_report_config' LIMIT 1",
    );
    const row = rows[0];
    return {
      stored: coerceStoredConfig(row?.value),
      updated_by: row?.updated_by ?? null,
      updated_at: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  } catch {
    return { stored: { ...DEFAULT_SMS_REPORT_CONFIG }, updated_by: null, updated_at: null };
  }
}

export async function getSmsReportConfig(db: Db): Promise<SmsReportConfigStored> {
  const { stored } = await getSmsReportConfigWithMeta(db);
  return stored;
}

export function toPublicSmsReportConfig(
  stored: SmsReportConfigStored,
  meta: { updated_by: string | null; updated_at: string | null },
): PublicSmsReportConfig {
  const { access_key_secret_enc, ...rest } = stored;
  return {
    ...rest,
    access_key_id_mask: maskAccessKeyId(stored.access_key_id),
    has_access_key_secret: Boolean(access_key_secret_enc),
    updated_by: meta.updated_by,
    updated_at: meta.updated_at,
  };
}

export function decryptSmsSecret(stored: SmsReportConfigStored, config: Config): string {
  if (!stored.access_key_secret_enc) return "";
  try {
    return decrypt(stored.access_key_secret_enc, config.CONTACT_ENC_KEY);
  } catch {
    return "";
  }
}

export async function updateSmsReportConfig(
  db: Db,
  config: Config,
  patch: Partial<Omit<SmsReportConfigStored, "access_key_secret_enc">> & { access_key_secret?: string },
  actor: string,
): Promise<PublicSmsReportConfig> {
  const { stored: cur } = await getSmsReportConfigWithMeta(db);
  const { access_key_secret, ...restPatch } = patch;
  let nextSecretEnc = cur.access_key_secret_enc;
  if (typeof access_key_secret === "string" && access_key_secret.trim()) {
    nextSecretEnc = encrypt(access_key_secret.trim(), config.CONTACT_ENC_KEY);
  }
  const merged = coerceStoredConfig({
    ...cur,
    ...restPatch,
    access_key_secret_enc: nextSecretEnc,
  });

  const { rows } = await db.query<{ updated_by: string | null; updated_at: Date | null }>(
    `INSERT INTO system_settings (key, value, updated_by, updated_at)
     VALUES ('sms_report_config', $1::jsonb, $2, now())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()
     RETURNING updated_by, updated_at`,
    [JSON.stringify(merged), actor],
  );
  const row = rows[0];
  return toPublicSmsReportConfig(merged, {
    updated_by: row?.updated_by ?? actor,
    updated_at: row?.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  });
}
