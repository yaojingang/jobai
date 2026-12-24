import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { runJsonWithFailover } from "./ai-router.js";
import type { FetchFn } from "./feishu.js";

export interface PairwiseCandidateInput {
  id: number;
  name: string;
  job_title: string;
  total: number;
  composite_score?: number | null;
  resume_score?: number | null;
  domain_fit_tier?: string | null;
  track?: string | null;
  summary: string;
  highlights: string[];
  concerns: string[];
  flags: string[];
  works_count: number;
  dimensions: { key: string; label: string; score: number; scale_max?: number; evidence_tier?: string }[];
}

export interface PairwiseMatchOutcome {
  a_id: number;
  b_id: number;
  a_name: string;
  b_name: string;
  winner_id: number | null; // null 表示平局或正反位次不一致（消位置偏置）
  consistent_across_swap: boolean;
  margin: "clear" | "slight" | "tie";
  key_reason: string;
}

export interface PairwiseRankedCandidate {
  id: number;
  name: string;
  rank: number;
  bt_rating: number;
  wins: number;
  ties: number;
  losses: number;
  pointwise_total: number;
  composite_score: number | null;
  edge_summary: string;
}

export interface PairwiseComparisonResult {
  method: "ai_swap_pairwise" | "heuristic_pairwise";
  model: string;
  candidate_count: number;
  ranking: PairwiseRankedCandidate[];
  matches: PairwiseMatchOutcome[];
}

const DuelSchema = z.object({
  winner: z.enum(["A", "B", "TIE"]),
  margin: z.enum(["clear", "slight", "tie"]).default("slight"),
  reason: z.string().default(""),
});

const PAIRWISE_SYSTEM_PROMPT = `你是JobAI的资深招聘委员会主席，负责对同一岗位的两位候选人（候选人 A vs 候选人 B）做客观的两两对比排序（Pairwise Evaluation）。
评判优先级（从高到低）：
1. 真实可核验的 AI 工具化落地与提效闭环（严防 AI 润色套话与无证空谈）；
2. 岗位业务与流量生态实操契合度（如 GEO、SEO、新媒体流量矩阵、KOL 账号、流量/内容项目管理与真实业务转化）；
3. 履历与面试一致性（无严重矛盾、无疑似代写或过度美化）。

注意：
- 严禁仅因为文字更长或格式更工整而判胜，只看实操深度、证据硬度与岗位适配度。
- 若两位候选人实力非常接近或各有明显不可比长短板，可判 "TIE"。
- 只输出单个合法 JSON 对象：{"winner":"A"|"B"|"TIE","margin":"clear"|"slight"|"tie","reason":"一句话说明核心胜负手（60字以内）"}`;

function candidateDigest(c: PairwiseCandidateInput) {
  return {
    job_title: c.job_title,
    pointwise_total: c.total,
    resume_score: c.resume_score ?? null,
    domain_fit_tier: c.domain_fit_tier ?? null,
    works_count: c.works_count,
    flags: c.flags,
    summary: c.summary.slice(0, 200),
    highlights: c.highlights.slice(0, 3),
    concerns: c.concerns.slice(0, 3),
    key_dimensions: c.dimensions.slice(0, 8).map((d) => ({
      label: d.label,
      score: `${d.score}/${d.scale_max ?? 5}`,
      tier: d.evidence_tier ?? "",
    })),
  };
}

function parseDuel(raw: string): z.infer<typeof DuelSchema> {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const m = cleaned.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(m ? m[0] : cleaned) as Record<string, unknown>;
  if (typeof parsed.winner === "string") parsed.winner = parsed.winner.trim().toUpperCase();
  return DuelSchema.parse(parsed);
}

