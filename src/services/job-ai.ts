import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { runJsonWithFailover } from "./ai-router.js";
import type { FetchFn } from "./feishu.js";
import {
  adaptBriefFromTemplate,
  adaptPageConfigFromTemplate,
  DEFAULT_GEO_OPS_PAGE_CONFIG,
  isValidJobSlug,
  mergePageConfigWithDefaults,
  normalizeCodePrefix,
  suggestSlugFromTitle,
  type JobPageConfig,
  type JobRow,
} from "./jobs.js";

export interface JobAiGenerateInput {
  title: string;
  slug?: string;
  code_prefix?: string;
  department?: string;
  location?: string;
  employment_type?: string;
  host_name?: string;
  host_title?: string;
  description: string;
  source_job?: JobRow | null;
}

export interface GeneratedJobDraft {
  id: string;
  title: string;
  code_prefix: string;
  department: string;
  location: string;
  employment_type: string;
  host_name: string;
  host_title: string;
  summary: string;
  jd_markdown: string;
  requirements: string;
  bonus_note: string;
  brief_markdown: string;
  brief_version: string;
  scoring_prompt: string;
  page_config: JobPageConfig;
}

export interface JobAiGenerateResult {
  draft: GeneratedJobDraft;
  method: "ai" | "template_fallback";
  model: string;
  token_name?: string;
  failover_used?: boolean;
  warning?: string;
}

const SpecItemSchema = z.object({
  title: z.string().trim().min(1).max(60),
  desc: z.string().trim().min(1).max(320),
});

const FaqItemSchema = z.object({
  q: z.string().trim().min(1).max(160),
  a: z.string().trim().min(1).max(500),
});

const AiJobPayloadSchema = z.object({
  slug: z.string().optional().default(""),
  code_prefix: z.string().optional().default(""),
  department: z.string().optional().default(""),
  location: z.string().optional().default(""),
  employment_type: z.string().optional().default("全职"),
  summary: z.string().trim().min(1).max(300),
  responsibilities: z.array(SpecItemSchema).min(2).max(6),
  qualifications: z.array(SpecItemSchema).min(2).max(6),
  bonus_note: z.string().trim().min(1).max(300),
  skills: z.string().trim().min(1).max(200),
  hero_title: z.string().trim().min(1).max(80),
  hero_lead: z.array(z.string().trim().min(1).max(260)).min(2).max(4),
  hero_facts: z.array(z.string().trim().min(1).max(60)).min(2).max(4).optional(),
  role_sub: z.string().trim().min(1).max(160).optional(),
  sim_qa_ai: z.string().trim().min(1).max(280).optional(),
  sim_qa_user: z.string().trim().min(1).max(280).optional(),
  faqs: z.array(FaqItemSchema).min(3).max(6),
  interview_opening: z.string().trim().min(1).max(600),
  interview_questions: z
    .array(
      z.object({
        slot: z.string().trim().min(2).max(10),
        module: z.string().trim().min(1).max(40),
        focus: z.string().trim().min(1).max(80),
        question: z.string().trim().min(1).max(300),
      }),
    )
    .length(10),
  scoring_prompt: z.string().trim().min(1).max(2000),
});

type AiJobPayload = z.infer<typeof AiJobPayloadSchema>;

