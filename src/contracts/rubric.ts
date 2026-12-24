// JobAI 招聘 Agent 评分表 v2.1：原子检查清单（Atomic Checklist）+ 证据等级封顶 + GEO 流量生态相关性三级谱系
// 权重合计 100：AI 实战与工作流落地 40% + 岗位专业与流量业务适配 42% + 认知迁移与真实表达 18%。
// 同时保留 v1 历史版本（50/30/20）的兼容常量，确保历史已评候选人无损展示。

export type OpsTrack = "content_growth" | "project" | "data";
export type Module = "ai" | "ops" | "thinking";

export const SCORING_VERSION = "v2.1" as const;

export const EVIDENCE_TIERS = ["E3_artifact", "E3_falsifiable", "E2", "E1", "E0"] as const;
export type EvidenceTier = (typeof EVIDENCE_TIERS)[number];

export const EVIDENCE_TIER_META: Record<
  EvidenceTier,
  { label: string; shortLabel: string; capDefault: number; capAuthenticity: number; description: string }
> = {
  E3_artifact: {
    label: "E3 外部工件实证",
    shortLabel: "E3 工件",
    capDefault: 10.0,
    capAuthenticity: 10.0,
    description: "提供可访问的作品链接、代码仓库、公开账号或截图快照，且内容与面试陈述吻合",
  },
  E3_falsifiable: {
    label: "E3 可证伪高密度细节",
    shortLabel: "E3 细节",
    capDefault: 9.0,
    capAuthenticity: 8.5,
    description: "受企业保密限制未附公开链接，但原话给出难以编造的专有执行细节（工具参数、真实报错排查、完整前后口径基线或与 AI 简历完整互证）",
  },
  E2: {
    label: "E2 常规 STAR 行为证据",
    shortLabel: "E2 行为",
    capDefault: 8.0,
    capAuthenticity: 7.5,
    description: "有明确过去真实项目的场景、个人动作与结果，逻辑自洽，但细节偏常规或缺关键口径/外部佐证",
  },
  E1: {
    label: "E1 弱证据 / 假设 / 泛谈",
    shortLabel: "E1 弱证",
    capDefault: 5.5,
    capAuthenticity: 5.0,
    description: "仅泛谈方法论、未来时态假设（“如果让我做我会…”）、全篇“我们团队”归因模糊或无前后对比",
  },
  E0: {
    label: "E0 证据缺失 / 硬矛盾",
    shortLabel: "E0 缺失",
    capDefault: 2.5,
    capAuthenticity: 2.0,
    description: "跳过、答非所问，或该维度核心宣称被交叉核验判定为明显矛盾/虚构",
  },
};

export const DOMAIN_FIT_TIERS = ["T1", "T2", "T3"] as const;
export type DomainFitTier = (typeof DOMAIN_FIT_TIERS)[number];

/** GEO 运营岗位的流量生态与项目操盘相关性三级谱系（可由 jobs.rubric_config 覆写） */
export const GEO_DOMAIN_FIT_TAXONOMY: Record<
  DomainFitTier,
  { label: string; past_cap: number; scope: string[]; guidance: string }
> = {
  T1: {
    label: "核心强相关（流量与内容生态直接可复用）",
    past_cap: 5.0,
    scope: [
      "商业 GEO / AI 搜索可见度与大模型信源优化实战",
      "SEO / SEM / 自然搜索流量增长（关键词意图、内容矩阵、收录排名转化闭环）",
      "流量型新媒体与内容矩阵运营（小红书、知乎、公众号、抖音/视频号、B站、百家号等，有搜推流量与获客转化实绩）",
      "KOL / KOC 账号孵化、达人种草投放与权威口碑/媒介生态运营（高度契合 GEO 第三方权威信源建设逻辑）",
    ],
    guidance: "懂平台算法分发或搜索意图机制，有真实起号、涨粉、自然流量或线索转化案例，能说清口径与核心杠杆。",
  },
  T2: {
    label: "较强相关（高迁移价值）",
    past_cap: 4.5,
    scope: [
      "流量/营销/内容交付类项目管理与客户运营（B2B/B2C 客户项目拆解、多角色协同、内容生产 SOP 与交付复盘）",
      "用户/渠道增长、商业化投放与流量数据分析（漏斗归因、A/B 测试、ROI 优化）",
      "B2B 行业内容营销、品牌公关发稿、行业白皮书与问答口碑建设",
    ],
    guidance: "具备清晰的项目推进与流量/内容交付意识，能将过往经验快速迁移到 GEO 客户项目交付中。",
  },
  T3: {
    label: "弱相关 / 跨界迁移",
    past_cap: 2.5,
    scope: [
      "纯内部职能（行政、人事、传统售后、供应链）或纯线下非流量型运营",
      "与流量、内容、客户增长无关的纯内部效率工具开发（如仅做合同审核内部知识库且无增长/流量/交付视角）",
    ],
    guidance: "过往缺乏流量与内容生态体感；若 Q9 推演极具系统性可达到合格线（6.0–7.0），但不应评为高匹配。",
  },
};

