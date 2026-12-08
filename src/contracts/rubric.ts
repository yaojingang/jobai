// 依据《运营面试流程+面试评分表》。权重合计 100，运营能力只评候选人选择的一个方向。

export type OpsTrack = "content_growth" | "project" | "data";
export type Module = "ai" | "ops" | "thinking";

export const DIMENSION_KEYS = [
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
export type DimensionKey = (typeof DIMENSION_KEYS)[number];

export interface Standard {
  label: string;
  focus: string;
  s5: string;
  s3: string;
  s1: string;
}

interface DimensionDef {
  module: Module;
  weight: number;
  slots: string[];
}

export const DIMENSIONS_V1_SLOTS: Record<DimensionKey, string[]> = {
  ai_case_authenticity: ["Q1"],
  ai_toolization: ["Q3"],
  ai_labor_replacement: ["Q2"],
  ai_iteration: ["Q5"],
  ai_boundary: ["Q6"],
  ops_1: ["Q7", "Q8"],
  ops_2: ["Q8"],
  ops_3: ["Q7", "Q8"],
  learning_drive: ["Q9"],
  restructuring: ["Q2", "Q4", "Q10"],
  expression_logic: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10"],
};

export const DIMENSIONS: Record<DimensionKey, DimensionDef> = {
  ai_case_authenticity: { module: "ai", weight: 10, slots: ["Q3", "Q4"] },
  ai_toolization: { module: "ai", weight: 15, slots: ["Q3", "Q4"] },
  ai_labor_replacement: { module: "ai", weight: 10, slots: ["Q4"] },
  ai_iteration: { module: "ai", weight: 10, slots: ["Q5"] },
  ai_boundary: { module: "ai", weight: 5, slots: ["Q5"] },
  ops_1: { module: "ops", weight: 10, slots: ["Q1", "Q6", "Q7"] },
  ops_2: { module: "ops", weight: 10, slots: ["Q1", "Q2", "Q7"] },
  ops_3: { module: "ops", weight: 10, slots: ["Q1", "Q6", "Q7"] },
  learning_drive: { module: "thinking", weight: 7, slots: ["Q2", "Q8", "Q10"] },
  restructuring: { module: "thinking", weight: 7, slots: ["Q4", "Q9", "Q10"] },
  expression_logic: { module: "thinking", weight: 6, slots: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10"] },
};

export function isV1Brief(briefVersion?: string): boolean {
  return Boolean(briefVersion && briefVersion.startsWith("2026-12-06"));
}

export function slotsFor(key: DimensionKey, briefVersion?: string): string[] {
  return isV1Brief(briefVersion) ? DIMENSIONS_V1_SLOTS[key] : DIMENSIONS[key].slots;
}

const FIXED: Record<Exclude<DimensionKey, "ops_1" | "ops_2" | "ops_3">, Standard> = {
  ai_case_authenticity: {
    label: "案例真实性",
    focus: "是否有具体、可验证的 AI 应用案例",
    s5: "案例具体，有前后数据对比，可提供截图/流程证明",
    s3: "有案例但描述模糊，缺乏细节",
    s1: "无案例或案例明显虚假",
  },
  ai_toolization: {
    label: "工具化程度",
    focus: "是否将 AI 做成可复用工具/流程",
    s5: "已形成工具/脚本/流程，可长期复用，代码或流程图清晰",
    s3: "仅使用现成工具，无自定义流程",
    s1: "仅使用对话式 AI，无工具化意识",
  },
  ai_labor_replacement: {
    label: "替代劳动比例",
    focus: "AI 替代重复劳动的比例",
    s5: "替代 50% 以上重复劳动，且持续生效",
    s3: "替代 30% 左右，效果一般",
    s1: "替代极少或仅一次性使用",
  },
  ai_iteration: {
    label: "迭代与优化",
    focus: "是否有持续迭代优化过程",
    s5: "有 2 次以上迭代，能清晰说明优化点与效果提升",
    s3: "有 1 次优化，但描述简单",
    s1: "无迭代，仅一次性使用",
  },
  ai_boundary: {
    label: "边界认知",
    focus: "是否清楚 AI 能力边界与人工兜底场景",
    s5: "能明确说出 AI 在该场景的局限与人工干预点",
    s3: "知道有局限，但说不清何时需人工",
    s1: "认为 AI 万能，无边界意识",
  },
  learning_drive: {
    label: "学习自驱力",
    focus: "是否主动学习新工具并转化为工作结果",
    s5: "主动学习新工具并转化为工作结果",
    s3: "学习较被动，需外部推动",
    s1: "不愿学习新事物",
  },
  restructuring: {
    label: "重构意识",
    focus: "是否主动用 AI/新方法重构工作流程",
    s5: "主动用 AI/新方法重构工作流程",
    s3: "仅优化局部，未重构整体",
    s1: "沿用旧方法，无重构意愿",
  },
  expression_logic: {
    label: "表达与逻辑",
    focus: "是否能清晰阐述思考路径",
    s5: "能清晰阐述思考路径，逻辑严谨",
    s3: "表达基本清楚，但逻辑有跳跃",
    s1: "表达混乱，思考不清晰",
  },
};

export const TRACKS: Record<OpsTrack, { label: string; ops: [Standard, Standard, Standard] }> = {
  content_growth: {
    label: "内容/增长/用户/渠道运营",
    ops: [
      { label: "目标与拆解", focus: "目标与拆解", s5: "目标清晰，拆解到可执行动作，有数据支撑", s3: "有目标但拆解较笼统", s1: "目标模糊，无拆解" },
      { label: "系统优化能力", focus: "系统优化能力", s5: "有完整的优化闭环（分析→行动→验证）", s3: "有优化动作但未形成闭环", s1: "无优化意识" },
      { label: "案例亮点", focus: "案例亮点", s5: "案例成果突出，可量化（如转化率+30%）", s3: "有案例但效果一般", s1: "无典型案例" },
    ],
  },
  project: {
    label: "项目管理",
    ops: [
      { label: "推动协作", focus: "推动协作", s5: "能有效推动多角色协作，有协调案例", s3: "能协调但效果一般", s1: "缺乏协作经验" },
      { label: "不确定中推进", focus: "不确定中推进", s5: "在模糊目标下仍能拆解推进，有成果", s3: "需明确指令才能推进", s1: "遇到模糊就停滞" },
      { label: "跨角色沟通", focus: "跨角色沟通", s5: "能清晰对齐各方需求，有成功案例", s3: "沟通基本顺畅但效率一般", s1: "沟通障碍多" },
    ],
  },
  data: {
    label: "数据分析",
    ops: [
      { label: "数据驱动决策", focus: "数据驱动决策", s5: "能用数据发现问题和驱动行动，有案例", s3: "会看数据但决策依赖经验", s1: "数据意识弱" },
      { label: "分析闭环", focus: "分析闭环", s5: "完成“分析→行动→验证”完整闭环", s3: "有分析但未验证结果", s1: "仅描述数据，无行动" },
      { label: "数据表达", focus: "数据表达", s5: "能用数据讲清复杂问题，可视化清晰", s3: "能讲清但表达较冗长", s1: "数据表达混乱" },
    ],
  },
};

export function standardFor(key: DimensionKey, track: OpsTrack): Standard {
  if (key === "ops_1") return TRACKS[track].ops[0];
  if (key === "ops_2") return TRACKS[track].ops[1];
  if (key === "ops_3") return TRACKS[track].ops[2];
  return FIXED[key];
}

export const MODULE_LABEL: Record<Module, string> = { ai: "AI 应用能力", ops: "运营能力", thinking: "思考与适应" };
export const MODULE_MAX: Record<Module, number> = { ai: 50, ops: 30, thinking: 20 };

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

/** 按面试协议版本返回对应题位标签，兼容历史 2026-12-06.* 与新版 2026-12-07.* 记录 */
export function slotLabelsFor(briefVersion?: string): Record<string, string> {
  return isV1Brief(briefVersion) ? SLOT_LABELS_V1 : SLOT_LABELS;
}

/** 评分提示词使用的完整评分表（按协议版本同步输出对应的主要证据题位） */
export function rubricFor(track: OpsTrack, briefVersion?: string) {
  return {
    ops_track: track,
    ops_track_label: TRACKS[track].label,
    dimensions: DIMENSION_KEYS.map((key) => ({
      key,
      module: MODULE_LABEL[DIMENSIONS[key].module],
      weight: DIMENSIONS[key].weight,
      evidence_slots: slotsFor(key, briefVersion),
      ...standardFor(key, track),
    })),
  };
}
