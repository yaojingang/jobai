import fs from "node:fs/promises";
import path from "node:path";
import { Hono, type Context } from "hono";
import { SUBMISSION_SCHEMA_PATH } from "../contracts/submission.js";
import { WEB_DIR } from "../paths.js";
import { renderJobPublicHtml } from "../services/job-page.js";
import { getJobById, isValidJobSlug, resolveJobBrief } from "../services/jobs.js";
import { getActiveWebFile } from "../services/releases.js";
import { getSystemSettings } from "../services/settings.js";
import { adminApi } from "./admin.js";
import type { AdminUser } from "./auth.js";
import { apiError, type AppDeps } from "./context.js";
import { publicApi } from "./public.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

async function sendFile(c: Context, file: string, cache = "no-cache", extraHeaders: Record<string, string> = {}): Promise<Response> {
  const ext = path.extname(file);
  const body = await fs.readFile(file);
  return c.body(body, 200, {
    "content-type": TYPES[ext] ?? "application/octet-stream",
    "cache-control": cache,
    ...extraHeaders,
  });
}

const CANONICAL_HOST = "https://jobai.example.com";

export function createApp(deps: AppDeps) {
  const app = new Hono();

  async function sendWeb(c: Context, filename: string, cache = "no-cache", rewriteBaseUrl = false): Promise<Response> {
    const live = await getActiveWebFile(deps.db, filename).catch(() => null);
    let body: Buffer | Uint8Array;
    let mime: string;
    let releaseNo: string;
    if (live) {
      body = live.body;
      mime = live.mime;
      releaseNo = live.releaseNo;
    } else {
      const file = path.join(WEB_DIR, filename);
      const ext = path.extname(file);
      body = await fs.readFile(file);
      mime = TYPES[ext] ?? "application/octet-stream";
      releaseNo = "disk";
    }
    if (rewriteBaseUrl && deps.config.publicBaseUrl) {
      let text = Buffer.from(body).toString("utf8");
      if (deps.config.publicBaseUrl !== CANONICAL_HOST) {
        text = text.replaceAll(CANONICAL_HOST, deps.config.publicBaseUrl);
      }
      if (deps.config.publicBaseUrl !== "https://jobai.example.com") {
        text = text.replaceAll("https://jobai.example.com", deps.config.publicBaseUrl);
      }
      body = Buffer.from(text, "utf8");
    }
    return c.body(new Uint8Array(body), 200, {
      "content-type": mime,
      "cache-control": cache,
      "x-hire-web-release": releaseNo,
    });
  }

  async function loadWebText(filename: string): Promise<{ text: string; releaseNo: string }> {
    const live = await getActiveWebFile(deps.db, filename).catch(() => null);
    if (live) {
      return { text: Buffer.from(live.body).toString("utf8"), releaseNo: live.releaseNo };
    }
    const text = await fs.readFile(path.join(WEB_DIR, filename), "utf8");
    return { text, releaseNo: "disk" };
  }

  app.use("*", async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "strict-origin-when-cross-origin");
    const isJobPreview =
      c.req.query("preview") === "1" && !c.req.path.startsWith("/admin") && !c.req.path.startsWith("/api/");
    if (!c.req.path.startsWith("/api/v1/") && !c.req.path.includes("/attachments/")) {
      c.header("x-frame-options", isJobPreview ? "SAMEORIGIN" : "DENY");
    } else if (c.req.path.includes("/attachments/")) {
      c.header("x-frame-options", "SAMEORIGIN");
    }
  });

  app.onError((err, c) => {
    console.error("[http]", c.req.method, c.req.path, err);
    return apiError(c, 500, "INTERNAL_ERROR", "服务暂时不可用，请稍后再试");
  });

  app.get("/healthz", async (c) => {
    const [, webRel, briefRel] = await Promise.all([
      deps.db.query("SELECT 1"),
      deps.db.query<{ release_no: string }>("SELECT release_no FROM web_releases WHERE is_active = true LIMIT 1").catch(() => ({ rows: [] })),
      deps.db.query<{ release_no: string; version: string }>("SELECT release_no, version FROM code_releases WHERE kind = 'brief' AND is_active = true LIMIT 1").catch(() => ({ rows: [] })),
    ]);
    return c.json({
      ok: true,
      brief_version: briefRel.rows[0]?.version || deps.brief.version,
      active_web_release: webRel.rows[0]?.release_no ?? "disk",
      active_brief_release: briefRel.rows[0]?.release_no ?? "disk",
    });
  });

  // ---------- 面试协议（支持全部岗位的 /i/:slug/brief.md；非 active 岗位需管理员带 ?preview=1 预览） ----------
  app.get("/i/:slug/brief.md", async (c) => {
    const slug = c.req.param("slug").trim().toLowerCase();
    const job = await getJobById(deps.db, slug).catch(() => null);
    if (!job && slug !== "geo-ops") {
      return c.text("面试协议不存在", 404);
    }
    if (job && job.status !== "active") {
      const preview = c.req.query("preview") === "1" ? await admin.resolveActiveUser(c) : null;
      if (!preview) return c.text("该岗位面试协议暂未开放", 404);
    }
    const settings = await getSystemSettings(deps.db).catch(() => ({ interview_mode: "open" as const, updated_by: null, updated_at: null }));
    const active = await resolveJobBrief(deps.db, deps.brief, job, deps.config.publicBaseUrl, {
      interviewMode: settings.interview_mode,
    }).catch(() => deps.brief);
    return c.body(active.document, 200, {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": job && job.status !== "active" ? "private, no-store" : "public, max-age=60",
      "access-control-allow-origin": "*",
      "x-hire-brief-release": "release_no" in active && active.release_no ? active.release_no : "disk",
    });
  });
  app.get("/schemas/interview-submission.v1.json", (c) =>
    sendFile(c, SUBMISSION_SCHEMA_PATH, "public, max-age=300").then((r) => {
      r.headers.set("content-type", "application/schema+json; charset=utf-8");
      r.headers.set("access-control-allow-origin", "*");
      return r;
    }),
  );

  // ---------- 接口 ----------
  app.route("/api/v1", publicApi(deps));
  const admin = adminApi(deps);
  app.route("/api/admin", admin.app);

  // ---------- SEO 抓取与站点地图 ----------
  app.get("/robots.txt", async (c) => {
    const { rows } = await deps.db
      .query<{ id: string }>("SELECT id FROM jobs WHERE status = 'active' ORDER BY is_default DESC, created_at ASC")
      .catch(() => ({ rows: [{ id: "geo-ops" }] }));
    const jobSlugs = rows.length ? rows.map((r) => r.id) : ["geo-ops"];
    const body = [
      "User-agent: *",
      ...jobSlugs.flatMap((slug) => [`Allow: /${slug}`, `Allow: /i/${slug}/brief.md`]),
      "Allow: /privacy",
      "Disallow: /admin",
      "Disallow: /api/",
      "Disallow: /submit",
      "Disallow: /result",
      "Disallow: /r/",
      `Sitemap: ${deps.config.publicBaseUrl}/sitemap.xml`,
      "",
    ].join("\n");
    return c.body(body, 200, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    });
  });

  app.get("/sitemap.xml", async (c) => {
    const base = deps.config.publicBaseUrl;
    const { rows } = await deps.db
      .query<{ id: string; is_default: boolean }>(
        "SELECT id, is_default FROM jobs WHERE status = 'active' ORDER BY is_default DESC, created_at ASC",
      )
      .catch(() => ({ rows: [{ id: "geo-ops", is_default: true }] }));
    const jobEntries = (rows.length ? rows : [{ id: "geo-ops", is_default: true }])
      .map(
        (j) => `  <url>
    <loc>${base}/${j.id}</loc>
    <changefreq>weekly</changefreq>
    <priority>${j.is_default ? "1.0" : "0.9"}</priority>
  </url>`,
      )
      .join("\n");
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${jobEntries}
  <url>
    <loc>${base}/privacy</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
</urlset>
`;
    return c.body(xml, 200, {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
    });
  });

  // ---------- 页面（优先从线上零停机 web_releases 提供，无发布则回落本地磁盘） ----------
  app.get("/", async (c) => {
    const { rows } = await deps.db
      .query<{ id: string }>("SELECT id FROM jobs WHERE status = 'active' ORDER BY is_default DESC, created_at ASC LIMIT 1")
      .catch(() => ({ rows: [{ id: "geo-ops" }] }));
    return c.redirect(`/${rows[0]?.id || "geo-ops"}`);
  });
  app.get("/submit", (c) => sendWeb(c, "submit.html", "no-cache", true));
  app.get("/privacy", (c) => sendWeb(c, "privacy.html", "no-cache", true));
  app.get("/result", async (c) => {
    const res = await sendWeb(c, "result.html", "private, no-store", true);
    res.headers.set("x-robots-tag", "noindex, nofollow");
    return res;
  });
  app.get("/r/:token", async (c) => {
    const res = await sendWeb(c, "report.html", "private, no-store", true);
    res.headers.set("x-robots-tag", "noindex, nofollow");
    return res;
  });
  /** 服务端直出登录页可用方式（飞书 / 密码），彻底消除登录卡片高度塌陷后突然弹开的闪跳 */
  async function sendLoginPage(c: Context): Promise<Response> {
    const [{ text: rawHtml, releaseNo }, activeUsersRes] = await Promise.all([
      loadWebText("login.html"),
      deps.db.query<{ c: number }>("SELECT count(*)::int AS c FROM admin_users WHERE status = 'active'").catch(() => ({ rows: [{ c: 0 }] })),
    ]);
    const feishu = Boolean(deps.config.FEISHU_APP_ID && deps.config.FEISHU_APP_SECRET);
    const password = Boolean(deps.config.ADMIN_PASSWORD) || (activeUsersRes.rows[0]?.c ?? 0) > 0;
    let html = rawHtml;
    if (feishu) {
      html = html.replace('class="btn btn-primary btn-lg hide" id="feishu"', () => 'class="btn btn-primary btn-lg" id="feishu"');
    }
    if (password) {
      html = html.replace('id="pwForm" class="hide"', () => 'id="pwForm"');
    }
    if (feishu && password) {
      html = html.replace('class="auth-or hide" id="or"', () => 'class="auth-or" id="or"');
    }
    const optsScript = `<script>window.__HIRE_LOGIN_OPTIONS__=${safeJsonScript({ feishu, password })};</script>`;
    if (html.includes("</head>")) {
      html = html.replace("</head>", () => `${optsScript}\n</head>`);
    }
    return c.body(html, 200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
      "x-hire-web-release": releaseNo,
    });
  }

  app.get("/admin/login", (c) => sendLoginPage(c));
  function escAttr(raw: string): string {
    return String(raw ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeJsonScript(obj: unknown): string {
    return JSON.stringify(obj)
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  }

  /** 服务端直出管理后台壳层状态（角色菜单、账号信息、面试模式、岗位下拉），彻底消除首屏左侧菜单与顶部栏闪跳 */
  async function sendAdminShell(c: Context, user: AdminUser): Promise<Response> {
    const [{ text: rawHtml, releaseNo }, settings, jobsRes] = await Promise.all([
      loadWebText("admin.html"),
      getSystemSettings(deps.db).catch(() => ({ interview_mode: "open" as const, updated_by: null, updated_at: null })),
      deps.db
        .query<{ id: string; title: string; status: string; is_default: boolean; code_prefix: string }>(
          "SELECT id, title, status, is_default, code_prefix FROM jobs ORDER BY is_default DESC, created_at ASC",
        )
        .catch(() => ({ rows: [{ id: "geo-ops", title: "GEO 运营", status: "active", is_default: true, code_prefix: "GEO" }] })),
    ]);

    let html = rawHtml;
    const isSuper = user.role === "super_admin";
    const isResumeFirst = settings.interview_mode === "resume_first";
    const jobs = jobsRes.rows.length
      ? jobsRes.rows
      : [{ id: "geo-ops", title: "GEO 运营", status: "active", is_default: true, code_prefix: "GEO" }];
    const displayName = (user.name || "管理员").trim() || "管理员";
    const avatarChar = displayName.slice(0, 1) || "管";
    const roleDesc = user.title || (isSuper ? "超级管理员" : "HR 岗位");

    // 1. 标记当前角色并按角色直接展开超管菜单，杜绝先隐藏再弹出的闪跳
    html = html.replace("<body>", () => `<body data-role="${escAttr(user.role)}">`);
    if (isSuper) {
      html = html.replace('class="nav-item hide" type="button" data-view="tokens"', () => 'class="nav-item" type="button" data-view="tokens"');
      html = html.replace('class="nav-item hide" type="button" data-view="users"', () => 'class="nav-item" type="button" data-view="users"');
      html = html.replace('class="nav-item hide" type="button" data-view="cli"', () => 'class="nav-item" type="button" data-view="cli"');
    }
    if (user.via === "password") {
      html = html.replace('class="shell-icon-btn hide" id="changePwdBtn"', () => 'class="shell-icon-btn" id="changePwdBtn"');
    }

    // 2. 直出当前登录人身份、面试模式与岗位下拉，消除「加载中…」与徽标文案抖动
    html = html.replace(/<div class="shell-avatar" id="meAvatar">[^<]*<\/div>/, () => `<div class="shell-avatar" id="meAvatar">${escAttr(avatarChar)}</div>`);
    html = html.replace(/<span id="meName">[^<]*<\/span>/, () => `<span id="meName">${escAttr(displayName)}</span>`);
    html = html.replace(/<small id="meVia">[^<]*<\/small>/, () => `<small id="meVia">${escAttr(roleDesc)}</small>`);
    html = html.replace(
      /<span class="nav-count" id="navSettingsMode">[^<]*<\/span>/,
      () => `<span class="nav-count" id="navSettingsMode">${isResumeFirst ? "先传简历" : "开放式"}</span>`,
    );
    html = html.replace(
      /<button type="button" class="mode-chip" id="listModeBadge"([^>]*)>[^<]*<\/button>/,
      (_, attrs) =>
        `<button type="button" class="mode-chip${isResumeFirst ? " is-resume-first" : ""}" id="listModeBadge"${attrs}>${
          isResumeFirst ? "模式：先上传简历" : "模式：开放式面试"
        }</button>`,
    );

    const jobOptions =
      jobs.length > 1
        ? [`<option value="all">全部岗位（${jobs.length}）</option>`].concat(
            jobs.map(
              (j) =>
                `<option value="${escAttr(j.id)}">${escAttr(j.title)}${
                  j.status === "draft" ? "（草稿）" : j.status === "archived" ? "（已归档）" : ""
                }</option>`,
            ),
          )
        : jobs.map((j) => `<option value="${escAttr(j.id)}">${escAttr(j.title)}</option>`);
    html = html.replace(
      /<select id="jobSelect" class="job-select" aria-label="选择招聘岗位">[\s\S]*?<\/select>/,
      () => `<select id="jobSelect" class="job-select" aria-label="选择招聘岗位">\n            ${jobOptions.join("\n            ")}\n          </select>`,
    );

    const bootScript = `<script>window.__HIRE_ADMIN_BOOT__=${safeJsonScript({
      user: {
        id: user.id ?? null,
        username: user.username ?? null,
        name: displayName,
        role: user.role,
        title: roleDesc,
        via: user.via,
        can_change_password: user.via === "password",
      },
      interview_mode: settings.interview_mode,
      jobs,
    })};</script>`;
    html = html.includes("</head>") ? html.replace("</head>", () => `${bootScript}\n</head>`) : `${bootScript}\n${html}`;

    return c.body(html, 200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
      "x-hire-web-release": releaseNo,
    });
  }

  app.get("/admin", async (c) => {
    const user = await admin.resolveActiveUser(c);
    return user ? sendAdminShell(c, user) : c.redirect("/admin/login");
  });
  app.get("/admin/users", async (c) => {
    const user = await admin.resolveActiveUser(c);
    if (!user) return c.redirect("/admin/login");
    if (user.role !== "super_admin") return c.redirect("/admin");
    return sendAdminShell(c, user);
  });
  app.get("/admin/cli", async (c) => {
    const user = await admin.resolveActiveUser(c);
    if (!user) return c.redirect("/admin/login");
    if (user.role !== "super_admin") return c.redirect("/admin");
    return sendAdminShell(c, user);
  });
  app.get("/admin/tokens", async (c) => {
    const user = await admin.resolveActiveUser(c);
    if (!user) return c.redirect("/admin/login");
    if (user.role !== "super_admin") return c.redirect("/admin");
    return sendAdminShell(c, user);
  });
  app.get("/admin/bots", async (c) => {
    const user = await admin.resolveActiveUser(c);
    return user ? sendAdminShell(c, user) : c.redirect("/admin/login");
  });
  app.get("/admin/settings", async (c) => {
    const user = await admin.resolveActiveUser(c);
    return user ? sendAdminShell(c, user) : c.redirect("/admin/login");
  });
  app.get("/admin/analytics", async (c) => {
    const user = await admin.resolveActiveUser(c);
    return user ? sendAdminShell(c, user) : c.redirect("/admin/login");
  });
  app.get("/admin/candidates/:id", async (c) => {
    const user = await admin.resolveActiveUser(c);
    return user ? sendAdminShell(c, user) : c.redirect("/admin/login");
  });
  app.get("/assets/:file", (c) => {
    const file = c.req.param("file");
    if (!/^[\w.-]+\.(css|js|svg|png|ico|json)$/.test(file)) return c.notFound();
    return sendWeb(c, file, "no-cache").catch(() => c.notFound());
  });

  // 动态岗位前台候选人页（支持 /geo-ops 及所有后台新增岗位 /:slug）
  app.get("/:slug", async (c) => {
    const slug = c.req.param("slug").trim().toLowerCase();
    if (!isValidJobSlug(slug)) return c.text("页面不存在", 404);
    const job = await getJobById(deps.db, slug).catch(() => null);
    if (!job) {
      if (slug === "geo-ops") return sendWeb(c, "index.html", "no-cache", true);
      return c.text("招聘岗位不存在", 404);
    }
    if (job.status !== "active") {
      const preview = c.req.query("preview") === "1" ? await admin.resolveActiveUser(c) : null;
      if (!preview) return c.text("该招聘岗位暂未开放", 404);
    }
    const [{ text: baseHtml, releaseNo }, settings] = await Promise.all([
      loadWebText("index.html"),
      getSystemSettings(deps.db).catch(() => ({ interview_mode: "open" as const, updated_by: null, updated_at: null })),
    ]);
    const rendered = renderJobPublicHtml(baseHtml, job, deps.config.publicBaseUrl, settings.interview_mode);
    return c.body(rendered, 200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
      "x-hire-web-release": releaseNo,
      "x-hire-job": job.id,
    });
  });

  app.notFound((c) => (c.req.path.startsWith("/api/") ? apiError(c, 404, "NOT_FOUND", "接口不存在") : c.text("页面不存在", 404)));

  return app;
}
