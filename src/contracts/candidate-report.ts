import { z } from "zod";
import type { RejectStage } from "./funnel.js";

export type SmsTemplateMode = "link" | "nolink";

export type SmsNotificationStatus =
  | "scheduled"
  | "sending"
  | "sent"
  | "delivered"
  | "failed"
  | "cancelled"
  | "skipped_no_phone"
  | "skipped_not_scored"
  | "blocked_injection"
  | "dry_run";

export type CandidateReportStatus = "generating" | "ready" | "failed";
export type ReportFeedbackRating = "helpful" | "warm" | "neutral";

export const COOP_TAG_VALUES = ["new_role", "project", "workflow", "community"] as const;
export type CoopTag = (typeof COOP_TAG_VALUES)[number];

export const COOP_TAG_LABELS: Record<CoopTag, string> = {
  new_role: "契合新岗位优先联系",
  project: "GEO 内容 / 增长项目合作",
  workflow: "AI 工作流共建交流",
  community: "行业分享与线下交流",
};

export interface SmsReportConfigStored {
  enabled: boolean;
  dry_run: boolean;
  access_key_id: string;
  access_key_secret_enc: string;
  sign_name: string;
  template_code: string;
  template_mode: SmsTemplateMode;
  endpoint: string;
  report_domain: string;
  delay_minutes: number;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  quiet_resume: string;
  trigger_stages: RejectStage[];
  daily_limit: number;
  receipt_check_minutes: number;
  show_percentage: boolean;
  lookup_require_last4_on_name: boolean;
  allow_report_on_agent_done: boolean;
}

