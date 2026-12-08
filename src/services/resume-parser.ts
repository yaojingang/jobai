import path from "node:path";
import zlib from "node:zlib";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { runJsonWithFailover } from "./ai-router.js";
import type { FetchFn } from "./feishu.js";
import { extractCnPhoneFromText, isValidCnPhone, normalizeCandidateName, normalizePhone } from "./phone.js";

export interface ParsedResumeFields {
  name: string;
  phone: string;
  education: string;
  work_years: string;
}

export interface ResumeParseResult {
  fields: ParsedResumeFields;
  status: "parsed" | "fallback" | "failed";
  method: "ai" | "heuristic";
  model: string;
  token_name?: string;
  failover_used?: boolean;
  extracted_text_length: number;
  warnings: string[];
}

export interface ResumeParseInput {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ResumeParser {
  parse(input: ResumeParseInput): Promise<ResumeParseResult>;
}

const AiOutputSchema = z.object({
  name: z.string().optional().nullable().default(""),
  phone: z.string().optional().nullable().default(""),
  education: z.string().optional().nullable().default(""),
  work_years: z.string().optional().nullable().default(""),
});

const RESUME_SYSTEM_PROMPT = `你是专业的中文招聘简历信息提取助手。
请从用户提供的简历内容中精准提取以下 4 个字段，并严格以单个 JSON 对象输出，不要输出任何额外说明或 Markdown 代码块：
- name: 候选人真实姓名（字符串，找不到返回空字符串 ""）
- phone: 候选人中国大陆 11 位手机号，仅保留 11 位纯数字（去除 +86、空格、短横线；找不到返回 ""）
- education: 最高学历，必须归一化为以下标准取值之一："博士"、"硕士"、"本科"、"大专"、"高中/中专"、"其他"，找不到返回 ""
- work_years: 工作年限（如 "5年"、"3年"、"应届生"、"1年以内"、"10年以上"；若简历未直接写出年限但给出了工作经历起止年份，请结合当前年份推算并输出如 "4年"；找不到返回 ""）

输出示例：
{"name":"林晓","phone":"13800138000","education":"本科","work_years":"5年"}`;

/** 学历归一化 */
export function normalizeEducation(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/(?:博士|Ph\.?D)(?!后|生导师)/i.test(s)) return "博士";
  if (/硕士|研究生|(?<![a-zA-Z])E?MBA(?![a-zA-Z])/i.test(s)) return "硕士";
  if (/本科|学士|(?<!\d)(?:985|211)(?:高校|院校|大学|本科)/.test(s)) return "本科";
  if (/大专|专科|高职/.test(s)) return "大专";
  if (/高中|中专|职高|技校/.test(s)) return "高中/中专";
  if (["博士", "硕士", "本科", "大专", "高中/中专", "其他"].includes(s)) return s;
  return s.slice(0, 20);
}

/** 工作年限归一化 */
export function normalizeWorkYears(raw: string): string {
  const s = String(raw ?? "").trim().replace(/\s+/g, "");
  if (!s || /^(未知|无|暂无|不详|null|none|n\/a|-+)$/i.test(s)) return "";
  if (/应届|在校|实习/.test(s)) return "应届生";
  if (/^[0-9]+(?:\.[0-9]+)?$/.test(s)) {
    const n = Number(s);
    if (n === 0) return "应届生";
    return `${s}年`;
  }
  const rangeMatch = /^(\d{1,2})\s*[-~至到]\s*(\d{1,2})\s*年?/.exec(s);
  if (rangeMatch) return `${rangeMatch[1]}-${rangeMatch[2]}年`;
  const plusMatch = /^(\d{1,2}(?:\.\d+)?)\s*(?:\+|年以上|年以上经验|余年)/.exec(s);
  if (plusMatch) return `${plusMatch[1]}年以上`;
  const simpleMatch = /^(\d{1,2}(?:\.\d+)?)\s*年/.exec(s);
  if (simpleMatch) return `${simpleMatch[1]}年`;
  return s.slice(0, 24);
}

