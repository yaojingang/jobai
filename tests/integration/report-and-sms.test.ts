import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../../src/db/pool.js";
import { MockScorer } from "../../src/llm/scorer.js";
import { executeSmsNotification } from "../../src/services/sms-scheduler.js";
import { runOnce } from "../../src/worker/worker.js";
import { makeSubmission } from "../fixtures.js";
import { buildApp, cookieFrom, json, resetDb, scoreDeps, testConfig } from "./harness.js";

let db: Db;
let config = testConfig();
let app: ReturnType<typeof buildApp>["app"];

const smsMockCalls: { action: string; url: string; auth: string }[] = [];
const mockAliyunFetch = (async (input: string | URL, init?: RequestInit) => {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const action = headers["x-acs-action"] || "";
  smsMockCalls.push({ action, url: String(input), auth: headers.authorization || "" });
  if (action === "SendSms") {
    return new Response(
      JSON.stringify({ Code: "OK", Message: "OK", BizId: "88991122^0", RequestId: "REQ-INT-1" }),
      { status: 200 },
    );
  }
  if (action === "QuerySendDetails") {
    return new Response(
      JSON.stringify({
        Code: "OK",
        Message: "OK",
        RequestId: "REQ-INT-2",
        SmsSendDetailDTOs: {
          SmsSendDetailDTO: [{ SendStatus: 3, ErrCode: "DELIVRD", ReceiveDate: "2026-12-29 15:15:00" }],
        },
      }),
      { status: 200 },
    );
  }
  return new Response("{}", { status: 404 });
}) as typeof fetch;

beforeEach(async () => {
  smsMockCalls.length = 0;
  if (db) await db.end();
  db = await resetDb();
  config = testConfig();
  app = buildApp(db, config, mockAliyunFetch).app;
});

afterAll(async () => {
  await db?.end();
});

async function login() {
  const res = await app.request("/api/admin/login", json({ password: "letmein" }));
  expect(res.status).toBe(200);
  return cookieFrom(res);
}

async function createScoredCandidate(opts: { name: string; contact: string }) {
  const claimRes = await app.request(
    "/api/v1/sessions",
    json({ name: opts.name, contact: opts.contact, agree_privacy: true }),
  );
  expect(claimRes.status).toBe(201);
  const { code } = (await claimRes.json()) as { code: string };
  const startRes = await app.request(`/api/v1/sessions/${code}/start`, json({ client: "Claude", model: "claude-4" }));
  const { nonce } = (await startRes.json()) as { nonce: string };
  const subRes = await app.request(
    `/api/v1/sessions/${code}/submission`,
    json(makeSubmission(code, { nonce, candidate: { name: opts.name, contact: opts.contact } })),
  );
  expect(subRes.status).toBe(201);

  const { deps } = scoreDeps(db, config, new MockScorer());
  while (await runOnce(deps)) {
    /* drain score task */
  }
  const { rows } = await db.query<{ id: number }>("SELECT id FROM sessions WHERE code = $1", [code]);
  return { id: Number(rows[0]!.id), code };
}