/** 轻量 Bradley-Terry 迭代求解潜在实力分（映射到 1000 基准 Elo 刻度） */
export function computeBradleyTerryRatings(
  ids: number[],
  matches: PairwiseMatchOutcome[],
): Map<number, number> {
  const strength = new Map<number, number>();
  for (const id of ids) strength.set(id, 1.0);
  if (ids.length <= 1 || matches.length === 0) {
    const flat = new Map<number, number>();
    for (const id of ids) flat.set(id, 1000);
    return flat;
  }

  // 25 轮 MM 迭代（带微量拉普拉斯先验，防止全胜/全败发散）
  for (let iter = 0; iter < 25; iter++) {
    const next = new Map<number, number>();
    for (const i of ids) {
      let w_i = 0.25;
      let denom = 0.25;
      const p_i = strength.get(i)!;
      for (const m of matches) {
        if (m.a_id !== i && m.b_id !== i) continue;
        const j = m.a_id === i ? m.b_id : m.a_id;
        const p_j = strength.get(j)!;
        const weight = m.margin === "clear" ? 1.25 : 1.0;
        if (m.winner_id === i) w_i += weight;
        else if (m.winner_id === null) w_i += 0.5 * weight;
        denom += weight / (p_i + p_j);
      }
      next.set(i, Math.max(0.05, w_i / Math.max(1e-6, denom)));
    }
    const geoMean = Math.exp([...next.values()].reduce((s, v) => s + Math.log(v), 0) / ids.length);
    for (const [k, v] of next) strength.set(k, v / geoMean);
  }

  const ratings = new Map<number, number>();
  for (const [id, s] of strength) {
    ratings.set(id, Math.round(1000 + 173.7178 * Math.log(s)));
  }
  return ratings;
}

