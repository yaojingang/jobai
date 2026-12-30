import { describe, expect, it } from "vitest";
import { SmsReportConfigPatchSchema } from "../../src/contracts/candidate-report.js";
import {
  buildPassSmsContent,
  maskPhone,
  queryAliyunSmsDetails,
  rfc3986Encode,
  sanitizeSmsJobTitle,
  sanitizeSmsName,
  sendAliyunSms,
  signAliyunV3Request,
} from "../../src/services/aliyun-sms.js";
import {
  buildDeterministicReportPayload,
  generateShareToken,
  sanitizeGentleText,
  type ReportSourceContext,
} from "../../src/services/candidate-report.js";
import { isValidJobSlug } from "../../src/services/jobs.js";
import { computeScheduledAt } from "../../src/services/sms-scheduler.js";
import { makeSubmission } from "../fixtures.js";

describe("阿里云短信 OpenAPI V3 (ACS3-HMAC-SHA256) 与合规模板", () => {
  it("RFC 3986 编码与 ACS3-HMAC-SHA256 签名结构严格符合规范", () => {
    expect(rfc3986Encode("a!b'c(d)e*f g")).toBe("a%21b%27c%28d%29e%2Af%20g");
    const signed = signAliyunV3Request({
      accessKeyId: "LTAI5tTestKey",
      accessKeySecret: "TestSecretKey123",
      action: "SendSms",
      query: {
        PhoneNumbers: "13800138000",
        SignName: "JobAI",
        TemplateCode: "SMS_123456",
        TemplateParam: JSON.stringify({ name: "林晓", job: "GEO运营", code: "8k2m9a" }),
      },
      now: new Date("2026-12-29T06:00:00.000Z"),
      nonce: "fixed-nonce-001",
    });

    expect(signed.url).toContain("https://dysmsapi.aliyuncs.com/?");
    expect(signed.headers["x-acs-action"]).toBe("SendSms");
    expect(signed.headers["x-acs-version"]).toBe("2017-05-25");
    expect(signed.headers["x-acs-date"]).toBe("2026-12-29T06:00:00Z");
    expect(signed.headers["x-acs-signature-nonce"]).toBe("fixed-nonce-001");
    expect(signed.headers.authorization).toMatch(
      /^ACS3-HMAC-SHA256 Credential=LTAI5tTestKey,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=[0-9a-f]{64}$/,
    );
  });

  it("拒绝非法/内网阿里云接入域名（防 SSRF）", () => {
    expect(SmsReportConfigPatchSchema.safeParse({ endpoint: "dysmsapi.aliyuncs.com" }).success).toBe(true);
    expect(SmsReportConfigPatchSchema.safeParse({ endpoint: "169.254.169.254" }).success).toBe(false);
    expect(SmsReportConfigPatchSchema.safeParse({ endpoint: "evil.example.com" }).success).toBe(false);
    expect(() =>
      signAliyunV3Request({
        accessKeyId: "k",
        accessKeySecret: "s",
        action: "SendSms",
        query: {},
        endpoint: "127.0.0.1:8790",
      }),
    ).toThrow(/非法/);
  });

  it("双模板渲染均严格控制在 70 字单条计费红线内，且清洗超长岗位与特殊字符", () => {
    expect(sanitizeSmsName("林 晓【测试】\n")).toBe("林晓测试");
    expect(sanitizeSmsJobTitle("高级AI增长与GEO内容商业化运营经理（北京/远程）")).toBe("高级AI增长与GEO");
    expect(sanitizeSmsJobTitle("高级GEO运营", "GEO运营")).toBe("GEO运营");
    expect(maskPhone("+86 138-0013-8000")).toBe("138****8000");

    const linkRes = buildPassSmsContent({
      name: "林晓",
      jobTitle: "GEO 运营",
      shareToken: "8k2m9a",
      templateMode: "link",
      signName: "JobAI",
      reportDomain: "hr.jobai.io",
      publicBaseUrl: "https://hr.jobai.io",
    });
    expect(linkRes.charCount).toBeLessThanOrEqual(70);
    expect(linkRes.segmentCount).toBe(1);
    expect(linkRes.renderedPreview).toContain("hr.jobai.io/r/8k2m9a");
    expect(linkRes.renderedPreview).not.toContain("https://");
    expect(linkRes.templateParams).toEqual({ name: "林晓", job: "GEO运营", code: "8k2m9a" });

    const noLinkRes = buildPassSmsContent({
      name: "林晓",
      jobTitle: "GEO 运营",
      shareToken: "8k2m9a",
      templateMode: "nolink",
      signName: "JobAI",
      reportDomain: "hr.jobai.io",
      publicBaseUrl: "https://hr.jobai.io",
    });
    expect(noLinkRes.charCount).toBeLessThanOrEqual(70);
    expect(noLinkRes.segmentCount).toBe(1);
    expect(noLinkRes.templateParams).toEqual({ name: "林晓", job: "GEO运营" });
  });

  it("sendAliyunSms 与 queryAliyunSmsDetails 正确解析阿里云响应与送达回执", async () => {
    const calls: { url: string; action: string }[] = [];
    const mockFetch = (async (input: string | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), action: headers["x-acs-action"] || "" });
      if (headers["x-acs-action"] === "SendSms") {
        return new Response(
          JSON.stringify({ Code: "OK", Message: "OK", BizId: "958201847291^0", RequestId: "REQ-001" }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          Code: "OK",
          Message: "OK",
          RequestId: "REQ-002",
          SmsSendDetailDTOs: {
            SmsSendDetailDTO: [{ SendStatus: 3, ErrCode: "DELIVRD", ReceiveDate: "2026-12-29 15:12:08" }],
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const sendRes = await sendAliyunSms(
      {
        accessKeyId: "LTAI5tKey",
        accessKeySecret: "Secret",
        phoneNumber: "13800138000",
        signName: "JobAI",
        templateCode: "SMS_001",
        templateParam: { name: "林晓", job: "GEO运营", code: "8k2m9a" },
      },
      mockFetch,
    );
    expect(sendRes).toMatchObject({ ok: true, code: "OK", bizId: "958201847291^0", requestId: "REQ-001" });

    const receipt = await queryAliyunSmsDetails(
      {
        accessKeyId: "LTAI5tKey",
        accessKeySecret: "Secret",
        phoneNumber: "13800138000",
        sendDate: "20261229",
        bizId: "958201847291^0",
      },
      mockFetch,
    );
    expect(receipt).toMatchObject({ ok: true, sendStatus: 3, errCode: "DELIVRD" });
    expect(calls.map((c) => c.action)).toEqual(["SendSms", "QuerySendDetails"]);
  });
});

describe("延迟缓冲与夜间免打扰调度计算", () => {
  const baseCfg = {
    delay_minutes: 45,
    quiet_hours_enabled: true,
    quiet_start: "21:00",
    quiet_end: "09:00",
    quiet_resume: "09:30",
  };

  it("白天时间（北京时间 14:00）正常延迟 45 分钟发送", () => {
    // 2026-12-29 14:00:00 CST = 06:00:00 UTC
    const now = new Date("2026-12-29T06:00:00.000Z");
    const r = computeScheduledAt(now, baseCfg);
    expect(r.shiftedByQuietHours).toBe(false);
    expect(r.delaySeconds).toBe(45 * 60);
    expect(r.scheduledAt.toISOString()).toBe("2026-12-29T06:45:00.000Z");
  });

  it("晚间触发（北京时间 20:40 + 45m = 21:25 落入静默期）自动顺延至次日 09:30 CST", () => {
    // 2026-12-29 20:40:00 CST = 12:40:00 UTC
    const now = new Date("2026-12-29T12:40:00.000Z");
    const r = computeScheduledAt(now, baseCfg);
    expect(r.shiftedByQuietHours).toBe(true);
    // 次日 2026-12-30 09:30:00 CST = 01:30:00 UTC
    expect(r.scheduledAt.toISOString()).toBe("2026-12-30T01:30:00.000Z");
  });

  it("凌晨触发（北京时间 02:15）自动顺延至当日 09:30 CST", () => {
    // 2026-12-30 02:15:00 CST = 2026-12-29T18:15:00Z
    const now = new Date("2026-12-29T18:15:00.000Z");
    const r = computeScheduledAt(now, baseCfg);
    expect(r.shiftedByQuietHours).toBe(true);
    expect(r.scheduledAt.toISOString()).toBe("2026-12-30T01:30:00.000Z");
  });

  it("关闭免打扰时，夜间也按 45 分钟准时触发", () => {
    const now = new Date("2026-12-29T15:00:00.000Z"); // 23:00 CST
    const r = computeScheduledAt(now, { ...baseCfg, quiet_hours_enabled: false });
    expect(r.shiftedByQuietHours).toBe(false);
    expect(r.delaySeconds).toBe(45 * 60);
  });
});

describe("个人 AI 面试成长报告脱敏温和引擎与路由保留字", () => {
  it("路由保留字禁止创建 result 或 r 岗位", () => {
    expect(isValidJobSlug("result")).toBe(false);
    expect(isValidJobSlug("r")).toBe(false);
    expect(isValidJobSlug("geo-ops")).toBe(true);
  });

  it("shareToken 为 10 位 Base62 字符且随机唯一", () => {
    const t1 = generateShareToken(10);
    const t2 = generateShareToken(10);
    expect(t1).toMatch(/^[0-9a-zA-Z]{10}$/);
    expect(t1).not.toBe(t2);
  });

  it("温和过滤彻底清除后台风控/审核负面术语", () => {
    const cleaned = sanitizeGentleText(
      "Bar Raiser 复核发现疑似 AI 代写与 We 陷阱，触发风控扣分与 E1 弱证证据封顶，低于淘汰线。",
    );
    expect(cleaned).not.toMatch(/Bar Raiser|代写|We 陷阱|风控扣分|E1|弱证|证据封顶|淘汰线/);
  });

  it("确定性报告引擎生成完整的阶段结论、三维能力环、11维轮廓、节奏与亮点（无句号标题、无说教建议、无提示词/风控泄露）", () => {
    const sub = makeSubmission("GEO-8K2M9A");
    const ctx: ReportSourceContext = {
      sessionId: 1,
      code: "GEO-8K2M9A",
      candidateName: "林晓",
      jobId: "geo-ops",
      jobTitle: "GEO 运营",
      hostName: "招聘负责人",
      hostTitle: "JobAI 招聘团队负责人",
      clientProduct: "Claude",
      briefVersion: "2026-12-07.3",
      startedAt: new Date("2026-12-29T06:00:00Z"),
      submittedAt: new Date("2026-12-29T06:12:30Z"),
      submission: sub,
      aiPoints: 30,
      opsPoints: 29,
      thinkingPoints: 15,
      total: 74,
      scoringVersion: "v2.1",
      dimensions: [
        { key: "ai_case_authenticity", module: "ai", label: "案例真实性与可核验度", score: 8, scale_max: 10, evidence: ["以前手动导表3小时"] },
        { key: "ai_toolization", module: "ai", label: "工具化与系统复用深度", score: 7.5, scale_max: 10, evidence: [] },
        { key: "ai_labor_replacement", module: "ai", label: "业务提效与持续产出", score: 7, scale_max: 10, evidence: [] },
        { key: "ai_iteration_boundary", module: "ai", label: "迭代优化与人工兜底边界", score: 7.5, scale_max: 10, evidence: [] },
        { key: "role_domain_fit", module: "ops", label: "GEO 与流量生态岗位契合度", score: 6.5, scale_max: 10, evidence: [] },
        { key: "ops_1", module: "ops", label: "目标拆解与个人操盘", score: 7.5, scale_max: 10, evidence: [] },
        { key: "ops_2", module: "ops", label: "系统优化与失败复盘闭环", score: 7, scale_max: 10, evidence: [] },
        { key: "ops_3", module: "ops", label: "代表案例含金量与业务结果", score: 7, scale_max: 10, evidence: [] },
        { key: "learning_drive", module: "thinking", label: "主动学习与跨域迁移", score: 8.5, scale_max: 10, evidence: [] },
        { key: "restructuring", module: "thinking", label: "流程重构与问题拆解", score: 8, scale_max: 10, evidence: [] },
        { key: "expression_logic", module: "thinking", label: "表达清晰度与去模板真实度", score: 9, scale_max: 10, evidence: [] },
      ],
      llmOutput: {
        ops_track_confirmed: "content_growth",
        module_max: { ai: 40, ops: 42, thinking: 18 },
        highlights: ["亲手搭建日报自动提效流程", "复盘真诚务实", "表达逻辑清晰自然"],
        concerns: ["疑似存在弱证与 Bar Raiser 降档风险"],
      },
      dimAvgs: { ai_case_authenticity: 7.2, expression_logic: 7.6 },
      reviewStatus: "rejected",
      rejectedStage: "agent_done",
    };

    const report = buildDeterministicReportPayload(ctx);
    expect(report.schema_version).toBe("candidate_report.v1");
    expect(report.modules).toHaveLength(3);
    expect(report.dimensions).toHaveLength(11);
    expect(report.highlights).toHaveLength(3);
    expect(report.growth_tips ?? []).toHaveLength(0);
    expect(report.stage_conclusion).toBeDefined();
    expect(report.stage_conclusion?.tone).toBe("warm");
    expect(report.stage_conclusion?.stage_label).toContain("暂未进入下一轮");
    expect(report.stage_conclusion?.headline).not.toMatch(/[。.!！]$/);
    expect(report.stage_conclusion?.strengths_tags.length).toBeGreaterThanOrEqual(2);
    expect(report.stage_conclusion?.role_focus_note.length).toBeGreaterThan(10);
    expect(report.archetype_title).not.toMatch(/[。.!！]$/);
    for (const h of report.highlights) {
      expect(h.title).not.toMatch(/[。.!！]$/);
    }
    expect(report.duration_seconds).toBe(750);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(/Bar Raiser|credibility_penalty|hurdle_failures|风控|扣分|温和建议|温和解读|脱敏生成/);
  });

  it("低分候选人不透出内部第三人称负面评语，不将低分维度虚标为突出优势或AI驱动型称号", () => {
    const sub = makeSubmission("GEO-LOW123");
    const ctx: ReportSourceContext = {
      sessionId: 9,
      code: "GEO-LOW123",
      candidateName: "王可",
      jobId: "geo-ops",
      jobTitle: "GEO 运营",
      hostName: "招聘负责人",
      hostTitle: "JobAI 招聘团队负责人",
      clientProduct: "ChatGPT",
      briefVersion: "2026-12-07.3",
      startedAt: new Date("2026-12-29T06:00:00Z"),
      submittedAt: new Date("2026-12-29T06:08:00Z"),
      submission: sub,
      aiPoints: 8,
      opsPoints: 8,
      thinkingPoints: 5,
      total: 21,
      scoringVersion: "v2.1",
      dimensions: [
        { key: "ai_case_authenticity", module: "ai", label: "案例真实性", score: 2, scale_max: 10, evidence: ["我经常用AI"] },
        { key: "ai_toolization", module: "ai", label: "工具化程度", score: 2, scale_max: 10, evidence: ["主要用各种AI工具"] },
        { key: "ops_1", module: "ops", label: "目标拆解", score: 2, scale_max: 10, evidence: [] },
      ],
      llmOutput: {
        ops_track_confirmed: "content_growth",
        module_max: { ai: 40, ops: 42, thinking: 18 },
        highlights: [
          "候选人声称有内容运营经验，但未提供可验证细节。",
          "能意识到使用 AI 提升效率，但缺乏具体执行方案。",
        ],
      },
      dimAvgs: {},
      reviewStatus: "rejected",
      rejectedStage: "agent_done",
    };

    const report = buildDeterministicReportPayload(ctx);
    expect(report.archetype_title).not.toContain("AI 驱动型");
    expect(report.stage_conclusion?.strengths_tags).toEqual([]);
    const hlText = JSON.stringify(report.highlights);
    expect(hlText).not.toMatch(/候选人声称|未提供可验证细节|缺乏具体执行方案|尚未沉淀/);
    expect(report.highlights).toHaveLength(3);
  });
});
