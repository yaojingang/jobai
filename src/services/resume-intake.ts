import crypto from "node:crypto";
import path from "node:path";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { encrypt } from "./crypto.js";
import { computePhoneHash, isValidCnPhone, normalizeCandidateName, normalizePhone } from "./phone.js";
import { enqueue } from "../worker/queue.js";
import {
  estimateAgeFromProfile,
  extractAgeFromText,
  extractResumeText,
  normalizeAge,
  normalizeEducation,
  normalizeSchool,
  normalizeWorkYears,
  type ResumeAnalysisReport,
  type ResumeJobContext,
  type ResumeParser,
} from "./resume-parser.js";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PUBLIC_ATTACHMENTS_PER_SESSION = 3;
export const DEFAULT_RESUME_TOKEN_TTL_SECONDS = 24 * 3600; // 24 小时
export const RESUME_ASYNC_MAX_ATTEMPTS = 3;

export interface ResumeAsyncRetryState {
  status: "queued" | "retrying" | "succeeded" | "exhausted";
  attempts: number;
  max_attempts: number;
  last_error?: string;
  queued_at?: string;
  next_retry_at?: string;
  finished_at?: string;
}

export type AttachmentSource =
  | "admin_upload"
  | "candidate_ai_file"
  | "candidate_ai_text"
  | "candidate_submit_page"
  | "candidate_post_upload";

export const ALLOWED_EXT_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

export const INLINE_PREVIEW_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain; charset=utf-8",
  "text/markdown; charset=utf-8",
  "text/plain",
  "text/markdown",
]);

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw || "resume").replace(/[\u0000-\u001f\u007f/\\]+/g, "_").trim();
  return (base || "resume").slice(0, 180);
}

export type ResumeFileValidationResult =
  | { ok: true; filename: string; ext: string; mimeType: string }
  | { ok: false; status: 413 | 422; code: "BAD_REQUEST" | "VALIDATION_FAILED"; message: string };

export function validateResumeUploadFile(file: { name: string; size: number }): ResumeFileValidationResult {
  if (file.size <= 0) {
    return { ok: false, status: 422, code: "VALIDATION_FAILED", message: "简历文件不能为空" };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, status: 413, code: "BAD_REQUEST", message: "简历文件大小不能超过 10 MB" };
  }
  const filename = sanitizeFilename(file.name);
  const ext = path.extname(filename).toLowerCase();
  const mimeType = ALLOWED_EXT_MIME[ext];
  if (!mimeType) {
    return {
      ok: false,
      status: 422,
      code: "VALIDATION_FAILED",
      message: "仅支持 PDF、DOC/DOCX、Markdown、TXT、PNG/JPG/WEBP 格式的简历附件",
    };
  }
  return { ok: true, filename, ext, mimeType };
}

/** 构造安全的文本简历 Markdown 文件名（供对话框文本/AI 提取内容落盘为附件） */
export function buildTextResumeFilename(rawFilename: string | undefined, candidateName: string): string {
  const safeName = normalizeCandidateName(candidateName || "").replace(/[\\/:*?"<>|\s]+/g, "").slice(0, 24) || "候选人";
  if (rawFilename && rawFilename.trim()) {
    const cleaned = sanitizeFilename(rawFilename.trim());
    const ext = path.extname(cleaned).toLowerCase();
    if (ext === ".md" || ext === ".txt") return cleaned;
    const stem = path.basename(cleaned, ext).trim() || `${safeName}_个人简历与介绍`;
    return sanitizeFilename(`${stem}.md`);
  }
  return sanitizeFilename(`${safeName}_个人简历与介绍.md`);
}

function signTokenPayload(secret: string, payloadB64: string): string {
  return crypto.createHmac("sha256", `${secret}:resume-upload-v1`).update(payloadB64).digest("base64url");
}

/** 签发 24 小时有效的提交后简历补传令牌（绑定 sessionId 与 code） */
export function createResumeUploadToken(
  secret: string,
  sessionId: number,
  code: string,
  ttlSeconds = DEFAULT_RESUME_TOKEN_TTL_SECONDS,
  nowMs = Date.now(),
): string {
  const payload = {
    sid: Number(sessionId),
    code: code.toUpperCase(),
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signTokenPayload(secret, payloadB64);
  return `${payloadB64}.${sig}`;
}

/** 校验提交后简历补传令牌（时间常量比对 + 有效期 + code 绑定） */
export function verifyResumeUploadToken(
  secret: string,
  token: string | null | undefined,
  expectedCode: string,
  nowMs = Date.now(),
): { sessionId: number; code: string } | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;
  const expectedSig = signTokenPayload(secret, payloadB64);
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      sid?: unknown;
      code?: unknown;
      exp?: unknown;
    };
    const sid = Number(parsed.sid);
    const code = typeof parsed.code === "string" ? parsed.code.toUpperCase() : "";
    const exp = Number(parsed.exp);
    if (!Number.isInteger(sid) || sid <= 0) return null;
    if (!code || code !== expectedCode.toUpperCase()) return null;
    if (!Number.isFinite(exp) || exp < Math.floor(nowMs / 1000)) return null;
    return { sessionId: sid, code };
  } catch {
    return null;
  }
}

