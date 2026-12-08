import { describe, expect, it } from "vitest";
import { computeScore, recommend } from "../../src/scoring/compute.js";
import { DIMENSIONS, DIMENSION_KEYS, rubricFor, slotLabelsFor } from "../../src/contracts/rubric.js";
import { ScoreOutputSchema } from "../../src/contracts/score-output.js";
import { redactForScoring } from "../../src/llm/prompt.js";
import { makeScoreOutput, makeSubmission } from "../fixtures.js";

describe("评分表权重", () => {
  it("权重合计 100，模块满分为 50 / 30 / 20", () => {
    const by = (m: string) => DIMENSION_KEYS.filter((k) => DIMENSIONS[k].module === m).reduce((a, k) => a + DIMENSIONS[k].weight, 0);
    expect(by("ai")).toBe(50);
    expect(by("ops")).toBe(30);
    expect(by("thinking")).toBe(20);
  });
});

describe("computeScore", () => {
  it("全部 5 分得 100，全部 1 分得 20", () => {
    const none = { geo: false, seo: false, automation: false };
    expect(computeScore(makeScoreOutput(Array(11).fill(5), none), "data").total).toBe(100);
    expect(computeScore(makeScoreOutput(Array(11).fill(1), none), "data").total).toBe(20);
  });

  it("按权重计算模块分，与手算一致", () => {
    // AI: 5,5,4,4,4 → 10+15+8+8+4=45；运营 4,4,5 → 8+8+10=26；思考 5,4,4 → 7+5.6+4.8=17.4
    const r = computeScore(makeScoreOutput([5, 5, 4, 4, 4, 4, 4, 5, 5, 4, 4], { geo: false, seo: false, automation: false }), "content_growth");
    expect(r.ai_points).toBe(45);
    expect(r.ops_points).toBe(26);
    expect(r.thinking_points).toBe(17.4);
    expect(r.base).toBe(88.4);
    expect(r.total).toBe(88);
    expect(r.recommendation).toBe("优先约面");
  });

  it("加分每项 +2，上限 +5，总分不超过 100", () => {
    const all = { geo: true, seo: true, automation: true };
    const r = computeScore(makeScoreOutput(Array(11).fill(3), all), "project");
    expect(r.bonus).toBe(5);
    expect(r.bonus_tags).toEqual(["GEO", "SEO", "自动化"]);
    expect(r.total).toBe(65);
    expect(computeScore(makeScoreOutput(Array(11).fill(5), all), "project").total).toBe(100);
  });

  it("运营维度名称跟随方向", () => {
    const r = computeScore(makeScoreOutput(Array(11).fill(3)), "data");
    expect(r.dimensions.filter((d) => d.module === "ops").map((d) => d.label)).toEqual(["数据驱动决策", "分析闭环", "数据表达"]);
  });

  it("缺少维度时报错", () => {
    const out = makeScoreOutput(Array(11).fill(3));
    out.dimensions.pop();
    expect(() => computeScore(out, "data")).toThrow();
    expect(ScoreOutputSchema.safeParse(out).success).toBe(false);
  });
});

describe("recommend", () => {
  it.each([
    [80, 4, "优先约面"],
    [80, 3, "待定"],
    [75, 5, "优先约面"],
    [74, 5, "待定"],
    [60, 2, "待定"],
    [59, 5, "暂不推进"],
    [90, 2, "待定"],
  ])("总分 %i、案例真实性 %i → %s", (total, auth, expected) => {
    expect(recommend(total, auth)).toBe(expected);
  });
});

describe("面试协议版本兼容（V1 vs V2 题位与证据映射）", () => {
  it("2026-12-06.* 历史版本保持 V1 题位与证据映射", () => {
    expect(slotLabelsFor("2026-12-06.1").Q1).toBe("案例真实性");
    const r1 = rubricFor("content_growth", "2026-12-06.1");
    expect(r1.dimensions.find((d) => d.key === "ai_case_authenticity")?.evidence_slots).toEqual(["Q1"]);
    expect(r1.dimensions.find((d) => d.key === "ops_1")?.evidence_slots).toEqual(["Q7", "Q8"]);
    const redacted = redactForScoring(makeSubmission("GEO-V1TEST", { brief_version: "2026-12-06.1" }));
    expect(redacted.qa[0]?.slot_focus).toBe("案例真实性");
  });

  it("2026-12-07.* 新版本使用四模块 10 题题位与证据映射", () => {
    expect(slotLabelsFor("2026-12-07.1").Q1).toBe("代表成功项目");
    expect(slotLabelsFor("2026-12-07.1").Q6).toBe("增长投放与强项");
    expect(slotLabelsFor("2026-12-07.1").Q8).toBe("GEO 认知与经验");
    const r2 = rubricFor("content_growth", "2026-12-07.1");
    expect(r2.dimensions.find((d) => d.key === "ai_case_authenticity")?.evidence_slots).toEqual(["Q3", "Q4"]);
    expect(r2.dimensions.find((d) => d.key === "ops_1")?.evidence_slots).toEqual(["Q1", "Q6", "Q7"]);
    const redacted = redactForScoring(makeSubmission("GEO-V2TEST", { brief_version: "2026-12-07.1" }));
    expect(redacted.qa[0]?.slot_focus).toBe("代表成功项目");
    expect(redacted.qa[7]?.slot_focus).toBe("GEO 认知与经验");
  });
});
