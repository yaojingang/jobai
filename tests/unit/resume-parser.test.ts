import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { computePhoneHash, extractCnPhoneFromText, isValidCnPhone, normalizeCandidateName, normalizePhone } from "../../src/services/phone.js";
import {
  ConfiguredResumeParser,
  extractDocxText,
  extractFieldsHeuristically,
  guessNameFromFilename,
  normalizeEducation,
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
    expect(normalizeWorkYears("5")).toBe("5年");
    expect(normalizeWorkYears("3-5年工作经验")).toBe("3-5年");
    expect(normalizeWorkYears("2026届应届毕业生")).toBe("应届生");
    expect(guessNameFromFilename("【GEO运营】林晓_最新简历_2026.pdf")).toBe("林晓");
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

  it("规则提取可准确识别姓名、手机号、学历、工作年限（含工作经历年份推算）", () => {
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
      work_years: "5年",
    });
  });

  it("DeepSeek 模式下调用 AI 识别四字段，接口异常时自动兜底", async () => {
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
                  work_years: "7年",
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
    });
    expect(resOk.method).toBe("ai");
    expect(resOk.status).toBe("parsed");
    expect(resOk.fields).toEqual({
      name: "赵明哲",
      phone: "15822334455",
      education: "硕士",
      work_years: "7年",
    });

    // AI 接口异常时自动降级到规则提取，不中断 HR 上传
    const failFetch = (async () => new Response("upstream error", { status: 502 })) as unknown as typeof fetch;
    const parserFallback = new ConfiguredResumeParser(cfg, failFetch);
    const resFallback = await parserFallback.parse({
      filename: "周小雨-简历.md",
      mimeType: "text/markdown; charset=utf-8",
      buffer: Buffer.from("姓名：周小雨\n电话：13600009999\n学历：本科\n工作年限：4年", "utf8"),
    });
    expect(resFallback.method).toBe("heuristic");
    expect(resFallback.status).toBe("fallback");
    expect(resFallback.fields).toEqual({
      name: "周小雨",
      phone: "13600009999",
      education: "本科",
      work_years: "4年",
    });
    expect(resFallback.warnings.some((w) => w.includes("规则识别兜底"))).toBe(true);
  });
});