export interface AnalyzeSessionResumeOptions {
  sessionId: number;
  attachmentId?: number | null;
  /** 默认 true：仅补全尚为空的字段，不覆盖已有值 */
  backfillEmptyOnly?: boolean;
  /** 是否允许在 phone_hash 为空时回填手机号（HR 后台上传默认 true，开放模式自动解析默认 false） */
  allowPhoneBackfill?: boolean;
  /** 是否强制覆盖已有简历分析（后台“一键重评”为 true；自动追加附件时为 false 以免弱图片覆盖已有 PDF 分析） */
  forceOverwriteAnalysis?: boolean;
}

export interface AnalyzeSessionResumeResult {
  attachmentId: number;
  filename: string;
  fields: { name: string; phone: string; education: string; school: string; work_years: string; age: number | null };
  backfilled: string[];
  analysis: ResumeAnalysisReport | null;
  analysisUpdated: boolean;
  status: "parsed" | "fallback" | "failed";
  method: "ai" | "heuristic";
  model: string;
  token_name?: string;
  failover_used: boolean;
  extracted_text_length: number;
  warnings: string[];
  ai_error?: string;
  ai_retryable?: boolean;
  analyzedAt: string;
}

/** 更新候选人 resume_parsed_data 中的异步重试状态，保留已有解析元数据 */
export async function updateSessionResumeRetryMeta(
  db: Db,
  sessionId: number,
  retry: ResumeAsyncRetryState,
): Promise<void> {
  await db.query(
    `UPDATE sessions
     SET resume_parsed_data = COALESCE(resume_parsed_data, '{}'::jsonb) || jsonb_build_object('async_retry', $2::jsonb)
     WHERE id = $1`,
    [sessionId, JSON.stringify(retry)],
  );
}

/** 当 AI 简历识别超时或临时失败时，幂等入队异步重试任务（最多 3 次） */
export async function enqueueResumeRetryIfNeeded(
  db: Db,
  opts: {
    sessionId: number;
    attachmentId?: number | null;
    lastError?: string;
    delaySeconds?: number;
    maxAttempts?: number;
    rescoreIfScored?: boolean;
  },
): Promise<ResumeAsyncRetryState> {
  const maxAttempts = opts.maxAttempts ?? RESUME_ASYNC_MAX_ATTEMPTS;
  const delaySeconds = opts.delaySeconds ?? 15;
  const now = Date.now();
  const existing = await db.query<{ id: number; attempts: number; max_attempts: number; run_at: Date }>(
    `SELECT id, attempts, max_attempts, run_at
     FROM tasks
     WHERE kind = 'analyze_resume'
       AND done_at IS NULL
       AND (payload->>'session_id')::bigint = $1
     ORDER BY id DESC
     LIMIT 1`,
    [opts.sessionId],
  );
  if (existing.rows[0]) {
    const row = existing.rows[0];
    const state: ResumeAsyncRetryState = {
      status: Number(row.attempts) > 0 ? "retrying" : "queued",
      attempts: Number(row.attempts),
      max_attempts: Number(row.max_attempts) || maxAttempts,
      ...(opts.lastError ? { last_error: opts.lastError.slice(0, 300) } : {}),
      next_retry_at: new Date(row.run_at).toISOString(),
    };
    await updateSessionResumeRetryMeta(db, opts.sessionId, state).catch(() => {});
    return state;
  }

  await enqueue(
    db,
    "analyze_resume",
    {
      session_id: opts.sessionId,
      ...(opts.attachmentId != null ? { attachment_id: opts.attachmentId } : {}),
      retry_from_fallback: true,
      force_overwrite: true,
      rescore_if_scored: opts.rescoreIfScored !== false,
    },
    { maxAttempts, delaySeconds },
  );

  const state: ResumeAsyncRetryState = {
    status: "queued",
    attempts: 0,
    max_attempts: maxAttempts,
    ...(opts.lastError ? { last_error: opts.lastError.slice(0, 300) } : {}),
    queued_at: new Date(now).toISOString(),
    next_retry_at: new Date(now + delaySeconds * 1000).toISOString(),
  };
  await updateSessionResumeRetryMeta(db, opts.sessionId, state).catch(() => {});
  return state;
}

