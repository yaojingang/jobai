import fs from "node:fs";
import path from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { SCHEMA_DIR } from "../paths.js";
import type { OpsTrack } from "./rubric.js";

export interface QaItem {
  slot: string;
  question: string;
  answer: string;
  input_mode?: "voice" | "text" | "unknown";
  asked_at?: string;
  answered_at?: string;
  status: "answered" | "skipped";
  follow_ups?: { question: string; answer: string }[];
}

export interface SubmissionResume {
  status?: "provided" | "skipped" | "already_on_file";
  source?: "uploaded_attachment" | "file_extracted" | "chat_text";
  filename?: string;
  mime_type?: string;
  content?: string;
  attachment_id?: number;
  char_count?: number;
  note?: string;
}

export interface TranscriptEntry {
  role: "assistant" | "user";
  content: string;
  timestamp?: string;
}

export interface Submission {
  schema: "jobai.interview.v1";
  code: string;
  nonce?: string;
  brief_version: string;
  client: { product: string; model?: string; channel: "mcp" | "http" | "paste" };
  candidate: { name: string; contact: string; education?: string };
  context: { consent: boolean; source: "memory" | "self_intro"; summary: string };
  qa: QaItem[];
  ops_track: OpsTrack;
  supplements?: {
    works?: { url: string; note?: string }[];
    geo_seo_automation?: string;
    message?: string;
    questions_for_host?: string;
  };
  resume?: SubmissionResume;
  transcript?: TranscriptEntry[];
  started_at?: string;
  ended_at?: string;
  confirmed_by_candidate: true;
}

export const SUBMISSION_SCHEMA_PATH = path.join(SCHEMA_DIR, "interview-submission.v1.json");
const schema = JSON.parse(fs.readFileSync(SUBMISSION_SCHEMA_PATH, "utf8"));

// ajv-formats 是 CJS 包，ESM 下默认导出可能多包一层
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as (
  ajv: Ajv2020,
) => void;

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateFn = ajv.compile<Submission>(schema);

export interface FieldError {
  path: string;
  message: string;
}

export type ValidationResult = { ok: true; value: Submission } | { ok: false; errors: FieldError[] };

const SLOTS = ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10"];

export function validateSubmission(input: unknown): ValidationResult {
  if (!validateFn(input)) {
    const errors = (validateFn.errors ?? []).slice(0, 20).map((e) => ({
      path: e.instancePath || "/",
      message:
        e.keyword === "additionalProperties"
          ? `不允许的字段 ${(e.params as { additionalProperty: string }).additionalProperty}`
          : (e.message ?? "格式不正确"),
    }));
    return { ok: false, errors };
  }
  const value = input;
  const order = value.qa.map((q) => q.slot);
  if (order.join(",") !== SLOTS.join(",")) {
    return { ok: false, errors: [{ path: "/qa", message: "qa 必须按 Q1 到 Q10 的顺序各出现一次" }] };
  }
  const missing = value.qa.findIndex((q) => q.status === "answered" && !q.answer.trim());
  if (missing >= 0) {
    return { ok: false, errors: [{ path: `/qa/${missing}/answer`, message: "已回答的题目缺少回答内容" }] };
  }
  return { ok: true, value };
}