/** 从文件名中推测候选人姓名作为兜底 */
export function guessNameFromFilename(filename: string): string {
  const stem = path.basename(filename, path.extname(filename)).trim();
  if (!stem) return "";
  const cleaned = stem
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, " ")
    .replace(/(?:个人简历|中文简历|英文简历|最新简历|简历|求职|应聘|附作品集|作品集|GEO运营|GEO|运营|经理|专员|实习生|高级|资深|本科|硕士|博士|大专)/gi, " ")
    .replace(/1[3-9]\d{9}/g, " ")
    .replace(/\d{4,8}/g, " ")
    .replace(/[_\-—·.,/\\|+]+/g, " ")
    .trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  for (const t of tokens) {
    if (/^[\u4e00-\u9fa5]{2,4}$/.test(t)) return t;
  }
  for (const t of tokens) {
    if (/^[A-Za-z]{2,20}$/.test(t)) return t;
  }
  return (tokens[0] || stem).slice(0, 20);
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** 纯 Node 解析 DOCX（ZIP 中央目录 + zlib 解压）提取正文/页眉/页脚文本 */
export function extractDocxText(buffer: Buffer): string {
  // 从尾部向前查找 EOCD (End of Central Directory: 0x06054b50)
  const minEocdOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minEocdOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return "";

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const xmlParts: { priority: number; name: string; content: string }[] = [];

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= buffer.length; i++) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(ptr + 10);
    const compressedSize = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    const isTarget =
      name === "word/document.xml" ||
      /^word\/header\d*\.xml$/i.test(name) ||
      /^word\/footer\d*\.xml$/i.test(name);
    if (!isTarget) continue;
    if (localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) continue;

    const raw = buffer.subarray(dataStart, dataEnd);
    let xml = "";
    try {
      if (method === 0) xml = raw.toString("utf8");
      else if (method === 8) xml = zlib.inflateRawSync(raw).toString("utf8");
    } catch {
      continue;
    }
    const text = decodeXmlEntities(
      xml
        .replace(/<w:br\b[^>]*\/?>/gi, "\n")
        .replace(/<w:tab\b[^>]*\/?>/gi, "\t")
        .replace(/<\/w:(?:p|tr)>/gi, "\n")
        .replace(/<\/w:tc>/gi, "  ")
        .replace(/<[^>]+>/g, ""),
    )
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text) {
      const priority = name.includes("header") ? 0 : name === "word/document.xml" ? 1 : 2;
      xmlParts.push({ priority, name, content: text });
    }
  }

  xmlParts.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  return xmlParts.map((p) => p.content).join("\n\n").trim();
}

/** 提取 PDF 文本（使用 unpdf 零原生依赖实现） */
export async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const { extractText } = await import("unpdf");
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    const rawText: unknown = result.text;
    const text = typeof rawText === "string" ? rawText : Array.isArray(rawText) ? rawText.join("\n") : "";
    return text.replace(/\u0000/g, "").trim();
  } catch {
    return "";
  }
}

/** 尽力从旧版 .doc 二进制中提取可读文本片段 */
function extractLegacyDocText(buffer: Buffer): string {
  const utf16 = buffer.toString("utf16le");
  const chunks = utf16.match(/[\u4e00-\u9fa5A-Za-z0-9@._+\-:/\s，。：；（）()]{4,}/g) ?? [];
  const joined = chunks.join("\n").replace(/\s{3,}/g, "\n").trim();
  if (joined.length >= 20) return joined;
  const utf8 = buffer.toString("utf8");
  const utf8Chunks = utf8.match(/[\u4e00-\u9fa5A-Za-z0-9@._+\-:/\s，。：；（）()]{4,}/g) ?? [];
  return utf8Chunks.join("\n").replace(/\s{3,}/g, "\n").trim();
}

export async function extractResumeText(input: ResumeParseInput): Promise<string> {
  const ext = path.extname(input.filename || "").toLowerCase();
  if (ext === ".txt" || ext === ".md" || input.mimeType.startsWith("text/")) {
    return input.buffer.toString("utf8").replace(/^\uFEFF/, "").trim();
  }
  if (ext === ".docx" || input.mimeType.includes("wordprocessingml")) {
    return extractDocxText(input.buffer);
  }
  if (ext === ".pdf" || input.mimeType === "application/pdf") {
    return extractPdfText(input.buffer);
  }
  if (ext === ".doc" || input.mimeType === "application/msword") {
    return extractLegacyDocText(input.buffer);
  }
  return "";
}

const HEADING_BLACKLIST = /^(个人简历|中文简历|英文简历|简历|履历|求职意向|基本信息|联系方式|教育背景|工作经历|项目经历|自我评价|专业技能|RESUME|CURRICULUM\s+VITAE)$/i;

