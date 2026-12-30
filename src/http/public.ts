import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { z } from "zod";
import {
  CoopInterestBodySchema,
  ReportFeedbackBodySchema,
  ResultLookupBodySchema,
} from "../contracts/candidate-report.js";
import { EFFECTIVE_STAGE_SQL, type FunnelStatus, type RejectStage } from "../contracts/funnel.js";
import { validateSubmission, type Submission } from "../contracts/submission.js";
import { withTx } from "../db/pool.js";
import { getSmsReportConfig, maskPhone } from "../services/aliyun-sms.js";
import { fullPrompt, shortPrompt } from "../services/brief.js";
import {
  buildOpeningParagraphsForStage,
  buildStageConclusionForStage,
  generateAndSaveCandidateReport,
  type StoredCandidateReport,
} from "../services/candidate-report.js";
import { decrypt, encrypt, generateCode, hmac, randomToken } from "../services/crypto.js";
import { getJobById, resolveJobBrief } from "../services/jobs.js";
import { computePhoneHash, isValidCnPhone, normalizeCandidateName, normalizePhone } from "../services/phone.js";
import { RateLimiter } from "../services/ratelimit.js";
import {
  buildTextResumeFilename,
  createResumeUploadToken,
  MAX_ATTACHMENT_BYTES,
  MAX_PUBLIC_ATTACHMENTS_PER_SESSION,
  validateResumeUploadFile,
  verifyResumeUploadToken,
  type AttachmentSource,
} from "../services/resume-intake.js";
import { getSystemSettings } from "../services/settings.js";
import { enqueue } from "../worker/queue.js";
import { apiError, clientIp, type AppDeps } from "./context.js";

const ClaimBody = z
  .object({
    job: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .regex(/^[a-z0-9][a-z0-9-]{1,47}$/, "岗位标识格式不正确")
      .default("geo-ops"),
    name: z.string().trim().min(1, "请填写姓名").max(40),
    phone: z.string().trim().max(80).optional(),
    contact: z.string().trim().max(80).optional(),
    education: z.string().trim().max(40).optional().default(""),
    agree_privacy: z.literal(true),
  })
  .refine((v) => Boolean((v.phone && v.phone.trim()) || (v.contact && v.contact.trim())), {
    path: ["phone"],
    message: "请填写手机号",
  });

const StartBody = z
  .object({
    client: z.string().trim().max(64).optional(),
    model: z.string().trim().max(64).optional(),
  })
  .default({});

const HOUR = 3600_000;
const MAX_JSON_SUBMISSION_BYTES = 512 * 1024; // 512 KB（兼容带文本简历与完整对话流的 JSON）

interface SessionRow {
  id: number;
  job_id: string;
  name?: string;
  status: string;
  source?: string;
  nonce: string | null;
  expires_at: Date;
  resume_analysis?: unknown;
}

interface MatchedSessionRow {
  id: number;
  code: string;
  status: string;
  education: string;
  expires_at: Date;
}

function collectMultipartFiles(body: Record<string, unknown>): File[] {
  const out: File[] = [];
  for (const key of ["resume", "file", "files"]) {
    const val = body[key];
    if (val instanceof File) {
      out.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (item instanceof File) out.push(item);
      }
    }
  }
  return out;
}

