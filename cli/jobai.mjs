#!/usr/bin/env node
/**
 * JobAI 招聘 Agent CLI（jobai）
 * - 支持 AI 工作台永久设备授权绑定（与超级管理员一致的全部后台权限）
 * - 支持候选人、HR 用户、飞书机器人、日报推送、飞书日历全量管理
 * - 支持前端页面零停机线上迭代/回滚、代码校验构建与面试协议热发布
 */

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(CLI_DIR, "..");
const CRED_FILE = process.env.JOBAI_CRED_FILE || process.env.HIRE_CRED_FILE || path.join(os.homedir(), ".jobai", "credentials.json");
const DEFAULT_SERVER = (process.env.JOBAI_SERVER || process.env.HIRE_SERVER || "http://127.0.0.1:8790").replace(/\/+$/, "");

const ALLOWED_WEB_EXTS = new Set([".html", ".css", ".js", ".svg", ".png", ".ico", ".json"]);

// ==================== 参数解析 ====================

const BOOLEAN_FLAGS = new Set(["json", "help", "no-wait", "skip-tests", "push-brief", "revoke"]);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 2) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true;
        } else {
          const next = argv[i + 1];
          if (next !== undefined && !next.startsWith("--")) {
            flags[key] = next;
            i++;
          } else {
            flags[key] = true;
          }
        }
      }
    } else if (a === "-q" && argv[i + 1]) {
      flags.q = argv[++i];
    } else if (a === "-h") {
      flags.help = true;
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

// ==================== 凭据存储（0600 权限） ====================

function readCreds() {
  try {
    const raw = fs.readFileSync(CRED_FILE, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeCreds(creds) {
  const dir = path.dirname(CRED_FILE);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2) + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(CRED_FILE, 0o600);
  } catch {}
}

function removeCreds() {
  try {
    fs.unlinkSync(CRED_FILE);
  } catch {}
}

function resolveConnection(flags) {
  const saved = readCreds();
  const server = String(flags.server || process.env.HIRE_SERVER || saved?.server || DEFAULT_SERVER).replace(/\/+$/, "");
  const token = String(process.env.HIRE_TOKEN || saved?.token || "");
  return { server, token, saved };
}

function requireAuth(flags) {
  const conn = resolveConnection(flags);
  if (!conn.token) {
    fail("当前设备尚未完成永久授权。请先运行：npm run cli -- auth login --server " + conn.server);
  }
  return conn;
}

// ==================== 输出与 HTTP 工具 ====================

let JSON_MODE = false;

function out(data, humanLines) {
  if (JSON_MODE) {
    console.log(JSON.stringify(data, null, 2));
  } else if (humanLines) {
    console.log(Array.isArray(humanLines) ? humanLines.join("\n") : humanLines);
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

function fail(msg, code = 1, extra) {
  if (JSON_MODE) {
    console.error(JSON.stringify({ ok: false, error: msg, ...(extra ? { detail: extra } : {}) }, null, 2));
  } else {
    console.error(`错误：${msg}`);
  }
  process.exit(code);
}

async function apiRequest(conn, apiPath, opts = {}) {
  const url = `${conn.server}${apiPath}`;
  const isForm = opts.body instanceof FormData;
  const headers = {
    ...(conn.token ? { authorization: `Bearer ${conn.token}` } : {}),
    ...(!isForm && opts.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(opts.headers || {}),
  };
  const body = isForm ? opts.body : opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  let res;
  try {
    res = await fetch(url, { method: opts.method || "GET", headers, body, signal: AbortSignal.timeout(opts.timeoutMs || 30_000) });
  } catch (err) {
    fail(`无法连接服务 ${url}：${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    fail(msg, 1, { status: res.status, code: data?.error?.code, path: apiPath });
  }
  return data;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseBool(v) {
  if (v === true || v === "true" || v === "1") return true;
  if (v === false || v === "false" || v === "0") return false;
  return undefined;
}

// ==================== 帮助文档 ====================

function showHelp() {
  console.log(`JobAI 招聘 Agent CLI（jobai）— 永久授权全量管理 + 代码与页面迭代

用法：
  npm run cli -- <模块> <子命令> [参数] [--json]
  hire <模块> <子命令> [参数] [--json]

1. 永久设备授权（AI 工作台绑定）
  auth login --server <URL> [--name <设备名>] [--timeout 300]   发起配对并等待管理员批准永久授权
  auth status                                                   查看当前设备授权与连通状态
  auth whoami                                                   查询当前生效身份与角色
  auth devices                                                  列出所有已授权/待审批 CLI 设备
  auth approve <HIR-XXXXXX|id>                                  批准待配对设备的永久授权
  auth reject <HIR-XXXXXX|id>                                   拒绝待配对设备
  auth revoke <deviceId>                                        吊销设备永久授权
  auth logout                                                   清除本机凭据

2. 招聘核心与候选人管理（与超级管理员同等权限）
  health                                                        检查服务健康与线上发布版本
  stats                                                         查看核心招聘统计与趋势
  candidates list [--status all|pending_agent|agent_done|first_pending|first_done|second_round|hired|rejected|in_interview] [--rejected-stage resume|agent_done|first_pending|first_done|second_round] [--agent ...] [--track ...] [--rec ...] [--sort ...] [-q ...]
  candidates get <id>                                           查看候选人完整详情、维度评分与问答
  candidates review <id> [--status ...] [--rejected-stage ...] [--restore] [--notes "..."] [--education "..."]   更新候选人漏斗阶段、Pass 归因、备注与学历
  candidates rescore <id>                                       触发重新 AI 评分
  candidates backfill-age [--force]                             批量识别并计算回填所有候选人年龄
  candidates attachments <id>                                   查看候选人简历附件列表
  candidates attach <id> <filePath>                             上传候选人简历附件（PDF/Word/MD/图片）
  candidates detach <id> <attId>                                删除候选人简历附件
  candidates schedule <id> --title "..." --start <ISO> --end <ISO> [--interviewer ...] [--open-id ...] [--location ...] [--bot-id <n>] [--notes ...]

3. 面试日程与飞书日历
  schedules list                                                查看面试日程与飞书日历同步状态
  schedules sync <scheduleId>                                   触发/重试同步至飞书日历
  schedules delete <scheduleId>                                 取消面试日程

4. 用户与 HR 岗位管理
  users list                                                    查看全部后台账号
  users create --username <u1> --name <姓名> --password <密码> [--role hr|super_admin] [--title ...] [--email ...] [--open-id ...]
  users update <id> [--name ...] [--role ...] [--title ...] [--email ...] [--open-id ...] [--password ...]
  users disable <id> / users enable <id> / users delete <id>

5. 飞书机器人与自动日报
  bots list                                                     查看已绑定机器人、日报与日志
  bots create --name <名> --webhook <URL> [--secret ...] [--daily-time 18:00] [--daily-enabled true|false] [--notify-score true|false] [--calendar-enabled true|false] [--app-id ...] [--app-secret ...] [--calendar-id ...]
  bots update <id> [...]                                        更新机器人配置
  bots test <id>                                                发送连通测试卡片与日历凭证检查
  bots push-daily <id>                                          立即向机器人推送今日招聘日报
  bots delete <id>                                              解绑删除机器人

  sms status                                                    查看阿里云短信通道状态与报告/合作意向统计
  sms logs [--status ...] [--limit 30]                          查看个人报告短信发送流水与送达回执

6. 前端页面零停机线上迭代与代码发布
  web deploy [--dir web] --note "<迭代说明>"                    校验打包并零停机发布本地前端页面
  web releases                                                  查看历史页面发布版本与当前生效版本
  web rollback <WEB-...|disk>                                   秒级回滚至指定版本或本地磁盘默认版本

  code status                                                   查看本地 Git/构建与远端线上版本总览
  code check [--skip-tests]                                     运行本地 typecheck + build + test 门禁
  code brief-deploy [--file agent/brief.md] --note "<说明>"     线上热发布 AI 面试协议 brief.md
  code deploy --note "<说明>" [--skip-tests] [--push-brief]     全流程迭代：代码校验构建 + 页面零停机发布 + 归档发布单
  code releases                                                 查看代码与协议发布记录
  code rollback <CODE-...|disk>                                 回滚线上 AI 面试协议版本

7. 操作审计
  audit list [--limit 50] [--action ...] [--actor ...]          查看后台与 CLI 全量操作审计日志`);
}

// ==================== 本地代码与页面打包工具 ====================

function scanWebFiles(dirPath) {
  const absDir = path.resolve(dirPath);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    fail(`前端目录不存在：${absDir}`);
  }
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  const files = [];
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    if (ent.name.startsWith(".")) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!ALLOWED_WEB_EXTS.has(ext)) continue;
    const full = path.join(absDir, ent.name);
    // 校验 JS 文件语法，防止把有语法错误的前端脚本推到线上
    if (ext === ".js") {
      const check = spawnSync(process.execPath, ["--check", full], { encoding: "utf8" });
      if (check.status !== 0) {
        fail(`前端脚本语法校验失败 (${ent.name})：\n${check.stderr || check.stdout}`);
      }
    }
    const buf = fs.readFileSync(full);
    files.push({
      path: ent.name,
      content_b64: buf.toString("base64"),
      size: buf.length,
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
    });
  }
  if (!files.length) fail(`目录 ${absDir} 中未找到可发布的前端文件（html/css/js/svg/png/ico/json）`);
  return { absDir, files };
}

function runNpmScript(scriptName) {
  const started = Date.now();
  const res = spawnSync("npm", ["run", scriptName], {
    cwd: PROJECT_ROOT,
    encoding: "utf8",
    stdio: JSON_MODE ? "pipe" : "inherit",
  });
  return {
    script: scriptName,
    ok: res.status === 0,
    exit_code: res.status ?? 1,
    duration_ms: Date.now() - started,
    ...(res.status !== 0 && JSON_MODE ? { stderr: (res.stderr || res.stdout || "").slice(-1500) } : {}),
  };
}

function readGitInfo() {
  const runGit = (args) => {
    try {
      return execFileSync("git", args, { cwd: PROJECT_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  return {
    branch: runGit(["rev-parse", "--abbrev-ref", "HEAD"]),
    commit: runGit(["rev-parse", "HEAD"]),
    short_commit: runGit(["rev-parse", "--short", "HEAD"]),
    dirty_files: runGit(["status", "--short"])
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

// ==================== 各命令实现 ====================

async function handleAuth(sub, args, flags) {
  if (sub === "login") {
    const server = String(flags.server || process.env.HIRE_SERVER || readCreds()?.server || DEFAULT_SERVER).replace(/\/+$/, "");
    const deviceName = String(flags.name || `${os.hostname()} · AI 工作台`);
    const timeoutSec = Math.max(30, Number(flags.timeout || 300) || 300);

    const pair = await apiRequest({ server, token: "" }, "/api/admin/cli/pair", {
      method: "POST",
      body: { name: deviceName, hostname: os.hostname(), platform: `${os.platform()}/${os.arch()}` },
    });

    if (!JSON_MODE) {
      console.log("");
      console.log("正在申请永久 CLI 超级管理员授权：");
      console.log(`  配对短码：${pair.device_code}`);
      console.log(`  审批链接：${pair.approve_url}`);
      console.log("");
      console.log("请将上述配对短码或审批链接交给超级管理员，在后台「CLI 设备与发布」点击「批准永久授权」。");
      console.log(`等待审批中（最多等待 ${timeoutSec} 秒）…`);
    } else {
      // JSON 模式支持非阻塞发起（--no-wait）；阻塞模式下把配对码/审批链接输出到 stderr，保持 stdout 为最终纯 JSON
      if (flags["no-wait"]) {
        out({ ok: true, status: "pending", server, ...pair });
        return;
      }
      console.error(JSON.stringify({ event: "pairing", server, device_code: pair.device_code, approve_url: pair.approve_url }));
    }

    const deadline = Date.now() + timeoutSec * 1000;
    while (Date.now() < deadline) {
      await sleep(2000);
      const poll = await apiRequest({ server, token: "" }, "/api/admin/cli/poll", {
        method: "POST",
        body: { device_code: pair.device_code, poll_secret: pair.poll_secret },
      });
      if (poll.status === "approved" && poll.token) {
        writeCreds({
          server,
          token: poll.token,
          device: poll.device,
          authorized_at: new Date().toISOString(),
        });
        out(
          { ok: true, status: "approved", server, device: poll.device, cred_file: CRED_FILE },
          `永久授权成功！设备「${poll.device.name}」（${poll.device.token_prefix}••••）已永久绑定至 ${server}，具备全部超级管理员与发布权限。`,
        );
        return;
      }
      if (poll.status === "rejected") fail("管理员已拒绝该设备的授权申请");
      if (poll.status === "expired") fail("配对短码已过期，请重新运行 auth login");
    }
    fail("等待管理员审批超时，请重新发起配对");
  }

  if (sub === "claim") {
    const server = String(flags.server || process.env.HIRE_SERVER || DEFAULT_SERVER).replace(/\/+$/, "");
    const code = String(flags.code || args[0] || "");
    const pollSecret = String(flags["poll-secret"] || args[1] || "");
    if (!code || !pollSecret) fail("用法：auth claim --server <URL> --code <HIR-XXXXXX> --poll-secret <secret>");
    const poll = await apiRequest({ server, token: "" }, "/api/admin/cli/poll", {
      method: "POST",
      body: { device_code: code, poll_secret: pollSecret },
    });
    if (poll.status === "approved" && poll.token) {
      writeCreds({
        server,
        token: poll.token,
        device: poll.device,
        authorized_at: new Date().toISOString(),
      });
      out(
        { ok: true, status: "approved", server, device: poll.device, cred_file: CRED_FILE },
        `已领取永久令牌并保存到本机：${poll.device.name}（${poll.device.token_prefix}••••）`,
      );
      return;
    }
    out({ ok: false, status: poll.status }, `当前配对状态：${poll.status}`);
    return;
  }

  if (sub === "status") {
    const conn = resolveConnection(flags);
    if (!conn.token) {
      out(
        { authorized: false, server: conn.server, cred_file: CRED_FILE },
        `未授权：目标服务 ${conn.server}（运行 npm run cli -- auth login --server ${conn.server} 进行永久绑定）`,
      );
      return;
    }
    try {
      const me = await apiRequest(conn, "/api/admin/me");
      out(
        {
          authorized: true,
          permanent: true,
          server: conn.server,
          cred_file: CRED_FILE,
          user: me.user,
          device: conn.saved?.device || null,
        },
        `已永久授权：${me.user.name}（角色：${me.user.role}）@ ${conn.server}`,
      );
    } catch {
      out({ authorized: false, server: conn.server, error: "令牌已失效或被吊销" }, "本地令牌已失效或已被后台吊销，请重新执行 auth login");
      process.exit(1);
    }
    return;
  }

  if (sub === "whoami") {
    const conn = requireAuth(flags);
    const me = await apiRequest(conn, "/api/admin/me");
    out(me, `${me.user.name} (${me.user.role} · via ${me.user.via})`);
    return;
  }

  if (sub === "devices") {
    const conn = requireAuth(flags);
    const data = await apiRequest(conn, "/api/admin/cli/devices");
    out(
      data,
      (data.items || []).map((d) => `#${d.id} [${d.status}] ${d.device_code} ${d.name} (${d.token_prefix || "未签发"})`).join("\n") || "暂无设备",
    );
    return;
  }

  if (sub === "approve") {
    const code = args[0];
    if (!code) fail("请提供配对短码或设备 ID，例如：auth approve HIR-XXXXXX");
    const conn = requireAuth(flags);
    const data = await apiRequest(conn, `/api/admin/cli/devices/${encodeURIComponent(code)}/approve`, { method: "POST" });
    out(data, `已批准永久授权：${data.device.name} (${data.device.device_code})`);
    return;
  }

  if (sub === "reject") {
    const code = args[0];
    if (!code) fail("请提供配对短码或设备 ID");
    const conn = requireAuth(flags);
    const data = await apiRequest(conn, `/api/admin/cli/devices/${encodeURIComponent(code)}/reject`, { method: "POST" });
    out(data, `已拒绝设备 ${code}`);
    return;
  }

  if (sub === "revoke") {
    const id = args[0];
    if (!id) fail("请提供设备 ID");
    const conn = requireAuth(flags);
    const data = await apiRequest(conn, `/api/admin/cli/devices/${encodeURIComponent(id)}/revoke`, { method: "POST" });
    out(data, `已吊销设备 #${id} 的永久授权`);
    return;
  }

  if (sub === "logout") {
    let revokedServer = false;
    if (flags.revoke) {
      const conn = resolveConnection(flags);
      const devId = conn.saved?.device?.id;
      if (conn.token && devId) {
        try {
          await apiRequest(conn, `/api/admin/cli/devices/${encodeURIComponent(devId)}/revoke`, { method: "POST" });
          revokedServer = true;
        } catch {}
      }
    }
    removeCreds();
    out(
      { ok: true, revoked_server: revokedServer, cred_file: CRED_FILE },
      revokedServer ? "已吊销服务端永久令牌并清除本机 CLI 凭据" : "已清除本机 CLI 凭据",
    );
    return;
  }

  fail(`未知 auth 子命令：${sub || "(空)"}`);
}

async function handleCandidates(sub, args, flags) {
  const conn = requireAuth(flags);
  if (sub === "list") {
    const params = new URLSearchParams();
    if (flags.status) params.set("status", String(flags.status));
    if (flags["rejected-stage"]) params.set("rejected_stage", String(flags["rejected-stage"]));
    if (flags.agent) params.set("agent", String(flags.agent));
    if (flags.track) params.set("track", String(flags.track));
    if (flags.rec) params.set("recommendation", String(flags.rec));
    if (flags.sort) params.set("sort", String(flags.sort));
    if (flags.q) params.set("q", String(flags.q));
    const data = await apiRequest(conn, `/api/admin/candidates?${params.toString()}`);
    out(
      data,
      (data.items || [])
        .map((c) => {
          const stText = c.review_status === "rejected" && c.rejected_stage ? `rejected(${c.rejected_stage})` : c.review_status;
          return `#${c.id} ${c.name} (${c.code}) | 学历:${c.education || "-"} | Agent:${c.client || "-"} | 分:${c.total ?? "-"} (${c.recommendation || "-"}) | 进度:${stText} | 附件:${c.attachment_count}`;
        })
        .join("\n") || "暂无候选人",
    );
    return;
  }
  if (sub === "get") {
    const id = args[0];
    if (!id) fail("请提供候选人 ID");
    const data = await apiRequest(conn, `/api/admin/candidates/${id}`);
    const stText = data.review_status === "rejected" && data.rejected_stage ? `rejected(${data.rejected_stage})` : data.review_status;
    out(data, `#${data.id} ${data.name} (${data.code}) · 学历 ${data.education || "未填写"} · 总分 ${data.total ?? "-"} · ${data.recommendation || "-"} · 状态 ${stText}`);
    return;
  }
  if (sub === "review") {
    const id = args[0];
    if (!id) fail("请提供候选人 ID");
    const body = {};
    if (flags.status) body.status = String(flags.status);
    if (flags["rejected-stage"]) body.rejected_stage = String(flags["rejected-stage"]);
    if (flags.restore) body.restore = true;
    if (flags.notes !== undefined) body.notes = String(flags.notes);
    if (flags.education !== undefined) body.education = String(flags.education);
    if (!Object.keys(body).length) fail("请提供 --status、--restore、--notes 或 --education");
    const data = await apiRequest(conn, `/api/admin/candidates/${id}`, { method: "PATCH", body });
    out(data, `已更新候选人 #${id}`);
    return;
  }
  if (sub === "rescore") {
    const id = args[0];
    if (!id) fail("请提供候选人 ID");
    const data = await apiRequest(conn, `/api/admin/candidates/${id}/rescore`, { method: "POST" });
    out(data, `已触发候选人 #${id} 重新评分`);
    return;
  }
  if (sub === "backfill-age") {
    const qs = flags.force ? "?force=1" : "";
    const data = await apiRequest(conn, `/api/admin/candidates/backfill-age${qs}`, { method: "POST", timeoutMs: 120_000 });
    out(
      data,
      `已扫描 ${data.scanned ?? 0} 位候选人，更新年龄 ${data.updated ?? 0} 位` +
        (Array.isArray(data.items) && data.items.length
          ? "\n" + data.items.map((x) => `  #${x.id} ${x.name}: ${x.age}岁 (${x.source})`).join("\n")
          : ""),
    );
    return;
  }
  if (sub === "attachments") {
    const id = args[0];
    if (!id) fail("请提供候选人 ID");
    const data = await apiRequest(conn, `/api/admin/candidates/${id}`);
    const list = data.attachments || [];
    out({ items: list }, list.map((a) => `#${a.id} ${a.filename} (${a.size_bytes}B) by ${a.uploaded_by}`).join("\n") || "暂无简历附件");
    return;
  }
  if (sub === "attach") {
    const [id, filePath] = args;
    if (!id || !filePath) fail("用法：candidates attach <id> <filePath>");
    const abs = path.resolve(filePath);
    if (!fs.existsSync(abs)) fail(`文件不存在：${abs}`);
    const buf = fs.readFileSync(abs);
    const fd = new FormData();
    fd.append("file", new File([buf], path.basename(abs)));
    const data = await apiRequest(conn, `/api/admin/candidates/${id}/attachments`, { method: "POST", body: fd });
    out(data, `已上传简历附件 #${data.attachment.id}：${data.attachment.filename}`);
    return;
  }
  if (sub === "detach") {
    const [id, attId] = args;
    if (!id || !attId) fail("用法：candidates detach <candidateId> <attachmentId>");
    const data = await apiRequest(conn, `/api/admin/candidates/${id}/attachments/${attId}`, { method: "DELETE" });
    out(data, `已删除附件 #${attId}`);
    return;
  }
  if (sub === "schedule") {
    const id = args[0];
    if (!id || !flags.title || !flags.start || !flags.end) {
      fail("用法：candidates schedule <id> --title <主题> --start <ISO时间> --end <ISO时间> [--interviewer ...] [--open-id ...] [--location ...] [--bot-id <n>] [--notes ...]");
    }
    const loc = String(flags.location || "线下");
    const offline = !/飞书|腾讯|视频|线上|zoom|teams|电话|语音|meeting/i.test(loc);
    const interviewerName = String(flags.interviewer || (offline ? "管理员" : ""));
    const openId = flags["open-id"] !== undefined ? String(flags["open-id"]) : "";
    const body = {
      title: String(flags.title),
      start_at: String(flags.start),
      end_at: String(flags.end),
      interviewer_name: interviewerName,
      interviewer_open_id: openId,
      location: loc,
      notes: String(flags.notes || ""),
      ...(flags["bot-id"] ? { bot_id: Number(flags["bot-id"]) } : {}),
    };
    const data = await apiRequest(conn, `/api/admin/candidates/${id}/schedules`, { method: "POST", body });
    out(data, `已创建面试日程 #${data.schedule.id}（同步状态：${data.schedule.sync_status}）`);
    return;
  }
  fail(`未知 candidates 子命令：${sub || "(空)"}`);
}

async function handleSchedules(sub, args, flags) {
  const conn = requireAuth(flags);
  if (sub === "list") {
    const data = await apiRequest(conn, "/api/admin/schedules");
    out(
      data,
      (data.items || [])
        .map((s) => `#${s.id} ${s.candidate_name} | ${s.title} | ${s.start_at} | 同步:${s.sync_status}`)
        .join("\n") || "暂无面试日程",
    );
    return;
  }
  if (sub === "sync") {
    const id = args[0];
    if (!id) fail("请提供日程 ID");
    const data = await apiRequest(conn, `/api/admin/schedules/${id}/sync`, { method: "POST" });
    out(data, `日程 #${id} 同步状态：${data.schedule.sync_status}`);
    return;
  }
  if (sub === "delete") {
    const id = args[0];
    if (!id) fail("请提供日程 ID");
    const data = await apiRequest(conn, `/api/admin/schedules/${id}`, { method: "DELETE" });
    out(data, `已取消面试日程 #${id}`);
    return;
  }
  fail(`未知 schedules 子命令：${sub || "(空)"}`);
}

async function handleUsers(sub, args, flags) {
  const conn = requireAuth(flags);
  if (sub === "list") {
    const data = await apiRequest(conn, "/api/admin/users");
    out(
      data,
      (data.items || [])
        .map((u) => `#${u.id} ${u.name} (${u.username}) | ${u.role} · ${u.title} | ${u.status}`)
        .join("\n") || "暂无后台自定义账号",
    );
    return;
  }
  if (sub === "create") {
    if (!flags.username || !flags.name || !flags.password) {
      fail("用法：users create --username <账号> --name <姓名> --password <密码> [--role hr|super_admin] [--title ...] [--email ...] [--open-id ...]");
    }
    const body = {
      username: String(flags.username),
      name: String(flags.name),
      password: String(flags.password),
      role: String(flags.role || "hr"),
      title: String(flags.title || (flags.role === "super_admin" ? "超级管理员" : "HR 招聘专员")),
      email: flags.email ? String(flags.email) : "",
      feishu_open_id: flags["open-id"] ? String(flags["open-id"]) : "",
    };
    const data = await apiRequest(conn, "/api/admin/users", { method: "POST", body });
    out(data, `已创建账号 #${data.user.id}：${data.user.name} (${data.user.username} · ${data.user.role})`);
    return;
  }
  if (sub === "update") {
    const id = args[0];
    if (!id) fail("请提供用户 ID");
    const body = {};
    if (flags.name) body.name = String(flags.name);
    if (flags.role) body.role = String(flags.role);
    if (flags.title) body.title = String(flags.title);
    if (flags.email !== undefined) body.email = flags.email === "" ? null : String(flags.email);
    if (flags["open-id"] !== undefined) body.feishu_open_id = flags["open-id"] === "" ? null : String(flags["open-id"]);
    if (flags.password) body.password = String(flags.password);
    if (flags.status) body.status = String(flags.status);
    const data = await apiRequest(conn, `/api/admin/users/${id}`, { method: "PATCH", body });
    out(data, `已更新用户 #${id}`);
    return;
  }
  if (sub === "disable" || sub === "enable") {
    const id = args[0];
    if (!id) fail("请提供用户 ID");
    const status = sub === "disable" ? "disabled" : "active";
    const data = await apiRequest(conn, `/api/admin/users/${id}`, { method: "PATCH", body: { status } });
    out(data, `用户 #${id} 已${sub === "disable" ? "停用" : "启用"}`);
    return;
  }
  if (sub === "delete") {
    const id = args[0];
    if (!id) fail("请提供用户 ID");
    const data = await apiRequest(conn, `/api/admin/users/${id}`, { method: "DELETE" });
    out(data, `已删除用户 #${id}`);
    return;
  }
  fail(`未知 users 子命令：${sub || "(空)"}`);
}

async function handleBots(sub, args, flags) {
  const conn = requireAuth(flags);
  if (sub === "list") {
    const data = await apiRequest(conn, "/api/admin/bots");
    out(
      data,
      (data.items || [])
        .map((b) => `#${b.id} ${b.name} | 启用:${b.enabled} | 日报:${b.daily_report_enabled ? b.daily_report_time : "关"} | 日历:${b.calendar_sync_enabled ? "开" : "关"}`)
        .join("\n") || "暂无飞书机器人",
    );
    return;
  }
  if (sub === "create") {
    if (!flags.name || !flags.webhook) {
      fail("用法：bots create --name <名称> --webhook <飞书Webhook URL> [--secret ...] [--daily-time 18:00] [--app-id ...] [--app-secret ...] [--calendar-id ...]");
    }
    const body = {
      name: String(flags.name),
      webhook_url: String(flags.webhook),
      ...(flags.secret ? { webhook_secret: String(flags.secret) } : {}),
      ...(flags["app-id"] ? { app_id: String(flags["app-id"]) } : {}),
      ...(flags["app-secret"] ? { app_secret: String(flags["app-secret"]) } : {}),
      ...(flags["calendar-id"] ? { calendar_id: String(flags["calendar-id"]) } : {}),
      ...(parseBool(flags.enabled) !== undefined ? { enabled: parseBool(flags.enabled) } : {}),
      ...(parseBool(flags["notify-score"]) !== undefined ? { notify_on_score: parseBool(flags["notify-score"]) } : {}),
      ...(parseBool(flags["daily-enabled"]) !== undefined ? { daily_report_enabled: parseBool(flags["daily-enabled"]) } : {}),
      ...(flags["daily-time"] ? { daily_report_time: String(flags["daily-time"]) } : {}),
      ...(parseBool(flags["calendar-enabled"]) !== undefined ? { calendar_sync_enabled: parseBool(flags["calendar-enabled"]) } : {}),
    };
    const data = await apiRequest(conn, "/api/admin/bots", { method: "POST", body });
    out(data, `已绑定飞书机器人 #${data.bot.id}：${data.bot.name}`);
    return;
  }
  if (sub === "update") {
    const id = args[0];
    if (!id) fail("请提供机器人 ID");
    const body = {};
    if (flags.name) body.name = String(flags.name);
    if (flags.webhook) body.webhook_url = String(flags.webhook);
    if (flags.secret !== undefined) body.webhook_secret = flags.secret === "" ? null : String(flags.secret);
    if (flags["app-id"] !== undefined) body.app_id = flags["app-id"] === "" ? null : String(flags["app-id"]);
    if (flags["app-secret"] !== undefined) body.app_secret = flags["app-secret"] === "" ? null : String(flags["app-secret"]);
    if (flags["calendar-id"] !== undefined) body.calendar_id = flags["calendar-id"] === "" ? null : String(flags["calendar-id"]);
    if (parseBool(flags.enabled) !== undefined) body.enabled = parseBool(flags.enabled);
    if (parseBool(flags["notify-score"]) !== undefined) body.notify_on_score = parseBool(flags["notify-score"]);
    if (parseBool(flags["daily-enabled"]) !== undefined) body.daily_report_enabled = parseBool(flags["daily-enabled"]);
    if (flags["daily-time"]) body.daily_report_time = String(flags["daily-time"]);
    if (parseBool(flags["calendar-enabled"]) !== undefined) body.calendar_sync_enabled = parseBool(flags["calendar-enabled"]);
    const data = await apiRequest(conn, `/api/admin/bots/${id}`, { method: "PATCH", body });
    out(data, `已更新飞书机器人 #${id}`);
    return;
  }
  if (sub === "test") {
    const id = args[0];
    if (!id) fail("请提供机器人 ID");
    const data = await apiRequest(conn, `/api/admin/bots/${id}/test`, { method: "POST" });
    out(data, data.message || "连通测试成功");
    return;
  }
  if (sub === "push-daily") {
    const id = args[0];
    if (!id) fail("请提供机器人 ID");
    const data = await apiRequest(conn, `/api/admin/bots/${id}/push-daily`, { method: "POST" });
    out(data, `已推送 ${data.report?.date || "今日"} 招聘日报`);
    return;
  }
  if (sub === "delete") {
    const id = args[0];
    if (!id) fail("请提供机器人 ID");
    const data = await apiRequest(conn, `/api/admin/bots/${id}`, { method: "DELETE" });
    out(data, `已删除机器人 #${id}`);
    return;
  }
  fail(`未知 bots 子命令：${sub || "(空)"}`);
}

async function handleWeb(sub, args, flags) {
  const conn = requireAuth(flags);
  if (sub === "releases") {
    const data = await apiRequest(conn, "/api/admin/web/releases");
    out(
      data,
      [
        `当前线上页面版本：${data.active_release_no || "本地磁盘默认版本"}`,
        ...(data.items || []).map((r) => `  ${r.is_active ? "*" : " "} ${r.release_no} | ${r.file_count} 文件 (${r.total_bytes}B) | ${r.note || "-"} | ${r.created_by}`),
      ],
    );
    return;
  }
  if (sub === "deploy") {
    const webDir = flags.dir ? String(flags.dir) : path.join(PROJECT_ROOT, "web");
    const note = String(flags.note || "CLI 前端页面迭代发布");
    const { absDir, files } = scanWebFiles(webDir);
    const data = await apiRequest(conn, "/api/admin/web/releases", {
      method: "POST",
      body: { note, files: files.map((f) => ({ path: f.path, content_b64: f.content_b64 })) },
      timeoutMs: 60_000,
    });
    out(
      { ok: true, source_dir: absDir, ...data },
      `前端页面已零停机发布上线：${data.release.release_no}（${data.release.file_count} 个文件，SHA-256: ${data.release.bundle_sha256.slice(0, 12)}）`,
    );
    return;
  }
  if (sub === "rollback") {
    const releaseNo = args[0];
    if (!releaseNo) fail("请提供目标发布版本号（WEB-...）或 disk");
    const data = await apiRequest(conn, `/api/admin/web/releases/${encodeURIComponent(releaseNo)}/rollback`, { method: "POST" });
    out(data, `线上页面已回滚至：${data.active_release_no || "本地磁盘默认版本"}`);
    return;
  }
  fail(`未知 web 子命令：${sub || "(空)"}`);
}

async function handleCode(sub, args, flags) {
  if (sub === "status") {
    const git = readGitInfo();
    const conn = resolveConnection(flags);
    let remote = null;
    try {
      remote = await apiRequest({ server: conn.server, token: "" }, "/healthz");
    } catch {
      remote = { ok: false };
    }
    out(
      { project_root: PROJECT_ROOT, git, server: conn.server, authorized: Boolean(conn.token), remote },
      [
        `项目目录：${PROJECT_ROOT}`,
        `Git 分支：${git.branch || "无"} (${git.short_commit || "-"}) · 未提交改动 ${git.dirty_files.length} 个`,
        `远端服务：${conn.server} (${remote?.ok ? "正常" : "不可达"})`,
        `线上页面版本：${remote?.active_web_release || "-"} · 线上协议版本：${remote?.active_brief_release || "-"}`,
      ],
    );
    return;
  }

  if (sub === "check") {
    const steps = [];
    for (const script of flags["skip-tests"] ? ["typecheck", "build"] : ["typecheck", "build", "test"]) {
      const r = runNpmScript(script);
      steps.push(r);
      if (!r.ok) {
        fail(`本地校验步骤 npm run ${script} 未通过`, r.exit_code, { steps });
      }
    }
    out({ ok: true, steps }, `代码校验全部通过：${steps.map((s) => `${s.script}(${s.duration_ms}ms)`).join(" → ")}`);
    return;
  }

  if (sub === "brief-deploy") {
    const conn = requireAuth(flags);
    const file = path.resolve(flags.file ? String(flags.file) : path.join(PROJECT_ROOT, "agent", "brief.md"));
    if (!fs.existsSync(file)) fail(`协议文件不存在：${file}`);
    const payload = fs.readFileSync(file, "utf8");
    const git = readGitInfo();
    const data = await apiRequest(conn, "/api/admin/code/releases", {
      method: "POST",
      body: {
        kind: "brief",
        note: String(flags.note || "CLI 热更新 AI 面试协议"),
        git_commit: git.commit,
        git_branch: git.branch,
        payload,
      },
    });
    out(data, `AI 面试协议已热发布：${data.release.release_no}（版本 ${data.release.version || "-"}）`);
    return;
  }

  if (sub === "deploy") {
    const conn = requireAuth(flags);
    const note = String(flags.note || "CLI 代码与页面全量迭代发布");
    const checks = [];
    for (const script of flags["skip-tests"] ? ["typecheck", "build"] : ["typecheck", "build", "test"]) {
      const r = runNpmScript(script);
      checks.push(r);
      if (!r.ok) fail(`发布中止：npm run ${script} 失败`, r.exit_code, { checks });
    }

    // 1. 推送前端页面零停机发布
    const webDir = flags["web-dir"] ? String(flags["web-dir"]) : path.join(PROJECT_ROOT, "web");
    const { files } = scanWebFiles(webDir);
    const webRes = await apiRequest(conn, "/api/admin/web/releases", {
      method: "POST",
      body: { note, files: files.map((f) => ({ path: f.path, content_b64: f.content_b64 })) },
      timeoutMs: 60_000,
    });

    // 2. 可选热发布 brief.md
    const git = readGitInfo();
    let briefRes = null;
    if (flags["push-brief"]) {
      const briefPath = path.join(PROJECT_ROOT, "agent", "brief.md");
      const payload = fs.readFileSync(briefPath, "utf8");
      briefRes = await apiRequest(conn, "/api/admin/code/releases", {
        method: "POST",
        body: { kind: "brief", note, git_commit: git.commit, git_branch: git.branch, payload },
      });
    }

    // 3. 归档代码迭代发布单
    const codeRes = await apiRequest(conn, "/api/admin/code/releases", {
      method: "POST",
      body: {
        kind: "workspace_build",
        note,
        git_commit: git.commit,
        git_branch: git.branch,
        checksum: webRes.release.bundle_sha256,
        check_summary: {
          steps: checks,
          web_release_no: webRes.release.release_no,
          brief_release_no: briefRes?.release?.release_no ?? null,
        },
      },
    });

    out(
      { ok: true, checks, web_release: webRes.release, brief_release: briefRes?.release ?? null, code_release: codeRes.release },
      [
        `迭代发布完成！`,
        `  代码发布单：${codeRes.release.release_no}`,
        `  页面发布单：${webRes.release.release_no}（${webRes.release.file_count} 个文件已线上生效）`,
        ...(briefRes ? [`  协议发布单：${briefRes.release.release_no}`] : []),
      ],
    );
    return;
  }

  if (sub === "releases") {
    const conn = requireAuth(flags);
    const data = await apiRequest(conn, "/api/admin/code/releases");
    out(
      data,
      [
        `当前线上协议版本：${data.active_brief_release_no || "本地磁盘默认版本"}`,
        ...(data.items || []).map((r) => `  ${r.is_active ? "*" : " "} ${r.release_no} [${r.kind}] ${r.note || "-"} (${r.git_commit?.slice(0, 8) || "-"})`),
      ],
    );
    return;
  }

  if (sub === "rollback") {
    const releaseNo = args[0];
    if (!releaseNo) fail("请提供协议发布单号（CODE-...）或 disk");
    const conn = requireAuth(flags);
    const data = await apiRequest(conn, `/api/admin/code/releases/${encodeURIComponent(releaseNo)}/rollback`, { method: "POST" });
    out(data, `线上 AI 面试协议已回滚至：${data.active_brief_release_no || "本地磁盘默认版本"}`);
    return;
  }

  fail(`未知 code 子命令：${sub || "(空)"}`);
}

// ==================== 主入口 ====================

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  JSON_MODE = Boolean(flags.json);
  if (flags.help || !pos.length) {
    showHelp();
    return;
  }

  const [cmd, sub, ...rest] = pos;
  switch (cmd) {
    case "auth":
      return handleAuth(sub, rest, flags);
    case "health": {
      const conn = resolveConnection(flags);
      const data = await apiRequest({ server: conn.server, token: "" }, "/healthz");
      out(data, `服务健康：OK · 页面版本 ${data.active_web_release} · 协议版本 ${data.brief_version}`);
      return;
    }
    case "stats": {
      const conn = requireAuth(flags);
      const data = await apiRequest(conn, "/api/admin/stats");
      out(
        data,
        `累计提交 ${data.total_submitted}（近7日 ${data.week_submitted}）· 均分 ${data.avg_total ?? "-"} · 优先约面 ${data.priority} · 待处理 ${data.pending}`,
      );
      return;
    }
    case "candidates":
      return handleCandidates(sub, rest, flags);
    case "schedules":
      return handleSchedules(sub, rest, flags);
    case "users":
      return handleUsers(sub, rest, flags);
    case "bots":
      return handleBots(sub, rest, flags);
    case "web":
      return handleWeb(sub, rest, flags);
    case "code":
      return handleCode(sub, rest, flags);
    case "sms": {
      const conn = requireAuth(flags);
      if (sub === "status") {
        const data = await apiRequest(conn, "/api/admin/settings/sms-report");
        const cfg = data.config || {};
        const st = data.stats || {};
        out(
          data,
          `短信通道：${cfg.enabled ? (cfg.dry_run ? "演练模式(Dry Run)" : "正式发送已开启") : "未开启"} · 签名「${cfg.sign_name || "-"}」· 模板 ${cfg.template_code || "未配置"} · 延迟 ${cfg.delay_minutes ?? 45} 分钟\n报告已生成 ${st.reports_ready ?? 0} 份 · 已阅读 ${st.reports_viewed ?? 0} 份 · 合作意向 ${st.coop_count ?? 0} 人 · 短信待发 ${st.sms_scheduled ?? 0} / 已发 ${st.sms_sent ?? 0} / 送达 ${st.sms_delivered ?? 0}`,
        );
        return;
      }
      if (sub === "logs") {
        const p = new URLSearchParams();
        if (flags.status) p.set("status", String(flags.status));
        if (flags.limit) p.set("limit", String(flags.limit));
        const data = await apiRequest(conn, `/api/admin/sms-logs?${p.toString()}`);
        out(
          data,
          (data.items || [])
            .map((r) => `#${r.id} [${r.status}] ${r.candidate_name} (${r.phone_mask || "无手机号"}) · ${r.job_title} · ${r.sent_at || r.scheduled_at || r.created_at}`)
            .join("\n") || "暂无短信发送记录",
        );
        return;
      }
      fail("用法：sms status | sms logs [--status ...] [--limit 30]");
    }
    case "audit": {
      const conn = requireAuth(flags);
      if (sub !== "list") fail("用法：audit list [--limit 50] [--action ...] [--actor ...]");
      const p = new URLSearchParams();
      if (flags.limit) p.set("limit", String(flags.limit));
      if (flags.action) p.set("action", String(flags.action));
      if (flags.actor) p.set("actor", String(flags.actor));
      const data = await apiRequest(conn, `/api/admin/audit?${p.toString()}`);
      out(
        data,
        (data.items || []).map((a) => `#${a.id} ${a.at} [${a.actor}] ${a.action} -> ${a.target}`).join("\n") || "暂无审计日志",
      );
      return;
    }
    default:
      fail(`未知命令模块：${cmd}（运行 --help 查看所有可用命令）`);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