/** 基于规则的确定性简历字段抽取（用于 mock 模式、单元测试以及 AI 异常/漏字段时的兜底补全） */
export function extractFieldsHeuristically(text: string, filename: string, nowYear = new Date().getFullYear()): ParsedResumeFields {
  const cleanText = String(text ?? "").replace(/\r\n?/g, "\n").trim();

  // 1. 手机号
  const phone = extractCnPhoneFromText(cleanText) || extractCnPhoneFromText(filename);

  // 2. 姓名
  let name = "";
  const labeledName = /(?:姓\s*名|候选人|Name)\s*[：:\t ]+([^\n\r|｜/／,，;；]{2,24})/i.exec(cleanText);
  if (labeledName?.[1]) {
    const rawSeg = labeledName[1]
      .trim()
      .split(/\s*(?:性别|年龄|电话|手机|邮箱|学历|民族|籍贯|求职|意向|出生|Tel|Phone|Email)\b/i)[0]
      ?.trim() ?? "";
    const spacedCjk = /^([\u4e00-\u9fa5](?:\s+[\u4e00-\u9fa5]){1,3})(?:\s|$)/.exec(rawSeg);
    const candidate = spacedCjk?.[1]
      ? spacedCjk[1].replace(/\s+/g, "")
      : (rawSeg.split(/\s{2,}|\t/)[0]?.trim() ?? "");
    if (candidate && !HEADING_BLACKLIST.test(candidate) && !/\d{5,}/.test(candidate)) {
      name = candidate;
    }
  }
  if (!name && cleanText) {
    const firstLines = cleanText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 8);
    for (const line of firstLines) {
      if (HEADING_BLACKLIST.test(line)) continue;
      const zhOnly = /^([\u4e00-\u9fa5·](?:\s*[\u4e00-\u9fa5·]){1,3})(?:\s*[|｜/／\-—]|$)/.exec(line);
      if (zhOnly?.[1]) {
        const joined = zhOnly[1].replace(/\s+/g, "");
        if (!HEADING_BLACKLIST.test(joined)) {
          name = joined;
          break;
        }
      }
      if (/^[A-Za-z][A-Za-z .]{1,24}$/.test(line) && !HEADING_BLACKLIST.test(line)) {
        name = line.trim();
        break;
      }
    }
  }
  if (!name) {
    name = guessNameFromFilename(filename);
  }

  // 3. 学历
  const education = normalizeEducation(cleanText);

  // 4. 工作年限
  let workYears = "";
  const labeledYears = /(?:工作年限|工作经验|从业年限|工龄)\s*[：:\t ]*([^\n\r|｜,，;；]{1,18})/.exec(cleanText);
  if (labeledYears?.[1]) {
    workYears = normalizeWorkYears(labeledYears[1]);
  }
  if (!workYears) {
    const inlineYears = /(\d{1,2}(?:\.\d+)?)\s*(?:[-~至到]\s*(\d{1,2})\s*)?(?:年(?:以上|\+)?)\s*(?:工作|从业|互联网|运营|产品|研发|相关)?经验/.exec(cleanText);
    if (inlineYears) {
      workYears = inlineYears[2]
        ? `${inlineYears[1]}-${inlineYears[2]}年`
        : inlineYears[0].includes("以上") || inlineYears[0].includes("+")
          ? `${inlineYears[1]}年以上`
          : `${inlineYears[1]}年`;
    } else if (/应届(?:毕业)?生|202[5-7]\s*届/.test(cleanText)) {
      workYears = "应届生";
    } else {
      // 尝试从工作经历段落最早年份推算
      const workSectionMatch = /(?:工作经历|工作经验|职业经历|实习与工作)([\s\S]{0,1600})/.exec(cleanText);
      const section = workSectionMatch?.[1] ?? "";
      const yearMatches = Array.from(section.matchAll(/(20[0-2]\d|199\d)\s*[.\-/年]/g))
        .map((m) => Number(m[1]))
        .filter((y) => y >= 1995 && y <= nowYear);
      if (yearMatches.length > 0) {
        const earliest = Math.min(...yearMatches);
        const diff = Math.max(0, nowYear - earliest);
        workYears = diff === 0 ? "1年以内" : `${diff}年`;
      }
    }
  }

  return {
    name: normalizeCandidateName(name).slice(0, 40),
    phone: isValidCnPhone(phone) ? normalizePhone(phone) : "",
    education,
    work_years: normalizeWorkYears(workYears),
  };
}

