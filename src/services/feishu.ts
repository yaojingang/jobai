import crypto from "node:crypto";
import { formatFunnelStatusLabel } from "../contracts/funnel.js";

export type FetchFn = typeof fetch;

// ---------- 群机器人通知 ----------

/** 飞书自定义机器人签名：以 "timestamp\nsecret" 为密钥对空串做 HmacSHA256 */
export function webhookSign(timestamp: number, secret: string): string {
  return crypto.createHmac("sha256", `${timestamp}\n${secret}`).update("").digest("base64");
}

export interface ScoreCard {
  name: string;
  total: number;
  compositeScore?: number | null;
  confidenceLevel?: "high" | "medium" | "low" | null;
  credibilityPenalty?: number | null;
  domainFitTier?: string | null;
  gapWarning?: string | null;
  recommendation: string;
  track: string;
  summary: string;
  highlights: string[];
  flags: string[];
  url: string;
  resumeScore?: number | null;
  resumeMatchLevel?: string | null;
  profileBrief?: string | null;
}

export function buildCard(c: ScoreCard) {
  const template = c.recommendation === "优先约面" ? "green" : c.recommendation === "待定" ? "orange" : "grey";
  const confLabel = c.confidenceLevel === "high" ? "高置信" : c.confidenceLevel === "medium" ? "中置信" : c.confidenceLevel === "low" ? "低置信(待补证)" : "";
  const extraHead = [
    c.compositeScore != null ? `综合 ${c.compositeScore}` : "",
    c.domainFitTier ? `相关性 ${c.domainFitTier}` : "",
    confLabel,
    c.credibilityPenalty && c.credibilityPenalty > 0 ? `风控折减 -${c.credibilityPenalty}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const resumeLine =
    c.resumeScore != null
      ? `简历匹配：**${c.resumeScore} 分**${c.resumeMatchLevel ? `（${c.resumeMatchLevel}）` : ""}${c.profileBrief ? ` · ${c.profileBrief}` : ""}`
      : c.profileBrief
        ? `候选人画像：${c.profileBrief}`
        : null;
  const lines = [
    `**${c.total} 分 · ${c.recommendation}** · ${c.track}${extraHead ? `（${extraHead}）` : ""}`,
    ...(resumeLine ? [resumeLine] : []),
    ...(c.gapWarning ? [`⚡ ${c.gapWarning}`] : []),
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

export interface DailyReportTrendPoint {
  date: string;
  issued: number;
  submitted: number;
  priority: number;
  avg_total: number | null;
}

export interface DailyReportAgentStat {
  agent: string;
  count: number;
  avg_total: number | null;
  priority_count: number;
}

export interface DailyReportTrackStat {
  track: string;
  count: number;
  avg_total: number | null;
}

export interface DailyReportScoreBucket {
  bucket: string;
  count: number;
}

export interface DailyReportTopCandidate {
  session_id?: number;
  name: string;
  total: number;
  client: string;
  recommendation: string;
  resume_score?: number | null;
  track?: string | null;
  review_status?: string | null;
  rejected_stage?: string | null;
}

export interface DailyReportSchedule {
  candidate_name: string;
  title: string;
  start_at: string;
  interviewer_name: string;
  location?: string | null;
  sync_status?: string | null;
}

export interface DailyReportData {
  date: string;
  today_issued: number;
  today_submitted: number;
  today_priority: number;
  week_submitted: number;
  prev_week_submitted?: number;
  total_submitted: number;
  total_candidates?: number;
  resume_pending_count?: number;
  total_issued?: number;
  total_priority?: number;
  avg_total: number | null;
  avg_resume_score?: number | null;
  avg_ai?: number | null;
  avg_ops?: number | null;
  avg_thinking?: number | null;
  pending: number;
  needs_review: number;
  invited: number;
  first_pending?: number;
  first_done?: number;
  second_round?: number;
  hired: number;
  hold?: number;
  rejected?: number;
  top_candidates: DailyReportTopCandidate[];
  upcoming_schedules: DailyReportSchedule[];
  daily_trend?: DailyReportTrendPoint[];
  agent_distribution?: DailyReportAgentStat[];
  track_distribution?: DailyReportTrackStat[];
  score_buckets?: DailyReportScoreBucket[];
  reports_generated?: number;
  sms_sent_today?: number;
  coop_interested_count?: number;
  admin_url: string;
}

const TRACK_LABELS: Record<string, string> = {
  content_growth: "内容增长",
  project: "项目管理",
  data: "数据分析",
};

function fmtPct(num: number, den: number): string {
  if (!den || den <= 0) return "–";
  return `${Math.round((num / den) * 100)}%`;
}

function fmtWow(curr: number, prev?: number): string {
  if (prev == null) return "近 7 日累计";
  if (prev === 0) return curr > 0 ? "<font color='green'>环比 新增</font>" : "<font color='grey'>环比 持平</font>";
  const diff = Math.round(((curr - prev) / prev) * 100);
  if (diff > 0) return `<font color='green'>环比 +${diff}% ↑</font>`;
  if (diff < 0) return `<font color='red'>环比 ${diff}% ↓</font>`;
  return "<font color='grey'>环比 持平</font>";
}

function recFontColor(rec: string): string {
  if (rec === "优先约面") return "green";
  if (rec === "待定") return "orange";
  return "grey";
}

function kpiColumn(title: string, bigValue: string, unit: string, subLine: string, accentColor?: string) {
  const numPart = accentColor ? `<font color='${accentColor}'>**${bigValue}**</font>` : `**${bigValue}**`;
  return {
    tag: "column",
    width: "weighted",
    weight: 1,
    vertical_align: "top",
    vertical_spacing: "2px",
    background_style: "grey",
    padding: "10px 12px 10px 12px",
    elements: [
      {
        tag: "markdown",
        text_size: "notation",
        content: `<font color='grey'>${title}</font>`,
      },
      {
        tag: "markdown",
        text_size: "heading",
        content: `${numPart} <font color='grey'>${unit}</font>`,
      },
      {
        tag: "markdown",
        text_size: "notation",
        content: `<font color='grey'>${subLine}</font>`,
      },
    ],
  };
}

export function buildDailyReportCard(d: DailyReportData) {
  const totalIssued = d.total_issued ?? 0;
  const totalPriority = d.total_priority ?? d.today_priority;
  const completionRate = totalIssued > 0 ? fmtPct(d.total_submitted, totalIssued) : "–";
  const priorityRate = d.total_submitted > 0 ? fmtPct(totalPriority, d.total_submitted) : "–";
  const adminBase = d.admin_url.replace(/#.*$/, "");

  const headerTags: { tag: "text_tag"; text: { tag: "plain_text"; content: string }; color: string }[] = [];
  if (d.total_submitted > 0) {
    headerTags.push({
      tag: "text_tag",
      text: { tag: "plain_text", content: `优先率 ${priorityRate}` },
      color: "turquoise",
    });
  }
  headerTags.push({
    tag: "text_tag",
    text: { tag: "plain_text", content: d.pending > 0 ? `待处理 ${d.pending}` : "待处理已清零" },
    color: d.pending > 0 ? "orange" : "green",
  });

  const elements: Record<string, unknown>[] = [];

  // 1. 核心 KPI 四宫格（紧致垂直韵律 + 色彩语义）
  elements.push({
    tag: "column_set",
    flex_mode: "bisect",
    horizontal_spacing: "8px",
    columns: [
      kpiColumn("今日领码", String(d.today_issued), "人", totalIssued > 0 ? `累计 ${totalIssued} 人` : "当日领码"),
      kpiColumn("今日提交", String(d.today_submitted), "人", `今日优先 ${d.today_priority} 人`, d.today_submitted > 0 ? "blue" : undefined),
      kpiColumn("近 7 日提交", String(d.week_submitted), "人", fmtWow(d.week_submitted, d.prev_week_submitted)),
      kpiColumn(
        "初面均分",
        d.avg_total != null ? String(d.avg_total) : "–",
        d.avg_total != null ? "分" : "",
        d.avg_resume_score != null ? `简历均分 ${d.avg_resume_score} 分` : `累计 ${d.total_submitted} 份`,
        d.avg_total != null && d.avg_total >= 80 ? "green" : undefined,
      ),
    ],
  });

  elements.push({ tag: "hr" });

  // 2. 转化漏斗与推进进度（短行控宽，避免半栏折行）
  const funnelLines = [
    "**转化漏斗**  <font color='grey'>全量累计</font>",
    ...(d.total_candidates != null
      ? [`人才库建档　**${d.total_candidates} 人** <font color='grey'>(待领码 ${d.resume_pending_count ?? 0})</font>`]
      : []),
    ...(totalIssued > 0
      ? [`领码 → 提交　**${totalIssued} → ${d.total_submitted} 人**`]
      : [`累计提交　**${d.total_submitted} 人**`]),
    `初面完面率　**${completionRate}**`,
    `优先约面率　<font color='green'>**${priorityRate}**</font> <font color='grey'>(${totalPriority} 人)</font>`,
  ];

  const progressLines = ["**推进进度与三维均分**"];
  const interviewDetail =
    d.first_pending != null || d.first_done != null || d.second_round != null
      ? `待初试 **${d.first_pending ?? 0}** · 已初试 **${d.first_done ?? 0}** · 复试中 **${d.second_round ?? 0}**`
      : `面试推进 **${d.invited}**`;
  progressLines.push(
    `已Agent面 <font color='${d.pending > 0 ? "orange" : "grey"}'>**${d.pending}**</font> · 复核 **${d.needs_review}** · ${interviewDetail}`,
  );
  progressLines.push(
    `已录用 <font color='green'>**${d.hired}**</font>${d.rejected != null ? ` · 暂不推进 **${d.rejected}**` : ""}`,
  );
  if (d.avg_ai != null || d.avg_ops != null || d.avg_thinking != null) {
    progressLines.push(
      `AI **${d.avg_ai ?? "–"}**/50 · 运营 **${d.avg_ops ?? "–"}**/30 · 思考 **${d.avg_thinking ?? "–"}**/20`,
    );
  }
  if (d.score_buckets?.length) {
    const bMap = new Map(d.score_buckets.map((b) => [b.bucket, b.count]));
    const lowCount = (bMap.get("60-69") ?? 0) + (bMap.get("<60") ?? 0);
    progressLines.push(
      `分数段：90+ **${bMap.get("90-100") ?? 0}** · 80+ **${bMap.get("80-89") ?? 0}** · 70+ **${bMap.get("70-79") ?? 0}** · <70 **${lowCount}**`,
    );
  }

  elements.push({
    tag: "column_set",
    flex_mode: "none",
    horizontal_spacing: "16px",
    columns: [
      {
        tag: "column",
        width: "weighted",
        weight: 1,
        vertical_align: "top",
        elements: [{ tag: "markdown", content: funnelLines.join("\n") }],
      },
      {
        tag: "column",
        width: "weighted",
        weight: 1,
        vertical_align: "top",
        elements: [{ tag: "markdown", content: progressLines.join("\n") }],
      },
    ],
  });

  // 全宽「画像分布」块（充分水平空间，杜绝数字与单位断行）
  const portraitLines: string[] = [];
  if (d.track_distribution?.length) {
    const trackText = d.track_distribution
      .slice(0, 3)
      .map((t) => `${TRACK_LABELS[t.track] ?? t.track} **${t.count} 人**${t.avg_total != null ? `<font color='grey'>（均 ${t.avg_total} 分）</font>` : ""}`)
      .join("　｜　");
    portraitLines.push(`**业务方向**　${trackText}`);
  }
  if (d.agent_distribution?.length) {
    const agentText = d.agent_distribution
      .slice(0, 4)
      .map((a) => `${a.agent} **${a.count}**${a.avg_total != null ? `<font color='grey'>(${a.avg_total}分)</font>` : ""}`)
      .join(" · ");
    portraitLines.push(`**AI 工具**　${agentText}`);
  }
  if ((d.reports_generated ?? 0) > 0 || (d.sms_sent_today ?? 0) > 0 || (d.coop_interested_count ?? 0) > 0) {
    portraitLines.push(
      `**成长报告与合作池**　已生成报告 **${d.reports_generated ?? 0}** 份 · 今日短信 **${d.sms_sent_today ?? 0}** 条 · 未来合作意向 <font color='blue'>**${d.coop_interested_count ?? 0} 人**</font>`,
    );
  }
  if (portraitLines.length) {
    elements.push({
      tag: "column_set",
      flex_mode: "none",
      background_style: "grey",
      columns: [
        {
          tag: "column",
          width: "weighted",
          weight: 1,
          padding: "8px 12px 8px 12px",
          elements: [{ tag: "markdown", text_size: "notation", content: portraitLines.join("\n") }],
        },
      ],
    });
  }

  // 3. 近 14 日招聘趋势图（原生飞书 VChart 折线图，整数刻度 + 平滑曲线）
  if (d.daily_trend?.length) {
    const chartValues: { 日期: string; 指标: string; 人数: number }[] = [];
    let maxY = 1;
    for (const pt of d.daily_trend) {
      const shortDate = pt.date.length >= 10 ? pt.date.slice(5) : pt.date;
      if (pt.issued > maxY) maxY = pt.issued;
      if (pt.submitted > maxY) maxY = pt.submitted;
      if (pt.priority > maxY) maxY = pt.priority;
      chartValues.push(
        { 日期: shortDate, 指标: "领码人数", 人数: pt.issued },
        { 日期: shortDate, 指标: "提交初面", 人数: pt.submitted },
        { 日期: shortDate, 指标: "优先约面", 人数: pt.priority },
      );
    }
    const tickStep = maxY <= 5 ? 1 : maxY <= 12 ? 2 : maxY <= 25 ? 5 : Math.ceil(maxY / 5);
    const axisMax = Math.max(tickStep * 4, Math.ceil(maxY / tickStep) * tickStep);
    elements.push({ tag: "hr" });
    elements.push({
      tag: "markdown",
      content: `**近 ${d.daily_trend.length} 日招聘趋势**  <font color='grey'>领码 / 提交 / 优先约面 · 点击图表可放大</font>`,
    });
    elements.push({
      tag: "chart",
      aspect_ratio: "16:9",
      color_theme: "brand",
      preview: true,
      chart_spec: {
        type: "line",
        data: { values: chartValues },
        xField: "日期",
        yField: "人数",
        seriesField: "指标",
        color: ["#3370FF", "#00B42A", "#FF7D00"],
        label: { visible: false },
        point: { visible: true, style: { size: 5 } },
        line: { style: { lineWidth: 2.5, curveType: "monotone" } },
        legends: { visible: true, orient: "bottom" },
        axes: [
          { orient: "left", min: 0, max: axisMax, tick: { tickStep } },
          { orient: "bottom", label: { autoRotate: true } },
        ],
      },
    });
  }

  // 4. 高分候选人 Top 5（原生飞书表格，列齐清晰）
  if (d.top_candidates.length) {
    const rankNums = ["1", "2", "3", "4", "5"];
    const rows = d.top_candidates.slice(0, 5).map((c, idx) => {
      const rank = rankNums[idx] ?? String(idx + 1);
      const nameCell = c.session_id
        ? `<font color='grey'>${rank}.</font> [**${c.name}**](${adminBase}#c=${c.session_id})`
        : `<font color='grey'>${rank}.</font> **${c.name}**`;
      const scoreCell =
        c.resume_score != null
          ? `**${c.total}** <font color='grey'>/ ${c.resume_score}</font>`
          : `**${c.total}**`;
      const trackLabel = c.track && TRACK_LABELS[c.track] ? TRACK_LABELS[c.track]! : "–";
      const profileCell = `${trackLabel} <font color='grey'>· ${c.client || "未知"}</font>`;
      const statusLabel = formatFunnelStatusLabel(c.review_status, c.rejected_stage);
      const statusCell = `<font color='${recFontColor(c.recommendation)}'>**${c.recommendation}**</font> <font color='grey'>· ${statusLabel}</font>`;
      return {
        candidate: nameCell,
        score: scoreCell,
        profile: profileCell,
        status: statusCell,
      };
    });

    elements.push({ tag: "hr" });
    elements.push({
      tag: "markdown",
      content: "**高分候选人 Top 5**  <font color='grey'>点击姓名直达详情页</font>",
    });
    elements.push({
      tag: "table",
      page_size: 5,
      row_height: "low",
      header_style: {
        text_align: "left",
        text_size: "notation",
        background_style: "grey",
        text_color: "grey",
        bold: true,
        lines: 1,
      },
      columns: [
        { name: "candidate", display_name: "候选人", width: "92px", data_type: "lark_md", horizontal_align: "left" },
        { name: "score", display_name: "初面 / 简历", width: "90px", data_type: "lark_md", horizontal_align: "left" },
        { name: "profile", display_name: "方向 · 工具", width: "160px", data_type: "lark_md", horizontal_align: "left" },
        { name: "status", display_name: "结论 · 状态", width: "130px", data_type: "lark_md", horizontal_align: "left" },
      ],
      rows,
    });
  }

  // 5. 近期面试日程（未来 48 小时）
  elements.push({ tag: "hr" });
  if (d.upcoming_schedules.length) {
    const schedLines = ["**近期面试日程**  <font color='grey'>未来 48 小时</font>"];
    for (const sc of d.upcoming_schedules) {
      const when = new Date(sc.start_at).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      const loc = sc.location ? ` · ${sc.location}` : "";
      const syncBadge =
        sc.sync_status === "synced" ? " <text_tag color='blue'>已同步日历</text_tag>" : "";
      schedLines.push(
        `**${when}**　**${sc.candidate_name}** <font color='grey'>· ${sc.title}${sc.interviewer_name ? ` · 面试官 ${sc.interviewer_name}` : ""}${loc}</font>${syncBadge}`,
      );
    }
    elements.push({ tag: "markdown", content: schedLines.join("\n") });
  } else {
    elements.push({
      tag: "markdown",
      content: "**近期面试日程**  <font color='grey'>未来 48 小时暂无已安排面试，可在后台对优先约面候选人发起约面</font>",
    });
  }

  // 6. 底部快捷操作 + 极简单行页脚
  elements.push({ tag: "hr" });
  elements.push({
    tag: "column_set",
    flex_mode: "none",
    horizontal_spacing: "8px",
    columns: [
      {
        tag: "column",
        width: "auto",
        elements: [
          {
            tag: "button",
            text: { tag: "plain_text", content: "进入招聘管理后台" },
            type: "primary",
            behaviors: [{ type: "open_url", default_url: adminBase }],
          },
        ],
      },
      {
        tag: "column",
        width: "auto",
        elements: [
          {
            tag: "button",
            text: { tag: "plain_text", content: "查看数据分析看板" },
            type: "default",
            behaviors: [{ type: "open_url", default_url: `${adminBase}#analytics` }],
          },
        ],
      },
    ],
  });
  elements.push({
    tag: "markdown",
    text_size: "notation",
    content: "<font color='grey'>JobAI 招聘 Agent 自动汇总 · 面试日程同步至「JobAI 招聘面试日历」</font>",
  });

  return {
    msg_type: "interactive",
    card: {
      schema: "2.0",
      config: { update_multi: true },
      header: {
        title: { tag: "plain_text", content: `JobAI 招聘日报 · ${d.date}` },
        subtitle: {
          tag: "plain_text",
          content: `今日提交 ${d.today_submitted} 人 · 优先约面 ${d.today_priority} 人 · 累计 ${d.total_submitted} 份初面`,
        },
        text_tag_list: headerTags,
        template: "blue",
      },
      body: {
        direction: "vertical",
        vertical_spacing: "10px",
        elements,
      },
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
