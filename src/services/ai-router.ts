import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { BAR_RAISER_FORMAT_NOTE, DEEPSEEK_FORMAT_NOTE } from "../llm/deepseek.js";
import {
  buildBarRaiserSystemPrompt,
  buildBarRaiserUserPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  generateDataBoundaryTag,
} from "../llm/prompt.js";
import {
  parseBarRaiserAuditOutput,
  parseScoreOutput,
  ScoringError,
  shouldTriggerBarRaiser,
  type ScoreRequest,
  type ScoreResult,
  type Scorer,
} from "../llm/scorer.js";
import { applyBarRaiserAudit, type AuditReportRecord, type BarRaiserAuditOutput } from "../contracts/score-output.js";
import { computeScore } from "../scoring/compute.js";
import { decrypt } from "./crypto.js";
import type { FetchFn } from "./feishu.js";

export type AiProvider = "deepseek" | "openai_compat" | "anthropic";
export type AiScene = "scoring" | "resume_parse" | "job_generate" | "candidate_report";
export type AiLogScene = AiScene | "test";
export type ReasoningEffort = "low" | "high" | "max";

export interface AiRoutingConfig {
  failover_enabled: boolean;
  cooldown_seconds: number;
  env_fallback_enabled: boolean;
}

export interface AiTokenRow {
  id: number;
  name: string;
  provider: AiProvider;
  base_url: string;
  api_key_enc: string;
  api_key_mask: string;
  model: string;
  thinking_enabled: boolean;
  reasoning_effort: ReasoningEffort;
  scenes: AiScene[];
  priority: number;
  enabled: boolean;
  timeout_seconds: number;
  consecutive_failures: number;
  cooldown_until: Date | string | null;
  last_status: "idle" | "ok" | "failed";
  last_latency_ms: number | null;
  last_error: string | null;
  last_used_at: Date | string | null;
  last_tested_at: Date | string | null;
  total_calls: number;
  total_failures: number;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PublicAiToken extends Omit<AiTokenRow, "api_key_enc"> {
  has_api_key: boolean;
  in_cooldown: boolean;
  cooldown_remaining_seconds: number;
}

export interface AiAttemptSummary {
  token_id: number;
  token_name: string;
  provider: AiProvider;
  model: string;
  ok: boolean;
  latency_ms: number;
  error?: string;
}

export interface JsonCompletionInput {
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  /** userPrompt 中是否包含足够的正文文本（用于文本模型在附件存在时的降级判断） */
  hasText?: boolean;
  media?:
    | { kind: "image"; mimeType: "image/png" | "image/jpeg" | "image/webp"; dataB64: string }
    | { kind: "document"; mimeType: "application/pdf"; dataB64: string };
  /** 响应内容结构校验；抛出异常将触发自动切换到下一个模型 */
  validate?: (content: string) => void;
}

export interface FailoverSuccess {
  ok: true;
  content: string;
  model: string;
  tokenId: number;
  tokenName: string;
  provider: AiProvider;
  latencyMs: number;
  failoverUsed: boolean;
  attempts: AiAttemptSummary[];
}

export interface FailoverMiss {
  ok: false;
  reason: "no_tokens" | "all_failed";
  routing: AiRoutingConfig;
  attempts: AiAttemptSummary[];
  errorMessage: string;
  retryable?: boolean;
}

export type FailoverOutcome = FailoverSuccess | FailoverMiss;

const DEFAULT_ROUTING: AiRoutingConfig = {
  failover_enabled: true,
  cooldown_seconds: 180,
  env_fallback_enabled: true,
};

export function maskApiKey(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  const prefix = s.slice(0, Math.min(6, Math.floor(s.length / 3)));
  const suffix = s.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function normalizeApiBaseUrl(raw: string): string {
  return String(raw ?? "").trim().replace(/\/+$/, "");
}

export function isValidApiBaseUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    if (!u.hostname || u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    // 阻断云厂商元数据地址，防止 SSRF 探测实例凭据
    if (host === "169.254.169.254" || host === "metadata.google.internal" || host === "100.100.100.200") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function sanitizeTokenRow(row: AiTokenRow, nowMs = Date.now()): PublicAiToken {
  const { api_key_enc, ...rest } = row;
  const cdMs = row.cooldown_until ? Date.parse(String(row.cooldown_until)) : 0;
  const remaining = cdMs > nowMs ? Math.ceil((cdMs - nowMs) / 1000) : 0;
  return {
    ...rest,
    id: Number(row.id),
    priority: Number(row.priority),
    timeout_seconds: Number(row.timeout_seconds),
    consecutive_failures: Number(row.consecutive_failures),
    total_calls: Number(row.total_calls),
    total_failures: Number(row.total_failures),
    last_latency_ms: row.last_latency_ms != null ? Number(row.last_latency_ms) : null,
    has_api_key: Boolean(api_key_enc),
    in_cooldown: remaining > 0,
    cooldown_remaining_seconds: remaining,
  };
}

export async function getAiRoutingConfig(db: Db): Promise<AiRoutingConfig> {
  try {
    const { rows } = await db.query<{ value: unknown }>(
      "SELECT value FROM system_settings WHERE key = 'ai_routing' LIMIT 1",
    );
    const v = rows[0]?.value;
    if (v && typeof v === "object") {
      const obj = v as Record<string, unknown>;
      return {
        failover_enabled: typeof obj.failover_enabled === "boolean" ? obj.failover_enabled : DEFAULT_ROUTING.failover_enabled,
        cooldown_seconds:
          typeof obj.cooldown_seconds === "number" && Number.isFinite(obj.cooldown_seconds)
            ? Math.min(3600, Math.max(0, Math.round(obj.cooldown_seconds)))
            : DEFAULT_ROUTING.cooldown_seconds,
        env_fallback_enabled:
          typeof obj.env_fallback_enabled === "boolean" ? obj.env_fallback_enabled : DEFAULT_ROUTING.env_fallback_enabled,
      };
    }
  } catch {
    // 迁移未执行前安全回落默认策略
  }
  return { ...DEFAULT_ROUTING };
}

export async function updateAiRoutingConfig(
  db: Db,
  patch: Partial<AiRoutingConfig>,
  actor: string,
): Promise<AiRoutingConfig> {
  const cur = await getAiRoutingConfig(db);
  const next: AiRoutingConfig = {
    failover_enabled: patch.failover_enabled ?? cur.failover_enabled,
    cooldown_seconds:
      patch.cooldown_seconds !== undefined
        ? Math.min(3600, Math.max(0, Math.round(patch.cooldown_seconds)))
        : cur.cooldown_seconds,
    env_fallback_enabled: patch.env_fallback_enabled ?? cur.env_fallback_enabled,
  };
  await db.query(
    `INSERT INTO system_settings (key, value, updated_by, updated_at)
     VALUES ('ai_routing', $1::jsonb, $2, now())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [JSON.stringify(next), actor],
  );
  return next;
}

export async function getAiSummary(db: Db, config: Config) {
  const [tokensRes, routing] = await Promise.all([
    db
      .query<AiTokenRow>("SELECT * FROM ai_tokens ORDER BY priority ASC, id ASC")
      .catch(() => ({ rows: [] as AiTokenRow[] })),
    getAiRoutingConfig(db),
  ]);
  const enabled = tokensRes.rows.filter((t) => t.enabled);
  const primary = enabled[0] ?? null;
  const envConfigured =
    config.SCORER === "deepseek"
      ? Boolean(config.DEEPSEEK_API_KEY)
      : config.SCORER === "claude"
        ? true
        : false;
  const envModel =
    config.SCORER === "deepseek"
      ? config.DEEPSEEK_MODEL
      : config.SCORER === "claude"
        ? config.SCORING_MODEL
        : "mock";
  return {
    total_tokens: tokensRes.rows.length,
    active_token_count: enabled.length,
    primary_name: primary?.name ?? null,
    primary_model: primary?.model ?? (envConfigured ? `${envModel} (环境变量)` : null),
    failover_enabled: routing.failover_enabled,
    env_fallback: {
      scorer: config.SCORER,
      model: envModel,
      configured: envConfigured,
    },
  };
}

class ProviderCallError extends Error {
  constructor(
    message: string,
    readonly immediateCooldown: boolean = false,
    readonly skipWithoutPenalty: boolean = false,
  ) {
    super(message);
  }
}

interface ChatCompletionResp {
  model?: string;
  choices?: { finish_reason?: string; message?: { content?: string | null } }[];
  error?: { message?: string };
}

interface AnthropicResp {
  model?: string;
  stop_reason?: string;
  content?: { type?: string; text?: string }[];
  error?: { message?: string; type?: string };
}

function classifyHttpError(providerLabel: string, status: number, detail: string): ProviderCallError {
  if (status === 401 || status === 403) {
    return new ProviderCallError(`${providerLabel} API Key 无效或无权访问（HTTP ${status}）`, true);
  }
  if (status === 402) {
    return new ProviderCallError(`${providerLabel} 账户余额不足或额度耗尽（HTTP 402）`, true);
  }
  if (status === 429) {
    return new ProviderCallError(`${providerLabel} 触发速率/并发限流（HTTP 429）`, false);
  }
  return new ProviderCallError(`${providerLabel} 请求失败（HTTP ${status}）${detail ? `：${detail.slice(0, 140)}` : ""}`, false);
}

/** 统一底层模型调用（支持 DeepSeek、OpenAI 兼容接口、Anthropic Messages API） */
export async function invokeProviderCompletion(
  token: {
    provider: AiProvider;
    base_url: string;
    apiKey: string;
    model: string;
    thinking_enabled: boolean;
    reasoning_effort: ReasoningEffort;
    timeoutMs: number;
  },
  input: JsonCompletionInput,
  fetchFn: FetchFn = fetch,
): Promise<{ content: string; model: string }> {
  const base = normalizeApiBaseUrl(token.base_url);

  if (token.provider === "anthropic") {
    const endpoint = base.endsWith("/messages")
      ? base
      : base.endsWith("/v1")
        ? `${base}/messages`
        : `${base}/v1/messages`;

    const userBlocks: Record<string, unknown>[] = [];
    if (input.media?.kind === "image") {
      userBlocks.push({
        type: "image",
        source: { type: "base64", media_type: input.media.mimeType, data: input.media.dataB64 },
      });
    } else if (input.media?.kind === "document") {
      userBlocks.push({
        type: "document",
        source: { type: "base64", media_type: input.media.mimeType, data: input.media.dataB64 },
      });
    }
    userBlocks.push({ type: "text", text: input.userPrompt });

    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": token.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: token.model,
        max_tokens: input.maxTokens,
        system: input.systemPrompt,
        messages: [{ role: "user", content: userBlocks }],
      }),
      signal: AbortSignal.timeout(token.timeoutMs),
    });

    const raw = await res.text();
    let data: AnthropicResp;
    try {
      data = JSON.parse(raw) as AnthropicResp;
    } catch {
      throw new ProviderCallError(`Anthropic 返回无法解析（HTTP ${res.status}）`);
    }
    if (!res.ok) {
      throw classifyHttpError("Anthropic", res.status, data.error?.message ?? "");
    }
    if (data.stop_reason === "max_tokens") {
      throw new ProviderCallError("Anthropic 输出被截断（max_tokens）");
    }
    const content = (data.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text!)
      .join("")
      .trim();
    if (!content) throw new ProviderCallError("Anthropic 返回了空内容");
    return { content, model: data.model ?? token.model };
  }

  // DeepSeek / OpenAI 兼容协议
  if (input.media) {
    if (input.media.kind === "image" && token.provider === "deepseek") {
      throw new ProviderCallError("当前文本模型不支持直接识别图片，已自动尝试下一线路", false, true);
    }
    if (input.media.kind === "document" && !input.hasText) {
      throw new ProviderCallError("当前文本模型不支持直接识别扫描件 PDF，已自动尝试下一线路", false, true);
    }
  }
  const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const providerLabel = token.provider === "deepseek" ? "DeepSeek" : "OpenAI 兼容接口";
  const effectiveMaxTokens =
    token.provider === "deepseek" && token.thinking_enabled
      ? Math.max(input.maxTokens, 32768)
      : input.maxTokens;

  const userMessageContent: unknown =
    token.provider === "openai_compat" && input.media?.kind === "image"
      ? [
          {
            type: "image_url",
            image_url: { url: `data:${input.media.mimeType};base64,${input.media.dataB64}` },
          },
          { type: "text", text: input.userPrompt },
        ]
      : input.userPrompt;

  const sendOpenAiCompat = async (withResponseFormat: boolean) => {
    const bodyObj: Record<string, unknown> = {
      model: token.model,
      max_tokens: effectiveMaxTokens,
      messages: [
        { role: "system", content: input.systemPrompt },
        { role: "user", content: userMessageContent },
      ],
    };
    if (withResponseFormat) {
      bodyObj.response_format = { type: "json_object" };
    }
    if (token.provider === "deepseek" && token.thinking_enabled) {
      bodyObj.thinking = { type: "enabled" };
      bodyObj.reasoning_effort = token.reasoning_effort;
    }
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token.apiKey}`,
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(token.timeoutMs),
    });
    const text = await res.text();
    return { res, text };
  };

  let { res, text } = await sendOpenAiCompat(true);
  // 部分 OpenAI 兼容网关或旧模型不支持 response_format: json_object，自动降级重试一次
  if (!res.ok && res.status === 400 && /response_format/i.test(text) && token.provider === "openai_compat") {
    ({ res, text } = await sendOpenAiCompat(false));
  }

  let data: ChatCompletionResp;
  try {
    data = JSON.parse(text) as ChatCompletionResp;
  } catch {
    throw new ProviderCallError(`${providerLabel} 返回无法解析（HTTP ${res.status}）`);
  }
  if (!res.ok) {
    throw classifyHttpError(providerLabel, res.status, data.error?.message ?? "");
  }
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") {
    throw new ProviderCallError(`${providerLabel} 输出被截断（max_tokens）`);
  }
  if (choice?.finish_reason === "content_filter") {
    throw new ProviderCallError(`${providerLabel} 内容审核拦截了本次请求`);
  }
  const content = choice?.message?.content?.trim();
  if (!content) {
    throw new ProviderCallError(`${providerLabel} 返回了空内容`);
  }
  return { content, model: data.model ?? token.model };
}

