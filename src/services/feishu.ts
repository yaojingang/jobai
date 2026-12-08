import crypto from "node:crypto";

export type FetchFn = typeof fetch;

// ---------- 群机器人通知 ----------

/** 飞书自定义机器人签名：以 "timestamp\nsecret" 为密钥对空串做 HmacSHA256 */
export function webhookSign(timestamp: number, secret: string): string {
  return crypto.createHmac("sha256", `${timestamp}\n${secret}`).update("").digest("base64");
}

export interface ScoreCard {
  name: string;
  total: number;
  recommendation: string;
  track: string;
  summary: string;
  highlights: string[];
  flags: string[];
  url: string;
}

export function buildCard(c: ScoreCard) {
  const template = c.recommendation === "优先约面" ? "green" : c.recommendation === "待定" ? "orange" : "grey";
  const lines = [
    `**${c.total} 分 · ${c.recommendation}** · ${c.track}`,
    c.summary,
    ...(c.highlights.length ? ["", ...c.highlights.slice(0, 3).map((h) => `· ${h}`)] : []),
    ...(c.flags.length ? ["", `⚠ ${c.flags.join("、")}`] : []),
  ];
  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: { title: { tag: "plain_text", content: `新面试记录：${c.name}` }, template },
      elements: [
        { tag: "div", text: { tag: "lark_md", content: lines.join("\n") } },
        {
          tag: "action",
          actions: [{ tag: "button", text: { tag: "plain_text", content: "查看详情" }, type: "primary", url: c.url }],
        },
      ],
    },
  };
}

export async function sendWebhook(
  url: string,
  secret: string | undefined,
  payload: object,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  const body: Record<string, unknown> = { ...payload };
  if (secret) {
    const timestamp = Math.floor(Date.now() / 1000);
    body.timestamp = String(timestamp);
    body.sign = webhookSign(timestamp, secret);
  }
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await res.json().catch(() => ({}))) as { code?: number; msg?: string; StatusCode?: number };
  const code = data.code ?? data.StatusCode ?? (res.ok ? 0 : res.status);
  if (code !== 0) throw new Error(`飞书通知失败：${code} ${data.msg ?? ""}`);
}

// ---------- 后台登录 OAuth ----------

export function authorizeUrl(appId: string, redirectUri: string, state: string): string {
  const u = new URL("https://accounts.feishu.cn/open-apis/authen/v1/authorize");
  u.searchParams.set("client_id", appId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  return u.toString();
}

export interface FeishuUser {
  name: string;
  open_id: string;
  email?: string;
  enterprise_email?: string;
}

export async function exchangeCode(
  opts: { appId: string; appSecret: string; code: string; redirectUri: string },
  fetchFn: FetchFn = fetch,
): Promise<FeishuUser> {
  const tokenRes = await fetchFn("https://open.feishu.cn/open-apis/authen/v2/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: opts.appId,
      client_secret: opts.appSecret,
      code: opts.code,
      redirect_uri: opts.redirectUri,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const token = (await tokenRes.json()) as { code?: number; access_token?: string; error_description?: string };
  if (token.code !== 0 || !token.access_token) {
    throw new Error(`飞书授权失败：${token.error_description ?? token.code}`);
  }
  const userRes = await fetchFn("https://open.feishu.cn/open-apis/authen/v1/user_info", {
    headers: { authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(8000),
  });
  const user = (await userRes.json()) as { code?: number; msg?: string; data?: FeishuUser };
  if (user.code !== 0 || !user.data) throw new Error(`读取飞书用户失败：${user.msg ?? user.code}`);
  return user.data;
}

export function isAllowed(user: FeishuUser, allow: string[]): boolean {
  const ids = [user.open_id, user.email, user.enterprise_email].filter(Boolean).map((s) => s!.toLowerCase());
  return allow.some((a) => ids.includes(a.toLowerCase()));
}

// ---------- 机器人测试、日报卡片与飞书日历同步 ----------

export function buildTestCard(botName: string, adminUrl: string) {
  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: { title: { tag: "plain_text", content: `JobAI 招聘机器人连通测试 · ${botName}` }, template: "blue" },
      elements: [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: "飞书机器人 Webhook 已成功绑定。\n后续将按配置自动推送**新面试评分通知**与**招聘日报**。",
          },
        },
        {
          tag: "action",
          actions: [{ tag: "button", text: { tag: "plain_text", content: "打开招聘后台" }, type: "primary", url: adminUrl }],
        },
      ],
    },
  };
}

export interface DailyReportData {
  date: string;
  today_issued: number;
  today_submitted: number;
  today_priority: number;
  week_submitted: number;
  total_submitted: number;
  avg_total: number | null;
  pending: number;
  needs_review: number;
  invited: number;
  hired: number;
  top_candidates: { name: string; total: number; client: string; recommendation: string }[];
  upcoming_schedules: { candidate_name: string; title: string; start_at: string; interviewer_name: string }[];
  admin_url: string;
}

