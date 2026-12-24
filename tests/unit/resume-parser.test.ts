import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { computePhoneHash, extractCnPhoneFromText, isValidCnPhone, normalizeCandidateName, normalizePhone } from "../../src/services/phone.js";
import {
  buildHeuristicResumeAnalysis,
  ConfiguredResumeParser,
  estimateAgeFromProfile,
  extractAgeFromText,
  extractDocxText,
  extractFieldsHeuristically,
  extractSchoolFromText,
  guessNameFromFilename,
  normalizeAge,
  normalizeEducation,
  normalizeSchool,
  normalizeWorkYears,
} from "../../src/services/resume-parser.js";

/** 构造最小合法 ZIP/DOCX 字节流（用于验证纯 Node ZIP 中央目录 + Deflate 解压） */
function buildMinimalZip(entries: { name: string; content: string; deflate?: boolean }[]): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.from(entry.content, "utf8");
    const method = entry.deflate ? 8 : 0;
    const compBuf = entry.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe("手机号标准化与校验", () => {
  it("支持 +86、空格、短横线等常见格式标准化", () => {
    expect(normalizePhone("+86 138-0013-8000")).toBe("13800138000");
    expect(normalizePhone("0086 139 1234 5678")).toBe("13912345678");
    expect(normalizePhone("8615011112222")).toBe("15011112222");
    expect(isValidCnPhone("138 0013 8000")).toBe(true);
    expect(isValidCnPhone("12345")).toBe(false);
    expect(isValidCnPhone("wx_abc123")).toBe(false);
  });

  it("能从简历文本提取首个 11 位手机号并计算稳定哈希", () => {
    expect(extractCnPhoneFromText("联系方式：+86 186-9988-7766 / email@test.com")).toBe("18699887766");
    const h1 = computePhoneHash("secret-key", "+86 186-9988-7766");
    const h2 = computePhoneHash("secret-key", "18699887766");
    expect(h1).toBeTruthy();
    expect(h1).toBe(h2);
    expect(computePhoneHash("secret-key", "invalid")).toBeNull();
    expect(normalizeCandidateName("林 晓")).toBe("林晓");
    expect(normalizeCandidateName("陈  思  远")).toBe("陈思远");
    expect(normalizeCandidateName("Alex  Chen")).toBe("Alex Chen");
  });
});

