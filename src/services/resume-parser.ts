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
  school: string;
  work_years: string;
  age?: number | null;
}

export type ResumeDimensionKey =
  | "role_match"
  | "experience_depth"
  | "ai_digital_literacy"
  | "education_potential"
  | "resume_quality";

export interface ResumeDimensionDef {
  key: ResumeDimensionKey;
  label: string;
  shortLabel: string;
  weight: number; // 百分比整数，5 项合计 100
  color: string;
  description: string;
}

export const RESUME_DIMENSION_DEFS: readonly ResumeDimensionDef[] = [
  {
    key: "role_match",
    label: "岗位匹配度",
    shortLabel: "岗位匹配",
    weight: 30,
    color: "#0F62FE",
    description: "目标岗位核心职责、行业经验与技能栈的契合程度",
  },
  {
    key: "experience_depth",
    label: "项目与实战深度",
    shortLabel: "项目实战",
    weight: 25,
    color: "#129B6B",
    description: "过往项目业务闭环、量化产出与复杂问题拆解能力",
  },
  {
    key: "ai_digital_literacy",
    label: "AI 与数据工具素养",
    shortLabel: "AI与数据",
    weight: 20,
    color: "#6941C6",
    description: "AI 工具应用、数据分析、内容增长与自动化提效意识",
  },
  {
    key: "education_potential",
    label: "教育背景与成长潜力",
    shortLabel: "背景潜力",
    weight: 15,
    color: "#0891B2",
    description: "院校学历基础、学习迁移速度与跨领域迭代能力",
  },
  {
    key: "resume_quality",
    label: "简历完整度与表达",
    shortLabel: "简历表达",
    weight: 10,
    color: "#D97706",
    description: "信息完整度、结构清晰度与结果导向的书面表达",
  },
] as const;

export interface ResumeDimensionScore {
  key: ResumeDimensionKey;
  label: string;
  weight: number;
  score: number; // 0-100
  level: "优" | "良" | "中" | "弱";
  evidence: string[];
  reason: string;
}

export interface ResumeCareerHighlight {
  period: string;
  org: string;
  role: string;
  impact: string;
}

export interface ResumeAnalysisReport {
  overall_score: number; // 0-100
  grade: "S" | "A" | "B" | "C";
  match_level: "高度匹配" | "较匹配" | "一般匹配" | "暂不匹配";
  summary: string;
  dimensions: ResumeDimensionScore[];
  highlights: string[];
  risks: string[];
  suggested_questions: string[];
  skill_tags: string[];
  career_highlights: ResumeCareerHighlight[];
  /** 全量脱敏工作/项目事实清单（供初面交叉核验，避免只看前 3 段误报 resume_mismatch） */
  resume_facts?: string[];
  /** 脱敏后的简历正文关键摘录 */
  raw_excerpt?: string;
  job_id: string;
  job_title: string;
  method: "ai" | "heuristic";
  model: string;
  token_name?: string;
  failover_used?: boolean;
  analyzed_at: string;
}

export const RESUME_MAX_CONTEXT_CHARS = 36_000;
export const RESUME_MAX_OUTPUT_TOKENS = 8192;
export const RESUME_DEFAULT_TIMEOUT_MS = 180_000;

export interface ResumeParseResult {
  fields: ParsedResumeFields;
  analysis: ResumeAnalysisReport;
  status: "parsed" | "fallback" | "failed";
  method: "ai" | "heuristic";
  model: string;
  token_name?: string;
  failover_used?: boolean;
  extracted_text_length: number;
  warnings: string[];
  ai_error?: string;
  ai_retryable?: boolean;
}

export interface ResumeJobContext {
  id: string;
  title: string;
  summary?: string;
  requirements?: string;
  jd_markdown?: string;
}

export interface ResumeParseInput {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  jobContext?: ResumeJobContext;
}

export interface ResumeParser {
  parse(input: ResumeParseInput): Promise<ResumeParseResult>;
}

const AiDimensionItemSchema = z.object({
  key: z.string().optional(),
  score: z.coerce.number().optional().nullable(),
  evidence: z.array(z.string()).optional().nullable(),
  reason: z.string().optional().nullable(),
});

const AiCareerItemSchema = z.object({
  period: z.string().optional().nullable().default(""),
  org: z.string().optional().nullable().default(""),
  role: z.string().optional().nullable().default(""),
  impact: z.string().optional().nullable().default(""),
});

const AiAnalysisSchema = z
  .object({
    summary: z.string().optional().nullable(),
    dimensions: z.union([z.array(AiDimensionItemSchema), z.record(z.string(), AiDimensionItemSchema)]).optional().nullable(),
    highlights: z.array(z.string()).optional().nullable(),
    risks: z.array(z.string()).optional().nullable(),
    suggested_questions: z.array(z.string()).optional().nullable(),
    skill_tags: z.array(z.string()).optional().nullable(),
    career_highlights: z.array(AiCareerItemSchema).optional().nullable(),
    resume_facts: z.array(z.string()).optional().nullable(),
  })
  .optional()
  .nullable();

const AiOutputSchema = z.object({
  name: z.string().optional().nullable().default(""),
  phone: z.string().optional().nullable().default(""),
  education: z.string().optional().nullable().default(""),
  school: z.string().optional().nullable().default(""),
  work_years: z.string().optional().nullable().default(""),
  age: z.union([z.number(), z.string()]).optional().nullable().default(null),
  analysis: AiAnalysisSchema,
});

