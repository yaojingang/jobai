import type { JobRubricConfig } from "../contracts/rubric.js";
import type { Db } from "../db/pool.js";
import { ensureOpenModeResumeProtocol, type Brief } from "./brief.js";
import { resolveActiveBrief } from "./releases.js";

export type JobStatus = "active" | "draft" | "archived";
export type JobPageMode = "template" | "custom_html";

export interface JobSpecItem {
  title: string;
  desc: string;
}

export interface JobFaqItem {
  q: string;
  a: string;
}

export interface JobSimDialogue {
  open_user: string;
  open_ai: string;
  qa_ai_meta: string;
  qa_ai: string;
  qa_user: string;
  confirm_ai: string;
  confirm_user: string;
}

export interface JobPageConfig {
  seo_title?: string;
  seo_description?: string;
  skills?: string;
  hero_title?: string;
  hero_lead?: string[];
  hero_facts?: string[];
  how_title?: string;
  how_sub?: string;
  role_kicker?: string;
  role_title?: string;
  role_sub?: string;
  responsibilities?: JobSpecItem[];
  qualifications?: JobSpecItem[];
  bonus_pill?: string;
  bonus_text?: string;
  sim?: Partial<JobSimDialogue>;
  faqs?: JobFaqItem[];
  footer_copy?: string;
}

export interface JobRow {
  id: string;
  title: string;
  code_prefix: string;
  status: JobStatus;
  is_default: boolean;
  department: string;
  location: string;
  employment_type: string;
  summary: string;
  jd_markdown: string;
  requirements: string;
  bonus_note: string;
  sms_short_title?: string;
  host_name: string;
  host_title: string;
  brief_markdown: string;
  brief_version: string;
  scoring_prompt: string;
  rubric_config?: JobRubricConfig | null;
  page_mode: JobPageMode;
  page_config: JobPageConfig;
  custom_page_html: string;
  generated_by_ai: boolean;
  updated_by: string | null;
  updated_at: Date | string;
  created_at: Date | string;
}

export interface JobWithStats extends JobRow {
  candidate_count: number;
  submitted_count: number;
  priority_count: number;
}

export const RESERVED_JOB_SLUGS = new Set([
  "admin",
  "api",
  "assets",
  "submit",
  "privacy",
  "healthz",
  "robots.txt",
  "sitemap.xml",
  "i",
  "schemas",
  "mcp",
  "login",
  "logout",
  "jobs",
  "settings",
  "analytics",
  "candidates",
  "static",
  "public",
  "favicon.ico",
  "result",
  "r",
]);

