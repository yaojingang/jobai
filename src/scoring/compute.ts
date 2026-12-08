import {
  DIMENSION_KEYS,
  DIMENSIONS,
  MODULE_LABEL,
  standardFor,
  type DimensionKey,
  type Module,
  type OpsTrack,
} from "../contracts/rubric.js";
import type { ScoreOutput } from "../contracts/score-output.js";

export type Recommendation = "优先约面" | "待定" | "暂不推进";

export interface ScoredDimension {
  key: DimensionKey;
  module: Module;
  module_label: string;
  label: string;
  weight: number;
  score: number;
  points: number;
  evidence: string[];
  reason: string;
}

export interface ComputedScore {
  dimensions: ScoredDimension[];
  ai_points: number;
  ops_points: number;
  thinking_points: number;
  base: number;
  bonus: number;
  bonus_tags: string[];
  total: number;
  recommendation: Recommendation;
}

export const BONUS_PER_ITEM = 2;
export const BONUS_CAP = 5;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function recommend(total: number, authenticity: number): Recommendation {
  if (total < 60) return "暂不推进";
  if (total >= 75 && authenticity >= 4) return "优先约面";
  return "待定";
}

/** 根据模型给出的维度分计算各项得分。总分只由这里计算，模型不参与求和。 */
export function computeScore(out: ScoreOutput, track: OpsTrack): ComputedScore {
  const byKey = new Map(out.dimensions.map((d) => [d.key, d]));
  const dimensions: ScoredDimension[] = DIMENSION_KEYS.map((key) => {
    const d = byKey.get(key);
    if (!d) throw new Error(`缺少维度 ${key}`);
    const def = DIMENSIONS[key];
    const score = Math.min(5, Math.max(1, Math.round(d.score)));
    return {
      key,
      module: def.module,
      module_label: MODULE_LABEL[def.module],
      label: standardFor(key, track).label,
      weight: def.weight,
      score,
      points: round2((score / 5) * def.weight),
      evidence: d.evidence,
      reason: d.reason,
    };
  });

  const sum = (m: Module) => round2(dimensions.filter((d) => d.module === m).reduce((a, d) => a + d.points, 0));
  const ai = sum("ai");
  const ops = sum("ops");
  const thinking = sum("thinking");
  const base = round2(ai + ops + thinking);

  const bonus_tags = [
    out.bonus.geo ? "GEO" : null,
    out.bonus.seo ? "SEO" : null,
    out.bonus.automation ? "自动化" : null,
  ].filter((t): t is string => t !== null);
  const bonus = Math.min(BONUS_CAP, bonus_tags.length * BONUS_PER_ITEM);
  const total = Math.min(100, Math.round(base + bonus));

  const authenticity = dimensions.find((d) => d.key === "ai_case_authenticity")!.score;

  return {
    dimensions,
    ai_points: ai,
    ops_points: ops,
    thinking_points: thinking,
    base,
    bonus,
    bonus_tags,
    total,
    recommendation: recommend(total, authenticity),
  };
}
