import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { z } from "zod";
import { validateSubmission } from "../contracts/submission.js";
import { withTx } from "../db/pool.js";
import { fullPrompt, shortPrompt } from "../services/brief.js";
import { encrypt, generateCode, hmac, randomToken } from "../services/crypto.js";
import { getJobById, resolveJobBrief } from "../services/jobs.js";
import { computePhoneHash, isValidCnPhone, normalizeCandidateName, normalizePhone } from "../services/phone.js";
import { RateLimiter } from "../services/ratelimit.js";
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

interface SessionRow {
  id: number;
  job_id: string;
  status: string;
  nonce: string | null;
  expires_at: Date;
}

interface MatchedSessionRow {
  id: number;
  code: string;
  status: string;
  education: string;
  expires_at: Date;
}

export function publicApi(deps: AppDeps) {
  const { db, config } = deps;
  const app = new Hono();
  const claimLimiter = new RateLimiter(config.CLAIM_LIMIT_PER_DAY, 24 * HOUR);
  const startLimiter = new RateLimiter(30, HOUR);
  const submitLimiter = new RateLimiter(20, HOUR);
  const ip = (c: Parameters<typeof clientIp>[0]) => clientIp(c, config.TRUST_PROXY);

  // 候选人的 AI 工作台从任意来源调用
  app.use("*", cors({ origin: "*", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type", "x-submit-via"] }));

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

    const buildSessionResponse = async (code: string, exp: Date, reclaimed = false) => {
      const activeBrief = await resolveJobBrief(db, deps.brief, jobRow, config.publicBaseUrl).catch(() => deps.brief);
      const candInfo = { name, phone: normalizedContact };
      const jobInfo = { id: jobRow.id, title: jobRow.title, hostName: jobRow.host_name };
      return c.json(
        {
          code,
          job_id: jobRow.id,
          job_title: jobRow.title,
          expires_at: exp.toISOString(),
          brief_version: activeBrief.version,
          brief_url: `${config.publicBaseUrl}/i/${jobRow.id}/brief.md`,
          submit_url: `${config.publicBaseUrl}/submit?code=${code}`,
          prompts: {
            short: shortPrompt(config.publicBaseUrl, code, candInfo, jobInfo),
            full: fullPrompt(activeBrief, code, candInfo, jobInfo),
          },
          ...(reclaimed ? { reclaimed: true } : {}),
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
      return buildSessionResponse(matched.code, nextExpiresAt, reclaimed);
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
        return buildSessionResponse(pre.code, expiresAt, false);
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
        return buildSessionResponse(code, expiresAt, false);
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
    const { rows } = await db.query<SessionRow>("SELECT id, job_id, status, nonce, expires_at FROM sessions WHERE code = $1", [code]);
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
    const jobRow = await getJobById(db, s.job_id).catch(() => null);
    const activeBrief = await resolveJobBrief(db, deps.brief, jobRow, config.publicBaseUrl).catch(() => deps.brief);
    return c.json({ nonce, brief_version: activeBrief.version });
  });

  app.post("/sessions/:code/submission", bodyLimit({ maxSize: 200 * 1024, onError: (c) => apiError(c, 413, "BAD_REQUEST", "提交内容超过 200 KB") }), async (c) => {
    if (!submitLimiter.take(ip(c))) return apiError(c, 429, "RATE_LIMITED", "请求过于频繁");
    const code = c.req.param("code").toUpperCase();
    const input = await c.req.json().catch(() => undefined);
    if (input === undefined) return apiError(c, 400, "BAD_REQUEST", "请求体不是合法的 JSON");

    const result = validateSubmission(input);
    if (!result.ok) return apiError(c, 422, "VALIDATION_FAILED", "面试记录格式不符合要求", result.errors);
    const sub = result.value;
    if (sub.code !== code) {
      return apiError(c, 422, "VALIDATION_FAILED", "记录中的面试码与地址不一致", [{ path: "/code", message: `应为 ${code}` }]);
    }
    const channel = c.req.header("x-submit-via") === "paste" ? "paste" : "http";
    const normalizedSubContact = normalizePhone(sub.candidate.contact);
    const stored = { ...sub, candidate: { ...sub.candidate, contact: encrypt(normalizedSubContact, config.CONTACT_ENC_KEY) } };

    const outcome = await withTx(db, async (tx) => {
      const { rows } = await tx.query<SessionRow>(
        "SELECT id, job_id, status, nonce, expires_at FROM sessions WHERE code = $1 FOR UPDATE",
        [code],
      );
      const s = rows[0];
      if (!s) return { kind: "not_found" as const };
      if (!["pending_claim", "issued", "started"].includes(s.status)) {
        return { kind: s.status === "expired" ? ("expired" as const) : ("duplicate" as const) };
      }
      if (s.status !== "pending_claim" && s.expires_at < new Date()) return { kind: "expired" as const };
      await tx.query(
        "INSERT INTO submissions (session_id, channel, raw, brief_version) VALUES ($1, $2, $3, $4)",
        [s.id, channel, stored, sub.brief_version],
      );
      await tx.query(
        `UPDATE sessions SET status = 'submitted', submitted_at = now(), claimed_at = COALESCE(claimed_at, now()),
           client_product = COALESCE(client_product, $2), client_model = COALESCE(client_model, $3)
         WHERE id = $1`,
        [s.id, sub.client.product, sub.client.model ?? null],
      );
      await tx.query("INSERT INTO reviews (session_id) VALUES ($1) ON CONFLICT DO NOTHING", [s.id]);
      await enqueue(tx, "score", { session_id: s.id });
      const { rows: jobRows } = await tx.query<{ host_name: string }>("SELECT host_name FROM jobs WHERE id = $1 LIMIT 1", [s.job_id]);
      return { kind: "ok" as const, hostName: jobRows[0]?.host_name?.trim() || "招聘负责人" };
    });

    if (outcome.kind === "not_found") return apiError(c, 404, "NOT_FOUND", "面试码不存在");
    if (outcome.kind === "expired") return apiError(c, 410, "EXPIRED", "面试码已过期，请重新领取");
    if (outcome.kind === "duplicate") return apiError(c, 409, "ALREADY_SUBMITTED", "该面试码已提交过面试记录，如需补充请直接联系招聘方");
    return c.json({ status: "received", message: `已收到你的面试记录。我会在 3 个工作日内看完并联系你。——${outcome.hostName}` }, 201);
  });

  app.get("/sessions/:code/status", async (c) => {
    const code = c.req.param("code").toUpperCase();
    const { rows } = await db.query<{ status: string; submitted_at: Date | null }>(
      "SELECT status, submitted_at FROM sessions WHERE code = $1",
      [code],
    );
    const s = rows[0];
    if (!s) return apiError(c, 404, "NOT_FOUND", "面试码不存在");
    const submitted = ["submitted", "scoring", "scored", "score_failed"].includes(s.status);
    return c.json({ status: submitted ? "submitted" : s.status, submitted_at: s.submitted_at });
  });

  return app;
}
