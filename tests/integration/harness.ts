import crypto from "node:crypto";
import { loadConfig, type Config } from "../../src/config.js";
import { createPool, type Db } from "../../src/db/pool.js";
import { migrate } from "../../src/db/migrate.js";
import { createApp } from "../../src/http/app.js";
import { loadBrief } from "../../src/services/brief.js";
import type { FetchFn, ScoreCard } from "../../src/services/feishu.js";
import type { Scorer } from "../../src/llm/scorer.js";
import type { ScoreDeps } from "../../src/worker/score-session.js";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://hire:hire@127.0.0.1:54339/hire_test";

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    DATABASE_URL: TEST_DB_URL,
    PUBLIC_BASE_URL: "https://hire.test.local",
    SESSION_SECRET: "test-session-secret-0123456789abcdef",
    CONTACT_ENC_KEY: crypto.randomBytes(32).toString("base64"),
    ADMIN_PASSWORD: "letmein",
    FEISHU_APP_ID: "cli_test",
    FEISHU_APP_SECRET: "secret",
    ADMIN_FEISHU_ALLOW: "ou_allowed,boss@example.com",
    SCORER: "mock",
    CLAIM_LIMIT_PER_DAY: "100",
    ...overrides,
  } as NodeJS.ProcessEnv);
}

export async function resetDb(): Promise<Db> {
  const db = createPool(TEST_DB_URL);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
  return db;
}

export function buildApp(db: Db, config: Config, fetchFn?: FetchFn) {
  const brief = loadBrief(config.publicBaseUrl);
  return { app: createApp({ db, config, brief, fetchFn }), brief };
}

export function scoreDeps(db: Db, config: Config, scorer: Scorer) {
  const cards: ScoreCard[] = [];
  const deps: ScoreDeps = { db, config, scorer, notifier: { notifyScored: async (c) => void cards.push(c) } };
  return { deps, cards };
}

export const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}