function parseJsonObjectFromLlm(raw: string): z.infer<typeof AiOutputSchema> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/\{[\s\S]*\}/);
  const candidate = fenced ? fenced[0] : trimmed;
  const parsed = JSON.parse(candidate) as unknown;
  return AiOutputSchema.parse(parsed);
}

function mergeParsedFields(ai: z.infer<typeof AiOutputSchema>, heuristic: ParsedResumeFields, filename: string): ParsedResumeFields {
  const aiName = normalizeCandidateName(ai.name ?? "").slice(0, 40);
  const aiPhoneRaw = normalizePhone(ai.phone ?? "");
  const aiPhone = isValidCnPhone(aiPhoneRaw) ? aiPhoneRaw : "";
  const aiEdu = normalizeEducation(ai.education ?? "");
  const aiYears = normalizeWorkYears(ai.work_years ?? "");

  return {
    name: aiName || heuristic.name || guessNameFromFilename(filename) || "未命名候选人",
    phone: aiPhone || heuristic.phone || "",
    education: aiEdu || heuristic.education || "",
    work_years: aiYears || heuristic.work_years || "",
  };
}

function buildWarnings(fields: ParsedResumeFields, textLen: number, isImage: boolean, aiFallbackError?: string): string[] {
  const warnings: string[] = [];
  if (aiFallbackError) {
    warnings.push(`AI 识别暂不可用（${aiFallbackError}），已切换规则识别兜底`);
  }
  if (isImage && textLen === 0) {
    warnings.push("图片/扫描件简历请重点核对识别出的姓名与手机号");
  } else if (textLen === 0) {
    warnings.push("未能从文件中提取到正文文本（可能为扫描版 PDF），请核对并手动补全信息");
  }
  if (!fields.phone) {
    warnings.push("未识别到 11 位手机号，请在下方手动补充以便候选人凭手机号领码");
  }
  if (!fields.name || fields.name === "未命名候选人") {
    warnings.push("未能确认候选人姓名，请手动核对");
  }
  return warnings;
}

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

export class ConfiguredResumeParser implements ResumeParser {
  constructor(
    private readonly config: Config,
    private readonly fetchFn: FetchFn = fetch,
    private readonly db?: Db,
  ) {}