export const DEFAULT_GEO_OPS_PAGE_CONFIG: Required<Omit<JobPageConfig, "sim">> & { sim: JobSimDialogue } = {
  seo_title: "GEO 运营招聘 · JobAI AI 初面",
  seo_description:
    "招聘团队直招 GEO 运营同事。把指令复制到你常用的 AI 工作台（ChatGPT、Claude、Cursor、Kimi、豆包等），10–15 分钟完成 10 题个性化 AI 初面，3 个工作日内亲自回复。",
  skills: "GEO, AI 工作流, 内容运营, 增长运营, 项目管理, 数据分析, SEO",
  hero_title: "招能一起做 GEO 项目的运营同事",
  hero_lead: [
    "这份工作帮客户提升品牌在 AI 搜索与问答中的可见度，我看重你能把 AI 真正用进日常工作，沉淀成可复用的工具或流程。",
    "初面也交给你常用的 AI：领码后复制指令开始 10 题对话，记录经你确认后提交，我会亲自看。",
  ],
  hero_facts: ["10 题 · 约 10–15 分钟", "支持打字或语音", "3 个工作日内回复"],
  how_title: "四步完成 AI 初面",
  how_sub: "",
  role_kicker: "THE ROLE · GEO OPS",
  role_title: "岗位职责与要求",
  role_sub: "",
  responsibilities: [
    {
      title: "需求与内容规划",
      desc: "梳理客户业务与用户高频提问，制定内容方向与项目计划。",
    },
    {
      title: "交付与协同推进",
      desc: "推进内容生产、发布与交付，协同客户及团队把控进度与质量。",
    },
    {
      title: "AI 可见度复盘",
      desc: "追踪品牌在 AI 回答中的展现与引用，结合数据复盘优化动作。",
    },
    {
      title: "工作流 AI 提效",
      desc: "用 AI 改进内容处理、数据整理与报告输出，减少重复劳动。",
    },
  ],
  qualifications: [
    {
      title: "AI 实战案例",
      desc: "有亲手搭建的可复用 AI 工具或工作流，讲清背景、做法与结果。",
    },
    {
      title: "核心业务强项",
      desc: "内容、增长、用户/渠道运营、项目管理或数据分析任一方向有实战案例。",
    },
    {
      title: "主动推进与兜底",
      desc: "主动拆解问题、推动落地，校验 AI 输出并对交付结果负责。",
    },
  ],
  bonus_pill: "加分项",
  bonus_text: "有 GEO / SEO 或自动化工作流经验；无 GEO 经验但 AI 实战与运营案例扎实同样欢迎。",
  sim: {
    open_user: "请按面试说明，以招聘负责人的名义开始「GEO 运营」AI 初面。",
    open_ai: "你好，我是招聘负责人。我可以参考你在这里的近期项目来出题吗？原始记录绝不上传，也可以不授权，直接口述背景。",
    qa_ai_meta: "第 4 / 10 题",
    qa_ai: "看到你搭过内容数据日报流程，以前手动怎么做？改成 AI 流程后省了多少时间？",
    qa_user: "以前每周一手动导表要 3 小时，后来用提示词加定时脚本汇总，现在 15 分钟复核完发出…",
    confirm_ai: "已整理好 200 字背景摘要、10 个问答和作品链接，请先过目，确认无误后我就提交。",
    confirm_user: "没问题，确认提交！",
  },
  faqs: [
    {
      q: "可以用语音回答吗？中途能暂停吗？",
      a: "可以。支持打字或语音转文字，AI 如实记录原话不代答。中途随时可说“暂停”“跳过”或“结束”，面试码 7 天有效。",
    },
    {
      q: "AI 会把我的历史对话或私人文件传出去吗？",
      a: "不会。历史记录仅在本地用于出题（也可拒绝授权，改用两三句话口述背景），最终只提交你亲自确认过的摘要、问答和补充作品。",
    },
    {
      q: "AI 提示“打不开链接”或“无法自动提交”怎么办？",
      a: "打不开链接时，切换并复制上方「完整离线指令」即可；无法自动提交时，复制 AI 输出的 JSON 到粘贴提交页即可完成。",
    },
    {
      q: "没做过 GEO，只做过内容 / 增长 / 项目管理可以吗？",
      a: "非常欢迎。我们更看重你的 AI 实战能力和一项扎实的运营、增长、项目管理或数据分析基本功，面试会围绕你擅长的方向展开。",
    },
    {
      q: "提交后谁来看？多久有反馈？",
      a: "系统仅做脱敏整理与初评参考，最终由招聘负责人亲自查看并决定。提交后 3 个工作日内通过预留手机号联系你。",
    },
  ],
  footer_copy: "© JobAI · GEO 运营招聘",
};

export const DEFAULT_GEO_OPS_JD = DEFAULT_GEO_OPS_PAGE_CONFIG.responsibilities
  .map((item, i) => `${i + 1}. **${item.title}**：${item.desc}`)
  .join("\n");

export const DEFAULT_GEO_OPS_REQUIREMENTS = DEFAULT_GEO_OPS_PAGE_CONFIG.qualifications
  .map((item, i) => `${i + 1}. **${item.title}**：${item.desc}`)
  .join("\n");

