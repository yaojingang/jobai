import type { Config } from "../config.js";
import type { SmsNotificationStatus, SmsReportConfigStored } from "../contracts/candidate-report.js";
import { EFFECTIVE_STAGE_SQL, type FunnelStatus, type RejectStage } from "../contracts/funnel.js";
import type { Db } from "../db/pool.js";
import { enqueue } from "../worker/queue.js";
import {
  buildPassSmsContent,
  decryptSmsSecret,
  getSmsReportConfig,
  maskPhone,
  queryAliyunSmsDetails,
  sendAliyunSms,
} from "./aliyun-sms.js";
import { generateAndSaveCandidateReport } from "./candidate-report.js";
import { decrypt } from "./crypto.js";
import type { FetchFn } from "./feishu.js";
import { isValidCnPhone, normalizePhone } from "./phone.js";

export interface SmsNotificationRow {
  id: number;
  session_id: number;
  trigger_stage: string;
  phone_mask: string;
  status: SmsNotificationStatus;
  template_mode: "link" | "nolink";
  template_code: string;
  template_params: Record<string, string>;
  rendered_preview: string;
  scheduled_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  provider_request_id: string | null;
  provider_biz_id: string | null;
  provider_code: string | null;
  provider_message: string | null;
  receipt_status: number | null;
  receipt_err_code: string | null;
  receipt_checked_at: string | null;
  triggered_by: string;
  created_at: string;
  updated_at: string;
}

function parseHhmmMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h! : 0) * 60 + (Number.isFinite(m) ? m! : 0);
}

/** 获取北京时区（Asia/Shanghai，UTC+8，无夏令时）的年月日与分钟偏移 */
function getShanghaiParts(d: Date): { year: number; month: number; day: number; minutesOfDay: number; yyyymmdd: string } {
  // 东八区固定偏移 +8h
  const cst = new Date(d.getTime() + 8 * 3600_000);
  const year = cst.getUTCFullYear();
  const month = cst.getUTCMonth() + 1;
  const day = cst.getUTCDate();
  const minutesOfDay = cst.getUTCHours() * 60 + cst.getUTCMinutes();
  const pad = (n: number) => String(n).padStart(2, "0");
  return { year, month, day, minutesOfDay, yyyymmdd: `${year}${pad(month)}${pad(day)}` };
}

/** 构造北京时间某日某分钟对应的 UTC Date */
function fromShanghaiDateMinutes(year: number, month: number, day: number, minutesOfDay: number): Date {
  const h = Math.floor(minutesOfDay / 60);
  const m = minutesOfDay % 60;
  return new Date(Date.UTC(year, month - 1, day, h - 8, m, 0, 0));
}

/**
 * 计算 Pass 短信计划发送时间：
 * 1. 先加 delay_minutes（默认 45 分钟，控制在 1 小时内）；
 * 2. 若开启夜间免打扰（如 21:00–09:00），落在静默窗口内则自动顺延至静默结束后的 quiet_resume（默认 09:30 CST）。
 */