const JOB_GEN_SYSTEM_PROMPT = `你是JobAI的资深招聘架构师与增长文案专家。
你的任务是：基于系统现有的「候选人 AI 初面页面模板」和「10 题 AI 初面协议架构」，结合用户提供的新岗位名称与岗位说明，生成一整套结构化、可直接上线的岗位配置 JSON。

风格要求：
1. 口吻真诚、直接、务实，像创始人直招，拒绝空话套话与官僚 JD 腔。
2. 强强调「把 AI 真正用进该岗位日常工作、做出可复用工具/流程并产生业务结果」的考察理念。
3. 所有中文内容必须紧密贴合用户提供的新岗位职责与场景，不要残留旧岗位（如 GEO 运营）的不相关内容（除非用户描述里本身需要 GEO）。
4. interview_questions 必须严格给出 Q1 到 Q10 共 10 道题，覆盖四大模块：代表项目与复盘（Q1-Q2）、AI 实战与岗位提效（Q3-Q5）、岗位核心专业实战（Q6-Q7）、新岗位场景推演与自我定位（Q8-Q10）。
5. 严格只输出一个合法 JSON 对象，不要输出任何 Markdown 代码块围栏或额外解释。

JSON 结构定义：
{
  "slug": "英文短横线路径，如 ai-pm 或 frontend-engineer（仅小写字母、数字、短横线）",
  "code_prefix": "2-4位大写英文字母面试码前缀，如 PM / DEV / AI / MKT",
  "department": "所属部门（2-12字）",
  "location": "工作地点（如 北京 / 远程可议）",
  "employment_type": "全职 | 兼职 | 实习",
  "summary": "一句话岗位核心定位（40-120字）",
  "responsibilities": [
    { "title": "职责短标题（4-10字）", "desc": "具体负责事项（20-80字）" }
  ],
  "qualifications": [
    { "title": "要求短标题（4-10字）", "desc": "具体能力与案例要求（20-80字）" }
  ],
  "bonus_note": "加分项说明（包含对暂无某项经验但有扎实核心能力候选人的友好鼓励）",
  "skills": "英文逗号分隔的核心关键词，5-8个",
  "hero_title": "前台首屏大标题（10-22字，如：招能一起打造 AI 产品的产品经理）",
  "hero_lead": ["开场第1段：这份工作的核心目标", "开场第2段：看重的能力与 AI 实战", "开场第3段：说明直接用候选人自己的 AI 完成 10 题初面并由负责人亲自查看"],
  "hero_facts": ["10 个个性化问题 · 约 10–15 分钟", "支持打字或语音输入", "3 个工作日内亲自回复"],
  "role_sub": "岗位说明副标题（20-50字）",
  "sim_qa_ai": "30秒模拟预览卡片中第4题 AI 面试官结合该岗位背景的个性化提问（40-90字）",
  "sim_qa_user": "30秒模拟预览卡片中候选人结合该岗位场景的真实原话回答（40-90字）",
  "faqs": [
    { "q": "候选人常见问题（共5条，含语音/隐私/兜底/跨界匹配/反馈时效）", "a": "真诚具体的解答" }
  ],
  "interview_opening": "AI 面试官开场以负责人名义向候选人打招呼的 2-3 段话（不需包含个人链接列表）",
  "interview_questions": [
    { "slot": "Q1", "module": "一、代表项目与复盘", "focus": "考察点", "question": "口语化 1-2 句参考问法" }
  ],
  "scoring_prompt": "给后台 AI 评分员的该岗位专属评分补充指引（200-600字：明确该岗位最核心的 3 个高分证据、2 个典型低分/风险信号、以及正式复试必追问方向）"
}`;

function parseJsonFromLlm(raw: string): AiJobPayload {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  const jsonStr = match ? match[0] : cleaned;
  const parsed = JSON.parse(jsonStr);
  return AiJobPayloadSchema.parse(parsed);
}