export function isValidJobSlug(slug: string): boolean {
  const s = slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(s)) return false;
  if (s.endsWith("-") || s.includes("--")) return false;
  if (RESERVED_JOB_SLUGS.has(s)) return false;
  return true;
}

export function normalizeCodePrefix(raw?: string, fallbackSlug = "JOB"): string {
  const cleaned = String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 6);
  if (cleaned.length >= 2) return cleaned;
  const fromSlug = fallbackSlug
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 4);
  if (fromSlug.length >= 2) return fromSlug;
  return "JOB";
}

export function suggestSlugFromTitle(title: string): string {
  const map: [RegExp, string][] = [
    [/产品经理|产品/i, "product-manager"],
    [/前端|web|react|vue/i, "frontend-engineer"],
    [/后端|服务端|全栈|node|java|go|python/i, "backend-engineer"],
    [/算法|大模型|ai\s*工程|agent/i, "ai-engineer"],
    [/设计|ui|ux|视觉/i, "product-designer"],
    [/销售|客户成功|bd|商务/i, "sales-bd"],
    [/内容|新媒体|编辑|文案/i, "content-growth"],
    [/市场|品牌|投放|增长|营销/i, "marketing-growth"],
    [/数据|分析/i, "data-analyst"],
    [/项目经理|项目|交付/i, "project-manager"],
    [/运营/i, "operations"],
    [/hr|招聘|人力/i, "hr-recruiter"],
  ];
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  if (ascii.length >= 3 && isValidJobSlug(ascii)) return ascii;
  for (const [re, slug] of map) {
    if (re.test(title)) return slug;
  }
  return `role-${Math.random().toString(36).slice(2, 6)}`;
}