const RESUME_SYSTEM_PROMPT = `你是资深的中文招聘简历解析与评估专家。
请根据用户提供的简历内容和目标招聘岗位信息，完成两项任务，并严格输出单个 JSON 对象（不要输出任何额外说明或 Markdown 代码块）：

任务一：精准提取 6 项候选人核心档案字段
- name: 候选人真实姓名（字符串，找不到返回 ""）
- phone: 候选人中国大陆 11 位手机号，仅保留 11 位纯数字（去除 +86、空格、短横线；找不到返回 ""）
- education: 最高学历，必须归一化为以下之一："博士"、"硕士"、"本科"、"大专"、"高中/中专"、"其他"，找不到返回 ""
- school: 最高学历对应的毕业院校名称（如 "北京邮电大学"、"复旦大学"、"深圳职业技术大学"；去除专业名与起止时间，找不到返回 ""）
- work_years: 工作/经验年限（如 "5年"、"3年"、"应届生"、"1年以内"、"10年以上"；若简历未明写但有工作起止年份，请结合当前年份推算；找不到返回 ""）
- age: 候选人当前年龄（周岁整数，范围 16-70）：
  1) 优先直接提取简历中明确写出的年龄（如 "28岁"、"年龄：33" 返回对应整数）；
  2) 若写了出生年份/出生年月/生日，请严格按当前年份换算为周岁整数；
  3) 若未明写年龄与出生年月，请根据教育经历起止年份（如本科入学约18岁/毕业约22岁、大专毕业约21岁、硕士毕业约25岁、博士毕业约28岁）或「最高学历+工作年限」合理计算；
  4) 完全没有任何线索时返回 null。

任务二：围绕目标岗位输出客观、有事实依据的多维度简历分析与打分（analysis 对象）
- summary: 60~130 字综合评语，概括候选人背景、优势与适配度
- dimensions: 必须包含以下 5 个维度对象（数组形式，每项含 key, score(0-100整数), evidence(1~2条引用简历具体事实的短句), reason(30~70字评分理由)）：
  1. role_match（岗位匹配度，权重30%）：过往经历、专业技能与目标岗位职责的契合度。若目标岗位为 GEO 运营，请按流量生态相关性分级判定：T1 强相关（GEO、SEO/SEM、小红书/知乎/公众号/抖音等流量型新媒体矩阵、KOL/KOC 账号孵化与种草投放）可给 78–95；T2 较强相关（流量/内容交付项目管理、客户运营、增长数据分析、B2B 品牌内容与媒体口碑）可给 68–82；T3 弱相关（纯内部职能或非流量类经历）一般不超过 62。
  2. experience_depth（项目与实战深度，权重25%）：项目体量、个人主导闭环与可核算量化成果（拒绝空泛职责堆砌与无基线虚荣指标）
  3. ai_digital_literacy（AI与数据工具素养，权重20%）：简历中真实体现的 AI 工作流、提示词工程、数据分析、自动化脚本或 SEO/GEO 工具实战（仅泛泛写“会用 ChatGPT”不超过 62）
  4. education_potential（教育背景与成长潜力，权重15%）：院校学历基础、学习迭代与跨领域迁移能力
  5. resume_quality（简历完整度与表达，权重10%）：时间线完整自洽（注意核查毕业年份与工作年限是否矛盾）、逻辑条理性与结果导向表达
- highlights: 2~4 条核心亮点（简洁有力，带简历事实）
- risks: 1~3 条潜在短板或待核实风险点（如有时间线/年限疑点务必指出）
- suggested_questions: 2~3 个建议面试官深挖的具体问题
- skill_tags: 3~8 个精准技能/领域标签（仅提取简历明确写出的技能，严禁脑补；每个 2~12 字，如 "内容运营"、"KOL投放"、"SEO/GEO"、"项目管理"、"AI工作流"）
- career_highlights: 最多 4 段最近关键工作/项目经历（每段含 period, org, role, impact）
- resume_facts: 5~10 条简洁客观的简历事实记录（覆盖全部工作/项目时间线、毕业年份、核心指标与工具栈，供后续初面交叉核验，每条不超过 90 字）

评分尺度务必严苛客观（拉开区分度，避免全员 80–90 分）：
- 85-100（S 级 · 约 Top 10%）：T1 强匹配 + 扎实可核算的业务量化战绩 + 显性 AI/数据实战深度
- 72-84（A 级 · 约 25%）：较匹配岗位核心要求（含强迁移流量/内容/项目管理背景），具备独立胜任基础
- 58-71（B 级 · 约 40%）：部分匹配或项目描述偏定性/缺乏量化与 AI 实操细节，需初面重点验证
- 0-57（C 级 · 约 25%）：关键要求明显缺失、履历单薄或信息严重不足

输出 JSON 结构示例：
{
  "name": "林晓",
  "phone": "13800138000",
  "education": "本科",
  "school": "北京邮电大学",
  "work_years": "5年",
  "age": 28,
  "analysis": {
    "summary": "具备 5 年内容与搜索增长实战经验，有完整的 SEO/GEO 落地项目与数据复盘习惯，与岗位核心要求匹配度较高。",
    "dimensions": [
      {"key": "role_match", "score": 86, "evidence": ["曾主导 B2B 官网内容与搜索增长项目"], "reason": "岗位核心技能与过往职责高度重合"},
      {"key": "experience_depth", "score": 82, "evidence": ["自然搜索询盘同比增长 140%"], "reason": "项目目标清晰且有明确业务量化结果"},
      {"key": "ai_digital_literacy", "score": 78, "evidence": ["使用 AI 工作流批量搭建行业知识库"], "reason": "已将 AI 工具融入日常生产，但工程自动化深度待核实"},
      {"key": "education_potential", "score": 80, "evidence": ["北京邮电大学本科，跨内容与数据双领域"], "reason": "院校基础扎实，跨模块学习迭代较快"},
      {"key": "resume_quality", "score": 85, "evidence": ["时间线完整，核心成果均附数据"], "reason": "简历结构清晰、重点突出"}
    ],
    "highlights": ["5年搜索与内容增长闭环经验，核心项目有清晰转化数据", "主动应用 AI 工具提升内容生产与分析效率"],
    "risks": ["AI 提示词工程与评测体系的深度缺乏细节佐证"],
    "suggested_questions": ["请拆解你主导的搜索增长项目中，最关键的 2 个杠杆指标是如何优化的？", "日常工作中具体如何编排 AI 工具完成从调研到内容发布的全流程？"],
    "skill_tags": ["内容运营", "SEO/GEO", "AI工作流", "数据分析"],
    "career_highlights": [
      {"period": "2023.03 - 至今", "org": "某科技公司", "role": "高级增长运营", "impact": "搭建品牌内容矩阵，自然流量与线索转化提升 140%"}
    ]
  }
}`;

/** 学历归一化（strict=true 时仅返回标准学历取值，防止整篇简历正文被截断误写入学历） */
export function normalizeEducation(raw: string, strict = false): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/(?:博士|Ph\.?D|Doctorate)(?!后|生导师)/i.test(s)) return "博士";
  if (/硕士|研究生|\b(?:Master|M\.?Sc|M\.?A|E?MBA)\b/i.test(s)) return "硕士";
  if (/本科|学士|\b(?:Bachelor|B\.?Sc|B\.?A|B\.?Eng)\b|(?<!\d)(?:985|211)(?:高校|院校|大学|本科)/i.test(s)) return "本科";
  if (/大专|专科|高职/.test(s)) return "大专";
  if (/高中|中专|职高|技校/.test(s)) return "高中/中专";
  if (["博士", "硕士", "本科", "大专", "高中/中专", "其他"].includes(s)) return s;
  if (strict || /[\r\n|｜]/.test(s) || s.length > 20) return "";
  return s.slice(0, 20);
}

/** 毕业院校归一化 */
export function normalizeSchool(raw: string): string {
  let s = String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!s || /^(未知|无|暂无|不详|未填写|null|none|n\/a|-+)$/i.test(s)) return "";
  // 去掉前后包裹的括号标签（如 "(985/211)" 或 "（全日制）"）与年份尾巴
  s = s
    .replace(/^(?:毕业院校|毕业学校|就读院校|就读学校|院校名称|学校名称|院校|学校)\s*[：:]\s*/i, "")
    .replace(/^(?:全日制|统招|在职|非全日制|本科|硕士|博士|大专|毕业于|就读于)+/, "")
    .replace(/\s*[（(](?:985|211|双一流|全日制|统招|本科|硕士|博士|大专|在读|保研)[^）)]*[）)]/g, "")
    .replace(/\s*(?:19|20)\d{2}\s*[.\-/年].*$/, "")
    .replace(/\s*[|｜/／,，;；].*$/, "")
    .replace(/(大学)[\u4e00-\u9fa5]{1,12}(?:学院|系|学部)$/, "$1")
    .trim();
  if (!s || s.length < 2 || /^\d+$/.test(s)) return "";
  return s.slice(0, 60);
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

