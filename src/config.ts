import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const key32 = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "必须是 base64 编码的 32 字节密钥");

const EnvSchema = z.object({
  PORT: z.coerce.number().int().default(8790),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:8790"),
  TRUST_PROXY: bool,
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET 至少 32 个字符"),
  CONTACT_ENC_KEY: key32,
  ADMIN_PASSWORD: optionalString,
  FEISHU_APP_ID: optionalString,
  FEISHU_APP_SECRET: optionalString,
  ADMIN_FEISHU_ALLOW: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [])),
  SCORER: z.enum(["deepseek", "claude", "mock"]).default("deepseek"),
  SCORING_MODEL: z.string().default("claude-opus-5-5"),
  DEEPSEEK_API_KEY: optionalString,
  DEEPSEEK_MODEL: z.string().default("deepseek-v4-pro"),
  DEEPSEEK_BASE_URL: z.string().url().default("https://api.deepseek.com"),
  DEEPSEEK_EFFORT: z.enum(["low", "high", "max"]).default("high"),
  FEISHU_WEBHOOK_URL: optionalString,
  FEISHU_WEBHOOK_SECRET: optionalString,
  DEFAULT_INTERVIEWER_OPEN_ID: optionalString,
  CLAIM_LIMIT_PER_DAY: z.coerce.number().int().positive().default(5),
  RETENTION_DAYS: z.coerce.number().int().positive().default(180),
  CODE_TTL_DAYS: z.coerce.number().int().positive().default(7),
});

export type Config = z.infer<typeof EnvSchema> & { publicBaseUrl: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`配置错误：\n${issues}`);
  }
  const cfg = parsed.data;
  if (!cfg.ADMIN_PASSWORD && !(cfg.FEISHU_APP_ID && cfg.FEISHU_APP_SECRET)) {
    throw new Error("配置错误：ADMIN_PASSWORD 与飞书 OAuth（FEISHU_APP_ID、FEISHU_APP_SECRET）至少配置一种");
  }
  if (cfg.SCORER === "deepseek" && !cfg.DEEPSEEK_API_KEY) {
    throw new Error("配置错误：SCORER=deepseek 时需要 DEEPSEEK_API_KEY");
  }
  return { ...cfg, publicBaseUrl: cfg.PUBLIC_BASE_URL.replace(/\/+$/, "") };
}