/**
 * 统一的会话简历解析与多维打分服务：
 * 供后台手动上传、后台一键重评、以及 Worker 异步流水线共同复用。
 */
export async function analyzeSessionResume(
  db: Db,
  config: Config,
  resumeParser: ResumeParser,
  opts: AnalyzeSessionResumeOptions,
): Promise<AnalyzeSessionResumeResult | null> {
  const {
    sessionId,
    attachmentId = null,
    backfillEmptyOnly = true,
    allowPhoneBackfill = false,
    forceOverwriteAnalysis = false,
  } = opts;

  const sessRes = await db.query<{
    id: number;
    job_id: string;
    name: string;
    education: string;
    school: string;
    work_years: string;
    age: number | null;
    phone_hash: string | null;
    resume_parse_status: string;
    resume_parsed_data: Record<string, unknown> | null;
    resume_analysis: ResumeAnalysisReport | null;
    job_title: string | null;
    job_summary: string | null;
    job_requirements: string | null;
    job_jd: string | null;
  }>(
    `SELECT s.id, s.job_id, s.name, s.education, s.school, s.work_years, s.age, s.phone_hash, s.resume_parse_status, s.resume_parsed_data, s.resume_analysis,
            j.title AS job_title, j.summary AS job_summary, j.requirements AS job_requirements, j.jd_markdown AS job_jd
     FROM sessions s
     LEFT JOIN jobs j ON j.id = s.job_id
     WHERE s.id = $1`,
    [sessionId],
  );
  const sess = sessRes.rows[0];
  if (!sess) return null;

  // 若未指定附件，优先选取原始文件（PDF/DOCX/图片等），再回落 AI 整理文本简历
  const attRes = await db.query<{ id: number; filename: string; mime_type: string; content: Buffer }>(
    attachmentId != null
      ? "SELECT id, filename, mime_type, content FROM candidate_attachments WHERE session_id = $1 AND id = $2 LIMIT 1"
      : `SELECT id, filename, mime_type, content
         FROM candidate_attachments
         WHERE session_id = $1
         ORDER BY CASE WHEN source = 'candidate_ai_text' THEN 1 ELSE 0 END ASC, created_at DESC, id DESC
         LIMIT 1`,
    attachmentId != null ? [sessionId, attachmentId] : [sessionId],
  );
  const att = attRes.rows[0];
  if (!att) return null;

  const jobContext: ResumeJobContext = {
    id: sess.job_id || "geo-ops",
    title: sess.job_title || sess.job_id || "目标岗位",
    summary: sess.job_summary || undefined,
    requirements: sess.job_requirements || undefined,
    jd_markdown: sess.job_jd || undefined,
  };

  const parsed = await resumeParser.parse({
    filename: att.filename,
    mimeType: att.mime_type,
    buffer: att.content,
    jobContext,
  });

  const cleanName = normalizeCandidateName(parsed.fields.name || "").slice(0, 40);
  const nextName =
    backfillEmptyOnly && (!sess.name || sess.name === "未命名候选人") && cleanName && cleanName !== "未命名候选人"
      ? cleanName
      : null;
  const nextEdu = backfillEmptyOnly && !sess.education && parsed.fields.education ? normalizeEducation(parsed.fields.education) : null;
  const nextSchool = backfillEmptyOnly && !sess.school && parsed.fields.school ? normalizeSchool(parsed.fields.school) : null;
  const nextYears = backfillEmptyOnly && !sess.work_years && parsed.fields.work_years ? normalizeWorkYears(parsed.fields.work_years) : null;
  const parsedAge = normalizeAge(parsed.fields.age);
  const nextAge = backfillEmptyOnly && sess.age == null && parsedAge != null ? parsedAge : null;
  const nextPhone =
    backfillEmptyOnly && allowPhoneBackfill && !sess.phone_hash && isValidCnPhone(parsed.fields.phone)
      ? normalizePhone(parsed.fields.phone)
      : null;

  const backfilled: string[] = [];
  if (nextName) backfilled.push("name");
  if (nextPhone) backfilled.push("phone");
  if (nextEdu) backfilled.push("education");
  if (nextSchool) backfilled.push("school");
  if (nextYears) backfilled.push("work_years");
  if (nextAge != null) backfilled.push("age");

  const existingAsyncRetry =
    parsed.ai_retryable && sess.resume_parsed_data && typeof sess.resume_parsed_data === "object"
      ? sess.resume_parsed_data.async_retry
      : undefined;
  const parseMeta = {
    fields: parsed.fields,
    attachment_id: Number(att.id),
    filename: att.filename,
    method: parsed.method,
    model: parsed.model,
    extracted_text_length: parsed.extracted_text_length,
    warnings: parsed.warnings,
    ...(existingAsyncRetry ? { async_retry: existingAsyncRetry } : {}),
    parsed_at: new Date().toISOString(),
  };

  const analysis = parsed.analysis;
  const resumeScore = analysis?.overall_score ?? null;
  const analyzedAt = analysis?.analyzed_at ? new Date(analysis.analyzed_at) : new Date();

  const hasExistingAnalysis = Boolean(sess.resume_analysis);
  const existingIsAi = sess.resume_analysis?.method === "ai";
  const isWeakFallback = parsed.method === "heuristic" && parsed.extracted_text_length < 40;
  const upgradesHeuristicToAi = hasExistingAnalysis && !existingIsAi && parsed.method === "ai";
  // 已有 AI 深度评估时，严禁被因临时超时/故障产生的规则兜底反向降级覆盖（即使 forceOverwriteAnalysis=true）
  const wouldDowngradeAi = existingIsAi && parsed.method === "heuristic" && (Boolean(parsed.ai_retryable) || !forceOverwriteAnalysis);
  const shouldUpdateAnalysis =
    !wouldDowngradeAi && (forceOverwriteAnalysis || upgradesHeuristicToAi || !hasExistingAnalysis || !isWeakFallback);
  const restoredStatus =
    sess.resume_parse_status === "pending" && hasExistingAnalysis
      ? sess.resume_analysis?.method === "ai"
        ? "parsed"
        : "fallback"
      : sess.resume_parse_status;

  await db.query(
    `UPDATE sessions
     SET name = COALESCE($2, name),
         education = COALESCE($3, education),
         school = COALESCE($4, school),
         work_years = COALESCE($5, work_years),
         age = COALESCE($6, age),
         contact_enc = COALESCE($7, contact_enc),
         phone_hash = COALESCE($8, phone_hash),
         resume_parse_status = CASE WHEN $14 THEN $9 ELSE $15 END,
         resume_parsed_data = CASE WHEN $14 THEN $10::jsonb ELSE resume_parsed_data END,
         resume_score = CASE WHEN $14 THEN $11 ELSE resume_score END,
         resume_analysis = CASE WHEN $14 THEN $12::jsonb ELSE resume_analysis END,
         resume_analyzed_at = CASE WHEN $14 THEN $13 ELSE resume_analyzed_at END
     WHERE id = $1`,
    [
      sessionId,
      nextName,
      nextEdu,
      nextSchool,
      nextYears,
      nextAge,
      nextPhone ? encrypt(nextPhone, config.CONTACT_ENC_KEY) : null,
      nextPhone ? computePhoneHash(config.SESSION_SECRET, nextPhone) : null,
      parsed.status,
      JSON.stringify(parseMeta),
      resumeScore,
      analysis ? JSON.stringify(analysis) : null,
      analyzedAt,
      shouldUpdateAnalysis,
      restoredStatus,
    ],
  );

  return {
    attachmentId: Number(att.id),
    filename: att.filename,
    fields: { ...parsed.fields, age: parsed.fields.age ?? null },
    backfilled,
    analysis: shouldUpdateAnalysis ? analysis : sess.resume_analysis,
    analysisUpdated: shouldUpdateAnalysis,
    status: parsed.status,
    method: parsed.method,
    model: parsed.model,
    ...(parsed.token_name ? { token_name: parsed.token_name } : {}),
    failover_used: Boolean(parsed.failover_used),
    extracted_text_length: parsed.extracted_text_length,
    warnings: parsed.warnings,
    ...(parsed.ai_error ? { ai_error: parsed.ai_error } : {}),
    ...(parsed.ai_retryable ? { ai_retryable: true } : {}),
    analyzedAt: analyzedAt.toISOString(),
  };
}