export function mergePageConfigWithDefaults(
  rawConfig: JobPageConfig | null | undefined,
  job?: Pick<JobRow, "id" | "title" | "summary" | "bonus_note" | "host_name">,
): Required<Omit<JobPageConfig, "sim">> & { sim: JobSimDialogue } {
  const cfg = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  const title = job?.title || "GEO 运营";
  const slugUpper = (job?.id || "geo-ops").toUpperCase().replace(/-/g, " ");
  const hostName = job?.host_name || "招聘负责人";
  return {
    seo_title: cfg.seo_title?.trim() || `${title}招聘 · JobAI AI 初面`,
    seo_description:
      cfg.seo_description?.trim() ||
      (job?.summary?.trim()
        ? `${job.summary.trim()} 通过你常用的 AI 工作台 10–15 分钟完成 10 题个性化初面。`
        : DEFAULT_GEO_OPS_PAGE_CONFIG.seo_description),
    skills: cfg.skills?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.skills,
    hero_title: cfg.hero_title?.trim() || (job?.id === "geo-ops" ? DEFAULT_GEO_OPS_PAGE_CONFIG.hero_title : `招能一起并肩作战的${title}`),
    hero_lead:
      Array.isArray(cfg.hero_lead) && cfg.hero_lead.filter((s) => String(s || "").trim()).length > 0
        ? cfg.hero_lead.map((s) => String(s || "").trim()).filter(Boolean)
        : DEFAULT_GEO_OPS_PAGE_CONFIG.hero_lead,
    hero_facts:
      Array.isArray(cfg.hero_facts) && cfg.hero_facts.filter((s) => String(s || "").trim()).length > 0
        ? cfg.hero_facts.map((s) => String(s || "").trim()).filter(Boolean)
        : DEFAULT_GEO_OPS_PAGE_CONFIG.hero_facts,
    how_title: cfg.how_title?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.how_title,
    how_sub: cfg.how_sub?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.how_sub,
    role_kicker: cfg.role_kicker?.trim() || `THE ROLE · ${slugUpper}`,
    role_title: cfg.role_title?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.role_title,
    role_sub: cfg.role_sub?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.role_sub,
    responsibilities:
      Array.isArray(cfg.responsibilities) && cfg.responsibilities.length > 0
        ? cfg.responsibilities.map((r) => ({ title: String(r.title || "").trim(), desc: String(r.desc || "").trim() })).filter((r) => r.title || r.desc)
        : DEFAULT_GEO_OPS_PAGE_CONFIG.responsibilities,
    qualifications:
      Array.isArray(cfg.qualifications) && cfg.qualifications.length > 0
        ? cfg.qualifications.map((r) => ({ title: String(r.title || "").trim(), desc: String(r.desc || "").trim() })).filter((r) => r.title || r.desc)
        : DEFAULT_GEO_OPS_PAGE_CONFIG.qualifications,
    bonus_pill: cfg.bonus_pill?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.bonus_pill,
    bonus_text: cfg.bonus_text?.trim() || job?.bonus_note?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.bonus_text,
    sim: {
      open_user:
        cfg.sim?.open_user?.trim() ||
        `请帮我完成JobAI「${title}」岗位的 AI 初面，按面试说明以${hostName}的名义开始一对一面试。`,
      open_ai:
        cfg.sim?.open_ai?.trim() ||
        `你好，我是${hostName}。为了让问题更贴合你的实际工作，我可以参考你在这里的近期项目吗？原始记录不会上传，你也可以选择不授权，用两三句话口述背景。`,
      qa_ai_meta: cfg.sim?.qa_ai_meta?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.sim.qa_ai_meta,
      qa_ai: cfg.sim?.qa_ai?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.sim.qa_ai,
      qa_user: cfg.sim?.qa_user?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.sim.qa_user,
      confirm_ai:
        cfg.sim?.confirm_ai?.trim() ||
        `我已整理好你的 200 字背景摘要、10 个问答原话和作品链接。请先检查一遍，确认无误我就提交给${hostName}，可以吗？`,
      confirm_user: cfg.sim?.confirm_user?.trim() || DEFAULT_GEO_OPS_PAGE_CONFIG.sim.confirm_user,
    },
    faqs:
      Array.isArray(cfg.faqs) && cfg.faqs.length > 0
        ? cfg.faqs.map((f) => ({ q: String(f.q || "").trim(), a: String(f.a || "").trim() })).filter((f) => f.q && f.a)
        : DEFAULT_GEO_OPS_PAGE_CONFIG.faqs,
    footer_copy: cfg.footer_copy?.trim() || `© JobAI · ${title}招聘`,
  };
}

/** 根据源模板（默认为 geo-ops）克隆生成新岗位初始配置 */
export function adaptBriefFromTemplate(
  templateBriefDoc: string,
  opts: {
    sourceSlug: string;
    sourceTitle: string;
    sourcePrefix: string;
    sourceHost: string;
    targetSlug: string;
    targetTitle: string;
    targetPrefix: string;
    targetHost: string;
    targetHostTitle: string;
    targetSummary?: string;
    version?: string;
  },
): string {
  const version = opts.version || `${new Date().toISOString().slice(0, 10)}.1`;
  const escReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let doc = templateBriefDoc;
  doc = doc.replace(/^id:\s*.+$/m, () => `id: jobai-${opts.targetSlug}-interview`);
  doc = doc.replace(/^version:\s*.+$/m, () => `version: ${version}`);
  doc = doc.replace(/^role:\s*.+$/m, () => `role: ${opts.targetTitle}`);
  doc = doc.replace(/^host:\s*.+$/m, () => `host: ${opts.targetHost}（${opts.targetHostTitle}）`);
  if (opts.sourceSlug && opts.sourceSlug !== opts.targetSlug) {
    doc = doc.replace(new RegExp(`/${escReg(opts.sourceSlug)}(?=[/\\s)"'\\]]|$)`, "g"), () => `/${opts.targetSlug}`);
  }
  doc = doc.replaceAll(`${opts.sourcePrefix}-XXXXXX`, `${opts.targetPrefix}-XXXXXX`);
  if (opts.sourceTitle && opts.sourceTitle !== opts.targetTitle) {
    doc = doc.replaceAll(opts.sourceTitle, opts.targetTitle);
  }
  if (opts.sourceHost && opts.sourceHost !== opts.targetHost) {
    doc = doc.replaceAll(opts.sourceHost, opts.targetHost);
  }
  if (opts.targetSummary?.trim()) {
    doc = doc.replace(
      /我们在做 GEO：[^\n]+/,
      () => `岗位定位：${opts.targetSummary!.trim()}`,
    );
  }
  return doc;
}

