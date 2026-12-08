import { z } from "zod";
import { DIMENSION_KEYS } from "./rubric.js";

export const LLM_FLAGS = [
  "generic_answers",
  "inconsistent",
  "exaggerated_numbers",
  "possible_ai_written",
  "missing_case",
] as const;

/** 评分模型输出结构。JSON Schema 用于结构化输出，zod 用于落库前校验。 */
export const ScoreOutputJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "dimensions",
    "ops_track_confirmed",
    "highlights",
    "concerns",
    "flags",
    "bonus",
    "live_interview_questions",
    "summary",
  ],
  properties: {
    dimensions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "score", "evidence", "reason"],
        properties: {
          key: { type: "string", enum: [...DIMENSION_KEYS] },
          score: { type: "integer", enum: [1, 2, 3, 4, 5] },
          evidence: { type: "array", items: { type: "string" } },
          reason: { type: "string" },
        },
      },
    },
    ops_track_confirmed: { type: "string", enum: ["content_growth", "project", "data"] },
    highlights: { type: "array", items: { type: "string" } },
    concerns: { type: "array", items: { type: "string" } },
    flags: { type: "array", items: { type: "string", enum: [...LLM_FLAGS] } },
    bonus: {
      type: "object",
      additionalProperties: false,
      required: ["geo", "seo", "automation", "note"],
      properties: {
        geo: { type: "boolean" },
        seo: { type: "boolean" },
        automation: { type: "boolean" },
        note: { type: "string" },
      },
    },
    live_interview_questions: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
  },
} as const;

export const ScoreOutputSchema = z
  .object({
    dimensions: z.array(
      z.object({
        key: z.enum(DIMENSION_KEYS),
        score: z.number().int().min(1).max(5),
        evidence: z.array(z.string()),
        reason: z.string(),
      }),
    ),
    ops_track_confirmed: z.enum(["content_growth", "project", "data"]),
    highlights: z.array(z.string()),
    concerns: z.array(z.string()),
    flags: z.array(z.enum(LLM_FLAGS)),
    bonus: z.object({ geo: z.boolean(), seo: z.boolean(), automation: z.boolean(), note: z.string() }),
    live_interview_questions: z.array(z.string()),
    summary: z.string(),
  })
  .superRefine((v, ctx) => {
    const keys = v.dimensions.map((d) => d.key);
    const missing = DIMENSION_KEYS.filter((k) => !keys.includes(k));
    if (missing.length || keys.length !== DIMENSION_KEYS.length) {
      ctx.addIssue({ code: "custom", message: `维度必须各出现一次，缺少：${missing.join(", ") || "无"}，共 ${keys.length} 项` });
    }
  });

export type ScoreOutput = z.infer<typeof ScoreOutputSchema>;