export interface ScoringResumeContext {
  education?: string;
  work_years?: string;
  overall_score?: number;
  match_level?: string;
  source_method: "ai" | "heuristic";
  parse_method?: "ai" | "heuristic";
  summary: string;
  skill_tags: string[];
  career_highlights: { period: string; org: string; role: string; impact: string }[];
  /** 全量脱敏工作/项目事实（降低交叉核验漏看后续经历造成的误报） */
  resume_facts: string[];
  /** 脱敏简历原文关键摘录 */
  raw_excerpt?: string;
  risks: string[];
}

/** 去除文本中的候选人姓名、中国手机号、邮箱与微信号，避免评分模型看到个人身份信息 */
export function scrubResumePii(text: string, candidateName?: string): string {
  let out = String(text ?? "");
  const cleanName = normalizeCandidateName(candidateName || "");
  if (cleanName && cleanName.length >= 2 && cleanName !== "未命名候选人") {
    out = out.replaceAll(cleanName, "候选人");
  }
  out = out.replace(/(?:\+?86[\s\-]?)?1[3-9]\d[\s\-]?\d{4}[\s\-]?\d{4}/g, "[手机号已脱敏]");
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[邮箱已脱敏]");
  out = out.replace(/(?:微信|WeChat|VX|vx)\s*[：: ]+\s*[A-Za-z0-9_-]{5,28}/gi, "微信：[已脱敏]");
  return out.trim();
}