async function logAiCall(
  db: Db,
  entry: {
    tokenId: number | null;
    tokenName: string;
    provider: string;
    model: string;
    scene: AiLogScene;
    status: "ok" | "failed";
    isFallback: boolean;
    attemptIndex: number;
    latencyMs: number;
    error?: string | null;
    targetRef?: string | null;
  },
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO ai_call_logs
         (token_id, token_name, provider, model, scene, status, is_fallback, attempt_index, latency_ms, error, target_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        entry.tokenId,
        entry.tokenName,
        entry.provider,
        entry.model,
        entry.scene,
        entry.status,
        entry.isFallback,
        entry.attemptIndex,
        entry.latencyMs,
        entry.error ?? null,
        entry.targetRef ?? null,
      ],
    );
  } catch {
    // 审计日志写入失败不影响主流程
  }
}

/** 按优先级 + 冷却状态挑选候选线路并自动执行 A -> B -> C 智能故障切换 */
export async function runJsonWithFailover(
  db: Db,
  config: Config,
  opts: {
    scene: AiScene;
    input: JsonCompletionInput;
    targetRef?: string;
    fetchFn?: FetchFn;
    /** 跨模型审计优先策略：若有其他健康线路，优先选择非该 tokenId 的线路（实现跨家族 Bar Raiser 互审） */
    preferExcludeTokenId?: number;
  },
): Promise<FailoverOutcome> {
  const routing = await getAiRoutingConfig(db);
  let rows: AiTokenRow[] = [];
  try {
    const res = await db.query<AiTokenRow>(
      opts.scene === "job_generate" || opts.scene === "candidate_report"
        ? `SELECT *
           FROM ai_tokens
           WHERE enabled = true
           ORDER BY (CASE WHEN $1 = ANY(scenes) THEN 0 ELSE 1 END) ASC, priority ASC, id ASC`
        : `SELECT *
           FROM ai_tokens
           WHERE enabled = true AND $1 = ANY(scenes)
           ORDER BY priority ASC, id ASC`,
      [opts.scene],
    );
    rows = res.rows;
  } catch {
    return { ok: false, reason: "no_tokens", routing, attempts: [], errorMessage: "未配置后台 AI Token" };
  }

  if (rows.length === 0) {
    return { ok: false, reason: "no_tokens", routing, attempts: [], errorMessage: "未配置适用于当前场景的 AI Token" };
  }

  // 健康线路优先，处于冷却期内的线路自动降权放到队尾作为最后兜底
  const nowMs = Date.now();
  const healthy = rows.filter((r) => !r.cooldown_until || Date.parse(String(r.cooldown_until)) <= nowMs);
  const cooling = rows.filter((r) => r.cooldown_until && Date.parse(String(r.cooldown_until)) > nowMs);
  let ordered = [...healthy, ...cooling];
  if (opts.preferExcludeTokenId != null && healthy.length > 1) {
    const others = healthy.filter((r) => Number(r.id) !== opts.preferExcludeTokenId);
    const excluded = healthy.filter((r) => Number(r.id) === opts.preferExcludeTokenId);
    ordered = [...others, ...excluded, ...cooling];
  }
  const candidates = routing.failover_enabled ? ordered : ordered.slice(0, 1);

  const attempts: AiAttemptSummary[] = [];
  let hadRealFailure = false;

  for (let i = 0; i < candidates.length; i++) {
    const tok = candidates[i]!;
    const attemptIndex = i + 1;
    const isFallback = hadRealFailure;
    const startMs = Date.now();

    let apiKey: string;
    try {
      apiKey = decrypt(tok.api_key_enc, config.CONTACT_ENC_KEY);
    } catch {
      hadRealFailure = true;
      const errMsg = "API Key 解密失败，请重新编辑保存密钥";
      attempts.push({ token_id: Number(tok.id), token_name: tok.name, provider: tok.provider, model: tok.model, ok: false, latency_ms: 0, error: errMsg });
      await logAiCall(db, {
        tokenId: Number(tok.id),
        tokenName: tok.name,
        provider: tok.provider,
        model: tok.model,
        scene: opts.scene,
        status: "failed",
        isFallback,
        attemptIndex,
        latencyMs: 0,
        error: errMsg,
        targetRef: opts.targetRef ?? null,
      });
      continue;
    }

    try {
      const configuredTimeoutMs = Number(tok.timeout_seconds || 180) * 1000;
      const effectiveTimeoutMs =
        opts.scene === "resume_parse" && tok.thinking_enabled
          ? Math.max(configuredTimeoutMs, 180_000)
          : configuredTimeoutMs;
      const result = await invokeProviderCompletion(
        {
          provider: tok.provider,
          base_url: tok.base_url,
          apiKey,
          model: tok.model,
          thinking_enabled: tok.thinking_enabled,
          reasoning_effort: tok.reasoning_effort,
          timeoutMs: effectiveTimeoutMs,
        },
        opts.input,
        opts.fetchFn,
      );
      if (opts.input.validate) {
        opts.input.validate(result.content);
      }
      const latencyMs = Math.max(1, Date.now() - startMs);
      attempts.push({
        token_id: Number(tok.id),
        token_name: tok.name,
        provider: tok.provider,
        model: result.model,
        ok: true,
        latency_ms: latencyMs,
      });

      await db
        .query(
          `UPDATE ai_tokens
           SET last_status = 'ok',
               last_error = NULL,
               last_latency_ms = $2,
               last_used_at = now(),
               consecutive_failures = 0,
               cooldown_until = NULL,
               total_calls = total_calls + 1,
               updated_at = now()
           WHERE id = $1`,
          [tok.id, latencyMs],
        )
        .catch(() => {});

      await logAiCall(db, {
        tokenId: Number(tok.id),
        tokenName: tok.name,
        provider: tok.provider,
        model: result.model,
        scene: opts.scene,
        status: "ok",
        isFallback,
        attemptIndex,
        latencyMs,
        targetRef: opts.targetRef ?? null,
      });

      return {
        ok: true,
        content: result.content,
        model: result.model,
        tokenId: Number(tok.id),
        tokenName: tok.name,
        provider: tok.provider,
        latencyMs,
        failoverUsed: isFallback,
        attempts,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startMs);
      const errMsg = err instanceof Error ? err.message : String(err);
      const skipPenalty = err instanceof ProviderCallError && err.skipWithoutPenalty;
      const immediate = err instanceof ProviderCallError && err.immediateCooldown;
      const nextFails = Number(tok.consecutive_failures || 0) + 1;
      const shouldCooldown = !skipPenalty && routing.cooldown_seconds > 0 && (immediate || nextFails >= 2);
      const cooldownUntil = shouldCooldown ? new Date(Date.now() + routing.cooldown_seconds * 1000) : null;

      attempts.push({
        token_id: Number(tok.id),
        token_name: tok.name,
        provider: tok.provider,
        model: tok.model,
        ok: false,
        latency_ms: latencyMs,
        error: errMsg,
      });

      if (!skipPenalty) {
        hadRealFailure = true;
        await db
          .query(
            `UPDATE ai_tokens
             SET last_status = 'failed',
                 last_error = $2,
                 last_latency_ms = $3,
                 last_used_at = now(),
                 consecutive_failures = consecutive_failures + 1,
                 cooldown_until = COALESCE($4, cooldown_until),
                 total_calls = total_calls + 1,
                 total_failures = total_failures + 1,
                 updated_at = now()
             WHERE id = $1`,
            [tok.id, errMsg.slice(0, 500), latencyMs, cooldownUntil],
          )
          .catch(() => {});

        await logAiCall(db, {
          tokenId: Number(tok.id),
          tokenName: tok.name,
          provider: tok.provider,
          model: tok.model,
          scene: opts.scene,
          status: "failed",
          isFallback,
          attemptIndex,
          latencyMs,
          error: errMsg.slice(0, 500),
          targetRef: opts.targetRef ?? null,
        });
      }
    }
  }

  const summary = attempts.map((a) => `${a.token_name}(${a.model}): ${a.error}`).join("；");
  const allNonRetryableAuth =
    attempts.length > 0 &&
    attempts.every((a) => /HTTP (?:401|402|403)\b|API Key 无效|余额不足|解密失败/.test(a.error || ""));
  return {
    ok: false,
    reason: "all_failed",
    routing,
    attempts,
    errorMessage: `所有可用 AI 模型均调用失败：${summary}`,
    retryable: !allNonRetryableAuth,
  };
}