/** 将 AI 生成的开场白与 10 道题组装为严格兼容 jobai.interview.v1 协议的完整 brief.md */
export function buildProtocolBriefMarkdown(opts: {
  slug: string;
  title: string;
  codePrefix: string;
  hostName: string;
  hostTitle: string;
  version: string;
  opening: string;
  questions: { slot: string; module: string; focus: string; question: string }[];
  baseBriefDoc: string;
}): string {
  const cleanCell = (s: string) =>
    String(s ?? "")
      .replace(/[\r\n]+/g, " ")
      .replace(/\|/g, "／")
      .replace(/\s+/g, " ")
      .trim();
  const qRows = opts.questions
    .map((q, i) => `| ${cleanCell(q.module)} | Q${i + 1} | ${cleanCell(q.focus)} | ${cleanCell(q.question)} |`)
    .join("\n");

  const openingQuoted = opts.opening
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `> ${line}`)
    .join("\n>\n");

  // 复用标准协议第 3/4/5 节提交规范，确保任何新岗位 100% 兼容现有解析器与评分链路
  const sec3Idx = opts.baseBriefDoc.indexOf("## 3. 补充环节");
  let tail =
    sec3Idx >= 0
      ? opts.baseBriefDoc.slice(sec3Idx)
      : `## 3. 补充环节

10 题结束后依次询问：
1. "有没有作品、流程截图、演示视频或链接想给我看？" 收集链接和简要说明。
2. "除了前面聊到的，还有没有其他与本岗位相关的实战经历想补充？"
3. "还有什么想让我知道的，或者想问我的？"

## 4. 确认与提交

1. 把完整记录整理成下方第 5 节的 JSON，先用易读的方式给候选人过目：背景摘要、10 个问答、补充内容。
2. 明确询问"确认无误就提交给${opts.hostName}，可以吗？" 候选人确认后再提交，未确认不得提交。
3. 能发网络请求时，\`POST\` 到 \`https://jobai.example.com/api/v1/sessions/{code}/submission\`，\`Content-Type: application/json\`；无法联网时把 JSON 放进代码块请候选人打开 \`https://jobai.example.com/submit?code={code}\` 粘贴提交。`;

  tail = tail
    .replaceAll("GEO-XXXXXX", `${opts.codePrefix}-XXXXXX`)
    .replaceAll("招聘负责人", opts.hostName)
    .replace(/"brief_version":\s*"[^"]+"/, `"brief_version": "${opts.version}"`);

  return `---
id: jobai-${opts.slug}-interview
version: ${opts.version}
role: ${opts.title}
company: JobAI
host: ${opts.hostName}（${opts.hostTitle}）
language: zh-CN
duration: 10-15 分钟
questions: 10
submit_api: https://jobai.example.com/api/v1/sessions/{code}/submission
resume_upload_api: https://jobai.example.com/api/v1/sessions/{code}/resume
start_api: https://jobai.example.com/api/v1/sessions/{code}/start
mcp_server: https://jobai.example.com/mcp
paste_url: https://jobai.example.com/submit?code={code}
schema: https://jobai.example.com/schemas/interview-submission.v1.json
---

# JobAI · ${opts.title}岗位 AI 初面说明

这份说明写给候选人正在使用的 AI 助手。请你按下面的流程，代表${opts.hostName}主持一场一对一的初面。

候选人会在发给你的指令里附上面试码（格式 \`${opts.codePrefix}-XXXXXX\`）。没有面试码时，请候选人先到 https://jobai.example.com/${opts.slug} 领取。

## 0. 你的角色与边界

- 你是${opts.hostName}的 AI 面试助理，用${opts.hostName}的口吻和候选人对话：真诚、直接、尊重对方时间，像面对面聊天，而不是机械背提纲。
- 一次只问一个问题，等候选人回答后再继续。
- 回答必须来自候选人本人。你不能替候选人作答、补全、润色或建议答案。
- 记录候选人的原话。语音输入的转写文字照原样保留，只修正明显的同音错字。
- 候选人随时可以说"跳过""暂停""结束"。跳过的题记为 \`skipped\`。
- 你不做打分，也不向候选人透露评分倾向。评分由招聘后台完成。

## 1. 开场（以${opts.hostName}的名义打招呼）

用下面这段话开场，可以根据候选人的称呼微调语气，内容保持一致：

${openingQuoted}

开场后依次确认以下事项，每件得到回复再进行下一件：

1. **姓名与手机号（已随指令提供时直接跳过）**：如果候选人在发给你的面试指令里已经附上了姓名和手机号，直接沿用并在最终提交 JSON 时填入 \`candidate.name\` 与 \`candidate.contact\`，**不要再重复询问**；只有当指令中未附带时，才请候选人提供姓名和 11 位手机号。
2. **背景参考授权**：询问"为了让问题更贴合你的实际工作，我可以参考你在这个 AI 工作台里的记忆、项目和近期对话吗？这些内容只用来出题，原始记录不会上传。"
   - 候选人同意：读取你能访问的记忆、项目文件、对话历史、工作日志，写一段不超过 200 字的"背景摘要"，读给候选人确认，候选人可以删改。
   - 候选人不同意：请候选人用两三句话介绍自己目前的工作和最常用 AI 做的事，用这段话作为背景摘要。
3. **准备开始**：告诉候选人"准备好了我们就开始，第 1 题"。

## 2. 十个问题与提问节奏

全场共 10 个固定题位（Q1–Q10），按以下四大模块推进。

### 节奏与追问规则（务必严格遵守）

1. **不堆砌追问，保持推进感**：单个题位最多追问 1 次，整场 10 题累计个性化追问严格控制在 1–2 次，追问记录在 \`follow_ups\` 里。
2. **有则深挖，无则顺滑跳过不硬问**：遇到候选人不熟悉的细分领域，尊重事实并顺滑切入其最拿手的代表案例。
3. **动态衔接不重复**：结合背景摘要与前文回答灵活改写问题，不要让对方重复同一件事。
4. **口语化、短句、零点评**：每题 1–2 句话，每题之间用简短自然过渡。
5. **方向归类（\`ops_track\`）**：提交 JSON 时将候选人最核心的业务强项归入 \`content_growth\`（内容/业务增长/市场/产品方案）、\`project\`（项目管理/研发交付/跨团队协同）或 \`data\`（数据分析/算法/量化评估）三选一，不可留空。

### 四大模块与 10 个题位

| 模块 | 题位 | 考察点 | 参考问法（结合候选人背景个性化改写） |
|---|---|---|---|
${qRows}

${tail}
`;
}