export function computeScheduledAt(
  now: Date,
  cfg: Pick<SmsReportConfigStored, "delay_minutes" | "quiet_hours_enabled" | "quiet_start" | "quiet_end" | "quiet_resume">,
): { scheduledAt: Date; delaySeconds: number; shiftedByQuietHours: boolean } {
  const delayMin = Math.min(60, Math.max(1, Math.round(cfg.delay_minutes || 45)));
  const candidate = new Date(now.getTime() + delayMin * 60_000);

  if (!cfg.quiet_hours_enabled) {
    return {
      scheduledAt: candidate,
      delaySeconds: Math.max(1, Math.round((candidate.getTime() - now.getTime()) / 1000)),
      shiftedByQuietHours: false,
    };
  }

  const startMin = parseHhmmMinutes(cfg.quiet_start || "21:00");
  const endMin = parseHhmmMinutes(cfg.quiet_end || "09:00");
  const resumeMin = parseHhmmMinutes(cfg.quiet_resume || "09:30");
  const cst = getShanghaiParts(candidate);

  let inQuiet = false;
  let resumeDate = { year: cst.year, month: cst.month, day: cst.day };

  if (startMin > endMin) {
    // 跨日静默（如 21:00 -> 次日 09:00）
    if (cst.minutesOfDay >= startMin) {
      inQuiet = true;
      const nextDay = new Date(Date.UTC(cst.year, cst.month - 1, cst.day + 1));
      resumeDate = {
        year: nextDay.getUTCFullYear(),
        month: nextDay.getUTCMonth() + 1,
        day: nextDay.getUTCDate(),
      };
    } else if (cst.minutesOfDay < endMin) {
      inQuiet = true;
    }
  } else if (startMin < endMin) {
    // 同日静默
    if (cst.minutesOfDay >= startMin && cst.minutesOfDay < endMin) {
      inQuiet = true;
    }
  }

  if (!inQuiet) {
    return {
      scheduledAt: candidate,
      delaySeconds: Math.max(1, Math.round((candidate.getTime() - now.getTime()) / 1000)),
      shiftedByQuietHours: false,
    };
  }

  let shifted = fromShanghaiDateMinutes(resumeDate.year, resumeDate.month, resumeDate.day, resumeMin);
  if (shifted.getTime() <= candidate.getTime()) {
    shifted = new Date(shifted.getTime() + 24 * 3600_000);
  }
  return {
    scheduledAt: shifted,
    delaySeconds: Math.max(1, Math.round((shifted.getTime() - now.getTime()) / 1000)),
    shiftedByQuietHours: true,
  };
}

/** 撤销某候选人所有处于等待缓冲中的待发短信（如 HR 误点 Pass 后恢复阶段） */
export async function cancelScheduledSmsForSession(
  db: Db,
  sessionId: number,
  reason: string,
): Promise<number> {
  const res = await db.query(
    `UPDATE sms_notifications
     SET status = 'cancelled',
         cancelled_at = now(),
         cancel_reason = $2,
         updated_at = now()
     WHERE session_id = $1 AND status = 'scheduled'`,
    [sessionId, reason],
  );
  return res.rowCount ?? 0;
}

