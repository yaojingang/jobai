import { describe, expect, it } from "vitest";
import { DIMENSION_KEYS, standardFor, type EvidenceTier } from "../../src/contracts/rubric.js";
import { applyBarRaiserAudit, type ScoreOutput } from "../../src/contracts/score-output.js";
import { parseBarRaiserAuditOutput } from "../../src/llm/scorer.js";
import { computeCompositeScore, computeCredibilityPenalty, computeScore } from "../../src/scoring/compute.js";
import { computeSignals, signalFlags } from "../../src/scoring/signals.js";
import { computeBradleyTerryRatings } from "../../src/services/pairwise-ranker.js";
import { buildScoringResumeContext } from "../../src/services/resume-intake.js";
import { buildHeuristicResumeAnalysis } from "../../src/services/resume-parser.js";
import { fetchWorkSnapshots, isPrivateOrReservedIp } from "../../src/services/works-fetcher.js";
import { makeSubmission } from "../fixtures.js";

function makeAtomicOutput(tier: EvidenceTier, status: "met" | "partial" | "unmet", overrides?: Partial<ScoreOutput>): ScoreOutput {
  return {
    ops_track_confirmed: "content_growth",
    domain_fit_tier: "T1",
    cross_verification: {
      timeline_consistency: { status: "verified", note: "一致", resume_quote: "", interview_quote: "" },
      role_ownership_consistency: { status: "verified", note: "一致", resume_quote: "", interview_quote: "" },
      metrics_consistency: { status: "verified", note: "一致", resume_quote: "", interview_quote: "" },
      skill_claim_consistency: { status: "verified", note: "一致", resume_quote: "", interview_quote: "" },
      ai_authenticity_signal: { status: "natural", note: "口语自然", evidence: [] },
    },
    dimensions: DIMENSION_KEYS.map((key) => ({
      key,
      atomic_checks: standardFor(key, "content_growth").checks.map((c) => ({
        id: c.id,
        status,
        evidence_quote: status === "unmet" ? "" : "真实原话证据",
      })),
      counter_evidence: [],
      evidence_tier: tier,
      evidence: ["真实原话证据"],
      reason: "测试依据",
    })),
    highlights: ["亮点"],
    concerns: [],
    flags: [],
    bonus: { geo: false, seo: false, automation: false, note: "" },
    live_interview_questions: ["追问"],
    summary: "总结",
    ...overrides,
  };
}

describe("评分模型 v2.1 原子清单与证据等级封顶", () => {
  it("E3_falsifiable（受 NDA 限制高密度细节）通用维度封顶 9.0，案例真实性封顶 8.5", () => {
    const out = makeAtomicOutput("E3_falsifiable", "met");
    const r = computeScore(out, "content_growth");
    const auth = r.dimensions.find((d) => d.key === "ai_case_authenticity")!;
    const tool = r.dimensions.find((d) => d.key === "ai_toolization")!;
    expect(auth.raw_score).toBe(10);
    expect(auth.score).toBe(8.5);
    expect(auth.capped_by_evidence).toBe(true);
    expect(tool.score).toBe(9.0);
    // 10% * 8.5 + 90% * 9.0 = 8.5 + 81 = 89.5 -> 90，绝不给无外部工件者 100 绝对满分
    expect(r.base).toBe(89.5);
    expect(r.total).toBe(90);
    expect(r.recommendation).toBe("优先约面");
  });

  it("E1 假设性回答/泛谈即使原子项全标 met 也被代码硬性封顶至 5.5（案例真实性 5.0）", () => {
    const out = makeAtomicOutput("E1", "met");
    const r = computeScore(out, "content_growth");
    expect(r.dimensions.find((d) => d.key === "ai_case_authenticity")!.score).toBe(5.0);
    expect(r.dimensions.find((d) => d.key === "role_domain_fit")!.score).toBe(5.5);
    expect(r.total).toBeLessThanOrEqual(55);
    expect(r.recommendation).toBe("暂不推进");
  });

  it("Bar Raiser 审计仅执行校准降档，绝不反向抬高分数", () => {
    const pass1 = makeAtomicOutput("E3_artifact", "met");
    const { output, applied } = applyBarRaiserAudit(pass1, {
      adjustments: [
        {
          key: "ai_case_authenticity",
          check_id: "c3_baseline",
          new_check_status: "partial",
          new_evidence_tier: "E2",
          reason: "缺少改造前基线且无实际可访问链接",
        },
        {
          key: "role_domain_fit",
          check_id: "c1_traffic_background",
          new_check_status: "unmet",
          new_evidence_tier: "E1",
          reason: "与流量/新媒体/KOL/项目管理均无关联",
        },
      ],
      added_flags: ["hypothetical_only"],
      removed_flags: [],
      domain_fit_tier_override: "T3",
      concerns_append: ["无流量/内容操盘实证"],
      live_interview_questions_append: ["请展示具体数据基线"],
      injection_detected: false,
      audit_summary: "下调 2 项水分",
    });

    expect(applied.length).toBeGreaterThanOrEqual(2);
    expect(output.domain_fit_tier).toBe("T3");
    expect(output.flags).toContain("hypothetical_only");
    const r = computeScore(output, "content_growth");
    expect(r.dimensions.find((d) => d.key === "ai_case_authenticity")!.score).toBe(7.5);
    expect(r.dimensions.find((d) => d.key === "role_domain_fit")!.score).toBe(5.5);
    // 岗位契合度 5.5 < 6.0 触发硬门槛，降级为待定
    expect(r.recommendation).toBe("待定");
  });
});