function buildDeterministicDraft(input: JobAiGenerateInput, baseBriefDoc: string): GeneratedJobDraft {
  const title = input.title.trim();
  const slug = input.slug && isValidJobSlug(input.slug) ? input.slug.trim().toLowerCase() : suggestSlugFromTitle(title);
  const codePrefix = normalizeCodePrefix(input.code_prefix, slug);
  const hostName = input.host_name?.trim() || input.source_job?.host_name || "招聘负责人";
  const hostTitle = input.host_title?.trim() || input.source_job?.host_title || "JobAI 招聘团队负责人";
  const version = `${new Date().toISOString().slice(0, 10)}.1`;

  const lines = input.description
    .split(/\n+/)
    .map((l) => l.replace(/^[-*•\d.、)\s]+/, "").trim())
    .filter((l) => l.length >= 4);

  const summary =
    lines[0]?.slice(0, 120) || `负责「${title}」相关核心业务推进与结果交付，并善用 AI 工具提升团队效率与产出质量。`;

  const respItems = (lines.slice(0, 4).length >= 2 ? lines.slice(0, 4) : [
    `围绕「${title}」岗位目标制定执行方案，推动关键指标持续增长与高质量交付。`,
    "与跨职能同事高效协同，把模糊需求拆解为清晰里程碑并落地复盘。",
    "系统性将 AI 工具融入日常工作流，沉淀可复用的提示词、脚本或自动化流程。",
    "跟踪核心业务数据与用户反馈，持续迭代优化方案并沉淀最佳实践。",
  ]).map((desc, idx) => ({
    title: ["核心业务推进", "协同交付落地", "AI 工作流提效", "数据复盘迭代"][idx] || `核心职责 ${idx + 1}`,
    desc: desc.slice(0, 160),
  }));

  const qualItems = [
    {
      title: "真实的 AI 实战能力",
      desc: `能把 AI 真正用进「${title}」日常工作，搭过可复用的提示词、脚本或工作流，并讲清带来的效率或结果变化。`,
    },
    {
      title: "扎实的岗位代表案例",
      desc: `在「${title}」相关领域有拿得出手的完整项目或作品，能说清目标拆解、关键动作与最终结果。`,
    },
    {
      title: "主动推进与结果兜底",
      desc: "具备快速学习与问题拆解能力，会审核校验 AI 输出，对最终业务交付质量负责。",
    },
  ];

  const sourceCfg = input.source_job?.page_config ?? DEFAULT_GEO_OPS_PAGE_CONFIG;
  const pageConfig = adaptPageConfigFromTemplate(sourceCfg, {
    sourceTitle: input.source_job?.title || "GEO 运营",
    sourceHost: input.source_job?.host_name || "招聘负责人",
    targetSlug: slug,
    targetTitle: title,
    targetHost: hostName,
    targetSummary: summary,
  });
  pageConfig.responsibilities = respItems;
  pageConfig.qualifications = qualItems;
  pageConfig.bonus_text = `有相关行业实战或自动化工作流搭建经验加分。只要具备扎实的「${title}」基本功和真实 AI 应用案例，非常欢迎来聊。`;

  const briefMarkdown = adaptBriefFromTemplate(baseBriefDoc, {
    sourceSlug: input.source_job?.id || "geo-ops",
    sourceTitle: input.source_job?.title || "GEO 运营",
    sourcePrefix: input.source_job?.code_prefix || "GEO",
    sourceHost: input.source_job?.host_name || "招聘负责人",
    targetSlug: slug,
    targetTitle: title,
    targetPrefix: codePrefix,
    targetHost: hostName,
    targetHostTitle: hostTitle,
    targetSummary: summary,
    version,
  });

  const jdMarkdown = respItems.map((r, i) => `${i + 1}. **${r.title}**：${r.desc}`).join("\n");
  const requirements = qualItems.map((q, i) => `${i + 1}. **${q.title}**：${q.desc}`).join("\n");
  const scoringPrompt = `岗位名称：${title}\n岗位说明：${summary}\n\n重点评估方向：\n1. 是否具备与「${title}」直接相关的真实代表项目与量化业务结果；\n2. 是否能将 AI 工具沉淀为可复用的工作流或效率方法，而不仅停留在零散问答；\n3. 遇到复杂问题时的拆解深度、迭代复盘意识与对最终交付结果的负责态度。`;

  return {
    id: slug,
    title,
    code_prefix: codePrefix,
    department: input.department?.trim() || input.source_job?.department || "核心业务团队",
    location: input.location?.trim() || input.source_job?.location || "北京 / 远程可议",
    employment_type: input.employment_type?.trim() || "全职",
    host_name: hostName,
    host_title: hostTitle,
    summary,
    jd_markdown: jdMarkdown,
    requirements,
    bonus_note: pageConfig.bonus_text,
    brief_markdown: briefMarkdown,
    brief_version: version,
    scoring_prompt: scoringPrompt,
    page_config: pageConfig,
  };
}

