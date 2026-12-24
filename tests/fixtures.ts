import type { Submission } from "../src/contracts/submission.js";
import { DIMENSION_KEYS } from "../src/contracts/rubric.js";
import type { ScoreOutput } from "../src/contracts/score-output.js";

const QA: [string, string][] = [
  ["我看到你的工作台里有一个公众号自动排版项目。讲讲这个案例：你用 AI 明显改变了哪部分工作？", "我做行业号，以前一篇稿子从找选题、查资料、写、排版要一整天。去年开始我用 Claude Code 搭了个流水线，选题、资料摘要、初稿结构、排版都串起来了。"],
  ["这件事以前不用 AI 怎么做？现在最大变化在哪一步？省下多少时间？", "最大变化是资料摘要，原来 2 个多小时，现在 20 分钟。整篇从大概 6 小时到 1.5 小时。"],
  ["你把它做成了什么形态？现在还在用吗？", "一组脚本加提示词模板，选题存在飞书多维表格里。每周 3 篇都在用，已经 6 个月了。"],
  ["为什么决定让 AI 做这几步？哪些你坚持自己做？", "我把流程拆成 7 步，重复的交给 AI，选题判断、观点和结论我自己做。"],
  ["它迭代过几次？每次改了什么？", "4 次。第二版加了来源链接，因为发现 AI 会编出处；第四版加了排版，每篇省 40 分钟。"],
  ["AI 的边界在哪？你怎么检查它的输出？", "数据和引用一定要人核对，每条摘要带原文链接，抽查三成。"],
  ["你最拿得出手的运营能力是哪一项？讲一个代表案例。", "内容增长。去年把一个行业号从 1.2 万做到 4.5 万粉。"],
  ["这个增长案例里，目标怎么定、怎么拆的？怎么验证？", "目标一年 4 万粉，拆成搜索流量、转发、互推三块，最后搜索来的新粉占 46%。"],
  ["最近主动学的新工具是什么？怎么变成了工作结果？", "最近在学 MCP，给流水线接了抓取工具，资料包自动带原文快照。"],
  ["接手一个品牌，让它在 AI 回答里更常被提到，第一周你做什么？", "先整理用户会问 AI 的问题清单，批量在几个模型里跑，看品牌出现和引用情况，再排内容计划。"],
];

export function makeSubmission(code: string, overrides: Partial<Submission> = {}): Submission {
  const base = Date.parse("2026-12-06T10:00:00+08:00");
  return {
    schema: "jobai.interview.v1",
    code,
    nonce: "",
    brief_version: "2026-12-06.1",
    client: { product: "Claude Code", model: "claude-opus-5-5", channel: "http" },
    candidate: { name: "林晓", contact: "微信 linxiao_ops" },
    context: { consent: true, source: "memory", summary: "内容运营 4 年，负责两个行业公众号，常用 Claude Code 与飞书多维表格。" },
    qa: QA.map(([question, answer], i) => ({
      slot: `Q${i + 1}`,
      question,
      answer,
      input_mode: i % 2 === 0 ? "voice" : "text",
      asked_at: new Date(base + i * 90_000).toISOString(),
      answered_at: new Date(base + i * 90_000 + 60_000).toISOString(),
      status: "answered",
      follow_ups: i === 4 ? [{ question: "每次迭代怎么判断效果？", answer: "表格里记每篇耗时，看平均值。" }] : [],
    })),
    ops_track: "content_growth",
    supplements: {
      works: [{ url: "https://github.com/example/wx-pipeline", note: "流水线代码" }],
      geo_seo_automation: "做过两年 SEO 关键词规划。",
      message: "很想做 GEO。",
      questions_for_host: "团队服务哪些行业的客户？",
    },
    started_at: new Date(base - 120_000).toISOString(),
    ended_at: new Date(base + 16 * 60_000).toISOString(),
    confirmed_by_candidate: true,
    ...overrides,
  };
}

export function makeScoreOutput(scores: number[], bonus = { geo: false, seo: true, automation: true }): ScoreOutput {
  return {
    dimensions: DIMENSION_KEYS.map((key, i) => ({
      key,
      score: scores[i] ?? 3,
      evidence: ["原话"],
      counter_evidence: [],
      reason: "理由",
    })),
    ops_track_confirmed: "content_growth",
    domain_fit_tier: "T2",
    highlights: ["亮点"],
    concerns: ["疑点"],
    flags: [],
    bonus: { ...bonus, note: "" },
    live_interview_questions: ["追问"],
    summary: "总结",
  };
}