/** 从已解析的简历分析构建严格脱敏的评分交叉核验上下文（严格隔离 heuristic 规则猜出的技能标签） */
export function buildScoringResumeContext(input: {
  candidateName?: string;
  education?: string | null;
  workYears?: string | null;
  resumeScore?: number | null;
  resumeAnalysis?: ResumeAnalysisReport | null;
}): ScoringResumeContext | undefined {
  const ana = input.resumeAnalysis;
  if (!ana || !ana.summary) return undefined;
  const scrub = (s: string) => scrubResumePii(s, input.candidateName);
  const isAi = ana.method === "ai";
  const rawExcerpt = ana.raw_excerpt ? scrub(ana.raw_excerpt).slice(0, 2200) : undefined;
  return {
    ...(input.education ? { education: input.education } : {}),
    ...(input.workYears ? { work_years: input.workYears } : {}),
    ...(input.resumeScore != null ? { overall_score: Number(input.resumeScore) } : ana.overall_score != null ? { overall_score: ana.overall_score } : {}),
    ...(ana.match_level ? { match_level: ana.match_level } : {}),
    source_method: isAi ? "ai" : "heuristic",
    parse_method: isAi ? "ai" : "heuristic",
    summary: isAi
      ? scrub(ana.summary).slice(0, 400)
      : "（该简历当前为规则初估，尚未完成 AI 深度解析；交叉核验请以 raw_excerpt 脱敏原文为准，勿凭空判矛盾）",
    // 严禁把启发式关键词正则猜出的标签喂给初面做矛盾核验
    skill_tags: isAi ? (ana.skill_tags ?? []).slice(0, 8).map(scrub).filter(Boolean) : [],
    career_highlights: isAi
      ? (ana.career_highlights ?? []).slice(0, 5).map((h) => ({
          period: scrub(h.period || "").slice(0, 40),
          org: scrub(h.org || "").slice(0, 60),
          role: scrub(h.role || "").slice(0, 60),
          impact: scrub(h.impact || "").slice(0, 200),
        }))
      : [],
    resume_facts: isAi ? (ana.resume_facts ?? []).slice(0, 12).map((f) => scrub(f).slice(0, 140)).filter(Boolean) : [],
    ...(rawExcerpt ? { raw_excerpt: rawExcerpt } : {}),
    risks: isAi ? (ana.risks ?? []).slice(0, 4).map((r) => scrub(r).slice(0, 160)).filter(Boolean) : [],
  };
}