describe("简历文本提取与 AI/规则识别", () => {
  it("能归一化常见学历与工作年限表达", () => {
    expect(normalizeEducation("全日制本科")).toBe("本科");
    expect(normalizeEducation("硕士研究生")).toBe("硕士");
    expect(normalizeEducation("Ph.D")).toBe("博士");
    expect(normalizeEducation("向靓洁\n女|年龄：33 岁|136992", true)).toBe("");
    expect(normalizeEducation("向靓洁\n女|年龄：33 岁|136992")).toBe("");
    expect(normalizeWorkYears("5")).toBe("5年");
    expect(normalizeWorkYears("3-5年工作经验")).toBe("3-5年");
    expect(normalizeWorkYears("2026届应届毕业生")).toBe("应届生");
    expect(normalizeSchool("毕业院校：北京邮电大学（211/双一流）")).toBe("北京邮电大学");
    expect(normalizeSchool("上海交通大学 2018-2022")).toBe("上海交通大学");
    expect(normalizeSchool("北京邮电大学计算机学院")).toBe("北京邮电大学");
    expect(extractSchoolFromText("教育背景：2017-2021 复旦大学 新闻传播学 本科")).toBe("复旦大学");
    expect(extractSchoolFromText("教育经历：2018-2022 华中科技大学计算机科学与技术学院 本科")).toBe("华中科技大学");
    expect(extractSchoolFromText("毕业于南京信息工程大学 2019-2023")).toBe("南京信息工程大学");
    expect(guessNameFromFilename("【GEO运营】林晓_最新简历_2026.pdf")).toBe("林晓");

    const refDate = new Date(2026, 11, 17); // 2026-12-17
    expect(normalizeAge(28, refDate)).toBe(28);
    expect(normalizeAge("33 岁", refDate)).toBe(33);
    expect(normalizeAge("1996.05", refDate)).toBe(30);
    expect(normalizeAge("1996-12", refDate)).toBe(30);
    expect(normalizeAge("12", refDate)).toBeNull();
    expect(extractAgeFromText("向靓洁\n女|年龄：33 岁|136992", refDate)).toBe(33);
    expect(extractAgeFromText("张三\n男 | 28岁 | 本科 | 5年经验", refDate)).toBe(28);
    expect(extractAgeFromText("基本信息\n出生年月：1995.08\n学历：硕士", refDate)).toBe(31);
    expect(extractAgeFromText("李四\n女 / 1998-03 / 本科", refDate)).toBe(28);
    expect(extractAgeFromText("王五\n96年生 | 本科", refDate)).toBe(30);
    expect(extractAgeFromText("身份证号：370102199406150012", refDate)).toBe(32);
    // 教育经历起止年份推算：2018.09 - 2022.06 本科 -> 入学约 18 岁（2000年生）-> 2026 年约 26 岁
    expect(extractAgeFromText("教育经历\n2018.09 - 2022.06 复旦大学 本科", refDate)).toBe(26);
    expect(extractAgeFromText("教育背景\n2016.09 - 2019.06 烟台职业学院 大专", refDate)).toBe(28);
    // 学历 + 工龄兜底推算
    expect(estimateAgeFromProfile({ education: "本科", workYears: "15年" })).toBe(37);
    expect(estimateAgeFromProfile({ education: "大专", workYears: "7年" })).toBe(28);
    expect(estimateAgeFromProfile({ education: "硕士", workYears: "3-5年" })).toBe(29);
    expect(estimateAgeFromProfile({ education: "本科", workYears: "befba8566b03ff4d03" })).toBeNull();
  });

  it("纯 Node 提取 DOCX 页眉与正文中文文本", () => {
    const docx = buildMinimalZip([
      {
        name: "word/header1.xml",
        content: `<w:hdr><w:p><w:r><w:t>林晓 | 138-1234-5678</w:t></w:r></w:p></w:hdr>`,
        deflate: true,
      },
      {
        name: "word/document.xml",
        content: `<w:document><w:body><w:p><w:r><w:t>学历：硕士研究生</w:t></w:r></w:p><w:p><w:r><w:t>工作年限：6年运营经验 &amp; AI工作流</w:t></w:r></w:p></w:body></w:document>`,
        deflate: true,
      },
    ]);
    const text = extractDocxText(docx);
    expect(text).toContain("林晓 | 138-1234-5678");
    expect(text).toContain("学历：硕士研究生");
    expect(text).toContain("AI工作流");
  });

  it("规则提取可准确识别姓名、手机号、学历、毕业院校、经验年限（含工作经历年份推算）", () => {
    const md = `个人简历
陈思远
手机：139 8765 4321
教育背景：浙江大学 本科 市场营销
工作经历：
2021.07 - 至今 某互联网公司 高级内容运营`;
    const fields = extractFieldsHeuristically(md, "resume.md", 2026);
    expect(fields).toEqual({
      name: "陈思远",
      phone: "13987654321",
      education: "本科",
      school: "浙江大学",
      work_years: "5年",
      age: 27,
    });

    const analysis = buildHeuristicResumeAnalysis(
      `${md}\n项目经历：主导 SEO/GEO 搜索增长与内容运营，自然询盘提升 140%，使用 Claude 和 Python 构建 AI 工作流。`,
      fields,
      { id: "geo-ops", title: "GEO 运营" },
    );
    expect(analysis.dimensions).toHaveLength(5);
    expect(analysis.dimensions.reduce((s, d) => s + d.weight, 0)).toBe(100);
    expect(analysis.overall_score).toBeGreaterThanOrEqual(65);
    expect(analysis.overall_score).toBeLessThanOrEqual(100);
    expect(["S", "A", "B", "C"]).toContain(analysis.grade);
    expect(analysis.skill_tags.length).toBeGreaterThanOrEqual(2);
    expect(analysis.suggested_questions.length).toBeGreaterThanOrEqual(2);
  });

  it("DeepSeek 模式下调用 AI 识别五字段与多维评估，接口异常时自动兜底", async () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x",
      SESSION_SECRET: "s".repeat(32),
      CONTACT_ENC_KEY: Buffer.alloc(32).toString("base64"),
      ADMIN_PASSWORD: "pw",
      SCORER: "deepseek",
      DEEPSEEK_API_KEY: "ds-test-key",
    });

    const okFetch = (async () =>
      new Response(
        JSON.stringify({
          model: "deepseek-v4-pro",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "赵明哲",
                  phone: "+86 158-2233-4455",
                  education: "硕士研究生",
                  school: "复旦大学",
                  work_years: "7年",
                  age: 31,
                  analysis: {
                    summary: "具备 7 年增长运营与 AI 工作流实战经验，整体与岗位高度匹配。",
                    dimensions: [
                      { key: "role_match", score: 90, evidence: ["7年增长运营"], reason: "岗位匹配度极高" },
                      { key: "experience_depth", score: 85, evidence: ["转化提升 120%"], reason: "项目闭环扎实" },
                      { key: "ai_digital_literacy", score: 80, evidence: ["搭建 AI 工作流"], reason: "工具熟练" },
                      { key: "education_potential", score: 88, evidence: ["复旦大学硕士"], reason: "背景优秀" },
                      { key: "resume_quality", score: 82, evidence: ["结构完整"], reason: "表达清晰" },
                    ],
                    highlights: ["复旦大学硕士，7 年增长运营实战"],
                    risks: ["待核实团队管理规模"],
                    suggested_questions: ["请分享最有代表性的增长项目？"],
                    skill_tags: ["增长运营", "GEO", "AI工作流"],
                    career_highlights: [{ period: "2022 - 至今", org: "某科技公司", role: "增长负责人", impact: "自然流量翻倍" }],
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const parserOk = new ConfiguredResumeParser(cfg, okFetch);
    const resOk = await parserOk.parse({
      filename: "赵明哲简历.txt",
      mimeType: "text/plain; charset=utf-8",
      buffer: Buffer.from("赵明哲 15822334455 复旦大学硕士 7年增长运营", "utf8"),
      jobContext: { id: "geo-ops", title: "GEO 运营" },
    });
    expect(resOk.method).toBe("ai");
    expect(resOk.status).toBe("parsed");
    expect(resOk.fields).toEqual({
      name: "赵明哲",
      phone: "15822334455",
      education: "硕士",
      school: "复旦大学",
      work_years: "7年",
      age: 31,
    });
    // 加权总分：90*0.3 + 85*0.25 + 80*0.2 + 88*0.15 + 82*0.1 = 27 + 21.25 + 16 + 13.2 + 8.2 = 85.65 -> 86
    expect(resOk.analysis.overall_score).toBe(86);
    expect(resOk.analysis.grade).toBe("S");
    expect(resOk.analysis.match_level).toBe("高度匹配");
    expect(resOk.analysis.career_highlights).toHaveLength(1);

    // AI 接口异常时自动降级到规则提取与启发式多维评分，不中断 HR 上传
    const failFetch = (async () => new Response("upstream error", { status: 502 })) as unknown as typeof fetch;
    const parserFallback = new ConfiguredResumeParser(cfg, failFetch);
    const resFallback = await parserFallback.parse({
      filename: "周小雨-简历.md",
      mimeType: "text/markdown; charset=utf-8",
      buffer: Buffer.from("姓名：周小雨\n年龄：26岁\n电话：13600009999\n毕业院校：北京邮电大学\n学历：本科\n工作年限：4年", "utf8"),
    });
    expect(resFallback.method).toBe("heuristic");
    expect(resFallback.status).toBe("fallback");
    expect(resFallback.fields).toEqual({
      name: "周小雨",
      phone: "13600009999",
      education: "本科",
      school: "北京邮电大学",
      work_years: "4年",
      age: 26,
    });
    expect(resFallback.analysis.dimensions).toHaveLength(5);
    expect(resFallback.analysis.method).toBe("heuristic");
    expect(resFallback.ai_retryable).toBe(true);
    expect(resFallback.ai_error).toContain("HTTP 502");
    expect(resFallback.warnings.some((w) => w.includes("规则识别兜底"))).toBe(true);
  });

  it("支持 36000 字长简历上下文与 8192 输出 Token 扩容", async () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x",
      SESSION_SECRET: "s".repeat(32),
      CONTACT_ENC_KEY: Buffer.alloc(32).toString("base64"),
      ADMIN_PASSWORD: "pw",
      SCORER: "deepseek",
      DEEPSEEK_API_KEY: "ds-test-key",
    });

    let capturedBody: { max_tokens?: number; messages?: { role: string; content: string }[] } = {};
    const okFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}")) as typeof capturedBody;
      return new Response(
        JSON.stringify({
          model: "deepseek-v4-pro",
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  name: "长简历候选人",
                  phone: "13900001111",
                  education: "本科",
                  school: "浙江大学",
                  work_years: "5年",
                  analysis: { summary: "长简历解析完整。" },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const longBody = `姓名：长简历候选人\n电话：13900001111\n${"项目实战经历描述，包含完整复盘与数据结果。".repeat(1200)}\nTAIL_MARKER_END`;
    expect(longBody.length).toBeGreaterThan(20_000);
    const parser = new ConfiguredResumeParser(cfg, okFetch);
    const res = await parser.parse({
      filename: "长简历.txt",
      mimeType: "text/plain; charset=utf-8",
      buffer: Buffer.from(longBody, "utf8"),
      jobContext: { id: "geo-ops", title: "GEO 运营", jd_markdown: "JD详情".repeat(600) },
    });

    expect(res.method).toBe("ai");
    expect(capturedBody.max_tokens).toBe(8192);
    const userMsg = capturedBody.messages?.find((m) => m.role === "user")?.content ?? "";
    expect(userMsg).toContain("TAIL_MARKER_END");
    expect(userMsg.length).toBeGreaterThan(20_000);
  });

  it("鉴权/余额错误（401/402/403）标记不可异步重试并保留上游错误详情", async () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x",
      SESSION_SECRET: "s".repeat(32),
      CONTACT_ENC_KEY: Buffer.alloc(32).toString("base64"),
      ADMIN_PASSWORD: "pw",
      SCORER: "deepseek",
      DEEPSEEK_API_KEY: "ds-invalid-key",
    });
    const authFailFetch = (async () =>
      new Response(JSON.stringify({ error: { message: "Invalid API key" } }), { status: 401 })) as unknown as typeof fetch;

    const parser = new ConfiguredResumeParser(cfg, authFailFetch);
    const res = await parser.parse({
      filename: "测试.txt",
      mimeType: "text/plain; charset=utf-8",
      buffer: Buffer.from("姓名：林测\n电话：13800138000", "utf8"),
    });
    expect(res.status).toBe("fallback");
    expect(res.ai_retryable).toBe(false);
    expect(res.ai_error).toContain("HTTP 401");
    expect(res.ai_error).toContain("Invalid API key");
  });
});