/** 当候选人招聘阶段发生变更时调用：Pass 触发报告与延迟短信；离开 Pass 立即撤回待发短信 */
export async function onCandidateStatusChanged(
  db: Db,
  config: Config,
  opts: {
    sessionId: number;
    previousStatus: FunnelStatus;
    nextStatus: FunnelStatus;
    rejectedStage: RejectStage | null;
    hasSubmission: boolean;
    actor: string;
    now?: Date;
  },
): Promise<{
  reportQueued: boolean;
  smsAction: "scheduled" | "cancelled" | "skipped_no_phone" | "blocked_injection" | "skipped_stage" | "skipped_already_sent" | "skipped_daily_limit" | "none";
  notificationId?: number;
  scheduledAt?: string;
}> {
  // 场景 1：离开 rejected（例如 HR 误点 Pass 后恢复阶段或推进初试）→ 立即撤销待发短信
  if (opts.previousStatus === "rejected" && opts.nextStatus !== "rejected") {
    const cancelled = await cancelScheduledSmsForSession(db, opts.sessionId, `${opts.actor} 恢复/推进招聘进度，自动撤销`);
    // 推进至初试/复试/录用且已完成 Agent 面时，也后台静默预生成个人报告（不发短信，供自助查询热身）
    let reportQueued = false;
    if (opts.hasSubmission && ["first_pending", "first_done", "second_round", "hired"].includes(opts.nextStatus)) {
      await enqueue(db, "generate_candidate_report", { session_id: opts.sessionId }).catch(() => {});
      reportQueued = true;
    }
    return { reportQueued, smsAction: cancelled > 0 ? "cancelled" : "none" };
  }

  // 场景 2：进入初试/复试/录用（非 Pass）→ 后台静默生成/刷新个人报告供查询热身或纪念
  if (opts.nextStatus !== "rejected") {
    if (opts.hasSubmission && ["first_pending", "first_done", "second_round", "hired"].includes(opts.nextStatus)) {
      await enqueue(db, "generate_candidate_report", {
        session_id: opts.sessionId,
        force: opts.nextStatus === "hired",
      }).catch(() => {});
      return { reportQueued: true, smsAction: "none" };
    }
    return { reportQueued: false, smsAction: "none" };
  }

  // 场景 3：进入 rejected（Pass），但尚未完成 Agent 面试 → 无需生成报告或发短信
  if (!opts.hasSubmission) {
    return { reportQueued: false, smsAction: "none" };
  }

  // 已完成 Agent 面且被 Pass：总是立即异步生成/刷新贴合 Pass 语境的温和版个人报告
  await enqueue(db, "generate_candidate_report", { session_id: opts.sessionId, force: true });

  const cfg = await getSmsReportConfig(db);
  const effectiveStage = opts.rejectedStage ?? "agent_done";

  // 仅当 Pass 环节在允许自动触发的阶段列表内（默认仅 agent_done）才排入自动短信
  if (!cfg.trigger_stages.includes(effectiveStage)) {
    return { reportQueued: true, smsAction: "skipped_stage" };
  }

  // 幂等检查：是否已存在待发/已发/演练记录
  const existingSms = await db.query<{ id: number; status: SmsNotificationStatus }>(
    `SELECT id, status FROM sms_notifications
     WHERE session_id = $1 AND status IN ('scheduled', 'sending', 'sent', 'delivered', 'dry_run')
     ORDER BY id DESC LIMIT 1`,
    [opts.sessionId],
  );
  if (existingSms.rows[0]) {
    return { reportQueued: true, smsAction: "skipped_already_sent", notificationId: Number(existingSms.rows[0].id) };
  }

  // 查询手机号与安全标记
  const sessRes = await db.query<{
    name: string;
    contact_enc: string;
    job_title: string;
    sms_short_title: string;
    flags: string[] | null;
  }>(
    `SELECT s.name, s.contact_enc,
            COALESCE(j.title, 'GEO 运营') AS job_title,
            COALESCE(j.sms_short_title, '') AS sms_short_title,
            sc.flags
     FROM sessions s
     LEFT JOIN jobs j ON j.id = s.job_id
     LEFT JOIN scores sc ON sc.session_id = s.id
     WHERE s.id = $1 LIMIT 1`,
    [opts.sessionId],
  );
  const sRow = sessRes.rows[0];
  if (!sRow) return { reportQueued: true, smsAction: "none" };

  // 解密并校验有效 11 位中国大陆手机号
  let plainPhone = "";
  try {
    plainPhone = normalizePhone(decrypt(sRow.contact_enc, config.CONTACT_ENC_KEY));
  } catch {
    plainPhone = "";
  }

  if (!isValidCnPhone(plainPhone)) {
    const ins = await db.query<{ id: number }>(
      `INSERT INTO sms_notifications
         (session_id, trigger_stage, phone_mask, status, template_mode, template_code, triggered_by)
       VALUES ($1, $2, '', 'skipped_no_phone', $3, $4, $5)
       RETURNING id`,
      [opts.sessionId, effectiveStage, cfg.template_mode, cfg.template_code, opts.actor],
    );
    return { reportQueued: true, smsAction: "skipped_no_phone", notificationId: Number(ins.rows[0]?.id) };
  }

  const pMask = maskPhone(plainPhone);
  const flags = Array.isArray(sRow.flags) ? sRow.flags : [];
  if (flags.includes("prompt_injection") || flags.includes("prompt_injection_attempt")) {
    const ins = await db.query<{ id: number }>(
      `INSERT INTO sms_notifications
         (session_id, trigger_stage, phone_mask, status, template_mode, template_code, cancel_reason, triggered_by)
       VALUES ($1, $2, $3, 'blocked_injection', $4, $5, '命中提示词注入风控标记，已阻断自动发信并转人工确认', $6)
       RETURNING id`,
      [opts.sessionId, effectiveStage, pMask, cfg.template_mode, cfg.template_code, opts.actor],
    );
    return { reportQueued: true, smsAction: "blocked_injection", notificationId: Number(ins.rows[0]?.id) };
  }

  // 每日自动短信发送熔断上限检查
  const todayCountRes = await db.query<{ c: number }>(
    `SELECT count(*)::int AS c
     FROM sms_notifications
     WHERE status IN ('scheduled', 'sending', 'sent', 'delivered', 'dry_run')
       AND (timezone('Asia/Shanghai', created_at))::date = (timezone('Asia/Shanghai', now()))::date`,
  );
  if ((todayCountRes.rows[0]?.c ?? 0) >= cfg.daily_limit) {
    return { reportQueued: true, smsAction: "skipped_daily_limit" };
  }

  const now = opts.now ?? new Date();
  const { scheduledAt, delaySeconds } = computeScheduledAt(now, cfg);

  try {
    const ins = await db.query<{ id: number }>(
      `INSERT INTO sms_notifications
         (session_id, trigger_stage, phone_mask, status, template_mode, template_code, scheduled_at, triggered_by)
       VALUES ($1, $2, $3, 'scheduled', $4, $5, $6, $7)
       RETURNING id`,
      [opts.sessionId, effectiveStage, pMask, cfg.template_mode, cfg.template_code, scheduledAt, opts.actor],
    );
    const notificationId = Number(ins.rows[0]!.id);
    await enqueue(db, "send_pass_sms", { notification_id: notificationId, session_id: opts.sessionId }, { delaySeconds, maxAttempts: 3 });
    return { reportQueued: true, smsAction: "scheduled", notificationId, scheduledAt: scheduledAt.toISOString() };
  } catch (err) {
    // 并发唯一部分索引冲突时优雅降级
    if ((err as { code?: string }).code === "23505") {
      return { reportQueued: true, smsAction: "skipped_already_sent" };
    }
    throw err;
  }
}