  async parse(input: ResumeParseInput): Promise<ResumeParseResult> {
    const isImage = IMAGE_MIMES.has(input.mimeType);
    const extracted = isImage ? "" : await extractResumeText(input);
    const heuristic = extractFieldsHeuristically(extracted, input.filename);
    const snippet = extracted.slice(0, 12000);

    // 1. 优先走后台「Token管理」统一 AI 路由（支持多模型优先级与 A -> B 智能故障切换）
    if (this.db && (snippet.length > 0 || isImage || input.mimeType === "application/pdf")) {
      let parsedFromRouter: z.infer<typeof AiOutputSchema> | null = null;
      const media = isImage
        ? {
            kind: "image" as const,
            mimeType: input.mimeType as "image/png" | "image/jpeg" | "image/webp",
            dataB64: input.buffer.toString("base64"),
          }
        : input.mimeType === "application/pdf" && snippet.length < 40
          ? {
              kind: "document" as const,
              mimeType: "application/pdf" as const,
              dataB64: input.buffer.toString("base64"),
            }
          : undefined;

      const userPrompt = `当前年份：${new Date().getFullYear()}年\n简历文件名：${input.filename}${
        snippet ? `\n\n简历正文：\n${snippet}` : "\n\n请直接从上述附件内容中识别姓名、手机号、学历、工作年限。"
      }`;

      const outcome = await runJsonWithFailover(this.db, this.config, {
        scene: "resume_parse",
        targetRef: input.filename,
        fetchFn: this.fetchFn,
        input: {
          systemPrompt: RESUME_SYSTEM_PROMPT,
          userPrompt,
          maxTokens: 4096,
          hasText: snippet.length > 0,
          media,
          validate: (content) => {
            parsedFromRouter = parseJsonObjectFromLlm(content);
          },
        },
      });

      if (outcome.ok) {
        const fields = mergeParsedFields(parsedFromRouter ?? parseJsonObjectFromLlm(outcome.content), heuristic, input.filename);
        return {
          fields,
          status: "parsed",
          method: "ai",
          model: outcome.model,
          token_name: outcome.tokenName,
          failover_used: outcome.failoverUsed,
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, media ? Math.max(1, extracted.length) : extracted.length, isImage),
        };
      }

      // 若后台已配置模型且全部失败，且管理员关闭了环境变量回退，则直接规则兜底并回报失败原因
      if (outcome.reason === "all_failed" && !outcome.routing.env_fallback_enabled) {
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        return {
          fields,
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, isImage, outcome.errorMessage),
        };
      }
    }

    if (this.config.SCORER === "mock") {
      const fields: ParsedResumeFields = {
        ...heuristic,
        name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
      };
      return {
        fields,
        status: extracted.length > 0 ? "parsed" : "fallback",
        method: "heuristic",
        model: "mock",
        extracted_text_length: extracted.length,
        warnings: buildWarnings(fields, extracted.length, isImage),
      };
    }

    if (this.config.SCORER === "deepseek" && this.config.DEEPSEEK_API_KEY) {
      if (!snippet) {
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        return {
          fields,
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: 0,
          warnings: buildWarnings(fields, 0, isImage),
        };
      }
      try {
        const res = await this.fetchFn(`${this.config.DEEPSEEK_BASE_URL.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.config.DEEPSEEK_API_KEY}`,
          },
          body: JSON.stringify({
            model: this.config.DEEPSEEK_MODEL,
            response_format: { type: "json_object" },
            max_tokens: 4096,
            messages: [
              { role: "system", content: RESUME_SYSTEM_PROMPT },
              {
                role: "user",
                content: `当前年份：${new Date().getFullYear()}年\n简历文件名：${input.filename}\n\n简历正文：\n${snippet}`,
              },
            ],
          }),
          signal: AbortSignal.timeout(45_000),
        });
        const rawText = await res.text();
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = JSON.parse(rawText) as {
          model?: string;
          choices?: { message?: { content?: string | null } }[];
        };
        const content = json.choices?.[0]?.message?.content?.trim();
        if (!content) throw new Error("模型返回为空");
        const aiOut = parseJsonObjectFromLlm(content);
        const fields = mergeParsedFields(aiOut, heuristic, input.filename);
        return {
          fields,
          status: "parsed",
          method: "ai",
          model: json.model ?? this.config.DEEPSEEK_MODEL,
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, false),
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        return {
          fields,
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, isImage, reason),
        };
      }
    }

    if (this.config.SCORER === "claude") {
      try {
        const client = new Anthropic();
        const userContent: Anthropic.Messages.ContentBlockParam[] = [];
        if (isImage) {
          userContent.push({
            type: "image",
            source: {
              type: "base64",
              media_type: input.mimeType as "image/png" | "image/jpeg" | "image/webp",
              data: input.buffer.toString("base64"),
            },
          });
        } else if (input.mimeType === "application/pdf" && snippet.length < 40) {
          userContent.push({
            type: "document",
            source: {
              type: "base64",
              media_type: "application/pdf",
              data: input.buffer.toString("base64"),
            },
          });
        }
        userContent.push({
          type: "text",
          text: `当前年份：${new Date().getFullYear()}年\n简历文件名：${input.filename}${snippet ? `\n\n简历正文：\n${snippet}` : "\n\n请直接从上述附件内容中识别姓名、手机号、学历、工作年限。"}`,
        });

        const response = await client.messages.create({
          model: this.config.SCORING_MODEL,
          max_tokens: 1024,
          system: RESUME_SYSTEM_PROMPT,
          messages: [{ role: "user", content: userContent }],
        });
        const text = response.content
          .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
          .map((b) => b.text)
          .join("");
        const aiOut = parseJsonObjectFromLlm(text);
        const fields = mergeParsedFields(aiOut, heuristic, input.filename);
        return {
          fields,
          status: "parsed",
          method: "ai",
          model: response.model,
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, isImage ? 1 : extracted.length, isImage),
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        return {
          fields,
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, isImage, reason),
        };
      }
    }

    const fields: ParsedResumeFields = {
      ...heuristic,
      name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
    };
    return {
      fields,
      status: "fallback",
      method: "heuristic",
      model: "heuristic",
      extracted_text_length: extracted.length,
      warnings: buildWarnings(fields, extracted.length, isImage),
    };
  }
}

export function createResumeParser(config: Config, fetchFn?: FetchFn, db?: Db): ResumeParser {
  return new ConfiguredResumeParser(config, fetchFn, db);
}