/** 候选人年龄归一化（接受整数、"28岁"、"1996.05" 等；合理范围 15-80 岁） */
export function normalizeAge(raw: unknown, nowDate = new Date()): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const rounded = Math.round(raw);
    return rounded >= 15 && rounded <= 80 ? rounded : null;
  }
  const s = String(raw).trim();
  if (!s || /^(未知|无|暂无|不详|未填写|未填|保密|null|none|n\/a|-+|–+)$/i.test(s)) return null;

  const nowYear = nowDate.getFullYear();
  const nowMonth = nowDate.getMonth() + 1;

  // 出生年份/年月格式：1996、1996.05、1996-5、1996年08月
  const birthMatch = /^(19[4-9]\d|200\d|201[0-2])(?:[.\-/年]\s*(\d{1,2})(?:[.\-/月]\s*\d{1,2}日?)?)?/.exec(s);
  if (birthMatch) {
    const by = Number(birthMatch[1]);
    const bm = birthMatch[2] ? Number(birthMatch[2]) : null;
    const validMonth = bm != null && bm >= 1 && bm <= 12 ? bm : null;
    const computed = nowYear - by - (validMonth != null && validMonth > nowMonth ? 1 : 0);
    return computed >= 15 && computed <= 80 ? computed : null;
  }

  const ageMatch = /^(\d{2})\s*(?:周?岁|y(?:ears?)?(?:\s*old)?)?$/i.exec(s);
  if (ageMatch) {
    const n = Number(ageMatch[1]);
    return n >= 15 && n <= 80 ? n : null;
  }
  return null;
}

/** 根据最高学历与工作年限进行合理年龄推算（作为简历无明写年龄/出生年月/教育起止年份时的兜底计算） */
export function estimateAgeFromProfile(input: { education?: string | null; workYears?: string | null }): number | null {
  const edu = normalizeEducation(String(input.education ?? ""), true);
  const yrsRaw = String(input.workYears ?? "").trim();
  if (!yrsRaw) return null;

  let yrs: number | null = null;
  if (/应届|在校|实习/.test(yrsRaw)) {
    yrs = 0;
  } else if (/1年以内|不足1年|不到1年/.test(yrsRaw)) {
    yrs = 0;
  } else {
    const rangeM = /(\d{1,2})\s*[-~至到]\s*(\d{1,2})/.exec(yrsRaw);
    if (rangeM) {
      yrs = Math.round((Number(rangeM[1]) + Number(rangeM[2])) / 2);
    } else {
      const singleM = /(\d{1,2}(?:\.\d+)?)\s*(?:年|\+)?/.exec(yrsRaw);
      if (singleM && !/^[a-f0-9]{10,}$/i.test(yrsRaw)) {
        yrs = Math.round(Number(singleM[1]));
      }
    }
  }
  if (yrs == null || !Number.isFinite(yrs) || yrs < 0 || yrs > 45) return null;

  const baseGradAge =
    edu === "博士"
      ? 28
      : edu === "硕士"
        ? 25
        : edu === "本科"
          ? 22
          : edu === "大专"
            ? 21
            : edu === "高中/中专"
              ? 19
              : 22;
  const est = baseGradAge + yrs;
  return est >= 18 && est <= 65 ? est : null;
}