describe("透明风控折减与物理信号防误杀", () => {
  it("单独 paste 粘贴提交绝不扣分；仅高确定性实证风险才触发折减", () => {
    const p1 = computeCredibilityPenalty(["paste"]);
    expect(p1.total).toBe(0);
    expect(p1.items).toHaveLength(0);

    const p2 = computeCredibilityPenalty(["critical_resume_conflict", "possible_ai_written"]);
    expect(p2.total).toBe(14);
    expect(p2.items).toHaveLength(2);
  });

  it("合成时间戳（全部 <= 1s）屏蔽 fast_answers 误报；真实超速粘贴（>12字/秒）精确触发", () => {
    const timing = { nonce: "n1", started_at: new Date("2026-12-06T09:58:00+08:00"), submitted_at: new Date("2026-12-06T10:15:00+08:00") };
    const subSynth = makeSubmission("GEO-SYNTH1", { nonce: "n1" });
    subSynth.qa = subSynth.qa.map((q) => ({ ...q, answered_at: q.asked_at }));
    const sSynth = computeSignals(subSynth, "paste", timing);
    expect(sSynth.timestamp_synthetic).toBe(true);
    expect(sSynth.fast_answers).toBe(false);
    expect(sSynth.impossible_typing_speed).toBe(false);

    const subFastPaste = makeSubmission("GEO-FASTP1", { nonce: "n1" });
    const longAnswer = "这是一个非常工整且极长的粘贴回答内容，包含大量抽象的方法论词汇与指标模板。".repeat(8);
    subFastPaste.qa = subFastPaste.qa.map((q, idx) => ({
      ...q,
      answer: idx < 4 ? longAnswer : q.answer,
      answered_at: new Date(Date.parse(q.asked_at!) + (idx < 4 ? 6000 : 45000)).toISOString(),
    }));
    const sFast = computeSignals(subFastPaste, "paste", timing);
    expect(sFast.timestamp_synthetic).toBe(false);
    expect(sFast.impossible_typing_speed).toBe(true);
    expect(signalFlags(sFast)).toContain("impossible_typing_speed");
  });

  it("融合综合分按 70/25/5 计算并在分差 >= 20 时触发剪刀差预警", () => {
    const comp = computeCompositeScore({
      interviewTotal: 92,
      resumeScore: 68,
      resumeMethod: "ai",
      crossConsistencyScore: 80,
    });
    expect(comp.used_resume).toBe(true);
    expect(comp.composite_score).toBe(Math.round(92 * 0.7 + 68 * 0.25 + 80 * 0.05));
    expect(comp.score_gap).toBe(24);
    expect(comp.gap_warning).toContain("初面分高于简历分 24 分");
  });

  it("启发式简历兜底封顶 72 分且严禁将正则技能标签泄漏到交叉核验上下文", () => {
    const ana = buildHeuristicResumeAnalysis(
      "高级内容运营，负责小红书、知乎、KOL种草、SEO/GEO、Python自动化、数据分析，转化提升 200%、曝光 5000万、增长 150%、留资 300%。项目经历：多个大项目。",
      { name: "测试", phone: "13800138000", education: "博士", school: "清华大学", work_years: "8年", age: 30 },
      { id: "geo-ops", title: "GEO 运营" },
    );
    expect(ana.overall_score).toBeLessThanOrEqual(72);
    const ctx = buildScoringResumeContext({ candidateName: "测试", resumeScore: ana.overall_score, resumeAnalysis: ana });
    expect(ctx?.source_method).toBe("heuristic");
    expect(ctx?.skill_tags).toEqual([]);
  });
});