export function adaptPageConfigFromTemplate(
  sourceCfg: JobPageConfig | null | undefined,
  opts: {
    sourceTitle: string;
    sourceHost: string;
    targetSlug: string;
    targetTitle: string;
    targetHost: string;
    targetSummary?: string;
  },
): JobPageConfig {
  const base = mergePageConfigWithDefaults(sourceCfg);
  const replaceRole = (s: string) => {
    let out = s;
    if (opts.sourceTitle && opts.sourceTitle !== opts.targetTitle) {
      out = out.replaceAll(opts.sourceTitle, opts.targetTitle);
    }
    if (opts.sourceHost && opts.sourceHost !== opts.targetHost) {
      out = out.replaceAll(opts.sourceHost, opts.targetHost);
    }
    return out;
  };
  return {
    seo_title: `${opts.targetTitle}招聘 · JobAI AI 初面`,
    seo_description: opts.targetSummary?.trim()
      ? `${opts.targetSummary.trim()} 把指令复制到你常用的 AI 工作台，10–15 分钟完成 10 题个性化 AI 初面。`
      : replaceRole(base.seo_description),
    skills: base.skills,
    hero_title: `招能一起并肩作战的${opts.targetTitle}`,
    hero_lead: opts.targetSummary?.trim()
      ? [
          `你好，${opts.targetSummary.trim()}`,
          "我很看重你实际使用 AI 的能力：能把它用进日常工作，做成可以反复使用的工具或流程，并带来具体的效率提升或业务结果。",
          "所以初面也直接交给你的 AI：领取面试码后，把一段指令复制到你常用的 AI 工作台，它会以我的名义和你聊 10 个问题。记录经你确认后发给我，我会亲自看。",
        ]
      : base.hero_lead.map(replaceRole),
    hero_facts: [...base.hero_facts],
    how_title: base.how_title,
    how_sub: base.how_sub,
    role_kicker: `THE ROLE · ${opts.targetSlug.toUpperCase().replace(/-/g, " ")}`,
    role_title: base.role_title,
    role_sub: base.role_sub,
    responsibilities: base.responsibilities.map((r) => ({ title: replaceRole(r.title), desc: replaceRole(r.desc) })),
    qualifications: base.qualifications.map((q) => ({ title: replaceRole(q.title), desc: replaceRole(q.desc) })),
    bonus_pill: base.bonus_pill,
    bonus_text: replaceRole(base.bonus_text),
    sim: {
      open_user: `请帮我完成JobAI「${opts.targetTitle}」岗位的 AI 初面，按面试说明以${opts.targetHost}的名义开始一对一面试。`,
      open_ai: `你好，我是${opts.targetHost}。为了让问题更贴合你的实际工作，我可以参考你在这里的近期项目吗？原始记录不会上传，你也可以选择不授权，用两三句话口述背景。`,
      qa_ai_meta: base.sim.qa_ai_meta,
      qa_ai: replaceRole(base.sim.qa_ai),
      qa_user: replaceRole(base.sim.qa_user),
      confirm_ai: `我已整理好你的 200 字背景摘要、10 个问答原话和作品链接。请先检查一遍，确认无误我就提交给${opts.targetHost}，可以吗？`,
      confirm_user: base.sim.confirm_user,
    },
    faqs: base.faqs.map((f) => ({ q: replaceRole(f.q), a: replaceRole(f.a) })),
    footer_copy: `© JobAI · ${opts.targetTitle}招聘`,
  };
}

