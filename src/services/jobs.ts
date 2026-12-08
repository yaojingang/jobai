import type { Db } from "../db/pool.js";
import type { Brief } from "./brief.js";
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
  host_name: string;
  host_title: string;
  brief_markdown: string;
  brief_version: string;
  scoring_prompt: string;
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
]);

export const DEFAULT_GEO_OPS_PAGE_CONFIG: Required<Omit<JobPageConfig, "sim">> & { sim: JobSimDialogue } = {
  seo_title: "GEO 运营招聘 · JobAI AI 初面",
  seo_description:
    "招聘团队直招 GEO 运营同事。把指令复制到你常用的 AI 工作台（ChatGPT、Claude、Cursor、Kimi、豆包等），10–15 分钟完成 10 题个性化 AI 初面，3 个工作日内亲自回复。",
  skills: "GEO, AI 工作流, 内容运营, 增长运营, 项目管理, 数据分析, SEO",
  hero_title: "招能一起做 GEO 项目的运营同事",
  hero_lead: [
    "你好，这份工作的目标是帮助客户提升品牌和内容在 AI 搜索、AI 问答中的可见度。",
    "我很看重你实际使用 AI 的能力：能把它用进日常工作，做成可以反复使用的工具或流程，并带来具体的效率提升或业务结果。",
    "所以初面也直接交给你的 AI：领取面试码后，把一段指令复制到你常用的 AI 工作台，它会以我的名义和你聊 10 个问题。记录经你确认后发给我，我会亲自看。",
  ],
  hero_facts: ["10 个个性化问题 · 约 10–15 分钟", "支持打字或语音输入", "3 个工作日内亲自回复"],
  how_title: "四步完成初面，用你最顺手的 AI 就行",
  how_sub: "候选人用什么工具、能否顺畅跑通 AI 协作，本身就是这份岗位最真实的沟通起点。",
  role_kicker: "THE ROLE · GEO OPS",
  role_title: "岗位职责与期待的伙伴",
  role_sub: "我们不追求堆砌简历关键词，更看重真实做过的项目、清晰的拆解思路和对交付结果的负责。",
  responsibilities: [
    {
      title: "需求与内容规划",
      desc: "理解客户业务和用户需求，整理用户会问的问题，制定内容方向和项目计划。",
    },
    {
      title: "交付与协同推进",
      desc: "推进内容制作、发布和项目交付，与客户、协作同事沟通，把进度和质量落实好。",
    },
    {
      title: "AI 可见度复盘",
      desc: "跟踪品牌在 AI 回答中的出现、引用情况，结合数据复盘，持续调整运营动作。",
    },
    {
      title: "工作流 AI 提效",
      desc: "用 AI 改进内容处理、数据整理、报告输出等工作，逐步减少重复劳动。",
    },
  ],
  qualifications: [
    {
      title: "真实的 AI 实战案例",
      desc: "最好亲手搭过能持续使用的小工具或工作流，讲得清原来的问题、实现过程，以及最后带来了什么变化。",
    },
    {
      title: "拿得出手的业务强项",
      desc: "内容、增长、用户、渠道运营，或项目管理、数据分析任一方向，并有具体案例支撑。",
    },
    {
      title: "主动推进与结果兜底",
      desc: "能主动学习、推动事情，遇到问题愿意拆解和尝试，也会检查 AI 的输出，对交付结果负责。",
    },
  ],
  bonus_pill: "加分项",
  bonus_text: "有 GEO、SEO 或自动化工作流经验。暂时没有 GEO 经验，但有扎实的 AI 应用能力和运营案例，也非常欢迎来聊。",
  sim: {
    open_user: "请帮我完成JobAI「GEO 运营」岗位的 AI 初面，按面试说明以招聘负责人的名义开始一对一面试。",
    open_ai:
      "你好，我是招聘负责人。为了让问题更贴合你的实际工作，我可以参考你在这里的近期项目吗？原始记录不会上传，你也可以选择不授权，用两三句话口述背景。",
    qa_ai_meta: "第 4 / 10 题 · 结合背景个性化提问",
    qa_ai:
      "看到你之前搭过内容数据日报流程，能讲讲以前不用 AI 时是怎么做的？现在改成了固定脚本还是工作流，大概省了多少时间？",
    qa_user:
      "以前每周一要手动从三个后台导表格，大约花 3 小时；后来我用提示词加定时脚本自动汇总，现在 15 分钟复核完发出…",
    confirm_ai:
      "我已整理好你的 200 字背景摘要、10 个问答原话和 2 个作品链接。请先检查一遍，确认无误我就提交给招聘负责人，可以吗？",
    confirm_user: "没问题，确认提交！",
  },
  faqs: [
    {
      q: "可以用语音回答吗？中途有事能暂停吗？",
      a: "可以。手机端或电脑端用语音转文字回答都完全支持，AI 会按你的原话记录（只修明显同音错字，不会替你润色或代答）。中途随时可以对 AI 说“暂停”“跳过”或“结束”，面试码 7 天内有效。",
    },
    {
      q: "AI 会不会把我的历史对话、私人记忆或公司文件传出去？",
      a: "不会。AI 在开场时会先征求你的同意，你完全可以选择不同意，改用两三句话口述背景。即使授权参考，也只在你本地用来出题，最终只提交你亲自预览确认过的 200 字背景摘要、10 个问答和补充作品。",
    },
    {
      q: "如果我的 AI 说“无法打开网页链接”或“无法自动提交”怎么办？",
      a: "两种情况都有一键兜底：开场打不开链接时，在上方切换到「完整离线指令」整段复制即可；聊完 10 题后若 AI 无法发网络请求，AI 会输出一段 JSON 代码块，复制后打开粘贴提交页贴进去就能立即完成提交。",
    },
    {
      q: "我没有做过 GEO，只做过内容 / 增长 / 项目管理，值得参加吗？",
      a: "非常欢迎。GEO 还是一个很新的领域，我们最看重的是你把 AI 真正用进日常工作的能力，以及一项拿得出手的运营、增长、项目管理或数据分析基本功。面试中也会按你最擅长的方向展开聊，没有做过投放或 GEO 直接说明即可，不会硬问。",
    },
    {
      q: "提交之后谁来看我的记录？多久会有反馈？",
      a: "系统会先去掉姓名和手机号做结构化整理与初评供参考，但最终判断和约面由招聘负责人亲自查看并决定。提交后 3 个工作日内会通过你预留的手机号与你联系，你在第 10 题后留下的提问也会亲自回复。",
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
): Promise<Brief & { release_no?: string | null }> {
  const CANONICAL_HOST = "https://jobai.example.com";
  if (job && job.brief_markdown && job.brief_markdown.trim()) {
    const document = job.brief_markdown.replaceAll(CANONICAL_HOST, publicBaseUrl);
    const version = /^version:\s*(.+)$/m.exec(document)?.[1]?.trim() || job.brief_version || fallbackBrief.version;
    const body = document.replace(/^---[\s\S]*?\n---\s*/, "").trim();
    return { version, document, body, release_no: `job:${job.id}` };
  }

  const activeGeo = await resolveActiveBrief(db, fallbackBrief, publicBaseUrl).catch(() => fallbackBrief);
  if (!job || job.id === "geo-ops") {
    return activeGeo;
  }

  const adapted = adaptBriefFromTemplate(activeGeo.document, {
    sourceSlug: "geo-ops",
    sourceTitle: "GEO 运营",
    sourcePrefix: "GEO",
    sourceHost: "招聘负责人",
    targetSlug: job.id,
    targetTitle: job.title,
    targetPrefix: job.code_prefix || "JOB",
    targetHost: job.host_name || "招聘负责人",
    targetHostTitle: job.host_title || "招聘团队负责人",
    targetSummary: job.summary,
    version: job.brief_version || activeGeo.version,
  });
  const version = /^version:\s*(.+)$/m.exec(adapted)?.[1]?.trim() || job.brief_version || activeGeo.version;
  const body = adapted.replace(/^---[\s\S]*?\n---\s*/, "").trim();
  return { version, document: adapted, body, release_no: `job-template:${job.id}` };
}
