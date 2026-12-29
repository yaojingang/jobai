import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { ROOT } from "./paths.js";

// 本地开发读取项目根目录的 .env；生产环境由部署平台注入环境变量
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
import { createPool } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { createApp } from "./http/app.js";
import { DeepSeekScorer } from "./llm/deepseek.js";
import { ClaudeScorer, MockScorer, type Scorer } from "./llm/scorer.js";
import { RouterScorer } from "./services/ai-router.js";
import { loadBrief } from "./services/brief.js";
import { backfillMissingPhoneHashes } from "./services/candidate-report.js";
import { backfillMissingAgesFromAttachments } from "./services/resume-intake.js";
import { createResumeParser } from "./services/resume-parser.js";
import { startWorker, webhookNotifier } from "./worker/worker.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const ran = await migrate(db);
if (ran.length) console.log("[db] 已执行迁移", ran.join(", "));
void backfillMissingAgesFromAttachments(db)
  .then((res) => {
    if (res.updated > 0) console.log(`[resume] 已为 ${res.updated}/${res.scanned} 位历史候选人自动回填年龄`);
  })
  .catch(() => {});
void backfillMissingPhoneHashes(db, config)
  .then((res) => {
    if (res.updated > 0) console.log(`[phone] 已为 ${res.updated}/${res.scanned} 位历史候选人自动回填 phone_hash`);
  })
  .catch(() => {});

const brief = loadBrief(config.publicBaseUrl);
function createScorer(): { scorer: Scorer; label: string } {
  switch (config.SCORER) {
    case "deepseek":
      return {
        scorer: new DeepSeekScorer({
          apiKey: config.DEEPSEEK_API_KEY!,
          model: config.DEEPSEEK_MODEL,
          baseUrl: config.DEEPSEEK_BASE_URL,
          effort: config.DEEPSEEK_EFFORT,
        }),
        label: `DeepSeek ${config.DEEPSEEK_MODEL}（effort ${config.DEEPSEEK_EFFORT}）`,
      };
    case "claude":
      return { scorer: new ClaudeScorer(config.SCORING_MODEL), label: config.SCORING_MODEL };
    case "mock":
      return { scorer: new MockScorer(), label: "本地模拟" };
  }
}
const { scorer: envScorer, label: envScorerLabel } = createScorer();
const scorer = new RouterScorer(db, config, envScorer);
const resumeParser = createResumeParser(config, undefined, db);
const log = (msg: string, extra?: unknown) => console.log(`[worker] ${msg}`, extra ?? "");

const stopWorker = startWorker({ db, config, scorer, resumeParser, notifier: webhookNotifier(config, db), log });
const app = createApp({ db, config, brief, resumeParser });
const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(`[http] JobAI 招聘服务已启动 http://localhost:${info.port}  AI路由：后台Token优先（兜底：${envScorerLabel}）  面试说明：${brief.version}`);
});

const shutdown = async () => {
  stopWorker();
  server.close();
  await db.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