export function buildDailyReportCard(d: DailyReportData) {
  const lines = [
    `**今日概况（${d.date}）**`,
    `· 今日领码 **${d.today_issued}** 人 · 今日提交 **${d.today_submitted}** 人 · 优先约面 **${d.today_priority}** 人`,
    `· 近 7 日提交 **${d.week_submitted}** 人 · 累计提交 **${d.total_submitted}** 人 · 平均总分 **${d.avg_total ?? "–"}**`,
    `· 待处理 **${d.pending}** 人 · 需人工复核 **${d.needs_review}** 人 · 已约面 **${d.invited}** 人 · 已录用 **${d.hired}** 人`,
  ];
  if (d.top_candidates.length) {
    lines.push("", "**高分候选人 Top 3**");
    for (const c of d.top_candidates) {
      lines.push(`· **${c.name}** — ${c.total} 分（${c.recommendation} · ${c.client || "未知 Agent"}）`);
    }
  }
  if (d.upcoming_schedules.length) {
    lines.push("", "**近期面试日程**");
    for (const sc of d.upcoming_schedules) {
      const when = new Date(sc.start_at).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      lines.push(`· ${when} · **${sc.candidate_name}**（${sc.title}${sc.interviewer_name ? ` · 面试官 ${sc.interviewer_name}` : ""}）`);
    }
  }
  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: { title: { tag: "plain_text", content: `JobAI 招聘日报 · ${d.date}` }, template: "blue" },
      elements: [
        { tag: "div", text: { tag: "lark_md", content: lines.join("\n") } },
        {
          tag: "action",
          actions: [{ tag: "button", text: { tag: "plain_text", content: "进入招聘管理后台" }, type: "primary", url: d.admin_url }],
        },
      ],
    },
  };
}

export function buildInterviewScheduledCard(opts: {
  candidateName: string;
  title: string;
  startAt: string;
  endAt: string;
  interviewerName: string;
  location: string;
  syncedToCalendar: boolean;
  detailUrl: string;
}) {
  const fmtTime = (iso: string) =>
    new Date(iso).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  const lines = [
    `**候选人**：${opts.candidateName}`,
    `**面试主题**：${opts.title}`,
    `**面试时间**：${fmtTime(opts.startAt)} – ${fmtTime(opts.endAt)}`,
    ...(opts.interviewerName ? [`**面试官**：${opts.interviewerName}`] : []),
    `**地点 / 方式**：${opts.location || "飞书视频会议"}`,
    `**飞书日历**：${opts.syncedToCalendar ? "已自动同步至飞书日历" : "仅后台登记（未配置应用日历凭证）"}`,
  ];
  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: { title: { tag: "plain_text", content: `已安排面试 · ${opts.candidateName}` }, template: "green" },
      elements: [
        { tag: "div", text: { tag: "lark_md", content: lines.join("\n") } },
        {
          tag: "action",
          actions: [{ tag: "button", text: { tag: "plain_text", content: "查看候选人详情" }, type: "primary", url: opts.detailUrl }],
        },
      ],
    },
  };
}

export async function getTenantAccessToken(appId: string, appSecret: string, fetchFn: FetchFn = fetch): Promise<string> {
  const res = await fetchFn("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await res.json().catch(() => ({}))) as { code?: number; msg?: string; tenant_access_token?: string };
  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`获取飞书 tenant_access_token 失败：${data.msg ?? data.code ?? res.status}`);
  }
  return data.tenant_access_token;
}

export interface CalendarEventInput {
  appId: string;
  appSecret: string;
  calendarId?: string;
  summary: string;
  description: string;
  startAt: Date;
  endAt: Date;
  location?: string;
  interviewerOpenId?: string;
}

export async function createFeishuCalendarEvent(
  opts: CalendarEventInput,
  fetchFn: FetchFn = fetch,
): Promise<{ event_id: string; calendar_id: string }> {
  const token = await getTenantAccessToken(opts.appId, opts.appSecret, fetchFn);
  const calendarId = opts.calendarId?.trim() || "primary";
  const payload: Record<string, unknown> = {
    summary: opts.summary,
    description: opts.description,
    start_time: { timestamp: String(Math.floor(opts.startAt.getTime() / 1000)), timezone: "Asia/Shanghai" },
    end_time: { timestamp: String(Math.floor(opts.endAt.getTime() / 1000)), timezone: "Asia/Shanghai" },
    need_notification: true,
  };
  if (opts.location?.trim()) {
    payload.location = { name: opts.location.trim() };
  }
  if (!opts.location || /飞书|视频|线上/.test(opts.location)) {
    payload.vchat = { vc_type: "vc" };
  }

  const res = await fetchFn(
    `https://open.feishu.cn/open-apis/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    code?: number;
    msg?: string;
    data?: { event?: { event_id?: string } };
  };
  const eventId = data.data?.event?.event_id;
  if (data.code !== 0 || !eventId) {
    throw new Error(`创建飞书日历日程失败：${data.msg ?? data.code ?? res.status}`);
  }

  if (opts.interviewerOpenId?.trim()) {
    await fetchFn(
      `https://open.feishu.cn/open-apis/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/attendees?user_id_type=open_id`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          attendees: [{ type: "user", user_id: opts.interviewerOpenId.trim() }],
          need_notification: true,
        }),
        signal: AbortSignal.timeout(8000),
      },
    ).catch(() => undefined);
  }

  return { event_id: eventId, calendar_id: calendarId };
}