/** 对短名单候选人（2–6 人）执行位置交换两两对比（Swap-Position Pairwise + Bradley-Terry） */
export async function compareCandidatesPairwise(
  db: Db,
  config: Config,
  candidates: PairwiseCandidateInput[],
  fetchFn: FetchFn = fetch,
): Promise<PairwiseComparisonResult> {
  if (candidates.length < 2 || candidates.length > 6) {
    throw new Error("短名单 Pairwise 对比仅支持 2 到 6 位已完成评分的候选人");
  }

  const pairs: [PairwiseCandidateInput, PairwiseCandidateInput][] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      pairs.push([candidates[i]!, candidates[j]!]);
    }
  }

  const runSingleDuel = async (first: PairwiseCandidateInput, second: PairwiseCandidateInput) => {
    const parsedRef: { value: z.infer<typeof DuelSchema> | null } = { value: null };
    const prompt = `候选人 A：\n${JSON.stringify(candidateDigest(first), null, 2)}\n\n候选人 B：\n${JSON.stringify(candidateDigest(second), null, 2)}\n\n请输出对比结果 JSON。`;
    const out = await runJsonWithFailover(db, config, {
      scene: "scoring",
      targetRef: `pairwise:${first.id}v${second.id}`,
      fetchFn,
      input: {
        systemPrompt: PAIRWISE_SYSTEM_PROMPT,
        userPrompt: prompt,
        maxTokens: 1024,
        validate: (content) => {
          parsedRef.value = parseDuel(content);
        },
      },
    });
    if (out.ok && parsedRef.value) return { ok: true as const, duel: parsedRef.value, model: out.model };
    return { ok: false as const };
  };

  const matches: PairwiseMatchOutcome[] = [];
  let usedAi = false;
  let usedModel = "heuristic";

  for (const [a, b] of pairs) {
    // 位置交换双向盲测：A-vs-B 与 B-vs-A，消除位置偏置
    const [ab, ba] = config.SCORER === "mock" ? [{ ok: false as const }, { ok: false as const }] : await Promise.all([runSingleDuel(a, b), runSingleDuel(b, a)]);

    if (ab.ok && ba.ok) {
      usedAi = true;
      usedModel = ab.model;
      // ab 中 A=a, B=b；ba 中 A=b, B=a
      const abWinner = ab.duel.winner === "A" ? a.id : ab.duel.winner === "B" ? b.id : null;
      const baWinner = ba.duel.winner === "A" ? b.id : ba.duel.winner === "B" ? a.id : null;
      const consistent = abWinner === baWinner;
      const winnerId = consistent ? abWinner : null;
      const margin: PairwiseMatchOutcome["margin"] = !consistent
        ? "tie"
        : winnerId === null
          ? "tie"
          : ab.duel.margin === "clear" && ba.duel.margin === "clear"
            ? "clear"
            : "slight";
      matches.push({
        a_id: a.id,
        b_id: b.id,
        a_name: a.name,
        b_name: b.name,
        winner_id: winnerId,
        consistent_across_swap: consistent,
        margin,
        key_reason: consistent
          ? ab.duel.reason || ba.duel.reason || "综合实操与匹配度胜出"
          : `正反位次判定不一致（已自动判平消除位置偏置）：${ab.duel.reason || "双方接近"}`,
      });
    } else {
      // 无可用 AI Token 或 mock 模式时，基于综合分 + 风险标记确定性对比兜底
      const effA = (a.composite_score ?? a.total) - a.flags.filter((f) => f !== "paste").length * 3 + Math.min(3, a.works_count);
      const effB = (b.composite_score ?? b.total) - b.flags.filter((f) => f !== "paste").length * 3 + Math.min(3, b.works_count);
      const diff = effA - effB;
      const winnerId = Math.abs(diff) < 2 ? null : diff > 0 ? a.id : b.id;
      const margin: PairwiseMatchOutcome["margin"] = Math.abs(diff) >= 8 ? "clear" : winnerId ? "slight" : "tie";
      matches.push({
        a_id: a.id,
        b_id: b.id,
        a_name: a.name,
        b_name: b.name,
        winner_id: winnerId,
        consistent_across_swap: true,
        margin,
        key_reason:
          winnerId === null
            ? "综合得分与风险画像接近，建议并行约面"
            : `${winnerId === a.id ? a.name : b.name} 在综合分、作品佐证与低风险指标上更有优势`,
      });
    }
  }

  const ratings = computeBradleyTerryRatings(
    candidates.map((c) => c.id),
    matches,
  );

  const stats = new Map<number, { wins: number; ties: number; losses: number; reasons: string[] }>();
  for (const c of candidates) stats.set(c.id, { wins: 0, ties: 0, losses: 0, reasons: [] });
  for (const m of matches) {
    const sa = stats.get(m.a_id)!;
    const sb = stats.get(m.b_id)!;
    if (m.winner_id === m.a_id) {
      sa.wins += 1;
      sb.losses += 1;
      sa.reasons.push(`胜 ${m.b_name}：${m.key_reason}`);
    } else if (m.winner_id === m.b_id) {
      sb.wins += 1;
      sa.losses += 1;
      sb.reasons.push(`胜 ${m.a_name}：${m.key_reason}`);
    } else {
      sa.ties += 1;
      sb.ties += 1;
    }
  }

  const ranking: PairwiseRankedCandidate[] = candidates
    .map((c) => {
      const st = stats.get(c.id)!;
      return {
        id: c.id,
        name: c.name,
        rank: 0,
        bt_rating: ratings.get(c.id) ?? 1000,
        wins: st.wins,
        ties: st.ties,
        losses: st.losses,
        pointwise_total: c.total,
        composite_score: c.composite_score ?? null,
        edge_summary: st.reasons[0] || (st.ties > 0 ? "与对手实力接近" : "相对排名靠后，建议结合短板复核"),
      };
    })
    .sort((x, y) => y.bt_rating - x.bt_rating || (y.composite_score ?? y.pointwise_total) - (x.composite_score ?? x.pointwise_total))
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  return {
    method: usedAi ? "ai_swap_pairwise" : "heuristic_pairwise",
    model: usedModel,
    candidate_count: candidates.length,
    ranking,
    matches,
  };
}
