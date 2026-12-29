import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { decrypt } from "./crypto.js";
import { EFFECTIVE_STAGE_SQL } from "../contracts/funnel.js";
import {
  buildCard,
  buildDailyReportCard,
  buildInterviewScheduledCard,
  createFeishuCalendarEvent,
  sendWebhook,
  type DailyReportData,
  type FetchFn,
  type ScoreCard,
} from "./feishu.js";

export interface BotRecord {
  id: number;
  name: string;
  webhook_url: string;
  webhook_secret_enc: string | null;
  app_id: string | null;
  app_secret_enc: string | null;
  calendar_id: string | null;
  enabled: boolean;
  notify_on_score: boolean;
  daily_report_enabled: boolean;
  daily_report_time: string;
  last_daily_report_date: string | null;
  calendar_sync_enabled: boolean;
}

export function decryptOptional(enc: string | null | undefined, key: string): string | undefined {
  if (!enc) return undefined;
  try {
    return decrypt(enc, key);
  } catch {
    return undefined;
  }
}

export function shanghaiNow(now = new Date()): { date: string; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hhmm: `${hour}:${get("minute")}`,
  };
}

export async function logBotPush(
  db: Db,
  entry: { botId: number | null; kind: "test" | "daily_report" | "score_card" | "calendar_sync"; status: "ok" | "failed"; summary: string; error?: string; actor?: string },
) {
  await db.query(
    `INSERT INTO bot_push_logs (bot_id, kind, status, summary, error, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.botId, entry.kind, entry.status, entry.summary, entry.error ?? null, entry.actor ?? "系统"],
  );
}

export async function collectDailyReportData(db: Db, publicBaseUrl: string, now = new Date()): Promise<DailyReportData> {
  const { date } = shanghaiNow(now);
  const [summaryRes, topRes, schedRes, trendRes, agentRes, trackRes, bucketRes] = await Promise.all([
    db.query(
      `SELECT
         (SELECT count(*) FROM sessions WHERE status <> 'pending_claim' AND (timezone('Asia/Shanghai', issued_at))::date = $1::date)::int AS today_issued,
         (SELECT count(*) FROM submissions WHERE (timezone('Asia/Shanghai', received_at))::date = $1::date)::int AS today_submitted,
         (SELECT count(*) FROM submissions sub JOIN scores sc ON sc.session_id = sub.session_id
            WHERE (timezone('Asia/Shanghai', sub.received_at))::date = $1::date AND sc.recommendation = '优先约面')::int AS today_priority,
         (SELECT count(*) FROM submissions WHERE received_at > now() - interval '7 days')::int AS week_submitted,
         (SELECT count(*) FROM submissions WHERE received_at > now() - interval '14 days' AND received_at <= now() - interval '7 days')::int AS prev_week_submitted,
         (SELECT count(*) FROM submissions)::int AS total_submitted,
         (SELECT count(*) FROM sessions WHERE source = 'resume_upload' OR EXISTS (SELECT 1 FROM submissions sub WHERE sub.session_id = sessions.id))::int AS total_candidates,
         (SELECT count(*) FROM sessions s LEFT JOIN submissions sub ON sub.session_id = s.id LEFT JOIN reviews r ON r.session_id = s.id WHERE (s.source = 'resume_upload' OR sub.session_id IS NOT NULL) AND (${EFFECTIVE_STAGE_SQL}) = 'pending_agent')::int AS resume_pending_count,
         (SELECT count(*) FROM sessions WHERE status <> 'pending_claim')::int AS total_issued,
         (SELECT count(*) FROM scores WHERE recommendation = '优先约面')::int AS total_priority,
         (SELECT round(avg(total))::int FROM scores) AS avg_total,
         (SELECT round(avg(resume_score))::int FROM sessions WHERE resume_score IS NOT NULL) AS avg_resume_score,
         (SELECT round(avg(ai_points)::numeric, 1)::float FROM scores) AS avg_ai,
         (SELECT round(avg(ops_points)::numeric, 1)::float FROM scores) AS avg_ops,
         (SELECT round(avg(thinking_points)::numeric, 1)::float FROM scores) AS avg_thinking,
         (SELECT count(*) FROM sessions s LEFT JOIN submissions sub ON sub.session_id = s.id LEFT JOIN reviews r ON r.session_id = s.id WHERE (s.source = 'resume_upload' OR sub.session_id IS NOT NULL) AND (${EFFECTIVE_STAGE_SQL}) = 'agent_done')::int AS pending,
         (SELECT count(*) FROM scores sc LEFT JOIN reviews r ON r.session_id = sc.session_id WHERE sc.needs_review = true AND r.manual_review_cleared_at IS NULL)::int AS needs_review,
         (SELECT count(*) FROM reviews WHERE status IN ('first_pending', 'first_done', 'second_round'))::int AS invited,
         (SELECT count(*) FROM reviews WHERE status = 'first_pending')::int AS first_pending,
         (SELECT count(*) FROM reviews WHERE status = 'first_done')::int AS first_done,
         (SELECT count(*) FROM reviews WHERE status = 'second_round')::int AS second_round,
         (SELECT count(*) FROM reviews WHERE status = 'hired')::int AS hired,
         (SELECT count(*) FROM reviews WHERE status = 'rejected')::int AS rejected,
         (SELECT count(*) FROM candidate_reports WHERE status = 'ready')::int AS reports_generated,
         (SELECT count(*) FROM sms_notifications WHERE status IN ('sent', 'delivered') AND (timezone('Asia/Shanghai', sent_at))::date = $1::date)::int AS sms_sent_today,
         (SELECT count(*) FROM candidate_reports WHERE coop_interest = true)::int AS coop_interested_count`,
      [date],
    ),
    db.query<{
      session_id: number;
      name: string;
      total: number;
      client: string;
      recommendation: string;
      resume_score: number | null;
      track: string | null;
      review_status: string | null;
      rejected_stage: string | null;
    }>(
      `SELECT s.id AS session_id,
              s.name,
              sc.total,
              COALESCE(NULLIF(trim(sub.raw->'client'->>'product'), ''), NULLIF(trim(s.client_product), ''), '未知 Agent') AS client,
              sc.recommendation,
              s.resume_score,
              COALESCE(sc.llm_output->>'ops_track_confirmed', sub.raw->>'ops_track') AS track,
              (${EFFECTIVE_STAGE_SQL}) AS review_status,
              CASE WHEN r.status = 'rejected' THEN r.rejected_stage ELSE NULL END AS rejected_stage
       FROM sessions s
       JOIN submissions sub ON sub.session_id = s.id
       JOIN scores sc ON sc.session_id = s.id
       LEFT JOIN reviews r ON r.session_id = s.id
       ORDER BY sc.total DESC, s.submitted_at DESC
       LIMIT 5`,
    ),
    db.query<{
      candidate_name: string;
      title: string;
      start_at: string;
      interviewer_name: string;
      location: string | null;
      sync_status: string | null;
    }>(
      `SELECT s.name AS candidate_name, isch.title, isch.start_at, isch.interviewer_name, isch.location, isch.sync_status
       FROM interview_schedules isch
       JOIN sessions s ON s.id = isch.session_id
       WHERE isch.start_at >= now() - interval '2 hours'
         AND isch.start_at <= now() + interval '48 hours'
       ORDER BY isch.start_at ASC
       LIMIT 5`,
    ),
    db.query<{ date: string; issued: number; submitted: number; priority: number; avg_total: number | null }>(
      `WITH days AS (
         SELECT generate_series(
           $1::date - interval '13 days',
           $1::date,
           interval '1 day'
         )::date AS d
       ),
       iss AS (
         SELECT (timezone('Asia/Shanghai', issued_at))::date AS d, count(*)::int AS c
         FROM sessions
         WHERE status <> 'pending_claim' AND issued_at >= now() - interval '15 days'
         GROUP BY 1
       ),
       sub_day AS (
         SELECT (timezone('Asia/Shanghai', sub.received_at))::date AS d,
                count(*)::int AS submitted,
                count(*) FILTER (WHERE sc.recommendation = '优先约面')::int AS priority,
                round(avg(sc.total))::int AS avg_total
         FROM submissions sub
         LEFT JOIN scores sc ON sc.session_id = sub.session_id
         WHERE sub.received_at >= now() - interval '15 days'
         GROUP BY 1
       )
       SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
              COALESCE(iss.c, 0)::int AS issued,
              COALESCE(sub_day.submitted, 0)::int AS submitted,
              COALESCE(sub_day.priority, 0)::int AS priority,
              sub_day.avg_total
       FROM days
       LEFT JOIN iss ON iss.d = days.d
       LEFT JOIN sub_day ON sub_day.d = days.d
       ORDER BY days.d ASC`,
      [date],
    ),
    db.query<{ agent: string; count: number; avg_total: number | null; priority_count: number }>(
      `SELECT COALESCE(NULLIF(trim(sub.raw->'client'->>'product'), ''), NULLIF(trim(s.client_product), ''), '未知 Agent') AS agent,
              count(*)::int AS count,
              round(avg(sc.total))::int AS avg_total,
              count(*) FILTER (WHERE sc.recommendation = '优先约面')::int AS priority_count
       FROM sessions s
       JOIN submissions sub ON sub.session_id = s.id
       LEFT JOIN scores sc ON sc.session_id = s.id
       GROUP BY 1
       ORDER BY count DESC, avg_total DESC NULLS LAST`,
    ),
    db.query<{ track: string; count: number; avg_total: number | null }>(
      `SELECT COALESCE(sc.llm_output->>'ops_track_confirmed', sub.raw->>'ops_track', 'unknown') AS track,
              count(*)::int AS count,
              round(avg(sc.total))::int AS avg_total
       FROM submissions sub
       LEFT JOIN scores sc ON sc.session_id = sub.session_id
       GROUP BY 1
       ORDER BY count DESC`,
    ),
    db.query<{ bucket: string; count: number }>(
      `SELECT CASE
                WHEN sc.total >= 90 THEN '90-100'
                WHEN sc.total >= 80 THEN '80-89'
                WHEN sc.total >= 70 THEN '70-79'
                WHEN sc.total >= 60 THEN '60-69'
                ELSE '<60'
              END AS bucket,
              count(*)::int AS count
       FROM scores sc
       GROUP BY 1`,
    ),
  ]);

  const bucketOrder = ["90-100", "80-89", "70-79", "60-69", "<60"];
  const bucketMap = new Map(bucketRes.rows.map((r) => [r.bucket, r.count]));
  const score_buckets = bucketOrder.map((bucket) => ({ bucket, count: bucketMap.get(bucket) ?? 0 }));

  return {
    date,
    ...summaryRes.rows[0],
    top_candidates: topRes.rows,
    upcoming_schedules: schedRes.rows,
    daily_trend: trendRes.rows,
    agent_distribution: agentRes.rows,
    track_distribution: trackRes.rows,
    score_buckets,
    admin_url: `${publicBaseUrl}/admin`,
  };
}

export async function pushDailyReportToBot(
  db: Db,
  config: Config,
  bot: BotRecord,
  actor: string,
  fetchFn: FetchFn = fetch,
  now = new Date(),
): Promise<DailyReportData> {
  const data = await collectDailyReportData(db, config.publicBaseUrl, now);
  const secret = decryptOptional(bot.webhook_secret_enc, config.CONTACT_ENC_KEY);
  try {
    await sendWebhook(bot.webhook_url, secret, buildDailyReportCard(data), fetchFn);
    await db.query(
      `UPDATE feishu_bots
       SET last_daily_report_date = $2, last_daily_report_at = now(), last_error = NULL, updated_at = now()
       WHERE id = $1`,
      [bot.id, data.date],
    );
    await logBotPush(db, {
      botId: bot.id,
      kind: "daily_report",
      status: "ok",
      summary: `推送 ${data.date} 招聘日报（今日提交 ${data.today_submitted} / 累计 ${data.total_submitted}）`,
      actor,
    });
    return data;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db.query("UPDATE feishu_bots SET last_error = $2, updated_at = now() WHERE id = $1", [bot.id, msg]);
    await logBotPush(db, {
      botId: bot.id,
      kind: "daily_report",
      status: "failed",
      summary: `推送 ${data.date} 招聘日报失败`,
      error: msg,
      actor,
    });
    throw err;
  }
}

export async function runDueDailyReports(
  db: Db,
  config: Config,
  fetchFn: FetchFn = fetch,
  now = new Date(),
): Promise<number> {
  const { date, hhmm } = shanghaiNow(now);
  // 原子抢占当日日报槽位，避免并发或定时重叠导致同一天重复推送
  const { rows } = await db.query<BotRecord & { prev_date: string | null }>(
    `WITH due AS (
       SELECT id, last_daily_report_date AS prev_date
       FROM feishu_bots
       WHERE enabled = true AND daily_report_enabled = true
         AND COALESCE(last_daily_report_date, '') <> $1
         AND daily_report_time <= $2
       FOR UPDATE SKIP LOCKED
     )
     UPDATE feishu_bots b
     SET last_daily_report_date = $1, updated_at = now()
     FROM due
     WHERE b.id = due.id
     RETURNING b.*, due.prev_date`,
    [date, hhmm],
  );
  let sent = 0;
  for (const bot of rows) {
    try {
      await pushDailyReportToBot(db, config, bot, "自动定时任务", fetchFn, now);
      sent += 1;
    } catch {
      // 推送失败时回滚当日日期标记以便后续重试
      await db.query(
        "UPDATE feishu_bots SET last_daily_report_date = $2 WHERE id = $1 AND last_daily_report_date = $3",
        [bot.id, bot.prev_date, date],
      );
    }
  }
  return sent;
}

export async function notifyScoreToBots(
  db: Db,
  config: Config,
  card: ScoreCard,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  if (config.FEISHU_WEBHOOK_URL) {
    await sendWebhook(config.FEISHU_WEBHOOK_URL, config.FEISHU_WEBHOOK_SECRET, buildCard(card), fetchFn);
  }
  const { rows } = await db.query<BotRecord>(
    `SELECT id, name, webhook_url, webhook_secret_enc
     FROM feishu_bots
     WHERE enabled = true AND notify_on_score = true`,
  );
  for (const bot of rows) {
    const secret = decryptOptional(bot.webhook_secret_enc, config.CONTACT_ENC_KEY);
    try {
      await sendWebhook(bot.webhook_url, secret, buildCard(card), fetchFn);
      await logBotPush(db, {
        botId: bot.id,
        kind: "score_card",
        status: "ok",
        summary: `推送评分通知：${card.name}（${card.total} 分）`,
        actor: "评分引擎",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await db.query("UPDATE feishu_bots SET last_error = $2, updated_at = now() WHERE id = $1", [bot.id, msg]);
      await logBotPush(db, {
        botId: bot.id,
        kind: "score_card",
        status: "failed",
        summary: `推送评分通知失败：${card.name}`,
        error: msg,
        actor: "评分引擎",
      });
    }
  }
}

export async function syncScheduleToFeishu(
  db: Db,
  config: Config,
  scheduleId: number,
  actor: string,
  fetchFn: FetchFn = fetch,
) {
  const { rows } = await db.query<{
    id: number;
    session_id: number;
    bot_id: number | null;
    title: string;
    start_at: Date;
    end_at: Date;
    interviewer_name: string;
    interviewer_open_id: string | null;
    location: string;
    notes: string;
    candidate_name: string;
    candidate_code: string;
    total: number | null;
    recommendation: string | null;
  }>(
    `SELECT isch.*, s.name AS candidate_name, s.code AS candidate_code, sc.total, sc.recommendation
     FROM interview_schedules isch
     JOIN sessions s ON s.id = isch.session_id
     LEFT JOIN scores sc ON sc.session_id = s.id
     WHERE isch.id = $1`,
    [scheduleId],
  );
  const sched = rows[0];
  if (!sched) throw new Error("面试日程不存在");

  // 选择指定机器人或首个启用了日历同步/可用的机器人
  let bot: BotRecord | undefined;
  if (sched.bot_id) {
    const b = await db.query<BotRecord>("SELECT * FROM feishu_bots WHERE id = $1", [sched.bot_id]);
    bot = b.rows[0];
  } else {
    const b = await db.query<BotRecord>(
      `SELECT * FROM feishu_bots
       WHERE enabled = true
       ORDER BY calendar_sync_enabled DESC, id ASC
       LIMIT 1`,
    );
    bot = b.rows[0];
  }

  const detailUrl = `${config.publicBaseUrl}/admin#c=${sched.session_id}`;
  const appId = bot?.app_id?.trim() || config.FEISHU_APP_ID;
  const appSecret = decryptOptional(bot?.app_secret_enc, config.CONTACT_ENC_KEY) || config.FEISHU_APP_SECRET;

  let syncStatus: "synced" | "failed" | "local_only" = "local_only";
  let feishuEventId: string | null = null;
  let feishuCalendarId: string | null = null;
  let syncError: string | null = null;

  if (appId && appSecret && (!bot || bot.calendar_sync_enabled)) {
    const descLines = [
      `候选人：${sched.candidate_name}（面试码 ${sched.candidate_code}）`,
      ...(sched.total != null ? [`AI 初面评分：${sched.total} 分（${sched.recommendation ?? ""}）`] : []),
      ...(sched.interviewer_name ? [`面试官：${sched.interviewer_name}`] : []),
      ...(sched.notes ? [`备注：${sched.notes}`] : []),
      `候选人详情：${detailUrl}`,
    ];
    try {
      const created = await createFeishuCalendarEvent(
        {
          appId,
          appSecret,
          calendarId: bot?.calendar_id || "primary",
          summary: sched.title,
          description: descLines.join("\n"),
          startAt: new Date(sched.start_at),
          endAt: new Date(sched.end_at),
          location: sched.location,
          interviewerOpenId: sched.interviewer_open_id ?? undefined,
        },
        fetchFn,
      );
      syncStatus = "synced";
      feishuEventId = created.event_id;
      feishuCalendarId = created.calendar_id;
      if (bot) {
        await logBotPush(db, {
          botId: bot.id,
          kind: "calendar_sync",
          status: "ok",
          summary: `同步飞书日历：${sched.title}（${sched.candidate_name}）`,
          actor,
        });
      }
    } catch (err) {
      syncStatus = "failed";
      syncError = err instanceof Error ? err.message : String(err);
      if (bot) {
        await logBotPush(db, {
          botId: bot.id,
          kind: "calendar_sync",
          status: "failed",
          summary: `同步飞书日历失败：${sched.title}`,
          error: syncError,
          actor,
        });
      }
    }
  } else {
    syncStatus = "local_only";
    syncError = bot ? "该飞书机器人尚未开启日历同步或未填写 App ID / App Secret" : "尚未绑定飞书机器人应用凭证";
  }

  // 如果机器人启用了群通知，也顺便向群里发一条面试已安排卡片
  if (bot && bot.enabled && bot.webhook_url) {
    const whSecret = decryptOptional(bot.webhook_secret_enc, config.CONTACT_ENC_KEY);
    await sendWebhook(
      bot.webhook_url,
      whSecret,
      buildInterviewScheduledCard({
        candidateName: sched.candidate_name,
        title: sched.title,
        startAt: new Date(sched.start_at).toISOString(),
        endAt: new Date(sched.end_at).toISOString(),
        interviewerName: sched.interviewer_name,
        location: sched.location,
        syncedToCalendar: syncStatus === "synced",
        detailUrl,
      }),
      fetchFn,
    ).catch(() => undefined);
  }

  const updated = await db.query(
    `UPDATE interview_schedules
     SET bot_id = COALESCE($2, bot_id), sync_status = $3, feishu_event_id = COALESCE($4, feishu_event_id),
         feishu_calendar_id = COALESCE($5, feishu_calendar_id), sync_error = $6,
         synced_at = CASE WHEN $3 = 'synced' THEN now() ELSE synced_at END
     WHERE id = $1
     RETURNING *`,
    [scheduleId, bot?.id ?? null, syncStatus, feishuEventId, feishuCalendarId, syncError],
  );
  return updated.rows[0];
}