/** 测试单个 AI Token 的实时连通性与响应耗时 */
export async function testAiToken(
  db: Db,
  config: Config,
  tokenId: number,
  fetchFn: FetchFn = fetch,
): Promise<{ ok: boolean; latency_ms: number; model: string; message: string }> {
  const { rows } = await db.query<AiTokenRow>("SELECT * FROM ai_tokens WHERE id = $1 LIMIT 1", [tokenId]);
  const tok = rows[0];
  if (!tok) throw new Error("AI Token 配置不存在");

  let apiKey: string;
  try {
    apiKey = decrypt(tok.api_key_enc, config.CONTACT_ENC_KEY);
  } catch {
    throw new Error("API Key 解密失败，请重新填写密钥保存");
  }

  const startMs = Date.now();
  try {
    const res = await invokeProviderCompletion(
      {
        provider: tok.provider,
        base_url: tok.base_url,
        apiKey,
        model: tok.model,
        thinking_enabled: false,
        reasoning_effort: "low",
        timeoutMs: Math.min(25_000, Number(tok.timeout_seconds || 30) * 1000),
      },
      {
        systemPrompt: "你是接口连通性检测助手，请仅回复一个 JSON 对象：{\"ok\":true}",
        userPrompt: "ping",
        maxTokens: 1024,
      },
      fetchFn,
    );
    const latencyMs = Math.max(1, Date.now() - startMs);
    await db.query(
      `UPDATE ai_tokens
       SET last_status = 'ok',
           last_error = NULL,
           last_latency_ms = $2,
           last_tested_at = now(),
           consecutive_failures = 0,
           cooldown_until = NULL,
           updated_at = now()
       WHERE id = $1`,
      [tok.id, latencyMs],
    );
    await logAiCall(db, {
      tokenId: Number(tok.id),
      tokenName: tok.name,
      provider: tok.provider,
      model: res.model,
      scene: "test",
      status: "ok",
      isFallback: false,
      attemptIndex: 1,
      latencyMs,
      targetRef: `token:${tok.id}`,
    });
    return {
      ok: true,
      latency_ms: latencyMs,
      model: res.model,
      message: `连通测试通过（模型 ${res.model}，耗时 ${latencyMs} ms）`,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startMs);
    const errMsg = err instanceof Error ? err.message : String(err);
    await db.query(
      `UPDATE ai_tokens
       SET last_status = 'failed',
           last_error = $2,
           last_latency_ms = $3,
           last_tested_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [tok.id, errMsg.slice(0, 500), latencyMs],
    );
    await logAiCall(db, {
      tokenId: Number(tok.id),
      tokenName: tok.name,
      provider: tok.provider,
      model: tok.model,
      scene: "test",
      status: "failed",
      isFallback: false,
      attemptIndex: 1,
      latencyMs,
      error: errMsg.slice(0, 500),
      targetRef: `token:${tok.id}`,
    });
    return {
      ok: false,
      latency_ms: latencyMs,
      model: tok.model,
      message: errMsg,
    };
  }
}

/** 统一初面评分器（v2.1）：Pass 1 原子结构化主评 + Pass 2 Bar Raiser 批判性审计（优先跨模型，失败优雅降级） */
export class RouterScorer implements Scorer {
  constructor(
    private readonly db: Db,
    private readonly config: Config,
    private readonly fallbackScorer?: Scorer,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async score(req: ScoreRequest): Promise<ScoreResult> {
    const boundary = generateDataBoundaryTag();
    const userPrompt = buildUserPrompt(
      req.submission,
      req.track,
      req.injectionHits,
      req.jobContext,
      req.resumeContext,
      req.workSnapshots,
      req.signals,
      boundary,
    );
    const parsedOutputRef: { value: ReturnType<typeof parseScoreOutput> | null } = { value: null };

    const outcome = await runJsonWithFailover(this.db, this.config, {
      scene: "scoring",
      targetRef: `code:${req.submission.code}`,
      fetchFn: this.fetchFn,
      input: {
        systemPrompt: buildSystemPrompt(req.jobContext, boundary) + DEEPSEEK_FORMAT_NOTE,
        userPrompt,
        maxTokens: 16384,
        validate: (content) => {
          parsedOutputRef.value = parseScoreOutput(content);
        },
      },
    });

    if (outcome.ok) {
      const pass1Output = parsedOutputRef.value;
      if (!pass1Output) throw new ScoringError("评分模型返回为空");
      const modelLabel = outcome.failoverUsed ? `${outcome.model} (自动切换)` : outcome.model;
      const pass1Computed = computeScore(pass1Output, pass1Output.ops_track_confirmed, {
        signals: req.signals,
        jobRubricConfig: req.jobContext?.rubricConfig,
      });

      if (
        req.enableBarRaiser !== false &&
        shouldTriggerBarRaiser(pass1Computed.total, pass1Output.flags, req.signals, req.forceAudit)
      ) {
        const parsedAuditRef: { value: BarRaiserAuditOutput | null } = { value: null };
        try {
          const auditOutcome = await runJsonWithFailover(this.db, this.config, {
            scene: "scoring",
            targetRef: `audit:${req.submission.code}`,
            fetchFn: this.fetchFn,
            preferExcludeTokenId: outcome.tokenId,
            input: {
              systemPrompt: buildBarRaiserSystemPrompt(req.jobContext, boundary) + BAR_RAISER_FORMAT_NOTE,
              userPrompt: buildBarRaiserUserPrompt({ pass1UserPrompt: userPrompt, pass1Output, pass1Computed }),
              maxTokens: 8192,
              validate: (content) => {
                parsedAuditRef.value = parseBarRaiserAuditOutput(content);
              },
            },
          });

          const parsedAudit = parsedAuditRef.value;
          if (auditOutcome.ok && parsedAudit) {
            const merged = applyBarRaiserAudit(pass1Output, parsedAudit);
            const finalComputed = computeScore(merged.output, merged.output.ops_track_confirmed, {
              signals: req.signals,
              jobRubricConfig: req.jobContext?.rubricConfig,
            });
            const auditReport: AuditReportRecord = {
              status: merged.applied.length > 0 || merged.addedFlags.length > 0 ? "applied" : "clean",
              auditor_model: auditOutcome.model,
              cross_model: auditOutcome.tokenId !== outcome.tokenId,
              pass1_total: pass1Computed.total,
              final_total: finalComputed.total,
              delta: finalComputed.total - pass1Computed.total,
              adjustments_applied: merged.applied,
              added_flags: merged.addedFlags,
              injection_detected: parsedAudit.injection_detected,
              audit_summary: parsedAudit.audit_summary || "Bar Raiser 批判性复核完成",
            };
            return { output: merged.output, model: modelLabel, auditReport };
          }

          return {
            output: pass1Output,
            model: modelLabel,
            auditReport: {
              status: "skipped",
              pass1_total: pass1Computed.total,
              final_total: pass1Computed.total,
              delta: 0,
              adjustments_applied: [],
              added_flags: [],
              injection_detected: false,
              audit_summary: "Bar Raiser 审计暂不可用，已优雅降级保留 Pass 1 结果",
              skip_reason: auditOutcome.ok ? "审计解析为空" : auditOutcome.errorMessage,
            },
          };
        } catch (err) {
          return {
            output: pass1Output,
            model: modelLabel,
            auditReport: {
              status: "skipped",
              pass1_total: pass1Computed.total,
              final_total: pass1Computed.total,
              delta: 0,
              adjustments_applied: [],
              added_flags: [],
              injection_detected: false,
              audit_summary: "Bar Raiser 审计异常，已优雅降级保留 Pass 1 结果",
              skip_reason: err instanceof Error ? err.message : String(err),
            },
          };
        }
      }

      return {
        output: pass1Output,
        model: modelLabel,
        auditReport: {
          status: "not_triggered",
          pass1_total: pass1Computed.total,
          final_total: pass1Computed.total,
          delta: 0,
          adjustments_applied: [],
          added_flags: [],
          injection_detected: false,
          audit_summary: "未达 Bar Raiser 审计触发阈值",
        },
      };
    }

    if (outcome.reason === "no_tokens" && this.fallbackScorer) {
      return this.fallbackScorer.score(req);
    }

    if (outcome.reason === "all_failed" && outcome.routing.env_fallback_enabled && this.fallbackScorer) {
      return this.fallbackScorer.score(req);
    }

    throw new ScoringError(outcome.errorMessage || "没有可用的 AI 评分模型，请前往后台「Token管理」配置");
  }
}
