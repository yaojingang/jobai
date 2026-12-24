import { describe, expect, it } from "vitest";
import { computeScore, recommend, recommendV2 } from "../../src/scoring/compute.js";
import { DIMENSIONS, DIMENSION_KEYS, rubricFor, slotLabelsFor } from "../../src/contracts/rubric.js";
import { ScoreOutputSchema } from "../../src/contracts/score-output.js";
import { redactForScoring } from "../../src/llm/prompt.js";
import { makeScoreOutput, makeSubmission } from "../fixtures.js";

describe("评分表权重（v2.1）", () => {
  it("权重合计 100，模块满分为 40 / 42 / 18", () => {
    const by = (m: string) => DIMENSION_KEYS.filter((k) => DIMENSIONS[k].module === m).reduce((a, k) => a + DIMENSIONS[k].weight, 0);
    expect(by("ai")).toBe(40);
    expect(by("ops")).toBe(42);
    expect(by("thinking")).toBe(18);
  });
});

describe("computeScore（v2.1）", () => {
  it("全部满分（10/10 + E3 工件）得 100，全部 1/5（2/10）得 20", () => {
    const none = { geo: false, seo: false, automation: false };
    expect(computeScore(makeScoreOutput(Array(11).fill(5), none), "data").total).toBe(100);
    expect(computeScore(makeScoreOutput(Array(11).fill(1), none), "data").total).toBe(20);
  });

  it("按 v2.1 权重计算模块分，与手算一致（兼容 1-5 映射至 0-10 并受证据等级封顶）", () => {
    // AI: 10(E3)*10% + 10(E3)*12% + 8(E2<=8)*10% + 8(E2<=8)*8% => 10 + 12 + 8 + 6.4 = 36.4
    // Ops: 8*12% + 8*10% + 8*10% + 10*10% => 9.6 + 8 + 8 + 10 = 35.6
    // Thinking: 10*6% + 8*6% + 8*6% => 6 + 4.8 + 4.8 = 15.6
    const r = computeScore(makeScoreOutput([5, 5, 4, 4, 4, 4, 4, 5, 5, 4, 4], { geo: false, seo: false, automation: false }), "content_growth");
    expect(r.ai_points).toBe(36.4);
    expect(r.ops_points).toBe(35.6);
    expect(r.thinking_points).toBe(15.6);
    expect(r.base).toBe(87.6);
    expect(r.total).toBe(88);
    expect(r.recommendation).toBe("优先约面");
  });

  it("加分每项 +2，上限 +5，总分不超过 100", () => {
    const all = { geo: true, seo: true, automation: true };
    // 全部 3/5 => raw 6/10 -> 缺省 E1 封顶 5.5（authenticity 5.0）=> base 54.5 + bonus 5 = 60
    const r = computeScore(makeScoreOutput(Array(11).fill(3), all), "project");
    expect(r.bonus).toBe(5);
    expect(r.bonus_tags).toEqual(["GEO", "SEO", "自动化"]);
    expect(r.total).toBe(60);
    expect(computeScore(makeScoreOutput(Array(11).fill(5), all), "project").total).toBe(100);
  });

  it("运营模块包含独立岗位契合维且 ops_1~ops_3 名称跟随方向", () => {
    const r = computeScore(makeScoreOutput(Array(11).fill(3)), "data");
    expect(r.dimensions.filter((d) => d.module === "ops").map((d) => d.label)).toEqual([
      "GEO 与流量生态岗位契合度",
      "数据驱动决策与拆解",
      "分析验证与失败复盘闭环",
      "数据表达与业务影响力",
    ]);
  });

  it("缺少维度时报错", () => {
    const out = makeScoreOutput(Array(11).fill(3));
    out.dimensions.pop();
    expect(() => computeScore(out, "data")).toThrow();
    expect(ScoreOutputSchema.safeParse(out).success).toBe(false);
  });
});

describe("recommend 与非补偿性硬门槛", () => {
  it.each([
    [80, 4, "优先约面"],
    [80, 3, "待定"],
    [75, 5, "优先约面"],
    [74, 5, "待定"],
    [62, 3, "待定"],
    [59, 5, "暂不推进"],
    [90, 2, "暂不推进"],
  ])("总分 %i、案例真实性 %i/5 → %s", (total, auth, expected) => {
    expect(recommend(total, auth)).toBe(expected);
  });

  it("岗位契合度低于 6.0 或存在严重履历冲突时，即使总分高也阻断直接优先约面", () => {
    const lowFit = recommendV2({ total: 82, authenticity: 8, domainFit: 5.5, flags: [] });
    expect(lowFit.recommendation).toBe("待定");
    expect(lowFit.hurdle_failures.some((x) => x.includes("岗位领域契合度"))).toBe(true);

    const conflict = recommendV2({ total: 86, authenticity: 8, domainFit: 8, flags: ["critical_resume_conflict"] });
    expect(conflict.recommendation).toBe("待定");
    expect(conflict.hurdle_failures.some((x) => x.includes("严重履历冲突"))).toBe(true);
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

  it("2026-12-07+ 新版本使用四模块 10 题题位与证据映射", () => {
    expect(slotLabelsFor("2026-12-17.1").Q1).toBe("代表成功项目");
    expect(slotLabelsFor("2026-12-17.1").Q6).toBe("增长投放与强项");
    expect(slotLabelsFor("2026-12-17.1").Q8).toBe("GEO 认知与经验");
    const r2 = rubricFor("content_growth", "2026-12-17.1");
    expect(r2.dimensions.find((d) => d.key === "ai_case_authenticity")?.evidence_slots).toEqual(["Q3", "Q4"]);
    expect(r2.dimensions.find((d) => d.key === "role_domain_fit")?.evidence_slots).toEqual(["Q1", "Q6", "Q8", "Q9"]);
    const redacted = redactForScoring(makeSubmission("GEO-V2TEST", { brief_version: "2026-12-17.1" }));
    expect(redacted.qa[0]?.slot_focus).toBe("代表成功项目");
    expect(redacted.qa[7]?.slot_focus).toBe("GEO 认知与经验");
  });
});