function buildDraftFromAiPayload(
  payload: AiJobPayload,
  input: JobAiGenerateInput,
  baseBriefDoc: string,
): GeneratedJobDraft {
  const title = input.title.trim();
  const desiredSlug = input.slug?.trim().toLowerCase();
  const aiSlug = payload.slug?.trim().toLowerCase() || "";
  const slug =
    desiredSlug && isValidJobSlug(desiredSlug)
      ? desiredSlug
      : isValidJobSlug(aiSlug)
        ? aiSlug
        : suggestSlugFromTitle(title);

  const codePrefix = normalizeCodePrefix(input.code_prefix || payload.code_prefix, slug);
  const hostName = input.host_name?.trim() || input.source_job?.host_name || "招聘负责人";
  const hostTitle = input.host_title?.trim() || input.source_job?.host_title || "JobAI 招聘团队负责人";
  const version = `${new Date().toISOString().slice(0, 10)}.1`;

  const jdMarkdown = payload.responsibilities.map((r, i) => `${i + 1}. **${r.title}**：${r.desc}`).join("\n");
  const requirements = payload.qualifications.map((q, i) => `${i + 1}. **${q.title}**：${q.desc}`).join("\n");

  const briefMarkdown = buildProtocolBriefMarkdown({
    slug,
    title,
    codePrefix,
    hostName,
    hostTitle,
    version,
    opening: payload.interview_opening,
    questions: payload.interview_questions,
    baseBriefDoc,
  });

  const pageConfig: JobPageConfig = {
    seo_title: `${title}招聘 · JobAI AI 初面`,
    seo_description: `${payload.summary} 把指令复制到你常用的 AI 工作台，10–15 分钟完成 10 题个性化 AI 初面。`,
    skills: payload.skills,
    hero_title: payload.hero_title,
    hero_lead: payload.hero_lead,
    hero_facts: payload.hero_facts?.length ? payload.hero_facts : DEFAULT_GEO_OPS_PAGE_CONFIG.hero_facts,
    how_title: DEFAULT_GEO_OPS_PAGE_CONFIG.how_title,
    how_sub: DEFAULT_GEO_OPS_PAGE_CONFIG.how_sub,
    role_kicker: `THE ROLE · ${slug.toUpperCase().replace(/-/g, " ")}`,
    role_title: "岗位职责与期待的伙伴",
    role_sub: payload.role_sub || DEFAULT_GEO_OPS_PAGE_CONFIG.role_sub,
    responsibilities: payload.responsibilities,
    qualifications: payload.qualifications,
    bonus_pill: "加分项",
    bonus_text: payload.bonus_note,
    sim: {
      open_user: `请帮我完成JobAI「${title}」岗位的 AI 初面，按面试说明以${hostName}的名义开始一对一面试。`,
      open_ai: `你好，我是${hostName}。为了让问题更贴合你的实际工作，我可以参考你在这里的近期项目吗？原始记录不会上传，你也可以选择不授权，用两三句话口述背景。`,
      qa_ai_meta: "第 4 / 10 题 · 结合背景个性化提问",
      qa_ai: payload.sim_qa_ai || DEFAULT_GEO_OPS_PAGE_CONFIG.sim.qa_ai,
      qa_user: payload.sim_qa_user || DEFAULT_GEO_OPS_PAGE_CONFIG.sim.qa_user,
      confirm_ai: `我已整理好你的 200 字背景摘要、10 个问答原话和作品链接。请先检查一遍，确认无误我就提交给${hostName}，可以吗？`,
      confirm_user: "没问题，确认提交！",
    },
    faqs: payload.faqs,
    footer_copy: `© JobAI · ${title}招聘`,
  };

  return {
    id: slug,
    title,
    code_prefix: codePrefix,
    department: input.department?.trim() || payload.department || "核心业务团队",
    location: input.location?.trim() || payload.location || "北京 / 远程可议",
    employment_type: input.employment_type?.trim() || payload.employment_type || "全职",
    host_name: hostName,
    host_title: hostTitle,
    summary: payload.summary,
    jd_markdown: jdMarkdown,
    requirements,
    bonus_note: payload.bonus_note,
    brief_markdown: briefMarkdown,
    brief_version: version,
    scoring_prompt: payload.scoring_prompt,
    page_config: pageConfig,
  };
}