export const V1_DIMENSION_KEYS = [
  "ai_case_authenticity",
  "ai_toolization",
  "ai_labor_replacement",
  "ai_iteration",
  "ai_boundary",
  "ops_1",
  "ops_2",
  "ops_3",
  "learning_drive",
  "restructuring",
  "expression_logic",
] as const;

export const DIMENSION_KEYS = [
  "ai_case_authenticity",
  "ai_toolization",
  "ai_labor_replacement",
  "ai_iteration_boundary",
  "role_domain_fit",
  "ops_1",
  "ops_2",
  "ops_3",
  "learning_drive",
  "restructuring",
  "expression_logic",
] as const;
export type DimensionKey = (typeof DIMENSION_KEYS)[number];

export interface AtomicCheckDef {
  id: string;
  label: string;
  criteria: string;
  bar_raiser?: boolean;
}

export interface Standard {
  label: string;
  focus: string;
  s5: string;
  s3: string;
  s1: string;
  checks: AtomicCheckDef[];
}

export interface DimensionDef {
  module: Module;
  weight: number;
  slots: string[];
}

export const DIMENSIONS_V1_SLOTS: Record<DimensionKey, string[]> = {
  ai_case_authenticity: ["Q1"],
  ai_toolization: ["Q3"],
  ai_labor_replacement: ["Q2"],
  ai_iteration_boundary: ["Q5", "Q6"],
  role_domain_fit: ["Q7", "Q8", "Q10"],
  ops_1: ["Q7", "Q8"],
  ops_2: ["Q8"],
  ops_3: ["Q7", "Q8"],
  learning_drive: ["Q9"],
  restructuring: ["Q2", "Q4", "Q10"],
  expression_logic: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10"],
};