/** 从简历正文中识别并计算年龄（优先级：1显式年龄 → 2出生年月/身份证出生段 → 3教育经历起止年份推算 → 4学历+经验年限兜底推算） */
export function extractAgeFromText(
  text: string,
  nowDate = new Date(),
  profileHint?: { education?: string | null; workYears?: string | null },
): number | null {
  const cleanText = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  const nowYear = nowDate.getFullYear();
  const nowMonth = nowDate.getMonth() + 1;

  const calcFromBirth = (yearNum: number, monthNum?: number | null): number | null => {
    const validMonth = monthNum != null && monthNum >= 1 && monthNum <= 12 ? monthNum : null;
    const computed = nowYear - yearNum - (validMonth != null && validMonth > nowMonth ? 1 : 0);
    return computed >= 16 && computed <= 70 ? computed : null;
  };

  if (cleanText) {
    const headText = cleanText.slice(0, 1400);

    // 1. 显式标签：年龄：33 岁 / Age: 28
    const labeledAge = /(?:年\s*龄|Age)\s*[：:\t ]*(\d{2})\s*(?:周?岁)?/i.exec(headText);
    if (labeledAge?.[1]) {
      const n = Number(labeledAge[1]);
      if (n >= 16 && n <= 70) return n;
    }

    // 2. 顶部个人栏常见写法：男 | 28岁 / 女 / 32 岁 / 27岁
    const standaloneAge = /(?:^|[\s|｜/／·,，;；(（男女])\s*(\d{2})\s*周?岁(?=$|[\s|｜/／·,，;；)）])/m.exec(headText);
    if (standaloneAge?.[1]) {
      const n = Number(standaloneAge[1]);
      if (n >= 16 && n <= 70) return n;
    }

    // 3. 显式出生日期/年月/生日：出生年月：1996.05 / 出生日期: 1995-08-12 / 生日：1997年3月
    const labeledBirth = /(?:出生(?:日期|年月|时间)?|生\s*日|Born|DOB)\s*[：:\t ]*(19[5-9]\d|200\d|2010)(?:\s*[.\-/年]\s*(0?[1-9]|1[0-2]))?/i.exec(headText);
    if (labeledBirth?.[1]) {
      const age = calcFromBirth(Number(labeledBirth[1]), labeledBirth[2] ? Number(labeledBirth[2]) : null);
      if (age != null) return age;
    }

    // 4. 句式：1996年5月出生 / 1995年生 / 出生于1994年 / 96年出生
    const inlineBirth1 = /(19[5-9]\d|200\d)\s*年(?:\s*(0?[1-9]|1[0-2])\s*月)?\s*(?:出生|生)(?!效|产|成|活|涯)/.exec(headText);
    if (inlineBirth1?.[1]) {
      const age = calcFromBirth(Number(inlineBirth1[1]), inlineBirth1[2] ? Number(inlineBirth1[2]) : null);
      if (age != null) return age;
    }
    const inlineBirth2 = /出生于\s*(19[5-9]\d|200\d)\s*年(?:\s*(0?[1-9]|1[0-2])\s*月)?/.exec(headText);
    if (inlineBirth2?.[1]) {
      const age = calcFromBirth(Number(inlineBirth2[1]), inlineBirth2[2] ? Number(inlineBirth2[2]) : null);
      if (age != null) return age;
    }
    const shortBirth = /(?:^|[\s|｜/／·,，(（])([6-9]\d|0[0-8])\s*年(?:出生|生)(?!效|产|成|活|涯)/.exec(headText);
    if (shortBirth?.[1]) {
      const yy = Number(shortBirth[1]);
      const fullYear = yy >= 50 ? 1900 + yy : 2000 + yy;
      const age = calcFromBirth(fullYear, null);
      if (age != null) return age;
    }

    // 5. 18 位中国身份证号出生日期段（如简历含身份证号）
    const idCardMatch = /(?<!\d)[1-6]\d{5}(19[5-9]\d|200\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/.exec(headText);
    if (idCardMatch?.[1] && idCardMatch[2]) {
      const age = calcFromBirth(Number(idCardMatch[1]), Number(idCardMatch[2]));
      if (age != null) return age;
    }

    // 6. 简历头部紧凑个人资料行（前 500 字）：男 | 1995.08 | 本科（排除起止时间区间如 2008.09-2012.06）
    const headerSlice = cleanText.slice(0, 500);
    const compactRe = /(?:^|[\s|｜/／·,，;；男女])(19[6-9]\d|200[0-8])\s*[.\-/年]\s*(0?[1-9]|1[0-2])(?:\s*[.\-/月]\s*(?:0?[1-9]|[12]\d|3[01])日?)?(?=$|[\s|｜/／·,，;；])/g;
    for (const m of headerSlice.matchAll(compactRe)) {
      const idx = m.index ?? 0;
      const before = headerSlice.slice(Math.max(0, idx - 6), idx);
      const after = headerSlice.slice(idx + m[0].length, idx + m[0].length + 8);
      if (/[-~至到—–]\s*$/.test(before) || /^\s*[-~至到—–]/.test(after)) continue;
      const age = calcFromBirth(Number(m[1]), Number(m[2]));
      if (age != null) return age;
    }

    // 7. 教育经历起止年份推算（本科入学≈18/毕业≈22，大专入学≈18/毕业≈21，硕士毕业≈25，博士毕业≈28）
    const eduSectionMatch = /(?:教育经历|教育背景|学历背景|学习经历)([\s\S]{0,900})/.exec(cleanText);
    const eduScope = eduSectionMatch?.[1] ?? cleanText.slice(0, 2200);
    const eduLines = eduScope.split("\n").map((l) => l.trim()).filter(Boolean);
    const eduCandidates: { priority: number; birthYear: number }[] = [];
    for (let i = 0; i < eduLines.length; i++) {
      const windowText = [eduLines[i], eduLines[i + 1] ?? ""].join(" ");
      const rangeM = /(19[89]\d|20[0-2]\d)(?:\s*[.\-/年]\s*\d{1,2})?\s*[-~至到—–]+\s*(19[89]\d|20[0-2]\d)(?:\s*[.\-/年]\s*\d{1,2})?/.exec(
        eduLines[i]!,
      );
      if (!rangeM) continue;
      const sy = Number(rangeM[1]);
      const ey = Number(rangeM[2]);
      const span = ey - sy;
      if (span < 1 || span > 8 || ey > nowYear + 2) continue;

      const hasUniCue = /大学|学院|本科|大专|专科|硕士|博士|研究生|学士|高职/.test(windowText);
      if (!eduSectionMatch && !hasUniCue) continue;

      if (/本科|学士/.test(windowText) && span >= 3 && span <= 5) {
        eduCandidates.push({ priority: 1, birthYear: sy - 18 });
      } else if (/大专|专科|高职/.test(windowText) && span >= 2 && span <= 4) {
        eduCandidates.push({ priority: 2, birthYear: sy - 18 });
      } else if (/硕士|研究生|MBA/i.test(windowText) && span >= 1 && span <= 4) {
        eduCandidates.push({ priority: 3, birthYear: ey - 25 });
      } else if (/博士|Ph\.?D/i.test(windowText) && span >= 2 && span <= 6) {
        eduCandidates.push({ priority: 4, birthYear: ey - 28 });
      } else if (eduSectionMatch && (span === 4 || span === 3) && /大学|学院/.test(windowText)) {
        eduCandidates.push({ priority: 5, birthYear: sy - 18 });
      }
    }
    if (eduCandidates.length) {
      eduCandidates.sort((a, b) => a.priority - b.priority || a.birthYear - b.birthYear);
      const best = eduCandidates[0]!;
      const est = nowYear - best.birthYear;
      if (est >= 18 && est <= 65) return est;
    }
  }

  // 8. 兜底推算：若外部或已提取的「最高学历 + 工作年限」可用，按常规毕业年龄 + 工龄计算
  if (profileHint) {
    return estimateAgeFromProfile(profileHint);
  }
  return null;
}

export function clampScore(n: unknown, fallback = 60): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function scoreToLevel(score: number): "优" | "良" | "中" | "弱" {
  if (score >= 85) return "优";
  if (score >= 70) return "良";
  if (score >= 55) return "中";
  return "弱";
}

export function scoreToGrade(score: number): "S" | "A" | "B" | "C" {
  if (score >= 85) return "S";
  if (score >= 75) return "A";
  if (score >= 60) return "B";
  return "C";
}

export function scoreToMatchLevel(score: number): "高度匹配" | "较匹配" | "一般匹配" | "暂不匹配" {
  if (score >= 84) return "高度匹配";
  if (score >= 72) return "较匹配";
  if (score >= 58) return "一般匹配";
  return "暂不匹配";
}

export function computeResumeOverallScore(dimensions: { weight: number; score: number }[]): number {
  const totalWeight = dimensions.reduce((sum, d) => sum + d.weight, 0) || 100;
  const weighted = dimensions.reduce((sum, d) => sum + clampScore(d.score) * d.weight, 0) / totalWeight;
  return clampScore(weighted);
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
const SCHOOL_BLACKLIST = /^(?:大学|学院|学校|院校|高校|本科|研究生|硕士|博士|商学院|管理学院|信息学院|计算机学院|经济学院|文学院|理学院)$/;

/** 从简历正文中规则提取毕业院校 */
export function extractSchoolFromText(text: string): string {
  const cleanText = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!cleanText.trim()) return "";

  // 1. 显式标签：毕业院校 / 就读学校 / 学校
  const labeled = /(?:毕业院校|毕业学校|就读院校|就读学校|院校名称|学校名称|院校|学校)\s*[：:\t ]+([^\n\r|｜/／,，;；]{2,42})/.exec(cleanText);
  if (labeled?.[1]) {
    const seg = labeled[1]
      .trim()
      .split(/\s*(?:专业|学历|学位|时间|GPA|成绩|排名|本科|硕士|博士|大专)\b/)[0]
      ?.trim() ?? "";
    const normalized = normalizeSchool(seg);
    if (normalized && !SCHOOL_BLACKLIST.test(normalized)) return normalized;
  }

  // 2. 教育背景段落优先匹配中文院校全称（先非贪婪匹配「XX大学」避免吞入二级学院名，再匹配独立「XX学院/专科学校」）
  const eduSectionMatch = /(?:教育背景|教育经历|学习经历|学历背景|EDUCATION)([\s\S]{0,600})/i.exec(cleanText);
  const searchScopes = eduSectionMatch?.[1] ? [eduSectionMatch[1], cleanText] : [cleanText];
  const cnUnivRe = /([\u4e00-\u9fa5]{2,14}?大学)/g;
  const cnCollegeRe = /([\u4e00-\u9fa5]{2,14}?(?:职业技术学院|专科学校|学院))/g;
  const enSchoolRe = /\b((?:University of [A-Z][A-Za-z .&-]{2,36})|(?:[A-Z][A-Za-z&-]+(?:\s+[A-Z][A-Za-z&-]+){0,4}\s+(?:University|Institute of Technology|College)))\b/g;

  for (const scope of searchScopes) {
    for (const re of [cnUnivRe, cnCollegeRe]) {
      for (const m of scope.matchAll(re)) {
        const cand = normalizeSchool(m[1] ?? "");
        if (cand && cand.length >= 4 && !SCHOOL_BLACKLIST.test(cand) && !/(?:有限公司|有限责任公司|股份公司|集团|公司)/.test(cand)) {
          return cand;
        }
      }
    }
    for (const m of scope.matchAll(enSchoolRe)) {
      const cand = normalizeSchool(m[1] ?? "");
      if (cand && cand.length >= 5) return cand;
    }
  }
  return "";
}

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
      .split(/\s*(?:性别|年龄|电话|手机|邮箱|学历|院校|学校|民族|籍贯|求职|意向|出生|Tel|Phone|Email)\b/i)[0]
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

  // 3. 学历（严格匹配，避免未写学历时把整段简历开头误当成学历）
  const education = normalizeEducation(cleanText, true);

  // 4. 毕业院校
  const school = extractSchoolFromText(cleanText);

  // 5. 工作/经验年限
  let workYears = "";
  const labeledYears = /(?:工作年限|工作经验|经验年限|从业年限|工龄)\s*[：:\t ]*([^\n\r|｜,，;；]{1,18})/.exec(cleanText);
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

  // 6. 年龄（显式年龄 → 出生年月/身份证 → 教育起止年份推算 → 学历+经验年限推算）
  const normalizedYears = normalizeWorkYears(workYears);
  const age = extractAgeFromText(cleanText, new Date(nowYear, new Date().getMonth(), new Date().getDate()), {
    education,
    workYears: normalizedYears,
  });

  return {
    name: normalizeCandidateName(name).slice(0, 40),
    phone: isValidCnPhone(phone) ? normalizePhone(phone) : "",
    education,
    school,
    work_years: normalizedYears,
    age,
  };
}

/** 基于简历正文与 5 字段生成的确定性多维分析与打分（用于 mock / 兜底 / AI 部分字段缺失补全） */
export function buildHeuristicResumeAnalysis(
  text: string,
  fields: ParsedResumeFields,
  jobContext?: ResumeJobContext,
  meta?: { method?: "ai" | "heuristic"; model?: string; token_name?: string; failover_used?: boolean },
): ResumeAnalysisReport {
  const cleanText = String(text ?? "").trim();
  const lower = cleanText.toLowerCase();
  const jobTitle = jobContext?.title || "目标招聘岗位";
  const jobId = jobContext?.id || "geo-ops";

  // 提取技能关键词命中
  const skillLexicon: { label: string; re: RegExp; category: "role" | "ai" | "exp" }[] = [
    { label: "GEO / AI搜索", re: /\bgeo\b|生成式引擎|ai\s*搜索|大模型优化/i, category: "role" },
    { label: "SEO / 搜索增长", re: /\bseo\b|搜索引擎|自然流量|关键词优化|sem/i, category: "role" },
    { label: "新媒体与内容运营", re: /内容运营|内容策划|选题|公众号|小红书|知乎|短视频|自媒体|抖音|视频号|b站|百家号/i, category: "role" },
    { label: "KOL / 达人矩阵", re: /\bkol\b|\bkoc\b|达人|种草|媒介投放|账号孵化|矩阵号/i, category: "role" },
    { label: "增长与转化", re: /增长|获客|转化率|漏斗|投放|留存|私域|线索|询盘|roi/i, category: "role" },
    { label: "项目管理与交付", re: /项目管理|客户交付|跨部门|统筹|sop|复盘|项目负责|客户运营/i, category: "exp" },
    { label: "AI 工具实战", re: /chatgpt|claude|deepseek|cursor|codex|coze|dify|prompt|提示词|agent|工作流|aigc|llm/i, category: "ai" },
    { label: "数据分析", re: /数据分析|sql|python|excel|bi|看板|埋点|a\/b\s*测试|指标体系/i, category: "ai" },
    { label: "自动化与产品", re: /自动化|脚本|爬虫|api|n8n|飞书多维表格|产品经理|原型/i, category: "ai" },
    { label: "B2B / 品牌营销", re: /b2b|品牌营销|市场推广|活动策划|公关|白皮书|行业报告/i, category: "role" },
  ];

  const matchedSkills = skillLexicon.filter((item) => item.re.test(cleanText));
  const roleHits = matchedSkills.filter((s) => s.category === "role");
  const aiHits = matchedSkills.filter((s) => s.category === "ai");

  // 量化指标命中（百分比、倍数、万/亿级流量或营收）
  const metricMatches = cleanText.match(/(?:\d+(?:\.\d+)?\s*(?:%|倍|万|亿|\+)|提升\s*\d+|增长\s*\d+|降低\s*\d+)/g) ?? [];
  const uniqueMetricCount = new Set(metricMatches).size;

  // 工作年限数值估算
  const yearNumMatch = /(\d{1,2})/.exec(fields.work_years || "");
  const yearNum = yearNumMatch ? Number(yearNumMatch[1]) : /应届/.test(fields.work_years || "") ? 0 : -1;

  // 规则兜底采用保守初估尺度：单维封顶 75、总分封顶 72，防止纯关键词正则虚高至 85-94 分
  const capHeuristic = (n: number) => Math.min(75, clampScore(n));

  // 1. 岗位匹配度 (30%)
  const jobExtraHits = jobContext?.title
    ? jobContext.title
        .split(/[\s/·\-()（）]+/)
        .filter((w) => w.length >= 2 && lower.includes(w.toLowerCase())).length
    : 0;
  const roleScore = capHeuristic(
    (cleanText.length < 40 ? 36 : 42) + Math.min(22, roleHits.length * 6) + Math.min(8, jobExtraHits * 4) + (yearNum >= 2 ? 4 : 0),
  );

  // 2. 项目与实战深度 (25%)
  const hasProjectSec = /项目经历|核心项目|代表案例|主要业绩|工作成果/.test(cleanText);
  const expScore = capHeuristic(
    (cleanText.length < 40 ? 35 : 40) +
      Math.min(18, uniqueMetricCount * 4) +
      (hasProjectSec ? 8 : 0) +
      (yearNum >= 3 ? 8 : yearNum >= 1 ? 4 : 0),
  );

  // 3. AI 与数据工具素养 (20%)
  const aiScore = capHeuristic(
    (cleanText.length < 40 ? 34 : 38) + Math.min(28, aiHits.length * 10) + (/\b(?:python|sql|api|agent|prompt|claude|deepseek|coze|dify)\b/i.test(cleanText) ? 6 : 0),
  );

  // 4. 教育背景与成长潜力 (15%)
  const eduBase =
    fields.education === "博士"
      ? 72
      : fields.education === "硕士"
        ? 68
        : fields.education === "本科"
          ? 62
          : fields.education === "大专"
            ? 52
            : 46;
  const eliteSchoolBonus = /(?:985|211|双一流|清华|北大|北京大学|复旦|交大|浙大|浙江大学|南大|南京大学|中科大|人大|北邮|北京邮电大学|同济|武大|武汉大学|华中科技|中山大学|哈工大|北航|南开|厦大|川大|电子科技|上海财经|中央财经|中国传媒)/.test(
    `${fields.school} ${cleanText}`,
  )
    ? 8
    : fields.school
      ? 3
      : 0;
  const eduScore = capHeuristic(eduBase + eliteSchoolBonus);

  // 5. 简历完整度与表达 (10%)
  const filledCoreCount = [
    fields.name && fields.name !== "未命名候选人",
    fields.phone,
    fields.education,
    fields.school,
    fields.work_years,
    fields.age != null,
  ].filter(Boolean).length;
  const qualityScore = capHeuristic(
    30 + filledCoreCount * 5 + (cleanText.length >= 400 ? 10 : cleanText.length >= 120 ? 5 : 0) + (uniqueMetricCount >= 2 ? 6 : 0),
  );

  const dims: ResumeDimensionScore[] = [
    {
      key: "role_match",
      label: "岗位匹配度",
      weight: 30,
      score: roleScore,
      level: scoreToLevel(roleScore),
      evidence: roleHits.length ? [`简历命中岗位相关领域：${roleHits.map((r) => r.label).join("、")}`] : ["简历中目标岗位直接相关关键词较少"],
      reason:
        roleHits.length >= 2
          ? `与「${jobTitle}」在核心业务领域与过往经历上存在多项直接重合。`
          : `与「${jobTitle}」的显性经历匹配度偏一般，建议结合初面进一步核实迁移能力。`,
    },
    {
      key: "experience_depth",
      label: "项目与实战深度",
      weight: 25,
      score: expScore,
      level: scoreToLevel(expScore),
      evidence:
        uniqueMetricCount > 0
          ? [`简历包含 ${uniqueMetricCount} 处量化指标/成果数据（如 ${metricMatches.slice(0, 3).join("、")}）`]
          : ["简历缺少明确的业务量化结果数据"],
      reason:
        uniqueMetricCount >= 2
          ? "过往项目呈现一定的数据结果意识，具备业务闭环推进基础。"
          : "项目描述偏定性或篇幅有限，建议面试时重点追问具体负责环节与结果数据。",
    },
    {
      key: "ai_digital_literacy",
      label: "AI 与数据工具素养",
      weight: 20,
      score: aiScore,
      level: scoreToLevel(aiScore),
      evidence: aiHits.length ? [`体现以下工具/方法关键词：${aiHits.map((a) => a.label).join("、")}`] : ["未在简历正文看到明确的 AI 工具或数据分析实践描述"],
      reason:
        aiHits.length >= 2
          ? "已展现较强的 AI 工具与数字化提效意识，贴合团队 AI 原生工作方式。"
          : "AI 工作流与数据工具应用深度尚未在简历充分体现，建议通过 AI 初面实测验证。",
    },
    {
      key: "education_potential",
      label: "教育背景与成长潜力",
      weight: 15,
      score: eduScore,
      level: scoreToLevel(eduScore),
      evidence: [
        [fields.school, fields.education, fields.work_years].filter(Boolean).join(" · ") || "教育与履历信息待补充",
      ],
      reason: fields.school
        ? `院校与学历背景清晰（${fields.school}${fields.education ? ` · ${fields.education}` : ""}），具备良好的学习与成长基础。`
        : "简历中未完整提取到毕业院校信息，可结合原件或初面表现综合判断。",
    },
    {
      key: "resume_quality",
      label: "简历完整度与表达",
      weight: 10,
      score: qualityScore,
      level: scoreToLevel(qualityScore),
      evidence: [`6 项核心档案识别完整度 ${filledCoreCount}/6，正文长度 ${cleanText.length} 字`],
      reason:
        filledCoreCount >= 4 && cleanText.length >= 200
          ? "基础档案完整、履历结构清晰，便于快速评估。"
          : "部分关键信息或正文内容缺失（可能为扫描件/图片简历），建议核对原件。",
    },
  ];

  const overall = Math.min(72, computeResumeOverallScore(dims));
  const grade = scoreToGrade(overall);
  const matchLevel = scoreToMatchLevel(overall);

  const highlights: string[] = [];
  if (roleHits.length) highlights.push(`具备 ${roleHits.slice(0, 3).map((r) => r.label).join("、")} 等目标岗位相关经验`);
  if (uniqueMetricCount >= 2) highlights.push(`简历包含多处量化业务结果（如 ${metricMatches.slice(0, 3).join("、")}），具备结果导向意识`);
  if (aiHits.length) highlights.push(`体现 ${aiHits.slice(0, 2).map((a) => a.label).join("、")} 能力，契合数字化与 AI 工作流`);
  if (fields.school || fields.education) {
    highlights.push(`教育背景：${[fields.school, fields.education, fields.work_years].filter(Boolean).join(" · ")}`);
  }
  if (!highlights.length) highlights.push("已完成简历归档与基础信息提取，可进一步通过 AI 初面评估综合实战力");

  const risks: string[] = [];
  if (!aiHits.length) risks.push("简历未体现具体 AI 工具或自动化工作流实战案例，需重点验证 AI 应用深度");
  if (uniqueMetricCount === 0) risks.push("过往经历缺少可核验的量化业务指标，需面试追问实际产出贡献");
  if (!fields.phone) risks.push("未提取到 11 位手机号，需人工核对补充后方可凭手机号领码面试");
  if (!fields.school) risks.push("未识别到明确的毕业院校信息，建议查看原件确认教育背景");
  if (cleanText.length < 40) risks.push("文件可提取正文偏少（可能为图片/扫描版 PDF），建议配置支持视觉识别的 AI 模型重新分析");

  const suggestedQuestions = [
    `结合「${jobTitle}」核心职责，请挑选简历中最具代表性的一个项目，讲清楚你的个人主导动作与最终量化结果。`,
    "日常工作中最常使用哪些 AI 工具或数据分析手段来提升效率？能否举一个可复用的工作流案例？",
    "如果入职后需要在 30 天内从 0 到 1 推进一个陌生业务方向，你会如何拆解目标与验证假设？",
  ];

  const skillTags = matchedSkills.map((s) => s.label).slice(0, 6);
  if (!skillTags.length && fields.education) skillTags.push(fields.education);

  const summary =
    cleanText.length < 40
      ? `已完成简历归档并提取核心档案（${[fields.name, fields.school, fields.education, fields.work_years].filter(Boolean).join(" / ")}），因文件正文较少当前由规则引擎生成基础评估（${overall}分·${matchLevel}），建议查阅原件或使用视觉模型复评。`
      : `候选人${fields.name && fields.name !== "未命名候选人" ? `「${fields.name}」` : ""}${fields.work_years ? `具备 ${fields.work_years} 经验` : ""}${fields.school ? `，毕业于${fields.school}` : ""}${fields.education ? `（${fields.education}）` : ""}。结合「${jobTitle}」要求综合评定 ${overall} 分（${matchLevel}），${roleHits.length ? `在${roleHits.slice(0, 2).map((r) => r.label).join("、")}方向匹配度较好` : "建议结合 AI 初面深入考察业务与 AI 实战深度"}。`;

  return {
    overall_score: overall,
    grade,
    match_level: matchLevel,
    summary,
    dimensions: dims,
    highlights: highlights.slice(0, 4),
    risks: risks.slice(0, 3),
    suggested_questions: suggestedQuestions,
    skill_tags: skillTags,
    career_highlights: [],
    ...(cleanText ? { raw_excerpt: cleanText.slice(0, 2200) } : {}),
    job_id: jobId,
    job_title: jobTitle,
    method: meta?.method ?? "heuristic",
    model: meta?.model ?? "heuristic",
    ...(meta?.token_name ? { token_name: meta.token_name } : {}),
    ...(meta?.failover_used !== undefined ? { failover_used: meta.failover_used } : {}),
    analyzed_at: new Date().toISOString(),
  };
}

function normalizeAiAnalysis(
  aiAnalysis: z.infer<typeof AiAnalysisSchema>,
  heuristic: ResumeAnalysisReport,
  meta: { model: string; token_name?: string; failover_used?: boolean },
): ResumeAnalysisReport {
  if (!aiAnalysis) {
    return { ...heuristic, method: "ai", model: meta.model, ...(meta.token_name ? { token_name: meta.token_name } : {}), failover_used: meta.failover_used };
  }

  // 把数组或对象格式的维度统一映射成 Map
  const rawDimMap = new Map<string, z.infer<typeof AiDimensionItemSchema>>();
  if (Array.isArray(aiAnalysis.dimensions)) {
    for (const item of aiAnalysis.dimensions) {
      if (item?.key) rawDimMap.set(item.key.trim(), item);
    }
  } else if (aiAnalysis.dimensions && typeof aiAnalysis.dimensions === "object") {
    for (const [k, v] of Object.entries(aiAnalysis.dimensions)) {
      if (v) rawDimMap.set(k.trim(), v);
    }
  }

  const dimensions: ResumeDimensionScore[] = RESUME_DIMENSION_DEFS.map((def) => {
    const hDim = heuristic.dimensions.find((d) => d.key === def.key)!;
    const raw = rawDimMap.get(def.key);
    const score = raw?.score != null && Number.isFinite(Number(raw.score)) ? clampScore(raw.score) : hDim.score;
    const evidence = (raw?.evidence ?? [])
      .map((s) => String(s ?? "").trim())
      .filter(Boolean)
      .slice(0, 3);
    const reason = String(raw?.reason ?? "").trim() || hDim.reason;
    return {
      key: def.key,
      label: def.label,
      weight: def.weight,
      score,
      level: scoreToLevel(score),
      evidence: evidence.length ? evidence : hDim.evidence,
      reason: reason.slice(0, 200),
    };
  });

  const overall = computeResumeOverallScore(dimensions);
  const cleanStrList = (arr: string[] | null | undefined, max: number, fallback: string[]) => {
    const out = (arr ?? [])
      .map((s) => String(s ?? "").trim())
      .filter(Boolean)
      .slice(0, max);
    return out.length ? out : fallback;
  };

  const careerHighlights: ResumeCareerHighlight[] = (aiAnalysis.career_highlights ?? [])
    .map((item) => ({
      period: String(item.period ?? "").trim().slice(0, 40),
      org: String(item.org ?? "").trim().slice(0, 60),
      role: String(item.role ?? "").trim().slice(0, 50),
      impact: String(item.impact ?? "").trim().slice(0, 180),
    }))
    .filter((x) => x.org || x.role || x.impact)
    .slice(0, 4);

  const resumeFacts = (aiAnalysis.resume_facts ?? [])
    .map((s) => String(s ?? "").trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 12);

  return {
    overall_score: overall,
    grade: scoreToGrade(overall),
    match_level: scoreToMatchLevel(overall),
    summary: String(aiAnalysis.summary ?? "").trim().slice(0, 300) || heuristic.summary,
    dimensions,
    highlights: cleanStrList(aiAnalysis.highlights, 5, heuristic.highlights),
    risks: cleanStrList(aiAnalysis.risks, 4, heuristic.risks),
    suggested_questions: cleanStrList(aiAnalysis.suggested_questions, 4, heuristic.suggested_questions),
    skill_tags: cleanStrList(aiAnalysis.skill_tags, 8, heuristic.skill_tags),
    career_highlights: careerHighlights,
    ...(resumeFacts.length ? { resume_facts: resumeFacts } : {}),
    ...(heuristic.raw_excerpt ? { raw_excerpt: heuristic.raw_excerpt } : {}),
    job_id: heuristic.job_id,
    job_title: heuristic.job_title,
    method: "ai",
    model: meta.model,
    ...(meta.token_name ? { token_name: meta.token_name } : {}),
    ...(meta.failover_used !== undefined ? { failover_used: meta.failover_used } : {}),
    analyzed_at: new Date().toISOString(),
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
  const aiSchool = normalizeSchool(ai.school ?? "");
  const aiYears = normalizeWorkYears(ai.work_years ?? "");
  const aiAge = normalizeAge(ai.age);

  return {
    name: aiName || heuristic.name || guessNameFromFilename(filename) || "未命名候选人",
    phone: aiPhone || heuristic.phone || "",
    education: aiEdu || heuristic.education || "",
    school: aiSchool || heuristic.school || "",
    work_years: aiYears || heuristic.work_years || "",
    age: aiAge ?? heuristic.age ?? null,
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

function buildUserPromptForResume(filename: string, snippet: string, jobContext?: ResumeJobContext): string {
  const lines = [`当前年份：${new Date().getFullYear()}年`, `简历文件名：${filename}`];
  if (jobContext?.title) {
    lines.push(`目标招聘岗位：${jobContext.title}`);
    if (jobContext.summary) lines.push(`岗位简介：${jobContext.summary.slice(0, 1000)}`);
    if (jobContext.requirements) lines.push(`核心任职要求：${jobContext.requirements.slice(0, 2000)}`);
    else if (jobContext.jd_markdown) lines.push(`岗位说明摘要：${jobContext.jd_markdown.slice(0, 3000)}`);
  }
  if (snippet) {
    lines.push("", "简历正文：", snippet);
  } else {
    lines.push("", "请直接从上述附件内容中提取姓名、手机号、学历、毕业院校、经验年限，并完成目标岗位的 5 维度简历分析与打分。");
  }
  return lines.join("\n");
}

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** 判断 AI 简历解析失败是否属于临时性/可重试故障（401/402/403 鉴权与余额错误不重试） */
export function isRetryableResumeAiError(reason: string, httpStatus?: number): boolean {
  if (httpStatus === 401 || httpStatus === 402 || httpStatus === 403) return false;
  if (/HTTP (?:401|402|403)\b|API Key 无效|余额不足|无权访问|invalid_api_key|authentication_error/i.test(reason)) {
    return false;
  }
  return true;
}

export class ConfiguredResumeParser implements ResumeParser {
  constructor(
    private readonly config: Config,
    private readonly fetchFn: FetchFn = fetch,
    private readonly db?: Db,
    private readonly timeoutMs: number = RESUME_DEFAULT_TIMEOUT_MS,
  ) {}

  async parse(input: ResumeParseInput): Promise<ResumeParseResult> {
    const isImage = IMAGE_MIMES.has(input.mimeType);
    const extracted = isImage ? "" : await extractResumeText(input);
    const heuristic = extractFieldsHeuristically(extracted, input.filename);
    const snippet = extracted.slice(0, RESUME_MAX_CONTEXT_CHARS);
    const userPrompt = buildUserPromptForResume(input.filename, snippet, input.jobContext);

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

      const outcome = await runJsonWithFailover(this.db, this.config, {
        scene: "resume_parse",
        targetRef: input.filename,
        fetchFn: this.fetchFn,
        input: {
          systemPrompt: RESUME_SYSTEM_PROMPT,
          userPrompt,
          maxTokens: RESUME_MAX_OUTPUT_TOKENS,
          hasText: snippet.length > 0,
          media,
          validate: (content) => {
            parsedFromRouter = parseJsonObjectFromLlm(content);
          },
        },
      });

      if (outcome.ok) {
        const aiOut = parsedFromRouter ?? parseJsonObjectFromLlm(outcome.content);
        const fields = mergeParsedFields(aiOut, heuristic, input.filename);
        const hAnalysis = buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, {
          method: "ai",
          model: outcome.model,
          token_name: outcome.tokenName,
          failover_used: outcome.failoverUsed,
        });
        const analysis = normalizeAiAnalysis(aiOut.analysis, hAnalysis, {
          model: outcome.model,
          token_name: outcome.tokenName,
          failover_used: outcome.failoverUsed,
        });
        return {
          fields,
          analysis,
          status: "parsed",
          method: "ai",
          model: outcome.model,
          token_name: outcome.tokenName,
          failover_used: outcome.failoverUsed,
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, media ? Math.max(1, extracted.length) : extracted.length, isImage),
        };
      }

      // 若后台已配置模型且全部失败，且管理员关闭了环境变量回退，则直接规则兜底并回报失败原因（仅临时性故障标记可异步重试）
      if (outcome.reason === "all_failed" && !outcome.routing.env_fallback_enabled) {
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        const retryable = outcome.retryable !== false && isRetryableResumeAiError(outcome.errorMessage);
        return {
          fields,
          analysis: buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "heuristic", model: "heuristic" }),
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, isImage, outcome.errorMessage),
          ai_error: outcome.errorMessage,
          ai_retryable: retryable,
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
        analysis: buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "heuristic", model: "mock" }),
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
          analysis: buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "heuristic", model: "heuristic" }),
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
            max_tokens: RESUME_MAX_OUTPUT_TOKENS,
            messages: [
              { role: "system", content: RESUME_SYSTEM_PROMPT },
              { role: "user", content: userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const rawText = await res.text();
        if (!res.ok) {
          let detail = "";
          try {
            const errJson = JSON.parse(rawText) as { error?: { message?: string } };
            detail = errJson.error?.message ? `：${errJson.error.message.slice(0, 140)}` : "";
          } catch {
            /* ignore non-JSON error body */
          }
          throw Object.assign(new Error(`HTTP ${res.status}${detail}`), { httpStatus: res.status });
        }
        const json = JSON.parse(rawText) as {
          model?: string;
          choices?: { finish_reason?: string; message?: { content?: string | null } }[];
        };
        const choice = json.choices?.[0];
        if (choice?.finish_reason === "length") {
          throw new Error("模型输出被截断（max_tokens）");
        }
        const content = choice?.message?.content?.trim();
        if (!content) throw new Error("模型返回为空");
        const aiOut = parseJsonObjectFromLlm(content);
        const fields = mergeParsedFields(aiOut, heuristic, input.filename);
        const model = json.model ?? this.config.DEEPSEEK_MODEL;
        const hAnalysis = buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "ai", model });
        return {
          fields,
          analysis: normalizeAiAnalysis(aiOut.analysis, hAnalysis, { model }),
          status: "parsed",
          method: "ai",
          model,
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, false),
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        const httpStatus = typeof (err as { httpStatus?: unknown })?.httpStatus === "number" ? (err as { httpStatus: number }).httpStatus : undefined;
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        return {
          fields,
          analysis: buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "heuristic", model: "heuristic" }),
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, isImage, reason),
          ai_error: reason,
          ai_retryable: isRetryableResumeAiError(reason, httpStatus),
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
        userContent.push({ type: "text", text: userPrompt });

        const response = await client.messages.create({
          model: this.config.SCORING_MODEL,
          max_tokens: RESUME_MAX_OUTPUT_TOKENS,
          system: RESUME_SYSTEM_PROMPT,
          messages: [{ role: "user", content: userContent }],
        });
        const text = response.content
          .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
          .map((b) => b.text)
          .join("");
        const aiOut = parseJsonObjectFromLlm(text);
        const fields = mergeParsedFields(aiOut, heuristic, input.filename);
        const hAnalysis = buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, {
          method: "ai",
          model: response.model,
        });
        return {
          fields,
          analysis: normalizeAiAnalysis(aiOut.analysis, hAnalysis, { model: response.model }),
          status: "parsed",
          method: "ai",
          model: response.model,
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, isImage ? 1 : extracted.length, isImage),
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        const httpStatus = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : undefined;
        const fields: ParsedResumeFields = {
          ...heuristic,
          name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
        };
        return {
          fields,
          analysis: buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "heuristic", model: "heuristic" }),
          status: "fallback",
          method: "heuristic",
          model: "heuristic",
          extracted_text_length: extracted.length,
          warnings: buildWarnings(fields, extracted.length, isImage, reason),
          ai_error: reason,
          ai_retryable: isRetryableResumeAiError(reason, httpStatus),
        };
      }
    }

    const fields: ParsedResumeFields = {
      ...heuristic,
      name: heuristic.name || guessNameFromFilename(input.filename) || "未命名候选人",
    };
    return {
      fields,
      analysis: buildHeuristicResumeAnalysis(extracted, fields, input.jobContext, { method: "heuristic", model: "heuristic" }),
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