export function publicApi(deps: AppDeps) {
  const { db, config } = deps;
  const app = new Hono();
  const claimLimiter = new RateLimiter(config.CLAIM_LIMIT_PER_DAY, 24 * HOUR);
  const startLimiter = new RateLimiter(30, HOUR);
  const resumeLimiter = new RateLimiter(15, HOUR);
  const submitLimiter = new RateLimiter(20, HOUR);
  const lookupLimiter = new RateLimiter(12, 10 * 60_000);
  const feedbackLimiter = new RateLimiter(30, HOUR);
  const ip = (c: Parameters<typeof clientIp>[0]) => clientIp(c, config.TRUST_PROXY);

  // 候选人的 AI 工作台从任意来源调用
  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["content-type", "x-submit-via", "x-resume-token"],
    }),
  );

  /** 公开岗位基本信息（供候选人页与外部查询） */
  app.get("/jobs/:slug", async (c) => {
    const slug = c.req.param("slug").trim().toLowerCase();
    const jobRow = await getJobById(db, slug);
    if (!jobRow || jobRow.status !== "active") {
      return apiError(c, 404, "NOT_FOUND", "招聘岗位不存在或已下线");
    }
    return c.json({
      id: jobRow.id,
      title: jobRow.title,
      code_prefix: jobRow.code_prefix,
      department: jobRow.department,
      location: jobRow.location,
      employment_type: jobRow.employment_type,
      summary: jobRow.summary,
      host_name: jobRow.host_name,
      host_title: jobRow.host_title,
      brief_url: `${config.publicBaseUrl}/i/${jobRow.id}/brief.md`,
      page_url: `${config.publicBaseUrl}/${jobRow.id}`,
    });
  });

  /** 公开面试入口配置（当前面试模式：open / resume_first） */
  app.get("/config", async (c) => {
    const settings = await getSystemSettings(db);
    return c.json({ interview_mode: settings.interview_mode });
  });

  app.post("/sessions", async (c) => {
    if (!claimLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "今天领取次数过多，请明天再试");
    const parsed = ClaimBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(
        c,
        422,
        "VALIDATION_FAILED",
        "请填写姓名、手机号并同意个人信息使用说明",
        parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      );
    }

    const { job, education } = parsed.data;
    const jobRow = await getJobById(db, job);
    if (!jobRow) {
      return apiError(c, 404, "NOT_FOUND", "所选招聘岗位不存在");
    }
    if (jobRow.status !== "active") {
      return apiError(c, 403, "JOB_INACTIVE", `岗位「${jobRow.title}」当前未开放领码`);
    }
    const name = normalizeCandidateName(parsed.data.name);
    const hasExplicitPhone = parsed.data.phone !== undefined && parsed.data.phone.trim() !== "";
    const rawContact = hasExplicitPhone ? parsed.data.phone! : parsed.data.contact!;
    const normalizedContact = normalizePhone(rawContact);

    if (hasExplicitPhone && !isValidCnPhone(normalizedContact)) {
      return apiError(c, 422, "VALIDATION_FAILED", "请输入有效的 11 位中国大陆手机号", [
        { path: "phone", message: "请输入有效的 11 位手机号" },
      ]);
    }
    if (!hasExplicitPhone && normalizedContact.length < 3) {
      return apiError(c, 422, "VALIDATION_FAILED", "请填写有效的手机号", [
        { path: "contact", message: "至少 3 个字符" },
      ]);
    }

    const settings = await getSystemSettings(db);
    const pHash = computePhoneHash(config.SESSION_SECRET, normalizedContact);
    const expiresAt = new Date(Date.now() + config.CODE_TTL_DAYS * 24 * HOUR);
    const ipHash = hmac(config.SESSION_SECRET, ip(c));

    const buildSessionResponse = async (code: string, exp: Date, opts: { reclaimed?: boolean; hasResume?: boolean } = {}) => {
      const hasResume = Boolean(opts.hasResume);
      const shouldRequestResume = settings.interview_mode === "open" && !hasResume;
      const activeBrief = await resolveJobBrief(db, deps.brief, jobRow, config.publicBaseUrl, {
        interviewMode: settings.interview_mode,
      }).catch(() => deps.brief);
      const candInfo = { name, phone: normalizedContact };
      const jobInfo = { id: jobRow.id, title: jobRow.title, hostName: jobRow.host_name };
      const modeOpts = { interviewMode: settings.interview_mode, shouldRequestResume };
      return c.json(
        {
          code,
          job_id: jobRow.id,
          job_title: jobRow.title,
          expires_at: exp.toISOString(),
          brief_version: activeBrief.version,
          brief_url: `${config.publicBaseUrl}/i/${jobRow.id}/brief.md`,
          submit_url: `${config.publicBaseUrl}/submit?code=${code}`,
          resume_upload_api: `${config.publicBaseUrl}/api/v1/sessions/${code}/resume`,
          interview_mode: settings.interview_mode,
          has_resume: hasResume,
          should_request_resume: shouldRequestResume,
          prompts: {
            short: shortPrompt(config.publicBaseUrl, code, candInfo, jobInfo, modeOpts),
            full: fullPrompt(activeBrief, code, candInfo, jobInfo, modeOpts),
          },
          ...(opts.reclaimed ? { reclaimed: true } : {}),
        },
        201,
      );
    };

    // 模式一：先上传简历（定向邀约）—— 必须匹配 HR 预先上传并建档的姓名 + 手机号
    if (settings.interview_mode === "resume_first") {
      if (!pHash) {
        return apiError(c, 422, "VALIDATION_FAILED", "请输入有效的 11 位中国大陆手机号", [
          { path: "phone", message: "请输入有效的 11 位手机号" },
        ]);
      }

      const { rows } = await db.query<MatchedSessionRow>(
        `SELECT id, code, status, education, expires_at
         FROM sessions
         WHERE job_id = $1
           AND phone_hash = $2
           AND lower(regexp_replace(trim(name), '\\s+', '', 'g')) = lower(regexp_replace(trim($3), '\\s+', '', 'g'))
           AND (
             source = 'resume_upload'
             OR status IN ('submitted', 'scoring', 'scored', 'score_failed')
             OR EXISTS (SELECT 1 FROM candidate_attachments ca WHERE ca.session_id = sessions.id)
           )
         ORDER BY
           CASE status
             WHEN 'pending_claim' THEN 0
             WHEN 'issued' THEN 1
             WHEN 'started' THEN 2
             WHEN 'expired' THEN 3
             ELSE 4
           END,
           id DESC
         LIMIT 1`,
        [job, pHash, name],
      );
      const matched = rows[0];
      if (!matched) {
        return apiError(
          c,
          403,
          "RESUME_NOT_FOUND",
          "未查询到您的简历登记记录，请确认姓名与手机号与简历一致，或联系 HR 上传简历后再试",
        );
      }
      if (["submitted", "scoring", "scored", "score_failed"].includes(matched.status)) {
        return apiError(
          c,
          409,
          "ALREADY_SUBMITTED",
          `您已完成本次 AI 初面并提交记录（面试码 ${matched.code}），请耐心等待面试官反馈`,
          { code: matched.code },
        );
      }

      const now = new Date();
      const stillValid = (matched.status === "issued" || matched.status === "started") && matched.expires_at > now;
      const nextStatus = matched.status === "started" && stillValid ? "started" : "issued";
      const nextExpiresAt = stillValid ? matched.expires_at : expiresAt;
      const reclaimed = stillValid;

      await db.query(
        `UPDATE sessions
         SET status = $2,
             claimed_at = COALESCE(claimed_at, now()),
             issued_at = CASE WHEN status IN ('pending_claim', 'expired') THEN now() ELSE issued_at END,
             expires_at = $3,
             ip_hash = COALESCE(ip_hash, $4),
             education = CASE WHEN COALESCE(education, '') = '' AND $5 <> '' THEN $5 ELSE education END
         WHERE id = $1`,
        [matched.id, nextStatus, nextExpiresAt, ipHash, education],
      );
      return buildSessionResponse(matched.code, nextExpiresAt, { reclaimed, hasResume: true });
    }

    // 模式二：开放式领码 —— 若后台已提前上传同姓名+手机号的待领码简历，无缝复用该档案；否则直接新建
    if (pHash) {
      const { rows: preRows } = await db.query<MatchedSessionRow>(
        `SELECT id, code, status, education, expires_at
         FROM sessions
         WHERE job_id = $1
           AND source = 'resume_upload'
           AND status = 'pending_claim'
           AND phone_hash = $2
           AND lower(regexp_replace(trim(name), '\\s+', '', 'g')) = lower(regexp_replace(trim($3), '\\s+', '', 'g'))
         ORDER BY id DESC
         LIMIT 1`,
        [job, pHash, name],
      );
      const pre = preRows[0];
      if (pre) {
        await db.query(
          `UPDATE sessions
           SET status = 'issued',
               claimed_at = now(),
               issued_at = now(),
               expires_at = $2,
               ip_hash = $3,
               education = CASE WHEN COALESCE(education, '') = '' AND $4 <> '' THEN $4 ELSE education END
           WHERE id = $1`,
          [pre.id, expiresAt, ipHash, education],
        );
        return buildSessionResponse(pre.code, expiresAt, { reclaimed: false, hasResume: true });
      }
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateCode(jobRow.code_prefix);
      try {
        await db.query(
          `INSERT INTO sessions (code, job_id, name, contact_enc, phone_hash, education, source, claimed_at, ip_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'self_claim', now(), $7, $8)`,
          [code, job, name, encrypt(normalizedContact, config.CONTACT_ENC_KEY), pHash, education, ipHash, expiresAt],
        );
        return buildSessionResponse(code, expiresAt, { reclaimed: false, hasResume: false });
      } catch (err) {
        if ((err as { code?: string }).code !== "23505") throw err;
      }
    }
    return apiError(c, 500, "INTERNAL_ERROR", "面试码生成失败，请重试");
  });

  app.post("/sessions/:code/start", async (c) => {
    if (!startLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "请求过于频繁");
    const parsed = StartBody.safeParse(await c.req.json().catch(() => ({})));
    const body = parsed.success ? parsed.data : {};
    const code = c.req.param("code").toUpperCase();
    const { rows } = await db.query<SessionRow & { attachment_count: number }>(
      `SELECT s.id, s.job_id, s.status, s.source, s.nonce, s.expires_at,
              (SELECT count(*) FROM candidate_attachments ca WHERE ca.session_id = s.id)::int AS attachment_count
       FROM sessions s
       WHERE s.code = $1`,
      [code],
    );
    const s = rows[0];
    if (!s) return apiError(c, 404, "NOT_FOUND", "面试码不存在");
    if (!["pending_claim", "issued", "started"].includes(s.status)) {
      return s.status === "expired"
        ? apiError(c, 410, "EXPIRED", "面试码已过期，请重新领取")
        : apiError(c, 409, "ALREADY_SUBMITTED", "该面试码已提交过面试记录");
    }
    if (s.status !== "pending_claim" && s.expires_at < new Date()) return apiError(c, 410, "EXPIRED", "面试码已过期，请重新领取");

    let nonce = s.nonce;
    if (!nonce) {
      nonce = randomToken();
      await db.query(
        `UPDATE sessions SET status = 'started', nonce = $2, started_at = now(), claimed_at = COALESCE(claimed_at, now()), client_product = $3, client_model = $4
         WHERE id = $1`,
        [s.id, nonce, body.client ?? null, body.model ?? null],
      );
    }
    const [settings, jobRow] = await Promise.all([
      getSystemSettings(db),
      getJobById(db, s.job_id).catch(() => null),
    ]);
    const activeBrief = await resolveJobBrief(db, deps.brief, jobRow, config.publicBaseUrl, {
      interviewMode: settings.interview_mode,
    }).catch(() => deps.brief);
    const hasResume = s.source === "resume_upload" || Number(s.attachment_count) > 0;
    const shouldRequestResume = settings.interview_mode === "open" && !hasResume;
    return c.json({
      nonce,
      brief_version: activeBrief.version,
      interview_mode: settings.interview_mode,
      has_resume: hasResume,
      should_request_resume: shouldRequestResume,
      resume_upload_api: `${config.publicBaseUrl}/api/v1/sessions/${code}/resume`,
    });
  });

  /** 公开简历上传接口：支持提交前分步上传，以及提交后凭 24 小时 HMAC 补传令牌上传 */
  app.post(
    "/sessions/:code/resume",
    bodyLimit({ maxSize: MAX_ATTACHMENT_BYTES + 1024 * 1024, onError: (c) => apiError(c, 413, "BAD_REQUEST", "简历文件大小不能超过 10 MB") }),
    async (c) => {
      if (!resumeLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "上传过于频繁，请稍后再试");
      const code = c.req.param("code").toUpperCase();
      const body = await c.req.parseBody({ all: true }).catch(() => null);
      if (!body || typeof body !== "object") {
        return apiError(c, 400, "BAD_REQUEST", "请使用 multipart/form-data 上传简历文件");
      }
      const files = collectMultipartFiles(body as Record<string, unknown>);
      const rawFile = files[0];
      if (!rawFile) {
        return apiError(c, 422, "VALIDATION_FAILED", "请选择要上传的简历文件（字段名 file 或 resume）");
      }
      const checked = validateResumeUploadFile(rawFile);
      if (!checked.ok) {
        return apiError(c, checked.status, checked.code, checked.message);
      }

      const rawNonce = typeof (body as Record<string, unknown>).nonce === "string" ? String((body as Record<string, unknown>).nonce).trim() : "";
      const rawToken =
        c.req.header("x-resume-token")?.trim() ||
        c.req.query("rt")?.trim() ||
        (typeof (body as Record<string, unknown>).token === "string" ? String((body as Record<string, unknown>).token).trim() : "") ||
        (typeof (body as Record<string, unknown>).rt === "string" ? String((body as Record<string, unknown>).rt).trim() : "");

      const viaPaste = c.req.header("x-submit-via") === "paste";
      const buffer = Buffer.from(await rawFile.arrayBuffer());

      const outcome = await withTx(db, async (tx) => {
        const { rows } = await tx.query<SessionRow>(
          "SELECT id, job_id, status, source, nonce, expires_at FROM sessions WHERE code = $1 FOR UPDATE",
          [code],
        );
        const s = rows[0];
        if (!s) return { kind: "not_found" as const };
        if (s.status === "expired") return { kind: "expired" as const };
        const isPreSubmit = ["pending_claim", "issued", "started"].includes(s.status);
        if (isPreSubmit && s.status !== "pending_claim" && s.expires_at < new Date()) {
          return { kind: "expired" as const };
        }

        if (isPreSubmit) {
          if (s.nonce && rawNonce && rawNonce !== s.nonce) {
            return { kind: "nonce_mismatch" as const };
          }
        } else {
          // 已提交后仅允许凭有效 24 小时补传令牌补传
          const verified = verifyResumeUploadToken(config.SESSION_SECRET, rawToken, code);
          if (!verified || verified.sessionId !== Number(s.id)) {
            return { kind: "forbidden" as const };
          }
        }

        const countRes = await tx.query<{ c: number }>(
          "SELECT count(*)::int AS c FROM candidate_attachments WHERE session_id = $1",
          [s.id],
        );
        const existingCount = countRes.rows[0]?.c ?? 0;
        if (existingCount >= MAX_PUBLIC_ATTACHMENTS_PER_SESSION) {
          return { kind: "limit_reached" as const };
        }

        const source: AttachmentSource = isPreSubmit
          ? viaPaste
            ? "candidate_submit_page"
            : "candidate_ai_file"
          : "candidate_post_upload";
        const uploadedBy = isPreSubmit ? (viaPaste ? "候选人提交页上传" : "候选人 AI 提交") : "候选人补传简历";

        const { rows: attRows } = await tx.query<{
          id: number;
          filename: string;
          mime_type: string;
          size_bytes: number;
          uploaded_by: string;
          source: string;
          created_at: Date;
        }>(
          `INSERT INTO candidate_attachments (session_id, filename, mime_type, size_bytes, content, uploaded_by, source)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, filename, mime_type, size_bytes, uploaded_by, source, created_at`,
          [s.id, checked.filename, checked.mimeType, buffer.length, buffer, uploadedBy, source],
        );
        const att = attRows[0]!;

        let queuedAnalysis = false;
        if (!isPreSubmit) {
          await tx.query("UPDATE sessions SET resume_parse_status = 'pending' WHERE id = $1", [s.id]);
          await enqueue(tx, "analyze_resume", {
            session_id: Number(s.id),
            attachment_id: Number(att.id),
            rescore_if_scored: true,
          });
          queuedAnalysis = true;
        }

        return {
          kind: "ok" as const,
          attachment: att,
          attachmentCount: existingCount + 1,
          queuedAnalysis,
        };
      });

      if (outcome.kind === "not_found") return apiError(c, 404, "NOT_FOUND", "面试码不存在");
      if (outcome.kind === "expired") return apiError(c, 410, "EXPIRED", "面试码已过期，请重新领取");
      if (outcome.kind === "nonce_mismatch") return apiError(c, 403, "FORBIDDEN", "会话校验凭证不匹配");
      if (outcome.kind === "forbidden") return apiError(c, 403, "FORBIDDEN", "该面试记录已提交，需使用有效补传链接或联系 HR 协助上传简历");
      if (outcome.kind === "limit_reached") {
        return apiError(c, 422, "VALIDATION_FAILED", `单个面试最多可上传 ${MAX_PUBLIC_ATTACHMENTS_PER_SESSION} 份简历附件`);
      }

      return c.json(
        {
          attachment: outcome.attachment,
          attachment_count: outcome.attachmentCount,
          queued_analysis: outcome.queuedAnalysis,
        },
        201,
      );
    },
  );

  app.post(
    "/sessions/:code/submission",
    bodyLimit({ maxSize: MAX_ATTACHMENT_BYTES + 1024 * 1024, onError: (c) => apiError(c, 413, "BAD_REQUEST", "提交内容超过 11 MB 上限") }),
    async (c) => {
      if (!submitLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "请求过于频繁");
      const code = c.req.param("code").toUpperCase();
      const contentType = (c.req.header("content-type") ?? "").toLowerCase();
      const isMultipart = contentType.includes("multipart/form-data");

      let input: unknown;
      const uploadedFiles: { filename: string; mimeType: string; buffer: Buffer }[] = [];

      if (isMultipart) {
        const body = await c.req.parseBody({ all: true }).catch(() => null);
        if (!body || typeof body !== "object") {
          return apiError(c, 400, "BAD_REQUEST", "multipart 请求解析失败");
        }
        const rec = body as Record<string, unknown>;
        const rawSub = rec.submission ?? rec.payload;
        let subText = "";
        if (typeof rawSub === "string") {
          subText = rawSub;
        } else if (rawSub instanceof File) {
          if (rawSub.size > MAX_JSON_SUBMISSION_BYTES) {
            return apiError(c, 413, "BAD_REQUEST", "面试记录 JSON 超过 512 KB 上限");
          }
          subText = await rawSub.text();
        } else {
          return apiError(c, 400, "BAD_REQUEST", "multipart 提交缺少 submission JSON 字段");
        }
        if (Buffer.byteLength(subText, "utf8") > MAX_JSON_SUBMISSION_BYTES) {
          return apiError(c, 413, "BAD_REQUEST", "面试记录 JSON 超过 512 KB 上限");
        }
        try {
          input = JSON.parse(subText);
        } catch {
          return apiError(c, 400, "BAD_REQUEST", "submission 字段不是合法的 JSON");
        }

        const rawFiles = collectMultipartFiles(rec);
        if (rawFiles.length > MAX_PUBLIC_ATTACHMENTS_PER_SESSION) {
          return apiError(c, 422, "VALIDATION_FAILED", `最多支持同时上传 ${MAX_PUBLIC_ATTACHMENTS_PER_SESSION} 份简历附件`);
        }
        for (const f of rawFiles) {
          const checked = validateResumeUploadFile(f);
          if (!checked.ok) {
            return apiError(c, checked.status, checked.code, checked.message);
          }
          uploadedFiles.push({
            filename: checked.filename,
            mimeType: checked.mimeType,
            buffer: Buffer.from(await f.arrayBuffer()),
          });
        }
      } else {
        const rawText = await c.req.text().catch(() => "");
        if (Buffer.byteLength(rawText, "utf8") > MAX_JSON_SUBMISSION_BYTES) {
          return apiError(c, 413, "BAD_REQUEST", "提交内容超过 512 KB");
        }
        try {
          input = JSON.parse(rawText);
        } catch {
          return apiError(c, 400, "BAD_REQUEST", "请求体不是合法的 JSON");
        }
      }

      const result = validateSubmission(input);
      if (!result.ok) return apiError(c, 422, "VALIDATION_FAILED", "面试记录格式不符合要求", result.errors);
      const sub = result.value;
      if (sub.code !== code) {
        return apiError(c, 422, "VALIDATION_FAILED", "记录中的面试码与地址不一致", [{ path: "/code", message: `应为 ${code}` }]);
      }
      const channel = c.req.header("x-submit-via") === "paste" ? "paste" : "http";
      const normalizedSubContact = normalizePhone(sub.candidate.contact);
      const settings = await getSystemSettings(db);

      const outcome = await withTx(db, async (tx) => {
        const { rows } = await tx.query<SessionRow>(
          "SELECT id, job_id, name, status, source, nonce, expires_at, resume_analysis FROM sessions WHERE code = $1 FOR UPDATE",
          [code],
        );
        const s = rows[0];
        if (!s) return { kind: "not_found" as const };
        if (!["pending_claim", "issued", "started"].includes(s.status)) {
          return { kind: s.status === "expired" ? ("expired" as const) : ("duplicate" as const) };
        }
        if (s.status !== "pending_claim" && s.expires_at < new Date()) return { kind: "expired" as const };

        const existingAttsRes = await tx.query<{ id: number; filename: string; source: string }>(
          "SELECT id, filename, source FROM candidate_attachments WHERE session_id = $1 ORDER BY id ASC",
          [s.id],
        );
        const existingAtts = existingAttsRes.rows;
        if (existingAtts.length + uploadedFiles.length > MAX_PUBLIC_ATTACHMENTS_PER_SESSION) {
          return { kind: "too_many_attachments" as const };
        }

        const insertedAtts: { id: number; filename: string; source: AttachmentSource }[] = [];

        // 1. 优先落库本次随 multipart 同传的原始简历文件
        if (uploadedFiles.length > 0) {
          const attSource: AttachmentSource = channel === "paste" ? "candidate_submit_page" : "candidate_ai_file";
          const uploadedBy = channel === "paste" ? "候选人提交页上传" : "候选人 AI 提交";
          for (const f of uploadedFiles) {
            const { rows: attRows } = await tx.query<{ id: number; filename: string }>(
              `INSERT INTO candidate_attachments (session_id, filename, mime_type, size_bytes, content, uploaded_by, source)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               RETURNING id, filename`,
              [s.id, f.filename, f.mimeType, f.buffer.length, f.buffer, uploadedBy, attSource],
            );
            insertedAtts.push({ id: Number(attRows[0]!.id), filename: attRows[0]!.filename, source: attSource });
          }
        }

        const totalAfterBinary = existingAtts.length + insertedAtts.length;
        const textResumeContent = sub.resume?.content?.trim() ?? "";

        // 2. 若未传原件且本会话尚无任何附件，但 JSON 中附带了候选人简历/自我介绍正文，自动转存为 Markdown 附件
        let archivedTextAtt: { id: number; filename: string; charCount: number } | null = null;
        if (totalAfterBinary === 0 && textResumeContent.length >= 10) {
          const filename = buildTextResumeFilename(sub.resume?.filename, sub.candidate.name || s.name || "候选人");
          const buf = Buffer.from(textResumeContent, "utf8");
          const uploadedBy = channel === "paste" ? "候选人提交页（AI 整理）" : "候选人 AI 整理提交";
          const { rows: attRows } = await tx.query<{ id: number; filename: string }>(
            `INSERT INTO candidate_attachments (session_id, filename, mime_type, size_bytes, content, uploaded_by, source)
             VALUES ($1, $2, 'text/markdown; charset=utf-8', $3, $4, $5, 'candidate_ai_text')
             RETURNING id, filename`,
            [s.id, filename, buf.length, buf, uploadedBy],
          );
          const attId = Number(attRows[0]!.id);
          insertedAtts.push({ id: attId, filename: attRows[0]!.filename, source: "candidate_ai_text" });
          archivedTextAtt = { id: attId, filename: attRows[0]!.filename, charCount: textResumeContent.length };
        }

        const allAtts = [...existingAtts.map((a) => ({ id: Number(a.id), filename: a.filename, source: a.source })), ...insertedAtts];
        const totalAttachmentCount = allAtts.length;
        const hasBinaryAttachment = allAtts.some((a) => a.source !== "candidate_ai_text");

        // 3. 构造落库的脱敏 JSON：加密联系方式，并将已归档的简历大段正文瘦身为元数据索引避免 PII 冗余存储
        const stored: Submission = {
          ...sub,
          candidate: { ...sub.candidate, contact: encrypt(normalizedSubContact, config.CONTACT_ENC_KEY) },
        };
        if (sub.resume || insertedAtts.length > 0) {
          const primaryAtt =
            (sub.resume?.attachment_id ? allAtts.find((a) => a.id === sub.resume!.attachment_id) : undefined) ??
            insertedAtts[0] ??
            allAtts[0];
          if (primaryAtt) {
            const derivedSource: NonNullable<Submission["resume"]>["source"] =
              primaryAtt.source === "candidate_ai_text"
                ? sub.resume?.source === "file_extracted"
                  ? "file_extracted"
                  : "chat_text"
                : "uploaded_attachment";
            stored.resume = {
              status: "provided",
              source: derivedSource,
              filename: primaryAtt.filename,
              attachment_id: primaryAtt.id,
              ...(archivedTextAtt ? { char_count: archivedTextAtt.charCount } : textResumeContent ? { char_count: textResumeContent.length } : {}),
              ...(sub.resume?.note ? { note: sub.resume.note } : {}),
            };
          } else if (sub.resume) {
            const { content: _discarded, attachment_id: _foreignId, ...restResume } = sub.resume;
            stored.resume = {
              ...restResume,
              ...(textResumeContent ? { char_count: textResumeContent.length } : {}),
              ...(!restResume.note && textResumeContent && textResumeContent.length < 10 ? { note: textResumeContent } : {}),
            };
          }
        }

        await tx.query("INSERT INTO submissions (session_id, channel, raw, brief_version) VALUES ($1, $2, $3, $4)", [
          s.id,
          channel,
          stored,
          sub.brief_version,
        ]);

        const needsAutoResumeAnalysis = totalAttachmentCount > 0 && (!s.resume_analysis || insertedAtts.length > 0);
        await tx.query(
          `UPDATE sessions
           SET status = 'submitted',
               submitted_at = now(),
               claimed_at = COALESCE(claimed_at, now()),
               client_product = COALESCE(client_product, $2),
               client_model = COALESCE(client_model, $3),
               resume_parse_status = CASE WHEN $4 THEN 'pending' ELSE resume_parse_status END
           WHERE id = $1`,
          [s.id, sub.client.product, sub.client.model ?? null, needsAutoResumeAnalysis],
        );
        await tx.query(
          `INSERT INTO reviews (session_id, status)
           VALUES ($1, 'agent_done')
           ON CONFLICT (session_id) DO UPDATE SET
             status = CASE WHEN reviews.status = 'pending_agent' THEN 'agent_done' ELSE reviews.status END,
             updated_at = CASE WHEN reviews.status = 'pending_agent' THEN now() ELSE reviews.updated_at END`,
          [s.id],
        );
        await enqueue(tx, "score", { session_id: Number(s.id) });

        const { rows: jobRows } = await tx.query<{ host_name: string }>("SELECT host_name FROM jobs WHERE id = $1 LIMIT 1", [s.job_id]);
        const hostName = jobRows[0]?.host_name?.trim() || "招聘负责人";

        const shouldIssuePostUploadToken =
          settings.interview_mode === "open" && !hasBinaryAttachment && totalAttachmentCount < MAX_PUBLIC_ATTACHMENTS_PER_SESSION;
        const resumeUploadToken = shouldIssuePostUploadToken
          ? createResumeUploadToken(config.SESSION_SECRET, Number(s.id), code)
          : null;

        return {
          kind: "ok" as const,
          hostName,
          resumeReceived: totalAttachmentCount > 0,
          attachmentCount: totalAttachmentCount,
          resumeUploadToken,
        };
      });

      if (outcome.kind === "not_found") return apiError(c, 404, "NOT_FOUND", "面试码不存在");
      if (outcome.kind === "expired") return apiError(c, 410, "EXPIRED", "面试码已过期，请重新领取");
      if (outcome.kind === "duplicate") return apiError(c, 409, "ALREADY_SUBMITTED", "该面试码已提交过面试记录，如需补充请直接联系招聘方");
      if (outcome.kind === "too_many_attachments") {
        return apiError(c, 422, "VALIDATION_FAILED", `单个面试最多支持 ${MAX_PUBLIC_ATTACHMENTS_PER_SESSION} 份简历附件`);
      }

      const resumeUploadUrl = outcome.resumeUploadToken
        ? `${config.publicBaseUrl}/submit?code=${encodeURIComponent(code)}&rt=${encodeURIComponent(outcome.resumeUploadToken)}`
        : undefined;

      return c.json(
        {
          status: "received",
          message: outcome.resumeReceived
            ? `已收到你的面试记录与简历材料，将优先安排评估并在 3 个工作日内联系你。——${outcome.hostName}`
            : `已收到你的面试记录。我会在 3 个工作日内看完并联系你。——${outcome.hostName}`,
          resume_received: outcome.resumeReceived,
          attachment_count: outcome.attachmentCount,
          ...(outcome.resumeUploadToken
            ? {
                resume_upload_token: outcome.resumeUploadToken,
                resume_upload_url: resumeUploadUrl,
              }
            : {}),
        },
        201,
      );
    },
  );

  app.get("/sessions/:code/status", async (c) => {
    const code = c.req.param("code").toUpperCase();
    const rt = c.req.query("rt")?.trim() || c.req.header("x-resume-token")?.trim() || "";
    const [sessRes, settings] = await Promise.all([
      db.query<{ id: number; status: string; source: string; submitted_at: Date | null; expires_at: Date; attachment_count: number }>(
        `SELECT s.id, s.status, s.source, s.submitted_at, s.expires_at,
                (SELECT count(*) FROM candidate_attachments ca WHERE ca.session_id = s.id)::int AS attachment_count
         FROM sessions s
         WHERE s.code = $1`,
        [code],
      ),
      getSystemSettings(db),
    ]);
    const s = sessRes.rows[0];
    if (!s) return apiError(c, 404, "NOT_FOUND", "面试码不存在");
    const submitted = ["submitted", "scoring", "scored", "score_failed"].includes(s.status);
    const attCount = Number(s.attachment_count ?? 0);
    const hasResume = s.source === "resume_upload" || attCount > 0;
    const preSubmitOpen = ["pending_claim", "issued", "started"].includes(s.status) && (s.status === "pending_claim" || s.expires_at >= new Date());
    const validPostToken = submitted && rt ? verifyResumeUploadToken(config.SESSION_SECRET, rt, code)?.sessionId === Number(s.id) : false;
    const canUploadResume = attCount < MAX_PUBLIC_ATTACHMENTS_PER_SESSION && (preSubmitOpen || validPostToken);

    return c.json({
      status: submitted ? "submitted" : s.status,
      submitted_at: s.submitted_at,
      interview_mode: settings.interview_mode,
      has_resume: hasResume,
      attachment_count: attCount,
      can_upload_resume: canUploadResume,
    });
  });

  // ---------- 招聘页统一进度与个人报告查询（支持单框输入姓名 / 11位手机号 / 面试码） ----------

  function maskInterviewCode(code: string): string {
    const parts = String(code || "").split("-");
    if (parts.length === 2 && parts[1]!.length >= 4) {
      return `${parts[0]}-**${parts[1]!.slice(-4)}`;
    }
    return code;
  }

  function tryDecryptContact(enc: string): string {
    if (!enc) return "";
    try {
      return decrypt(enc, config.CONTACT_ENC_KEY);
    } catch {
      return "";
    }
  }

  function buildStageCopy(opts: {
    status: FunnelStatus;
    rejectedStage: RejectStage | null;
    hasSubmission: boolean;
    hasReport: boolean;
    jobTitle: string;
    hostName: string;
    scheduleText?: string | null;
  }): { badge_label: string; tone: "warm" | "progress" | "hired" | "pending"; message: string } {
    if (opts.status === "hired") {
      return {
        badge_label: "已录用 · 欢迎加入团队",
        tone: "hired",
        message: `热烈欢迎加入「${opts.jobTitle}」团队！Offer 与入职安排将由 HR 同步给你。${opts.hasReport ? "我们也为你保留了个人 AI 初面纪念报告，随时可查看保存。" : ""}`,
      };
    }
    if (opts.status === "first_pending" || opts.status === "first_done" || opts.status === "second_round") {
      const labelMap: Record<string, string> = {
        first_pending: "恭喜进入初试阶段",
        first_done: "初试已完成 · 评估推进中",
        second_round: "恭喜进入复试阶段",
      };
      const schedPart = opts.scheduleText ? ` 已安排面试时间：${opts.scheduleText}。` : " HR 将与你沟通具体面试安排。";
      return {
        badge_label: labelMap[opts.status] || "面试推进中",
        tone: "progress",
        message: `恭喜你通过「${opts.jobTitle}」AI 初面筛选！${schedPart}${opts.hasReport ? " 欢迎先查看你的个人 AI 初面能力洞察报告作为热身回顾。" : ""}`,
      };
    }
    if (opts.status === "rejected") {
      if (opts.hasSubmission) {
        return {
          badge_label: "AI 初面已完成 · 暂未进入下一轮",
          tone: "warm",
          message: `感谢你认真完成「${opts.jobTitle}」AI 初面。结合当前阶段岗位侧重，本次暂未进入下一轮。${
            opts.hasReport
              ? "我们已为你准备好个人 AI 初面评估报告，欢迎查阅。"
              : "个人 AI 初面评估报告正在整理中，稍后刷新即可查看。"
          }`,
        };
      }
      return {
        badge_label: "简历评估完成 · 暂不推进",
        tone: "warm",
        message: `感谢你关注并投递「${opts.jobTitle}」岗位。结合当前阶段招聘侧重，本次暂未进入 AI 初面环节，已将你的信息留存至人才池，期待未来合适机会再次联系。`,
      };
    }
    if (opts.status === "agent_done") {
      return {
        badge_label: "AI 初面已完成 · 认真评估中",
        tone: "pending",
        message: `已收到你的「${opts.jobTitle}」AI 初面记录，${opts.hostName}与招聘团队正在认真评估中，预计 3 个工作日内同步反馈。${
          opts.hasReport ? " 你也可以提前查看个人 AI 初面能力洞察报告。" : ""
        }`,
      };
    }
    return {
      badge_label: "已登记 · 待完成 AI 初面",
      tone: "pending",
      message: `你已登记「${opts.jobTitle}」岗位，尚未提交 AI 初面记录。可返回岗位页领取或继续使用面试码完成 10 题对话。`,
    };
  }

  interface LookupRow {
    id: number;
    code: string;
    job_id: string;
    job_title: string;
    host_name: string;
    name: string;
    contact_enc: string;
    phone_hash: string | null;
    session_status: string;
    has_submission: boolean;
    has_score: boolean;
    review_status: FunnelStatus;
    rejected_stage: RejectStage | null;
    updated_at: Date | null;
    report_token: string | null;
    report_status: string | null;
    upcoming_start_at: Date | null;
    upcoming_location: string | null;
  }

  app.post("/result/lookup", async (c) => {
    if (!lookupLimiter.take(ip(c))) {
      return apiError(c, 429, "RATE_LIMITED", "查询过于频繁，请 10 分钟后再试");
    }
    const parsed = ResultLookupBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(c, 422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "请输入姓名或手机号");
    }

    const rawQuery = parsed.data.query.trim();
    const verifier = (parsed.data.verifier || "").trim();
    const normPhone = normalizePhone(rawQuery);
    const isPhoneQuery = isValidCnPhone(normPhone);
    const isCodeQuery = /^[A-Z]{2,6}-[A-Z0-9]{6}$/i.test(rawQuery);
    const cfg = await getSmsReportConfig(db);

    const baseSelect = `
      SELECT s.id, s.code, s.job_id,
             COALESCE(j.title, 'GEO 运营') AS job_title,
             COALESCE(NULLIF(j.host_name, ''), '招聘负责人') AS host_name,
             s.name, s.contact_enc, s.phone_hash,
             s.status AS session_status,
             (sub.session_id IS NOT NULL) AS has_submission,
             (sc.session_id IS NOT NULL) AS has_score,
             (${EFFECTIVE_STAGE_SQL}) AS review_status,
             CASE WHEN r.status = 'rejected'
                  THEN COALESCE(r.rejected_stage, CASE WHEN sub.session_id IS NULL THEN 'resume' ELSE 'agent_done' END)
                  ELSE NULL
             END AS rejected_stage,
             COALESCE(r.updated_at, sc.scored_at, s.submitted_at, s.issued_at) AS updated_at,
             cr.share_token AS report_token,
             cr.status AS report_status,
             (SELECT isch.start_at FROM interview_schedules isch WHERE isch.session_id = s.id AND isch.end_at >= now() ORDER BY isch.start_at ASC LIMIT 1) AS upcoming_start_at,
             (SELECT isch.location FROM interview_schedules isch WHERE isch.session_id = s.id AND isch.end_at >= now() ORDER BY isch.start_at ASC LIMIT 1) AS upcoming_location
      FROM sessions s
      LEFT JOIN jobs j ON j.id = s.job_id
      LEFT JOIN submissions sub ON sub.session_id = s.id
      LEFT JOIN scores sc ON sc.session_id = s.id
      LEFT JOIN reviews r ON r.session_id = s.id
      LEFT JOIN candidate_reports cr ON cr.session_id = s.id`;

    let matchedRows: LookupRow[] = [];

    if (isPhoneQuery) {
      const pHash = computePhoneHash(config.SESSION_SECRET, normPhone);
      if (pHash) {
        const res = await db.query<LookupRow>(
          `${baseSelect}
           WHERE s.phone_hash = $1
             AND (sub.session_id IS NOT NULL OR s.source = 'resume_upload' OR s.status IN ('issued', 'started'))
           ORDER BY COALESCE(s.submitted_at, s.issued_at) DESC, s.id DESC
           LIMIT 10`,
          [pHash],
        );
        matchedRows = res.rows;
      }
    } else if (isCodeQuery) {
      const res = await db.query<LookupRow>(
        `${baseSelect}
         WHERE s.code = $1
         LIMIT 1`,
        [rawQuery.toUpperCase()],
      );
      matchedRows = res.rows;
    } else {
      const cleanName = normalizeCandidateName(rawQuery);
      const res = await db.query<LookupRow>(
        `${baseSelect}
         WHERE lower(regexp_replace(trim(s.name), '\\s+', '', 'g')) = lower(regexp_replace(trim($1), '\\s+', '', 'g'))
           AND (sub.session_id IS NOT NULL OR s.source = 'resume_upload' OR s.status IN ('issued', 'started'))
         ORDER BY COALESCE(s.submitted_at, s.issued_at) DESC, s.id DESC
         LIMIT 20`,
        [cleanName],
      );
      matchedRows = res.rows;
    }

    c.header("cache-control", "private, no-store");
    c.header("x-robots-tag", "noindex, nofollow");

    if (matchedRows.length === 0) {
      return c.json({ status: "not_found", items: [] });
    }

    // 姓名查询防重名/隐私保护：识别属于多少个不同的自然人（按 phone_hash 分组，无手机号的按各自 session 独立计）
    if (!isPhoneQuery && !isCodeQuery) {
      const personKeys = new Set(matchedRows.map((r) => r.phone_hash || `session:${r.id}`));
      const needVerify = personKeys.size > 1 || cfg.lookup_require_last4_on_name;
      if (needVerify) {
        if (!verifier) {
          return c.json({
            status: "need_verification",
            match_count: personKeys.size,
            message:
              personKeys.size > 1
                ? `查询到 ${personKeys.size} 位同名记录，为保护您的个人隐私，请补充手机号后 4 位或完整面试码确认本人身份`
                : "为保护您的个人隐私，请补充手机号后 4 位或完整面试码查看完整结果与报告",
          });
        }
        const vUpper = verifier.toUpperCase();
        const vDigits = verifier.replace(/\D/g, "");
        matchedRows = matchedRows.filter((r) => {
          if (r.code.toUpperCase() === vUpper) return true;
          if (vDigits.length === 4) {
            const plain = normalizePhone(tryDecryptContact(r.contact_enc));
            if (isValidCnPhone(plain) && plain.endsWith(vDigits)) return true;
          }
          return false;
        });
        if (matchedRows.length === 0) {
          return c.json({
            status: "verification_failed",
            message: "手机号后 4 位或面试码不匹配，请核对后重试",
          });
        }
      }
    }

    const items = [];
    for (const r of matchedRows) {
      const eligibleForReport =
        r.has_submission &&
        r.has_score &&
        (r.review_status === "rejected" ||
          r.review_status === "first_pending" ||
          r.review_status === "first_done" ||
          r.review_status === "second_round" ||
          r.review_status === "hired" ||
          (r.review_status === "agent_done" && cfg.allow_report_on_agent_done));

      let reportToken = r.report_status === "ready" ? r.report_token : null;
      // 历史存量或尚未预生成的合格候选人：查询时先用确定性引擎 <20ms 秒级生成防超时，再后台异步用 AI 润色升级
      if (eligibleForReport && !reportToken) {
        try {
          const created = await generateAndSaveCandidateReport(db, config, Number(r.id), { useAi: false });
          if (created?.status === "ready") {
            reportToken = created.share_token;
            void enqueue(db, "generate_candidate_report", { session_id: Number(r.id), force: true }).catch(() => {});
          }
        } catch {
          // 隔离异常，不阻断进度结果返回
        }
      }

      const plainPhone = normalizePhone(tryDecryptContact(r.contact_enc));
      const pMask = isValidCnPhone(plainPhone) ? maskPhone(plainPhone) : "";
      const schedText = r.upcoming_start_at
        ? `${new Date(r.upcoming_start_at).toLocaleString("zh-CN", {
            timeZone: "Asia/Shanghai",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })}${r.upcoming_location ? ` · ${r.upcoming_location}` : ""}`
        : null;

      const copy = buildStageCopy({
        status: r.review_status,
        rejectedStage: r.rejected_stage,
        hasSubmission: r.has_submission,
        hasReport: Boolean(reportToken),
        jobTitle: r.job_title,
        hostName: r.host_name,
        scheduleText: schedText,
      });

      items.push({
        candidate_name: r.name,
        job_id: r.job_id,
        job_title: r.job_title,
        code_mask: maskInterviewCode(r.code),
        phone_mask: pMask || "未登记手机号",
        has_phone: Boolean(pMask),
        review_status: r.review_status,
        rejected_stage: r.rejected_stage,
        has_submission: r.has_submission,
        badge_label: copy.badge_label,
        tone: copy.tone,
        message: copy.message,
        schedule: schedText,
        updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : null,
        has_report: Boolean(reportToken),
        report_token: reportToken,
        report_url: reportToken ? `/r/${reportToken}` : null,
      });
    }

    return c.json({ status: "ok", items });
  });

  app.get("/reports/:token", async (c) => {
    const token = c.req.param("token").trim();
    if (!/^[a-zA-Z0-9]{6,32}$/.test(token)) {
      return apiError(c, 404, "NOT_FOUND", "报告链接无效或已过期");
    }

    const [repRes, cfg] = await Promise.all([
      db.query<
        StoredCandidateReport & {
          review_status: FunnelStatus;
          rejected_stage: RejectStage | null;
          job_id: string;
          job_title: string;
          upcoming_start_at: Date | null;
          upcoming_location: string | null;
        }
      >(
        `SELECT cr.*,
                s.job_id,
                COALESCE(j.title, 'GEO 运营') AS job_title,
                (${EFFECTIVE_STAGE_SQL}) AS review_status,
                CASE WHEN r.status = 'rejected'
                     THEN COALESCE(r.rejected_stage, CASE WHEN sub.session_id IS NULL THEN 'resume' ELSE 'agent_done' END)
                     ELSE NULL
                END AS rejected_stage,
                (SELECT isch.start_at FROM interview_schedules isch WHERE isch.session_id = s.id AND isch.end_at >= now() ORDER BY isch.start_at ASC LIMIT 1) AS upcoming_start_at,
                (SELECT isch.location FROM interview_schedules isch WHERE isch.session_id = s.id AND isch.end_at >= now() ORDER BY isch.start_at ASC LIMIT 1) AS upcoming_location
         FROM candidate_reports cr
         JOIN sessions s ON s.id = cr.session_id
         LEFT JOIN jobs j ON j.id = s.job_id
         LEFT JOIN submissions sub ON sub.session_id = s.id
         LEFT JOIN reviews r ON r.session_id = s.id
         WHERE cr.share_token = $1 AND cr.status = 'ready'
         LIMIT 1`,
        [token],
      ),
      getSmsReportConfig(db),
    ]);

    const rep = repRes.rows[0];
    if (!rep) {
      return apiError(c, 404, "NOT_FOUND", "未找到对应的个人 AI 面试报告，可能尚未生成或已超过保存期限");
    }

    // 异步递增阅读次数（不阻断响应）
    void db
      .query(
        `UPDATE candidate_reports
         SET view_count = view_count + 1,
             first_viewed_at = COALESCE(first_viewed_at, now()),
             last_viewed_at = now()
         WHERE session_id = $1`,
        [rep.session_id],
      )
      .catch(() => {});

    // 防阶段变更文案错位：若候选人当前漏斗阶段已变化或旧报告缺少 stage_conclusion，实时对齐开场白与阶段结论模块
    const alignedReport = { ...rep.payload };
    const stageChanged =
      alignedReport.generated_for_status &&
      (alignedReport.generated_for_status !== rep.review_status ||
        (rep.review_status === "rejected" &&
          alignedReport.generated_for_rejected_stage !== rep.rejected_stage));
    if (stageChanged || (!alignedReport.generated_for_status && rep.review_status !== "rejected")) {
      alignedReport.opening_paragraphs = buildOpeningParagraphsForStage(
        rep.job_title || alignedReport.job_title,
        rep.review_status,
        rep.rejected_stage,
      );
    }
    if (stageChanged || !alignedReport.stage_conclusion) {
      alignedReport.stage_conclusion = buildStageConclusionForStage({
        jobTitle: rep.job_title || alignedReport.job_title,
        reviewStatus: rep.review_status,
        rejectedStage: rep.rejected_stage,
        modules: alignedReport.modules,
        dimensions: alignedReport.dimensions,
      });
    }

    c.header("cache-control", "private, no-store");
    c.header("x-robots-tag", "noindex, nofollow");

    return c.json({
      share_token: rep.share_token,
      report_code: `RPT-${rep.share_token.slice(0, 6).toUpperCase()}`,
      review_status: rep.review_status,
      rejected_stage: rep.rejected_stage,
      show_percentage: cfg.show_percentage,
      upcoming_schedule: rep.upcoming_start_at
        ? {
            start_at: new Date(rep.upcoming_start_at).toISOString(),
            location: rep.upcoming_location || "",
          }
        : null,
      coop_interest: Boolean(rep.coop_interest),
      coop_tags: Array.isArray(rep.coop_tags) ? rep.coop_tags : [],
      coop_note: rep.coop_note || "",
      feedback_rating: rep.feedback_rating ?? null,
      report: alignedReport,
    });
  });

  app.post("/reports/:token/interest", async (c) => {
    if (!feedbackLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "提交过于频繁，请稍后再试");
    const token = c.req.param("token").trim();
    if (!/^[a-zA-Z0-9]{6,32}$/.test(token)) return apiError(c, 404, "NOT_FOUND", "报告不存在");

    const parsed = CoopInterestBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 422, "VALIDATION_FAILED", "参数格式不正确");

    const { rows } = await db.query<{ session_id: number; coop_interest: boolean; coop_tags: string[] }>(
      `UPDATE candidate_reports
       SET coop_interest = $2,
           coop_tags = $3::text[],
           coop_note = $4,
           coop_submitted_at = CASE WHEN $2 THEN now() ELSE coop_submitted_at END,
           updated_at = now()
       WHERE share_token = $1
       RETURNING session_id, coop_interest, coop_tags`,
      [token, parsed.data.interested, parsed.data.tags, parsed.data.note],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "报告不存在");
    return c.json({ ok: true, coop_interest: rows[0].coop_interest, coop_tags: rows[0].coop_tags });
  });

  app.post("/reports/:token/feedback", async (c) => {
    if (!feedbackLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "提交过于频繁，请稍后再试");
    const token = c.req.param("token").trim();
    if (!/^[a-zA-Z0-9]{6,32}$/.test(token)) return apiError(c, 404, "NOT_FOUND", "报告不存在");

    const parsed = ReportFeedbackBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 422, "VALIDATION_FAILED", "反馈选项无效");

    const { rows } = await db.query<{ feedback_rating: string }>(
      `UPDATE candidate_reports
       SET feedback_rating = $2,
           feedback_note = $3,
           updated_at = now()
       WHERE share_token = $1
       RETURNING feedback_rating`,
      [token, parsed.data.rating, parsed.data.note],
    );
    if (!rows[0]) return apiError(c, 404, "NOT_FOUND", "报告不存在");
    return c.json({ ok: true, feedback_rating: rows[0].feedback_rating });
  });

  return app;
}