/** 执行一条待发短信（Worker 到达 scheduled_at 或 HR 点击「立即发送」时调用） */
export async function executeSmsNotification(
  db: Db,
  config: Config,
  notificationId: number,
  opts?: { manualTrigger?: boolean; canRetry?: boolean; fetchFn?: FetchFn },
): Promise<{ status: SmsNotificationStatus; message: string; requeueDelaySeconds?: number }> {
  const { rows } = await db.query<
    SmsNotificationRow & {
      session_status: string;
      candidate_name: string;
      contact_enc: string;
      job_title: string;
      sms_short_title: string;
      review_status: FunnelStatus;
    }
  >(
    `SELECT n.*,
            s.status AS session_status,
            s.name AS candidate_name,
            s.contact_enc,
            COALESCE(j.title, 'GEO 运营') AS job_title,
            COALESCE(j.sms_short_title, '') AS sms_short_title,
            (${EFFECTIVE_STAGE_SQL}) AS review_status
     FROM sms_notifications n
     JOIN sessions s ON s.id = n.session_id
     LEFT JOIN jobs j ON j.id = s.job_id
     LEFT JOIN submissions sub ON sub.session_id = s.id
     LEFT JOIN reviews r ON r.session_id = s.id
     WHERE n.id = $1
     LIMIT 1`,
    [notificationId],
  );
  const row = rows[0];
  if (!row) return { status: "cancelled", message: "短信记录不存在" };

  if (row.status !== "scheduled" && !(opts?.manualTrigger && ["failed", "cancelled", "blocked_injection", "dry_run", "skipped_not_scored"].includes(row.status))) {
    return { status: row.status, message: `当前状态为 ${row.status}，无需重复执行` };
  }

  // 自动执行时二次校验：若 HR 已将候选人恢复至非 rejected 阶段，自动撤销不发送！
  if (!opts?.manualTrigger && row.review_status !== "rejected") {
    await db.query(
      `UPDATE sms_notifications
       SET status = 'cancelled', cancelled_at = now(), cancel_reason = '发送前复核发现候选人已不在 Pass 阶段，自动撤销', updated_at = now()
       WHERE id = $1`,
      [notificationId],
    );
    return { status: "cancelled", message: "候选人已恢复推进，短信自动撤销" };
  }

  // 若会话仍在 scoring 中，延后 60 秒等待评分完成；若 score_failed，则不发带残缺报告的短信
  if (row.session_status === "scoring" || row.session_status === "submitted") {
    return { status: "scheduled", message: "等待 AI 初面评分完成", requeueDelaySeconds: 60 };
  }
  if (row.session_status === "score_failed") {
    await db.query(
      `UPDATE sms_notifications
       SET status = 'skipped_not_scored', cancel_reason = '初面评分失败，暂未生成完整报告，已跳过短信发送', updated_at = now()
       WHERE id = $1`,
      [notificationId],
    );
    return { status: "skipped_not_scored", message: "初面评分失败，已跳过发送" };
  }

  // 确保候选人报告已就绪
  const report = await generateAndSaveCandidateReport(db, config, Number(row.session_id), { fetchFn: opts?.fetchFn });
  if (!report || report.status !== "ready") {
    await db.query(
      `UPDATE sms_notifications
       SET status = 'skipped_not_scored', cancel_reason = '尚无已评分的面试记录，无法生成个人报告', updated_at = now()
       WHERE id = $1`,
      [notificationId],
    );
    return { status: "skipped_not_scored", message: "未满足生成报告条件" };
  }

  // 实时解密并校验手机号
  let plainPhone = "";
  try {
    plainPhone = normalizePhone(decrypt(row.contact_enc, config.CONTACT_ENC_KEY));
  } catch {
    plainPhone = "";
  }
  if (!isValidCnPhone(plainPhone)) {
    await db.query(
      `UPDATE sms_notifications
       SET status = 'skipped_no_phone', phone_mask = '', cancel_reason = '未识别到有效 11 位手机号', updated_at = now()
       WHERE id = $1`,
      [notificationId],
    );
    return { status: "skipped_no_phone", message: "未识别有效手机号" };
  }

  const cfg = await getSmsReportConfig(db);
  const built = buildPassSmsContent({
    name: row.candidate_name,
    jobTitle: row.job_title,
    smsShortTitle: row.sms_short_title,
    shareToken: report.share_token,
    templateMode: cfg.template_mode,
    signName: cfg.sign_name,
    reportDomain: cfg.report_domain,
    publicBaseUrl: config.publicBaseUrl,
  });

  const pMask = maskPhone(plainPhone);
  const akSecret = decryptSmsSecret(cfg, config);
  const hasAliyunCredentials = Boolean(cfg.access_key_id && akSecret && cfg.sign_name && cfg.template_code);
  const isDryRun = cfg.dry_run || !cfg.enabled || !hasAliyunCredentials;

  if (isDryRun) {
    const reason = !cfg.enabled
      ? "演练模式：后台自动发信开关未开启（报告已就绪）"
      : cfg.dry_run
        ? "演练模式（Dry Run）：模拟发送成功，未真实扣费"
        : "阿里云 AccessKey 或模板代码未填完整，已按演练记录处理";
    await db.query(
      `UPDATE sms_notifications
       SET status = 'dry_run',
           phone_mask = $2,
           template_mode = $3,
           template_code = $4,
           template_params = $5::jsonb,
           rendered_preview = $6,
           sent_at = now(),
           provider_code = 'DRY_RUN',
           provider_message = $7,
           updated_at = now()
       WHERE id = $1`,
      [notificationId, pMask, cfg.template_mode, cfg.template_code || "DRY_RUN", JSON.stringify(built.templateParams), built.renderedPreview, reason],
    );
    return { status: "dry_run", message: reason };
  }

  await db.query(
    `UPDATE sms_notifications
     SET status = 'sending',
         phone_mask = $2,
         template_mode = $3,
         template_code = $4,
         template_params = $5::jsonb,
         rendered_preview = $6,
         updated_at = now()
     WHERE id = $1`,
    [notificationId, pMask, cfg.template_mode, cfg.template_code, JSON.stringify(built.templateParams), built.renderedPreview],
  );

  try {
    const res = await sendAliyunSms(
      {
        accessKeyId: cfg.access_key_id,
        accessKeySecret: akSecret,
        endpoint: cfg.endpoint,
        phoneNumber: plainPhone,
        signName: cfg.sign_name,
        templateCode: cfg.template_code,
        templateParam: built.templateParams,
        outId: `hire-${row.session_id}-${notificationId}`,
      },
      opts?.fetchFn,
    );

    if (res.ok) {
      await db.query(
        `UPDATE sms_notifications
         SET status = 'sent',
             sent_at = now(),
             provider_request_id = $2,
             provider_biz_id = $3,
             provider_code = $4,
             provider_message = $5,
             updated_at = now()
         WHERE id = $1`,
        [notificationId, res.requestId, res.bizId, res.code, res.message],
      );
      // 15 分钟后自动回查阿里云运营商送达回执
      await enqueue(
        db,
        "query_sms_receipt",
        { notification_id: notificationId },
        { delaySeconds: Math.max(300, (cfg.receipt_check_minutes || 15) * 60), maxAttempts: 2 },
      ).catch(() => {});
      return { status: "sent", message: `阿里云受理成功（BizId: ${res.bizId ?? "-"}）` };
    }

    await db.query(
      `UPDATE sms_notifications
       SET status = 'failed',
           provider_request_id = $2,
           provider_biz_id = $3,
           provider_code = $4,
           provider_message = $5,
           updated_at = now()
       WHERE id = $1`,
      [notificationId, res.requestId, res.bizId, res.code, res.message],
    );
    return { status: "failed", message: `阿里云返回失败：${res.code} ${res.message}` };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    // 若任务队列仍有剩余重试次数，保持 status='scheduled' 以便退避后真正重跑；耗尽则落终态 failed
    const nextStatus: SmsNotificationStatus = opts?.canRetry ? "scheduled" : "failed";
    await db.query(
      `UPDATE sms_notifications
       SET status = $2,
           provider_code = $3,
           provider_message = $4,
           updated_at = now()
       WHERE id = $1`,
      [notificationId, nextStatus, opts?.canRetry ? "RETRYING_NETWORK" : "NETWORK_ERROR", errMsg.slice(0, 500)],
    );
    throw err;
  }
}