export interface BackfillAgesResult {
  scanned: number;
  updated: number;
  items: { id: number; name: string; age: number; source: "resume_text" | "profile_estimate" }[];
}

/** 为尚无年龄（或 force=true 全量重算）的候选人从已归档简历与档案字段提取/计算年龄 */
export async function backfillMissingAgesFromAttachments(db: Db, opts: { force?: boolean } = {}): Promise<BackfillAgesResult> {
  const force = Boolean(opts.force);
  const { rows: sessions } = await db.query<{
    id: number;
    name: string;
    education: string | null;
    work_years: string | null;
    age: number | null;
    att_filename: string | null;
    att_mime: string | null;
    att_content: Buffer | null;
  }>(
    `SELECT s.id, s.name, s.education, s.work_years, s.age,
            att.filename AS att_filename, att.mime_type AS att_mime, att.content AS att_content
     FROM sessions s
     LEFT JOIN LATERAL (
       SELECT ca.filename, ca.mime_type, ca.content
       FROM candidate_attachments ca
       WHERE ca.session_id = s.id
         AND ca.mime_type NOT IN ('image/png', 'image/jpeg', 'image/webp')
       ORDER BY CASE WHEN ca.source = 'candidate_ai_text' THEN 1 ELSE 0 END ASC, ca.created_at DESC, ca.id DESC
       LIMIT 1
     ) att ON true
     WHERE (EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = s.id) OR s.source = 'resume_upload')
       AND ($1::boolean = true OR s.age IS NULL)
     ORDER BY s.id ASC`,
    [force],
  );

  const items: BackfillAgesResult["items"] = [];
  for (const row of sessions) {
    let nextAge: number | null = null;
    let source: "resume_text" | "profile_estimate" = "resume_text";

    if (row.att_content && row.att_filename && row.att_mime) {
      try {
        const text = await extractResumeText({
          filename: row.att_filename,
          mimeType: row.att_mime,
          buffer: row.att_content,
        });
        nextAge = extractAgeFromText(text);
      } catch {
        // 忽略单份损坏附件，继续用档案字段兜底
      }
    }

    if (nextAge == null && row.education) {
      // 兼容历史上误写入 education 的简历抬头片段（如 "向靓洁\n女|年龄：33 岁|..."）
      nextAge = extractAgeFromText(row.education);
    }

    if (nextAge == null) {
      nextAge = estimateAgeFromProfile({ education: row.education, workYears: row.work_years });
      if (nextAge != null) source = "profile_estimate";
    }

    if (nextAge != null && (force || row.age == null)) {
      await db.query(
        force ? "UPDATE sessions SET age = $2 WHERE id = $1" : "UPDATE sessions SET age = $2 WHERE id = $1 AND age IS NULL",
        [row.id, nextAge],
      );
      items.push({ id: Number(row.id), name: row.name, age: nextAge, source });
    }
  }

  return { scanned: sessions.length, updated: items.length, items };
}