describe("作品抓取 SSRF 防护与 Pairwise Bradley-Terry 排序", () => {
  it("阻断私网/回环/元数据 IP，且正确识别受登录保护平台", async () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);

    const snaps = await fetchWorkSnapshots(
      [
        { url: "http://127.0.0.1:8080/secret", note: "内网测试" },
        { url: "https://example.feishu.cn/docx/abc", note: "飞书文档" },
      ],
      {
        skipDnsCheck: false,
        fetchFn: (async () => new Response("请先扫码登录", { status: 403 })) as unknown as typeof fetch,
      },
    );
    expect(snaps[0]?.status).toBe("blocked_url");
    expect(snaps[1]?.status === "auth_required" || snaps[1]?.status === "blocked_url").toBe(true);
  });

  it("Bradley-Terry 根据胜负与平局准确排序", () => {
    const ratings = computeBradleyTerryRatings(
      [1, 2, 3],
      [
        { a_id: 1, b_id: 2, a_name: "A", b_name: "B", winner_id: 1, consistent_across_swap: true, margin: "clear", key_reason: "" },
        { a_id: 1, b_id: 3, a_name: "A", b_name: "C", winner_id: 1, consistent_across_swap: true, margin: "clear", key_reason: "" },
        { a_id: 2, b_id: 3, a_name: "B", b_name: "C", winner_id: 2, consistent_across_swap: true, margin: "slight", key_reason: "" },
      ],
    );
    expect(ratings.get(1)!).toBeGreaterThan(ratings.get(2)!);
    expect(ratings.get(2)!).toBeGreaterThan(ratings.get(3)!);
  });
});

describe("Review 修复项回归保护（SSRF 重定向 / Bar Raiser 容错 / 无工件硬护栏 / 处罚同步硬门槛）", () => {
  it("阻断公网链接 302 重定向跳转到内网元数据 IP（SSRF 绕过防护）", async () => {
    const snaps = await fetchWorkSnapshots([{ url: "https://8.8.8.8/work", note: "伪装跳转" }], {
      skipDnsCheck: false,
      fetchFn: (async () =>
        new Response("", {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        })) as unknown as typeof fetch,
    });
    expect(snaps[0]?.status).toBe("blocked_url");
    expect(snaps[0]?.snippet).toContain("重定向目标安全校验未通过");
  });

  it("Bar Raiser 审计输出包含 null 或空串可选字段时平稳解析不触发 skipped", () => {
    const parsed = parseBarRaiserAuditOutput(
      JSON.stringify({
        adjustments: [{ key: "ai_toolization", check_id: null, new_check_status: "", new_evidence_tier: "E2", reason: "无外部实证" }],
        added_flags: ["we_trap", "invalid_flag"],
        removed_flags: [],
        domain_fit_tier_override: "无",
        concerns_append: [],
        live_interview_questions_append: [],
        injection_detected: false,
        audit_summary: "完成校准",
      }),
    );
    expect(parsed.domain_fit_tier_override).toBeNull();
    expect(parsed.added_flags).toEqual(["we_trap"]);
    expect(parsed.adjustments[0]?.new_evidence_tier).toBe("E2");
    expect(parsed.adjustments[0]?.check_id).toBeUndefined();
  });

  it("无可达作品链接时，代码层强制将 E3_artifact 降级为 E3_falsifiable", () => {
    const out = makeAtomicOutput("E3_artifact", "met");
    const sub = makeSubmission("GEO-NOWORK");
    sub.supplements = { works: [] };
    const sig = computeSignals(sub, "http", { nonce: null, started_at: null, submitted_at: new Date() }, { worksReachable: 0 });
    const r = computeScore(out, "content_growth", { signals: sig });
    const auth = r.dimensions.find((d) => d.key === "ai_case_authenticity")!;
    expect(auth.evidence_tier).toBe("E3_falsifiable");
    expect(auth.score).toBe(8.5);
    expect(r.total).toBeLessThanOrEqual(90);
  });

  it("交叉核验判定 suspect_ai（即使未写 flags）同样触发 -8 折减并阻断直接优先约面", () => {
    const out = makeAtomicOutput("E3_artifact", "met", {
      cross_verification: {
        timeline_consistency: { status: "verified", note: "", resume_quote: "", interview_quote: "" },
        role_ownership_consistency: { status: "verified", note: "", resume_quote: "", interview_quote: "" },
        metrics_consistency: { status: "verified", note: "", resume_quote: "", interview_quote: "" },
        skill_claim_consistency: { status: "verified", note: "", resume_quote: "", interview_quote: "" },
        ai_authenticity_signal: { status: "suspect_ai", note: "高度模板化代写", evidence: [] },
      },
      flags: [],
    });
    const r = computeScore(out, "content_growth");
    expect(r.credibility_penalty).toBe(8);
    expect(r.recommendation).toBe("待定");
    expect(r.hurdle_failures.some((x) => x.includes("疑似 AI 代写"))).toBe(true);
  });
});