/** 调用阿里云 QuerySendDetails 同步真实运营商送达回执 */
export async function syncSmsReceipt(
  db: Db,
  config: Config,
  notificationId: number,
  opts?: { fetchFn?: FetchFn },
): Promise<{ ok: boolean; status: SmsNotificationStatus; receiptStatus: number | null; errCode: string | null; message: string }> {
  const { rows } = await db.query<SmsNotificationRow & { contact_enc: string }>(
    `SELECT n.*, s.contact_enc
     FROM sms_notifications n
     JOIN sessions s ON s.id = n.session_id
     WHERE n.id = $1 LIMIT 1`,
    [notificationId],
  );
  const row = rows[0];
  if (!row) return { ok: false, status: "cancelled", receiptStatus: null, errCode: null, message: "短信记录不存在" };
  if (!row.sent_at || !row.provider_biz_id || row.status === "dry_run") {
    return { ok: false, status: row.status, receiptStatus: row.receipt_status, errCode: row.receipt_err_code, message: "仅支持对已由阿里云受理的正式短信查询回执" };
  }

  const cfg = await getSmsReportConfig(db);
  const akSecret = decryptSmsSecret(cfg, config);
  if (!cfg.access_key_id || !akSecret) {
    return { ok: false, status: row.status, receiptStatus: row.receipt_status, errCode: row.receipt_err_code, message: "阿里云 AccessKey 未配置完整" };
  }

  let plainPhone = "";
  try {
    plainPhone = normalizePhone(decrypt(row.contact_enc, config.CONTACT_ENC_KEY));
  } catch {
    plainPhone = "";
  }
  if (!isValidCnPhone(plainPhone)) {
    return { ok: false, status: row.status, receiptStatus: null, errCode: null, message: "手机号解密无效" };
  }

  const sendDate = getShanghaiParts(new Date(row.sent_at)).yyyymmdd;
  const res = await queryAliyunSmsDetails(
    {
      accessKeyId: cfg.access_key_id,
      accessKeySecret: akSecret,
      endpoint: cfg.endpoint,
      phoneNumber: plainPhone,
      sendDate,
      bizId: row.provider_biz_id,
    },
    opts?.fetchFn,
  );

  if (!res.ok) {
    return { ok: false, status: row.status, receiptStatus: row.receipt_status, errCode: res.code, message: res.message || res.code };
  }

  let nextStatus: SmsNotificationStatus = row.status;
  if (res.sendStatus === 3) nextStatus = "delivered";
  else if (res.sendStatus === 2) nextStatus = "failed";

  await db.query(
    `UPDATE sms_notifications
     SET status = $2,
         receipt_status = $3::smallint,
         receipt_err_code = $4,
         delivered_at = CASE WHEN $3::smallint = 3 THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
         receipt_checked_at = now(),
         updated_at = now()
     WHERE id = $1`,
    [notificationId, nextStatus, res.sendStatus, res.errCode],
  );

  const label = res.sendStatus === 3 ? "运营商回执：已送达" : res.sendStatus === 2 ? `运营商回执：发送失败 (${res.errCode || "未知"})` : "运营商等待回执中";
  return { ok: true, status: nextStatus, receiptStatus: res.sendStatus, errCode: res.errCode, message: label };
}
