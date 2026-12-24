/**
 * 只读离线回测脚本（v1 vs v2.1 vs 人工真实漏斗结果）
 * 用法：
 *   npx tsx scripts/backtest-scoring-v2.ts               # 自动通过 jobai CLI 拉取已评样本并运行回测
 *   npx tsx scripts/backtest-scoring-v2.ts --dry-run     # 仅运行确定性规则引擎/模拟评分（不消耗 LLM Token）
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import type { Submission } from "../src/contracts/submission.js";
import { DeepSeekScorer } from "../src/llm/deepseek.js";
import { ClaudeScorer, MockScorer, type Scorer } from "../src/llm/scorer.js";
import { computeCompositeScore, computeScore } from "../src/scoring/compute.js";
import { computeSignals, signalFlags } from "../src/scoring/signals.js";
import { buildScoringResumeContext } from "../src/services/resume-intake.js";
import type { ResumeAnalysisReport } from "../src/services/resume-parser.js";
import { fetchWorkSnapshots } from "../src/services/works-fetcher.js";

const envFile = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // ignore
  }
}

interface LiveCandidateDetail {
  id: number;
  code: string;
  name: string;
  education?: string;
  work_years?: string;
  channel: "mcp" | "http" | "paste";
  started_at?: string | null;
  submitted_at?: string | null;
  total: number;
  recommendation: string;
  resume_score: number | null;
  resume_parse_status: string;
  resume_analysis: ResumeAnalysisReport | null;
  review_status: string;
  rejected_stage: string | null;
  flags: string[];
  submission: Submission;
}

function createBacktestScorer(dryRun: boolean): { scorer: Scorer; mode: string } {
  if (dryRun) return { scorer: new MockScorer(), mode: "mock-dry-run" };
  if (process.env.DEEPSEEK_API_KEY) {
    const model = process.env.DEEPSEEK_MODEL || "deepseek-v4-pro";
    const baseUrl = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
    const effortArg = process.argv.includes("--effort")
      ? process.argv[process.argv.indexOf("--effort") + 1]
      : process.env.DEEPSEEK_EFFORT || "high";
    const effort = (effortArg as "low" | "high" | "max") || "high";
    return {
      scorer: new DeepSeekScorer({ apiKey: process.env.DEEPSEEK_API_KEY, model, baseUrl, effort, timeoutMs: 180_000 }),
      mode: `deepseek:${model}(effort=${effort})`,
    };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const model = process.env.SCORING_MODEL || "claude-opus-5-5";
    return { scorer: new ClaudeScorer(model), mode: `claude:${model}` };
  }
  return { scorer: new MockScorer(), mode: "mock-no-local-api-key" };
}

function humanOutcomeLabel(status: string, rejectedStage: string | null): string {
  if (status === "rejected") {
    if (rejectedStage === "first_done") return "初试 Pass";
    if (rejectedStage === "agent_done") return "Agent面 Pass";
    return `Pass(${rejectedStage || "unknown"})`;
  }
  if (status === "first_pending") return "推进待初试";
  if (status === "first_done") return "已初试";
  if (status === "second_round") return "进复试";
  if (status === "hired") return "已录用";
  return "待筛";
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const { scorer, mode } = createBacktestScorer(dryRun);
  console.log(`[backtest] 启动只读离线回测，评分引擎模式：${mode}`);

  const listRaw = execSync("node cli/jobai.mjs candidates list --limit 100 --json", { encoding: "utf8" });
  const listJson = JSON.parse(listRaw.slice(listRaw.indexOf("{"))) as { items: { id: number; has_submission: boolean }[] };
  const scoredIds = listJson.items.filter((x) => x.has_submission).map((x) => x.id);

  const idsIdx = process.argv.indexOf("--ids");
  const customIds =
    idsIdx >= 0 && process.argv[idsIdx + 1]
      ? process.argv[idsIdx + 1]!.split(",").map((x) => Number(x.trim())).filter(Number.isFinite)
      : null;
  const limitIdx = process.argv.indexOf("--limit");
  const limit = limitIdx >= 0 ? Number(process.argv[limitIdx + 1] || 0) : 0;
  const targetIds = customIds?.length ? customIds : limit > 0 ? scoredIds.slice(0, limit) : scoredIds;
  const concIdx = process.argv.indexOf("--concurrency");
  const concurrency = Math.max(1, Math.min(6, concIdx >= 0 ? Number(process.argv[concIdx + 1] || 4) : 4));

  console.log(`[backtest] 拉取到 ${scoredIds.length} 份已提交 Agent 初面样本，本次回测 ${targetIds.length} 份（并发 ${concurrency}）...\n`);

  const rows: Record<string, string | number>[] = [];

  const evalOne = async (id: number) => {
    const t0 = Date.now();
    const detailRaw = execSync(`node cli/jobai.mjs candidates get ${id} --json`, { encoding: "utf8" });
    const c = JSON.parse(detailRaw.slice(detailRaw.indexOf("{"))) as LiveCandidateDetail;
    if (!c.submission) return null;

    const workSnapshots = await fetchWorkSnapshots(c.submission.supplements?.works, { enabled: !dryRun });
    const worksReachable = workSnapshots.filter((w) => w.status === "reachable" || w.status === "auth_required").length;
    const signals = computeSignals(
      c.submission,
      c.channel || "http",
      {
        nonce: null,
        started_at: c.started_at ? new Date(c.started_at) : null,
        submitted_at: c.submitted_at ? new Date(c.submitted_at) : new Date(),
      },
      { worksReachable, resumeAttached: Boolean(c.resume_analysis) },
    );

    const resumeContext = buildScoringResumeContext({
      candidateName: c.name,
      education: c.education,
      workYears: c.work_years,
      resumeScore: c.resume_score,
      resumeAnalysis: c.resume_analysis,
    });

    const res = await scorer.score({
      submission: c.submission,
      track: c.submission.ops_track,
      injectionHits: signals.prompt_injection,
      resumeContext,
      workSnapshots,
      signals,
    });

    const sysFlags = signalFlags(signals);
    const computed = computeScore(res.output, res.output.ops_track_confirmed, {
      signals,
      extraFlags: sysFlags,
      hasAiResume: c.resume_analysis?.method === "ai",
      auditReport: res.auditReport,
    });
    const composite = computeCompositeScore({
      interviewTotal: computed.total,
      resumeScore: c.resume_score,
      resumeMethod: c.resume_analysis?.method ?? null,
      crossConsistencyScore: computed.cross_consistency_score,
    });

    const v2ResumePreview =
      c.resume_score == null
        ? "-"
        : c.resume_parse_status === "fallback"
          ? `${c.resume_score}→<=72(兜底)`
          : `${c.resume_score}(AI)`;

    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(
      `[backtest] 完成 样本 #${c.id} (${sec}s) | 人工:${humanOutcomeLabel(c.review_status, c.rejected_stage)} | v1:${c.total}(${c.recommendation}) → v2.1:${computed.total}(${computed.recommendation}) | Pass1:${res.auditReport?.pass1_total ?? "-"}→终:${computed.total} | ${computed.domain_fit_tier} | 折减:-${computed.credibility_penalty}`,
    );

    return {
      样本: `#${c.id}`,
      人工结果: humanOutcomeLabel(c.review_status, c.rejected_stage),
      v1初面: `${c.total} (${c.recommendation})`,
      v2初面: `${computed.total} (${computed.recommendation})`,
      审计变化: res.auditReport ? `${res.auditReport.pass1_total}→${computed.total}(${res.auditReport.status})` : "-",
      相关性: computed.domain_fit_tier,
      置信度: `${computed.confidence_level}(${computed.evidence_coverage}%)`,
      风控折减: computed.credibility_penalty ? `-${computed.credibility_penalty}` : "0",
      简历分: v2ResumePreview,
      融合分: composite.composite_score,
    };
  };

  for (let i = 0; i < targetIds.length; i += concurrency) {
    const chunk = targetIds.slice(i, i + concurrency);
    const settled = await Promise.all(
      chunk.map((id) =>
        evalOne(id).catch((err) => {
          const msg = String(err instanceof Error ? err.message : err);
          console.log(`[backtest] 失败 样本 #${id}: ${msg}`);
          return {
            样本: `#${id}`,
            人工结果: "error",
            v1初面: "-",
            v2初面: msg.slice(0, 48),
            审计变化: "-",
            相关性: "-",
            置信度: "-",
            风控折减: "-",
            简历分: "-",
            融合分: "-",
          };
        }),
      ),
    );
    for (const r of settled) if (r) rows.push(r);
  }

  console.table(rows);
}

main().catch((err) => {
  console.error("[backtest] 失败：", err);
  process.exit(1);
});