describe("个人 AI 面试报告、阿里云延迟短信与招聘页查询全链路闭环", () => {
  it("Agent面Pass 自动生成报告并排入延迟短信；缓冲期恢复阶段自动撤销；正式发信与回执同步闭环", async () => {
    const cookie = await login();
    const cand = await createScoredCandidate({ name: "林晓", contact: "13800138000" });

    // 1. 标记 Pass（agent_done）→ 立即入队生成报告 + 延迟排入短信
    const passRes = await app.request(`/api/admin/candidates/${cand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "rejected" }),
    });
    expect(passRes.status).toBe(200);

    // 运行立即生成的报告任务（延迟短信任务此时尚未到 run_at）
    const { deps } = scoreDeps(db, config, new MockScorer());
    await runOnce(deps);

    const repRows = await db.query("SELECT share_token, status FROM candidate_reports WHERE session_id = $1", [cand.id]);
    expect(repRows.rows[0]?.status).toBe("ready");
    const token = repRows.rows[0]!.share_token as string;

    const smsRows1 = await db.query("SELECT id, status, phone_mask FROM sms_notifications WHERE session_id = $1", [cand.id]);
    expect(smsRows1.rows[0]).toMatchObject({ status: "scheduled", phone_mask: "138****8000" });

    // 2. 误操作恢复阶段 → 待发短信必须自动撤销！
    const restoreRes = await app.request(`/api/admin/candidates/${cand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ restore: true }),
    });
    expect(restoreRes.status).toBe(200);
    const smsRows2 = await db.query("SELECT status FROM sms_notifications WHERE id = $1", [smsRows1.rows[0]!.id]);
    expect(smsRows2.rows[0]?.status).toBe("cancelled");

    // 3. 配置阿里云凭证并关闭 Dry Run → 再次 Pass 并点击立即发送 + 同步回执
    const cfgPut = await app.request("/api/admin/settings/sms-report", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        enabled: true,
        dry_run: false,
        access_key_id: "LTAI5tLiveTest",
        access_key_secret: "LiveSecret123",
        sign_name: "JobAI",
        template_code: "SMS_478920156",
        template_mode: "link",
      }),
    });
    expect(cfgPut.status).toBe(200);

    await app.request(`/api/admin/candidates/${cand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "rejected" }),
    });

    const sendNowRes = await app.request(`/api/admin/candidates/${cand.id}/sms/send-now`, {
      method: "POST",
      headers: { cookie },
    });
    expect(sendNowRes.status).toBe(200);
    const sendNowBody = (await sendNowRes.json()) as { ok: boolean; status: string; notification_id: number };
    expect(sendNowBody).toMatchObject({ ok: true, status: "sent" });
    expect(smsMockCalls[0]?.action).toBe("SendSms");
    expect(smsMockCalls[0]?.auth).toContain("ACS3-HMAC-SHA256");

    // 同步阿里云真实送达回执
    const syncRes = await app.request(`/api/admin/sms-logs/${sendNowBody.notification_id}/sync-receipt`, {
      method: "POST",
      headers: { cookie },
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { ok: boolean; status: string; errCode: string };
    expect(syncBody).toMatchObject({ ok: true, status: "delivered", errCode: "DELIVRD" });

    // 4. 候选人打开个人报告、留存未来合作意向、提交反馈
    const rptRes = await app.request(`/api/v1/reports/${token}`);
    expect(rptRes.status).toBe(200);
    expect(rptRes.headers.get("x-robots-tag")).toContain("noindex");
    const rptData = (await rptRes.json()) as { report: { candidate_name: string; modules: unknown[]; dimensions: unknown[] } };
    expect(rptData.report.candidate_name).toBe("林晓");
    expect(rptData.report.modules).toHaveLength(3);
    expect(rptData.report.dimensions).toHaveLength(11);

    const coopRes = await app.request(
      `/api/v1/reports/${token}/interest`,
      json({ interested: true, tags: ["new_role", "project"] }),
    );
    expect(coopRes.status).toBe(200);

    const fbRes = await app.request(`/api/v1/reports/${token}/feedback`, json({ rating: "warm" }));
    expect(fbRes.status).toBe(200);

    // 后台按「有合作意向」筛选能精准查出该候选人
    const listRes = await app.request("/api/admin/candidates?coop=1", { headers: { cookie } });
    const listData = (await listRes.json()) as { items: { id: number; coop_interest: boolean }[] };
    expect(listData.items.some((x) => x.id === cand.id && x.coop_interest)).toBe(true);
  });

  it("无有效手机号候选人跳过短信但照常生成报告，且可在 /result 凭姓名直接查询；同名自动防泄露消歧", async () => {
    const cookie = await login();
    const noPhoneCand = await createScoredCandidate({ name: "周明轩", contact: "微信 zhou_mx" });
    await app.request(`/api/admin/candidates/${noPhoneCand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "rejected" }),
    });
    const smsRes = await db.query("SELECT status FROM sms_notifications WHERE session_id = $1", [noPhoneCand.id]);
    expect(smsRes.rows[0]?.status).toBe("skipped_no_phone");

    // 仅凭姓名在招聘页统一查询入口查出进度与报告（若尚未生成则按需实时生成）
    const lookupRes = await app.request("/api/v1/result/lookup", json({ query: "周明轩" }));
    expect(lookupRes.status).toBe(200);
    const lookupBody = (await lookupRes.json()) as { status: string; items: { has_report: boolean; report_url: string; has_phone: boolean }[] };
    expect(lookupBody.status).toBe("ok");
    expect(lookupBody.items).toHaveLength(1);
    expect(lookupBody.items[0]?.has_phone).toBe(false);
    expect(lookupBody.items[0]?.has_report).toBe(true);
    expect(lookupBody.items[0]?.report_url).toMatch(/^\/r\/[0-9a-zA-Z]{10}$/);

    // 重名防泄露测试：两位不同手机号的「张伟」
    await createScoredCandidate({ name: "张伟", contact: "13611118821" });
    await createScoredCandidate({ name: "张伟", contact: "15822223309" });

    const dupRes = await app.request("/api/v1/result/lookup", json({ query: "张伟" }));
    const dupBody = (await dupRes.json()) as { status: string; match_count: number; items?: unknown };
    expect(dupBody.status).toBe("need_verification");
    expect(dupBody.match_count).toBe(2);
    expect(dupBody.items).toBeUndefined();

    // 补充手机号后 4 位精准定位本人
    const verifiedRes = await app.request("/api/v1/result/lookup", json({ query: "张伟", verifier: "8821" }));
    const verifiedBody = (await verifiedRes.json()) as { status: string; items: { phone_mask: string }[] };
    expect(verifiedBody.status).toBe("ok");
    expect(verifiedBody.items).toHaveLength(1);
    expect(verifiedBody.items[0]?.phone_mask).toBe("136****8821");
  });

  it("演练模式（Dry Run）执行短信不调用外部阿里云接口，且 /result 与 /r/:token 页面返回 noindex", async () => {
    const cookie = await login();
    const cand = await createScoredCandidate({ name: "苏念", contact: "18566778899" });
    await app.request(`/api/admin/candidates/${cand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "rejected" }),
    });
    const smsRow = await db.query<{ id: number }>("SELECT id FROM sms_notifications WHERE session_id = $1", [cand.id]);
    const execRes = await executeSmsNotification(db, config, Number(smsRow.rows[0]!.id), { fetchFn: mockAliyunFetch });
    expect(execRes.status).toBe("dry_run");
    expect(smsMockCalls).toHaveLength(0);

    const pageResult = await app.request("/result");
    expect(pageResult.status).toBe(200);
    expect(pageResult.headers.get("x-robots-tag")).toContain("noindex");
    const robots = await app.request("/robots.txt");
    const robotsTxt = await robots.text();
    expect(robotsTxt).toContain("Disallow: /r/");
    expect(robotsTxt).toContain("Disallow: /result");
  });

  it("阶段从推进转为 Pass 时报告开场白实时对齐不穿帮；短信网络抖动重试不会误判终态失败", async () => {
    const cookie = await login();
    const cand = await createScoredCandidate({ name: "陆沉", contact: "13700137000" });

    // 1. 先推进到初试并生成热身报告（此时快照开场白包含「下一轮」）
    await app.request(`/api/admin/candidates/${cand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "first_pending" }),
    });
    const genRes = await app.request(`/api/admin/candidates/${cand.id}/report/generate`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ force: true }),
    });
    const { report: repMeta } = (await genRes.json()) as { report: { share_token: string } };
    const rpt1 = (await (await app.request(`/api/v1/reports/${repMeta.share_token}`)).json()) as {
      report: { opening_paragraphs: string[]; stage_conclusion?: { stage_label: string; tone: string } };
    };
    expect(rpt1.report.opening_paragraphs.join("")).toContain("下一轮面试流程");
    expect(rpt1.report.stage_conclusion?.tone).toBe("progress");

    // 2. 随后改为 Pass（不重跑 Worker），直接读取报告必须实时对齐为坦诚尊重的 Pass 结论而非「进入初试」
    await app.request(`/api/admin/candidates/${cand.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "rejected", rejected_stage: "first_done" }),
    });
    const rpt2 = (await (await app.request(`/api/v1/reports/${repMeta.share_token}`)).json()) as {
      review_status: string;
      report: { opening_paragraphs: string[]; stage_conclusion?: { stage_label: string; tone: string; role_focus_note: string } };
    };
    expect(rpt2.review_status).toBe("rejected");
    expect(rpt2.report.opening_paragraphs.join("")).not.toContain("下一轮面试流程");
    expect(rpt2.report.opening_paragraphs.join("")).toContain("暂未与我们当下阶段的岗位侧重完全匹配");
    expect(rpt2.report.stage_conclusion?.tone).toBe("warm");
    expect(rpt2.report.stage_conclusion?.role_focus_note.length).toBeGreaterThan(10);

    // 3. 配置正式通道后模拟第 1 次网络超时（canRetry=true）保持 scheduled，第 2 次重试正常送出
    await app.request("/api/admin/settings/sms-report", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        enabled: true,
        dry_run: false,
        access_key_id: "LTAI5tRetry",
        access_key_secret: "RetrySecret",
        sign_name: "JobAI",
        template_code: "SMS_RETRY_001",
      }),
    });
    const ins = await db.query<{ id: number }>(
      `INSERT INTO sms_notifications (session_id, trigger_stage, phone_mask, status, template_mode, template_code, scheduled_at, triggered_by)
       VALUES ($1, 'agent_done', '137****7000', 'scheduled', 'link', 'SMS_RETRY_001', now(), '测试')
       RETURNING id`,
      [cand.id],
    );
    const nid = Number(ins.rows[0]!.id);
    const flakyFetch = (async () => {
      throw new Error("ETIMEDOUT");
    }) as unknown as typeof fetch;

    await expect(
      executeSmsNotification(db, config, nid, { canRetry: true, fetchFn: flakyFetch }),
    ).rejects.toThrow("ETIMEDOUT");

    const afterAttempt1 = await db.query<{ status: string; provider_code: string }>(
      "SELECT status, provider_code FROM sms_notifications WHERE id = $1",
      [nid],
    );
    expect(afterAttempt1.rows[0]).toEqual({ status: "scheduled", provider_code: "RETRYING_NETWORK" });

    // 第 2 次重试网络恢复 -> 顺利发出
    const attempt2 = await executeSmsNotification(db, config, nid, { canRetry: false, fetchFn: mockAliyunFetch });
    expect(attempt2.status).toBe("sent");
  });
});
