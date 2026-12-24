import { describe, expect, it } from "vitest";
import { buildDailyReportCard, type DailyReportData } from "../../src/services/feishu.js";

describe("buildDailyReportCard", () => {
  it("builds a Feishu Card JSON 2.0 daily report with KPI grid, funnel, dimensions, VChart trend, and top candidates", () => {
    const data: DailyReportData = {
      date: "2026-12-15",
      today_issued: 4,
      today_submitted: 2,
      today_priority: 2,
      week_submitted: 6,
      prev_week_submitted: 2,
      total_submitted: 8,
      total_candidates: 19,
      resume_pending_count: 11,
      total_issued: 14,
      total_priority: 6,
      avg_total: 80,
      avg_resume_score: 82,
      avg_ai: 39,
      avg_ops: 23,
      avg_thinking: 16.5,
      pending: 3,
      needs_review: 3,
      invited: 2,
      hired: 0,
      rejected: 3,
      top_candidates: [
        {
          session_id: 19,
          name: "林晓",
          total: 100,
          client: "Trae",
          recommendation: "优先约面",
          resume_score: 88,
          track: "project",
          review_status: "new",
        },
        {
          session_id: 18,
          name: "陈明",
          total: 100,
          client: "Gemini",
          recommendation: "优先约面",
          resume_score: 85,
          track: "content_growth",
          review_status: "invite",
        },
      ],
      upcoming_schedules: [
        {
          candidate_name: "陈明",
          title: "GEO 运营复试 - 陈明",
          start_at: "2026-12-15T06:00:00.000Z",
          interviewer_name: "招聘负责人",
          location: "飞书视频会议",
          sync_status: "synced",
        },
      ],
      daily_trend: [
        { date: "2026-12-14", issued: 0, submitted: 0, priority: 0, avg_total: null },
        { date: "2026-12-15", issued: 4, submitted: 2, priority: 2, avg_total: 97 },
      ],
      agent_distribution: [
        { agent: "Trae", count: 1, avg_total: 100, priority_count: 1 },
        { agent: "Gemini", count: 1, avg_total: 100, priority_count: 1 },
      ],
      track_distribution: [
        { track: "project", count: 4, avg_total: 82 },
        { track: "content_growth", count: 4, avg_total: 79 },
      ],
      score_buckets: [
        { bucket: "90-100", count: 4 },
        { bucket: "80-89", count: 1 },
        { bucket: "70-79", count: 1 },
        { bucket: "60-69", count: 0 },
        { bucket: "<60", count: 2 },
      ],
      admin_url: "https://jobai.example.com/admin",
    };

    const payload = buildDailyReportCard(data);
    expect(payload.msg_type).toBe("interactive");
    expect(payload.card.schema).toBe("2.0");
    expect(payload.card.header.title.content).toBe("JobAI 招聘日报 · 2026-12-15");
    expect(payload.card.header.subtitle.content).toContain("今日提交 2 人");
    expect(payload.card.header.text_tag_list.length).toBeGreaterThanOrEqual(2);

    const elements = payload.card.body.elements as Record<string, unknown>[];
    const chartEl = elements.find((e) => e.tag === "chart") as
      | { chart_spec?: { type?: string; data?: { values?: unknown[] }; axes?: { tick?: { tickStep?: number } }[] } }
      | undefined;
    expect(chartEl).toBeDefined();
    expect(chartEl?.chart_spec?.type).toBe("line");
    expect(chartEl?.chart_spec?.data?.values).toHaveLength(6);
    expect(chartEl?.chart_spec?.axes?.[0]?.tick?.tickStep).toBe(1);

    const tableEl = elements.find((e) => e.tag === "table") as { rows?: unknown[] } | undefined;
    expect(tableEl).toBeDefined();
    expect(tableEl?.rows).toHaveLength(2);

    const serialized = JSON.stringify(payload);
    expect(serialized).toContain("环比 +200%");
    expect(serialized).toContain("AI **39**/50");
    expect(serialized).toContain("林晓");
    expect(serialized).toContain("https://jobai.example.com/admin#c=19");
    expect(serialized).toContain("已同步日历");
  });

  it("handles minimal data gracefully without optional trend or distribution fields", () => {
    const payload = buildDailyReportCard({
      date: "2026-12-15",
      today_issued: 0,
      today_submitted: 0,
      today_priority: 0,
      week_submitted: 0,
      total_submitted: 0,
      avg_total: null,
      pending: 0,
      needs_review: 0,
      invited: 0,
      hired: 0,
      top_candidates: [],
      upcoming_schedules: [],
      admin_url: "https://jobai.example.com/admin",
    });

    expect(payload.card.schema).toBe("2.0");
    const elements = payload.card.body.elements as Record<string, unknown>[];
    expect(elements.some((e) => e.tag === "chart")).toBe(false);
    expect(JSON.stringify(payload)).toContain("待处理已清零");
  });
});