export interface PublicSmsReportConfig extends Omit<SmsReportConfigStored, "access_key_secret_enc"> {
  access_key_id_mask: string;
  has_access_key_secret: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

export const DEFAULT_SMS_REPORT_CONFIG: SmsReportConfigStored = {
  enabled: false,
  dry_run: true,
  access_key_id: "",
  access_key_secret_enc: "",
  sign_name: "JobAI",
  template_code: "",
  template_mode: "link",
  endpoint: "dysmsapi.aliyuncs.com",
  report_domain: "",
  delay_minutes: 45,
  quiet_hours_enabled: true,
  quiet_start: "21:00",
  quiet_end: "09:00",
  quiet_resume: "09:30",
  trigger_stages: ["agent_done"],
  daily_limit: 200,
  receipt_check_minutes: 15,
  show_percentage: true,
  lookup_require_last4_on_name: false,
  allow_report_on_agent_done: false,
};

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ALIYUN_ENDPOINT_RE = /^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.aliyuncs\.com\/?$/i;

export const SmsReportConfigPatchSchema = z.object({
  enabled: z.boolean().optional(),
  dry_run: z.boolean().optional(),
  access_key_id: z.string().trim().max(128).optional(),
  access_key_secret: z.string().trim().max(256).optional(),
  sign_name: z.string().trim().min(1, "请填写短信签名").max(32).optional(),
  template_code: z.string().trim().max(64).optional(),
  template_mode: z.enum(["link", "nolink"]).optional(),
  endpoint: z
    .string()
    .trim()
    .max(128)
    .refine((v) => !v || ALIYUN_ENDPOINT_RE.test(v), "仅允许阿里云官方域名（*.aliyuncs.com）")
    .optional(),
  report_domain: z.string().trim().max(128).optional(),
  delay_minutes: z.coerce.number().int().min(1).max(60).optional(),
  quiet_hours_enabled: z.boolean().optional(),
  quiet_start: z.string().regex(HHMM_RE, "免打扰开始时间格式为 HH:mm").optional(),
  quiet_end: z.string().regex(HHMM_RE, "免打扰结束时间格式为 HH:mm").optional(),
  quiet_resume: z.string().regex(HHMM_RE, "顺延发送时间格式为 HH:mm").optional(),
  trigger_stages: z.array(z.enum(["agent_done", "first_pending", "first_done", "second_round"])).min(1).optional(),
  daily_limit: z.coerce.number().int().min(1).max(10000).optional(),
  receipt_check_minutes: z.coerce.number().int().min(5).max(120).optional(),
  show_percentage: z.boolean().optional(),
  lookup_require_last4_on_name: z.boolean().optional(),
  allow_report_on_agent_done: z.boolean().optional(),
});

export interface CandidateReportModuleCard {
  key: "ai" | "ops" | "thinking";
  label: string;
  color: string;
  soft: string;
  pct: number;
  tier: string;
  note: string;
}

export interface CandidateReportDimensionItem {
  key: string;
  module: "ai" | "ops" | "thinking";
  label: string;
  full_label: string;
  pct: number;
  bench_pct: number | null;
  keyword: string;
  note: string;
  quote: string;
}

export interface CandidateReportPacingItem {
  slot: string;
  name: string;
  secs: number | null;
  mode: "text" | "voice" | "unknown";
  skipped: boolean;
}

export interface CandidateReportHighlight {
  num: string;
  title: string;
  detail: string;
  quote: string;
}

export interface CandidateReportGrowthTip {
  title: string;
  action: string;
}

export interface CandidateReportStageConclusion {
  stage_label: string;
  tone: "warm" | "progress" | "hired" | "pending";
  headline: string;
  summary: string[];
  strengths_tags: string[];
  role_focus_note: string;
}

/** 面向候选人的个人 AI 初面评估报告（与后台内部风控/扣分/反证字段完全隔离） */
export interface CandidateReportPayload {
  schema_version: "candidate_report.v1";
  generated_at: string;
  generated_for_status?: string;
  generated_for_rejected_stage?: string | null;
  candidate_name: string;
  job_id: string;
  job_title: string;
  host_name: string;
  host_title: string;
  track_label: string;
  client_product: string;
  duration_seconds: number | null;
  answered_count: number;
  total_questions: number;
  archetype_title: string;
  stage_conclusion?: CandidateReportStageConclusion;
  opening_paragraphs: string[];
  modules: CandidateReportModuleCard[];
  dimensions: CandidateReportDimensionItem[];
  pacing: CandidateReportPacingItem[];
  pacing_insight: string;
  highlights: CandidateReportHighlight[];
  growth_tips?: CandidateReportGrowthTip[];
  closing_note: string;
}

/** LLM 生成候选人报告的严格输出 Schema */
export const CandidateReportAiDraftSchema = z.object({
  archetype_title: z.string().trim().min(2).max(24),
  opening_paragraphs: z.array(z.string().trim().min(10).max(240)).min(1).max(3).optional().default([]),
  stage_headline: z.string().trim().min(6).max(60).optional(),
  stage_summary: z.array(z.string().trim().min(10).max(260)).min(1).max(2).optional(),
  role_focus_note: z.string().trim().max(180).optional(),
  module_notes: z.object({
    ai: z.string().trim().min(8).max(160),
    ops: z.string().trim().min(8).max(160),
    thinking: z.string().trim().min(8).max(160),
  }),
  dimension_notes: z.array(
    z.object({
      key: z.string().trim().min(1),
      keyword: z.string().trim().min(2).max(14),
      note: z.string().trim().min(8).max(160),
    }),
  ),
  pacing_insight: z.string().trim().min(8).max(180),
  highlights: z
    .array(
      z.object({
        title: z.string().trim().min(4).max(40),
        detail: z.string().trim().min(10).max(180),
        quote: z.string().trim().max(160).optional().default(""),
      }),
    )
    .min(2)
    .max(3),
  growth_tips: z
    .array(
      z.object({
        title: z.string().trim().min(4).max(50),
        action: z.string().trim().min(12).max(240),
      }),
    )
    .max(3)
    .optional()
    .default([]),
  closing_note: z.string().trim().min(10).max(200),
});

export type CandidateReportAiDraft = z.infer<typeof CandidateReportAiDraftSchema>;

export const CoopInterestBodySchema = z.object({
  interested: z.boolean().default(true),
  tags: z.array(z.enum(COOP_TAG_VALUES)).max(4).default([]),
  note: z.string().trim().max(300).optional().default(""),
});

export const ReportFeedbackBodySchema = z.object({
  rating: z.enum(["helpful", "warm", "neutral"]),
  note: z.string().trim().max(240).optional().default(""),
});

export const ResultLookupBodySchema = z.object({
  query: z.string().trim().min(1, "请输入姓名或手机号").max(40),
  verifier: z.string().trim().max(24).optional().default(""),
});