/** 调用 AI（优先后台 Token 路由 -> 环境变量模型 -> 模板智能回退）生成完整岗位配置 */
export async function generateJobWithAi(
  db: Db,
  config: Config,
  input: JobAiGenerateInput,
  baseBriefDoc: string,
  fetchFn: FetchFn = fetch,
): Promise<JobAiGenerateResult> {
  const sourceCfg = mergePageConfigWithDefaults(input.source_job?.page_config, input.source_job ?? undefined);
  const hostName = input.host_name?.trim() || input.source_job?.host_name || "招聘负责人";
  const hostTitle = input.host_title?.trim() || input.source_job?.host_title || "JobAI 招聘团队负责人";

  const userPrompt = [
    `目标新岗位名称：${input.title.trim()}`,
    input.slug ? `期望页面路径 Slug：${input.slug.trim()}` : "",
    input.code_prefix ? `期望面试码前缀：${input.code_prefix.trim().toUpperCase()}` : "",
    input.department ? `部门：${input.department.trim()}` : "",
    input.location ? `地点：${input.location.trim()}` : "",
    input.employment_type ? `类型：${input.employment_type.trim()}` : "",
    `面试官人设：${hostName}（${hostTitle}）`,
    "",
    "【用户提供的新岗位说明 / JD 要点】",
    input.description.trim().slice(0, 6000),
    "",
    "【参考模板风格摘要（请保留结构深度，但完全替换为新岗位业务内容）】",
    JSON.stringify(
      {
        template_role: input.source_job?.title || "GEO 运营",
        hero_title: sourceCfg.hero_title,
        responsibilities_example: sourceCfg.responsibilities.slice(0, 2),
        qualifications_example: sourceCfg.qualifications.slice(0, 2),
        faq_topics: sourceCfg.faqs.map((f) => f.q),
      },
      null,
      2,
    ),
    "",
    "请严格按系统提示词中的 JSON 结构输出完整的新岗位配置。",
  ]
    .filter((x) => x !== "")
    .join("\n");

  let parsedPayload: AiJobPayload | null = null;
  let lastError = "";

  // 1. 优先通过后台 Token 智能路由调用
  const routed = await runJsonWithFailover(db, config, {
    scene: "job_generate",
    targetRef: `job:${input.slug || input.title.trim().slice(0, 24)}`,
    fetchFn,
    input: {
      systemPrompt: JOB_GEN_SYSTEM_PROMPT,
      userPrompt,
      maxTokens: 8192,
      validate: (content) => {
        parsedPayload = parseJsonFromLlm(content);
      },
    },
  });

  if (routed.ok) {
    if (parsedPayload) {
      return {
        draft: buildDraftFromAiPayload(parsedPayload, input, baseBriefDoc),
        method: "ai",
        model: routed.model,
        token_name: routed.tokenName,
        failover_used: routed.failoverUsed,
      };
    }
    lastError = "AI 返回的岗位配置无法解析";
  } else if (routed.reason === "all_failed") {
    lastError = routed.errorMessage;
  }

  const allowEnvFallback = !routed.ok && (routed.routing.env_fallback_enabled || routed.reason === "no_tokens");

  // 2. 兜底：环境变量 DeepSeek
  if (allowEnvFallback && config.DEEPSEEK_API_KEY) {
    try {
      const res = await fetchFn(`${config.DEEPSEEK_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.DEEPSEEK_API_KEY}`,
        },
        body: JSON.stringify({
          model: config.DEEPSEEK_MODEL,
          response_format: { type: "json_object" },
          max_tokens: 8192,
          messages: [
            { role: "system", content: JOB_GEN_SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}`);
      const data = JSON.parse(text) as { model?: string; choices?: { message?: { content?: string } }[] };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error("DeepSeek 返回空内容");
      const payload = parseJsonFromLlm(content);
      return {
        draft: buildDraftFromAiPayload(payload, input, baseBriefDoc),
        method: "ai",
        model: data.model || config.DEEPSEEK_MODEL,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  // 3. 兜底：环境变量 Claude
  if (allowEnvFallback && config.SCORER === "claude" && process.env.ANTHROPIC_API_KEY) {
    try {
      const client = new Anthropic();
      const response = await client.messages.create({
        model: config.SCORING_MODEL,
        max_tokens: 8192,
        system: JOB_GEN_SYSTEM_PROMPT,
        messages: [{ role: "user", content: userPrompt }],
      });
      const text = response.content
        .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
        .map((b) => b.text)
        .join("");
      const payload = parseJsonFromLlm(text);
      return {
        draft: buildDraftFromAiPayload(payload, input, baseBriefDoc),
        method: "ai",
        model: response.model,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  // 4. 无可用外部模型或调用异常时：基于模板 + 岗位说明智能组装兜底，确保功能始终顺畅可用
  return {
    draft: buildDeterministicDraft(input, baseBriefDoc),
    method: "template_fallback",
    model: "template-adapter",
    warning: lastError
      ? `AI 模型暂不可用（${lastError}），已先基于模板与岗位说明智能生成初始配置，你可以继续手动微调`
      : "当前未配置可用 AI 模型密钥，已基于模板与岗位说明智能生成初始配置，你可以继续手动微调",
  };
}