export const DIMENSIONS: Record<DimensionKey, DimensionDef> = {
  ai_case_authenticity: { module: "ai", weight: 10, slots: ["Q3", "Q4"] },
  ai_toolization: { module: "ai", weight: 12, slots: ["Q3", "Q4"] },
  ai_labor_replacement: { module: "ai", weight: 10, slots: ["Q4"] },
  ai_iteration_boundary: { module: "ai", weight: 8, slots: ["Q5"] },
  role_domain_fit: { module: "ops", weight: 12, slots: ["Q1", "Q6", "Q8", "Q9"] },
  ops_1: { module: "ops", weight: 10, slots: ["Q1", "Q6", "Q7"] },
  ops_2: { module: "ops", weight: 10, slots: ["Q1", "Q2", "Q7"] },
  ops_3: { module: "ops", weight: 10, slots: ["Q1", "Q6", "Q7"] },
  learning_drive: { module: "thinking", weight: 6, slots: ["Q2", "Q8", "Q10"] },
  restructuring: { module: "thinking", weight: 6, slots: ["Q4", "Q9", "Q10"] },
  expression_logic: { module: "thinking", weight: 6, slots: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10"] },
};

export const MODULE_LABEL: Record<Module, string> = {
  ai: "AI 实战与工作流",
  ops: "岗位专业与流量业务",
  thinking: "认知迁移与真实表达",
};
export const MODULE_MAX_V1: Record<Module, number> = { ai: 50, ops: 30, thinking: 20 };
export const MODULE_MAX: Record<Module, number> = { ai: 40, ops: 42, thinking: 18 };

export interface JobRubricHurdles {
  min_total_priority?: number;
  min_total_hold?: number;
  min_authenticity_priority?: number;
  min_authenticity_hold?: number;
  min_domain_fit_priority?: number;
}

export interface JobRubricConfig {
  weights?: Partial<Record<DimensionKey, number>>;
  dimension_notes?: Partial<Record<DimensionKey, string>>;
  domain_taxonomy_note?: string;
  hurdles?: JobRubricHurdles;
}

export const DEFAULT_HURDLES: Required<JobRubricHurdles> = {
  min_total_priority: 75,
  min_total_hold: 62,
  min_authenticity_priority: 6.5,
  min_authenticity_hold: 4.5,
  min_domain_fit_priority: 6.0,
};

export function resolveDimensions(config?: JobRubricConfig | null): Record<DimensionKey, DimensionDef> {
  if (!config?.weights) return DIMENSIONS;
  const merged = {} as Record<DimensionKey, DimensionDef>;
  let sum = 0;
  for (const key of DIMENSION_KEYS) {
    const rawW = config.weights[key];
    const w = typeof rawW === "number" && Number.isFinite(rawW) && rawW >= 0 ? rawW : DIMENSIONS[key].weight;
    merged[key] = { ...DIMENSIONS[key], weight: w };
    sum += w;
  }
  if (Math.abs(sum - 100) > 0.01) return DIMENSIONS;
  return merged;
}

export function moduleMaxFor(dims: Record<DimensionKey, DimensionDef> = DIMENSIONS): Record<Module, number> {
  const out: Record<Module, number> = { ai: 0, ops: 0, thinking: 0 };
  for (const key of DIMENSION_KEYS) {
    out[dims[key].module] += dims[key].weight;
  }
  return out;
}

export function isV1Brief(briefVersion?: string): boolean {
  return Boolean(briefVersion && briefVersion.startsWith("2026-12-06"));
}

export function slotsFor(key: DimensionKey, briefVersion?: string): string[] {
  return isV1Brief(briefVersion) ? DIMENSIONS_V1_SLOTS[key] : DIMENSIONS[key].slots;
}

const FIXED: Record<Exclude<DimensionKey, "ops_1" | "ops_2" | "ops_3">, Standard> = {
  ai_case_authenticity: {
    label: "案例真实性与可核验度",
    focus: "是否有真实落地、细节可证伪或具外部工件支撑的 AI 应用案例",
    s5: "具体时间/业务场景/个人动作清晰，前后数据基线可核算，且提供可核验工件或高密度可证伪细节",
    s3: "有真实案例但关键口径或操作细节较模糊，缺少外部工件或前后对比基线",
    s1: "无具体案例、纯概念空谈，或被核查出明显虚构/前后硬矛盾",
    checks: [
      { id: "c1_context", label: "明确业务场景与时间", criteria: "交代具体项目背景、时间段与待解决的业务痛点（非笼统“平时工作”）" },
      { id: "c2_personal", label: "清晰个人动手细节", criteria: "明确以“我”为主体的实操步骤、工具配置或输入输出形态（非“我们团队”）" },
      { id: "c3_baseline", label: "前后数据基线可核算", criteria: "给出改造前与改造后的具体时间/人力/产出对比及合理口径" },
      { id: "c4_falsifiable", label: "可证伪细节或互证", criteria: "包含难以编造的技术/业务细节（具体报错、平台规则、字段设计）或与简历事实一致" },
      { id: "br_artifact", label: "可核验外部工件", criteria: "提供可访问的线上链接、代码库、流程图或公开账号作为直接实证", bar_raiser: true },
    ],
  },
  ai_toolization: {
    label: "工具化与系统复用深度",
    focus: "是否把 AI 沉淀为可长期复用的工作流、脚本、知识库或 Agent 系统",
    s5: "已建成生产级自动化脚本/多步工作流/Agent 工具并持续复用，架构清晰、贴近业务",
    s3: "使用固定提示词模板或单一现成 AI 工具，具备初步复用但未形成自动化流",
    s1: "仅停留在零散对话问答，无模板化或工具化沉淀",
    checks: [
      { id: "c1_beyond_chat", label: "超越零散对话问答", criteria: "不再靠临时聊天，至少沉淀了结构化提示词模板、规则库或固定 SOP" },
      { id: "c2_workflow", label: "多步流程编排或工具化", criteria: "将多个环节串成自动化流程（如 Coze/Dify/n8n/脚本/MCP/飞书多维表格联动）" },
      { id: "c3_recurring", label: "长期高频复用", criteria: "明确说明使用频次（每天/每周）与持续运行周期，而非一次性 Demo" },
      { id: "c4_architecture", label: "讲清输入输出与数据流", criteria: "说清楚数据来源、处理节点、产物格式及与上下游业务的衔接方式" },
      { id: "br_production", label: "工程级复用或团队推广", criteria: "代码/工作流已在团队内多人复用、定时无人值守运行或产出显著业务闭环", bar_raiser: true },
    ],
  },
  ai_labor_replacement: {
    label: "业务提效与持续产出",
    focus: "AI 替代重复劳动的真实比例、持续生效程度与业务产出联动",
    s5: "替代 50% 以上重复劳动且有改造前后耗时核算、高频持续生效并带动业务产出提升",
    s3: "提效 20%–35% 左右或仅在单点环节省时，缺少持续业务产出验证",
    s1: "提效微弱、纯拍脑袋报百分比（无前后耗时）或一次性尝鲜",
    checks: [
      { id: "c1_before_after", label: "改造前后耗时可核算", criteria: "给出具体改造前耗时与改造后耗时（如 6 小时→1.5 小时），而非空口报百分比" },
      { id: "c2_ratio", label: "显著替代重复劳动", criteria: "核心重复环节替代比例达到 40% 以上，明显释放人力聚焦高价值决策" },
      { id: "c3_sustained", label: "持续稳定生效", criteria: "持续运行数周/数月以上且成为日常主力工作方式" },
      { id: "c4_business_link", label: "联动真实业务产出", criteria: "提效转化为实际内容产量、响应速度、交付质量或线索/营收增长" },
      { id: "br_scale", label: "规模化杠杆效应", criteria: "实现 3 倍以上产能放大或单人支撑多项目/多账号矩阵稳定交付", bar_raiser: true },
    ],
  },
  ai_iteration_boundary: {
    label: "迭代优化与人工兜底边界",
    focus: "是否经历真实踩坑迭代，并建立清晰的 AI 能力边界与人工质检兜底机制",
    s5: "有 2 次以上具体版本迭代与效果对比，能指出真实 AI 幻觉/翻车案例与刚性人工验收标准",
    s3: "做过 1 次简单调整，笼统知道 AI 会出错但未建立具体质检/兜底机制",
    s1: "无迭代记录，认为 AI 万能或从未复核 AI 输出",
    checks: [
      { id: "c1_failure_case", label: "真实踩坑/幻觉案例", criteria: "讲出至少一次 AI 实际出错、编造数据/出处或效果不佳的具体场景" },
      { id: "c2_iterations", label: "明确迭代动作与原因", criteria: "清晰说明改了什么（提示词/知识库/拆步/模型切换/加校验）及改后效果变化" },
      { id: "c3_human_boundary", label: "清晰划分人机边界", criteria: "明确说出哪些策略、判断、事实核查或对外发布环节必须由人负责" },
      { id: "c4_qa_mechanism", label: "可落地的质检兜底机制", criteria: "有具体验收做法（如带原文来源链接、抽查比例、双模型互检、红线词校验）" },
      { id: "br_multi_iter", label: "多轮数据驱动迭代闭环", criteria: "具备 2 次以上有记录的版本演进，并用明确指标衡量每次迭代收益", bar_raiser: true },
    ],
  },
  role_domain_fit: {
    label: "GEO 与流量生态岗位契合度",
    focus: "过往流量/新媒体/SEO/GEO/KOL/流量项目管理相关性（50%）与 Q8/Q9 GEO 场景推演落地深度（50%）",
    s5: "具备 T1 强相关流量/新媒体/SEO/GEO/KOL 实操（或强交付型流量项目管理），且 Q9 第一周方案紧扣用户意图×权威信源×AI 提效×监测闭环",
    s3: "具备 T2 较强相关迁移背景（增长/内容交付/项目管理），或虽跨界但 Q9 推演切中核心逻辑、具备可操作步骤",
    s1: "与流量、内容、客户交付均无关（T3），且对 GEO 场景拆解流于空洞口号、无实操落地感",
    checks: [
      { id: "c1_traffic_background", label: "流量/内容/KOL/项目相关性", criteria: "过往具备 GEO、SEO/SEM、流量型新媒体矩阵、KOL/KOC 账号投放，或流量/内容交付项目管理实操经验（按 T1/T2/T3 分级判定）" },
      { id: "c2_platform_mechanism", label: "内容分发与信源机制体感", criteria: "理解搜索意图、平台推荐算法、第三方权威信源/口碑背书或转化漏斗如何影响获客与品牌可见度" },
      { id: "c3_geo_week1_plan", label: "Q9 第一周落地推演可执行", criteria: "能拆解出具体步骤与交付物（如用户问法词包→多模型基线评测→高权重信源与内容排期→监测复盘），非泛泛空谈" },
      { id: "c4_geo_ai_combo", label: "GEO 场景下的 AI 提效结合", criteria: "清晰指出第一周哪些环节用 AI 批量提效（词包/评测/初稿/监测）、哪些靠人工定策略与把关信源质量" },
      { id: "br_geo_proven", label: "直接 GEO/大流量验证战绩", criteria: "已有真实 GEO 项目落地、或在大规模 SEO/新媒体/KOL 流量矩阵中跑出经验证的高转化闭环", bar_raiser: true },
    ],
  },
  learning_drive: {
    label: "主动学习与跨域迁移",
    focus: "是否主动学习新工具/新方法并真正转化为工作结果",
    s5: "近期有明确的主动学习闭环：学了什么→遇到什么卡点→如何落地并产生实际业务结果",
    s3: "有学习意愿或零散尝试，但多停留在了解层面或由外部推动，尚未转化为稳定工作成果",
    s1: "缺乏主动学习案例，仅口头表态“我学习能力强”",
    checks: [
      { id: "c1_recent_action", label: "近期具体自学行动", criteria: "举出最近 6–12 个月主动学习某新工具、新方法或新领域的真实案例" },
      { id: "c2_friction", label: "克服实操卡点", criteria: "讲出学习或迁移过程中遇到的具体障碍与解决路径（非轻飘飘一笔带过）" },
      { id: "c3_output", label: "转化为真实工作产出", criteria: "新学内容真正落地到工作流或项目中，而非仅停留在收藏/看教程" },
      { id: "c4_self_awareness", label: "客观自我定位与短板认知", criteria: "在 Q10 中清晰说明能快速创造价值的点与真实待补齐短板（非假谦虚）" },
      { id: "br_fast_transfer", label: "跨领域高频迁移成果", criteria: "多次实现跨领域快速从 0 到 1 拿下结果，形成可复用的个人学习方法论", bar_raiser: true },
    ],
  },
  restructuring: {
    label: "流程重构与问题拆解",
    focus: "是否主动用 AI/新方法打破旧流程瓶颈并重塑端到端工作流",
    s5: "主动拆解端到端业务流程，识别结构性瓶颈并用 AI/机制重构，带来整体效率或模式跃迁",
    s3: "仅在局部单点用工具提效（如润色一段文案），未触及整体流程重构",
    s1: "沿用旧工作方式，无流程拆解与重构意识",
    checks: [
      { id: "c1_decompose", label: "系统拆解旧流程环节", criteria: "能把复杂任务拆解为清晰步骤并精准定位最耗时的核心瓶颈" },
      { id: "c2_redesign", label: "重塑上下游流程结构", criteria: "不是单步套壳，而是改变了生产、协作、分发或复盘的整体流转方式" },
      { id: "c3_tradeoff", label: "清晰的取舍与优先级", criteria: "说明为什么先做/重构某环节、放弃或人工保留哪些环节" },
      { id: "c4_new_scenario", label: "陌生场景结构化拆解", criteria: "面对 Q9 新客户/陌生场景时能快速搭建结构化推进框架" },
      { id: "br_paradigm", label: "范式级重构并沉淀 SOP", criteria: "将重构后的流程固化为标准化系统或 SOP，显著改变团队原有交付模式", bar_raiser: true },
    ],
  },
  expression_logic: {
    label: "表达清晰度与去模板真实度",
    focus: "思考路径是否严谨清晰，且保持真实原生表达（反 AI 作文腔与空泛套话）",
    s5: "思考路径严谨、结论先行、事实与因果链条清晰，语言自然真实（口语化毛边不扣分）",
    s3: "表达基本清楚，但部分逻辑跳跃、偏冗长，或带有一定套话/过度润色感",
    s1: "表达混乱、答非所问，或通篇高度模板化、空洞的 AI 作文腔",
    checks: [
      { id: "c1_direct", label: "直击问题不绕弯", criteria: "多数题位能直接回应核心考察点，而非顾左右而言他" },
      { id: "c2_causal", label: "因果与逻辑链严谨", criteria: "背景→动作→结果之间的因果推导合理，无明显前后逻辑矛盾" },
      { id: "c3_concrete", label: "具体事实多于空话", criteria: "以真实案例、细节、数字与具体做法为主，少堆砌抽象大词" },
      { id: "c4_authentic", label: "原生真实度高（反 AI 腔）", criteria: "体现真实人类工作者的思考质感与坦诚度（不刻意包装，无明显 AI 模板化扩写痕迹）" },
      { id: "br_sharp", label: "极强洞察与精准提炼", criteria: "能在简短篇幅内直指业务本质与反常识洞察，信息密度极高", bar_raiser: true },
    ],
  },
};

export const TRACKS: Record<OpsTrack, { label: string; ops: [Standard, Standard, Standard] }> = {
  content_growth: {
    label: "内容/增长/用户/渠道运营",
    ops: [
      {
        label: "目标拆解与个人操盘",
        focus: "目标拆解、策略路径与个人真实操盘动作",
        s5: "目标与核心指标拆解到可执行动作，个人主导角色清晰，具备数据与渠道杠杆支撑",
        s3: "有目标与执行记录，但拆解偏笼统或个人/团队边界不够清晰",
        s1: "目标模糊、无拆解，或仅停留在假设性口述/纯执行打杂",
        checks: [
          { id: "c1_goal", label: "明确业务目标与拆解", criteria: "给出清晰项目目标，并将其拆解为可执行的渠道/内容/转化子指标" },
          { id: "c2_ownership", label: "个人主导动作清晰（去 We 陷阱）", criteria: "明确说明自己亲手负责的核心决策与动作，而非笼统说“我们团队做了”" },
          { id: "c3_lever", label: "抓住流量/增长核心杠杆", criteria: "说清楚起量或转化的关键杠杆（选题意图、KOL 矩阵、SEO 结构、投放素材或漏斗节点）" },
          { id: "c4_past_star", label: "基于真实过往案例", criteria: "是已发生的真实操盘经历，而非“如果让我做我会…”的假设性回答" },
          { id: "br_owner", label: "从 0 到 1 独立操盘突破", criteria: "在资源有限或竞争激烈下独立跑通增长模型并实现关键指标跃迁", bar_raiser: true },
        ],
      },
      {
        label: "系统优化与失败复盘闭环",
        focus: "分析→行动→验证的持续优化闭环与 Q2 失败复盘深度",
        s5: "具备完整“诊断→假设→行动→数据验证”闭环，且 Q2 失败复盘直指根因并改变后续机制",
        s3: "有局部优化动作或复盘意识，但未形成数据验证闭环或复盘偏表面",
        s1: "无优化闭环，Q2 回避失败或只归咎外部/泛泛表示“以后更努力”",
        checks: [
          { id: "c1_diagnose", label: "数据/问题根因诊断", criteria: "遇到流量/转化瓶颈时能定位具体环节与成因，而非盲目试错" },
          { id: "c2_verify", label: "行动后数据验证闭环", criteria: "优化动作上线后有明确对比验证（A/B 测试、前后周期对比、归因复盘）" },
          { id: "c3_failure_depth", label: "Q2 失败复盘诚实深刻", criteria: "直面自身判断失误或执行漏洞，复盘出可复用的核心教训（非甩锅）" },
          { id: "c4_behavior_change", label: "复盘转化为机制改变", criteria: "明确说出那次失败后自己改变了什么流程、SOP 或决策检查项" },
          { id: "br_system", label: "沉淀系统化增长/优化飞轮", criteria: "将优化方法沉淀为可复用指标看板、诊断 SOP 或自动化监控机制", bar_raiser: true },
        ],
      },
      {
        label: "代表案例含金量与业务结果",
        focus: "过往核心案例的业务体量、指标口径与商业价值含金量",
        s5: "成果突出且口径严谨（非纯虚荣曝光），直接关联转化、获客、营收或高价值账号增长",
        s3: "有完整项目成果，但体量一般、偏过程指标或缺少口径说明",
        s1: "无拿得出手的代表案例，或指标明显夸大且无法解释口径",
        checks: [
          { id: "c1_quantified", label: "明确可量化业务结果", criteria: "给出具体业务结果数据（涨粉、自然流量、留资、转化率、ROI 等）" },
          { id: "c2_caliber", label: "数据口径与体量合理", criteria: "交代时间周期、基数规模或投放成本，无明显注水与口径失真" },
          { id: "c3_business_value", label: "超越纯虚荣指标", criteria: "不仅谈阅读/曝光量，能落到线索、转化、留存、复购或客户商业价值" },
          { id: "c4_relevance", label: "成果与目标岗位可迁移", criteria: "案例中沉淀的受众洞察、内容/渠道方法论可直接服务 GEO 运营" },
          { id: "br_standout", label: "行业级标杆战绩", criteria: "做出显著超越行业均值或可公开查验的代表性增长/爆款/商业化成果", bar_raiser: true },
        ],
      },
    ],
  },
  project: {
    label: "项目管理与交付运营",
    ops: [
      {
        label: "目标拆解与推动协作",
        focus: "多角色协作推进、客户/业务需求对齐与个人主导动作",
        s5: "能把复杂客户/业务目标拆解为里程碑，主动推动跨角色协作拿结果，个人动作清晰",
        s3: "具备协作推进经验，但多偏执行跟进或个人主导细节偏薄",
        s1: "缺乏真实跨角色推进案例，或仅做假设性口述",
        checks: [
          { id: "c1_decompose", label: "项目目标与里程碑拆解", criteria: "将宏观或模糊需求拆解为清晰节点、责任人与验收标准" },
          { id: "c2_ownership", label: "个人主导推进（去 We 陷阱）", criteria: "清晰说明自己如何推动卡点解决，而非只讲团队整体完成了项目" },
          { id: "c3_stakeholder", label: "多角色/客户对齐动作", criteria: "讲清与甲方/内容/技术/销售等多方冲突或需求变更时的具体协调做法" },
          { id: "c4_past_star", label: "基于真实过往案例", criteria: "基于真实发生过的项目推进实例，而非假设性拆解" },
          { id: "br_complex", label: "高复杂度项目端到端交付", criteria: "主导多方利益博弈或高压紧急交付并建立长效协作机制", bar_raiser: true },
        ],
      },
      {
        label: "不确定中推进与失败复盘",
        focus: "面对模糊目标/风险变化时的破局能力与 Q2 失败复盘深度",
        s5: "目标模糊时能主动定义边界并小步验证推进，Q2 失败复盘直指流程根因并沉淀防呆机制",
        s3: "能在指导下应对变化，复盘有一定意识但缺少机制沉淀",
        s1: "遇模糊停滞、依赖明确指令，或回避失败复盘",
        checks: [
          { id: "c1_ambiguity", label: "模糊场景主动破局", criteria: "需求不清或资源变动时主动做假设验证与路径收敛，而非被动等待" },
          { id: "c2_risk_control", label: "风险预警与纠偏闭环", criteria: "提前识别进度/质量风险并采取具体纠偏动作，最终验证效果" },
          { id: "c3_failure_depth", label: "Q2 失败复盘诚实深刻", criteria: "直面项目延期/不达预期中的自身管理漏洞，不甩锅外部" },
          { id: "c4_sop_upgrade", label: "复盘沉淀为交付机制", criteria: "失败后形成了具体的排期、验收、沟通或客户管理改进机制" },
          { id: "br_zero_to_one", label: "从 0 到 1 搭建交付体系", criteria: "在全新业务中跑通标准化交付 SOP 并支持多客户并发复制", bar_raiser: true },
        ],
      },
      {
        label: "交付成果含金量与跨角色价值",
        focus: "所负责项目的业务交付体量、客户满意/续费或运营结果",
        s5: "项目成果量化清晰（交付效率、客户续费/增购、流量或营收目标达成），个人贡献可核实",
        s3: "按期完成交付但缺乏业务结果数据或体量偏小",
        s1: "无清晰交付结果或仅有过程描述",
        checks: [
          { id: "c1_quantified", label: "清晰量化交付成果", criteria: "给出项目周期、规模、按期交付率或业务 KPI 达成数据" },
          { id: "c2_business_outcome", label: "关注最终业务结果", criteria: "不仅关注“按时上线”，更关注客户/业务方真实收益与反馈" },
          { id: "c3_caliber", label: "数据与角色口径合理", criteria: "成果体量与个人岗位职级匹配，无夸大冒领" },
          { id: "c4_transfer", label: "可迁移至 GEO 客户交付", criteria: "其客户沟通、内容/数据交付管控经验可直接服务 GEO 项目运营" },
          { id: "br_impact", label: "标杆级客户/商业结果", criteria: "带出高复购/标杆客户案例或显著提升团队整体人效与利润率", bar_raiser: true },
        ],
      },
    ],
  },
  data: {
    label: "数据分析与增长评估",
    ops: [
      {
        label: "数据驱动决策与拆解",
        focus: "用指标体系发现业务问题并驱动具体运营动作",
        s5: "能搭建清晰指标体系定位关键瓶颈，并亲自推动业务落地改变决策",
        s3: "会取数看报表，但决策仍偏经验或止步于输出分析报告",
        s1: "数据意识薄弱，仅有概念性描述",
        checks: [
          { id: "c1_metric_tree", label: "清晰业务指标拆解", criteria: "围绕核心业务目标拆解漏斗/因子指标，而非罗列无关数据" },
          { id: "c2_insight", label: "从数据发现反常识问题", criteria: "通过归因/对比定位出真正影响增长或转化的核心异常点" },
          { id: "c3_action_driven", label: "推动业务落地行动", criteria: "分析结论直接转化为具体内容、投放或产品调整动作（非只交 PPT）" },
          { id: "c4_past_star", label: "基于真实过往案例", criteria: "基于真实项目数据与工具实操，而非假设性推演" },
          { id: "br_framework", label: "搭建全链路评估体系", criteria: "独立设计业务核心监测指标与自动化看板，成为团队决策中枢", bar_raiser: true },
        ],
      },
      {
        label: "分析验证与失败复盘闭环",
        focus: "分析→行动→实验验证闭环与 Q2 误判/失败复盘",
        s5: "跑完“分析→行动→A/B 或归因验证”完整闭环，Q2 能诚实复盘归因失误并升级分析方法",
        s3: "有分析与建议，但缺少上线后的效果回测验证",
        s1: "仅静态描述数据，无验证闭环也无真实复盘",
        checks: [
          { id: "c1_experiment", label: "严谨效果验证方法", criteria: "使用对照组、A/B 测试或口径一致的前后对比验证动作真实收益" },
          { id: "c2_iterate", label: "基于验证结果继续调优", criteria: "根据反馈数据完成至少一轮二次策略修正" },
          { id: "c3_failure_depth", label: "Q2 失败复盘直指根因", criteria: "复盘指标口径误差、归因偏差或推动落地的真实教训" },
          { id: "c4_method_upgrade", label: "复盘沉淀分析规范", criteria: "失败后补齐了数据校验、口径定义或业务对齐机制" },
          { id: "br_auto_loop", label: "自动化监测与预警闭环", criteria: "用脚本/BI/AI 自动抓取分析并触发运营调优动作", bar_raiser: true },
        ],
      },
      {
        label: "数据表达与业务影响力",
        focus: "用数据讲清复杂业务结论并产生可量化商业影响",
        s5: "能把复杂数据转化为非技术同事/客户秒懂的行动建议，并带来明确量化业务收益",
        s3: "能讲清数据逻辑但偏冗长或业务转化成果有限",
        s1: "数据表达混乱、口径矛盾或无实际业务影响",
        checks: [
          { id: "c1_clarity", label: "结论先行且面向业务", criteria: "能把复杂分析翻译为客户/运营团队听得懂的结论与建议" },
          { id: "c2_quantified", label: "明确业务量化收益", criteria: "给出分析驱动落地后带来的转化、成本或效率提升数据" },
          { id: "c3_caliber", label: "数据口径严谨可信", criteria: "样本量、周期、对比基线交代清楚，无虚夸" },
          { id: "c4_transfer", label: "适配 GEO 可见度复盘", criteria: "分析与汇报能力可直接用于 GEO 品牌提及率/引用率客户复盘" },
          { id: "br_executive", label: "高价值决策影响", criteria: "分析结论直接促成关键业务转向、预算重配或大客户续约", bar_raiser: true },
        ],
      },
    ],
  },
};

export function standardFor(key: DimensionKey, track: OpsTrack): Standard {
  if (key === "ops_1") return TRACKS[track].ops[0];
  if (key === "ops_2") return TRACKS[track].ops[1];
  if (key === "ops_3") return TRACKS[track].ops[2];
  return FIXED[key];
}

export const SLOT_LABELS_V1: Record<string, string> = {
  Q1: "案例真实性",
  Q2: "替代劳动比例",
  Q3: "工具化程度",
  Q4: "拆解思路",
  Q5: "迭代与优化",
  Q6: "边界认知",
  Q7: "运营强项",
  Q8: "强项深挖",
  Q9: "学习与重构",
  Q10: "岗位理解",
};

export const SLOT_LABELS: Record<string, string> = {
  Q1: "代表成功项目",
  Q2: "失败复盘收获",
  Q3: "AI 工具全景",
  Q4: "AI 落地提效",
  Q5: "AI 迭代与边界",
  Q6: "增长投放与强项",
  Q7: "业务强项深挖",
  Q8: "GEO 认知与经验",
  Q9: "GEO 场景推演",
  Q10: "学习迁移与定位",
};

/** 按面试协议版本返回对应题位标签，兼容历史 2026-12-06.* 与新版 2026-12-07+ 记录 */
export function slotLabelsFor(briefVersion?: string): Record<string, string> {
  return isV1Brief(briefVersion) ? SLOT_LABELS_V1 : SLOT_LABELS;
}

/** 评分提示词使用的完整 v2.1 原子评分表（支持岗位级自定义权重与指引） */
export function rubricFor(track: OpsTrack, briefVersion?: string, jobRubricConfig?: JobRubricConfig | null) {
  const dims = resolveDimensions(jobRubricConfig);
  return {
    scoring_version: SCORING_VERSION,
    ops_track: track,
    ops_track_label: TRACKS[track].label,
    evidence_tiers: EVIDENCE_TIER_META,
    domain_fit_taxonomy: jobRubricConfig?.domain_taxonomy_note
      ? { custom_note: jobRubricConfig.domain_taxonomy_note, default_tiers: GEO_DOMAIN_FIT_TAXONOMY }
      : GEO_DOMAIN_FIT_TAXONOMY,
    dimensions: DIMENSION_KEYS.map((key) => {
      const std = standardFor(key, track);
      const customNote = jobRubricConfig?.dimension_notes?.[key];
      return {
        key,
        module: MODULE_LABEL[dims[key].module],
        weight: dims[key].weight,
        evidence_slots: slotsFor(key, briefVersion),
        label: std.label,
        focus: customNote ? `${std.focus}（岗位补充：${customNote}）` : std.focus,
        checks: std.checks,
      };
    }),
  };
}
