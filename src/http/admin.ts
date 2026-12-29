import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import { SmsReportConfigPatchSchema } from "../contracts/candidate-report.js";
import type { Submission } from "../contracts/submission.js";
import { WEB_DIR } from "../paths.js";
import {
  buildPassSmsContent,
  decryptSmsSecret,
  getSmsReportConfig,
  getSmsReportConfigWithMeta,
  maskPhone,
  sendAliyunSms,
  toPublicSmsReportConfig,
  updateSmsReportConfig,
} from "../services/aliyun-sms.js";
import { shortPrompt } from "../services/brief.js";
import { generateAndSaveCandidateReport, type StoredCandidateReport } from "../services/candidate-report.js";
import { decrypt, encrypt, generateCode, generateDeviceCode, hashPassword, randomToken, sha256Hex, verifyPassword } from "../services/crypto.js";
import {
  cancelScheduledSmsForSession,
  executeSmsNotification,
  onCandidateStatusChanged,
  syncSmsReceipt,
  type SmsNotificationRow,
} from "../services/sms-scheduler.js";
import { generateJobWithAi } from "../services/job-ai.js";
import { compareCandidatesPairwise } from "../services/pairwise-ranker.js";
import { renderTemplateHtmlForJob } from "../services/job-page.js";
import {
  adaptBriefFromTemplate,
  adaptPageConfigFromTemplate,
  DEFAULT_GEO_OPS_JD,
  DEFAULT_GEO_OPS_PAGE_CONFIG,
  DEFAULT_GEO_OPS_REQUIREMENTS,
  getJobById,
  isValidJobSlug,
  listJobsWithStats,
  mergePageConfigWithDefaults,
  normalizeCodePrefix,
  resolveJobBrief,
  suggestSlugFromTitle,
  type JobPageConfig,
} from "../services/jobs.js";
import { computePhoneHash, isValidCnPhone, normalizeCandidateName, normalizePhone } from "../services/phone.js";
import {
  ALLOWED_EXT_MIME,
  analyzeSessionResume,
  backfillMissingAgesFromAttachments,
  enqueueResumeRetryIfNeeded,
  INLINE_PREVIEW_MIMES,
  MAX_ATTACHMENT_BYTES,
  sanitizeFilename,
  validateResumeUploadFile,
  type ResumeAsyncRetryState,
} from "../services/resume-intake.js";
import {
  createResumeParser,
  normalizeAge,
  normalizeEducation,
  normalizeSchool,
  normalizeWorkYears,
  type ResumeJobContext,
} from "../services/resume-parser.js";
import {
  getAiRoutingConfig,
  getAiSummary,
  isValidApiBaseUrl,
  maskApiKey,
  normalizeApiBaseUrl,
  sanitizeTokenRow,
  testAiToken,
  updateAiRoutingConfig,
  type AiTokenRow,
} from "../services/ai-router.js";
import { getSystemSettings, updateSystemSettings } from "../services/settings.js";
import { createWebRelease, getActiveWebFile, makeReleaseNo, rollbackWebRelease } from "../services/releases.js";
import { withTx } from "../db/pool.js";
import {
  decryptOptional,
  logBotPush,
  pushDailyReportToBot,
  syncScheduleToFeishu,
  type BotRecord,
} from "../services/bot-runner.js";
import { authorizeUrl, buildTestCard, exchangeCode, getTenantAccessToken, isAllowed, sendWebhook } from "../services/feishu.js";
import { RateLimiter } from "../services/ratelimit.js";
import { enqueue } from "../worker/queue.js";
import {
  clearSessionCookie,
  currentUser,
  passwordVersion,
  requireAdmin,
  requireSuperAdmin,
  resolveActiveUser,
  setSessionCookie,
  type AdminRole,
  type AdminUser,
} from "./auth.js";
import { apiError, clientIp, type AppDeps } from "./context.js";
import {
  EFFECTIVE_STAGE_SQL,
  FUNNEL_STATUSES,
  REJECT_STAGES,
  normalizeFunnelStatus,
  normalizeRejectStage,
  restoreStageFromReject,
  toRejectStageFromStatus,
  type FunnelStatus,
  type RejectStage,
} from "../contracts/funnel.js";

const ACCEPTED_PATCH_STATUSES = [
  ...FUNNEL_STATUSES,
  "pending_interview",
  "new",
  "invite",
  "hold",
  "reject",
] as const;

const PatchBody = z
  .object({
    status: z.enum(ACCEPTED_PATCH_STATUSES).optional(),
    rejected_stage: z.enum(REJECT_STAGES).optional(),
    restore: z.boolean().optional(),
    notes: z.string().max(5000).optional(),
    name: z.string().trim().min(1, "姓名不能为空").max(40).optional(),
    phone: z.string().trim().max(40).optional(),
    education: z.string().trim().max(40).optional(),
    school: z.string().trim().max(80).optional(),
    work_years: z.string().trim().max(24).optional(),
    age: z.union([z.number().int().min(15).max(80), z.string().trim().max(24), z.null()]).optional(),
    manual_review_cleared: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.status !== undefined ||
      v.restore === true ||
      v.notes !== undefined ||
      v.name !== undefined ||
      v.phone !== undefined ||
      v.education !== undefined ||
      v.school !== undefined ||
      v.work_years !== undefined ||
      v.age !== undefined ||
      v.manual_review_cleared !== undefined,
    "至少需要提供一个更新字段",
  );

const EFFECTIVE_NEEDS_REVIEW_SQL = "(COALESCE(sc.needs_review, false) AND r.manual_review_cleared_at IS NULL)";

const UpdateSettingsBody = z.object({
  interview_mode: z.enum(["open", "resume_first"]),
});

const AiSceneEnum = z.enum(["scoring", "resume_parse", "job_generate", "candidate_report"]);
const ApiBaseUrlField = z
  .string()
  .trim()
  .min(1, "请填写 API Base URL")
  .max(256)
  .refine(isValidApiBaseUrl, "请输入合法的 http:// 或 https:// API 地址");

const CreateAiTokenBody = z.object({
  name: z.string().trim().min(1, "请填写线路名称").max(60),
  provider: z.enum(["deepseek", "openai_compat", "anthropic"]).default("deepseek"),
  base_url: ApiBaseUrlField,
  api_key: z.string().trim().min(4, "请填写有效的 API Key").max(512),
  model: z.string().trim().min(1, "请填写模型 ID").max(120),
  thinking_enabled: z.boolean().default(false),
  reasoning_effort: z.enum(["low", "high", "max"]).default("high"),
  scenes: z.array(AiSceneEnum).min(1, "至少选择一个适用场景").default(["scoring", "resume_parse", "job_generate"]),
  priority: z.coerce.number().int().min(1).max(9999).default(100),
  enabled: z.boolean().default(true),
  timeout_seconds: z.coerce.number().int().min(10).max(600).default(120),
});

const PatchAiTokenBody = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  provider: z.enum(["deepseek", "openai_compat", "anthropic"]).optional(),
  base_url: ApiBaseUrlField.optional(),
  api_key: z.string().trim().max(512).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  thinking_enabled: z.boolean().optional(),
  reasoning_effort: z.enum(["low", "high", "max"]).optional(),
  scenes: z.array(AiSceneEnum).min(1, "至少选择一个适用场景").optional(),
  priority: z.coerce.number().int().min(1).max(9999).optional(),
  enabled: z.boolean().optional(),
  timeout_seconds: z.coerce.number().int().min(10).max(600).optional(),
  reset_cooldown: z.boolean().optional(),
});

const UpdateAiRoutingBody = z.object({
  failover_enabled: z.boolean().optional(),
  cooldown_seconds: z.coerce.number().int().min(0).max(3600).optional(),
  env_fallback_enabled: z.boolean().optional(),
});

const ReorderAiTokensBody = z.object({
  items: z
    .array(z.object({ id: z.coerce.number().int().positive(), priority: z.coerce.number().int().min(1).max(9999) }))
    .min(1)
    .max(100),
});

function inferEducation(explicit: unknown, rawEducation: unknown, ...texts: unknown[]): string {
  for (const val of [explicit, rawEducation]) {
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  const combined = texts.filter((t): t is string => typeof t === "string" && t.length > 0).join(" ");
  if (!combined) return "";
  if (/(?:博士|Ph\.?D)(?!后|生导师)/i.test(combined)) return "博士";
  if (/硕士|研究生|(?<![a-zA-Z])E?MBA(?![a-zA-Z])/i.test(combined)) return "硕士";
  if (/本科|学士|(?<!\d)(?:985|211)(?:高校|院校|大学|本科)/.test(combined)) return "本科";
  if (/大专|专科学历|专科毕业|专科院校/.test(combined)) return "大专";
  if (/高中学历|高中毕业|中专(?:学历|毕业)?/.test(combined)) return "高中/中专";
  return "";
}

const CreateUserBody = z.object({
  username: z
    .string()
    .trim()
    .min(2, "账号至少 2 个字符")
    .max(64)
    .regex(/^[a-zA-Z0-9._@-]+$/, "账号仅支持字母、数字及 . _ @ -"),
  name: z.string().trim().min(1, "请填写姓名").max(40),
  role: z.enum(["super_admin", "hr"]).default("hr"),
  title: z.string().trim().max(40).default("HR 招聘专员"),
  email: z.string().trim().max(120).optional().or(z.literal("")),
  feishu_open_id: z.string().trim().max(120).optional().or(z.literal("")),
  password: z.string().min(6, "密码至少 6 位").max(128),
});

const PatchUserBody = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  role: z.enum(["super_admin", "hr"]).optional(),
  title: z.string().trim().min(1).max(40).optional(),
  email: z.string().trim().max(120).nullable().optional(),
  feishu_open_id: z.string().trim().max(120).nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
  password: z.string().min(6, "新密码至少 6 位").max(128).optional(),
});

const ChangeOwnPasswordBody = z.object({
  current_password: z.string().min(1, "请输入当前密码").max(128),
  new_password: z.string().min(6, "新密码至少 6 位").max(128),
});

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isFeishuWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    const validHost =
      host === "open.feishu.cn" ||
      host === "open.larksuite.com" ||
      host === "open.larkoffice.com" ||
      host.endsWith(".feishu.cn") ||
      host.endsWith(".larksuite.com") ||
      host.endsWith(".larkoffice.com");
    return validHost && u.pathname.startsWith("/open-apis/bot/v2/hook/");
  } catch {
    return false;
  }
}

const FeishuWebhookUrl = z
  .string()
  .trim()
  .url("请填写合法的飞书 Webhook URL")
  .refine(isFeishuWebhookUrl, "仅支持飞书/Lark 官方 HTTPS 机器人 Webhook 地址（/open-apis/bot/v2/hook/...）");

const CreateBotBody = z.object({
  name: z.string().trim().min(1, "请填写机器人名称").max(60),
  webhook_url: FeishuWebhookUrl,
  webhook_secret: z.string().trim().max(256).optional(),
  app_id: z.string().trim().max(128).optional(),
  app_secret: z.string().trim().max(256).optional(),
  calendar_id: z.string().trim().max(128).optional(),
  enabled: z.boolean().default(true),
  notify_on_score: z.boolean().default(true),
  daily_report_enabled: z.boolean().default(true),
  daily_report_time: z.string().regex(HHMM_RE, "推送时间格式应为 HH:mm").default("18:00"),
  calendar_sync_enabled: z.boolean().default(false),
});

const PatchBotBody = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  webhook_url: FeishuWebhookUrl.optional(),
  webhook_secret: z.string().trim().max(256).nullable().optional(),
  app_id: z.string().trim().max(128).nullable().optional(),
  app_secret: z.string().trim().max(256).nullable().optional(),
  calendar_id: z.string().trim().max(128).nullable().optional(),
  enabled: z.boolean().optional(),
  notify_on_score: z.boolean().optional(),
  daily_report_enabled: z.boolean().optional(),
  daily_report_time: z.string().regex(HHMM_RE, "推送时间格式应为 HH:mm").optional(),
  calendar_sync_enabled: z.boolean().optional(),
});

const DEFAULT_OFFLINE_INTERVIEWER_NAME = "管理员";

function isOfflineScheduleLocation(location: string): boolean {
  const s = location.trim();
  if (!s) return true;
  return !/飞书|腾讯|视频|线上|zoom|teams|电话|语音|meeting/i.test(s);
}

const CreateScheduleBody = z
  .object({
    bot_id: z.number().int().positive().nullable().optional(),
    title: z.string().trim().min(1, "请填写面试主题").max(120),
    start_at: z.string().datetime({ offset: true }),
    end_at: z.string().datetime({ offset: true }),
    interviewer_name: z.string().trim().max(60).default(""),
    interviewer_open_id: z.string().trim().max(120).optional().or(z.literal("")),
    location: z.string().trim().max(120).default("线下"),
    notes: z.string().trim().max(1000).default(""),
  })
  .refine((v) => Date.parse(v.end_at) > Date.parse(v.start_at), "结束时间必须晚于开始时间");

const CliPairBody = z.object({
  name: z.string().trim().min(1, "请填写设备名称").max(80),
  hostname: z.string().trim().max(120).default(""),
  platform: z.string().trim().max(80).default(""),
});

const CliPollBody = z.object({
  device_code: z.string().trim().min(4).max(32),
  poll_secret: z.string().trim().min(16).max(128),
});

const WebReleaseBody = z.object({
  note: z.string().trim().max(300).default(""),
  files: z
    .array(
      z.object({
        path: z.string().trim().min(1).max(128),
        content_b64: z.string().min(0),
      }),
    )
    .min(1, "发布包至少包含 1 个文件")
    .max(50),
});

const CodeReleaseBody = z.object({
  kind: z.enum(["brief", "workspace_build"]).default("workspace_build"),
  note: z.string().trim().max(500).default(""),
  version: z.string().trim().max(64).default(""),
  git_commit: z.string().trim().max(64).default(""),
  git_branch: z.string().trim().max(120).default(""),
  checksum: z.string().trim().max(128).default(""),
  check_summary: z.record(z.string(), z.unknown()).default({}),
  payload: z.string().max(256 * 1024).optional(),
});

const STATE_COOKIE = "hire_oauth_state";

function contentDisposition(filename: string, inline: boolean): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function maskWebhookUrl(url: unknown): string {
  if (typeof url !== "string") return "";
  try {
    const u = new URL(url);
    return `${u.origin}/open-apis/bot/v2/hook/••••••`;
  } catch {
    return "已配置 Webhook";
  }
}

function sanitizeBotRow(row: Record<string, unknown>, isSuper: boolean) {
  const { webhook_secret_enc, app_secret_enc, ...rest } = row;
  const base = {
    ...rest,
    has_webhook_secret: Boolean(webhook_secret_enc),
    has_app_secret: Boolean(app_secret_enc),
  };
  if (isSuper) return base;
  return {
    ...base,
    webhook_url: maskWebhookUrl(row.webhook_url),
    app_id: row.app_id ? "已配置" : null,
    last_error: null,
  };
}