export async function listJobsWithStats(db: Db): Promise<JobWithStats[]> {
  const { rows } = await db.query<JobWithStats>(
    `SELECT
       j.*,
       (SELECT count(*) FROM sessions s WHERE s.job_id = j.id AND (s.source = 'resume_upload' OR EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = s.id)))::int AS candidate_count,
       (SELECT count(*) FROM sessions s JOIN submissions sub ON sub.session_id = s.id WHERE s.job_id = j.id)::int AS submitted_count,
       (SELECT count(*) FROM sessions s JOIN scores sc ON sc.session_id = s.id WHERE s.job_id = j.id AND sc.recommendation = '优先约面')::int AS priority_count
     FROM jobs j
     ORDER BY j.is_default DESC, j.created_at ASC`,
  );
  return rows;
}

export async function getJobById(db: Db, id: string): Promise<JobRow | null> {
  const { rows } = await db.query<JobRow>("SELECT * FROM jobs WHERE id = $1 LIMIT 1", [id]);
  return rows[0] ?? null;
}

/** 解析指定岗位生效的面试协议（支持岗位级自定义 brief_markdown，geo-ops 未覆盖时沿用 CLI/磁盘激活版本） */
export async function resolveJobBrief(
  db: Db,
  fallbackBrief: Brief,
  job: JobRow | null,
  publicBaseUrl: string,
  opts?: { interviewMode?: "open" | "resume_first" },
): Promise<Brief & { release_no?: string | null }> {
  const CANONICAL_HOST = "https://jobai.example.com";
  const maybeAppendOpenResume = (doc: string) =>
    opts?.interviewMode === "open" ? ensureOpenModeResumeProtocol(doc, publicBaseUrl) : doc;

  if (job && job.brief_markdown && job.brief_markdown.trim()) {
    const rawDoc = job.brief_markdown
      .replaceAll(CANONICAL_HOST, publicBaseUrl)
      .replaceAll("https://jobai.example.com", publicBaseUrl);
    const document = maybeAppendOpenResume(rawDoc);
    const version = /^version:\s*(.+)$/m.exec(document)?.[1]?.trim() || job.brief_version || fallbackBrief.version;
    const body = document.replace(/^---[\s\S]*?\n---\s*/, "").trim();
    return { version, document, body, release_no: `job:${job.id}` };
  }

  const activeGeo = await resolveActiveBrief(db, fallbackBrief, publicBaseUrl).catch(() => fallbackBrief);
  if (!job || job.id === "geo-ops") {
    const document = maybeAppendOpenResume(activeGeo.document);
    const body = document.replace(/^---[\s\S]*?\n---\s*/, "").trim();
    return { ...activeGeo, document, body };
  }

  const adapted = maybeAppendOpenResume(
    adaptBriefFromTemplate(activeGeo.document, {
      sourceSlug: "geo-ops",
      sourceTitle: "GEO 运营",
      sourcePrefix: "GEO",
      sourceHost: "招聘负责人",
      targetSlug: job.id,
      targetTitle: job.title,
      targetPrefix: job.code_prefix || "JOB",
      targetHost: job.host_name || "招聘负责人",
      targetHostTitle: job.host_title || "JobAI 招聘团队负责人",
      targetSummary: job.summary,
      version: job.brief_version || activeGeo.version,
    }),
  );
  const version = /^version:\s*(.+)$/m.exec(adapted)?.[1]?.trim() || job.brief_version || activeGeo.version;
  const body = adapted.replace(/^---[\s\S]*?\n---\s*/, "").trim();
  return { version, document: adapted, body, release_no: `job-template:${job.id}` };
}