export function adminApi(deps: AppDeps) {
  const { db, config } = deps;
  const resumeParser = deps.resumeParser ?? createResumeParser(config, deps.fetchFn, db);
  const secret = config.SESSION_SECRET;
  const secure = config.publicBaseUrl.startsWith("https://");
  const feishuEnabled = Boolean(config.FEISHU_APP_ID && config.FEISHU_APP_SECRET);
  const loginLimiter = new RateLimiter(20, 15 * 60_000);
  const pwdChangeLimiter = new RateLimiter(10, 15 * 60_000);
  const redirectUri = `${config.publicBaseUrl}/api/admin/auth/feishu/callback`;

  const audit = (actor: string, action: string, target: string, detail: object = {}) =>
    db.query("INSERT INTO audit_logs (actor, action, target, detail) VALUES ($1, $2, $3, $4)", [actor, action, target, detail]);

  /** 将环境变量 ADMIN_PASSWORD 对应的系统内置超管 admin 幂等同步进 admin_users，确保用户管理可见且密码修改后持久化 */
  async function ensureDefaultAdmin(): Promise<void> {
    if (!config.ADMIN_PASSWORD) return;
    const existing = await db.query<{ id: number }>(
      "SELECT id FROM admin_users WHERE lower(username) = 'admin' LIMIT 1",
    );
    if (existing.rows[0]) return;
    await db.query(
      `INSERT INTO admin_users (username, name, role, title, password_hash, status, created_by)
       VALUES ('admin', '管理员', 'super_admin', '超级管理员', $1, 'active', '系统')
       ON CONFLICT (username) DO NOTHING`,
      [hashPassword(config.ADMIN_PASSWORD)],
    );
  }

  const app = new Hono<{ Variables: { user: AdminUser } }>();

  // ---------- 登录 ----------

  app.get("/login-options", async (c) => {
    const { rows } = await db.query<{ c: number }>("SELECT count(*)::int AS c FROM admin_users WHERE status = 'active'");
    return c.json({
      password: Boolean(config.ADMIN_PASSWORD) || (rows[0]?.c ?? 0) > 0,
      feishu: feishuEnabled,
    });
  });

  app.post("/login", async (c) => {
    if (!loginLimiter.take(clientIp(c, config.TRUST_PROXY))) return apiError(c, 429, "RATE_LIMITED", "尝试次数过多，请 15 分钟后再试");
    const body = (await c.req.json().catch(() => ({}))) as { username?: unknown; password?: unknown };
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!password) return apiError(c, 401, "UNAUTHORIZED", "请输入登录密码");

    await ensureDefaultAdmin();

    // 留空账号时仅匹配系统内置超级管理员 admin；填写账号时优先精确匹配 username，其次匹配 email
    const { rows } = username
      ? await db.query<{
          id: number;
          username: string;
          name: string;
          role: AdminRole;
          title: string;
          password_hash: string;
          status: string;
        }>(
          `SELECT id, username, name, role, title, password_hash, status
           FROM admin_users
           WHERE lower(username) = lower($1) OR lower(COALESCE(email, '')) = lower($1)
           ORDER BY (lower(username) = lower($1)) DESC, id ASC
           LIMIT 1`,
          [username],
        )
      : await db.query<{
          id: number;
          username: string;
          name: string;
          role: AdminRole;
          title: string;
          password_hash: string;
          status: string;
        }>(
          `SELECT id, username, name, role, title, password_hash, status
           FROM admin_users
           WHERE lower(username) = 'admin'
           LIMIT 1`,
        );
    const dbUser = rows[0];
    if (!dbUser) {
      return apiError(c, 401, "UNAUTHORIZED", "账号或密码不正确");
    }
    if (dbUser.status !== "active") {
      return apiError(c, 403, "FORBIDDEN", "该账号已被停用，请联系超级管理员");
    }
    if (!verifyPassword(password, dbUser.password_hash)) {
      return apiError(c, 401, "UNAUTHORIZED", username ? "账号或密码不正确" : "密码不正确");
    }
    await db.query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [dbUser.id]);
    const user: AdminUser = {
      id: Number(dbUser.id),
      username: dbUser.username,
      name: dbUser.name,
      role: dbUser.role,
      title: dbUser.title,
      via: "password",
    };
    setSessionCookie(c, secret, user, secure, Date.now(), passwordVersion(secret, dbUser.password_hash));
    await audit(user.name, "login", "admin", { via: "password", username: dbUser.username, role: dbUser.role });
    return c.json({ user });
  });

  app.post("/logout", (c) => {
    clearSessionCookie(c);
    return c.json({ ok: true });
  });

  app.get("/auth/feishu", (c) => {
    if (!feishuEnabled) return apiError(c, 404, "NOT_FOUND", "未启用飞书登录");
    const state = randomToken();
    setCookie(c, STATE_COOKIE, state, { httpOnly: true, sameSite: "Lax", secure, path: "/api/admin/auth", maxAge: 600 });
    return c.redirect(authorizeUrl(config.FEISHU_APP_ID!, redirectUri, state));
  });

  app.get("/auth/feishu/callback", async (c) => {
    if (!feishuEnabled) return apiError(c, 404, "NOT_FOUND", "未启用飞书登录");
    const state = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: "/api/admin/auth" });
    const code = c.req.query("code");
    if (!code || !state || c.req.query("state") !== state) return c.redirect("/admin/login?error=state");
    try {
      const fsUser = await exchangeCode(
        { appId: config.FEISHU_APP_ID!, appSecret: config.FEISHU_APP_SECRET!, code, redirectUri },
        deps.fetchFn,
      );
      // 先查找后台用户表是否绑定了该飞书账号（支持 HR 或超管，含内置 admin）
      await ensureDefaultAdmin();
      const emails = [fsUser.email, fsUser.enterprise_email].filter(Boolean).map((e) => e!.toLowerCase());
      const { rows: dbUsers } = await db.query<{
        id: number;
        username: string;
        name: string;
        role: AdminRole;
        title: string;
        status: string;
        password_hash: string;
      }>(
        `SELECT id, username, name, role, title, status, password_hash
         FROM admin_users
         WHERE lower(COALESCE(feishu_open_id, '')) = lower($1)
            OR (cardinality($2::text[]) > 0 AND lower(COALESCE(email, '')) = ANY($2::text[]))
         LIMIT 1`,
        [fsUser.open_id, emails],
      );
      const matched = dbUsers[0];
      if (matched) {
        if (matched.status !== "active") {
          await audit(fsUser.name, "login_denied", "admin", { open_id: fsUser.open_id, reason: "disabled" });
          return c.redirect("/admin/login?error=denied");
        }
        await db.query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [matched.id]);
        const user: AdminUser = {
          id: Number(matched.id),
          username: matched.username,
          name: matched.name,
          role: matched.role,
          title: matched.title,
          via: "feishu",
        };
        setSessionCookie(c, secret, user, secure, Date.now(), passwordVersion(secret, matched.password_hash));
        await audit(user.name, "login", "admin", { via: "feishu", open_id: fsUser.open_id, role: matched.role });
        return c.redirect("/admin");
      }

      if (!isAllowed(fsUser, config.ADMIN_FEISHU_ALLOW)) {
        await audit(fsUser.name, "login_denied", "admin", { open_id: fsUser.open_id });
        return c.redirect("/admin/login?error=denied");
      }
      const user: AdminUser = { name: fsUser.name, role: "super_admin", title: "超级管理员", via: "feishu" };
      setSessionCookie(c, secret, user, secure);
      await audit(user.name, "login", "admin", { via: "feishu", open_id: fsUser.open_id, role: "super_admin" });
      return c.redirect("/admin");
    } catch {
      return c.redirect("/admin/login?error=feishu");
    }
  });

  // ---------- CLI 设备配对与轮询（公开限流接口，需管理员在后台审批后方可获得永久令牌） ----------

  const pairLimiter = new RateLimiter(30, 15 * 60_000);
  const pollLimiter = new RateLimiter(120, 60_000);

  app.post("/cli/pair", async (c) => {
    if (!pairLimiter.take(clientIp(c, config.TRUST_PROXY))) {
      return apiError(c, 429, "RATE_LIMITED", "设备配对请求过于频繁，请稍后再试");
    }
    const parsed = CliPairBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "设备参数不正确");
    }
    const pollSecret = randomToken(24);
    const pollSecretHash = sha256Hex(pollSecret);
    const pairExpiresAt = new Date(Date.now() + 10 * 60_000);
    const ip = clientIp(c, config.TRUST_PROXY);

    for (let attempt = 0; attempt < 5; attempt++) {
      const deviceCode = generateDeviceCode();
      try {
        await db.query(
          `INSERT INTO cli_devices (device_code, poll_secret_hash, name, hostname, platform, pair_expires_at, last_ip)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [deviceCode, pollSecretHash, parsed.data.name, parsed.data.hostname, parsed.data.platform, pairExpiresAt, ip],
        );
        return c.json(
          {
            device_code: deviceCode,
            poll_secret: pollSecret,
            expires_at: pairExpiresAt.toISOString(),
            approve_url: `${config.publicBaseUrl}/admin#cli?code=${deviceCode}`,
          },
          201,
        );
      } catch (err) {
        if ((err as { code?: string }).code !== "23505") throw err;
      }
    }
    return apiError(c, 500, "INTERNAL_ERROR", "配对短码生成失败，请重试");
  });

  app.post("/cli/poll", async (c) => {
    if (!pollLimiter.take(clientIp(c, config.TRUST_PROXY))) {
      return apiError(c, 429, "RATE_LIMITED", "轮询过于频繁，请稍后再试");
    }
    const parsed = CliPollBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 422, "VALIDATION_FAILED", "轮询参数不正确");
    const code = parsed.data.device_code.toUpperCase();
    const secretHash = sha256Hex(parsed.data.poll_secret);

    const outcome = await withTx(db, async (tx) => {
      const { rows } = await tx.query<{
        id: number;
        device_code: string;
        name: string;
        role: AdminRole;
        status: string;
        token_prefix: string | null;
        pending_claim_token_enc: string | null;
        pair_expires_at: Date;
        expires_at: Date | null;
      }>(
        `SELECT id, device_code, name, role, status, token_prefix, pending_claim_token_enc, pair_expires_at, expires_at
         FROM cli_devices
         WHERE device_code = $1 AND poll_secret_hash = $2
         FOR UPDATE`,
        [code, secretHash],
      );
      const dev = rows[0];
      if (!dev) return { kind: "not_found" as const };

      if (dev.status === "pending") {
        return { kind: dev.pair_expires_at.getTime() < Date.now() ? ("expired" as const) : ("pending" as const) };
      }
      if (dev.status === "rejected" || dev.status === "revoked") {
        return { kind: dev.status as "rejected" | "revoked" };
      }
      if (dev.status === "active") {
        if (!dev.pending_claim_token_enc) return { kind: "already_claimed" as const };
        const token = decrypt(dev.pending_claim_token_enc, config.CONTACT_ENC_KEY);
        await tx.query("UPDATE cli_devices SET pending_claim_token_enc = NULL, last_used_at = now() WHERE id = $1", [dev.id]);
        return {
          kind: "approved" as const,
          token,
          device: {
            id: Number(dev.id),
            device_code: dev.device_code,
            name: dev.name,
            role: dev.role,
            token_prefix: dev.token_prefix,
            expires_at: dev.expires_at,
          },
        };
      }
      return { kind: "other" as const, status: dev.status };
    });

    if (outcome.kind === "not_found") return apiError(c, 404, "NOT_FOUND", "配对记录不存在或校验不符");
    if (outcome.kind === "already_claimed") return apiError(c, 409, "CONFLICT", "该设备永久令牌已被领取，请勿重复轮询");
    if (outcome.kind === "approved") {
      return c.json({ status: "approved", token: outcome.token, device: outcome.device });
    }
    if (outcome.kind === "other") return c.json({ status: outcome.status });
    return c.json({ status: outcome.kind });
  });

  // ---------- 以下需要登录（超管与 HR 均可用；实时回查数据库账号状态与角色） ----------

  const authGuard = requireAdmin(secret, db, secure, config.TRUST_PROXY);
  app.use("/me", authGuard);
  app.use("/me/*", authGuard);
  app.use("/stats", authGuard);
  app.use("/candidates", authGuard);
  app.use("/candidates/*", authGuard);
  app.use("/schedules", authGuard);
  app.use("/schedules/*", authGuard);
  app.use("/bots", authGuard);
  app.use("/bots/*", authGuard);
  app.use("/settings", authGuard);
  app.use("/settings/*", authGuard);
  app.use("/sms-logs", authGuard);
  app.use("/sms-logs/*", authGuard);
  app.use("/jobs", authGuard);
  app.use("/jobs/*", authGuard);
  app.use("/ai-tokens", authGuard, requireSuperAdmin());
  app.use("/ai-tokens/*", authGuard, requireSuperAdmin());
  app.use("/users", authGuard, requireSuperAdmin());
  app.use("/users/*", authGuard, requireSuperAdmin());
  app.use("/cli/devices", authGuard, requireSuperAdmin());
  app.use("/cli/devices/*", authGuard, requireSuperAdmin());
  app.use("/web/*", authGuard, requireSuperAdmin());
  app.use("/code/*", authGuard, requireSuperAdmin());
  app.use("/audit", authGuard, requireSuperAdmin());

  app.get("/me", async (c) => {
    let user = c.get("user");
    if (
      user.id === undefined &&
      user.via === "password" &&
      user.role === "super_admin" &&
      (!user.username || user.username.toLowerCase() === "admin")
    ) {
      await ensureDefaultAdmin();
      const { rows } = await db.query<{ id: number; username: string; name: string; role: AdminRole; title: string; password_hash: string }>(
        "SELECT id, username, name, role, title, password_hash FROM admin_users WHERE lower(username) = 'admin' LIMIT 1",
      );
      if (rows[0]) {
        user = {
          id: Number(rows[0].id),
          username: rows[0].username,
          name: rows[0].name,
          role: rows[0].role,
          title: rows[0].title,
          via: user.via,
        };
        setSessionCookie(c, secret, user, secure, Date.now(), passwordVersion(secret, rows[0].password_hash));
      }
    }
    const canChangePassword = user.via !== "cli" && user.id !== undefined;
    return c.json({ user: { ...user, can_change_password: canChangePassword } });
  });

  app.post("/me/password", async (c) => {
    const me = c.get("user");
    if (me.via === "cli") {
      return apiError(c, 400, "BAD_REQUEST", "CLI 设备令牌不支持修改登录密码");
    }
    const rateKey = `${me.id ?? me.username ?? "unknown"}:${clientIp(c, config.TRUST_PROXY)}`;
    if (!pwdChangeLimiter.take(rateKey)) {
      return apiError(c, 429, "RATE_LIMITED", "密码修改尝试过于频繁，请 15 分钟后再试");
    }
    const parsed = ChangeOwnPasswordBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "密码格式不正确");
    }
    const { current_password, new_password } = parsed.data;
    await ensureDefaultAdmin();

    const dbUserRes =
      me.id !== undefined
        ? await db.query<{
            id: number;
            username: string;
            name: string;
            role: AdminRole;
            title: string;
            password_hash: string;
            status: string;
          }>("SELECT id, username, name, role, title, password_hash, status FROM admin_users WHERE id = $1 LIMIT 1", [me.id])
        : me.via === "password" && me.role === "super_admin" && (!me.username || me.username.toLowerCase() === "admin")
          ? await db.query<{
              id: number;
              username: string;
              name: string;
              role: AdminRole;
              title: string;
              password_hash: string;
              status: string;
            }>("SELECT id, username, name, role, title, password_hash, status FROM admin_users WHERE lower(username) = 'admin' LIMIT 1")
          : { rows: [] };

    const dbUser = dbUserRes.rows[0];
    if (!dbUser) {
      return apiError(c, 400, "BAD_REQUEST", "当前账号未配置本地密码，无法在此修改密码");
    }
    if (dbUser.status !== "active") {
      return apiError(c, 403, "FORBIDDEN", "当前账号已被停用");
    }
    if (!verifyPassword(current_password, dbUser.password_hash)) {
      return apiError(c, 400, "BAD_REQUEST", "当前密码不正确");
    }
    if (current_password === new_password) {
      return apiError(c, 422, "VALIDATION_FAILED", "新密码不能与当前密码相同");
    }

    const nextHash = hashPassword(new_password);
    await db.query("UPDATE admin_users SET password_hash = $2, updated_at = now() WHERE id = $1", [
      dbUser.id,
      nextHash,
    ]);

    // 始终使用新密码指纹重签当前会话：当前浏览器保持在线，其他旧会话立即失效
    setSessionCookie(
      c,
      secret,
      {
        id: Number(dbUser.id),
        username: dbUser.username,
        name: dbUser.name,
        role: dbUser.role,
        title: dbUser.title,
        via: me.via,
      },
      secure,
      Date.now(),
      passwordVersion(secret, nextHash),
    );

    await audit(me.name, "password_change", `user:${dbUser.id}`, { username: dbUser.username, self: true });
    return c.json({ ok: true });
  });

  const tryDecrypt = (v: unknown): string => {
    if (typeof v !== "string" || !v) return "";
    try {
      return decrypt(v, config.CONTACT_ENC_KEY);
    } catch {
      return "";
    }
  };

  // ---------- 系统设置（查看全员开放，修改仅超级管理员） ----------

  app.get("/settings", async (c) => {
    const [settings, aiSummary] = await Promise.all([getSystemSettings(db), getAiSummary(db, config)]);
    return c.json({
      ...settings,
      can_edit: c.get("user").role === "super_admin",
      ai_summary: aiSummary,
    });
  });

  app.patch("/settings", requireSuperAdmin(), async (c) => {
    const parsed = UpdateSettingsBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "系统设置参数不正确");
    }
    const actor = c.get("user").name;
    const updated = await updateSystemSettings(db, parsed.data, actor);
    await audit(actor, "settings_update", "system:settings", { interview_mode: updated.interview_mode });
    return c.json({
      ...updated,
      can_edit: true,
      ai_summary: await getAiSummary(db, config),
    });
  });

  // ---------- 岗位管理（查看全员开放，新增/编辑/AI生成/删除仅超级管理员） ----------

  const JobPageConfigSchema = z
    .object({
      seo_title: z.string().max(120).optional(),
      seo_description: z.string().max(400).optional(),
      skills: z.string().max(240).optional(),
      hero_title: z.string().max(100).optional(),
      hero_lead: z.array(z.string().max(400)).max(6).optional(),
      hero_facts: z.array(z.string().max(80)).max(6).optional(),
      how_title: z.string().max(100).optional(),
      how_sub: z.string().max(240).optional(),
      role_kicker: z.string().max(80).optional(),
      role_title: z.string().max(100).optional(),
      role_sub: z.string().max(240).optional(),
      responsibilities: z.array(z.object({ title: z.string().max(80), desc: z.string().max(400) })).max(10).optional(),
      qualifications: z.array(z.object({ title: z.string().max(80), desc: z.string().max(400) })).max(10).optional(),
      bonus_pill: z.string().max(40).optional(),
      bonus_text: z.string().max(400).optional(),
      sim: z
        .object({
          open_user: z.string().max(400).optional(),
          open_ai: z.string().max(500).optional(),
          qa_ai_meta: z.string().max(100).optional(),
          qa_ai: z.string().max(500).optional(),
          qa_user: z.string().max(500).optional(),
          confirm_ai: z.string().max(500).optional(),
          confirm_user: z.string().max(200).optional(),
        })
        .optional(),
      faqs: z.array(z.object({ q: z.string().max(200), a: z.string().max(800) })).max(10).optional(),
      footer_copy: z.string().max(120).optional(),
    })
    .passthrough();

  const CreateJobBody = z.object({
    id: z.string().trim().min(2, "请输入页面路径 Slug（至少 2 个字符）").max(48),
    title: z.string().trim().min(1, "请输入岗位名称").max(60),
    code_prefix: z.string().trim().max(10).optional(),
    status: z.enum(["active", "draft", "archived"]).default("active"),
    department: z.string().trim().max(60).optional().default(""),
    location: z.string().trim().max(60).optional().default(""),
    employment_type: z.string().trim().max(24).optional().default("全职"),
    summary: z.string().trim().max(500).optional().default(""),
    jd_markdown: z.string().max(12000).optional(),
    requirements: z.string().max(12000).optional(),
    bonus_note: z.string().max(1000).optional(),
    host_name: z.string().trim().max(40).optional(),
    host_title: z.string().trim().max(120).optional(),
    brief_markdown: z.string().max(40000).optional(),
    brief_version: z.string().trim().max(32).optional(),
    scoring_prompt: z.string().max(8000).optional(),
    page_mode: z.enum(["template", "custom_html"]).default("template"),
    page_config: JobPageConfigSchema.optional(),
    custom_page_html: z.string().max(200000).optional().default(""),
    template_job_id: z.string().trim().max(48).optional().default("geo-ops"),
    generated_by_ai: z.boolean().optional().default(false),
  });

  const UpdateJobBody = z.object({
    title: z.string().trim().min(1).max(60).optional(),
    code_prefix: z.string().trim().max(10).optional(),
    status: z.enum(["active", "draft", "archived"]).optional(),
    department: z.string().trim().max(60).optional(),
    location: z.string().trim().max(60).optional(),
    employment_type: z.string().trim().max(24).optional(),
    summary: z.string().trim().max(500).optional(),
    jd_markdown: z.string().max(12000).optional(),
    requirements: z.string().max(12000).optional(),
    bonus_note: z.string().max(1000).optional(),
    host_name: z.string().trim().max(40).optional(),
    host_title: z.string().trim().max(120).optional(),
    brief_markdown: z.string().max(40000).optional(),
    brief_version: z.string().trim().max(32).optional(),
    scoring_prompt: z.string().max(8000).optional(),
    rubric_config: z.record(z.string(), z.unknown()).nullable().optional(),
    page_mode: z.enum(["template", "custom_html"]).optional(),
    page_config: JobPageConfigSchema.optional(),
    custom_page_html: z.string().max(200000).optional(),
  });

  const AiGenerateJobBody = z.object({
    title: z.string().trim().min(1, "请输入新岗位名称").max(60),
    slug: z.string().trim().max(48).optional(),
    code_prefix: z.string().trim().max(10).optional(),
    department: z.string().trim().max(60).optional(),
    location: z.string().trim().max(60).optional(),
    employment_type: z.string().trim().max(24).optional(),
    host_name: z.string().trim().max(40).optional(),
    host_title: z.string().trim().max(120).optional(),
    description: z.string().trim().min(8, "请填写至少 8 字的新岗位说明或 JD 要点").max(8000),
    template_job_id: z.string().trim().max(48).optional().default("geo-ops"),
    auto_create: z.boolean().optional().default(false),
    status: z.enum(["active", "draft"]).optional().default("active"),
  });

  const loadBaseIndexHtml = async (): Promise<string> => {
    const live = await getActiveWebFile(db, "index.html").catch(() => null);
    if (live) return Buffer.from(live.body).toString("utf8");
    return fs.readFile(path.join(WEB_DIR, "index.html"), "utf8");
  };

  const ensureUniqueJobSlug = async (candidate: string): Promise<string> => {
    const base = isValidJobSlug(candidate) ? candidate.toLowerCase() : suggestSlugFromTitle(candidate);
    let slug = base;
    for (let i = 2; i <= 30; i++) {
      const exists = await db.query("SELECT 1 FROM jobs WHERE id = $1", [slug]);
      if (!exists.rowCount) return slug;
      slug = `${base.slice(0, 42)}-${i}`;
    }
    return `${base.slice(0, 38)}-${Date.now().toString(36).slice(-4)}`;
  };

  app.get("/jobs", async (c) => {
    const items = await listJobsWithStats(db);
    return c.json({
      items: items.map((j) => ({
        ...j,
        public_url: `${config.publicBaseUrl}/${j.id}`,
        brief_url: `${config.publicBaseUrl}/i/${j.id}/brief.md`,
      })),
      can_edit: c.get("user").role === "super_admin",
      public_base_url: config.publicBaseUrl,
    });
  });

  app.get("/jobs/:id", async (c) => {
    const id = c.req.param("id").trim().toLowerCase();
    const job = await getJobById(db, id);
    if (!job) return apiError(c, 404, "NOT_FOUND", "招聘岗位不存在");
    const effectiveBrief = await resolveJobBrief(db, deps.brief, job, config.publicBaseUrl);
    const effectivePageConfig = mergePageConfigWithDefaults(job.page_config, job);
    const sampleCode = `${(job.code_prefix || "GEO").toUpperCase()}-8K2M9A`;
    return c.json({
      job: {
        ...job,
        public_url: `${config.publicBaseUrl}/${job.id}`,
        brief_url: `${config.publicBaseUrl}/i/${job.id}/brief.md`,
      },
      effective_page_config: effectivePageConfig,
      effective_brief_markdown: effectiveBrief.document,
      effective_brief_version: effectiveBrief.version,
      effective_jd_markdown: job.jd_markdown?.trim() || (job.id === "geo-ops" ? DEFAULT_GEO_OPS_JD : ""),
      effective_requirements: job.requirements?.trim() || (job.id === "geo-ops" ? DEFAULT_GEO_OPS_REQUIREMENTS : ""),
      effective_bonus_note: job.bonus_note?.trim() || effectivePageConfig.bonus_text,
      sample_short_prompt: shortPrompt(
        config.publicBaseUrl,
        sampleCode,
        { name: "林晓", phone: "13800138000" },
        { id: job.id, title: job.title, hostName: job.host_name },
      ),
      can_edit: c.get("user").role === "super_admin",
    });
  });

  app.post("/jobs/ai-generate", requireSuperAdmin(), async (c) => {
    const parsed = AiGenerateJobBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "AI 生成岗位参数不正确");
    }
    const d = parsed.data;
    if (d.slug && !isValidJobSlug(d.slug)) {
      return apiError(c, 422, "VALIDATION_FAILED", "页面路径 Slug 仅支持小写字母、数字和短横线，且不能使用系统保留路径");
    }

    const sourceJob = await getJobById(db, d.template_job_id || "geo-ops").catch(() => null);
    const sourceBrief = await resolveJobBrief(db, deps.brief, sourceJob, config.publicBaseUrl);

    const aiRes = await generateJobWithAi(
      db,
      config,
      {
        title: d.title,
        slug: d.slug,
        code_prefix: d.code_prefix,
        department: d.department,
        location: d.location,
        employment_type: d.employment_type,
        host_name: d.host_name,
        host_title: d.host_title,
        description: d.description,
        source_job: sourceJob,
      },
      sourceBrief.document,
      deps.fetchFn,
    );

    if (!d.slug) {
      const uniqueSlug = await ensureUniqueJobSlug(aiRes.draft.id);
      if (uniqueSlug !== aiRes.draft.id) {
        aiRes.draft.brief_markdown = aiRes.draft.brief_markdown.replaceAll(`/${aiRes.draft.id}`, `/${uniqueSlug}`);
        aiRes.draft.id = uniqueSlug;
        aiRes.draft.page_config.role_kicker = `THE ROLE · ${uniqueSlug.toUpperCase().replace(/-/g, " ")}`;
      }
    }

    let createdJob = null;
    if (d.auto_create) {
      const finalSlug = d.slug ? d.slug.trim().toLowerCase() : aiRes.draft.id;
      const exists = await db.query("SELECT 1 FROM jobs WHERE id = $1", [finalSlug]);
      if (exists.rowCount) {
        return apiError(c, 409, "CONFLICT", `页面路径 /${finalSlug} 已被占用，请更换其他路径 Slug`);
      }
      const actor = c.get("user").name;
      const draft = aiRes.draft;
      const { rows } = await db.query(
        `INSERT INTO jobs
           (id, title, code_prefix, status, is_default, department, location, employment_type,
            summary, jd_markdown, requirements, bonus_note, host_name, host_title,
            brief_markdown, brief_version, scoring_prompt, page_mode, page_config,
            custom_page_html, generated_by_ai, updated_by, updated_at)
         VALUES
           ($1, $2, $3, $4, false, $5, $6, $7,
            $8, $9, $10, $11, $12, $13,
            $14, $15, $16, 'template', $17::jsonb,
            '', true, $18, now())
         RETURNING *`,
        [
          finalSlug,
          draft.title,
          draft.code_prefix,
          d.status,
          draft.department,
          draft.location,
          draft.employment_type,
          draft.summary,
          draft.jd_markdown,
          draft.requirements,
          draft.bonus_note,
          draft.host_name,
          draft.host_title,
          draft.brief_markdown,
          draft.brief_version,
          draft.scoring_prompt,
          JSON.stringify(draft.page_config),
          actor,
        ],
      );
      createdJob = rows[0] ?? null;
      await audit(actor, "job_create", `job:${finalSlug}`, {
        title: draft.title,
        mode: "ai",
        method: aiRes.method,
        model: aiRes.model,
        status: d.status,
      });
    }

    return c.json(
      {
        ...aiRes,
        created_job: createdJob
          ? {
              ...createdJob,
              public_url: `${config.publicBaseUrl}/${createdJob.id}`,
              brief_url: `${config.publicBaseUrl}/i/${createdJob.id}/brief.md`,
            }
          : null,
      },
      createdJob ? 201 : 200,
    );
  });

  app.post("/jobs", requireSuperAdmin(), async (c) => {
    const parsed = CreateJobBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "岗位参数不正确");
    }
    const d = parsed.data;
    const slug = d.id.trim().toLowerCase();
    if (!isValidJobSlug(slug)) {
      return apiError(c, 422, "VALIDATION_FAILED", "页面路径 Slug 仅支持小写字母、数字和短横线（2-48 位），且不能使用系统保留路径");
    }
    const exists = await db.query("SELECT 1 FROM jobs WHERE id = $1", [slug]);
    if (exists.rowCount) {
      return apiError(c, 409, "CONFLICT", `页面路径 /${slug} 已存在，请更换其他路径 Slug`);
    }

    const templateJob = await getJobById(db, d.template_job_id || "geo-ops").catch(() => null);
    const templateBrief = await resolveJobBrief(db, deps.brief, templateJob, config.publicBaseUrl);
    const codePrefix = normalizeCodePrefix(d.code_prefix, slug);
    const hostName = d.host_name?.trim() || templateJob?.host_name || "招聘负责人";
    const hostTitle = d.host_title?.trim() || templateJob?.host_title || "JobAI 招聘团队负责人";
    const briefVersion = d.brief_version?.trim() || `${new Date().toISOString().slice(0, 10)}.1`;

    const pageConfig: JobPageConfig =
      d.page_config && Object.keys(d.page_config).length > 0
        ? (d.page_config as JobPageConfig)
        : adaptPageConfigFromTemplate(templateJob?.page_config ?? DEFAULT_GEO_OPS_PAGE_CONFIG, {
            sourceTitle: templateJob?.title || "GEO 运营",
            sourceHost: templateJob?.host_name || "招聘负责人",
            targetSlug: slug,
            targetTitle: d.title,
            targetHost: hostName,
            targetSummary: d.summary,
          });

    const briefMarkdown =
      d.brief_markdown !== undefined && d.brief_markdown.trim()
        ? d.brief_markdown
        : adaptBriefFromTemplate(templateBrief.document, {
            sourceSlug: templateJob?.id || "geo-ops",
            sourceTitle: templateJob?.title || "GEO 运营",
            sourcePrefix: templateJob?.code_prefix || "GEO",
            sourceHost: templateJob?.host_name || "招聘负责人",
            targetSlug: slug,
            targetTitle: d.title,
            targetPrefix: codePrefix,
            targetHost: hostName,
            targetHostTitle: hostTitle,
            targetSummary: d.summary,
            version: briefVersion,
          });

    const jdMarkdown =
      d.jd_markdown !== undefined
        ? d.jd_markdown
        : (pageConfig.responsibilities || DEFAULT_GEO_OPS_PAGE_CONFIG.responsibilities)
            .map((r, i) => `${i + 1}. **${r.title}**：${r.desc}`)
            .join("\n");

    const requirements =
      d.requirements !== undefined
        ? d.requirements
        : (pageConfig.qualifications || DEFAULT_GEO_OPS_PAGE_CONFIG.qualifications)
            .map((q, i) => `${i + 1}. **${q.title}**：${q.desc}`)
            .join("\n");

    const bonusNote = d.bonus_note !== undefined ? d.bonus_note : pageConfig.bonus_text || templateJob?.bonus_note || "";
    const scoringPrompt =
      d.scoring_prompt !== undefined
        ? d.scoring_prompt
        : templateJob?.scoring_prompt ||
          `评估「${d.title}」候选人时，重点考察：1) 与岗位职责直接相关的真实代表项目和量化结果；2) 将 AI 融入日常工作形成可复用流程的能力；3) 主动复盘与交付兜底意识。`;

    const actor = c.get("user").name;
    const { rows } = await db.query(
      `INSERT INTO jobs
         (id, title, code_prefix, status, is_default, department, location, employment_type,
          summary, jd_markdown, requirements, bonus_note, host_name, host_title,
          brief_markdown, brief_version, scoring_prompt, page_mode, page_config,
          custom_page_html, generated_by_ai, updated_by, updated_at)
       VALUES
         ($1, $2, $3, $4, false, $5, $6, $7,
          $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17, $18::jsonb,
          $19, $20, $21, now())
       RETURNING *`,
      [
        slug,
        d.title,
        codePrefix,
        d.status,
        d.department || templateJob?.department || "",
        d.location || templateJob?.location || "",
        d.employment_type || templateJob?.employment_type || "全职",
        d.summary || "",
        jdMarkdown,
        requirements,
        bonusNote,
        hostName,
        hostTitle,
        briefMarkdown,
        briefVersion,
        scoringPrompt,
        d.page_mode,
        JSON.stringify(pageConfig),
        d.custom_page_html || "",
        d.generated_by_ai,
        actor,
      ],
    );
    const created = rows[0]!;
    await audit(actor, "job_create", `job:${slug}`, {
      title: d.title,
      template_job_id: d.template_job_id,
      generated_by_ai: d.generated_by_ai,
      status: d.status,
    });
    return c.json(
      {
        job: {
          ...created,
          public_url: `${config.publicBaseUrl}/${created.id}`,
          brief_url: `${config.publicBaseUrl}/i/${created.id}/brief.md`,
        },
      },
      201,
    );
  });

  app.patch("/jobs/:id", requireSuperAdmin(), async (c) => {
    const id = c.req.param("id").trim().toLowerCase();
    const existing = await getJobById(db, id);
    if (!existing) return apiError(c, 404, "NOT_FOUND", "招聘岗位不存在");

    const parsed = UpdateJobBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "岗位更新参数不正确");
    }
    const d = parsed.data;

    if (existing.is_default && d.status && d.status !== "active") {
      const otherActive = await db.query("SELECT 1 FROM jobs WHERE id <> $1 AND status = 'active' LIMIT 1", [id]);
      if (!otherActive.rowCount) {
        return apiError(c, 400, "BAD_REQUEST", "至少需要保留一个处于「招聘中」状态的岗位");
      }
    }

    const nextPrefix = d.code_prefix !== undefined ? normalizeCodePrefix(d.code_prefix, id) : existing.code_prefix;
    const nextBriefMd = d.brief_markdown !== undefined ? d.brief_markdown : existing.brief_markdown;
    const detectedVer = nextBriefMd ? /^version:\s*(.+)$/m.exec(nextBriefMd)?.[1]?.trim() : undefined;
    const nextBriefVersion = d.brief_version !== undefined ? d.brief_version : detectedVer || existing.brief_version;
    const actor = c.get("user").name;

    const { rows } = await db.query(
      `UPDATE jobs
       SET title = $2,
           code_prefix = $3,
           status = $4,
           department = $5,
           location = $6,
           employment_type = $7,
           summary = $8,
           jd_markdown = $9,
           requirements = $10,
           bonus_note = $11,
           host_name = $12,
           host_title = $13,
           brief_markdown = $14,
           brief_version = $15,
           scoring_prompt = $16,
           page_mode = $17,
           page_config = $18::jsonb,
           custom_page_html = $19,
           rubric_config = $21::jsonb,
           updated_by = $20,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        d.title ?? existing.title,
        nextPrefix,
        d.status ?? existing.status,
        d.department ?? existing.department,
        d.location ?? existing.location,
        d.employment_type ?? existing.employment_type,
        d.summary ?? existing.summary,
        d.jd_markdown ?? existing.jd_markdown,
        d.requirements ?? existing.requirements,
        d.bonus_note ?? existing.bonus_note,
        d.host_name ?? existing.host_name,
        d.host_title ?? existing.host_title,
        nextBriefMd,
        nextBriefVersion,
        d.scoring_prompt ?? existing.scoring_prompt,
        d.page_mode ?? existing.page_mode,
        JSON.stringify(d.page_config !== undefined ? d.page_config : existing.page_config),
        d.custom_page_html ?? existing.custom_page_html,
        actor,
        d.rubric_config !== undefined ? (d.rubric_config ? JSON.stringify(d.rubric_config) : null) : (existing.rubric_config ? JSON.stringify(existing.rubric_config) : null),
      ],
    );

    const updated = rows[0]!;
    await audit(actor, "job_update", `job:${id}`, {
      fields: Object.keys(d),
      status: updated.status,
      page_mode: updated.page_mode,
    });
    return c.json({
      job: {
        ...updated,
        public_url: `${config.publicBaseUrl}/${updated.id}`,
        brief_url: `${config.publicBaseUrl}/i/${updated.id}/brief.md`,
      },
    });
  });

  const ExportHtmlBody = z
    .object({
      title: z.string().trim().min(1).max(60).optional(),
      code_prefix: z.string().trim().max(10).optional(),
      host_name: z.string().trim().max(40).optional(),
      host_title: z.string().trim().max(120).optional(),
      summary: z.string().trim().max(500).optional(),
      bonus_note: z.string().max(1000).optional(),
      page_config: JobPageConfigSchema.optional(),
    })
    .optional();

  app.post("/jobs/:id/export-html", async (c) => {
    const id = c.req.param("id").trim().toLowerCase();
    const job = await getJobById(db, id);
    if (!job) return apiError(c, 404, "NOT_FOUND", "招聘岗位不存在");
    const rawBody = await c.req.json().catch(() => undefined);
    const parsed = ExportHtmlBody.safeParse(rawBody);
    const overrides = parsed.success && parsed.data ? parsed.data : {};
    const mergedJob = {
      ...job,
      title: overrides.title || job.title,
      code_prefix: overrides.code_prefix ? normalizeCodePrefix(overrides.code_prefix, id) : job.code_prefix,
      host_name: overrides.host_name ?? job.host_name,
      host_title: overrides.host_title ?? job.host_title,
      summary: overrides.summary ?? job.summary,
      bonus_note: overrides.bonus_note ?? job.bonus_note,
      page_config: (overrides.page_config ?? job.page_config) as JobPageConfig,
    };
    const baseHtml = await loadBaseIndexHtml();
    const html = renderTemplateHtmlForJob(baseHtml, mergedJob, config.publicBaseUrl);
    return c.json({ html });
  });

  app.delete("/jobs/:id", requireSuperAdmin(), async (c) => {
    const id = c.req.param("id").trim().toLowerCase();
    const existing = await getJobById(db, id);
    if (!existing) return apiError(c, 404, "NOT_FOUND", "招聘岗位不存在");
    if (existing.is_default || id === "geo-ops") {
      return apiError(c, 400, "BAD_REQUEST", "默认核心岗位不可删除，可在岗位设置中修改内容或切换状态");
    }
    const used = await db.query<{ c: number }>("SELECT count(*)::int AS c FROM sessions WHERE job_id = $1", [id]);
    if ((used.rows[0]?.c ?? 0) > 0) {
      return apiError(
        c,
        409,
        "CONFLICT",
        `该岗位已有 ${used.rows[0]!.c} 条候选人记录，为保护招聘数据不可删除，建议将状态切换为「已归档」`,
      );
    }
    await db.query("DELETE FROM jobs WHERE id = $1", [id]);
    await audit(c.get("user").name, "job_delete", `job:${id}`, { title: existing.title });
    return c.json({ ok: true });
  });

  // ---------- AI Token 与多模型智能切换管理（仅超级管理员） ----------

  app.get("/ai-tokens", async (c) => {
    const [tokensRes, logsRes, routing, statRes] = await Promise.all([
      db.query<AiTokenRow>("SELECT * FROM ai_tokens ORDER BY priority ASC, id ASC"),
      db.query(
        `SELECT id, token_id, token_name, provider, model, scene, status, is_fallback, attempt_index, latency_ms, error, target_ref, created_at
         FROM ai_call_logs
         ORDER BY id DESC
         LIMIT 40`,
      ),
      getAiRoutingConfig(db),
      db.query<{
        calls_24h: number;
        ok_24h: number;
        failovers_24h: number;
        avg_latency_ms: number | null;
      }>(
        `SELECT
           count(*)::int AS calls_24h,
           count(*) FILTER (WHERE status = 'ok')::int AS ok_24h,
           count(*) FILTER (WHERE status = 'ok' AND is_fallback = true)::int AS failovers_24h,
           round(avg(latency_ms) FILTER (WHERE status = 'ok'))::int AS avg_latency_ms
         FROM ai_call_logs
         WHERE created_at >= now() - interval '24 hours' AND scene <> 'test'`,
      ),
    ]);

    const items = tokensRes.rows.map((r) => sanitizeTokenRow(r));
    const envFallback = {
      scorer: config.SCORER,
      model:
        config.SCORER === "deepseek"
          ? config.DEEPSEEK_MODEL
          : config.SCORER === "claude"
            ? config.SCORING_MODEL
            : "mock",
      configured:
        config.SCORER === "deepseek"
          ? Boolean(config.DEEPSEEK_API_KEY)
          : config.SCORER === "claude",
    };
    return c.json({
      items,
      routing,
      env_fallback: envFallback,
      logs: logsRes.rows,
      stats: {
        total_tokens: items.length,
        enabled_tokens: items.filter((t) => t.enabled).length,
        cooling_tokens: items.filter((t) => t.enabled && t.in_cooldown).length,
        ...(statRes.rows[0] ?? { calls_24h: 0, ok_24h: 0, failovers_24h: 0, avg_latency_ms: null }),
      },
    });
  });

  app.post("/ai-tokens", async (c) => {
    const parsed = CreateAiTokenBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "Token 参数不正确");
    }
    const d = parsed.data;
    const actor = c.get("user").name;
    const baseUrl = normalizeApiBaseUrl(d.base_url);
    const encKey = encrypt(d.api_key, config.CONTACT_ENC_KEY);
    const mask = maskApiKey(d.api_key);
    const uniqueScenes = [...new Set(d.scenes)];

    const { rows } = await db.query<AiTokenRow>(
      `INSERT INTO ai_tokens
         (name, provider, base_url, api_key_enc, api_key_mask, model, thinking_enabled, reasoning_effort,
          scenes, priority, enabled, timeout_seconds, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10, $11, $12, $13)
       RETURNING *`,
      [
        d.name,
        d.provider,
        baseUrl,
        encKey,
        mask,
        d.model,
        d.thinking_enabled,
        d.reasoning_effort,
        uniqueScenes,
        d.priority,
        d.enabled,
        d.timeout_seconds,
        actor,
      ],
    );
    const token = sanitizeTokenRow(rows[0]!);
    await audit(actor, "ai_token_create", `ai_token:${token.id}`, {
      name: token.name,
      provider: token.provider,
      model: token.model,
      priority: token.priority,
      scenes: token.scenes,
    });
    return c.json({ token }, 201);
  });

  app.patch("/ai-tokens/routing", async (c) => {
    const parsed = UpdateAiRoutingBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "智能切换配置不正确");
    }
    const actor = c.get("user").name;
    const routing = await updateAiRoutingConfig(db, parsed.data, actor);
    await audit(actor, "ai_routing_update", "system:ai_routing", routing);
    return c.json({ routing });
  });

  app.post("/ai-tokens/reorder", async (c) => {
    const parsed = ReorderAiTokensBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", "优先级排序参数不正确");
    }
    await withTx(db, async (tx) => {
      for (const item of parsed.data.items) {
        await tx.query("UPDATE ai_tokens SET priority = $2, updated_at = now() WHERE id = $1", [item.id, item.priority]);
      }
    });
    await audit(c.get("user").name, "ai_token_reorder", "system:ai_tokens", { count: parsed.data.items.length });
    return c.json({ ok: true });
  });

  app.patch("/ai-tokens/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "AI Token 不存在");
    const parsed = PatchAiTokenBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "更新参数不正确");
    }
    const d = parsed.data;
    const updateKey = typeof d.api_key === "string" && d.api_key.trim().length > 0;
    if (updateKey && d.api_key!.trim().length < 4) {
      return apiError(c, 422, "VALIDATION_FAILED", "API Key 至少 4 个字符");
    }
    const uniqueScenes = d.scenes ? [...new Set(d.scenes)] : null;
    const resetCooldown = Boolean(d.reset_cooldown || updateKey);

    const { rows } = await db.query<AiTokenRow>(
      `UPDATE ai_tokens
       SET name = COALESCE($2, name),
           provider = COALESCE($3, provider),
           base_url = COALESCE($4, base_url),
           api_key_enc = CASE WHEN $5::boolean THEN $6 ELSE api_key_enc END,
           api_key_mask = CASE WHEN $5::boolean THEN $7 ELSE api_key_mask END,
           model = COALESCE($8, model),
           thinking_enabled = COALESCE($9, thinking_enabled),
           reasoning_effort = COALESCE($10, reasoning_effort),
           scenes = COALESCE($11::text[], scenes),
           priority = COALESCE($12, priority),
           enabled = COALESCE($13, enabled),
           timeout_seconds = COALESCE($14, timeout_seconds),
           cooldown_until = CASE WHEN $15::boolean THEN NULL ELSE cooldown_until END,
           consecutive_failures = CASE WHEN $15::boolean THEN 0 ELSE consecutive_failures END,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        d.name ?? null,
        d.provider ?? null,
        d.base_url ? normalizeApiBaseUrl(d.base_url) : null,
        updateKey,
        updateKey ? encrypt(d.api_key!.trim(), config.CONTACT_ENC_KEY) : null,
        updateKey ? maskApiKey(d.api_key!.trim()) : null,
        d.model ?? null,
        d.thinking_enabled ?? null,
        d.reasoning_effort ?? null,
        uniqueScenes,
        d.priority ?? null,
        d.enabled ?? null,
        d.timeout_seconds ?? null,
        resetCooldown,
      ],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "AI Token 不存在");
    const token = sanitizeTokenRow(rows[0]);
    await audit(c.get("user").name, "ai_token_update", `ai_token:${id}`, {
      name: token.name,
      model: token.model,
      enabled: token.enabled,
      priority: token.priority,
      key_rotated: updateKey,
      reset_cooldown: resetCooldown,
    });
    return c.json({ token });
  });

  app.delete("/ai-tokens/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "AI Token 不存在");
    const { rows } = await db.query<{ name: string; model: string }>(
      "DELETE FROM ai_tokens WHERE id = $1 RETURNING name, model",
      [id],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "AI Token 不存在");
    await audit(c.get("user").name, "ai_token_delete", `ai_token:${id}`, rows[0]);
    return c.json({ ok: true });
  });

  app.post("/ai-tokens/:id/test", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "AI Token 不存在");
    try {
      const result = await testAiToken(db, config, id, deps.fetchFn);
      return c.json(result);
    } catch (err) {
      return apiError(c, 404, "NOT_FOUND", err instanceof Error ? err.message : "测试失败");
    }
  });

  app.get("/stats", async (c) => {
    const rawJob = c.req.query("job")?.trim();
    const jobFilter = rawJob && rawJob !== "all" ? rawJob : null;

    const [summaryRes, statusRes, rejectStageRes, trendRes, agentRes, trackRes, bucketRes, jobsRes, settings] = await Promise.all([
      db.query(
        `SELECT
           (SELECT count(*) FROM submissions sub JOIN sessions s ON s.id = sub.session_id WHERE ($1::text IS NULL OR s.job_id = $1) AND sub.received_at > now() - interval '7 days')::int AS week_submitted,
           (SELECT count(*) FROM submissions sub JOIN sessions s ON s.id = sub.session_id WHERE ($1::text IS NULL OR s.job_id = $1) AND sub.received_at <= now() - interval '7 days' AND sub.received_at > now() - interval '14 days')::int AS prev_week_submitted,
           (SELECT count(*) FROM submissions sub JOIN sessions s ON s.id = sub.session_id WHERE ($1::text IS NULL OR s.job_id = $1))::int AS total_submitted,
           (SELECT count(*) FROM sessions s WHERE ($1::text IS NULL OR s.job_id = $1) AND (s.source = 'resume_upload' OR EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = s.id)))::int AS total_candidates,
           (SELECT count(*)
              FROM sessions s
              LEFT JOIN submissions sub ON sub.session_id = s.id
              LEFT JOIN reviews r ON r.session_id = s.id
             WHERE ($1::text IS NULL OR s.job_id = $1)
               AND (s.source = 'resume_upload' OR sub.session_id IS NOT NULL)
               AND (${EFFECTIVE_STAGE_SQL}) = 'pending_agent')::int AS resume_pending_count,
           (SELECT round(avg(sc.total))::int FROM scores sc JOIN sessions s ON s.id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1)) AS avg_total,
           (SELECT round(avg(sc.ai_points)::numeric, 1)::float FROM scores sc JOIN sessions s ON s.id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1)) AS avg_ai,
           (SELECT round(avg(sc.ops_points)::numeric, 1)::float FROM scores sc JOIN sessions s ON s.id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1)) AS avg_ops,
           (SELECT round(avg(sc.thinking_points)::numeric, 1)::float FROM scores sc JOIN sessions s ON s.id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1)) AS avg_thinking,
           (SELECT count(*) FROM scores sc JOIN sessions s ON s.id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1) AND sc.recommendation = '优先约面')::int AS priority,
           (SELECT count(*) FROM scores sc JOIN sessions s ON s.id = sc.session_id LEFT JOIN reviews r ON r.session_id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1) AND sc.needs_review = true AND r.manual_review_cleared_at IS NULL)::int AS needs_review_count,
           (SELECT count(*) FROM scores sc JOIN sessions s ON s.id = sc.session_id WHERE ($1::text IS NULL OR s.job_id = $1))::int AS scored_count,
           (SELECT count(*)
              FROM sessions s
              LEFT JOIN submissions sub ON sub.session_id = s.id
              LEFT JOIN reviews r ON r.session_id = s.id
             WHERE ($1::text IS NULL OR s.job_id = $1)
               AND (s.source = 'resume_upload' OR sub.session_id IS NOT NULL)
               AND (${EFFECTIVE_STAGE_SQL}) = 'agent_done')::int AS pending,
           (SELECT count(*) FROM sessions s WHERE ($1::text IS NULL OR s.job_id = $1) AND s.status <> 'pending_claim')::int AS issued,
           (SELECT count(*) FROM sessions s WHERE ($1::text IS NULL OR s.job_id = $1) AND s.started_at IS NOT NULL)::int AS started,
           (SELECT count(*) FROM sessions s WHERE ($1::text IS NULL OR s.job_id = $1) AND (s.source = 'resume_upload' OR EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = s.id)) AND EXISTS (SELECT 1 FROM candidate_attachments ca WHERE ca.session_id = s.id))::int AS resume_attached_count,
           (SELECT round(avg(s.resume_score))::int FROM sessions s WHERE ($1::text IS NULL OR s.job_id = $1) AND s.resume_score IS NOT NULL) AS avg_resume_score,
           (SELECT count(*) FROM submissions sub JOIN sessions s ON s.id = sub.session_id WHERE ($1::text IS NULL OR s.job_id = $1) AND s.source = 'self_claim')::int AS open_submitted_count,
           (SELECT count(*) FROM submissions sub JOIN sessions s ON s.id = sub.session_id WHERE ($1::text IS NULL OR s.job_id = $1) AND s.source = 'self_claim' AND EXISTS (SELECT 1 FROM candidate_attachments ca WHERE ca.session_id = s.id))::int AS open_resume_attached_count`,
        [jobFilter],
      ),
      db.query<{ status: FunnelStatus; count: number }>(
        `SELECT (${EFFECTIVE_STAGE_SQL}) AS status, count(*)::int AS count
         FROM sessions s
         LEFT JOIN submissions sub ON sub.session_id = s.id
         LEFT JOIN reviews r ON r.session_id = s.id
         WHERE ($1::text IS NULL OR s.job_id = $1)
           AND (s.source = 'resume_upload' OR sub.session_id IS NOT NULL)
         GROUP BY 1`,
        [jobFilter],
      ),
      db.query<{ rejected_stage: RejectStage; count: number }>(
        `SELECT COALESCE(r.rejected_stage, CASE WHEN sub.session_id IS NULL THEN 'resume' ELSE 'agent_done' END) AS rejected_stage,
                count(*)::int AS count
         FROM sessions s
         LEFT JOIN submissions sub ON sub.session_id = s.id
         JOIN reviews r ON r.session_id = s.id
         WHERE ($1::text IS NULL OR s.job_id = $1)
           AND (s.source = 'resume_upload' OR sub.session_id IS NOT NULL)
           AND r.status = 'rejected'
         GROUP BY 1`,
        [jobFilter],
      ),
      db.query<{ date: string; issued: number; submitted: number; priority: number; avg_total: number | null }>(
        `WITH days AS (
           SELECT generate_series(
             (timezone('Asia/Shanghai', now()))::date - interval '13 days',
             (timezone('Asia/Shanghai', now()))::date,
             interval '1 day'
           )::date AS d
         ),
         iss AS (
           SELECT (timezone('Asia/Shanghai', issued_at))::date AS d, count(*)::int AS c
           FROM sessions
           WHERE ($1::text IS NULL OR job_id = $1)
             AND status <> 'pending_claim' AND issued_at >= now() - interval '15 days'
           GROUP BY 1
         ),
         sub_day AS (
           SELECT (timezone('Asia/Shanghai', sub.received_at))::date AS d,
                  count(*)::int AS submitted,
                  count(*) FILTER (WHERE sc.recommendation = '优先约面')::int AS priority,
                  round(avg(sc.total))::int AS avg_total
           FROM submissions sub
           JOIN sessions s ON s.id = sub.session_id
           LEFT JOIN scores sc ON sc.session_id = sub.session_id
           WHERE ($1::text IS NULL OR s.job_id = $1)
             AND sub.received_at >= now() - interval '15 days'
           GROUP BY 1
         )
         SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
                COALESCE(iss.c, 0)::int AS issued,
                COALESCE(sub_day.submitted, 0)::int AS submitted,
                COALESCE(sub_day.priority, 0)::int AS priority,
                sub_day.avg_total
         FROM days
         LEFT JOIN iss ON iss.d = days.d
         LEFT JOIN sub_day ON sub_day.d = days.d
         ORDER BY days.d ASC`,
        [jobFilter],
      ),
      db.query<{ agent: string; count: number; avg_total: number | null; priority_count: number }>(
        `SELECT COALESCE(NULLIF(trim(sub.raw->'client'->>'product'), ''), NULLIF(trim(s.client_product), ''), '未知 Agent') AS agent,
                count(*)::int AS count,
                round(avg(sc.total))::int AS avg_total,
                count(*) FILTER (WHERE sc.recommendation = '优先约面')::int AS priority_count
         FROM sessions s
         JOIN submissions sub ON sub.session_id = s.id
         LEFT JOIN scores sc ON sc.session_id = s.id
         WHERE ($1::text IS NULL OR s.job_id = $1)
         GROUP BY 1
         ORDER BY count DESC, avg_total DESC NULLS LAST`,
        [jobFilter],
      ),
      db.query<{ track: string; count: number; avg_total: number | null }>(
        `SELECT COALESCE(sc.llm_output->>'ops_track_confirmed', sub.raw->>'ops_track', 'unknown') AS track,
                count(*)::int AS count,
                round(avg(sc.total))::int AS avg_total
         FROM submissions sub
         JOIN sessions s ON s.id = sub.session_id
         LEFT JOIN scores sc ON sc.session_id = sub.session_id
         WHERE ($1::text IS NULL OR s.job_id = $1)
         GROUP BY 1
         ORDER BY count DESC`,
        [jobFilter],
      ),
      db.query<{ bucket: string; count: number; advanced: number; rejected: number; pending: number }>(
        `SELECT CASE
                  WHEN sc.total >= 90 THEN '90-100'
                  WHEN sc.total >= 80 THEN '80-89'
                  WHEN sc.total >= 70 THEN '70-79'
                  WHEN sc.total >= 60 THEN '60-69'
                  ELSE '<60'
                END AS bucket,
                count(*)::int AS count,
                count(*) FILTER (WHERE (${EFFECTIVE_STAGE_SQL}) IN ('first_pending', 'first_done', 'second_round', 'hired'))::int AS advanced,
                count(*) FILTER (WHERE (${EFFECTIVE_STAGE_SQL}) = 'rejected')::int AS rejected,
                count(*) FILTER (WHERE (${EFFECTIVE_STAGE_SQL}) = 'agent_done')::int AS pending
         FROM scores sc
         JOIN sessions s ON s.id = sc.session_id
         LEFT JOIN submissions sub ON sub.session_id = s.id
         LEFT JOIN reviews r ON r.session_id = s.id
         WHERE ($1::text IS NULL OR s.job_id = $1)
         GROUP BY 1`,
        [jobFilter],
      ),
      db.query<{ id: string; title: string; status: string; is_default: boolean; code_prefix: string }>(
        "SELECT id, title, status, is_default, code_prefix FROM jobs ORDER BY is_default DESC, created_at ASC",
      ),
      getSystemSettings(db),
    ]);

    const status_counts: Record<FunnelStatus, number> = {
      pending_agent: 0,
      agent_done: 0,
      first_pending: 0,
      first_done: 0,
      second_round: 0,
      hired: 0,
      rejected: 0,
    };
    for (const row of statusRes.rows) {
      if (row.status in status_counts) status_counts[row.status] = row.count;
    }

    const rejected_stage_counts: Record<RejectStage, number> = {
      resume: 0,
      agent_done: 0,
      first_pending: 0,
      first_done: 0,
      second_round: 0,
    };
    for (const row of rejectStageRes.rows) {
      if (row.rejected_stage in rejected_stage_counts) {
        rejected_stage_counts[row.rejected_stage] = row.count;
      }
    }

    const in_interview_count =
      status_counts.first_pending + status_counts.first_done + status_counts.second_round;

    const bucketOrder = ["90-100", "80-89", "70-79", "60-69", "<60"];
    const bucketMap = new Map(bucketRes.rows.map((r) => [r.bucket, r]));
    const score_buckets = bucketOrder.map((bucket) => ({ bucket, count: bucketMap.get(bucket)?.count ?? 0 }));
    const validity_by_bucket = bucketOrder.map((bucket) => {
      const r = bucketMap.get(bucket);
      return {
        bucket,
        count: r?.count ?? 0,
        advanced: r?.advanced ?? 0,
        rejected: r?.rejected ?? 0,
        pending: r?.pending ?? 0,
      };
    });

    return c.json({
      ...summaryRes.rows[0],
      interview_mode: settings.interview_mode,
      status_counts,
      rejected_stage_counts,
      in_interview_count,
      daily_trend: trendRes.rows,
      agent_distribution: agentRes.rows,
      track_distribution: trackRes.rows,
      score_buckets,
      validity_by_bucket,
      jobs: jobsRes.rows,
    });
  });

  app.get("/candidates", async (c) => {
    const rawJob = c.req.query("job")?.trim();
    const jobFilter = rawJob && rawJob !== "all" ? rawJob : null;
    const rawStatus = c.req.query("status")?.trim();
    const rawRejectedStage = c.req.query("rejected_stage")?.trim();
    const track = c.req.query("track");
    const agent = c.req.query("agent")?.trim();
    const recommendation = c.req.query("recommendation")?.trim();
    const coopOnly = c.req.query("coop") === "1" || c.req.query("coop") === "true";
    const sort = c.req.query("sort")?.trim() || "score_desc";
    const q = c.req.query("q")?.trim();

    const orderBy =
      sort === "newest"
        ? "COALESCE(s.submitted_at, s.issued_at) DESC NULLS LAST, s.id DESC"
        : sort === "composite_desc"
          ? "COALESCE(sc.composite_score, sc.total) DESC NULLS LAST, sc.total DESC NULLS LAST, COALESCE(s.submitted_at, s.issued_at) DESC"
          : sort === "ai_desc"
            ? "sc.ai_points DESC NULLS LAST, sc.total DESC NULLS LAST, COALESCE(s.submitted_at, s.issued_at) DESC"
            : sort === "ops_desc"
              ? "sc.ops_points DESC NULLS LAST, sc.total DESC NULLS LAST, COALESCE(s.submitted_at, s.issued_at) DESC"
              : "sc.total DESC NULLS FIRST, COALESCE(s.submitted_at, s.issued_at) DESC, s.id DESC";

    const statusFilter =
      !rawStatus || rawStatus === "all"
        ? null
        : rawStatus === "in_interview"
          ? "in_interview"
          : normalizeFunnelStatus(rawStatus);
    const rejectedStageFilter =
      rawRejectedStage && rawRejectedStage !== "all" ? normalizeRejectStage(rawRejectedStage) : null;

    const { rows } = await db.query(
      `SELECT s.id, s.code, s.job_id, COALESCE(j.title, s.job_id) AS job_title, s.name, s.contact_enc, s.education, s.school, s.work_years, s.age, s.source,
              s.resume_parse_status, s.resume_score, s.resume_analyzed_at,
              s.resume_analysis->>'match_level' AS resume_match_level,
              s.resume_parsed_data->'async_retry' AS resume_async_retry,
              s.claimed_at,
              s.status AS session_status, s.issued_at, s.started_at, s.submitted_at,
              (sub.session_id IS NOT NULL) AS has_submission,
              sub.channel,
              COALESCE(NULLIF(trim(sub.raw->'client'->>'product'), ''), NULLIF(trim(s.client_product), ''), '') AS client,
              COALESCE(NULLIF(trim(sub.raw->'client'->>'model'), ''), NULLIF(trim(s.client_model), ''), '') AS client_model,
              COALESCE(sc.llm_output->>'ops_track_confirmed', sub.raw->>'ops_track') AS track,
              sub.raw->'candidate'->>'education' AS raw_education,
              sub.raw->'context'->>'summary' AS context_summary,
              sc.total, sc.ai_points, sc.ops_points, sc.thinking_points, sc.base, sc.bonus, sc.recommendation,
              sc.scoring_version, sc.composite_score, sc.credibility_penalty, sc.confidence_level,
              sc.llm_output->>'domain_fit_tier' AS domain_fit_tier,
              sc.flags, ${EFFECTIVE_NEEDS_REVIEW_SQL} AS needs_review,
              COALESCE(sc.needs_review, false) AS raw_needs_review,
              (r.manual_review_cleared_at IS NOT NULL) AS manual_review_cleared,
              r.manual_review_cleared_at, r.manual_review_cleared_by,
              sc.signals->'bonus_tags' AS bonus_tags,
              (sc.signals->>'duration_minutes')::int AS duration_minutes,
              (sc.signals->>'skipped')::int AS skipped_count,
              sc.llm_output->>'summary' AS summary,
              (${EFFECTIVE_STAGE_SQL}) AS review_status,
              CASE WHEN r.status = 'rejected'
                   THEN COALESCE(r.rejected_stage, CASE WHEN sub.session_id IS NULL THEN 'resume' ELSE 'agent_done' END)
                   ELSE NULL
              END AS rejected_stage,
              r.reviewer, r.updated_at AS review_updated_at,
              (SELECT count(*) FROM interview_schedules isch WHERE isch.session_id = s.id)::int AS schedule_count,
              (SELECT isch.start_at
                 FROM interview_schedules isch
                WHERE isch.session_id = s.id AND isch.end_at >= now()
                ORDER BY isch.start_at ASC
                LIMIT 1) AS upcoming_schedule_at,
              CASE WHEN sub.session_id IS NOT NULL
                   THEN jsonb_array_length(COALESCE(sub.raw->'supplements'->'works', '[]'::jsonb))::int
                   ELSE 0
              END AS works_count,
              (SELECT count(*) FROM candidate_attachments ca WHERE ca.session_id = s.id)::int AS attachment_count,
              cr.share_token AS report_share_token,
              cr.status AS report_status,
              COALESCE(cr.view_count, 0)::int AS report_view_count,
              COALESCE(cr.coop_interest, false) AS coop_interest,
              COALESCE(cr.coop_tags, '{}'::text[]) AS coop_tags,
              (SELECT sn.status FROM sms_notifications sn WHERE sn.session_id = s.id ORDER BY sn.id DESC LIMIT 1) AS sms_status,
              COALESCE(
                (SELECT jsonb_agg(
                   jsonb_build_object('id', ca.id, 'filename', ca.filename, 'mime_type', ca.mime_type, 'size_bytes', ca.size_bytes, 'source', ca.source)
                   ORDER BY ca.created_at DESC, ca.id DESC
                 )
                 FROM candidate_attachments ca WHERE ca.session_id = s.id),
                '[]'::jsonb
              ) AS attachments
       FROM sessions s
       LEFT JOIN jobs j ON j.id = s.job_id
       LEFT JOIN submissions sub ON sub.session_id = s.id
       LEFT JOIN scores sc ON sc.session_id = s.id
       LEFT JOIN reviews r ON r.session_id = s.id
       LEFT JOIN candidate_reports cr ON cr.session_id = s.id
       WHERE (sub.session_id IS NOT NULL OR s.source = 'resume_upload')
         AND ($5::text IS NULL OR s.job_id = $5)
         AND ($1::text IS NULL
              OR ($1 = 'in_interview' AND (${EFFECTIVE_STAGE_SQL}) IN ('first_pending', 'first_done', 'second_round'))
              OR ($1 <> 'in_interview' AND (${EFFECTIVE_STAGE_SQL}) = $1))
         AND ($6::text IS NULL
              OR (r.status = 'rejected' AND COALESCE(r.rejected_stage, CASE WHEN sub.session_id IS NULL THEN 'resume' ELSE 'agent_done' END) = $6))
         AND ($2::text IS NULL OR COALESCE(sc.llm_output->>'ops_track_confirmed', sub.raw->>'ops_track') = $2)
         AND ($3::text IS NULL OR (sub.session_id IS NOT NULL AND COALESCE(NULLIF(trim(sub.raw->'client'->>'product'), ''), NULLIF(trim(s.client_product), ''), '未知 Agent') = $3))
         AND ($4::text IS NULL OR ($4 = 'needs_review' AND sc.needs_review = true AND r.manual_review_cleared_at IS NULL) OR ($4 <> 'needs_review' AND sc.recommendation = $4))
         AND ($7::boolean = false OR cr.coop_interest = true)
       ORDER BY ${orderBy}
       LIMIT 500`,
      [
        statusFilter,
        track && track !== "all" ? track : null,
        agent && agent !== "all" ? agent : null,
        recommendation && recommendation !== "all" ? recommendation : null,
        jobFilter,
        rejectedStageFilter,
        coopOnly,
      ],
    );

    const needle = q ? q.toLowerCase() : "";
    const items = rows
      .map((row): Record<string, unknown> => {
        const { contact_enc, raw_education, context_summary, ...rest } = row as Record<string, unknown>;
        const phone = tryDecrypt(contact_enc);
        return {
          ...rest,
          phone,
          contact: phone,
          school: typeof rest.school === "string" ? rest.school : "",
          work_years: typeof rest.work_years === "string" ? rest.work_years : "",
          age: rest.age != null ? Number(rest.age) : null,
          education: inferEducation(rest.education, raw_education, context_summary, rest.summary),
        };
      })
      .filter((item) => {
        if (!needle) return true;
        const atts = Array.isArray(item.attachments) ? (item.attachments as { filename?: string }[]) : [];
        const haystacks = [
          item.id != null ? String(item.id) : "",
          item.id != null ? `#${item.id}` : "",
          item.name,
          item.code,
          item.phone,
          item.education,
          item.school,
          item.work_years,
          item.age != null ? `${item.age}岁` : "",
          item.client,
          item.summary,
          ...atts.map((a) => a.filename),
        ];
        return haystacks.some((h) => typeof h === "string" && h.toLowerCase().includes(needle));
      });

    return c.json({ items });
  });

  // ---------- 批量从历史简历与档案中识别/计算并回填候选人年龄 ----------
  app.post("/candidates/backfill-age", async (c) => {
    const user = c.get("user");
    const force = c.req.query("force") === "true" || c.req.query("force") === "1";
    const result = await backfillMissingAgesFromAttachments(db, { force });
    await audit(user.name, "candidate_profile", "sessions:backfill_age", {
      force,
      scanned: result.scanned,
      updated: result.updated,
    });
    return c.json({ ok: true, ...result });
  });

  // ---------- HR 上传简历自动 AI 识别建档 ----------

  app.post(
    "/candidates/upload-resume",
    bodyLimit({ maxSize: MAX_ATTACHMENT_BYTES + 1024 * 1024, onError: (c) => apiError(c, 413, "BAD_REQUEST", "简历文件大小不能超过 10 MB") }),
    async (c) => {
      const body = await c.req.parseBody().catch(() => null);
      const rawFile = body && typeof body === "object" ? (body as Record<string, unknown>).file : null;
      const rawJobId = body && typeof body === "object" ? (body as Record<string, unknown>).job_id : null;
      const jobId = typeof rawJobId === "string" && rawJobId.trim() ? rawJobId.trim() : "geo-ops";

      if (!(rawFile instanceof File)) {
        return apiError(c, 422, "VALIDATION_FAILED", "请选择要上传的简历文件");
      }
      if (rawFile.size <= 0) return apiError(c, 422, "VALIDATION_FAILED", "简历文件不能为空");
      if (rawFile.size > MAX_ATTACHMENT_BYTES) return apiError(c, 413, "BAD_REQUEST", "简历文件大小不能超过 10 MB");

      const jobCheck = await db.query<{
        id: string;
        title: string;
        code_prefix: string;
        summary: string;
        requirements: string;
        jd_markdown: string;
      }>("SELECT id, title, code_prefix, summary, requirements, jd_markdown FROM jobs WHERE id = $1", [jobId]);
      if (!jobCheck.rowCount) {
        return apiError(c, 422, "VALIDATION_FAILED", "所选招聘岗位不存在");
      }
      const jobMeta = jobCheck.rows[0]!;
      const jobCodePrefix = jobMeta.code_prefix || "GEO";
      const jobContext: ResumeJobContext = {
        id: jobMeta.id,
        title: jobMeta.title,
        summary: jobMeta.summary,
        requirements: jobMeta.requirements,
        jd_markdown: jobMeta.jd_markdown,
      };

      const filename = sanitizeFilename(rawFile.name);
      const ext = path.extname(filename).toLowerCase();
      const canonicalMime = ALLOWED_EXT_MIME[ext];
      if (!canonicalMime) {
        return apiError(c, 422, "VALIDATION_FAILED", "仅支持 PDF、DOC/DOCX、Markdown、TXT、PNG/JPG/WEBP 格式的简历");
      }

      const buffer = Buffer.from(await rawFile.arrayBuffer());
      const user = c.get("user");
      const parsed = await resumeParser.parse({ filename, mimeType: canonicalMime, buffer, jobContext });

      const cleanName = normalizeCandidateName(parsed.fields.name || "未命名候选人").slice(0, 40) || "未命名候选人";
      const cleanPhone = isValidCnPhone(parsed.fields.phone) ? normalizePhone(parsed.fields.phone) : "";
      const pHash = cleanPhone ? computePhoneHash(config.SESSION_SECRET, cleanPhone) : null;
      const cleanEdu = normalizeEducation(parsed.fields.education);
      const cleanSchool = normalizeSchool(parsed.fields.school);
      const cleanYears = normalizeWorkYears(parsed.fields.work_years);
      const cleanAge = normalizeAge(parsed.fields.age);
      const analysis = parsed.analysis;
      const resumeScore = analysis?.overall_score ?? null;
      const analyzedAt = analysis?.analyzed_at ? new Date(analysis.analyzed_at) : new Date();
      const parseMeta = {
        fields: { name: cleanName, phone: cleanPhone, education: cleanEdu, school: cleanSchool, work_years: cleanYears, age: cleanAge },
        method: parsed.method,
        model: parsed.model,
        extracted_text_length: parsed.extracted_text_length,
        warnings: parsed.warnings,
        parsed_at: new Date().toISOString(),
      };

      // 若同一岗位下已有同手机号的候选人记录，自动关联归档并补全学历/学校/经验年限/年龄及简历评分，避免重复建档
      if (pHash) {
        const existingRes = await db.query<{
          id: number;
          code: string;
          name: string;
          education: string;
          school: string;
          work_years: string;
          age: number | null;
          status: string;
        }>(
          `SELECT id, code, name, education, school, work_years, age, status
           FROM sessions
           WHERE job_id = $1 AND phone_hash = $2
           ORDER BY id DESC
           LIMIT 1`,
          [jobId, pHash],
        );
        const existing = existingRes.rows[0];
        if (existing) {
          const nextName = existing.name && existing.name !== "未命名候选人" ? existing.name : cleanName;
          const nextEdu = cleanEdu || existing.education || "";
          const nextSchool = cleanSchool || existing.school || "";
          const nextYears = cleanYears || existing.work_years || "";
          const nextAge = cleanAge ?? (existing.age != null ? Number(existing.age) : null);

          const attRow = await withTx(db, async (tx) => {
            const { rows: attRows } = await tx.query(
              `INSERT INTO candidate_attachments (session_id, filename, mime_type, size_bytes, content, uploaded_by)
               VALUES ($1, $2, $3, $4, $5, $6)
               RETURNING id, filename, mime_type, size_bytes, uploaded_by, created_at`,
              [existing.id, filename, canonicalMime, buffer.length, buffer, user.name],
            );
            await tx.query(
              `UPDATE sessions
               SET name = $2,
                   education = $3,
                   school = $4,
                   work_years = $5,
                   age = $6,
                   source = 'resume_upload',
                   resume_parse_status = $7,
                   resume_parsed_data = $8::jsonb,
                   resume_score = $9,
                   resume_analysis = $10::jsonb,
                   resume_analyzed_at = $11
               WHERE id = $1`,
              [
                existing.id,
                nextName,
                nextEdu,
                nextSchool,
                nextYears,
                nextAge,
                parsed.status,
                JSON.stringify(parseMeta),
                resumeScore,
                analysis ? JSON.stringify(analysis) : null,
                analyzedAt,
              ],
            );
            return attRows[0]!;
          });
          let asyncRetry: ResumeAsyncRetryState | undefined;
          const responseWarnings = [...parsed.warnings];
          if (parsed.ai_retryable) {
            asyncRetry = await enqueueResumeRetryIfNeeded(db, {
              sessionId: Number(existing.id),
              attachmentId: Number(attRow.id),
              lastError: parsed.ai_error,
              rescoreIfScored: true,
            }).catch(() => undefined);
            if (asyncRetry) {
              responseWarnings.push(`已加入后台异步重试队列（最多自动重试 ${asyncRetry.max_attempts} 次），识别成功后将自动升级为 AI 深度评估`);
            }
          }
          await audit(user.name, "resume_intake_match", `session:${existing.id}`, {
            attachment_id: attRow.id,
            filename,
            matched_existing: true,
            parsed_fields: parseMeta.fields,
            resume_score: resumeScore,
            ...(asyncRetry ? { async_retry: asyncRetry } : {}),
          });
          return c.json(
            {
              matched_existing: true,
              candidate: {
                id: Number(existing.id),
                code: existing.code,
                name: nextName,
                phone: cleanPhone,
                education: nextEdu,
                school: nextSchool,
                work_years: nextYears,
                age: nextAge,
                session_status: existing.status,
                source: "resume_upload",
                resume_parse_status: parsed.status,
                resume_score: resumeScore,
                resume_analysis: analysis,
                resume_analyzed_at: analyzedAt.toISOString(),
              },
              attachment: attRow,
              parsed: {
                fields: { name: nextName, phone: cleanPhone, education: nextEdu, school: nextSchool, work_years: nextYears, age: nextAge },
                analysis,
                status: parsed.status,
                method: parsed.method,
                model: parsed.model,
                token_name: parsed.token_name,
                failover_used: Boolean(parsed.failover_used),
                warnings: responseWarnings,
                ...(asyncRetry ? { async_retry: asyncRetry } : {}),
              },
            },
            201,
          );
        }
      }

      // 创建新的待领码候选人档案并归档简历附件
      const expiresAt = new Date(Date.now() + 30 * 24 * 3600_000);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = generateCode(jobCodePrefix);
        try {
          const created = await withTx(db, async (tx) => {
            const { rows: sessRows } = await tx.query<{ id: number; code: string; status: string; issued_at: Date }>(
              `INSERT INTO sessions
                 (code, job_id, name, contact_enc, phone_hash, education, school, work_years, age, source, status,
                  resume_parse_status, resume_parsed_data, resume_score, resume_analysis, resume_analyzed_at, expires_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'resume_upload', 'pending_claim', $10, $11::jsonb, $12, $13::jsonb, $14, $15)
               RETURNING id, code, status, issued_at`,
              [
                code,
                jobId,
                cleanName,
                encrypt(cleanPhone, config.CONTACT_ENC_KEY),
                pHash,
                cleanEdu,
                cleanSchool,
                cleanYears,
                cleanAge,
                parsed.status,
                JSON.stringify(parseMeta),
                resumeScore,
                analysis ? JSON.stringify(analysis) : null,
                analyzedAt,
                expiresAt,
              ],
            );
            const sess = sessRows[0]!;
            const { rows: attRows } = await tx.query(
              `INSERT INTO candidate_attachments (session_id, filename, mime_type, size_bytes, content, uploaded_by)
               VALUES ($1, $2, $3, $4, $5, $6)
               RETURNING id, filename, mime_type, size_bytes, uploaded_by, created_at`,
              [sess.id, filename, canonicalMime, buffer.length, buffer, user.name],
            );
            return { sess, att: attRows[0]! };
          });

          let asyncRetry: ResumeAsyncRetryState | undefined;
          const responseWarnings = [...parsed.warnings];
          if (parsed.ai_retryable) {
            asyncRetry = await enqueueResumeRetryIfNeeded(db, {
              sessionId: Number(created.sess.id),
              attachmentId: Number(created.att.id),
              lastError: parsed.ai_error,
              rescoreIfScored: true,
            }).catch(() => undefined);
            if (asyncRetry) {
              responseWarnings.push(`已加入后台异步重试队列（最多自动重试 ${asyncRetry.max_attempts} 次），识别成功后将自动升级为 AI 深度评估`);
            }
          }

          await audit(user.name, "resume_intake", `session:${created.sess.id}`, {
            attachment_id: created.att.id,
            filename,
            code: created.sess.code,
            parsed_fields: parseMeta.fields,
            resume_score: resumeScore,
            method: parsed.method,
            ...(asyncRetry ? { async_retry: asyncRetry } : {}),
          });

          return c.json(
            {
              matched_existing: false,
              candidate: {
                id: Number(created.sess.id),
                code: created.sess.code,
                name: cleanName,
                phone: cleanPhone,
                education: cleanEdu,
                school: cleanSchool,
                work_years: cleanYears,
                age: cleanAge,
                session_status: created.sess.status,
                source: "resume_upload",
                resume_parse_status: parsed.status,
                resume_score: resumeScore,
                resume_analysis: analysis,
                resume_analyzed_at: analyzedAt.toISOString(),
                issued_at: created.sess.issued_at,
              },
              attachment: created.att,
              parsed: {
                fields: { name: cleanName, phone: cleanPhone, education: cleanEdu, school: cleanSchool, work_years: cleanYears, age: cleanAge },
                analysis,
                status: parsed.status,
                method: parsed.method,
                model: parsed.model,
                token_name: parsed.token_name,
                failover_used: Boolean(parsed.failover_used),
                warnings: responseWarnings,
                ...(asyncRetry ? { async_retry: asyncRetry } : {}),
              },
            },
            201,
          );
        } catch (err) {
          if ((err as { code?: string }).code !== "23505") throw err;
        }
      }
      return apiError(c, 500, "INTERNAL_ERROR", "候选人建档失败，请重试");
    },
  );

  const PairwiseCompareBody = z.object({
    session_ids: z.array(z.coerce.number().int().positive()).min(2, "请至少勾选 2 位已评分候选人").max(6, "单次最多对比 6 位候选人"),
  });

  app.post("/candidates/pairwise-compare", async (c) => {
    const body = PairwiseCompareBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return apiError(c, 422, "VALIDATION_FAILED", body.error.issues[0]?.message || "参数不正确");
    const uniqueIds = [...new Set(body.data.session_ids)];
    if (uniqueIds.length < 2) return apiError(c, 422, "VALIDATION_FAILED", "请选择至少 2 位不同候选人进行对比");

    const { rows } = await db.query<{
      id: number;
      name: string;
      job_title: string;
      total: number;
      composite_score: number | null;
      resume_score: number | null;
      llm_output: Record<string, unknown> | null;
      dimensions: { key: string; label: string; score: number; scale_max?: number; evidence_tier?: string }[];
      flags: string[];
      works_count: number;
    }>(
      `SELECT s.id, s.name, COALESCE(j.title, s.job_id) AS job_title,
              sc.total, sc.composite_score, s.resume_score, sc.llm_output, sc.dimensions, sc.flags,
              jsonb_array_length(COALESCE(sub.raw->'supplements'->'works', '[]'::jsonb))::int AS works_count
       FROM sessions s
       JOIN scores sc ON sc.session_id = s.id
       LEFT JOIN submissions sub ON sub.session_id = s.id
       LEFT JOIN jobs j ON j.id = s.job_id
       WHERE s.id = ANY($1::bigint[])`,
      [uniqueIds],
    );

    if (rows.length < 2) {
      return apiError(c, 422, "VALIDATION_FAILED", "所选候选人中已完成 Agent 评分的人数不足 2 位");
    }

    const inputs = rows.map((r) => {
      const out = r.llm_output ?? {};
      return {
        id: Number(r.id),
        name: r.name,
        job_title: r.job_title,
        total: Number(r.total),
        composite_score: r.composite_score != null ? Number(r.composite_score) : null,
        resume_score: r.resume_score != null ? Number(r.resume_score) : null,
        domain_fit_tier: typeof out.domain_fit_tier === "string" ? out.domain_fit_tier : null,
        track: typeof out.ops_track_confirmed === "string" ? out.ops_track_confirmed : null,
        summary: typeof out.summary === "string" ? out.summary : "",
        highlights: Array.isArray(out.highlights) ? (out.highlights as string[]) : [],
        concerns: Array.isArray(out.concerns) ? (out.concerns as string[]) : [],
        flags: Array.isArray(r.flags) ? r.flags : [],
        works_count: Number(r.works_count || 0),
        dimensions: Array.isArray(r.dimensions) ? r.dimensions : [],
      };
    });

    const result = await compareCandidatesPairwise(db, config, inputs);
    await audit(c.get("user").name, "pairwise_compare", `sessions:${uniqueIds.join(",")}`, {
      method: result.method,
      model: result.model,
      top_id: result.ranking[0]?.id ?? null,
    });
    return c.json(result);
  });

  app.get("/candidates/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const [candRes, attRes, timelineRes, benchRes, dimBenchRes, schedRes, reportRes, smsRes] = await Promise.all([
      db.query(
        `SELECT s.id, s.code, s.job_id, COALESCE(j.title, s.job_id) AS job_title, s.name, s.education, s.school, s.work_years, s.age, s.source,
                s.resume_parse_status, s.resume_parsed_data, s.resume_score, s.resume_analysis, s.resume_analyzed_at, s.claimed_at,
                s.contact_enc, s.status AS session_status, s.client_product, s.client_model,
                s.issued_at, s.started_at, s.submitted_at,
                sub.channel, sub.raw, sub.brief_version, sub.received_at,
                sc.model, sc.llm_output, sc.dimensions, sc.ai_points, sc.ops_points, sc.thinking_points,
                sc.base, sc.bonus, sc.total, sc.recommendation, sc.flags,
                ${EFFECTIVE_NEEDS_REVIEW_SQL} AS needs_review,
                COALESCE(sc.needs_review, false) AS raw_needs_review,
                (r.manual_review_cleared_at IS NOT NULL) AS manual_review_cleared,
                r.manual_review_cleared_at, r.manual_review_cleared_by,
                sc.signals, sc.scored_at,
                sc.scoring_version, sc.composite_score, sc.credibility_penalty, sc.confidence_level,
                sc.cross_verification, sc.audit_report,
                (SELECT count(*)::int FROM scores sc2 JOIN sessions s2 ON s2.id = sc2.session_id WHERE s2.job_id = s.job_id) AS cohort_count,
                (SELECT count(*)::int FROM scores sc2 JOIN sessions s2 ON s2.id = sc2.session_id WHERE s2.job_id = s.job_id AND sc2.total <= sc.total) AS cohort_lte_count,
                (${EFFECTIVE_STAGE_SQL}) AS review_status,
                CASE WHEN r.status = 'rejected'
                     THEN COALESCE(r.rejected_stage, CASE WHEN sub.session_id IS NULL THEN 'resume' ELSE 'agent_done' END)
                     ELSE NULL
                END AS rejected_stage,
                r.notes, r.reviewer, r.updated_at AS review_updated_at,
                (SELECT last_error FROM tasks t WHERE t.kind = 'score' AND (t.payload->>'session_id')::bigint = s.id
                   ORDER BY t.id DESC LIMIT 1) AS last_error
         FROM sessions s
         LEFT JOIN jobs j ON j.id = s.job_id
         LEFT JOIN submissions sub ON sub.session_id = s.id
         LEFT JOIN scores sc ON sc.session_id = s.id
         LEFT JOIN reviews r ON r.session_id = s.id
         WHERE s.id = $1 AND (sub.session_id IS NOT NULL OR s.source = 'resume_upload')`,
        [id],
      ),
      db.query(
        `SELECT id, filename, mime_type, size_bytes, uploaded_by, source, created_at
         FROM candidate_attachments
         WHERE session_id = $1
         ORDER BY created_at DESC, id DESC`,
        [id],
      ),
      db.query(
        `SELECT id, actor, action, detail, at
         FROM audit_logs
         WHERE target = $1
         ORDER BY at DESC, id DESC
         LIMIT 50`,
        [`session:${id}`],
      ),
      db.query(
        `SELECT count(*)::int AS count,
                round(avg(sc.total)::numeric, 1)::float AS avg_total,
                round(avg(sc.ai_points)::numeric, 1)::float AS avg_ai,
                round(avg(sc.ops_points)::numeric, 1)::float AS avg_ops,
                round(avg(sc.thinking_points)::numeric, 1)::float AS avg_thinking
         FROM scores sc
         JOIN sessions s ON s.id = sc.session_id
         WHERE sc.scoring_version = COALESCE((SELECT scoring_version FROM scores WHERE session_id = $1), 'v1')
           AND s.job_id = COALESCE((SELECT job_id FROM sessions WHERE id = $1), s.job_id)`,
        [id],
      ),
      db.query<{ key: string; avg_score: number }>(
        `SELECT d->>'key' AS key, round(avg((d->>'score')::numeric), 2)::float AS avg_score
         FROM scores sc
         JOIN sessions s ON s.id = sc.session_id,
              jsonb_array_elements(sc.dimensions) AS d
         WHERE sc.scoring_version = COALESCE((SELECT scoring_version FROM scores WHERE session_id = $1), 'v1')
           AND s.job_id = COALESCE((SELECT job_id FROM sessions WHERE id = $1), s.job_id)
         GROUP BY 1`,
        [id],
      ),
      db.query(
        `SELECT isch.*, b.name AS bot_name
         FROM interview_schedules isch
         LEFT JOIN feishu_bots b ON b.id = isch.bot_id
         WHERE isch.session_id = $1
         ORDER BY isch.start_at DESC`,
        [id],
      ),
      db
        .query<StoredCandidateReport>("SELECT * FROM candidate_reports WHERE session_id = $1 LIMIT 1", [id])
        .catch(() => ({ rows: [] as StoredCandidateReport[] })),
      db
        .query<SmsNotificationRow>("SELECT * FROM sms_notifications WHERE session_id = $1 ORDER BY id DESC LIMIT 10", [id])
        .catch(() => ({ rows: [] as SmsNotificationRow[] })),
    ]);

    const row = candRes.rows[0];
    if (!row) return apiError(c, 404, "NOT_FOUND", "候选人不存在");

    const raw = row.raw as Submission | null;
    const submission = raw
      ? { ...raw, candidate: { ...raw.candidate, contact: tryDecrypt(raw.candidate.contact) || "（无法解密）" } }
      : null;
    const { contact_enc, raw: _raw, ...rest } = row;
    const dim_avgs: Record<string, number> = {};
    for (const d of dimBenchRes.rows) dim_avgs[d.key] = d.avg_score;

    const resolvedEducation = inferEducation(
      rest.education,
      raw?.candidate?.education,
      raw?.context?.summary,
      (rest.llm_output as { summary?: string } | null)?.summary,
    );
    const decryptedContact = tryDecrypt(contact_enc);
    const cohortCount = Number(rest.cohort_count ?? 0);
    const cohortLte = Number(rest.cohort_lte_count ?? 0);
    const cohortPercentile =
      rest.total != null && cohortCount >= 3 ? Math.round((cohortLte / cohortCount) * 100) : null;

    return c.json({
      ...rest,
      scoring_version: rest.scoring_version || "v1",
      composite_score: rest.composite_score != null ? Number(rest.composite_score) : null,
      credibility_penalty: rest.credibility_penalty != null ? Number(rest.credibility_penalty) : 0,
      confidence_level: rest.confidence_level ?? null,
      cross_verification: rest.cross_verification ?? null,
      audit_report: rest.audit_report ?? null,
      cohort_count: cohortCount,
      cohort_percentile: cohortPercentile,
      education: resolvedEducation,
      school: typeof rest.school === "string" ? rest.school : "",
      work_years: typeof rest.work_years === "string" ? rest.work_years : "",
      age: rest.age != null ? Number(rest.age) : null,
      resume_score: rest.resume_score != null ? Number(rest.resume_score) : null,
      resume_analysis: rest.resume_analysis ?? null,
      resume_analyzed_at: rest.resume_analyzed_at ?? null,
      phone: decryptedContact,
      contact: decryptedContact,
      has_valid_phone: isValidCnPhone(decryptedContact),
      has_submission: Boolean(raw),
      submission,
      attachments: attRes.rows,
      timeline: timelineRes.rows,
      schedules: schedRes.rows,
      candidate_report: reportRes.rows[0]
        ? {
            share_token: reportRes.rows[0].share_token,
            report_url: `${config.publicBaseUrl}/r/${reportRes.rows[0].share_token}`,
            status: reportRes.rows[0].status,
            version: reportRes.rows[0].version,
            model: reportRes.rows[0].model,
            view_count: reportRes.rows[0].view_count,
            first_viewed_at: reportRes.rows[0].first_viewed_at,
            last_viewed_at: reportRes.rows[0].last_viewed_at,
            coop_interest: reportRes.rows[0].coop_interest,
            coop_tags: reportRes.rows[0].coop_tags,
            coop_note: reportRes.rows[0].coop_note,
            coop_submitted_at: reportRes.rows[0].coop_submitted_at,
            feedback_rating: reportRes.rows[0].feedback_rating,
            updated_at: reportRes.rows[0].updated_at,
          }
        : null,
      sms_notifications: smsRes.rows,
      benchmark: {
        ...(benchRes.rows[0] ?? { count: 0, avg_total: null, avg_ai: null, avg_ops: null, avg_thinking: null }),
        dim_avgs,
      },
    });
  });

  app.patch("/candidates/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const parsed = PatchBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "参数不正确");
    }
    const user = c.get("user");
    const exists = await db.query<{
      id: number;
      has_submission: boolean;
      current_status: FunnelStatus;
      current_rejected_stage: RejectStage | null;
    }>(
      `SELECT s.id,
              (sub.session_id IS NOT NULL) AS has_submission,
              (${EFFECTIVE_STAGE_SQL}) AS current_status,
              r.rejected_stage AS current_rejected_stage
       FROM sessions s
       LEFT JOIN submissions sub ON sub.session_id = s.id
       LEFT JOIN reviews r ON r.session_id = s.id
       WHERE s.id = $1`,
      [id],
    );
    const current = exists.rows[0];
    if (!current) return apiError(c, 404, "NOT_FOUND", "候选人不存在");

    const profileDetail: Record<string, unknown> = {};
    const updates: string[] = [];
    const values: unknown[] = [id];

    if (parsed.data.name !== undefined) {
      const cleanName = normalizeCandidateName(parsed.data.name);
      values.push(cleanName);
      updates.push(`name = $${values.length}`);
      profileDetail.name = cleanName;
    }
    if (parsed.data.phone !== undefined) {
      const rawPhone = parsed.data.phone.trim();
      if (rawPhone && !isValidCnPhone(rawPhone)) {
        return apiError(c, 422, "VALIDATION_FAILED", "请输入有效的 11 位中国大陆手机号");
      }
      const normPhone = rawPhone ? normalizePhone(rawPhone) : "";
      const pHash = normPhone ? computePhoneHash(config.SESSION_SECRET, normPhone) : null;
      values.push(encrypt(normPhone, config.CONTACT_ENC_KEY));
      updates.push(`contact_enc = $${values.length}`);
      values.push(pHash);
      updates.push(`phone_hash = $${values.length}`);
      profileDetail.phone_updated = true;
    }
    if (parsed.data.education !== undefined) {
      values.push(parsed.data.education);
      updates.push(`education = $${values.length}`);
      profileDetail.education = parsed.data.education;
    }
    if (parsed.data.school !== undefined) {
      const cleanSchool = parsed.data.school ? normalizeSchool(parsed.data.school) : "";
      values.push(cleanSchool);
      updates.push(`school = $${values.length}`);
      profileDetail.school = cleanSchool;
    }
    if (parsed.data.work_years !== undefined) {
      const cleanYears = parsed.data.work_years ? normalizeWorkYears(parsed.data.work_years) : "";
      values.push(cleanYears);
      updates.push(`work_years = $${values.length}`);
      profileDetail.work_years = cleanYears;
    }
    if (parsed.data.age !== undefined) {
      const rawAge = parsed.data.age;
      const isClearing = rawAge === null || (typeof rawAge === "string" && rawAge.trim() === "");
      const cleanAge = isClearing ? null : normalizeAge(rawAge);
      if (!isClearing && cleanAge == null) {
        return apiError(c, 422, "VALIDATION_FAILED", "请输入有效的年龄（15-80岁）");
      }
      values.push(cleanAge);
      updates.push(`age = $${values.length}`);
      profileDetail.age = cleanAge;
    }

    if (updates.length > 0) {
      await db.query(`UPDATE sessions SET ${updates.join(", ")} WHERE id = $1`, values);
      const isEduOnly =
        Object.keys(profileDetail).length === 1 && Object.prototype.hasOwnProperty.call(profileDetail, "education");
      await audit(user.name, isEduOnly ? "candidate_education" : "candidate_profile", `session:${id}`, profileDetail);
    }

    let nextStatusOut: FunnelStatus = current.current_status;
    let nextRejectedStageOut: RejectStage | null = current.current_rejected_stage;
    let smsAutomationOut: Awaited<ReturnType<typeof onCandidateStatusChanged>> | null = null;

    if (parsed.data.status !== undefined || parsed.data.restore === true || parsed.data.notes !== undefined) {
      const isStatusChange = parsed.data.status !== undefined || parsed.data.restore === true;
      let targetStatus: FunnelStatus | null = null;
      let targetRejectedStage: RejectStage | null | undefined = undefined;

      if (parsed.data.restore === true) {
        targetStatus = restoreStageFromReject(current.current_rejected_stage, current.has_submission);
        targetRejectedStage = null;
      } else if (parsed.data.status !== undefined) {
        const normalized = normalizeFunnelStatus(parsed.data.status);
        if (!normalized) {
          return apiError(c, 422, "VALIDATION_FAILED", "无效的招聘进度状态");
        }
        if (normalized === "agent_done" && !current.has_submission) {
          return apiError(c, 422, "VALIDATION_FAILED", "该候选人尚未完成 Agent 面试，无法设为「已Agent面」");
        }
        if (normalized === "pending_agent" && current.has_submission) {
          return apiError(c, 422, "VALIDATION_FAILED", "该候选人已完成 Agent 面试，无法退回「待Agent面」");
        }
        targetStatus = normalized;
        if (normalized === "rejected") {
          targetRejectedStage =
            parsed.data.rejected_stage ??
            (current.current_status === "rejected" && current.current_rejected_stage
              ? current.current_rejected_stage
              : current.current_status === "hired"
                ? "second_round"
                : toRejectStageFromStatus(current.current_status));
        } else {
          targetRejectedStage = null;
        }
      }

      const defaultInsertStatus: FunnelStatus = current.has_submission ? "agent_done" : "pending_agent";
      const finalStatus = targetStatus ?? current.current_status ?? defaultInsertStatus;
      const finalRejectedStage =
        targetRejectedStage !== undefined
          ? targetRejectedStage
          : finalStatus === "rejected"
            ? current.current_rejected_stage
            : null;

      await db.query(
        `INSERT INTO reviews (session_id, status, rejected_stage, notes, reviewer, updated_at)
         VALUES ($1, $2, $3, COALESCE($4, ''), $5, now())
         ON CONFLICT (session_id) DO UPDATE SET
           status = CASE WHEN $6::boolean THEN $2 ELSE reviews.status END,
           rejected_stage = CASE WHEN $6::boolean THEN $3 ELSE reviews.rejected_stage END,
           notes = COALESCE($4, reviews.notes),
           reviewer = $5,
           updated_at = now()`,
        [id, finalStatus, finalRejectedStage, parsed.data.notes ?? null, user.name, isStatusChange],
      );

      nextStatusOut = finalStatus;
      nextRejectedStageOut = finalRejectedStage;

      await audit(user.name, isStatusChange ? "review_status" : "review_notes", `session:${id}`, {
        ...(isStatusChange
          ? {
              status: finalStatus,
              previous_status: current.current_status,
              ...(finalRejectedStage ? { rejected_stage: finalRejectedStage } : {}),
              ...(parsed.data.restore ? { restored: true } : {}),
            }
          : {}),
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
      });

      if (isStatusChange && finalStatus !== current.current_status) {
        smsAutomationOut = await onCandidateStatusChanged(db, config, {
          sessionId: id,
          previousStatus: current.current_status,
          nextStatus: finalStatus,
          rejectedStage: finalRejectedStage,
          hasSubmission: current.has_submission,
          actor: user.name,
        }).catch((err) => {
          console.error("[sms-scheduler] 状态联动触发异常", id, err);
          return null;
        });
      }
    }

    let manualReviewOut: {
      manual_review_cleared?: boolean;
      manual_review_cleared_at?: string | null;
      manual_review_cleared_by?: string | null;
    } = {};
    if (parsed.data.manual_review_cleared !== undefined) {
      const clearNow = parsed.data.manual_review_cleared;
      const defaultInsertStatus: FunnelStatus = current.has_submission ? "agent_done" : "pending_agent";
      const initStatus = current.current_status ?? defaultInsertStatus;
      const mrRes = await db.query<{
        manual_review_cleared_at: string | null;
        manual_review_cleared_by: string | null;
      }>(
        `INSERT INTO reviews (session_id, status, notes, reviewer, manual_review_cleared_at, manual_review_cleared_by, updated_at)
         VALUES ($1, $2, '', $3, CASE WHEN $4::boolean THEN now() ELSE NULL END, CASE WHEN $4::boolean THEN $3 ELSE NULL END, now())
         ON CONFLICT (session_id) DO UPDATE SET
           manual_review_cleared_at = CASE WHEN $4::boolean THEN now() ELSE NULL END,
           manual_review_cleared_by = CASE WHEN $4::boolean THEN $3 ELSE NULL END,
           updated_at = now()
         RETURNING manual_review_cleared_at, manual_review_cleared_by`,
        [id, initStatus, user.name, clearNow],
      );
      const mrRow = mrRes.rows[0];
      manualReviewOut = {
        manual_review_cleared: Boolean(mrRow?.manual_review_cleared_at),
        manual_review_cleared_at: mrRow?.manual_review_cleared_at ?? null,
        manual_review_cleared_by: mrRow?.manual_review_cleared_by ?? null,
      };
      await audit(user.name, clearNow ? "manual_review_confirm" : "manual_review_reopen", `session:${id}`, {
        cleared: clearNow,
      });
    }

    return c.json({
      ok: true,
      status: nextStatusOut,
      rejected_stage: nextRejectedStageOut,
      ...(smsAutomationOut ? { sms_automation: smsAutomationOut } : {}),
      ...manualReviewOut,
    });
  });

  app.delete("/candidates/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const user = c.get("user");
    const { rows } = await db.query<{ id: number; name: string; code: string; has_submission: boolean }>(
      `SELECT s.id, s.name, s.code, EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = s.id) AS has_submission
       FROM sessions s WHERE s.id = $1`,
      [id],
    );
    const target = rows[0];
    if (!target) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    if (target.has_submission && user.role !== "super_admin") {
      return apiError(c, 403, "FORBIDDEN", "已提交 AI 初面记录的候选人仅超级管理员可删除");
    }
    await db.query("DELETE FROM sessions WHERE id = $1", [id]);
    await audit(user.name, "candidate_delete", `session:${id}`, { name: target.name, code: target.code });
    return c.json({ ok: true });
  });

  app.post("/candidates/:id/rescore", async (c) => {
    const id = Number(c.req.param("id"));
    const { rowCount } = await db.query(
      `UPDATE sessions SET status = 'submitted'
       WHERE id = $1 AND status IN ('scored', 'score_failed') AND EXISTS (SELECT 1 FROM submissions WHERE session_id = $1)`,
      [id],
    );
    if (!rowCount) return apiError(c, 409, "BAD_REQUEST", "当前状态不能重新评分");
    await enqueue(db, "score", { session_id: id });
    await audit(c.get("user").name, "rescore", `session:${id}`);
    return c.json({ ok: true }, 202);
  });

  // ---------- 简历附件 ----------

  app.post(
    "/candidates/:id/attachments",
    bodyLimit({ maxSize: MAX_ATTACHMENT_BYTES + 1024 * 1024, onError: (c) => apiError(c, 413, "BAD_REQUEST", "附件大小不能超过 10 MB") }),
    async (c) => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
      const sessRes = await db.query<{ id: number }>("SELECT id FROM sessions WHERE id = $1", [id]);
      if (!sessRes.rows[0]) return apiError(c, 404, "NOT_FOUND", "候选人不存在");

      const body = await c.req.parseBody().catch(() => null);
      const rawFile = body && typeof body === "object" ? (body as Record<string, unknown>).file : null;
      if (!(rawFile instanceof File)) {
        return apiError(c, 422, "VALIDATION_FAILED", "请选择要上传的简历附件文件");
      }
      const checked = validateResumeUploadFile(rawFile);
      if (!checked.ok) {
        return apiError(c, checked.status, checked.code, checked.message);
      }
      const { filename, mimeType: canonicalMime } = checked;
      const buffer = Buffer.from(await rawFile.arrayBuffer());
      const user = c.get("user");
      const { rows } = await db.query(
        `INSERT INTO candidate_attachments (session_id, filename, mime_type, size_bytes, content, uploaded_by, source)
         VALUES ($1, $2, $3, $4, $5, $6, 'admin_upload')
         RETURNING id, filename, mime_type, size_bytes, uploaded_by, source, created_at`,
        [id, filename, canonicalMime, buffer.length, buffer, user.name],
      );

      // 自动执行简历解析与多维评分：复用统一服务补全空字段并写入最新简历分析
      let parsedSummary: {
        fields: { name: string; phone: string; education: string; school: string; work_years: string; age: number | null };
        backfilled: string[];
        analysis: unknown;
        status: string;
        method: string;
        model: string;
        token_name?: string;
        failover_used?: boolean;
        warnings: string[];
        async_retry?: ResumeAsyncRetryState;
      } | null = null;
      try {
        const res = await analyzeSessionResume(db, config, resumeParser, {
          sessionId: id,
          attachmentId: Number(rows[0].id),
          backfillEmptyOnly: true,
          allowPhoneBackfill: true,
          forceOverwriteAnalysis: false,
        });
        if (res) {
          let asyncRetry: ResumeAsyncRetryState | undefined;
          const warnings = [...res.warnings];
          if (res.ai_retryable) {
            asyncRetry = await enqueueResumeRetryIfNeeded(db, {
              sessionId: id,
              attachmentId: Number(rows[0].id),
              lastError: res.ai_error,
              rescoreIfScored: true,
            }).catch(() => undefined);
            if (asyncRetry) {
              warnings.push(`已加入后台异步重试队列（最多自动重试 ${asyncRetry.max_attempts} 次），识别成功后将自动升级为 AI 深度评估`);
            }
          }
          parsedSummary = {
            fields: res.fields,
            backfilled: res.backfilled,
            analysis: res.analysis,
            status: res.status,
            method: res.method,
            model: res.model,
            ...(res.token_name ? { token_name: res.token_name } : {}),
            failover_used: res.failover_used,
            warnings,
            ...(asyncRetry ? { async_retry: asyncRetry } : {}),
          };
        }
      } catch {
        // 解析失败不影响附件正常归档
      }

      await audit(user.name, "attachment_upload", `session:${id}`, {
        attachment_id: rows[0].id,
        filename,
        size_bytes: buffer.length,
        ...(parsedSummary ? { backfilled: parsedSummary.backfilled, resume_score: (parsedSummary.analysis as { overall_score?: number } | null)?.overall_score ?? null } : {}),
      });
      return c.json({ attachment: rows[0], ...(parsedSummary ? { parsed: parsedSummary } : {}) }, 201);
    },
  );

  /** 对候选人已归档的简历执行一键 AI 重新解析与多维评分 */
  app.post("/candidates/:id/analyze-resume", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");

    const body = (await c.req.json().catch(() => ({}))) as { attachment_id?: number; backfill_empty?: boolean } | null;
    const targetAttId = body?.attachment_id != null && Number.isInteger(Number(body.attachment_id)) ? Number(body.attachment_id) : null;
    const backfillEmpty = body?.backfill_empty !== false;

    const sessCheck = await db.query<{ id: number; status: string }>(
      "SELECT id, status FROM sessions WHERE id = $1",
      [id],
    );
    const sessRow = sessCheck.rows[0];
    if (!sessRow) return apiError(c, 404, "NOT_FOUND", "候选人不存在");

    const res = await analyzeSessionResume(db, config, resumeParser, {
      sessionId: id,
      attachmentId: targetAttId,
      backfillEmptyOnly: backfillEmpty,
      allowPhoneBackfill: backfillEmpty,
      forceOverwriteAnalysis: true,
    });
    if (!res) return apiError(c, 400, "BAD_REQUEST", "该候选人尚未上传简历附件，请先上传简历");

    let asyncRetry: ResumeAsyncRetryState | undefined;
    let rescoreQueued = false;
    const warnings = [...res.warnings];
    if (res.ai_retryable) {
      asyncRetry = await enqueueResumeRetryIfNeeded(db, {
        sessionId: id,
        attachmentId: res.attachmentId,
        lastError: res.ai_error,
        rescoreIfScored: true,
      }).catch(() => undefined);
      if (asyncRetry) {
        warnings.push(`已加入后台异步重试队列（最多自动重试 ${asyncRetry.max_attempts} 次），识别成功后将自动升级为 AI 深度评估`);
      }
    } else if (res.method === "ai" && (sessRow.status === "scored" || sessRow.status === "scoring")) {
      const pendingScore = await db.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM tasks
         WHERE kind = 'score' AND done_at IS NULL AND (payload->>'session_id')::bigint = $1`,
        [id],
      );
      if (Number(pendingScore.rows[0]?.cnt ?? 0) === 0) {
        await enqueue(db, "score", { session_id: id, silent_notify: true });
        rescoreQueued = true;
      }
    }

    const user = c.get("user");
    await audit(user.name, "resume_analyze", `session:${id}`, {
      attachment_id: res.attachmentId,
      filename: res.filename,
      method: res.method,
      model: res.model,
      resume_score: res.analysis?.overall_score ?? null,
      backfilled: res.backfilled,
      ...(asyncRetry ? { async_retry: asyncRetry } : {}),
      ...(rescoreQueued ? { rescore_queued: true } : {}),
    });

    return c.json({
      ok: true,
      attachment_id: res.attachmentId,
      filename: res.filename,
      fields: res.fields,
      backfilled: res.backfilled,
      analysis: res.analysis,
      status: res.status,
      method: res.method,
      model: res.model,
      ...(res.token_name ? { token_name: res.token_name } : {}),
      failover_used: res.failover_used,
      warnings,
      ...(asyncRetry ? { async_retry: asyncRetry } : {}),
      ...(rescoreQueued ? { rescore_queued: true } : {}),
    });
  });

  app.get("/candidates/:id/attachments/:attId", async (c) => {
    const id = Number(c.req.param("id"));
    const attId = Number(c.req.param("attId"));
    if (!Number.isInteger(id) || !Number.isInteger(attId)) return apiError(c, 404, "NOT_FOUND", "附件不存在");
    const { rows } = await db.query<{ filename: string; mime_type: string; content: Buffer }>(
      "SELECT filename, mime_type, content FROM candidate_attachments WHERE session_id = $1 AND id = $2",
      [id, attId],
    );
    const att = rows[0];
    if (!att) return apiError(c, 404, "NOT_FOUND", "附件不存在");
    const wantInline = c.req.query("inline") === "1" && INLINE_PREVIEW_MIMES.has(att.mime_type);
    return c.body(new Uint8Array(att.content), 200, {
      "content-type": att.mime_type,
      "content-disposition": contentDisposition(att.filename, wantInline),
      "cache-control": "private, no-store",
    });
  });

  app.delete("/candidates/:id/attachments/:attId", async (c) => {
    const id = Number(c.req.param("id"));
    const attId = Number(c.req.param("attId"));
    if (!Number.isInteger(id) || !Number.isInteger(attId)) return apiError(c, 404, "NOT_FOUND", "附件不存在");
    const { rows } = await db.query<{ filename: string }>(
      "DELETE FROM candidate_attachments WHERE session_id = $1 AND id = $2 RETURNING filename",
      [id, attId],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "附件不存在");
    await audit(c.get("user").name, "attachment_delete", `session:${id}`, { attachment_id: attId, filename: rows[0].filename });
    return c.json({ ok: true });
  });

  // ---------- 面试日程与飞书日历同步（超管与 HR 均可操作） ----------

  app.get("/schedules", async (c) => {
    const { rows } = await db.query(
      `SELECT isch.*, s.name AS candidate_name, s.code AS candidate_code, b.name AS bot_name
       FROM interview_schedules isch
       JOIN sessions s ON s.id = isch.session_id
       LEFT JOIN feishu_bots b ON b.id = isch.bot_id
       ORDER BY isch.start_at DESC
       LIMIT 100`,
    );
    return c.json({ items: rows });
  });

  app.post("/candidates/:id/schedules", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const exists = await db.query("SELECT id, name FROM sessions WHERE id = $1", [id]);
    if (!exists.rowCount) return apiError(c, 404, "NOT_FOUND", "候选人不存在");

    const parsed = CreateScheduleBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "面试日程参数不正确");
    }
    const d = parsed.data;
    const user = c.get("user");
    if (d.bot_id != null) {
      const botCheck = await db.query<{ enabled: boolean }>("SELECT enabled FROM feishu_bots WHERE id = $1", [d.bot_id]);
      if (!botCheck.rows[0] || !botCheck.rows[0].enabled) {
        return apiError(c, 422, "VALIDATION_FAILED", "所选飞书机器人不存在或已停用");
      }
    }

    const resolvedLocation = d.location.trim() || "线下";
    const offline = isOfflineScheduleLocation(resolvedLocation);
    const resolvedInterviewerName = d.interviewer_name.trim() || (offline ? DEFAULT_OFFLINE_INTERVIEWER_NAME : "");
    let resolvedOpenId = d.interviewer_open_id?.trim() || null;

    if (!resolvedOpenId) {
      if (resolvedInterviewerName) {
        const matchedUser = await db.query<{ feishu_open_id: string | null }>(
          `SELECT feishu_open_id FROM admin_users
           WHERE status = 'active' AND name = $1 AND COALESCE(feishu_open_id, '') <> ''
           ORDER BY (role = 'super_admin') DESC, id ASC
           LIMIT 1`,
          [resolvedInterviewerName],
        );
        resolvedOpenId = matchedUser.rows[0]?.feishu_open_id?.trim() || null;
      }
      if (!resolvedOpenId && (offline || resolvedInterviewerName === "管理员" || resolvedInterviewerName === "招聘负责人")) {
        const superUser = await db.query<{ feishu_open_id: string | null }>(
          `SELECT feishu_open_id FROM admin_users
           WHERE status = 'active' AND role = 'super_admin' AND COALESCE(feishu_open_id, '') <> ''
           ORDER BY id ASC
           LIMIT 1`,
        );
        resolvedOpenId = superUser.rows[0]?.feishu_open_id?.trim() || config.DEFAULT_INTERVIEWER_OPEN_ID || null;
      }
    }

    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO interview_schedules
         (session_id, bot_id, title, start_at, end_at, interviewer_name, interviewer_open_id, location, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        id,
        d.bot_id ?? null,
        d.title,
        d.start_at,
        d.end_at,
        resolvedInterviewerName,
        resolvedOpenId,
        resolvedLocation,
        d.notes,
        user.name,
      ],
    );
    const scheduleId = Number(rows[0]!.id);

    // 按当前阶段自动推进：待Agent面/已Agent面 -> 待初试；已初试 -> 复试中；其他阶段保持不变
    await db.query(
      `INSERT INTO reviews (session_id, status, rejected_stage, notes, reviewer, updated_at)
       VALUES ($1, 'first_pending', NULL, '', $2, now())
       ON CONFLICT (session_id) DO UPDATE SET
         status = CASE
           WHEN reviews.status IN ('pending_agent', 'agent_done') THEN 'first_pending'
           WHEN reviews.status = 'first_done' THEN 'second_round'
           ELSE reviews.status
         END,
         rejected_stage = CASE
           WHEN reviews.status IN ('pending_agent', 'agent_done', 'first_done') THEN NULL
           ELSE reviews.rejected_stage
         END,
         reviewer = $2,
         updated_at = now()`,
      [id, user.name],
    );

    const synced = await syncScheduleToFeishu(db, config, scheduleId, user.name, deps.fetchFn);
    await audit(user.name, "interview_schedule", `session:${id}`, {
      schedule_id: scheduleId,
      title: d.title,
      start_at: d.start_at,
      sync_status: synced.sync_status,
    });
    return c.json({ schedule: synced }, 201);
  });

  app.post("/schedules/:scheduleId/sync", async (c) => {
    const scheduleId = Number(c.req.param("scheduleId"));
    if (!Number.isInteger(scheduleId)) return apiError(c, 404, "NOT_FOUND", "面试日程不存在");
    try {
      const synced = await syncScheduleToFeishu(db, config, scheduleId, c.get("user").name, deps.fetchFn);
      return c.json({ schedule: synced });
    } catch (err) {
      return apiError(c, 404, "NOT_FOUND", err instanceof Error ? err.message : "同步失败");
    }
  });

  app.delete("/schedules/:scheduleId", async (c) => {
    const scheduleId = Number(c.req.param("scheduleId"));
    if (!Number.isInteger(scheduleId)) return apiError(c, 404, "NOT_FOUND", "面试日程不存在");
    const { rows } = await db.query<{ session_id: number; title: string }>(
      "DELETE FROM interview_schedules WHERE id = $1 RETURNING session_id, title",
      [scheduleId],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "面试日程不存在");
    await audit(c.get("user").name, "interview_schedule_delete", `session:${rows[0].session_id}`, {
      schedule_id: scheduleId,
      title: rows[0].title,
    });
    return c.json({ ok: true });
  });

  // ---------- 用户管理（仅超级管理员） ----------

  app.get("/users", async (c) => {
    await ensureDefaultAdmin();
    const { rows } = await db.query(
      `SELECT id, username, name, role, title, email, feishu_open_id, status, last_login_at, created_by, created_at, updated_at,
              (lower(username) = 'admin') AS is_builtin
       FROM admin_users
       ORDER BY (lower(username) = 'admin') DESC, role DESC, created_at DESC`,
    );
    return c.json({ items: rows });
  });

  app.post("/users", async (c) => {
    const parsed = CreateUserBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "用户信息格式不正确");
    }
    const d = parsed.data;
    if (d.username.toLowerCase() === "admin") {
      return apiError(c, 422, "VALIDATION_FAILED", "admin 为系统保留超管账号名，请更换其他账号");
    }
    const actor = c.get("user").name;
    try {
      const { rows } = await db.query(
        `INSERT INTO admin_users (username, name, role, title, email, feishu_open_id, password_hash, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, username, name, role, title, email, feishu_open_id, status, last_login_at, created_by, created_at, updated_at,
                   (lower(username) = 'admin') AS is_builtin`,
        [
          d.username,
          d.name,
          d.role,
          d.title || (d.role === "super_admin" ? "超级管理员" : "HR 招聘专员"),
          d.email || null,
          d.feishu_open_id || null,
          hashPassword(d.password),
          actor,
        ],
      );
      await audit(actor, "user_create", `user:${rows[0].id}`, { username: d.username, name: d.name, role: d.role, title: d.title });
      return c.json({ user: rows[0] }, 201);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        return apiError(c, 409, "CONFLICT", "该登录账号已存在，请更换账号名");
      }
      throw err;
    }
  });

  app.patch("/users/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "用户不存在");
    const parsed = PatchUserBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "更新参数不正确");
    }
    const d = parsed.data;
    const me = c.get("user");
    const targetRes = await db.query<{ id: number; username: string; role: AdminRole }>(
      "SELECT id, username, role FROM admin_users WHERE id = $1 LIMIT 1",
      [id],
    );
    const target = targetRes.rows[0];
    if (!target) return apiError(c, 404, "NOT_FOUND", "用户不存在");

    const isSelf = me.id === id;
    const isBuiltin = target.username.toLowerCase() === "admin";
    if ((isSelf || isBuiltin) && d.status === "disabled") {
      return apiError(c, 409, "BAD_REQUEST", isBuiltin ? "系统内置超级管理员不可停用" : "不能停用当前正在登录的账号");
    }
    if ((isSelf || isBuiltin) && d.role && d.role !== "super_admin") {
      return apiError(c, 409, "BAD_REQUEST", isBuiltin ? "系统内置超级管理员不可降级角色" : "不能降级当前正在登录的账号角色");
    }
    if (isSelf && d.password) {
      return apiError(c, 400, "BAD_REQUEST", "修改当前登录账号的密码请使用「修改密码」功能并验证当前密码");
    }

    const pwdHash = d.password ? hashPassword(d.password) : null;
    const { rows } = await db.query(
      `UPDATE admin_users
       SET name = COALESCE($2, name),
           role = COALESCE($3, role),
           title = COALESCE($4, title),
           email = CASE WHEN $5::boolean THEN $6 ELSE email END,
           feishu_open_id = CASE WHEN $7::boolean THEN $8 ELSE feishu_open_id END,
           status = COALESCE($9, status),
           password_hash = COALESCE($10, password_hash),
           updated_at = now()
       WHERE id = $1
       RETURNING id, username, name, role, title, email, feishu_open_id, status, last_login_at, created_by, created_at, updated_at,
                 password_hash, (lower(username) = 'admin') AS is_builtin`,
      [
        id,
        d.name ?? null,
        d.role ?? null,
        d.title ?? null,
        d.email !== undefined,
        d.email || null,
        d.feishu_open_id !== undefined,
        d.feishu_open_id || null,
        d.status ?? null,
        pwdHash,
      ],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "用户不存在");
    const { password_hash: updatedPasswordHash, ...publicUser } = rows[0] as Record<string, unknown> & {
      id: number;
      username: string;
      name: string;
      role: AdminRole;
      title: string;
      password_hash: string;
    };
    if (isSelf && me.via !== "cli") {
      setSessionCookie(
        c,
        secret,
        {
          id: Number(publicUser.id),
          username: publicUser.username,
          name: publicUser.name,
          role: publicUser.role,
          title: publicUser.title,
          via: me.via,
        },
        secure,
        Date.now(),
        passwordVersion(secret, updatedPasswordHash),
      );
    }
    await audit(me.name, "user_update", `user:${id}`, {
      username: target.username,
      role: d.role,
      title: d.title,
      status: d.status,
      password_reset: Boolean(d.password),
      self: isSelf,
    });
    return c.json({ user: publicUser });
  });

  app.delete("/users/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "用户不存在");
    const me = c.get("user");
    if (me.id === id) return apiError(c, 409, "BAD_REQUEST", "不能删除当前正在登录的账号");
    const existing = await db.query<{ username: string; name: string }>(
      "SELECT username, name FROM admin_users WHERE id = $1 LIMIT 1",
      [id],
    );
    if (!existing.rows[0]) return apiError(c, 404, "NOT_FOUND", "用户不存在");
    if (existing.rows[0].username.toLowerCase() === "admin") {
      return apiError(c, 409, "BAD_REQUEST", "系统内置超级管理员账号不可删除");
    }
    const { rows } = await db.query<{ username: string; name: string }>(
      "DELETE FROM admin_users WHERE id = $1 RETURNING username, name",
      [id],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "用户不存在");
    await audit(me.name, "user_delete", `user:${id}`, rows[0]);
    return c.json({ ok: true });
  });

  // ---------- 飞书机器人管理（查看全员开放，增删改测试推送仅超级管理员） ----------

  app.get("/bots", async (c) => {
    const [botsRes, logsRes, schedRes] = await Promise.all([
      db.query("SELECT * FROM feishu_bots ORDER BY enabled DESC, created_at DESC"),
      db.query(
        `SELECT l.*, b.name AS bot_name
         FROM bot_push_logs l
         LEFT JOIN feishu_bots b ON b.id = l.bot_id
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 30`,
      ),
      db.query(
        `SELECT isch.*, s.name AS candidate_name, s.code AS candidate_code, b.name AS bot_name
         FROM interview_schedules isch
         JOIN sessions s ON s.id = isch.session_id
         LEFT JOIN feishu_bots b ON b.id = isch.bot_id
         ORDER BY isch.start_at DESC
         LIMIT 50`,
      ),
    ]);
    const isSuper = c.get("user").role === "super_admin";
    return c.json({
      items: botsRes.rows.map((r) => sanitizeBotRow(r as Record<string, unknown>, isSuper)),
      logs: isSuper ? logsRes.rows : [],
      schedules: schedRes.rows,
    });
  });

  app.post("/bots", requireSuperAdmin(), async (c) => {
    const parsed = CreateBotBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "机器人配置格式不正确");
    }
    const d = parsed.data;
    const actor = c.get("user").name;
    const { rows } = await db.query(
      `INSERT INTO feishu_bots
         (name, webhook_url, webhook_secret_enc, app_id, app_secret_enc, calendar_id,
          enabled, notify_on_score, daily_report_enabled, daily_report_time, calendar_sync_enabled, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        d.name,
        d.webhook_url,
        d.webhook_secret ? encrypt(d.webhook_secret, config.CONTACT_ENC_KEY) : null,
        d.app_id || null,
        d.app_secret ? encrypt(d.app_secret, config.CONTACT_ENC_KEY) : null,
        d.calendar_id || null,
        d.enabled,
        d.notify_on_score,
        d.daily_report_enabled,
        d.daily_report_time,
        d.calendar_sync_enabled,
        actor,
      ],
    );
    await audit(actor, "bot_create", `bot:${rows[0].id}`, {
      name: d.name,
      daily_report_enabled: d.daily_report_enabled,
      daily_report_time: d.daily_report_time,
      calendar_sync_enabled: d.calendar_sync_enabled,
    });
    return c.json({ bot: sanitizeBotRow(rows[0] as Record<string, unknown>, true) }, 201);
  });

  app.patch("/bots/:id", requireSuperAdmin(), async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");
    const parsed = PatchBotBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "机器人配置格式不正确");
    }
    const d = parsed.data;
    const updateWebhookSecret = d.webhook_secret !== undefined && d.webhook_secret !== "";
    const clearWebhookSecret = d.webhook_secret === null;
    const updateAppSecret = d.app_secret !== undefined && d.app_secret !== "";
    const clearAppSecret = d.app_secret === null;

    const { rows } = await db.query(
      `UPDATE feishu_bots
       SET name = COALESCE($2, name),
           webhook_url = COALESCE($3, webhook_url),
           webhook_secret_enc = CASE WHEN $4::boolean THEN NULL WHEN $5::boolean THEN $6 ELSE webhook_secret_enc END,
           app_id = CASE WHEN $7::boolean THEN $8 ELSE app_id END,
           app_secret_enc = CASE WHEN $9::boolean THEN NULL WHEN $10::boolean THEN $11 ELSE app_secret_enc END,
           calendar_id = CASE WHEN $12::boolean THEN $13 ELSE calendar_id END,
           enabled = COALESCE($14, enabled),
           notify_on_score = COALESCE($15, notify_on_score),
           daily_report_enabled = COALESCE($16, daily_report_enabled),
           daily_report_time = COALESCE($17, daily_report_time),
           calendar_sync_enabled = COALESCE($18, calendar_sync_enabled),
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        d.name ?? null,
        d.webhook_url ?? null,
        clearWebhookSecret,
        updateWebhookSecret,
        updateWebhookSecret ? encrypt(d.webhook_secret!, config.CONTACT_ENC_KEY) : null,
        d.app_id !== undefined,
        d.app_id || null,
        clearAppSecret,
        updateAppSecret,
        updateAppSecret ? encrypt(d.app_secret!, config.CONTACT_ENC_KEY) : null,
        d.calendar_id !== undefined,
        d.calendar_id || null,
        d.enabled ?? null,
        d.notify_on_score ?? null,
        d.daily_report_enabled ?? null,
        d.daily_report_time ?? null,
        d.calendar_sync_enabled ?? null,
      ],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");
    await audit(c.get("user").name, "bot_update", `bot:${id}`, { name: d.name, enabled: d.enabled });
    return c.json({ bot: sanitizeBotRow(rows[0] as Record<string, unknown>, true) });
  });

  app.delete("/bots/:id", requireSuperAdmin(), async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");
    const { rows } = await db.query<{ name: string }>("DELETE FROM feishu_bots WHERE id = $1 RETURNING name", [id]);
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");
    await audit(c.get("user").name, "bot_delete", `bot:${id}`, { name: rows[0].name });
    return c.json({ ok: true });
  });

  app.post("/bots/:id/test", requireSuperAdmin(), async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");
    const { rows } = await db.query<BotRecord>("SELECT * FROM feishu_bots WHERE id = $1", [id]);
    const bot = rows[0];
    if (!bot) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");

    const actor = c.get("user").name;
    const whSecret = decryptOptional(bot.webhook_secret_enc, config.CONTACT_ENC_KEY);
    const appSecret = decryptOptional(bot.app_secret_enc, config.CONTACT_ENC_KEY);

    try {
      await sendWebhook(bot.webhook_url, whSecret, buildTestCard(bot.name, `${config.publicBaseUrl}/admin`), deps.fetchFn);
      let calendarChecked = false;
      if (bot.calendar_sync_enabled && bot.app_id && appSecret) {
        await getTenantAccessToken(bot.app_id, appSecret, deps.fetchFn);
        calendarChecked = true;
      }
      const msg = calendarChecked ? "Webhook 推送与飞书日历凭证校验均通过" : "Webhook 测试卡片已成功发送";
      await db.query(
        "UPDATE feishu_bots SET last_test_status = 'ok', last_test_at = now(), last_error = NULL, updated_at = now() WHERE id = $1",
        [id],
      );
      await logBotPush(db, { botId: id, kind: "test", status: "ok", summary: msg, actor });
      return c.json({ ok: true, calendar_checked: calendarChecked, message: msg });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await db.query(
        "UPDATE feishu_bots SET last_test_status = 'failed', last_test_at = now(), last_error = $2, updated_at = now() WHERE id = $1",
        [id, msg],
      );
      await logBotPush(db, { botId: id, kind: "test", status: "failed", summary: "连通性测试失败", error: msg, actor });
      return apiError(c, 502, "FEISHU_ERROR", msg);
    }
  });

  app.post("/bots/:id/push-daily", requireSuperAdmin(), async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");
    const { rows } = await db.query<BotRecord>("SELECT * FROM feishu_bots WHERE id = $1", [id]);
    const bot = rows[0];
    if (!bot) return apiError(c, 404, "NOT_FOUND", "飞书机器人不存在");

    try {
      const report = await pushDailyReportToBot(db, config, bot, c.get("user").name, deps.fetchFn);
      await audit(c.get("user").name, "bot_push_daily", `bot:${id}`, { date: report.date });
      return c.json({ ok: true, report });
    } catch (err) {
      return apiError(c, 502, "FEISHU_ERROR", err instanceof Error ? err.message : "日报推送失败");
    }
  });

  // ---------- CLI 设备授权管理（仅超级管理员 / 已授权永久 CLI 设备） ----------

  app.get("/cli/devices", async (c) => {
    const { rows } = await db.query(
      `SELECT id, device_code, name, hostname, platform, status, token_prefix, role,
              approved_by, approved_at, revoked_by, revoked_at, pair_expires_at, expires_at,
              last_used_at, last_ip, created_at
       FROM cli_devices
       ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, created_at DESC
       LIMIT 100`,
    );
    return c.json({ items: rows });
  });

  app.post("/cli/devices/:code/approve", async (c) => {
    const rawParam = c.req.param("code").trim();
    const isId = /^\d+$/.test(rawParam);
    const { rows } = await db.query<{ id: number; device_code: string; name: string; status: string; pair_expires_at: Date }>(
      isId
        ? "SELECT id, device_code, name, status, pair_expires_at FROM cli_devices WHERE id = $1"
        : "SELECT id, device_code, name, status, pair_expires_at FROM cli_devices WHERE device_code = $1",
      [isId ? Number(rawParam) : rawParam.toUpperCase()],
    );
    const dev = rows[0];
    if (!dev) return apiError(c, 404, "NOT_FOUND", "待审批设备不存在");
    if (dev.status !== "pending") return apiError(c, 409, "CONFLICT", "该设备当前不处于待审批状态");
    if (dev.pair_expires_at.getTime() < Date.now()) return apiError(c, 410, "EXPIRED", "该配对短码已超时，请重新发起配对");

    const rawToken = `lkh_${randomToken(32)}`;
    const tokenHash = sha256Hex(rawToken);
    const tokenPrefix = rawToken.slice(0, 12);
    const claimEnc = encrypt(rawToken, config.CONTACT_ENC_KEY);
    const actor = c.get("user").name;

    const updated = await db.query(
      `UPDATE cli_devices
       SET status = 'active', role = 'super_admin', token_hash = $2, token_prefix = $3,
           pending_claim_token_enc = $4, approved_by = $5, approved_at = now(), expires_at = NULL
       WHERE id = $1
       RETURNING id, device_code, name, hostname, platform, status, token_prefix, role, approved_by, approved_at, expires_at, created_at`,
      [dev.id, tokenHash, tokenPrefix, claimEnc, actor],
    );
    await audit(actor, "cli_device_approve", `device:${dev.id}`, { device_code: dev.device_code, name: dev.name, permanent: true });
    return c.json({ device: updated.rows[0] });
  });

  app.post("/cli/devices/:code/reject", async (c) => {
    const rawParam = c.req.param("code").trim();
    const isId = /^\d+$/.test(rawParam);
    const { rows } = await db.query<{ id: number; device_code: string; name: string }>(
      isId
        ? "UPDATE cli_devices SET status = 'rejected', pending_claim_token_enc = NULL WHERE id = $1 AND status = 'pending' RETURNING id, device_code, name"
        : "UPDATE cli_devices SET status = 'rejected', pending_claim_token_enc = NULL WHERE device_code = $1 AND status = 'pending' RETURNING id, device_code, name",
      [isId ? Number(rawParam) : rawParam.toUpperCase()],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "未找到待审批的配对设备");
    await audit(c.get("user").name, "cli_device_reject", `device:${rows[0].id}`, rows[0]);
    return c.json({ ok: true });
  });

  app.post("/cli/devices/:id/revoke", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "设备不存在");
    const actor = c.get("user").name;
    const { rows } = await db.query<{ device_code: string; name: string }>(
      `UPDATE cli_devices
       SET status = 'revoked', pending_claim_token_enc = NULL, revoked_by = $2, revoked_at = now()
       WHERE id = $1 AND status = 'active'
       RETURNING device_code, name`,
      [id, actor],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "设备不存在或已被吊销");
    await audit(actor, "cli_device_revoke", `device:${id}`, rows[0]);
    return c.json({ ok: true });
  });

  // ---------- 前端页面零停机线上发布与秒级回滚 ----------

  app.get("/web/releases", async (c) => {
    const { rows } = await db.query(
      `SELECT id, release_no, note, manifest, file_count, total_bytes, bundle_sha256, is_active, created_by, created_at
       FROM web_releases
       ORDER BY id DESC
       LIMIT 50`,
    );
    const active = rows.find((r) => r.is_active);
    return c.json({ active_release_no: active?.release_no ?? null, items: rows });
  });

  app.post(
    "/web/releases",
    bodyLimit({ maxSize: 15 * 1024 * 1024, onError: (c) => apiError(c, 413, "BAD_REQUEST", "页面发布包超过 15 MB 上限") }),
    async (c) => {
      const parsed = WebReleaseBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "发布包格式不正确");
      }
      const actor = c.get("user").name;
      try {
        const release = await createWebRelease(db, {
          note: parsed.data.note,
          files: parsed.data.files,
          actor,
        });
        await audit(actor, "web_release_deploy", `release:${release.release_no}`, {
          note: release.note,
          file_count: release.file_count,
          total_bytes: release.total_bytes,
          bundle_sha256: release.bundle_sha256,
        });
        return c.json({ release }, 201);
      } catch (err) {
        return apiError(c, 422, "VALIDATION_FAILED", err instanceof Error ? err.message : "页面发布校验失败");
      }
    },
  );

  app.post("/web/releases/:releaseNo/rollback", async (c) => {
    const releaseNo = c.req.param("releaseNo").trim();
    const actor = c.get("user").name;
    try {
      const result = await rollbackWebRelease(db, releaseNo);
      await audit(actor, "web_release_rollback", `release:${releaseNo}`, result);
      return c.json({ ok: true, ...result });
    } catch (err) {
      return apiError(c, 404, "NOT_FOUND", err instanceof Error ? err.message : "回滚失败");
    }
  });

  // ---------- 代码 / 面试协议迭代发布与回滚 ----------

  app.get("/code/releases", async (c) => {
    const { rows } = await db.query(
      `SELECT id, release_no, kind, note, version, git_commit, git_branch, checksum, check_summary, is_active, created_by, created_at
       FROM code_releases
       ORDER BY id DESC
       LIMIT 50`,
    );
    const activeBrief = rows.find((r) => r.kind === "brief" && r.is_active);
    return c.json({ active_brief_release_no: activeBrief?.release_no ?? null, items: rows });
  });

  app.post("/code/releases", async (c) => {
    const parsed = CodeReleaseBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "代码发布参数不正确");
    }
    const d = parsed.data;
    if (d.kind === "brief" && (!d.payload || !d.payload.trim())) {
      return apiError(c, 422, "VALIDATION_FAILED", "发布面试协议更新时必须提供 payload 内容");
    }
    const actor = c.get("user").name;
    const releaseNo = makeReleaseNo("CODE");
    const checksum = d.checksum || (d.payload ? sha256Hex(d.payload) : "");
    const version =
      d.version || (d.payload ? (/^version:\s*(.+)$/m.exec(d.payload)?.[1]?.trim() ?? "") : "");

    const release = await withTx(db, async (tx) => {
      if (d.kind === "brief") {
        await tx.query("UPDATE code_releases SET is_active = false WHERE kind = 'brief' AND is_active = true");
      }
      const { rows } = await tx.query(
        `INSERT INTO code_releases
           (release_no, kind, note, version, git_commit, git_branch, checksum, check_summary, payload, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, release_no, kind, note, version, git_commit, git_branch, checksum, check_summary, is_active, created_by, created_at`,
        [
          releaseNo,
          d.kind,
          d.note,
          version,
          d.git_commit,
          d.git_branch,
          checksum,
          JSON.stringify(d.check_summary),
          d.payload ?? null,
          d.kind === "brief",
          actor,
        ],
      );
      return rows[0];
    });
    await audit(actor, "code_release_create", `code:${releaseNo}`, { kind: d.kind, note: d.note, version, git_commit: d.git_commit });
    return c.json({ release }, 201);
  });

  app.post("/code/releases/:releaseNo/rollback", async (c) => {
    const releaseNo = c.req.param("releaseNo").trim();
    const actor = c.get("user").name;
    if (releaseNo === "disk" || releaseNo === "default") {
      await db.query("UPDATE code_releases SET is_active = false WHERE kind = 'brief' AND is_active = true");
      await audit(actor, "code_release_rollback", "code:disk", { active_brief_release_no: null });
      return c.json({ ok: true, active_brief_release_no: null });
    }
    const target = await db.query<{ id: number; kind: string }>("SELECT id, kind FROM code_releases WHERE release_no = $1", [releaseNo]);
    if (!target.rows[0] || target.rows[0].kind !== "brief") {
      return apiError(c, 404, "NOT_FOUND", `可回滚的协议版本 ${releaseNo} 不存在`);
    }
    await withTx(db, async (tx) => {
      await tx.query("UPDATE code_releases SET is_active = false WHERE kind = 'brief' AND is_active = true");
      await tx.query("UPDATE code_releases SET is_active = true WHERE id = $1", [target.rows[0]!.id]);
    });
    await audit(actor, "code_release_rollback", `code:${releaseNo}`, { active_brief_release_no: releaseNo });
    return c.json({ ok: true, active_brief_release_no: releaseNo });
  });

  // ---------- 阿里云短信通道与个人 AI 面试报告管理 ----------

  app.get("/settings/sms-report", async (c) => {
    const [{ stored, updated_by, updated_at }, statsRes] = await Promise.all([
      getSmsReportConfigWithMeta(db),
      db
        .query<{
          reports_ready: number;
          reports_viewed: number;
          coop_count: number;
          sms_scheduled: number;
          sms_sent: number;
          sms_delivered: number;
          sms_failed: number;
          sms_dry_run: number;
          sms_skipped_no_phone: number;
          today_count: number;
        }>(
          `SELECT
             (SELECT count(*) FROM candidate_reports WHERE status = 'ready')::int AS reports_ready,
             (SELECT count(*) FROM candidate_reports WHERE view_count > 0)::int AS reports_viewed,
             (SELECT count(*) FROM candidate_reports WHERE coop_interest = true)::int AS coop_count,
             (SELECT count(*) FROM sms_notifications WHERE status = 'scheduled')::int AS sms_scheduled,
             (SELECT count(*) FROM sms_notifications WHERE status IN ('sent', 'delivered'))::int AS sms_sent,
             (SELECT count(*) FROM sms_notifications WHERE status = 'delivered')::int AS sms_delivered,
             (SELECT count(*) FROM sms_notifications WHERE status = 'failed')::int AS sms_failed,
             (SELECT count(*) FROM sms_notifications WHERE status = 'dry_run')::int AS sms_dry_run,
             (SELECT count(*) FROM sms_notifications WHERE status = 'skipped_no_phone')::int AS sms_skipped_no_phone,
             (SELECT count(*) FROM sms_notifications
               WHERE status IN ('scheduled', 'sending', 'sent', 'delivered', 'dry_run')
                 AND (timezone('Asia/Shanghai', created_at))::date = (timezone('Asia/Shanghai', now()))::date)::int AS today_count`,
        )
        .catch(() => ({
          rows: [
            {
              reports_ready: 0,
              reports_viewed: 0,
              coop_count: 0,
              sms_scheduled: 0,
              sms_sent: 0,
              sms_delivered: 0,
              sms_failed: 0,
              sms_dry_run: 0,
              sms_skipped_no_phone: 0,
              today_count: 0,
            },
          ],
        })),
    ]);

    return c.json({
      config: toPublicSmsReportConfig(stored, { updated_by, updated_at }),
      can_edit: c.get("user").role === "super_admin",
      public_base_url: config.publicBaseUrl,
      stats: statsRes.rows[0],
    });
  });

  app.put("/settings/sms-report", requireSuperAdmin(), async (c) => {
    const parsed = SmsReportConfigPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "短信与报告配置参数不正确");
    }
    const actor = c.get("user").name;
    const updated = await updateSmsReportConfig(db, config, parsed.data, actor);
    await audit(actor, "sms_report_config_update", "system:sms_report_config", {
      enabled: updated.enabled,
      dry_run: updated.dry_run,
      template_mode: updated.template_mode,
      delay_minutes: updated.delay_minutes,
      quiet_hours_enabled: updated.quiet_hours_enabled,
      daily_limit: updated.daily_limit,
      trigger_stages: updated.trigger_stages,
    });
    return c.json({ ok: true, config: updated });
  });

  const TestSmsBody = z.object({
    phone: z.string().trim().min(1, "请填写测试手机号"),
    name: z.string().trim().max(20).optional().default("林晓"),
    job_title: z.string().trim().max(30).optional().default("GEO运营"),
    // 允许测试尚未点击保存的临时参数（留空则回落数据库已保存凭据）
    access_key_id: z.string().trim().max(128).optional(),
    access_key_secret: z.string().trim().max(256).optional(),
    sign_name: z.string().trim().max(32).optional(),
    template_code: z.string().trim().max(64).optional(),
    template_mode: z.enum(["link", "nolink"]).optional(),
    endpoint: z.string().trim().max(128).optional(),
    report_domain: z.string().trim().max(128).optional(),
  });

  app.post("/settings/sms-report/test", requireSuperAdmin(), async (c) => {
    const parsed = TestSmsBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "请填写正确的测试手机号");
    }
    const normPhone = normalizePhone(parsed.data.phone);
    if (!isValidCnPhone(normPhone)) {
      return apiError(c, 422, "VALIDATION_FAILED", "请输入有效的 11 位中国大陆手机号");
    }
    const stored = await getSmsReportConfig(db);
    const akId = parsed.data.access_key_id?.trim() || stored.access_key_id;
    const akSecret = parsed.data.access_key_secret?.trim() || decryptSmsSecret(stored, config);
    const signName = parsed.data.sign_name?.trim() || stored.sign_name;
    const templateCode = parsed.data.template_code?.trim() || stored.template_code;
    const templateMode = parsed.data.template_mode || stored.template_mode;
    const endpoint = parsed.data.endpoint?.trim() || stored.endpoint;
    const reportDomain = parsed.data.report_domain?.trim() || stored.report_domain;

    const built = buildPassSmsContent({
      name: parsed.data.name,
      jobTitle: parsed.data.job_title,
      shareToken: "demo8k2m9a",
      templateMode,
      signName,
      reportDomain,
      publicBaseUrl: config.publicBaseUrl,
    });

    if (!akId || !akSecret || !signName || !templateCode) {
      return apiError(
        c,
        422,
        "VALIDATION_FAILED",
        "请先填写完整的阿里云 AccessKey ID、AccessKey Secret、短信签名与模板代码后再发送测试短信",
      );
    }

    try {
      const result = await sendAliyunSms(
        {
          accessKeyId: akId,
          accessKeySecret: akSecret,
          endpoint,
          phoneNumber: normPhone,
          signName,
          templateCode,
          templateParam: built.templateParams,
          outId: `hire-test-${Date.now()}`,
        },
        deps.fetchFn,
      );
      await audit(c.get("user").name, "sms_test_send", `phone:${maskPhone(normPhone)}`, {
        ok: result.ok,
        code: result.code,
        biz_id: result.bizId,
        request_id: result.requestId,
      });
      return c.json({
        ok: result.ok,
        code: result.code,
        message: result.message,
        biz_id: result.bizId,
        request_id: result.requestId,
        rendered_preview: built.renderedPreview,
        char_count: built.charCount,
        segment_count: built.segmentCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return apiError(c, 502, "INTERNAL_ERROR", `调用阿里云短信接口失败：${msg}`);
    }
  });

  app.get("/sms-logs", async (c) => {
    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") || 60) || 60));
    const status = c.req.query("status")?.trim() || null;
    const { rows } = await db.query(
      `SELECT n.*,
              s.name AS candidate_name,
              s.code AS candidate_code,
              s.job_id,
              COALESCE(j.title, s.job_id) AS job_title,
              cr.share_token AS report_share_token,
              COALESCE(cr.view_count, 0)::int AS report_view_count,
              COALESCE(cr.coop_interest, false) AS coop_interest,
              COALESCE(cr.coop_tags, '{}'::text[]) AS coop_tags
       FROM sms_notifications n
       JOIN sessions s ON s.id = n.session_id
       LEFT JOIN jobs j ON j.id = s.job_id
       LEFT JOIN candidate_reports cr ON cr.session_id = n.session_id
       WHERE ($1::text IS NULL OR $1 = 'all' OR n.status = $1)
       ORDER BY n.id DESC
       LIMIT $2`,
      [status, limit],
    );
    return c.json({ items: rows });
  });

  app.post("/sms-logs/:nid/sync-receipt", async (c) => {
    const nid = Number(c.req.param("nid"));
    if (!Number.isInteger(nid)) return apiError(c, 404, "NOT_FOUND", "短信记录不存在");
    const res = await syncSmsReceipt(db, config, nid, { fetchFn: deps.fetchFn });
    return c.json(res);
  });

  app.post("/candidates/:id/report/generate", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const rawBody = (await c.req.json().catch(() => ({}))) as { force?: boolean };
    const report = await generateAndSaveCandidateReport(db, config, id, {
      force: Boolean(rawBody?.force),
      fetchFn: deps.fetchFn,
    });
    if (!report) {
      return apiError(c, 422, "VALIDATION_FAILED", "该候选人尚未完成 AI 初面评分，暂无法生成个人成长报告");
    }
    await audit(c.get("user").name, "candidate_report_generate", `session:${id}`, {
      share_token: report.share_token,
      version: report.version,
      model: report.model,
    });
    return c.json({
      ok: true,
      report: {
        share_token: report.share_token,
        report_url: `${config.publicBaseUrl}/r/${report.share_token}`,
        status: report.status,
        version: report.version,
        model: report.model,
        view_count: report.view_count,
        coop_interest: report.coop_interest,
        coop_tags: report.coop_tags,
        updated_at: report.updated_at,
      },
    });
  });

  app.post("/candidates/:id/sms/send-now", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const actor = c.get("user").name;

    // 优先执行已存在的 scheduled 记录；否则新建一条立即发送记录
    const schedRes = await db.query<{ id: number }>(
      "SELECT id FROM sms_notifications WHERE session_id = $1 AND status = 'scheduled' ORDER BY id DESC LIMIT 1",
      [id],
    );
    let notificationId = schedRes.rows[0]?.id ? Number(schedRes.rows[0].id) : null;

    if (!notificationId) {
      const cfg = await getSmsReportConfig(db);
      const sess = await db.query<{ contact_enc: string; rejected_stage: string | null }>(
        `SELECT s.contact_enc, r.rejected_stage
         FROM sessions s
         LEFT JOIN reviews r ON r.session_id = s.id
         WHERE s.id = $1 LIMIT 1`,
        [id],
      );
      if (!sess.rows[0]) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
      const plainPhone = normalizePhone(tryDecrypt(sess.rows[0].contact_enc));
      if (!isValidCnPhone(plainPhone)) {
        return apiError(c, 422, "VALIDATION_FAILED", "该候选人尚未识别到有效 11 位手机号，无法发送短信（可复制报告短链手动发送）");
      }
      try {
        const ins = await db.query<{ id: number }>(
          `INSERT INTO sms_notifications
             (session_id, trigger_stage, phone_mask, status, template_mode, template_code, scheduled_at, triggered_by)
           VALUES ($1, $2, $3, 'scheduled', $4, $5, now(), $6)
           RETURNING id`,
          [id, sess.rows[0].rejected_stage || "agent_done", maskPhone(plainPhone), cfg.template_mode, cfg.template_code, actor],
        );
        notificationId = Number(ins.rows[0]!.id);
      } catch (err) {
        if ((err as { code?: string }).code === "23505") {
          return apiError(c, 409, "CONFLICT", "该候选人已有待发或发送中的短信任务，请稍候刷新查看结果");
        }
        throw err;
      }
    }

    const result = await executeSmsNotification(db, config, notificationId, {
      manualTrigger: true,
      fetchFn: deps.fetchFn,
    });
    await audit(actor, "sms_send_now", `session:${id}`, {
      notification_id: notificationId,
      status: result.status,
      message: result.message,
    });
    return c.json({ ok: result.status === "sent" || result.status === "delivered" || result.status === "dry_run", notification_id: notificationId, ...result });
  });

  app.post("/candidates/:id/sms/cancel", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) return apiError(c, 404, "NOT_FOUND", "候选人不存在");
    const actor = c.get("user").name;
    const count = await cancelScheduledSmsForSession(db, id, `由 ${actor} 在后台手动取消发送`);
    await audit(actor, "sms_cancel", `session:${id}`, { cancelled_count: count });
    return c.json({ ok: true, cancelled_count: count });
  });

  // ---------- 审计日志查询 ----------

  app.get("/audit", async (c) => {
    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") || 50) || 50));
    const action = c.req.query("action")?.trim() || null;
    const actor = c.req.query("actor")?.trim() || null;
    const { rows } = await db.query(
      `SELECT id, actor, action, target, detail, at
       FROM audit_logs
       WHERE ($1::text IS NULL OR action = $1)
         AND ($2::text IS NULL OR strpos(lower(actor), lower($2)) > 0)
       ORDER BY id DESC
       LIMIT $3`,
      [action, actor, limit],
    );
    return c.json({ items: rows });
  });

  return {
    app,
    currentUser: (c: Parameters<typeof currentUser>[0]) => currentUser(c, secret),
    resolveActiveUser: (c: Parameters<typeof currentUser>[0]) => resolveActiveUser(c, secret, db, secure, config.TRUST_PROXY),
  };
}
