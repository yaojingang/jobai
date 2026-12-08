(() => {
  const $ = (id) => document.getElementById(id);

  const TRACK = { content_growth: "内容增长", project: "项目管理", data: "数据分析" };
  const STATUS = { new: "新提交", invite: "已约面", hold: "待定", reject: "暂不推进", hired: "已录用" };
  const STATUS_TAG = { new: "tag-blue", invite: "tag-good", hold: "tag-warn", reject: "tag-red", hired: "tag-purple" };
  const CHANNEL = { http: "HTTP", mcp: "MCP", paste: "粘贴" };
  const FLAG = {
    paste: "粘贴提交",
    nonce_mismatch: "会话校验不符",
    fast_answers: "答题过快",
    prompt_injection: "疑似诱导评分",
    many_skipped: "跳题较多",
    short_session: "用时过短",
    track_changed: "方向已校正",
    generic_answers: "回答空泛",
    inconsistent: "前后矛盾",
    exaggerated_numbers: "数字存疑",
    possible_ai_written: "疑似 AI 代写",
    missing_case: "缺少案例",
  };
  const SLOT_V1 = {
    Q1: "案例真实性", Q2: "替代劳动比例", Q3: "工具化程度", Q4: "拆解思路", Q5: "迭代与优化",
    Q6: "边界认知", Q7: "运营强项", Q8: "强项深挖", Q9: "学习与重构", Q10: "岗位理解",
  };
  const SLOT = {
    Q1: "代表成功项目", Q2: "失败复盘收获", Q3: "AI 工具全景", Q4: "AI 落地提效", Q5: "AI 迭代与边界",
    Q6: "增长投放与强项", Q7: "业务强项深挖", Q8: "GEO 认知与经验", Q9: "GEO 场景推演", Q10: "学习迁移与定位",
  };
  const slotLabel = (slot, briefVersion) => {
    const map = briefVersion && String(briefVersion).startsWith("2026-12-06") ? SLOT_V1 : SLOT;
    return map[slot] || "";
  };
  const MODULES = [
    { key: "ai", label: "AI 应用能力", max: 50, field: "ai_points", bench: "avg_ai", color: "#0f62fe", fillCls: "f-ai" },
    { key: "ops", label: "运营能力", max: 30, field: "ops_points", bench: "avg_ops", color: "#0e9f6e", fillCls: "f-ops" },
    { key: "thinking", label: "思考与适应", max: 20, field: "thinking_points", bench: "avg_thinking", color: "#7c5cfc", fillCls: "f-th" },
  ];
  const AUDIT_ACTION = {
    review_status: "更新招聘进度",
    review_notes: "更新评估备注",
    rescore: "发起重新评分",
    attachment_upload: "上传简历附件",
    attachment_delete: "删除简历附件",
    candidate_education: "更新候选人学历",
    candidate_profile: "更新候选人基础信息",
    candidate_delete: "删除候选人档案",
    resume_intake: "上传简历并 AI 识别建档",
    resume_intake_match: "上传简历并关联已有候选人",
    settings_update: "更新系统设置",
    job_create: "新增招聘岗位",
    job_update: "更新岗位配置",
    job_delete: "删除招聘岗位",
    ai_token_create: "新增 AI 模型 Token",
    ai_token_update: "更新 AI 模型 Token",
    ai_token_delete: "删除 AI 模型 Token",
    ai_token_reorder: "调整模型切换优先级",
    ai_routing_update: "更新智能切换策略",
    interview_schedule: "安排面试并同步飞书日历",
    interview_schedule_delete: "取消面试日程",
  };
  const ROLE_LABEL = { super_admin: "超级管理员", hr: "HR 岗位" };
  const SYNC_STATUS = {
    synced: { label: "已同步飞书日历", cls: "tag-good" },
    failed: { label: "日历同步失败", cls: "tag-red" },
    local_only: { label: "仅后台登记", cls: "" },
    pending: { label: "待同步", cls: "tag-warn" },
  };
  const LOG_KIND = {
    test: "连通测试",
    daily_report: "招聘日报",
    score_card: "评分通知",
    calendar_sync: "飞书日历",
  };

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const scoreCls = (t) => (t == null ? "s-low" : t >= 75 ? "s-good" : t >= 60 ? "s-warn" : "s-low");
  const scoreColor = (t) => (t == null ? "#9aa3b2" : t >= 75 ? "#0e9f6e" : t >= 60 ? "#b7791f" : "#697386");
  const recTagCls = (r) => (r === "优先约面" ? "tag-good" : r === "待定" ? "tag-warn" : "");
  const r0 = (n) => (n == null ? "–" : Math.round(Number(n)));
  const r1 = (n) => (n == null ? "–" : Number(n).toFixed(1).replace(/\.0$/, ""));
  const fmt = (d) =>
    d
      ? new Date(d).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      : "";
  const fmtFull = (d) =>
    d
      ? new Date(d).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      : "–";
  const fmtBytes = (b) => {
    const n = Number(b || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  };
  const scoring = (s) => s === "submitted" || s === "scoring";
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");

  function agentTheme(name) {
    const n = (name || "").toLowerCase();
    if (n.includes("claude")) return { color: "#7c5cfc", bg: "rgba(124,92,252,0.09)", border: "rgba(124,92,252,0.22)" };
    if (n.includes("chatgpt") || n.includes("openai") || n.includes("gpt") || n.includes("codex")) {
      return { color: "#0e9f6e", bg: "rgba(14,159,110,0.09)", border: "rgba(14,159,110,0.22)" };
    }
    if (n.includes("kimi")) return { color: "#0f62fe", bg: "#edf2ff", border: "#c7d8ff" };
    if (n.includes("豆包") || n.includes("doubao")) return { color: "#008986", bg: "rgba(0,157,154,0.09)", border: "rgba(0,157,154,0.22)" };
    if (n.includes("cursor") || n.includes("windsurf") || n.includes("trae")) {
      return { color: "#16181d", bg: "rgba(22,24,29,0.07)", border: "rgba(22,24,29,0.16)" };
    }
    if (n.includes("deepseek")) return { color: "#2b5aed", bg: "rgba(43,90,237,0.09)", border: "rgba(43,90,237,0.22)" };
    if (n.includes("元宝") || n.includes("gemini") || n.includes("千问") || n.includes("qwen")) {
      return { color: "#b7791f", bg: "rgba(183,121,31,0.09)", border: "rgba(183,121,31,0.22)" };
    }
    return { color: "#697386", bg: "rgba(105,115,134,0.08)", border: "rgba(105,115,134,0.18)" };
  }

  function renderAgentPill(product) {
    const label = product || "未知 Agent";
    const t = agentTheme(label);
    return `<span class="agent-pill" style="color:${t.color};background:${t.bg};border-color:${t.border}" title="${esc(label)}"><i class="agent-dot" style="background:${t.color}"></i>${esc(label)}</span>`;
  }

  const EDU_OPTIONS = ["博士", "硕士", "本科", "大专", "高中/中专", "其他"];
  function renderEduPill(edu) {
    const v = String(edu || "").trim();
    if (!v) return `<span class="edu-pill edu-empty">未填写</span>`;
    let cls = "edu-other";
    if (/博士|Ph\.?D/i.test(v)) cls = "edu-phd";
    else if (/硕士|研究生|MBA|EMBA/i.test(v)) cls = "edu-master";
    else if (/本科|学士/.test(v)) cls = "edu-bachelor";
    else if (/大专|专科/.test(v)) cls = "edu-college";
    return `<span class="edu-pill ${cls}" title="${esc(v)}">${esc(v)}</span>`;
  }

  function renderWorkYearsPill(years) {
    const v = String(years || "").trim();
    if (!v) return `<span class="work-years-pill is-empty">年限未填</span>`;
    return `<span class="work-years-pill" title="工作年限：${esc(v)}">${esc(v)}</span>`;
  }

  function renderInterviewStageBadge(c) {
    if (c.has_submission) return "";
    if (c.session_status === "started") return `<span class="tag tag-blue">面试进行中</span>`;
    if (c.session_status === "issued") return `<span class="tag tag-purple">已领码待面试</span>`;
    return `<span class="tag tag-warn">待领码</span>`;
  }

  const state = {
    me: null,
    view: "list", // "list" | "analytics" | "detail" | "users" | "bots" | "cli" | "settings"
    candidateId: null,
    navPreset: "all",
    status: "all",
    agent: "all",
    track: "all",
    recommendation: "all",
    sort: "score_desc",
    q: "",
    trendDays: 14,
    distMode: "agent",
    daRange: "all", // "all" | "7" | "14" | "30"
    daTrack: "all",
    daAgent: "all",
    daTrendMode: "score", // "score" | "funnel"
    daEcoMode: "agent", // "agent" | "model"
    daTimeMode: "duration", // "duration" | "hour"
    detailTab: "score",
    qaFilter: "all",
    openDims: new Set(),
    previewCandId: null,
    previewData: null,
    previewTab: "insights",
    uploadCandId: null,
    uploadCandData: null,
    uploadTasks: [],
    intakeTasks: [],
    botsSubTab: "schedules",
    cliSubTab: "web",
    highlightPairCode: "",
    settings: { interview_mode: "open", updated_by: null, updated_at: null, can_edit: false },
    settingsSubTab: "jobs", // "jobs" | "mode"
    settingsDraftMode: "open",
    settingsSaving: false,
    selectedJob: "all",
    jobs: [],
    jobsCanEdit: false,
    jobsBackendOutdated: false,
    jobCreateMode: "ai", // "ai" | "template"
    jobCreateTemplateId: "geo-ops",
    jobCreateBusy: false,
    jobCreateErr: "",
    jobCreateAiResult: null,
    jobStudio: null,
    jobPreviewUrl: "",
    aiTokens: [],
    aiRouting: { failover_enabled: true, cooldown_seconds: 180, env_fallback_enabled: true },
    aiEnvFallback: null,
    aiLogs: [],
    aiTokenStats: null,
    aiTokensBackendOutdated: false,
    testingTokenId: null,
    stats: null,
    items: [],
    listLoaded: false,
    listReqSeq: 0,
    loadedViews: { analytics: false, settings: false, tokens: false, users: false, bots: false, cli: false },
    allCandidates: [],
    current: null,
    users: [],
    bots: [],
    botLogs: [],
    schedules: [],
    cliDevices: [],
    webReleases: [],
    activeWebRelease: null,
    codeReleases: [],
    activeBriefRelease: null,
    refreshTimer: null,
  };
  const isSuperAdmin = () => state.me?.role === "super_admin";

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  async function api(path, opts = {}) {
    const isForm = opts.body instanceof FormData;
    const headers = isForm ? { ...(opts.headers || {}) } : { "content-type": "application/json", ...(opts.headers || {}) };
    const res = await fetch("/api/admin" + path, { ...opts, headers });
    if (res.status === 401) {
      location.href = "/admin/login";
      throw new Error("未登录");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || "请求失败");
    return data;
  }

  function parseRoute() {
    if (/^\/admin\/analytics\/?$/.test(location.pathname) || location.hash === "#analytics") return { view: "analytics" };
    if (/^\/admin\/settings\/?$/.test(location.pathname) || location.hash === "#settings") return { view: "settings" };
    if (/^\/admin\/tokens\/?$/.test(location.pathname) || location.hash === "#tokens") return { view: "tokens" };
    if (/^\/admin\/users\/?$/.test(location.pathname) || location.hash === "#users") return { view: "users" };
    if (/^\/admin\/bots\/?$/.test(location.pathname) || location.hash === "#bots") return { view: "bots" };
    if (/^\/admin\/cli\/?$/.test(location.pathname) || location.hash.startsWith("#cli")) {
      const m = /[?&]code=([A-Z0-9-]+)/i.exec(location.hash + location.search);
      return { view: "cli", code: m ? m[1].toUpperCase() : "" };
    }
    const pathMatch = /^\/admin\/candidates\/(\d+)\/?$/.exec(location.pathname);
    if (pathMatch) return { view: "detail", id: Number(pathMatch[1]) };
    const hashMatch = /c=(\d+)/.exec(location.hash);
    if (hashMatch) return { view: "detail", id: Number(hashMatch[1]) };
    return { view: "list" };
  }

  function updateNavActive() {
    document.querySelectorAll(".shell-nav .nav-item[data-nav]").forEach((btn) => {
      const k = btn.dataset.nav;
      const active = state.view === "list" && state.navPreset === k;
      btn.classList.toggle("on", active);
    });
    document.querySelectorAll(".shell-nav .nav-item[data-view]").forEach((btn) => {
      btn.classList.toggle("on", state.view === btn.dataset.view);
    });
  }

  function showOnlyView(viewName) {
    $("listView").classList.toggle("hide", viewName !== "list");
    $("analyticsView").classList.toggle("hide", viewName !== "analytics");
    $("detailView").classList.toggle("hide", viewName !== "detail");
    $("usersView").classList.toggle("hide", viewName !== "users");
    $("botsView").classList.toggle("hide", viewName !== "bots");
    $("cliView").classList.toggle("hide", viewName !== "cli");
    $("settingsView").classList.toggle("hide", viewName !== "settings");
    $("tokensView").classList.toggle("hide", viewName !== "tokens");
    $("jobSelect").classList.toggle(
      "hide",
      viewName === "users" || viewName === "bots" || viewName === "cli" || viewName === "settings" || viewName === "tokens",
    );
  }

  function setUpdatedNow() {
    $("updatedAt").textContent = "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  // ==================== 数据加载 ====================

  function activeJobForLinks() {
    if (state.selectedJob && state.selectedJob !== "all") return state.selectedJob;
    const def = (state.jobs || []).find((j) => j.is_default) || (state.jobs || [])[0];
    return def?.id || "geo-ops";
  }

  function syncJobShortcutLinks() {
    const slug = activeJobForLinks();
    const pageLink = $("shortcutJobPageLink");
    const briefLink = $("shortcutBriefLink");
    if (pageLink) pageLink.href = `/${encodeURIComponent(slug)}`;
    if (briefLink) briefLink.href = `/i/${encodeURIComponent(slug)}/brief.md`;
  }

  function saveNavCountsCache() {
    try {
      const ids = [
        "navTotal",
        "navPriorityCount",
        "navReviewCount",
        "navInviteCount",
        "navTokensCount",
        "navUsersCount",
        "navBotsCount",
        "navCliCount",
      ];
      const out = {};
      for (const id of ids) {
        const el = $(id);
        if (el) out[id] = el.textContent;
      }
      sessionStorage.setItem("jobai_nav_counts_v1", JSON.stringify(out));
    } catch {
      // Ignore storage quota errors
    }
  }

  function setListLoadingState(loading) {
    const bar = $("listLoadingBar");
    const tbody = $("candRows");
    if (bar) bar.classList.toggle("is-active", loading);
    if (tbody && state.listLoaded) {
      tbody.classList.toggle("is-refetching", loading);
    }
  }

  async function fetchStatsData() {
    const params = new URLSearchParams();
    if (state.selectedJob && state.selectedJob !== "all") params.set("job", state.selectedJob);
    const qs = params.toString();
    return api("/stats" + (qs ? "?" + qs : ""));
  }

  async function loadStats(opts = {}) {
    const s = await fetchStatsData();
    state.stats = s;
    renderStats(opts);
  }

  async function fetchListData() {
    const params = new URLSearchParams();
    if (state.selectedJob && state.selectedJob !== "all") params.set("job", state.selectedJob);
    if (state.status !== "all") params.set("status", state.status);
    if (state.track !== "all") params.set("track", state.track);
    if (state.agent !== "all") params.set("agent", state.agent);
    if (state.recommendation !== "all") params.set("recommendation", state.recommendation);
    if (state.sort) params.set("sort", state.sort);
    if (state.q.trim()) params.set("q", state.q.trim());
    return api("/candidates?" + params.toString());
  }

  async function loadList(opts = {}) {
    const seq = ++state.listReqSeq;
    if (!opts.silent) setListLoadingState(true);
    try {
      const data = await fetchListData();
      if (seq !== state.listReqSeq) return;
      state.items = data.items || [];
      state.listLoaded = true;
      renderList();
      scheduleAutoRefresh();
    } finally {
      if (seq === state.listReqSeq) setListLoadingState(false);
    }
  }

  async function refreshListAndStats(opts = {}) {
    const seq = ++state.listReqSeq;
    if (!opts.silent) setListLoadingState(true);
    try {
      const [statsData, listData] = await Promise.all([fetchStatsData(), fetchListData()]);
      if (seq !== state.listReqSeq) return;
      state.stats = statsData;
      state.items = listData.items || [];
      state.listLoaded = true;
      renderStats({ skipAnalyticsRender: true });
      renderList();
      scheduleAutoRefresh();
    } finally {
      if (seq === state.listReqSeq) setListLoadingState(false);
    }
  }

  function renderViewSkeleton(viewName) {
    const root = $(`${viewName}View`);
    if (!root) return;
    if (viewName === "analytics") {
      root.innerHTML = `<div class="view-skel-wrap"><div class="view-skel-grid-3"><div class="view-skel-card"><span class="skel skel-line-sm w-50"></span><span class="skel skel-kpi" style="margin-top:10px"></span><span class="skel skel-sub" style="margin-top:10px"></span></div><div class="view-skel-card"><span class="skel skel-line-sm w-50"></span><span class="skel skel-kpi" style="margin-top:10px"></span><span class="skel skel-sub" style="margin-top:10px"></span></div><div class="view-skel-card"><span class="skel skel-line-sm w-50"></span><span class="skel skel-kpi" style="margin-top:10px"></span><span class="skel skel-sub" style="margin-top:10px"></span></div></div><div class="view-skel-grid-2"><div class="view-skel-panel" style="height:260px"></div><div class="view-skel-panel" style="height:260px"></div></div></div>`;
      return;
    }
    if (viewName === "detail") {
      root.innerHTML = `<div class="view-skel-wrap"><div class="view-skel-panel"><span class="skel skel-line w-50" style="height:22px;max-width:260px"></span><span class="skel skel-line-sm w-70" style="margin-top:10px;max-width:440px"></span></div><div class="view-skel-grid-2"><div class="view-skel-panel" style="height:280px"></div><div class="view-skel-panel" style="height:280px"></div></div></div>`;
      return;
    }
    root.innerHTML = `<div class="view-skel-wrap"><div class="view-skel-panel"><span class="skel skel-line w-50" style="height:18px;max-width:220px"></span><span class="skel skel-line-sm w-70" style="margin-top:10px;max-width:420px"></span><div class="view-skel-grid-2" style="margin-top:18px"><div class="view-skel-card" style="height:140px"></div><div class="view-skel-card" style="height:140px"></div></div></div></div>`;
  }

  async function loadDetail(id) {
    renderViewSkeleton("detail");
    try {
      const data = await api("/candidates/" + id);
      state.current = data;
      renderDetail();
      scheduleAutoRefresh();
    } catch (err) {
      $("detailView").innerHTML = `
        <div class="detail-topbar">
          <button class="btn" type="button" id="errBackBtn">← 返回候选人列表</button>
        </div>
        <section class="ph-panel"><div class="empty-state"><strong>无法加载候选人详情</strong>${esc(err.message)}</div></section>`;
      $("errBackBtn").onclick = () => goList();
    }
  }

  function scheduleAutoRefresh() {
    clearTimeout(state.refreshTimer);
    const hasScoring =
      state.items.some((i) => scoring(i.session_status)) ||
      (state.view === "analytics" && state.allCandidates.some((i) => scoring(i.session_status))) ||
      (state.view === "detail" && state.current && scoring(state.current.session_status));
    if (hasScoring) {
      state.refreshTimer = setTimeout(() => refreshAll(true), 5000);
    }
  }

  async function loadUsers(opts = {}) {
    if (!isSuperAdmin()) return;
    const data = await api("/users");
    state.users = data.items || [];
    state.loadedViews.users = true;
    $("navUsersCount").textContent = state.users.length;
    saveNavCountsCache();
    if (!opts.skipRender && state.view === "users") renderUsersView();
  }

  async function loadBots(opts = {}) {
    const data = await api("/bots");
    state.bots = data.items || [];
    state.botLogs = data.logs || [];
    state.schedules = data.schedules || [];
    state.loadedViews.bots = true;
    $("navBotsCount").textContent = state.bots.length;
    saveNavCountsCache();
    if (!opts.skipRender && state.view === "bots") renderBotsView();
  }

  async function loadCliData(opts = {}) {
    if (!isSuperAdmin()) return;
    const [devRes, webRes, codeRes] = await Promise.all([
      api("/cli/devices"),
      api("/web/releases"),
      api("/code/releases"),
    ]);
    state.cliDevices = devRes.items || [];
    state.webReleases = webRes.items || [];
    state.activeWebRelease = webRes.active_release_no || null;
    state.codeReleases = codeRes.items || [];
    state.activeBriefRelease = codeRes.active_brief_release_no || null;
    state.loadedViews.cli = true;
    const activeCount = state.cliDevices.filter((d) => d.status === "active").length;
    const nowMs = Date.now();
    const pendingCount = state.cliDevices.filter((d) => d.status === "pending" && Date.parse(d.pair_expires_at) > nowMs).length;
    $("navCliCount").textContent = pendingCount ? `${activeCount}+${pendingCount}` : String(activeCount);
    saveNavCountsCache();
    if (!opts.skipRender && state.view === "cli") renderCliView();
  }

  function syncModeIndicators(mode) {
    const isResumeFirst = mode === "resume_first";
    const navBadge = $("navSettingsMode");
    if (navBadge) navBadge.textContent = isResumeFirst ? "先传简历" : "开放式";
    const listBadge = $("listModeBadge");
    if (listBadge) {
      listBadge.textContent = isResumeFirst ? "模式：先上传简历" : "模式：开放式面试";
      listBadge.classList.toggle("is-resume-first", isResumeFirst);
    }
  }

  async function loadSettings(opts = {}) {
    try {
      const data = await api("/settings");
      state.settings = { ...data, backend_outdated: false };
      state.settingsDraftMode = data.interview_mode || "open";
    } catch {
      state.settings = { interview_mode: "open", updated_by: null, updated_at: null, can_edit: false, backend_outdated: true };
      state.settingsDraftMode = "open";
    }
    state.loadedViews.settings = true;
    syncModeIndicators(state.settings.interview_mode);
    if (!opts.skipRender && state.view === "settings") renderSettingsView();
  }

  async function loadAiTokens(opts = {}) {
    if (!isSuperAdmin()) return;
    try {
      const data = await api("/ai-tokens");
      state.aiTokens = data.items || [];
      state.aiRouting = data.routing || { failover_enabled: true, cooldown_seconds: 180, env_fallback_enabled: true };
      state.aiEnvFallback = data.env_fallback || null;
      state.aiLogs = data.logs || [];
      state.aiTokenStats = data.stats || null;
      state.aiTokensBackendOutdated = false;
    } catch {
      state.aiTokensBackendOutdated = true;
    }
    state.loadedViews.tokens = true;
    const enabledCount = state.aiTokens.filter((t) => t.enabled).length;
    if ($("navTokensCount")) $("navTokensCount").textContent = String(enabledCount);
    saveNavCountsCache();
    if (!opts.skipRender && state.view === "tokens") renderTokensView();
  }

  async function loadJobs(opts = {}) {
    try {
      const data = await api("/jobs");
      state.jobs = data.items || [];
      state.jobsCanEdit = Boolean(data.can_edit);
      state.jobsBackendOutdated = false;
    } catch {
      state.jobsBackendOutdated = true;
    }
    syncJobShortcutLinks();
    if (!opts.skipRender && state.view === "settings") renderSettingsView();
  }

  async function loadAnalyticsPool(opts = {}) {
    const params = new URLSearchParams({ sort: "newest" });
    if (state.selectedJob && state.selectedJob !== "all") params.set("job", state.selectedJob);
    const data = await api("/candidates?" + params.toString());
    state.allCandidates = (data.items || []).filter((c) => c.has_submission !== false);
    state.loadedViews.analytics = true;
    scheduleAutoRefresh();
    if (!opts.skipRender && state.view === "analytics") renderAnalyticsView();
  }

  async function refreshAll(silent = false) {
    const btn = $("refreshBtn");
    if (!silent) btn.disabled = true;
    try {
      const inAnalytics = state.view === "analytics";
      const jobs = [loadStats({ skipAnalyticsRender: inAnalytics }), loadList({ silent }), loadBots(), loadSettings(), loadJobs()];
      if (inAnalytics) jobs.push(loadAnalyticsPool({ skipRender: true }));
      if (isSuperAdmin()) {
        jobs.push(loadUsers(), loadCliData(), loadAiTokens());
      }
      await Promise.all(jobs);
      if (state.view === "detail" && state.candidateId) {
        const data = await api("/candidates/" + state.candidateId);
        state.current = data;
        renderDetail();
      } else if (state.previewCandId) {
        const data = await api("/candidates/" + state.previewCandId);
        state.previewData = data;
        renderCandidatePreview();
      } else if (state.view === "analytics") {
        renderAnalyticsView();
      } else if (state.view === "settings") {
        renderSettingsView();
      } else if (state.view === "tokens") {
        renderTokensView();
      }
      setUpdatedNow();
      if (!silent) showToast("数据已刷新");
    } catch (err) {
      if (!silent) showToast(err.message || "刷新失败");
    } finally {
      if (!silent) btn.disabled = false;
    }
  }

  // ==================== 路由切换 ====================

  async function goAnalytics(push = true) {
    state.view = "analytics";
    state.candidateId = null;
    if (push) {
      history.pushState(null, "", "/admin#analytics");
    }
    showOnlyView("analytics");
    $("pageTitle").textContent = "数据分析";
    updateNavActive();
    closeMobileNav();
    window.scrollTo({ top: 0, behavior: "auto" });
    if (!state.loadedViews.analytics) renderViewSkeleton("analytics");
    await Promise.all([loadStats({ skipAnalyticsRender: true }), loadAnalyticsPool({ skipRender: true }), loadBots({ skipRender: true })]);
    renderAnalyticsView();
    setUpdatedNow();
  }

  async function drillToList(filters = {}, label = "") {
    resetFilters();
    if (filters.status) state.status = filters.status;
    if (filters.agent) {
      state.agent = filters.agent;
      $("agentFilter").value = filters.agent;
    }
    if (filters.track) {
      state.track = filters.track;
      $("trackFilter").value = filters.track;
    }
    if (filters.recommendation) {
      state.recommendation = filters.recommendation;
      $("recFilter").value = filters.recommendation;
    }
    if (filters.sort) {
      state.sort = filters.sort;
      $("sortSelect").value = filters.sort;
    }
    if (filters.status === "invite") state.navPreset = "invite";
    else if (filters.recommendation === "优先约面") state.navPreset = "priority";
    else if (filters.recommendation === "needs_review") state.navPreset = "needs_review";
    await goList(true);
    if (label) showToast(`已筛选：${label}`);
  }

  async function goList(push = true) {
    state.view = "list";
    state.candidateId = null;
    if (push) {
      history.pushState(null, "", "/admin");
    }
    showOnlyView("list");
    $("pageTitle").textContent = "人才列表";
    updateNavActive();
    closeMobileNav();
    await refreshListAndStats();
    setUpdatedNow();
  }

  async function goDetail(id, push = true) {
    state.view = "detail";
    state.candidateId = id;
    state.detailTab = "score";
    state.qaFilter = "all";
    state.openDims = new Set();
    if (push) {
      history.pushState(null, "", `/admin#c=${id}`);
    }
    showOnlyView("detail");
    $("pageTitle").textContent = "候选人详情";
    updateNavActive();
    closeMobileNav();
    window.scrollTo({ top: 0, behavior: "auto" });
    await loadDetail(id);
    if (state.current?.name) {
      $("pageTitle").textContent = `候选人详情 · ${state.current.name}`;
    }
    setUpdatedNow();
  }

  async function goUsers(push = true) {
    if (!isSuperAdmin()) {
      showToast("仅超级管理员可访问用户管理");
      return goList(true);
    }
    state.view = "users";
    state.candidateId = null;
    if (push) history.pushState(null, "", "/admin#users");
    showOnlyView("users");
    $("pageTitle").textContent = "用户管理";
    updateNavActive();
    closeMobileNav();
    if (!state.loadedViews.users) renderViewSkeleton("users");
    await loadUsers({ skipRender: true });
    renderUsersView();
    setUpdatedNow();
  }

  async function goBots(push = true) {
    state.view = "bots";
    state.candidateId = null;
    if (push) history.pushState(null, "", "/admin#bots");
    showOnlyView("bots");
    $("pageTitle").textContent = "飞书机器人与日历管理";
    updateNavActive();
    closeMobileNav();
    if (!state.loadedViews.bots) renderViewSkeleton("bots");
    await loadBots({ skipRender: true });
    renderBotsView();
    setUpdatedNow();
  }

  async function goCli(push = true, pairCode = "") {
    if (!isSuperAdmin()) {
      showToast("仅超级管理员可管理 CLI 设备与线上发布");
      return goList(true);
    }
    state.view = "cli";
    state.candidateId = null;
    state.highlightPairCode = pairCode || "";
    if (push) history.pushState(null, "", pairCode ? `/admin#cli?code=${pairCode}` : "/admin#cli");
    showOnlyView("cli");
    $("pageTitle").textContent = "CLI 设备授权与线上发布";
    updateNavActive();
    closeMobileNav();
    if (!state.loadedViews.cli) renderViewSkeleton("cli");
    await loadCliData({ skipRender: true });
    renderCliView();
    setUpdatedNow();
  }

  async function goSettings(push = true, subTab = null) {
    state.view = "settings";
    state.candidateId = null;
    if (subTab === "jobs" || subTab === "mode") state.settingsSubTab = subTab;
    if (push) history.pushState(null, "", "/admin#settings");
    showOnlyView("settings");
    $("pageTitle").textContent = "系统设置";
    updateNavActive();
    closeMobileNav();
    if (!state.loadedViews.settings) renderViewSkeleton("settings");
    await Promise.all([loadSettings({ skipRender: true }), loadJobs({ skipRender: true })]);
    renderSettingsView();
    setUpdatedNow();
  }

  async function goTokens(push = true) {
    if (!isSuperAdmin()) {
      showToast("仅超级管理员可管理 AI Token 与多模型切换");
      return goList(true);
    }
    state.view = "tokens";
    state.candidateId = null;
    if (push) history.pushState(null, "", "/admin#tokens");
    showOnlyView("tokens");
    $("pageTitle").textContent = "Token管理";
    updateNavActive();
    closeMobileNav();
    if (!state.loadedViews.tokens) renderViewSkeleton("tokens");
    await loadAiTokens({ skipRender: true });
    renderTokensView();
    setUpdatedNow();
  }

  // ==================== 列表页：统计与趋势图表 ====================

  function renderStats(opts = {}) {
    const s = state.stats;
    if (!s) return;
    const kpiEl = $("kpiCards");
    if (kpiEl) kpiEl.classList.remove("is-loading");

    // Jobs select
    if (Array.isArray(s.jobs) && s.jobs.length) {
      const sel = $("jobSelect");
      const options =
        s.jobs.length > 1
          ? [`<option value="all">全部岗位（${s.jobs.length}）</option>`].concat(
              s.jobs.map((j) => `<option value="${esc(j.id)}">${esc(j.title)}${j.status === "draft" ? "（草稿）" : j.status === "archived" ? "（已归档）" : ""}</option>`),
            )
          : s.jobs.map((j) => `<option value="${esc(j.id)}">${esc(j.title)}</option>`);
      sel.innerHTML = options.join("");
      if (state.selectedJob !== "all" && s.jobs.some((j) => j.id === state.selectedJob)) {
        sel.value = state.selectedJob;
      } else if (s.jobs.length === 1) {
        state.selectedJob = s.jobs[0].id;
        sel.value = s.jobs[0].id;
      } else {
        state.selectedJob = "all";
        sel.value = "all";
      }
      syncJobShortcutLinks();
    }

    // Sidebar badges
    const sc = s.status_counts || {};
    const totalCand = s.total_candidates ?? s.total_submitted ?? 0;
    const resumePending = s.resume_pending_count ?? 0;
    $("navTotal").textContent = totalCand;
    $("navPriorityCount").textContent = s.priority ?? 0;
    $("navReviewCount").textContent = s.needs_review_count ?? 0;
    $("navInviteCount").textContent = (sc.invite ?? 0) + (sc.hired ?? 0);
    saveNavCountsCache();
    if (s.interview_mode) syncModeIndicators(s.interview_mode);

    // Status tab counts
    $("cntAll").textContent = totalCand;
    if ($("cntPendingInterview")) $("cntPendingInterview").textContent = resumePending;
    $("cntNew").textContent = sc.new ?? 0;
    $("cntInvite").textContent = sc.invite ?? 0;
    $("cntHold").textContent = sc.hold ?? 0;
    $("cntReject").textContent = sc.reject ?? 0;
    $("cntHired").textContent = sc.hired ?? 0;

    // Populate Agent filter options dynamically (preserve active drill-down agent)
    const agentSelect = $("agentFilter");
    const prevAgent = state.agent;
    const agents = (s.agent_distribution || []).map((a) => a.agent);
    if (prevAgent && prevAgent !== "all" && !agents.includes(prevAgent)) {
      agents.push(prevAgent);
    }
    agentSelect.innerHTML =
      `<option value="all">全部回答 Agent</option>` +
      agents.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join("");
    agentSelect.value = prevAgent && agents.includes(prevAgent) ? prevAgent : "all";
    $("trackFilter").value = state.track;
    $("recFilter").value = state.recommendation;
    $("sortSelect").value = state.sort;

    // KPI Cards
    $("kpiSubmitted").textContent = s.total_submitted ?? 0;
    const wk = s.week_submitted ?? 0;
    const prevWk = s.prev_week_submitted ?? 0;
    const deltaEl = $("kpiWeekDelta");
    const diff = wk - prevWk;
    if (prevWk === 0 && wk > 0) {
      deltaEl.className = "trend-pill up";
      deltaEl.textContent = `近7日 +${wk}`;
    } else if (diff > 0) {
      deltaEl.className = "trend-pill up";
      deltaEl.textContent = `近7日 ${wk} (↑${diff})`;
    } else if (diff < 0) {
      deltaEl.className = "trend-pill down";
      deltaEl.textContent = `近7日 ${wk} (↓${Math.abs(diff)})`;
    } else {
      deltaEl.className = "trend-pill flat";
      deltaEl.textContent = `近7日 ${wk}`;
    }
    $("kpiFunnelSub").textContent = `已领码 ${s.issued ?? 0} · 已开始 ${s.started ?? 0} · 已评分 ${s.scored_count ?? 0}`;

    $("kpiAvg").textContent = s.avg_total ?? "–";
    $("kpiAvgSub").textContent = `AI ${r1(s.avg_ai)}/50 · 运营 ${r1(s.avg_ops)}/30 · 思考 ${r1(s.avg_thinking)}/20`;

    $("kpiPriority").textContent = s.priority ?? 0;
    const rate = s.scored_count > 0 ? Math.round(((s.priority ?? 0) / s.scored_count) * 100) : 0;
    $("kpiPriorityRate").textContent = s.scored_count > 0 ? `占比 ${rate}%` : "暂无已评";
    $("kpiInviteSub").textContent = `已约面 ${sc.invite ?? 0} · 已录用 ${sc.hired ?? 0} · 待定 ${sc.hold ?? 0}`;

    $("kpiPending").textContent = s.pending ?? 0;
    $("kpiReviewSub").textContent = `需人工复核 ${s.needs_review_count ?? 0} 人 · 暂不推进 ${sc.reject ?? 0} 人`;

    if (!opts.skipAnalyticsRender && state.view === "analytics") {
      renderAnalyticsView();
    }
  }

  // ==================== 独立数据分析页（多维 HR 招聘分析看板） ====================

  function getFilteredAnalyticsList() {
    const raw = state.allCandidates || [];
    const now = Date.now();
    const rangeDays = state.daRange === "all" ? 0 : Number(state.daRange);
    return raw.filter((c) => {
      if (rangeDays > 0 && c.submitted_at) {
        const ageDays = (now - Date.parse(c.submitted_at)) / 86400000;
        if (ageDays > rangeDays) return false;
      }
      if (state.daTrack !== "all" && (c.track || "unknown") !== state.daTrack) return false;
      if (state.daAgent !== "all" && (c.client || "未知 Agent") !== state.daAgent) return false;
      return true;
    });
  }

  function medianOf(nums) {
    if (!nums.length) return null;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }

  function avgOf(nums, digits = 1) {
    if (!nums.length) return null;
    const v = nums.reduce((a, b) => a + b, 0) / nums.length;
    return digits === 0 ? Math.round(v) : Number(v.toFixed(digits));
  }

  function exportAnalyticsCsv(list) {
    const headers = [
      "姓名", "手机号", "面试码", "学历", "工作年限", "回答Agent", "底层模型", "提交通道", "运营方向",
      "综合总分", "AI应用(50)", "运营能力(30)", "思考适应(20)",
      "AI推荐结论", "HR推进状态", "需人工复核", "答题耗时(分钟)", "跳题数",
      "简历附件数", "作品数", "风控标记", "提交时间",
    ];
    const cell = (v) => {
      const s = String(v ?? "");
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = list.map((c) => [
      c.name,
      c.phone || c.contact || "",
      c.code,
      c.education || "未填写",
      c.work_years || "未填写",
      c.client || "未知 Agent",
      c.client_model || "",
      CHANNEL[c.channel] || c.channel || "",
      TRACK[c.track] || "未指定",
      c.total ?? "",
      c.ai_points ?? "",
      c.ops_points ?? "",
      c.thinking_points ?? "",
      c.recommendation || "待评分",
      STATUS[c.review_status || "new"] || c.review_status || "",
      c.needs_review ? "是" : "否",
      c.duration_minutes ?? "",
      c.skipped_count ?? "",
      c.attachment_count ?? 0,
      c.works_count ?? 0,
      (c.flags || []).map((f) => FLAG[f] || f).join(" / "),
      c.submitted_at ? fmtFull(c.submitted_at) : "",
    ]);
    const csv = "\uFEFF" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    a.href = url;
    a.download = `JobAI 招聘数据分析_${stamp}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出 ${list.length} 条分析数据 CSV`);
  }

  function renderAnalyticsView() {
    const root = $("analyticsView");
    const s = state.stats;
    if (!root || !s) return;

    const list = getFilteredAnalyticsList();
    const hasSubFilter = state.daTrack !== "all" || state.daAgent !== "all";
    const isGlobalPool = state.daRange === "all" && !hasSubFilter;
    const sessionIdSet = new Set(list.map((c) => Number(c.id)));
    const matchedScheduleCount = isGlobalPool
      ? (state.schedules || []).length
      : (state.schedules || []).filter((sc) => sessionIdSet.has(Number(sc.session_id))).length;
    if (hasSubFilter && state.daTrendMode === "funnel") {
      state.daTrendMode = "score";
    }
    const scored = list.filter((c) => c.total != null);
    const totals = scored.map((c) => Number(c.total));
    const aiVals = scored.map((c) => Number(c.ai_points ?? 0));
    const opsVals = scored.map((c) => Number(c.ops_points ?? 0));
    const thVals = scored.map((c) => Number(c.thinking_points ?? 0));
    const durations = list.map((c) => c.duration_minutes).filter((v) => v != null && Number.isFinite(Number(v))).map(Number);

    const avgTotal = avgOf(totals, 0);
    const medTotal = medianOf(totals);
    const maxTotal = totals.length ? Math.max(...totals) : null;
    const avgAi = avgOf(aiVals, 1);
    const avgOps = avgOf(opsVals, 1);
    const avgTh = avgOf(thVals, 1);
    const avgDur = avgOf(durations, 0);
    const medDur = medianOf(durations);

    const priorityCnt = scored.filter((c) => c.recommendation === "优先约面").length;
    const holdRecCnt = scored.filter((c) => c.recommendation === "待定").length;
    const rejectRecCnt = scored.filter((c) => c.recommendation === "暂不推进").length;
    const reviewCnt = scored.filter((c) => c.needs_review).length;
    const flaggedCnt = scored.filter((c) => (c.flags || []).some((f) => f !== "paste")).length;

    const invitedCnt = list.filter((c) => c.review_status === "invite").length;
    const hiredCnt = list.filter((c) => c.review_status === "hired").length;
    const progressedCnt = invitedCnt + hiredCnt;
    const withResumeOrWorks = list.filter((c) => (c.attachment_count || 0) > 0 || (c.works_count || 0) > 0).length;
    const skippedAny = list.filter((c) => (c.skipped_count || 0) > 0).length;

    const issuedTotal = isGlobalPool ? (s.issued ?? list.length) : list.length;
    const startedTotal = isGlobalPool ? (s.started ?? list.length) : list.length;
    const submittedTotal = list.length;
    const completionRate = issuedTotal > 0 ? Math.round((submittedTotal / issuedTotal) * 100) : 0;
    const priorityRate = scored.length > 0 ? Math.round((priorityCnt / scored.length) * 100) : 0;
    const inviteRate = submittedTotal > 0 ? Math.round((progressedCnt / submittedTotal) * 100) : 0;
    const reviewRate = scored.length > 0 ? Math.round((reviewCnt / scored.length) * 100) : 0;
    const assetRate = submittedTotal > 0 ? Math.round((withResumeOrWorks / submittedTotal) * 100) : 0;
    const skipRate = submittedTotal > 0 ? Math.round((skippedAny / submittedTotal) * 100) : 0;

    // Distinct Agents across full pool for filter select
    const allAgents = Array.from(
      new Set((state.allCandidates || []).map((c) => c.client || "未知 Agent").concat((s.agent_distribution || []).map((a) => a.agent))),
    ).filter(Boolean);

    // Build automatic insights (3 actionable callouts)
    const insights = [];
    const unhandledPriority = list.filter((c) => c.recommendation === "优先约面" && (c.review_status || "new") === "new");
    if (unhandledPriority.length > 0) {
      insights.push({
        tone: "good",
        tag: "优先跟进提醒",
        body: `有 <strong>${unhandledPriority.length} 位</strong> AI 判为「优先约面」的候选人仍处于「新提交」待处理状态，建议优先邀约以免流失。`,
        actionLabel: "去处理高潜候选人 →",
        actionAttr: `data-drill-rec="优先约面" data-drill-status="new"`,
      });
    } else if (reviewCnt > 0) {
      insights.push({
        tone: "warn",
        tag: "人工复核预警",
        body: `当前样本中有 <strong>${reviewCnt} 位</strong>（占比 ${reviewRate}%）触发人工复核或风控信号，建议结合答题节奏与详情页核实案例真实性。`,
        actionLabel: "查看需复核候选人 →",
        actionAttr: `data-drill-rec="needs_review"`,
      });
    } else {
      insights.push({
        tone: "good",
        tag: "面试池健康度",
        body: scored.length
          ? `当前 <strong>${scored.length} 位</strong>已评分候选人暂无高危风控堆积，优先约面占比 <strong>${priorityRate}%</strong>。`
          : `当前筛选条件下暂无已评分样本，新候选人提交后将自动生成转化与能力洞察。`,
        actionLabel: "查看候选人列表 →",
        actionAttr: `data-drill-all="1"`,
      });
    }

    // Insight 2: Strongest / weakest capability dimension
    if (scored.length > 0) {
      const modRates = [
        { name: "AI 应用能力", pct: Math.round(((avgAi ?? 0) / 50) * 100), avg: avgAi, max: 50 },
        { name: "运营实操能力", pct: Math.round(((avgOps ?? 0) / 30) * 100), avg: avgOps, max: 30 },
        { name: "思考与适应力", pct: Math.round(((avgTh ?? 0) / 20) * 100), avg: avgTh, max: 20 },
      ].sort((a, b) => b.pct - a.pct);
      const bestM = modRates[0];
      const weakM = modRates[modRates.length - 1];
      insights.push({
        tone: "brand",
        tag: "能力结构诊断",
        body: `候选人池在 <strong>${bestM.name}</strong> 表现最佳（达成率 ${bestM.pct}%），在 <strong>${weakM.name}</strong> 相对薄弱（达成率 ${weakM.pct}%），复试可重点追问薄弱项。`,
        actionLabel: weakM.name.includes("AI") ? "按 AI 能力排序查看 →" : "按运营能力排序查看 →",
        actionAttr: `data-drill-sort="${weakM.name.includes("AI") ? "ai_desc" : "ops_desc"}"`,
      });
    } else {
      insights.push({
        tone: "brand",
        tag: "能力结构诊断",
        body: `完成 AI 初面评分后，将自动对比 <strong>AI 应用 / 运营实操 / 思考适应</strong> 三大能力维度的达成率与短板。`,
        actionLabel: "前往岗位页预览 →",
        actionAttr: `data-open-job="1"`,
      });
    }

    // Insight 3: Funnel conversion / top Agent source
    const agentAggMap = new Map();
    for (const c of list) {
      const k = c.client || "未知 Agent";
      const cur = agentAggMap.get(k) || { agent: k, count: 0, scored: 0, totalSum: 0, pri: 0 };
      cur.count += 1;
      if (c.total != null) {
        cur.scored += 1;
        cur.totalSum += Number(c.total);
        if (c.recommendation === "优先约面") cur.pri += 1;
      }
      agentAggMap.set(k, cur);
    }
    const topAgent = [...agentAggMap.values()].sort((a, b) => (b.scored ? b.totalSum / b.scored : -1) - (a.scored ? a.totalSum / a.scored : -1))[0];
    if (isGlobalPool && issuedTotal > submittedTotal && issuedTotal >= 2) {
      const dropPct = Math.round(((issuedTotal - submittedTotal) / issuedTotal) * 100);
      insights.push({
        tone: "purple",
        tag: "渠道与漏斗洞察",
        body: `从「领取面试码」到「完成提交」累计转化率 <strong>${completionRate}%</strong>（流失 ${dropPct}%）${topAgent ? `；当前主力来源为 <strong>${esc(topAgent.agent)}</strong>（${topAgent.count} 人）` : ""}。`,
        actionLabel: topAgent ? `按 ${topAgent.agent} 筛选 →` : "查看列表 →",
        actionAttr: topAgent ? `data-drill-agent="${esc(topAgent.agent)}"` : `data-drill-all="1"`,
      });
    } else if (topAgent) {
      const agAvg = topAgent.scored ? Math.round(topAgent.totalSum / topAgent.scored) : "–";
      insights.push({
        tone: "purple",
        tag: "AI 工具来源洞察",
        body: `当前样本中 <strong>${esc(topAgent.agent)}</strong> 表现领先，共 ${topAgent.count} 位候选人，平均综合分 <strong>${agAvg} 分</strong>，优先约面 ${topAgent.pri} 人。`,
        actionLabel: `按 ${topAgent.agent} 筛选 →`,
        actionAttr: `data-drill-agent="${esc(topAgent.agent)}"`,
      });
    } else {
      insights.push({
        tone: "purple",
        tag: "AI 工具来源洞察",
        body: `将自动追踪 Claude、Cursor、WorkBuddy、ChatGPT、Kimi 等各工作台候选人的得分质量与约面转化率。`,
        actionLabel: "查看全部候选人 →",
        actionAttr: `data-drill-all="1"`,
      });
    }

    const hasDaFilter = !isGlobalPool;

    root.innerHTML = `
      <!-- 1. 全局多维分析筛选条 -->
      <section class="da-toolbar" aria-label="数据分析筛选条件">
        <div class="da-toolbar-left">
          <div class="seg-pills" id="daRangeSeg">
            <button type="button" data-range="all" class="${state.daRange === "all" ? "on" : ""}">全部时间</button>
            <button type="button" data-range="7" class="${state.daRange === "7" ? "on" : ""}">近 7 天</button>
            <button type="button" data-range="14" class="${state.daRange === "14" ? "on" : ""}">近 14 天</button>
            <button type="button" data-range="30" class="${state.daRange === "30" ? "on" : ""}">近 30 天</button>
          </div>
          <select id="daTrackSel" aria-label="按运营方向筛选">
            <option value="all"${state.daTrack === "all" ? " selected" : ""}>全部运营方向</option>
            <option value="content_growth"${state.daTrack === "content_growth" ? " selected" : ""}>内容增长</option>
            <option value="project"${state.daTrack === "project" ? " selected" : ""}>项目管理</option>
            <option value="data"${state.daTrack === "data" ? " selected" : ""}>数据分析</option>
          </select>
          <select id="daAgentSel" aria-label="按回答 Agent 筛选">
            <option value="all"${state.daAgent === "all" ? " selected" : ""}>全部回答 Agent</option>
            ${allAgents.map((a) => `<option value="${esc(a)}"${state.daAgent === a ? " selected" : ""}>${esc(a)}</option>`).join("")}
          </select>
          ${hasDaFilter ? `<button class="btn" id="daResetBtn" type="button">重置维度</button>` : ""}
        </div>
        <div class="da-toolbar-right">
          <span class="da-sample-pill">当前样本 <strong>${submittedTotal}</strong> 人 · 已评 <strong>${scored.length}</strong> 人</span>
          <button class="btn" id="daExportBtn" type="button"${!submittedTotal ? " disabled" : ""}>
            <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>导出分析 CSV</span>
          </button>
        </div>
      </section>

      <!-- 2. 六维高管核心招聘指标带 -->
      <section class="da-kpi-grid" aria-label="核心招聘效能指标">
        <article class="da-kpi">
          <div class="da-kpi-head">
            <span class="da-kpi-label">${isGlobalPool ? "领码 → 提交完赛率" : "筛选样本提交量"}</span>
            <span class="da-kpi-badge brand">${isGlobalPool ? `领码 ${issuedTotal}` : `占比 ${s.total_submitted ? Math.round((submittedTotal / s.total_submitted) * 100) : 0}%`}</span>
          </div>
          <div class="da-kpi-val">
            <strong class="c-brand">${isGlobalPool ? `${completionRate}%` : submittedTotal}</strong>
            <span>${isGlobalPool ? `已提交 ${submittedTotal} / ${issuedTotal}` : "位候选人"}</span>
          </div>
          <div class="da-kpi-bar"><i style="width:${isGlobalPool ? completionRate : (s.total_submitted ? Math.round((submittedTotal / s.total_submitted) * 100) : 0)}%;background:#0f62fe"></i></div>
          <div class="da-kpi-sub">已开考 ${startedTotal} · 已提交 ${submittedTotal} · 已评分 ${scored.length}</div>
        </article>

        <article class="da-kpi">
          <div class="da-kpi-head">
            <span class="da-kpi-label">AI 优先约面率（高潜率）</span>
            <span class="da-kpi-badge good">优先 ${priorityCnt} 人</span>
          </div>
          <div class="da-kpi-val">
            <strong class="c-green">${priorityRate}%</strong>
            <span>${scored.length ? `${priorityCnt} / ${scored.length} 已评` : "暂无已评"}</span>
          </div>
          <div class="da-kpi-bar"><i style="width:${priorityRate}%;background:#0e9f6e"></i></div>
          <div class="da-kpi-sub">优先约面 ${priorityCnt} · 待定 ${holdRecCnt} · 暂不推进 ${rejectRecCnt}</div>
        </article>

        <article class="da-kpi">
          <div class="da-kpi-head">
            <span class="da-kpi-label">HR 约面与录用转化率</span>
            <span class="da-kpi-badge purple">日程 ${matchedScheduleCount} 场</span>
          </div>
          <div class="da-kpi-val">
            <strong class="c-purple">${inviteRate}%</strong>
            <span>推进 ${progressedCnt} 人</span>
          </div>
          <div class="da-kpi-bar"><i style="width:${inviteRate}%;background:#7c5cfc"></i></div>
          <div class="da-kpi-sub">已约面 ${invitedCnt} · 已录用 ${hiredCnt} · 新提交待处理 ${list.filter((c) => (c.review_status || "new") === "new").length}</div>
        </article>

        <article class="da-kpi">
          <div class="da-kpi-head">
            <span class="da-kpi-label">平均综合得分 / 中位数</span>
            <span class="da-kpi-badge">${maxTotal != null ? `最高 ${maxTotal} 分` : "暂无评分"}</span>
          </div>
          <div class="da-kpi-val">
            <strong>${avgTotal ?? "–"}</strong>
            <span>${medTotal != null ? `P50 中位 ${medTotal} 分` : "/ 100"}</span>
          </div>
          <div class="da-kpi-bar"><i style="width:${avgTotal ?? 0}%;background:#0f62fe"></i></div>
          <div class="da-kpi-sub">AI ${r1(avgAi)}/50 · 运营 ${r1(avgOps)}/30 · 思考 ${r1(avgTh)}/20</div>
        </article>

        <article class="da-kpi">
          <div class="da-kpi-head">
            <span class="da-kpi-label">平均初面耗时 & 资料完善度</span>
            <span class="da-kpi-badge">${medDur != null ? `中位 ${medDur} 分钟` : "未计耗时"}</span>
          </div>
          <div class="da-kpi-val">
            <strong>${avgDur != null ? `${avgDur}` : "–"}</strong>
            <span>${avgDur != null ? "分钟 / 人" : "暂无耗时"}</span>
          </div>
          <div class="da-kpi-bar"><i style="width:${assetRate}%;background:#008986"></i></div>
          <div class="da-kpi-sub">附简历/作品 ${assetRate}% (${withResumeOrWorks}人) · 含跳题 ${skipRate}%</div>
        </article>

        <article class="da-kpi">
          <div class="da-kpi-head">
            <span class="da-kpi-label">诚信风控与人工复核率</span>
            <span class="da-kpi-badge warn">复核 ${reviewCnt} 人</span>
          </div>
          <div class="da-kpi-val">
            <strong class="c-amber">${reviewRate}%</strong>
            <span>风险标记 ${flaggedCnt} 人</span>
          </div>
          <div class="da-kpi-bar"><i style="width:${reviewRate}%;background:#b7791f"></i></div>
          <div class="da-kpi-sub">正常通过 ${Math.max(0, scored.length - reviewCnt)} · 需复核 ${reviewCnt} · 暂不推进 ${list.filter((c) => c.review_status === "reject").length}</div>
        </article>
      </section>

      <!-- 3. 智能招聘诊断洞察 -->
      <section class="da-insights" aria-label="智能诊断洞察">
        ${insights
          .map(
            (ins) => `
          <article class="da-insight-card ${ins.tone}">
            <div>
              <div class="da-insight-head"><span class="da-insight-tag">${esc(ins.tag)}</span></div>
              <div class="da-insight-body" style="margin-top:6px">${ins.body}</div>
            </div>
            <div class="da-insight-foot">
              <button class="da-link-btn" type="button" ${ins.actionAttr}>${esc(ins.actionLabel)}</button>
            </div>
          </article>`,
          )
          .join("")}
      </section>

      <!-- 4. 原红框双模块升级版：投递与得分趋势 + 回答 Agent / 招聘漏斗 / 分数段 -->
      <section class="da-grid-2-wide" aria-label="核心投递趋势与分布">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>投递与得分趋势</h2>
              <p>${state.daTrendMode === "score" ? "按日统计提交量、优先约面与平均综合分" : "按日对比领码量与实际提交量变化"}</p>
            </div>
            <div class="da-head-controls">
              ${
                !hasSubFilter
                  ? `<div class="seg-pills" id="daTrendModeSeg">
                       <button type="button" data-tmode="score" class="${state.daTrendMode === "score" ? "on" : ""}">提交与均分</button>
                       <button type="button" data-tmode="funnel" class="${state.daTrendMode === "funnel" ? "on" : ""}">领码 vs 提交</button>
                     </div>`
                  : ""
              }
              <div class="seg-pills" id="trendRange">
                <button type="button" data-days="7" class="${state.trendDays === 7 ? "on" : ""}">近 7 天</button>
                <button type="button" data-days="14" class="${state.trendDays === 14 ? "on" : ""}">近 14 天</button>
              </div>
            </div>
          </div>
          <div class="ph-panel-body">
            <div class="chart-stage" id="trendChart"></div>
            <div class="chart-legend" id="trendLegend">
              ${
                state.daTrendMode === "score"
                  ? `<span class="chart-legend-item"><i class="legend-swatch" style="background:#0f62fe"></i>日提交人数</span>
                     <span class="chart-legend-item"><i class="legend-swatch" style="background:#0e9f6e"></i>优先约面</span>
                     <span class="chart-legend-item"><i class="legend-line" style="background:#7c5cfc"></i>当日均分 (0–100)</span>`
                  : `<span class="chart-legend-item"><i class="legend-swatch" style="background:#cbd5e1"></i>日领取面试码</span>
                     <span class="chart-legend-item"><i class="legend-swatch" style="background:#0f62fe"></i>日完成提交</span>
                     <span class="chart-legend-item"><i class="legend-swatch" style="background:#0e9f6e"></i>优先约面</span>`
              }
            </div>
          </div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2 id="distPanelTitle">回答 Agent 分布</h2>
              <p id="distPanelSub">按 AI 工作台统计人数与均分（点击下钻筛选）</p>
            </div>
            <div class="seg-pills" id="distMode">
              <button type="button" data-mode="agent" class="${state.distMode === "agent" ? "on" : ""}">Agent 分布</button>
              <button type="button" data-mode="funnel" class="${state.distMode === "funnel" ? "on" : ""}">招聘漏斗</button>
              <button type="button" data-mode="buckets" class="${state.distMode === "buckets" ? "on" : ""}">分数段</button>
            </div>
          </div>
          <div class="ph-panel-body">
            <div id="distChart"></div>
          </div>
        </article>
      </section>

      <!-- 5. 全链路招聘转化漏斗 & AI推荐 × HR进度交叉矩阵 -->
      <section class="da-grid-2-wide" aria-label="招聘转化漏斗与推进矩阵">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>全链路招聘转化漏斗</h2>
              <p>呈现各环节人数、总转化率与环间转化率，自动识别最大流失卡点</p>
            </div>
          </div>
          <div class="ph-panel-body" id="daFunnelBox"></div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>AI 推荐 × HR 推进交叉矩阵</h2>
              <p>核验 AI 评分与 HR 实际推进一致性（点击单元格直达候选人）</p>
            </div>
          </div>
          <div class="ph-panel-body" id="daMatrixBox"></div>
        </article>
      </section>

      <!-- 6. 三维能力与方向剖析 & AI × 运营人才四象限散点图 -->
      <section class="da-grid-2-rev" aria-label="能力结构与人才象限">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>三维能力达成率与方向对比</h2>
              <p>AI 应用 / 运营实操 / 思考适应三模块均值与各运营方向表现</p>
            </div>
          </div>
          <div class="ph-panel-body" id="daCapabilityBox"></div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>AI 能力 × 运营能力人才四象限</h2>
              <p>气泡大小代表思考力得分，悬停查看详情，点击气泡速览候选人</p>
            </div>
          </div>
          <div class="ph-panel-body" id="daScatterBox"></div>
        </article>
      </section>

      <!-- 7. AI 工作台/模型生态效能榜 & 提交通道与简历完善度 -->
      <section class="da-grid-2-wide" aria-label="AI生态效能与提交通道分析">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>${state.daEcoMode === "agent" ? "AI 工作台效能评估榜" : "底层大模型效能评估榜"}</h2>
              <p>横向对比不同 AI 工具/模型候选人的均分、高潜率、耗时与复核率</p>
            </div>
            <div class="seg-pills" id="daEcoSeg">
              <button type="button" data-emode="agent" class="${state.daEcoMode === "agent" ? "on" : ""}">按工作台</button>
              <button type="button" data-emode="model" class="${state.daEcoMode === "model" ? "on" : ""}">按模型</button>
            </div>
          </div>
          <div class="ph-panel-body" id="daEcoBox"></div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>提交通道结构与资料完善度</h2>
              <p>对比 HTTP / MCP / 粘贴通道质量，以及附带简历作品对得分的影响</p>
            </div>
          </div>
          <div class="ph-panel-body" id="daChannelBox"></div>
        </article>
      </section>

      <!-- 8. 诚信风控与亮点标签 & 答题耗时/24h投递时段分析 -->
      <section class="da-grid-2" aria-label="风控质量与时间节奏分析">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>风控异常标记与亮点标签分析</h2>
              <p>监测高频风控信号与高分候选人的核心加分亮点</p>
            </div>
          </div>
          <div class="ph-panel-body" id="daRiskBox"></div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>${state.daTimeMode === "duration" ? "初面答题耗时与得分关联" : "24 小时投递高峰分布"}</h2>
              <p>${state.daTimeMode === "duration" ? "观察不同耗时区间的候选人分布与平均得分变化" : "按北京时间统计候选人提交时段，辅助安排日报与邀约"}</p>
            </div>
            <div class="seg-pills" id="daTimeSeg">
              <button type="button" data-timemode="duration" class="${state.daTimeMode === "duration" ? "on" : ""}">耗时关联</button>
              <button type="button" data-timemode="hour" class="${state.daTimeMode === "hour" ? "on" : ""}">24h 时段</button>
            </div>
          </div>
          <div class="ph-panel-body" id="daTimeBox"></div>
        </article>
      </section>
    `;

    // Bind filter & segment controls
    root.querySelectorAll("#daRangeSeg button").forEach((btn) => {
      btn.onclick = () => {
        state.daRange = btn.dataset.range;
        if (state.daRange === "7") state.trendDays = 7;
        else if (state.daRange === "14") state.trendDays = 14;
        renderAnalyticsView();
      };
    });
    $("daTrackSel").onchange = (e) => {
      state.daTrack = e.target.value;
      renderAnalyticsView();
    };
    $("daAgentSel").onchange = (e) => {
      state.daAgent = e.target.value;
      renderAnalyticsView();
    };
    const resetBtn = $("daResetBtn");
    if (resetBtn) {
      resetBtn.onclick = () => {
        state.daRange = "all";
        state.daTrack = "all";
        state.daAgent = "all";
        renderAnalyticsView();
      };
    }
    $("daExportBtn").onclick = () => exportAnalyticsCsv(list);

    root.querySelectorAll("#daTrendModeSeg button").forEach((btn) => {
      btn.onclick = () => {
        state.daTrendMode = btn.dataset.tmode;
        renderAnalyticsView();
      };
    });
    root.querySelectorAll("#trendRange button").forEach((btn) => {
      btn.onclick = () => {
        state.trendDays = Number(btn.dataset.days);
        root.querySelectorAll("#trendRange button").forEach((b) => b.classList.toggle("on", b === btn));
        renderTrendChart(list, !hasSubFilter);
      };
    });
    root.querySelectorAll("#distMode button").forEach((btn) => {
      btn.onclick = () => {
        state.distMode = btn.dataset.mode;
        root.querySelectorAll("#distMode button").forEach((b) => b.classList.toggle("on", b === btn));
        renderDistChart(list);
      };
    });
    root.querySelectorAll("#daEcoSeg button").forEach((btn) => {
      btn.onclick = () => {
        state.daEcoMode = btn.dataset.emode;
        renderAnalyticsView();
      };
    });
    root.querySelectorAll("#daTimeSeg button").forEach((btn) => {
      btn.onclick = () => {
        state.daTimeMode = btn.dataset.timemode;
        renderAnalyticsView();
      };
    });

    // Insight action buttons
    root.querySelectorAll(".da-link-btn").forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.openJob) {
          window.open("/geo-ops", "_blank", "noopener,noreferrer");
          return;
        }
        if (btn.dataset.drillAll) {
          drillToList({}, "全部候选人");
          return;
        }
        const filters = {};
        const labels = [];
        if (btn.dataset.drillRec) {
          filters.recommendation = btn.dataset.drillRec;
          labels.push(btn.dataset.drillRec === "needs_review" ? "需人工复核" : btn.dataset.drillRec);
        }
        if (btn.dataset.drillStatus) {
          filters.status = btn.dataset.drillStatus;
          labels.push(STATUS[btn.dataset.drillStatus] || btn.dataset.drillStatus);
        }
        if (btn.dataset.drillAgent) {
          filters.agent = btn.dataset.drillAgent;
          labels.push(btn.dataset.drillAgent);
        }
        if (btn.dataset.drillSort) {
          filters.sort = btn.dataset.drillSort;
          labels.push(btn.dataset.drillSort === "ai_desc" ? "按 AI 能力排序" : "按运营能力排序");
        }
        drillToList(filters, labels.join(" · "));
      };
    });

    // Render all rich chart modules
    renderTrendChart(list, !hasSubFilter);
    renderDistChart(list);
    renderDaFunnel(list, s, isGlobalPool);
    renderDaMatrix(list);
    renderDaCapability(list, { avgAi, avgOps, avgTh, scoredCount: scored.length });
    renderDaScatter(scored);
    renderDaEcoTable(list);
    renderDaChannel(list);
    renderDaRisks(list);
    renderDaTimeChart(list);
  }

  function renderTrendChart(filteredList, isGlobalPool = true) {
    const container = $("trendChart");
    if (!container) return;
    const raw = state.stats?.daily_trend || [];
    const spine = raw.slice(-state.trendDays);
    if (!spine.length) {
      container.innerHTML = `<div class="empty-state">暂无趋势数据</div>`;
      return;
    }

    let data = spine;
    if (!isGlobalPool && Array.isArray(filteredList)) {
      const byDate = new Map();
      for (const c of filteredList) {
        if (!c.submitted_at) continue;
        const dt = new Date(Date.parse(c.submitted_at) + 8 * 3600_000);
        const key = dt.toISOString().slice(0, 10);
        const cur = byDate.get(key) || { submitted: 0, priority: 0, sum: 0, sc: 0 };
        cur.submitted += 1;
        if (c.total != null) {
          cur.sum += Number(c.total);
          cur.sc += 1;
          if (c.recommendation === "优先约面") cur.priority += 1;
        }
        byDate.set(key, cur);
      }
      data = spine.map((d) => {
        const hit = byDate.get(d.date);
        return {
          date: d.date,
          issued: hit ? hit.submitted : 0,
          submitted: hit ? hit.submitted : 0,
          priority: hit ? hit.priority : 0,
          avg_total: hit && hit.sc ? Math.round(hit.sum / hit.sc) : null,
        };
      });
    }

    const W = 580;
    const H = 205;
    const pad = { top: 18, right: 34, bottom: 28, left: 32 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const funnelMode = state.daTrendMode === "funnel";
    const maxVal = funnelMode
      ? Math.max(4, ...data.map((d) => Math.max(d.issued || 0, d.submitted || 0)))
      : Math.max(4, ...data.map((d) => d.submitted || 0));
    const stepX = plotW / data.length;
    const barW = Math.min(20, Math.max(8, stepX * 0.44));

    const yCount = (v) => pad.top + plotH - (v / maxVal) * plotH;
    const yScore = (v) => pad.top + plotH - (Math.min(100, Math.max(0, v)) / 100) * plotH;

    let gridSvg = "";
    for (let i = 0; i <= 4; i++) {
      const val = Math.round((maxVal * i) / 4);
      const y = yCount(val);
      gridSvg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e9ecf1" stroke-dasharray="${i === 0 ? "" : "3 3"}"/>`;
      gridSvg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#9aa3b2">${val}</text>`;
      if (!funnelMode) {
        const scVal = i * 25;
        gridSvg += `<text x="${W - pad.right + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#b4bcd0">${scVal}</text>`;
      }
    }

    let barsSvg = "";
    const scorePoints = [];
    let labelsSvg = "";
    let hitSvg = "";

    data.forEach((d, idx) => {
      const cx = pad.left + stepX * idx + stepX / 2;
      if (funnelMode) {
        const halfW = Math.min(13, Math.max(6, stepX * 0.28));
        const issH = ((d.issued || 0) / maxVal) * plotH;
        const subH = ((d.submitted || 0) / maxVal) * plotH;
        const priH = ((d.priority || 0) / maxVal) * plotH;
        barsSvg += `<rect x="${cx - halfW - 1}" y="${pad.top + plotH - Math.max(2, issH)}" width="${halfW}" height="${Math.max(2, issH)}" rx="3" fill="${d.issued ? "#cbd5e1" : "#eef1f6"}"/>`;
        barsSvg += `<rect x="${cx + 1}" y="${pad.top + plotH - Math.max(2, subH)}" width="${halfW}" height="${Math.max(2, subH)}" rx="3" fill="${d.submitted ? "#0f62fe" : "#eef1f6"}" opacity="0.88"/>`;
        if (d.priority > 0) {
          barsSvg += `<rect x="${cx + 1}" y="${pad.top + plotH - Math.max(2, priH)}" width="${halfW}" height="${Math.max(2, priH)}" rx="3" fill="#0e9f6e"/>`;
        }
      } else {
        const subH = (d.submitted / maxVal) * plotH;
        const priH = (d.priority / maxVal) * plotH;
        if (d.submitted > 0) {
          barsSvg += `<rect x="${cx - barW / 2}" y="${pad.top + plotH - subH}" width="${barW}" height="${Math.max(2, subH)}" rx="4" fill="#0f62fe" opacity="0.86"/>`;
        } else {
          barsSvg += `<rect x="${cx - barW / 2}" y="${pad.top + plotH - 2}" width="${barW}" height="2" rx="1" fill="#e9ecf1"/>`;
        }
        if (d.priority > 0) {
          const pw = Math.max(5, barW * 0.46);
          barsSvg += `<rect x="${cx - pw / 2}" y="${pad.top + plotH - priH}" width="${pw}" height="${Math.max(2, priH)}" rx="3" fill="#0e9f6e"/>`;
        }
        if (d.avg_total != null) {
          scorePoints.push({ x: cx, y: yScore(d.avg_total), val: d.avg_total });
        }
      }
      const showLabel = data.length <= 7 || idx % 2 === 0 || idx === data.length - 1;
      if (showLabel) {
        labelsSvg += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="#697386">${d.date.slice(5)}</text>`;
      }
      hitSvg += `<rect class="trend-hit" data-idx="${idx}" x="${pad.left + stepX * idx}" y="${pad.top}" width="${stepX}" height="${plotH}" fill="transparent" style="cursor:pointer"/>`;
    });

    let lineSvg = "";
    if (!funnelMode) {
      if (scorePoints.length >= 2) {
        const dPath = scorePoints.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        lineSvg += `<path d="${dPath}" fill="none" stroke="#7c5cfc" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      }
      scorePoints.forEach((p) => {
        lineSvg += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#fff" stroke="#7c5cfc" stroke-width="2"/>`;
      });
    }

    container.innerHTML = `
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="投递与得分趋势图">
        ${gridSvg}
        ${barsSvg}
        ${lineSvg}
        ${labelsSvg}
        ${hitSvg}
      </svg>
      <div class="chart-tooltip" id="trendTooltip"></div>
    `;

    const tip = $("trendTooltip");
    container.querySelectorAll(".trend-hit").forEach((rect) => {
      rect.addEventListener("mouseenter", () => {
        const d = data[Number(rect.dataset.idx)];
        if (!d) return;
        const rectBox = rect.getBoundingClientRect();
        const stageBox = container.getBoundingClientRect();
        const left = rectBox.left - stageBox.left + rectBox.width / 2;
        const rateText = isGlobalPool && d.issued > 0 ? `（完赛 ${Math.round((d.submitted / d.issued) * 100)}%）` : "";
        const countLine = isGlobalPool
          ? `领码 ${d.issued} · 提交 ${d.submitted}${rateText} · 优先约面 ${d.priority}`
          : `筛选提交 ${d.submitted} · 优先约面 ${d.priority}`;
        tip.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px">${esc(d.date)}</div>
          <div>${countLine}</div>
          <div>当日均分：${d.avg_total != null ? `${d.avg_total} 分` : "暂无"}</div>`;
        tip.style.left = `${Math.max(84, Math.min(stageBox.width - 84, left))}px`;
        tip.style.top = `12px`;
        tip.classList.add("show");
      });
      rect.addEventListener("mouseleave", () => tip.classList.remove("show"));
    });
  }

  function renderDistChart(filteredList) {
    const container = $("distChart");
    const s = state.stats;
    if (!container || !s) return;
    const list = filteredList || getFilteredAnalyticsList();
    const isGlobalPool = state.daRange === "all" && state.daTrack === "all" && state.daAgent === "all";

    if (state.distMode === "agent") {
      $("distPanelTitle").textContent = "回答 Agent 分布";
      $("distPanelSub").textContent = "按 AI 工作台统计人数与均分（点击直达筛选列表）";
      const map = new Map();
      for (const c of list) {
        const ag = c.client || "未知 Agent";
        const cur = map.get(ag) || { agent: ag, count: 0, sum: 0, sc: 0 };
        cur.count += 1;
        if (c.total != null) {
          cur.sum += Number(c.total);
          cur.sc += 1;
        }
        map.set(ag, cur);
      }
      const rows = [...map.values()]
        .map((r) => ({ agent: r.agent, count: r.count, avg_total: r.sc ? Math.round(r.sum / r.sc) : null }))
        .sort((a, b) => b.count - a.count || (b.avg_total ?? -1) - (a.avg_total ?? -1));
      if (!rows.length) {
        container.innerHTML = `<div class="empty-state">暂无 Agent 提交记录</div>`;
        return;
      }
      const total = rows.reduce((acc, r) => acc + r.count, 0) || 1;
      const maxCount = Math.max(...rows.map((r) => r.count), 1);
      container.innerHTML = `<div class="dist-list">${rows
        .slice(0, 6)
        .map((r) => {
          const pct = Math.round((r.count / total) * 100);
          const barW = Math.max(8, Math.round((r.count / maxCount) * 100));
          const theme = agentTheme(r.agent);
          return `<div class="dist-row clickable" data-agent="${esc(r.agent)}">
            <div class="dist-head">
              <span class="dist-name"><i class="agent-dot" style="background:${theme.color}"></i>${esc(r.agent)}</span>
              <span class="dist-meta">
                <b>${r.count} 人</b>
                <span>${pct}%</span>
                <span>均分 ${r.avg_total ?? "–"}</span>
              </span>
            </div>
            <div class="dist-track"><div class="dist-fill" style="width:${barW}%;background:${theme.color}"></div></div>
          </div>`;
        })
        .join("")}</div>`;

      container.querySelectorAll(".dist-row[data-agent]").forEach((el) => {
        el.onclick = () => drillToList({ agent: el.dataset.agent }, `Agent：${el.dataset.agent}`);
      });
      return;
    }

    if (state.distMode === "funnel") {
      $("distPanelTitle").textContent = "招聘进度漏斗";
      $("distPanelSub").textContent = isGlobalPool ? "从领码到录用的全链路转化概况" : "筛选样本内从提交到录用的推进转化";
      const sc = s.status_counts || {};
      const invited = isGlobalPool ? (sc.invite ?? 0) : list.filter((c) => c.review_status === "invite").length;
      const hired = isGlobalPool ? (sc.hired ?? 0) : list.filter((c) => c.review_status === "hired").length;
      const pri = isGlobalPool ? (s.priority ?? 0) : list.filter((c) => c.recommendation === "优先约面").length;
      const stages = isGlobalPool
        ? [
            { label: "已领面试码", count: s.issued ?? 0, color: "#9aa3b2" },
            { label: "已开始初面", count: s.started ?? 0, color: "#608fff" },
            { label: "已提交记录", count: list.length, color: "#0f62fe" },
            { label: "AI 优先约面", count: pri, color: "#0e9f6e" },
            { label: "已约面推进", count: invited + hired, color: "#7c5cfc" },
            { label: "确认录用", count: hired, color: "#16181d" },
          ]
        : [
            { label: "筛选已提交", count: list.length, color: "#0f62fe" },
            { label: "AI 优先约面", count: pri, color: "#0e9f6e" },
            { label: "已约面推进", count: invited + hired, color: "#7c5cfc" },
            { label: "确认录用", count: hired, color: "#16181d" },
          ];
      const base = Math.max(stages[0].count, list.length, 1);
      container.innerHTML = `<div class="dist-list">${stages
        .map((st) => {
          const pct = Math.round((st.count / base) * 100);
          return `<div class="dist-row">
            <div class="dist-head">
              <span class="dist-name">${st.label}</span>
              <span class="dist-meta"><b>${st.count} 人</b><span>${pct}%</span></span>
            </div>
            <div class="dist-track"><div class="dist-fill" style="width:${st.count ? Math.max(6, pct) : 0}%;background:${st.color}"></div></div>
          </div>`;
        })
        .join("")}</div>`;
      return;
    }

    // score buckets
    $("distPanelTitle").textContent = "综合分数段分布";
    $("distPanelSub").textContent = "已评分候选人的分数区间分布";
    const bucketNames = ["90-100", "80-89", "70-79", "60-69", "<60"];
    const bCount = { "90-100": 0, "80-89": 0, "70-79": 0, "60-69": 0, "<60": 0 };
    for (const c of list) {
      if (c.total == null) continue;
      const t = Number(c.total);
      if (t >= 90) bCount["90-100"]++;
      else if (t >= 80) bCount["80-89"]++;
      else if (t >= 70) bCount["70-79"]++;
      else if (t >= 60) bCount["60-69"]++;
      else bCount["<60"]++;
    }
    const buckets = bucketNames.map((bucket) => ({ bucket, count: bCount[bucket] }));
    const total = buckets.reduce((acc, b) => acc + b.count, 0) || 1;
    const maxB = Math.max(...buckets.map((b) => b.count), 1);
    const colors = { "90-100": "#0e9f6e", "80-89": "#0f62fe", "70-79": "#4589ff", "60-69": "#b7791f", "<60": "#9aa3b2" };
    container.innerHTML = `<div class="dist-list">${buckets
      .map((b) => {
        const pct = Math.round((b.count / total) * 100);
        const w = b.count ? Math.max(8, Math.round((b.count / maxB) * 100)) : 0;
        return `<div class="dist-row">
          <div class="dist-head">
            <span class="dist-name">${esc(b.bucket)} 分</span>
            <span class="dist-meta"><b>${b.count} 人</b><span>${pct}%</span></span>
          </div>
          <div class="dist-track"><div class="dist-fill" style="width:${w}%;background:${colors[b.bucket] || "#0f62fe"}"></div></div>
        </div>`;
      })
      .join("")}</div>`;
  }

  function renderDaFunnel(list, s, isGlobalPool) {
    const box = $("daFunnelBox");
    if (!box) return;
    const sc = s.status_counts || {};
    const issued = s.issued ?? list.length;
    const started = s.started ?? list.length;
    const submitted = list.length;
    const priority = list.filter((c) => c.recommendation === "优先约面").length;
    const invited = (isGlobalPool ? (sc.invite ?? 0) : list.filter((c) => c.review_status === "invite").length) +
      (isGlobalPool ? (sc.hired ?? 0) : list.filter((c) => c.review_status === "hired").length);
    const hired = isGlobalPool ? (sc.hired ?? 0) : list.filter((c) => c.review_status === "hired").length;

    const stages = isGlobalPool
      ? [
          { step: 1, label: "领取面试码", count: issued, color: "#64748b", filter: null },
          { step: 2, label: "开始 AI 初面", count: started, color: "#3b82f6", filter: null },
          { step: 3, label: "提交初面记录", count: submitted, color: "#0f62fe", filter: {} },
          { step: 4, label: "AI 优先约面", count: priority, color: "#0e9f6e", filter: { recommendation: "优先约面" } },
          { step: 5, label: "HR 约面推进", count: invited, color: "#7c5cfc", filter: { status: "invite" } },
          { step: 6, label: "最终确认录用", count: hired, color: "#16181d", filter: { status: "hired" } },
        ]
      : [
          { step: 1, label: "提交初面记录", count: submitted, color: "#0f62fe", filter: {} },
          { step: 2, label: "AI 优先约面", count: priority, color: "#0e9f6e", filter: { recommendation: "优先约面" } },
          { step: 3, label: "HR 约面推进", count: invited, color: "#7c5cfc", filter: { status: "invite" } },
          { step: 4, label: "最终确认录用", count: hired, color: "#16181d", filter: { status: "hired" } },
        ];
    const base = Math.max(stages[0].count, submitted, 1);

    // Find biggest drop-off step among active stages
    let bottleneck = null;
    for (let i = 1; i < stages.length; i++) {
      const prev = stages[i - 1];
      const cur = stages[i];
      if (prev.count > 0 && cur.count < prev.count) {
        const drop = prev.count - cur.count;
        const stepRate = Math.round((cur.count / prev.count) * 100);
        if (!bottleneck || drop > bottleneck.drop) {
          bottleneck = { from: prev.label, to: cur.label, drop, stepRate };
        }
      }
    }

    box.innerHTML = `
      <div class="da-funnel-list">
        ${stages
          .map((st, idx) => {
            const totalPct = Math.round((st.count / base) * 100);
            const prevCount = idx === 0 ? st.count : stages[idx - 1].count;
            const stepPct = idx === 0 ? 100 : prevCount > 0 ? Math.round((st.count / prevCount) * 100) : 0;
            const fillW = st.count > 0 ? Math.max(12, totalPct) : 0;
            const clickable = st.filter && st.count > 0;
            return `<div class="da-funnel-row${clickable ? " clickable" : ""}" data-fidx="${idx}">
              <div class="da-funnel-label"><span class="da-funnel-step-num">${st.step}</span>${st.label}</div>
              <div class="da-funnel-bar-wrap">
                ${fillW ? `<div class="da-funnel-bar-fill" style="width:${fillW}%;background:${st.color}">${fillW >= 24 ? `${st.count} 人` : ""}</div>` : ""}
                ${fillW < 24 ? `<span class="da-funnel-bar-outside">${st.count} 人</span>` : ""}
              </div>
              <div class="da-funnel-conv">
                <b>总转化 ${totalPct}%</b>
                <span>${idx === 0 ? "漏斗起点" : `较上环 ${stepPct}%`}</span>
              </div>
            </div>`;
          })
          .join("")}
      </div>
      ${
        bottleneck
          ? `<div class="da-funnel-bottleneck">
               <span>最大流失环节：<strong>${esc(bottleneck.from)} → ${esc(bottleneck.to)}</strong>（流失 ${bottleneck.drop} 人，环节转化率 ${bottleneck.stepRate}%）</span>
             </div>`
          : ""
      }
    `;

    box.querySelectorAll(".da-funnel-row.clickable").forEach((el) => {
      el.onclick = () => {
        const st = stages[Number(el.dataset.fidx)];
        if (st?.filter) drillToList(st.filter, st.label);
      };
    });
  }

  function renderDaMatrix(list) {
    const box = $("daMatrixBox");
    if (!box) return;
    const recRows = [
      { key: "优先约面", label: "AI 优先约面", color: "14,159,110" },
      { key: "待定", label: "AI 待定", color: "183,121,31" },
      { key: "暂不推进", label: "AI 暂不推进", color: "105,115,134" },
      { key: "__unscored", label: "待评分/异常", color: "15,98,254" },
    ];
    const stCols = [
      { key: "new", label: "新提交" },
      { key: "invite", label: "已约面" },
      { key: "hold", label: "待定" },
      { key: "reject", label: "暂不推进" },
      { key: "hired", label: "已录用" },
    ];

    const grid = {};
    let maxCell = 1;
    for (const r of recRows) {
      grid[r.key] = { _total: 0 };
      for (const c of stCols) grid[r.key][c.key] = 0;
    }
    for (const item of list) {
      const rKey = item.recommendation && grid[item.recommendation] ? item.recommendation : "__unscored";
      const sKey = stCols.some((c) => c.key === item.review_status) ? item.review_status : "new";
      grid[rKey][sKey] += 1;
      grid[rKey]._total += 1;
      if (grid[rKey][sKey] > maxCell) maxCell = grid[rKey][sKey];
    }

    const colTotals = {};
    for (const c of stCols) {
      colTotals[c.key] = recRows.reduce((acc, r) => acc + grid[r.key][c.key], 0);
    }

    box.innerHTML = `
      <div class="da-matrix-wrap">
        <table class="da-matrix">
          <thead>
            <tr>
              <th>AI 结论 \\ HR 进度</th>
              ${stCols.map((c) => `<th>${c.label}</th>`).join("")}
              <th>合计</th>
            </tr>
          </thead>
          <tbody>
            ${recRows
              .map((r) => {
                const cells = stCols
                  .map((c) => {
                    const n = grid[r.key][c.key];
                    const alpha = n > 0 ? Math.min(0.32, 0.08 + (n / maxCell) * 0.24).toFixed(2) : 0;
                    const bgStyle = n > 0 ? `background:rgba(${r.color},${alpha});border:1px solid rgba(${r.color},0.22)` : "";
                    const canDrill = n > 0 && r.key !== "__unscored";
                    return `<td class="mx-cell${canDrill ? " has" : ""}" style="${bgStyle}" ${canDrill ? `data-rec="${esc(r.key)}" data-st="${c.key}" title="点击查看这 ${n} 位候选人"` : ""}>${n}</td>`;
                  })
                  .join("");
                return `<tr><td class="row-head">${r.label}</td>${cells}<td class="mx-total">${grid[r.key]._total}</td></tr>`;
              })
              .join("")}
            <tr>
              <td class="row-head" style="color:var(--color-sub)">各状态合计</td>
              ${stCols.map((c) => `<td class="mx-total">${colTotals[c.key]}</td>`).join("")}
              <td class="mx-total" style="color:var(--color-brand)">${list.length}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="da-matrix-foot">
        <span>颜色越深代表该交叉格候选人越集中</span>
        <span>点击任意非零格直接跳转筛选</span>
      </div>
    `;

    box.querySelectorAll("td.mx-cell.has").forEach((td) => {
      td.onclick = () => {
        const rec = td.dataset.rec;
        const st = td.dataset.st;
        drillToList({ recommendation: rec, status: st }, `${rec} × ${STATUS[st] || st}`);
      };
    });
  }

  function renderDaCapability(list, { avgAi, avgOps, avgTh, scoredCount }) {
    const box = $("daCapabilityBox");
    if (!box) return;

    const mods = [
      { label: "AI 应用能力", val: avgAi, max: 50, color: "#0f62fe" },
      { label: "运营实操能力", val: avgOps, max: 30, color: "#0e9f6e" },
      { label: "思考与适应力", val: avgTh, max: 20, color: "#7c5cfc" },
    ];

    const trackKeys = ["content_growth", "project", "data"];
    const trackStats = trackKeys.map((k) => {
      const sub = list.filter((c) => c.track === k);
      const sc = sub.filter((c) => c.total != null);
      return {
        key: k,
        label: TRACK[k],
        count: sub.length,
        avgTotal: avgOf(sc.map((c) => Number(c.total)), 0),
        avgAi: avgOf(sc.map((c) => Number(c.ai_points ?? 0)), 1),
        avgOps: avgOf(sc.map((c) => Number(c.ops_points ?? 0)), 1),
        avgTh: avgOf(sc.map((c) => Number(c.thinking_points ?? 0)), 1),
        priCount: sc.filter((c) => c.recommendation === "优先约面").length,
      };
    });

    box.innerHTML = `
      <div class="da-mod-grid">
        ${mods
          .map((m) => {
            const pct = m.val != null ? Math.min(100, Math.round((m.val / m.max) * 100)) : 0;
            return `<div class="da-mod-card">
              <div class="da-mod-top"><span>${m.label}</span><span>${m.val != null ? `${pct}%` : "–"}</span></div>
              <div class="da-mod-score"><strong>${r1(m.val)}</strong><span>/ ${m.max}</span></div>
              <div class="da-mod-bar"><i style="width:${pct}%;background:${m.color}"></i></div>
            </div>`;
          })
          .join("")}
      </div>

      <div class="da-subhead">
        <span>分运营方向能力拆解（点击筛选）</span>
        <span style="font-size:11px;font-weight:500;color:var(--color-faint)">基于 ${scoredCount} 位已评样本</span>
      </div>
      <div class="da-track-list">
        ${trackStats
          .map((t) => {
            const aiP = t.avgAi != null ? Math.min(100, Math.round((t.avgAi / 50) * 100)) : 0;
            const opsP = t.avgOps != null ? Math.min(100, Math.round((t.avgOps / 30) * 100)) : 0;
            const thP = t.avgTh != null ? Math.min(100, Math.round((t.avgTh / 20) * 100)) : 0;
            return `<div class="da-track-item" data-track="${t.key}">
              <div class="da-track-row1">
                <span class="da-track-name">${esc(t.label)}</span>
                <span class="da-track-meta">
                  <b>${t.count} 人</b>
                  <span>均分 ${t.avgTotal ?? "–"}</span>
                  <span>优先约面 ${t.priCount}</span>
                </span>
              </div>
              <div class="da-track-tri">
                <div class="da-track-tri-item">
                  <span>AI ${r1(t.avgAi)}/50</span>
                  <div class="da-track-tri-bar"><i style="width:${aiP}%;background:#0f62fe"></i></div>
                </div>
                <div class="da-track-tri-item">
                  <span>运营 ${r1(t.avgOps)}/30</span>
                  <div class="da-track-tri-bar"><i style="width:${opsP}%;background:#0e9f6e"></i></div>
                </div>
                <div class="da-track-tri-item">
                  <span>思考 ${r1(t.avgTh)}/20</span>
                  <div class="da-track-tri-bar"><i style="width:${thP}%;background:#7c5cfc"></i></div>
                </div>
              </div>
            </div>`;
          })
          .join("")}
      </div>
    `;

    box.querySelectorAll(".da-track-item[data-track]").forEach((el) => {
      el.onclick = () => drillToList({ track: el.dataset.track }, `运营方向：${TRACK[el.dataset.track] || el.dataset.track}`);
    });
  }

  function renderDaScatter(scoredList) {
    const box = $("daScatterBox");
    if (!box) return;
    if (!scoredList.length) {
      box.innerHTML = `<div class="empty-state"><strong>暂无已评分候选人</strong>完成 AI 评分后将自动生成 AI × 运营四象限人才分布图</div>`;
      return;
    }

    const W = 540;
    const H = 290;
    const pad = { top: 20, right: 20, bottom: 38, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const xOf = (ai) => pad.left + (Math.min(50, Math.max(0, ai)) / 50) * plotW;
    const yOf = (ops) => pad.top + plotH - (Math.min(30, Math.max(0, ops)) / 30) * plotH;

    // Reference threshold crosshairs (AI 35/50 = 70%, Ops 21/30 = 70%)
    const cutX = xOf(35);
    const cutY = yOf(21);

    let grid = "";
    for (let v = 0; v <= 50; v += 10) {
      const x = xOf(v);
      grid += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${pad.top + plotH}" stroke="#eef1f6"/>`;
      grid += `<text x="${x}" y="${pad.top + plotH + 16}" text-anchor="middle" font-size="10.5" fill="#9aa3b2">${v}</text>`;
    }
    for (let v = 0; v <= 30; v += 10) {
      const y = yOf(v);
      grid += `<line x1="${pad.left}" y1="${y}" x2="${pad.left + plotW}" y2="${y}" stroke="#eef1f6"/>`;
      grid += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#9aa3b2">${v}</text>`;
    }

    // Highlight top-right golden quadrant
    const quadBg = `<rect x="${cutX}" y="${pad.top}" width="${pad.left + plotW - cutX}" height="${cutY - pad.top}" fill="rgba(14,159,110,0.055)"/>`;
    const crosshairs = `
      <line x1="${cutX}" y1="${pad.top}" x2="${cutX}" y2="${pad.top + plotH}" stroke="#cbd5e1" stroke-dasharray="4 4"/>
      <line x1="${pad.left}" y1="${cutY}" x2="${pad.left + plotW}" y2="${cutY}" stroke="#cbd5e1" stroke-dasharray="4 4"/>
      <text x="${pad.left + plotW - 6}" y="${pad.top + 14}" text-anchor="end" font-size="10.5" font-weight="600" fill="#0e9f6e">双高核心人才</text>
      <text x="${pad.left + 8}" y="${pad.top + 14}" text-anchor="start" font-size="10.5" fill="#9aa3b2">传统运营强手</text>
      <text x="${pad.left + plotW - 6}" y="${pad.top + plotH - 8}" text-anchor="end" font-size="10.5" fill="#9aa3b2">AI 工具极客型</text>
      <text x="${pad.left + 8}" y="${pad.top + plotH - 8}" text-anchor="start" font-size="10.5" fill="#b4bcd0">待观察池</text>
    `;

    const axisTitles = `
      <text x="${pad.left + plotW / 2}" y="${H - 5}" text-anchor="middle" font-size="11" fill="#697386">AI 应用能力得分（0–50，推荐线 35）</text>
      <text x="13" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="11" fill="#697386" transform="rotate(-90 13 ${pad.top + plotH / 2})">运营能力（0–30）</text>
    `;

    const dotColor = (rec) => (rec === "优先约面" ? "#0e9f6e" : rec === "待定" ? "#d97706" : "#64748b");
    const coordCount = new Map();
    const dots = scoredList
      .map((c, idx) => {
        const aiVal = Number(c.ai_points ?? 0);
        const opsVal = Number(c.ops_points ?? 0);
        const coordKey = `${aiVal}:${opsVal}`;
        const dupIdx = coordCount.get(coordKey) || 0;
        coordCount.set(coordKey, dupIdx + 1);
        const angle = dupIdx * 2.1;
        const spread = dupIdx === 0 ? 0 : Math.min(12, 4.5 + dupIdx * 2.2);
        const cx = Math.max(pad.left + 6, Math.min(pad.left + plotW - 6, xOf(aiVal) + Math.cos(angle) * spread));
        const cy = Math.max(pad.top + 6, Math.min(pad.top + plotH - 6, yOf(opsVal) + Math.sin(angle) * spread));
        const th = Number(c.thinking_points ?? 10);
        const r = (5.5 + (Math.min(20, Math.max(0, th)) / 20) * 5.5).toFixed(1);
        const col = dotColor(c.recommendation);
        return `<circle class="da-scatter-dot" data-sidx="${idx}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${col}" fill-opacity="0.78" stroke="#fff" stroke-width="1.8"/>`;
      })
      .join("");

    box.innerHTML = `
      <div class="da-scatter-stage" id="daScatterStage">
        <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="AI能力与运营能力四象限散点图">
          ${quadBg}
          ${grid}
          ${crosshairs}
          ${dots}
          ${axisTitles}
        </svg>
        <div class="chart-tooltip" id="daScatterTip"></div>
      </div>
      <div class="chart-legend" style="margin-top:6px">
        <span class="chart-legend-item"><i class="legend-swatch" style="background:#0e9f6e;border-radius:50%"></i>优先约面</span>
        <span class="chart-legend-item"><i class="legend-swatch" style="background:#d97706;border-radius:50%"></i>待定</span>
        <span class="chart-legend-item"><i class="legend-swatch" style="background:#64748b;border-radius:50%"></i>暂不推进</span>
        <span class="chart-legend-item" style="margin-left:auto;color:var(--color-faint)">点击气泡速览候选人</span>
      </div>
    `;

    const stage = $("daScatterStage");
    const tip = $("daScatterTip");
    stage.querySelectorAll(".da-scatter-dot").forEach((dot) => {
      const c = scoredList[Number(dot.dataset.sidx)];
      if (!c) return;
      dot.addEventListener("mouseenter", () => {
        const boxRect = stage.getBoundingClientRect();
        const dotRect = dot.getBoundingClientRect();
        const left = dotRect.left - boxRect.left + dotRect.width / 2;
        const top = dotRect.top - boxRect.top - 8;
        tip.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px">${esc(c.name)} · 总分 ${c.total}（${esc(c.recommendation || "已评")}）</div>
          <div>AI ${r0(c.ai_points)}/50 · 运营 ${r0(c.ops_points)}/30 · 思考 ${r0(c.thinking_points)}/20</div>
          <div style="color:#cbd5e1">${esc(c.client || "未知 Agent")} · ${esc(TRACK[c.track] || "未指定")}</div>`;
        tip.style.left = `${Math.max(104, Math.min(boxRect.width - 104, left))}px`;
        tip.style.top = `${Math.max(54, top)}px`;
        tip.classList.add("show");
      });
      dot.addEventListener("mouseleave", () => tip.classList.remove("show"));
      dot.addEventListener("click", () => openCandidatePreview(c.id));
    });
  }

  function renderDaEcoTable(list) {
    const box = $("daEcoBox");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="empty-state">暂无 AI 工作台或模型记录</div>`;
      return;
    }

    const byModel = state.daEcoMode === "model";
    const groups = new Map();
    for (const c of list) {
      const key = byModel ? (c.client_model || "未上报模型") : (c.client || "未知 Agent");
      const cur = groups.get(key) || { key, count: 0, sc: 0, total: 0, ai: 0, ops: 0, th: 0, pri: 0, rev: 0, durs: [] };
      cur.count += 1;
      if (c.total != null) {
        cur.sc += 1;
        cur.total += Number(c.total);
        cur.ai += Number(c.ai_points ?? 0);
        cur.ops += Number(c.ops_points ?? 0);
        cur.th += Number(c.thinking_points ?? 0);
        if (c.recommendation === "优先约面") cur.pri += 1;
        if (c.needs_review) cur.rev += 1;
      }
      if (c.duration_minutes != null) cur.durs.push(Number(c.duration_minutes));
      groups.set(key, cur);
    }

    const rows = [...groups.values()].sort((a, b) => b.count - a.count || (b.sc ? b.total / b.sc : -1) - (a.sc ? a.total / a.sc : -1));
    const totalN = list.length || 1;

    box.innerHTML = `
      <div class="da-table-wrap">
        <table class="da-table">
          <thead>
            <tr>
              <th>${byModel ? "底层模型" : "AI 工作台"}</th>
              <th>人数 / 占比</th>
              <th>综合均分</th>
              <th>AI / 运营 / 思考</th>
              <th>优先率</th>
              <th>均耗时</th>
              <th>复核率</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .slice(0, 10)
              .map((r) => {
                const pct = Math.round((r.count / totalN) * 100);
                const avgT = r.sc ? Math.round(r.total / r.sc) : null;
                const avgA = r.sc ? r1(r.ai / r.sc) : "–";
                const avgO = r.sc ? r1(r.ops / r.sc) : "–";
                const avgH = r.sc ? r1(r.th / r.sc) : "–";
                const priRate = r.sc ? Math.round((r.pri / r.sc) * 100) : 0;
                const revRate = r.sc ? Math.round((r.rev / r.sc) * 100) : 0;
                const avgD = r.durs.length ? `${Math.round(r.durs.reduce((x, y) => x + y, 0) / r.durs.length)}m` : "–";
                const nameCell = byModel ? `<span style="font-weight:600">${esc(r.key)}</span>` : renderAgentPill(r.key);
                return `<tr class="${byModel ? "" : "clickable"}" ${byModel ? "" : `data-eco-agent="${esc(r.key)}"`}>
                  <td>${nameCell}</td>
                  <td><b>${r.count}</b> <span style="color:var(--color-faint)">(${pct}%)</span></td>
                  <td>
                    <div class="da-mini-bar">
                      <span class="score-num ${scoreCls(avgT)}" style="font-size:13px">${avgT ?? "–"}</span>
                      <div class="da-mini-track"><div class="da-mini-fill" style="width:${avgT ?? 0}%;background:${scoreColor(avgT)}"></div></div>
                    </div>
                  </td>
                  <td style="color:var(--color-sub)">${avgA} / ${avgO} / ${avgH}</td>
                  <td><span class="tag ${priRate >= 40 ? "tag-good" : ""}">${priRate}%</span></td>
                  <td>${avgD}</td>
                  <td><span class="${revRate >= 40 ? "c-amber" : ""}">${revRate}%</span></td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    if (!byModel) {
      box.querySelectorAll("tr[data-eco-agent]").forEach((tr) => {
        tr.onclick = () => drillToList({ agent: tr.dataset.ecoAgent }, `Agent：${tr.dataset.ecoAgent}`);
      });
    }
  }

  function renderDaChannel(list) {
    const box = $("daChannelBox");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="empty-state">暂无通道统计数据</div>`;
      return;
    }

    const chMeta = [
      { key: "http", label: "HTTP 直连", color: "#0f62fe" },
      { key: "mcp", label: "MCP 协议", color: "#7c5cfc" },
      { key: "paste", label: "页面粘贴", color: "#d97706" },
    ];
    const chRows = chMeta.map((m) => {
      const sub = list.filter((c) => (c.channel || "http") === m.key);
      const sc = sub.filter((c) => c.total != null);
      return { ...m, count: sub.length, avg: avgOf(sc.map((c) => Number(c.total)), 0) };
    });
    const total = list.length || 1;

    // Build SVG Donut
    const R = 56;
    const C = 2 * Math.PI * R;
    let offset = 0;
    const arcs = chRows
      .filter((r) => r.count > 0)
      .map((r) => {
        const len = (r.count / total) * C;
        const svg = `<circle cx="76" cy="76" r="${R}" fill="none" stroke="${r.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 76 76)"/>`;
        offset += len;
        return svg;
      })
      .join("");

    // Resume / Works attachment impact comparison
    const withAssets = list.filter((c) => (c.attachment_count || 0) > 0 || (c.works_count || 0) > 0);
    const withoutAssets = list.filter((c) => (c.attachment_count || 0) === 0 && (c.works_count || 0) === 0);
    const withScored = withAssets.filter((c) => c.total != null);
    const withoutScored = withoutAssets.filter((c) => c.total != null);
    const withAvg = avgOf(withScored.map((c) => Number(c.total)), 0);
    const withoutAvg = avgOf(withoutScored.map((c) => Number(c.total)), 0);
    const withPri = withScored.length ? Math.round((withScored.filter((c) => c.recommendation === "优先约面").length / withScored.length) * 100) : 0;
    const withoutPri = withoutScored.length ? Math.round((withoutScored.filter((c) => c.recommendation === "优先约面").length / withoutScored.length) * 100) : 0;

    box.innerHTML = `
      <div class="da-channel-wrap">
        <div class="da-donut-box">
          <svg width="152" height="152" viewBox="0 0 152 152" role="img" aria-label="提交通道占比环形图">
            <circle cx="76" cy="76" r="${R}" fill="none" stroke="#eef1f6" stroke-width="18"/>
            ${arcs}
            <text x="76" y="72" text-anchor="middle" font-size="20" font-weight="700" fill="#16181d">${list.length}</text>
            <text x="76" y="90" text-anchor="middle" font-size="11" fill="#697386">累计提交</text>
          </svg>
        </div>
        <div class="da-channel-legend">
          ${chRows
            .map((r) => {
              const pct = Math.round((r.count / total) * 100);
              return `<div class="da-channel-item">
                <span class="da-channel-item-left"><i class="legend-swatch" style="background:${r.color}"></i>${r.label}</span>
                <span class="da-channel-item-right">
                  <b>${r.count} 人</b>
                  <span>${pct}%</span>
                  <span>均分 ${r.avg ?? "–"}</span>
                </span>
              </div>`;
            })
            .join("")}
        </div>
      </div>

      <div class="da-impact-grid">
        <div class="da-impact-card">
          <small>附带简历 / 作品集（${withAssets.length} 人）</small>
          <strong style="color:var(--color-brand)">${withAvg != null ? `${withAvg} 分` : "暂无"}</strong>
          <span>高潜优先约面率 ${withPri}%</span>
        </div>
        <div class="da-impact-card">
          <small>仅纯对话提交（${withoutAssets.length} 人）</small>
          <strong>${withoutAvg != null ? `${withoutAvg} 分` : "暂无"}</strong>
          <span>高潜优先约面率 ${withoutPri}%</span>
        </div>
      </div>
    `;
  }

  function renderDaRisks(list) {
    const box = $("daRiskBox");
    if (!box) return;
    const flagMap = new Map();
    const tagMap = new Map();
    for (const c of list) {
      for (const f of c.flags || []) {
        flagMap.set(f, (flagMap.get(f) || 0) + 1);
      }
      for (const t of c.bonus_tags || []) {
        tagMap.set(t, (tagMap.get(t) || 0) + 1);
      }
    }
    const flagRows = [...flagMap.entries()].sort((a, b) => b[1] - a[1]);
    const tagRows = [...tagMap.entries()].sort((a, b) => b[1] - a[1]);
    const total = list.length || 1;
    const maxF = flagRows.length ? flagRows[0][1] : 1;

    const flagsHtml = flagRows.length
      ? `<div class="dist-list">${flagRows
          .slice(0, 6)
          .map(([k, cnt]) => {
            const pct = Math.round((cnt / total) * 100);
            const w = Math.max(10, Math.round((cnt / maxF) * 100));
            const severe = k === "prompt_injection" || k === "possible_ai_written" || k === "inconsistent";
            return `<div class="dist-row clickable" data-risk-drill="1">
              <div class="dist-head">
                <span class="dist-name">${esc(FLAG[k] || k)}</span>
                <span class="dist-meta"><b>${cnt} 次</b><span>${pct}%</span></span>
              </div>
              <div class="dist-track"><div class="dist-fill" style="width:${w}%;background:${severe ? "#dc2626" : "#d97706"}"></div></div>
            </div>`;
          })
          .join("")}</div>`
      : `<div style="padding:14px 12px;border-radius:10px;background:var(--color-wash);color:var(--color-sub);font-size:12px">当前样本暂未触发异常风控标记，整体诚信度良好。</div>`;

    const tagsHtml = tagRows.length
      ? `<div class="da-tag-cloud">${tagRows
          .slice(0, 12)
          .map(([t, cnt]) => `<span class="da-tag-chip">${esc(t)}<em>${cnt}</em></span>`)
          .join("")}</div>`
      : `<div style="padding:12px;border-radius:10px;background:var(--color-wash);color:var(--color-faint);font-size:12px">暂无高分亮点加分标签记录</div>`;

    box.innerHTML = `
      <div class="da-risk-split">
        <div>
          <div class="da-subhead">
            <span>风控与异常信号排行</span>
            <span style="font-size:11px;font-weight:500;color:var(--color-faint)">点击查看需复核候选人</span>
          </div>
          ${flagsHtml}
        </div>
        <div>
          <div class="da-subhead"><span>候选人亮点加分标签</span></div>
          ${tagsHtml}
        </div>
      </div>
    `;

    box.querySelectorAll("[data-risk-drill]").forEach((el) => {
      el.onclick = () => drillToList({ recommendation: "needs_review" }, "需人工复核");
    });
  }

  function renderDaTimeChart(list) {
    const box = $("daTimeBox");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="empty-state">暂无提交时间数据</div>`;
      return;
    }

    if (state.daTimeMode === "duration") {
      const bins = [
        { label: "<10分钟", min: 0, max: 10, items: [] },
        { label: "10–20分", min: 10, max: 20, items: [] },
        { label: "20–35分", min: 20, max: 35, items: [] },
        { label: "35–60分", min: 35, max: 60, items: [] },
        { label: "60分+", min: 60, max: Infinity, items: [] },
      ];
      for (const c of list) {
        if (c.duration_minutes == null) continue;
        const m = Number(c.duration_minutes);
        const b = bins.find((x) => m >= x.min && m < x.max);
        if (b) b.items.push(c);
      }
      const hasDur = bins.some((b) => b.items.length > 0);
      if (!hasDur) {
        box.innerHTML = `<div class="empty-state"><strong>暂无耗时记录</strong>候选人完成含时间节点的初面后将自动统计耗时与得分关系</div>`;
        return;
      }

      const W = 500;
      const H = 215;
      const pad = { top: 20, right: 34, bottom: 30, left: 32 };
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;
      const maxC = Math.max(3, ...bins.map((b) => b.items.length));
      const stepX = plotW / bins.length;
      const barW = Math.min(34, stepX * 0.45);
      const yC = (v) => pad.top + plotH - (v / maxC) * plotH;
      const yS = (v) => pad.top + plotH - (Math.min(100, Math.max(0, v)) / 100) * plotH;

      let grid = "";
      for (let i = 0; i <= 4; i++) {
        const y = pad.top + plotH - (plotH * i) / 4;
        grid += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e9ecf1" stroke-dasharray="${i === 0 ? "" : "3 3"}"/>`;
        grid += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#9aa3b2">${Math.round((maxC * i) / 4)}</text>`;
        grid += `<text x="${W - pad.right + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#b4bcd0">${i * 25}</text>`;
      }

      let bars = "";
      let labels = "";
      let hits = "";
      const pts = [];
      const binMeta = [];
      bins.forEach((b, idx) => {
        const cx = pad.left + stepX * idx + stepX / 2;
        const h = (b.items.length / maxC) * plotH;
        const scored = b.items.filter((c) => c.total != null);
        const avgS = avgOf(scored.map((c) => Number(c.total)), 0);
        const priC = scored.filter((c) => c.recommendation === "优先约面").length;
        binMeta.push({ label: b.label, count: b.items.length, avgS, priC });
        bars += `<rect x="${cx - barW / 2}" y="${pad.top + plotH - Math.max(2, h)}" width="${barW}" height="${Math.max(2, h)}" rx="5" fill="${b.items.length ? "#0f62fe" : "#eef1f6"}" opacity="0.86"/>`;
        if (b.items.length > 0) {
          bars += `<text x="${cx}" y="${pad.top + plotH - h - 5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#0f62fe">${b.items.length}人</text>`;
        }
        if (avgS != null) pts.push({ x: cx, y: yS(avgS), val: avgS });
        labels += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#697386">${b.label}</text>`;
        hits += `<rect class="time-hit" data-tidx="${idx}" x="${pad.left + stepX * idx}" y="${pad.top}" width="${stepX}" height="${plotH}" fill="transparent" style="cursor:pointer"/>`;
      });

      let line = "";
      if (pts.length >= 2) {
        line += `<path d="${pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" fill="none" stroke="#0e9f6e" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      pts.forEach((p) => {
        line += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#fff" stroke="#0e9f6e" stroke-width="2"/>`;
        line += `<text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0e9f6e">${p.val}分</text>`;
      });

      box.innerHTML = `
        <div class="chart-stage" id="daTimeStage">
          <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="初面答题耗时与得分关联图">
            ${grid}
            ${bars}
            ${line}
            ${labels}
            ${hits}
          </svg>
          <div class="chart-tooltip" id="daTimeTip"></div>
        </div>
        <div class="chart-legend">
          <span class="chart-legend-item"><i class="legend-swatch" style="background:#0f62fe"></i>该耗时区间人数</span>
          <span class="chart-legend-item"><i class="legend-line" style="background:#0e9f6e"></i>区间平均综合得分</span>
        </div>
      `;

      const stage = $("daTimeStage");
      const tip = $("daTimeTip");
      stage.querySelectorAll(".time-hit").forEach((rect) => {
        rect.addEventListener("mouseenter", () => {
          const m = binMeta[Number(rect.dataset.tidx)];
          if (!m) return;
          const rBox = rect.getBoundingClientRect();
          const sBox = stage.getBoundingClientRect();
          const left = rBox.left - sBox.left + rBox.width / 2;
          tip.innerHTML = `
            <div style="font-weight:700;margin-bottom:2px">耗时区间：${esc(m.label)}</div>
            <div>候选人数：${m.count} 人 · 优先约面：${m.priC} 人</div>
            <div>区间均分：${m.avgS != null ? `${m.avgS} 分` : "暂无"}</div>`;
          tip.style.left = `${Math.max(82, Math.min(sBox.width - 82, left))}px`;
          tip.style.top = `12px`;
          tip.classList.add("show");
        });
        rect.addEventListener("mouseleave", () => tip.classList.remove("show"));
      });
      return;
    }

    // 24h Submission Hour Distribution (Asia/Shanghai UTC+8)
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, count: 0 }));
    for (const c of list) {
      if (!c.submitted_at) continue;
      const dt = new Date(c.submitted_at);
      // Convert to Beijing hour (UTC+8)
      const bjHour = (dt.getUTCHours() + 8) % 24;
      hours[bjHour].count += 1;
    }
    const maxH = Math.max(2, ...hours.map((x) => x.count));
    const W = 500;
    const H = 215;
    const pad = { top: 20, right: 16, bottom: 30, left: 30 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const stepX = plotW / 24;
    const barW = Math.max(8, stepX * 0.64);

    let grid = "";
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + plotH - (plotH * i) / 4;
      grid += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e9ecf1" stroke-dasharray="${i === 0 ? "" : "3 3"}"/>`;
      grid += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#9aa3b2">${Math.round((maxH * i) / 4)}</text>`;
    }

    let bars = "";
    let labels = "";
    let hits = "";
    const peakCount = Math.max(...hours.map((x) => x.count));
    hours.forEach((item, idx) => {
      const cx = pad.left + stepX * idx + stepX / 2;
      const h = (item.count / maxH) * plotH;
      const isPeak = item.count > 0 && item.count === peakCount;
      bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(pad.top + plotH - Math.max(2, h)).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, h).toFixed(1)}" rx="3" fill="${item.count ? (isPeak ? "#0e9f6e" : "#0f62fe") : "#eef1f6"}"/>`;
      if (idx % 3 === 0 || idx === 23) {
        labels += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#697386">${String(item.h).padStart(2, "0")}h</text>`;
      }
      hits += `<rect class="hour-hit" data-hidx="${idx}" x="${(pad.left + stepX * idx).toFixed(1)}" y="${pad.top}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:pointer"/>`;
    });

    const peakHour = hours.reduce((best, x) => (x.count > best.count ? x : best), hours[0]);
    box.innerHTML = `
      <div class="chart-stage" id="daHourStage">
        <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="24小时投递高峰分布图">
          ${grid}
          ${bars}
          ${labels}
          ${hits}
        </svg>
        <div class="chart-tooltip" id="daHourTip"></div>
      </div>
      <div class="chart-legend">
        <span class="chart-legend-item"><i class="legend-swatch" style="background:#0e9f6e"></i>投递峰值时段：${peakHour.count ? `${String(peakHour.h).padStart(2, "0")}:00–${String((peakHour.h + 1) % 24).padStart(2, "0")}:00（${peakHour.count} 人）` : "暂无"}</span>
        <span class="chart-legend-item" style="margin-left:auto;color:var(--color-faint)">北京时间 (UTC+8)</span>
      </div>
    `;

    const stage = $("daHourStage");
    const tip = $("daHourTip");
    stage.querySelectorAll(".hour-hit").forEach((rect) => {
      rect.addEventListener("mouseenter", () => {
        const item = hours[Number(rect.dataset.hidx)];
        if (!item) return;
        const rBox = rect.getBoundingClientRect();
        const sBox = stage.getBoundingClientRect();
        const left = rBox.left - sBox.left + rBox.width / 2;
        const hh = String(item.h).padStart(2, "0");
        const nextHh = String((item.h + 1) % 24).padStart(2, "0");
        tip.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px">${hh}:00 – ${nextHh}:00（北京时间）</div>
          <div>提交人数：${item.count} 人</div>`;
        tip.style.left = `${Math.max(82, Math.min(sBox.width - 82, left))}px`;
        tip.style.top = `12px`;
        tip.classList.add("show");
      });
      rect.addEventListener("mouseleave", () => tip.classList.remove("show"));
    });
  }

  // ==================== 列表页：候选人表格 ====================

  function hasActiveFilters() {
    return (
      state.status !== "all" ||
      state.agent !== "all" ||
      state.track !== "all" ||
      state.recommendation !== "all" ||
      Boolean(state.q.trim())
    );
  }

  function renderList() {
    const items = state.items;
    const tbody = $("candRows");
    const wasSkeleton = tbody.classList.contains("is-skeleton");
    tbody.classList.remove("is-skeleton", "is-refetching");
    $("listCount").textContent = items.length;
    $("resetFiltersBtn").classList.toggle("hide", !hasActiveFilters());

    // sync status tab highlight
    document.querySelectorAll("#statusTabs .status-tab").forEach((btn) => {
      btn.classList.toggle("on", btn.dataset.status === state.status);
    });

    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><strong>暂无符合条件的候选人</strong>可尝试切换筛选条件、清除关键词，或点击右上角「上传简历」入库</div></td></tr>`;
      $("tableFootText").textContent = "共 0 位候选人";
      return;
    }

    $("candRows").innerHTML = items
      .map((c) => {
        const initial = (c.name || "?").trim().slice(0, 1);
        const warn = (c.flags || []).some((f) => f !== "paste");
        const hasSub = c.has_submission !== undefined ? Boolean(c.has_submission) : true;
        const isScoring = hasSub && scoring(c.session_status);
        const scoreBlock = !hasSub
          ? `<span class="tag">${c.session_status === "started" ? "面试中" : "待初面"}</span>`
          : c.total != null
            ? `<div class="score-cell score-cell-stack">
                 <span class="score-num ${scoreCls(c.total)}">${c.total}</span>
                 <span class="tag ${recTagCls(c.recommendation)}">${esc(c.recommendation || "已评")}</span>
               </div>`
            : isScoring
              ? `<span class="tag tag-blue">评分中…</span>`
              : `<span class="tag tag-red">评分失败</span>`;

        const aiPct = c.ai_points != null ? Math.min(100, Math.round((Number(c.ai_points) / 50) * 100)) : 0;
        const opsPct = c.ops_points != null ? Math.min(100, Math.round((Number(c.ops_points) / 30) * 100)) : 0;
        const thPct = c.thinking_points != null ? Math.min(100, Math.round((Number(c.thinking_points) / 20) * 100)) : 0;

        const triHtml = !hasSub
          ? `<span class="faint">待初面</span>`
          : c.total != null
            ? `<div class="tri-bars">
                 <div class="tri-row"><span>AI</span><div class="tri-track"><div class="tri-fill ai" style="width:${aiPct}%"></div></div><span>${r0(c.ai_points)}</span></div>
                 <div class="tri-row"><span>运营</span><div class="tri-track"><div class="tri-fill ops" style="width:${opsPct}%"></div></div><span>${r0(c.ops_points)}</span></div>
                 <div class="tri-row"><span>思考</span><div class="tri-track"><div class="tri-fill th" style="width:${thPct}%"></div></div><span>${r0(c.thinking_points)}</span></div>
               </div>`
            : `<span class="faint">等待评分</span>`;

        const chLabel = CHANNEL[c.channel] || c.channel || "";
        const modelRaw = c.client_model ? `${c.client_model} · ${chLabel}` : `${chLabel}通道`;
        const stKey = c.review_status || "new";

        const agentBlock = hasSub
          ? `<div class="agent-cell">
               ${renderAgentPill(c.client)}
               <div class="agent-sub" title="${esc(modelRaw)}">${esc(modelRaw)}</div>
             </div>`
          : `<div class="agent-cell">
               ${renderInterviewStageBadge(c)}
               <div class="agent-sub">${c.source === "resume_upload" ? "简历入库" : "待开始"}</div>
             </div>`;

        const progressCell = hasSub
          ? `<span class="tag ${STATUS_TAG[stKey] || ""}">${esc(STATUS[stKey] || stKey)}</span>`
          : renderInterviewStageBadge(c);

        const timeMain = hasSub ? fmt(c.submitted_at) : fmt(c.issued_at);
        const durShort = hasSub
          ? c.duration_minutes != null
            ? `${c.duration_minutes}分`
            : ""
          : c.session_status === "pending_claim"
            ? "已建档"
            : c.claimed_at
              ? "已领码"
              : "";
        const timeTitle = hasSub
          ? `${timeMain}${c.duration_minutes != null ? ` · 用时 ${c.duration_minutes} 分钟` : ""}`
          : `${timeMain}${c.claimed_at ? ` · 领码 ${fmt(c.claimed_at)}` : ""}`;

        const atts = Array.isArray(c.attachments) ? c.attachments : [];
        const firstAtt = atts[0] || null;
        const attCount = atts.length || Number(c.attachment_count || 0);
        const attTitle = firstAtt
          ? attCount > 1
            ? `点击预览：${firstAtt.filename}（共 ${attCount} 份：${atts.map((a) => a.filename).join("、")}）`
            : `点击预览简历：${firstAtt.filename}`
          : "";
        const attBlock = firstAtt
          ? `<div class="att-cell">
               <div class="att-row-wrap">
                 <button type="button" class="att-row-btn" data-row-att-cand="${c.id}" data-row-att-id="${firstAtt.id}" data-row-att-name="${esc(firstAtt.filename)}" data-row-att-mime="${esc(firstAtt.mime_type || "")}" title="${esc(attTitle)}">
                   <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                   <span class="att-row-name">${esc(firstAtt.filename)}</span>
                   ${attCount > 1 ? `<span class="att-row-more">+${attCount - 1}</span>` : ""}
                 </button>
                 <button type="button" class="att-append-btn" data-upload-cand="${c.id}" title="继续上传简历或作品附件" aria-label="继续上传简历附件">+</button>
               </div>
               ${c.works_count > 0 ? `<div class="att-sub-meta">作品 ${c.works_count}</div>` : ""}
             </div>`
          : `<div class="att-cell">
               <button type="button" class="att-upload-btn" data-upload-cand="${c.id}" title="点击一键上传候选人简历附件">
                 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                 <span>一键上传</span>
               </button>
               ${c.works_count > 0 ? `<div class="att-sub-meta">作品 ${c.works_count}</div>` : ""}
             </div>`;

        return `<tr data-id="${c.id}" class="cand-row-clickable" tabindex="0">
          <td>
            <div class="who-cell">
              <div class="cand-avatar">${esc(initial)}${hasSub && stKey === "new" ? `<i class="unread-dot" title="新提交待处理"></i>` : ""}</div>
              <div class="who-info">
                <div class="who-name">
                  <span class="who-name-text" title="${esc(c.name)}">${esc(c.name)}</span>
                  ${c.needs_review || warn ? `<span class="tag tag-warn" title="${esc((c.flags || []).map((f) => FLAG[f] || f).join("、"))}">复核</span>` : ""}
                </div>
                <div class="who-sub" title="${esc(c.code || "#" + c.id)}${c.job_title ? ` · ${esc(c.job_title)}` : ""}">${esc(c.code || "#" + c.id)}${state.jobs.length > 1 && c.job_title ? ` · <span style="color:var(--color-brand)">${esc(c.job_title)}</span>` : ""}</div>
              </div>
            </div>
          </td>
          <td>
            <div class="edu-years-cell">
              ${renderEduPill(c.education)}
              ${renderWorkYearsPill(c.work_years)}
            </div>
          </td>
          <td>${agentBlock}</td>
          <td>${scoreBlock}</td>
          <td>${triHtml}</td>
          <td class="track-cell">
            <div class="track-main">${hasSub ? esc(TRACK[c.track] || "未指定") : "<span class='faint'>–</span>"}</div>
            ${(c.bonus_tags || []).length ? `<div class="track-bonus">${c.bonus_tags.map((b) => `<span class="tag tag-blue">${esc(b)}</span>`).join("")}</div>` : ""}
          </td>
          <td>${attBlock}</td>
          <td>
            <div class="progress-time-cell" title="${esc(timeTitle)}">
              ${progressCell}
              <div class="time-sub">${timeMain}${durShort ? ` · ${durShort}` : ""}</div>
            </div>
          </td>
          <td>
            <div class="row-actions">
              <button class="btn btn-sm btn-soft" type="button" data-preview-cand="${c.id}">预览</button>
              <button class="btn btn-sm" type="button" data-open-detail="${c.id}">详情</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");

    if (wasSkeleton) {
      tbody.classList.add("is-fresh");
      setTimeout(() => tbody.classList.remove("is-fresh"), 220);
    }

    $("tableFootText").textContent = `当前显示 ${items.length} 位候选人`;

    document.querySelectorAll("#candRows tr[data-id]").forEach((tr) => {
      const id = Number(tr.dataset.id);
      tr.addEventListener("click", (e) => {
        if (window.getSelection?.()?.toString()) return;
        if (e.target.closest("[data-preview-cand], [data-row-att-id], [data-upload-cand], [data-open-detail], [data-copy-phone], a, button, input, select")) return;
        if (e.metaKey || e.ctrlKey) {
          window.open(`/admin#c=${id}`, "_blank", "noopener");
          return;
        }
        goDetail(id);
      });
      tr.addEventListener("keydown", (e) => {
        if (e.target !== tr) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          goDetail(id);
        }
      });
    });

    document.querySelectorAll("#candRows [data-preview-cand]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openCandidatePreview(Number(btn.dataset.previewCand));
      };
    });
    document.querySelectorAll("#candRows [data-open-detail]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        goDetail(Number(btn.dataset.openDetail));
      };
    });
    document.querySelectorAll("#candRows [data-row-att-id]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openPreviewModal(btn.dataset.rowAttCand, btn.dataset.rowAttId, btn.dataset.rowAttName, btn.dataset.rowAttMime);
      };
    });
    document.querySelectorAll("#candRows [data-upload-cand]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openResumeUploadModal(Number(btn.dataset.uploadCand));
      };
    });
  }

  // ==================== 候选人详情页 ====================

  function buildRadarSvg(dimensions, dimAvgs) {
    const dims = dimensions || [];
    if (!dims.length) return `<div class="empty-state">评分完成后展示维度雷达图</div>`;

    const W = 390;
    const H = 310;
    const cx = W / 2;
    const cy = H / 2 + 4;
    const R = 104;
    const n = dims.length;

    const pt = (idx, ratio) => {
      const ang = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
      return [cx + Math.cos(ang) * R * ratio, cy + Math.sin(ang) * R * ratio];
    };

    // Web rings (1..5)
    let web = "";
    [0.2, 0.4, 0.6, 0.8, 1].forEach((r) => {
      const pts = dims.map((_, i) => pt(i, r).map((v) => v.toFixed(1)).join(",")).join(" ");
      web += `<polygon points="${pts}" fill="none" stroke="#e5e9f0" stroke-width="1"/>`;
    });
    // Axis lines + labels
    let axes = "";
    dims.forEach((d, i) => {
      const [x, y] = pt(i, 1);
      axes += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e9ecf1" stroke-width="1"/>`;
      const [lx, ly] = pt(i, 1.24);
      const anchor = Math.abs(lx - cx) < 12 ? "middle" : lx > cx ? "start" : "end";
      const shortLabel = (d.label || d.key).slice(0, 6);
      axes += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" font-size="11" fill="#3d4657" font-weight="500">${esc(shortLabel)}</text>`;
    });

    // Pool average polygon
    const hasBench = dimAvgs && Object.keys(dimAvgs).length > 0;
    let benchSvg = "";
    if (hasBench) {
      const bPts = dims
        .map((d, i) => {
          const avg = Number(dimAvgs[d.key] ?? 0);
          return pt(i, Math.min(1, avg / 5)).map((v) => v.toFixed(1)).join(",");
        })
        .join(" ");
      benchSvg = `<polygon points="${bPts}" fill="rgba(154,163,178,0.12)" stroke="#9aa3b2" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    }

    // Candidate polygon + nodes
    const cPts = dims.map((d, i) => pt(i, Math.min(1, Number(d.score || 0) / 5)));
    const polyStr = cPts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
    const dots = cPts
      .map((p, i) => {
        const d = dims[i];
        const avg = dimAvgs?.[d.key];
        const title = `${d.label}：${d.score}/5 分${avg != null ? `（整体均分 ${avg}）` : ""}`;
        return `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="#0f62fe" stroke="#fff" stroke-width="1.8"><title>${esc(title)}</title></circle>`;
      })
      .join("");

    return `
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" style="max-width:400px" role="img" aria-label="11 项核心维度能力雷达图">
        ${web}
        ${axes}
        ${benchSvg}
        <polygon points="${polyStr}" fill="rgba(15,98,254,0.16)" stroke="#0f62fe" stroke-width="2" stroke-linejoin="round"/>
        ${dots}
      </svg>
      <div class="chart-legend" style="justify-content:center">
        <span class="chart-legend-item"><i class="legend-swatch" style="background:#0f62fe"></i>当前候选人得分 (1–5)</span>
        ${hasBench ? `<span class="chart-legend-item"><i class="legend-line" style="background:#9aa3b2"></i>候选人池均分</span>` : ""}
      </div>
    `;
  }

  function buildPacingSvg(qa, briefVersion) {
    const items = (qa || []).map((q) => {
      const secs =
        q.asked_at && q.answered_at ? Math.max(0, Math.round((Date.parse(q.answered_at) - Date.parse(q.asked_at)) / 1000)) : null;
      return { slot: q.slot, secs, mode: q.input_mode || "unknown", skipped: q.status === "skipped" };
    });
    const valid = items.filter((i) => i.secs != null);
    if (!valid.length) {
      return `<div class="faint" style="font-size:12px">本次提交未携带逐题时间戳，暂无法绘制答题节奏图。</div>`;
    }
    const maxS = Math.max(60, ...valid.map((i) => i.secs));
    const W = 440;
    const H = 104;
    const pad = { top: 14, right: 8, bottom: 22, left: 8 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const step = plotW / items.length;
    const bw = Math.min(24, step * 0.56);

    const bars = items
      .map((it, idx) => {
        const cx = pad.left + idx * step + step / 2;
        const h = it.secs != null ? Math.max(4, (it.secs / maxS) * plotH) : 3;
        const fill = it.skipped ? "#f04452" : it.mode === "voice" ? "#0e9f6e" : "#0f62fe";
        const lbl = it.secs != null ? `${it.secs}s` : "–";
        return `
          <rect x="${(cx - bw / 2).toFixed(1)}" y="${(pad.top + plotH - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}" opacity="${it.secs != null ? "0.88" : "0.25"}">
            <title>${esc(it.slot)} ${esc(slotLabel(it.slot, briefVersion))} · ${lbl}</title>
          </rect>
          <text x="${cx.toFixed(1)}" y="${(pad.top + plotH - h - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#697386">${lbl}</text>
          <text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#697386">${esc(it.slot)}</text>`;
      })
      .join("");

    return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Q1 到 Q10 答题耗时分布">${bars}</svg>`;
  }

  function buildProgressSteps(c) {
    const st = c.review_status || "new";
    const hasSub = c.has_submission !== undefined ? Boolean(c.has_submission) : true;
    const scored = c.total != null;
    const scoreFailed = c.session_status === "score_failed";

    const s1 = !hasSub && c.session_status === "pending_claim"
      ? { label: "简历已建档", cls: "active", time: fmt(c.issued_at) || "等待候选人领码", idx: "1" }
      : { label: c.source === "resume_upload" ? "简历入库/已领码" : "领取面试码", cls: "done", time: fmt(c.claimed_at || c.issued_at) || "已完成", idx: "✓" };
    const s2 = !hasSub
      ? c.session_status === "started"
        ? { label: "AI 初面进行中", cls: "active", time: fmt(c.started_at) || "进行中", idx: "2" }
        : { label: "等待 AI 初面", cls: "", time: "尚未开始", idx: "2" }
      : {
          label: "完成 AI 初面",
          cls: "done",
          time: c.started_at ? fmt(c.started_at) : "已提交",
          idx: "✓",
        };
    const s3 = !hasSub
      ? { label: "AI 评分", cls: "", time: "提交后自动评分", idx: "3" }
      : scored
        ? { label: "AI 评分完成", cls: "done", time: `${c.total} 分 · ${fmt(c.scored_at)}`, idx: "✓" }
        : scoreFailed
          ? { label: "评分失败", cls: "reject", time: "可点击重新评分", idx: "!" }
          : { label: "AI 评分中", cls: "active", time: "自动刷新中…", idx: "3" };

    let s4 = { label: "负责人评估", cls: hasSub ? "active" : "", time: hasSub ? "待处理" : "未开始", idx: "4" };
    if (st === "invite") s4 = { label: "已安排约面", cls: "done", time: c.reviewer ? `${c.reviewer} · ${fmt(c.review_updated_at)}` : fmt(c.review_updated_at), idx: "✓" };
    else if (st === "hold") s4 = { label: "评估待定", cls: "warn", time: c.reviewer ? `${c.reviewer} · ${fmt(c.review_updated_at)}` : "待进一步确认", idx: "…" };
    else if (st === "reject") s4 = { label: "暂不推进", cls: "reject", time: c.reviewer ? `${c.reviewer} · ${fmt(c.review_updated_at)}` : "已终止", idx: "×" };
    else if (st === "hired") s4 = { label: "面试通过", cls: "done", time: fmt(c.review_updated_at) || "已完成", idx: "✓" };

    let s5 = { label: "录用决策", cls: "", time: "未开始", idx: "5" };
    if (st === "hired") s5 = { label: "已确认录用", cls: "done", time: c.reviewer ? `${c.reviewer} · ${fmt(c.review_updated_at)}` : "已录用", idx: "✓" };
    else if (st === "invite") s5 = { label: "等待面评结果", cls: "active", time: "推进中", idx: "5" };
    else if (st === "reject") s5 = { label: "流程已结束", cls: "reject", time: "暂不推进", idx: "×" };

    return [s1, s2, s3, s4, s5]
      .map(
        (n) => `<div class="step-node ${n.cls}">
          <div class="step-top"><span class="step-idx">${n.idx}</span><span class="step-label">${n.label}</span></div>
          <div class="step-time">${esc(n.time)}</div>
        </div>`,
      )
      .join("");
  }

  function renderDetail() {
    const c = state.current;
    if (!c) return;
    const hasSub = c.has_submission !== undefined ? Boolean(c.has_submission) : true;
    if (!hasSub && state.detailTab === "score") {
      state.detailTab = "resume";
    }
    const sub = c.submission || { context: {}, qa: [], supplements: {}, client: {} };
    const out = c.llm_output || {};
    const sig = c.signals || {};
    const bench = c.benchmark || { dim_avgs: {} };
    const attachments = c.attachments || [];
    const works = sub.supplements?.works || [];
    const scored = c.total != null;
    const stKey = c.review_status || "new";

    // Prev / Next in current list
    const idx = state.items.findIndex((x) => x.id === c.id);
    const prevItem = idx > 0 ? state.items[idx - 1] : null;
    const nextItem = idx >= 0 && idx < state.items.length - 1 ? state.items[idx + 1] : null;

    // Score ring SVG
    const radius = 30;
    const circ = 2 * Math.PI * radius;
    const pct = scored ? Math.min(100, Math.max(0, c.total)) / 100 : 0;
    const offset = circ * (1 - pct);
    const ringColor = scoreColor(c.total);

    const agentName = sub.client?.product || c.client_product || "未知 Agent";
    const agentModel = sub.client?.model || c.client_model || "";
    const chName = CHANNEL[c.channel] || c.channel || "";
    const trackKey = out.ops_track_confirmed || sub.ops_track;

    const flagsHtml = (c.flags || [])
      .map((f) => `<span class="tag ${f === "paste" || f === "track_changed" ? "" : "tag-warn"}">${esc(FLAG[f] || f)}</span>`)
      .join("");

    // Module gauges
    const moduleGaugesHtml = scored
      ? MODULES.map((m) => {
          const val = Number(c[m.field] ?? 0);
          const avg = bench[m.bench] != null ? Number(bench[m.bench]) : null;
          const pctW = Math.min(100, Math.round((val / m.max) * 100));
          const avgW = avg != null ? Math.min(100, Math.round((avg / m.max) * 100)) : null;
          const title = m.key === "ops" ? `${m.label}（${TRACK[trackKey] || "运营"}）` : m.label;
          return `<div class="gauge-card">
            <div class="gauge-head">
              <strong>${esc(title)}</strong>
              <span class="gauge-nums"><b style="color:${m.color}">${r1(val)}</b><span>/ ${m.max}${avg != null ? ` · 均分 ${r1(avg)}` : ""}</span></span>
            </div>
            <div class="gauge-track">
              <div class="gauge-fill" style="width:${pctW}%;background:${m.color}"></div>
              ${avgW != null ? `<div class="gauge-bench" style="left:${avgW}%" title="候选人池均分 ${r1(avg)}"></div>` : ""}
            </div>
          </div>`;
        }).join("")
      : `<div class="empty-state">评分完成后展示三大模块得分对比</div>`;

    // 11-dimension bar chart
    const dimBarsHtml = scored
      ? `<div class="dim-bars-grid">${(c.dimensions || [])
          .map((d) => {
            const mod = MODULES.find((m) => m.key === d.module) || MODULES[0];
            const w = Math.min(100, Math.round((Number(d.score || 0) / 5) * 100));
            const avg = bench.dim_avgs?.[d.key];
            const avgW = avg != null ? Math.min(100, Math.round((Number(avg) / 5) * 100)) : null;
            return `<div class="dim-chart-item" data-jump-dim="${esc(d.key)}" title="点击展开该维度原话证据与评语">
              <div class="dim-chart-top">
                <span class="dim-chart-label"><i class="dim-mod-dot" style="background:${mod.color}"></i>${esc(d.label)} <span class="faint">${d.weight}%</span></span>
                <span class="dim-chart-val">${d.score} / 5 ${avg != null ? `<small>均 ${avg}</small>` : ""}</span>
              </div>
              <div class="dim-chart-track">
                <div class="dim-chart-fill" style="width:${w}%;background:${mod.color}"></div>
                ${avgW != null ? `<div class="dim-chart-avg" style="left:${avgW}%" title="整体均分 ${avg}"></div>` : ""}
              </div>
            </div>`;
          })
          .join("")}</div>`
      : `<div class="empty-state">等待评分完成…</div>`;

    // Tab 1: Score Pane
    const listUl = (arr) =>
      arr && arr.length ? `<ul class="insight-list">${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<div class="faint">暂无</div>`;

    const scorePaneHtml = scored
      ? `<div class="score-split">
          <div>
            ${MODULES.map((m) => {
              const dims = (c.dimensions || []).filter((d) => d.module === m.key);
              const mTitle = m.key === "ops" ? `${m.label} · ${TRACK[trackKey] || ""}` : m.label;
              return `<div class="module-block">
                <div class="module-head">
                  <h4><i class="dim-mod-dot" style="background:${m.color}"></i>${esc(mTitle)}</h4>
                  <span style="color:${m.color}">${r1(c[m.field])} / ${m.max}</span>
                </div>
                ${dims
                  .map((d) => {
                    const isOpen = state.openDims.has(d.key);
                    const avg = bench.dim_avgs?.[d.key];
                    return `<div class="dim-item ${isOpen ? "open" : ""}" id="dim-${esc(d.key)}">
                      <button type="button" class="dim-trigger" data-dim="${esc(d.key)}">
                        <span class="dim-title">${esc(d.label)}<small>权重 ${d.weight}%${avg != null ? ` · 均分 ${avg}` : ""}</small></span>
                        <span class="seg-bar">${[1, 2, 3, 4, 5].map((n) => `<i class="${n <= d.score ? m.fillCls : ""}"></i>`).join("")}</span>
                        <span class="dim-pts">${d.score} / 5 分</span>
                        <svg class="ic dim-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m6 9 6 6 6-6"/></svg>
                      </button>
                      <div class="dim-body">
                        <div class="dim-evidence-box">
                          ${(d.evidence || []).map((e) => `<div class="quote-line">${esc(e)}</div>`).join("")}
                          <div class="dim-reason">${esc(d.reason || "暂无评语")}</div>
                        </div>
                      </div>
                    </div>`;
                  })
                  .join("")}
              </div>`;
            }).join("")}
          </div>
          <div>
            <div class="insight-card">
              <h4>加分项 <span class="tag tag-blue">+${c.bonus ?? 0} 分</span></h4>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
                ${(sig.bonus_tags || []).length ? sig.bonus_tags.map((b) => `<span class="tag tag-blue">${esc(b)}</span>`).join("") : `<span class="faint">无加分标签</span>`}
              </div>
              ${out.bonus?.note ? `<div class="muted" style="font-size:12.5px;line-height:1.6">${esc(out.bonus.note)}</div>` : ""}
            </div>
            <div class="insight-card"><h4>核心亮点</h4>${listUl(out.highlights)}</div>
            <div class="insight-card"><h4>风险与疑点</h4>${listUl(out.concerns)}</div>
            <div class="insight-card"><h4>约面建议追问清单</h4>${listUl(out.live_interview_questions)}</div>
          </div>
        </div>`
      : !hasSub
        ? `<div class="empty-state"><strong>尚未完成 AI 初面</strong>候选人凭姓名与手机号领取面试码并提交后，系统将自动完成 11 维度 AI 评分</div>`
        : c.session_status === "score_failed"
          ? `<div class="empty-state"><strong>AI 评分失败</strong>请点击右上角“重新评分”重试</div>${c.last_error ? `<div class="err-banner">${esc(c.last_error)}</div>` : ""}`
          : `<div class="empty-state"><strong>正在进行 AI 评分</strong>评分完成后页面将自动刷新</div>${c.last_error ? `<div class="err-banner">上次错误：${esc(c.last_error)}</div>` : ""}`;

    // Tab 2: QA Pane
    const qaAll = sub.qa || [];
    const qaFiltered = qaAll.filter((q) => {
      if (state.qaFilter === "follow_up") return (q.follow_ups || []).length > 0;
      if (state.qaFilter === "voice") return q.input_mode === "voice";
      if (state.qaFilter === "text") return q.input_mode === "text";
      if (state.qaFilter === "skipped") return q.status === "skipped";
      return true;
    });
    const qaPaneHtml = `
      <div class="ctx-card">
        <div class="ctx-head">
          <span>候选人背景摘要</span>
          <span class="tag ${sub.context?.source === "memory" ? "tag-blue" : ""}">${sub.context?.source === "memory" ? "参考了 AI 工作台记忆" : "候选人自述"}</span>
        </div>
        <div class="ctx-body">${esc(sub.context?.summary) || "<span class='faint'>无背景摘要</span>"}</div>
      </div>
      <div class="qa-toolbar">
        <div class="seg-pills" id="qaFilterPills">
          <button type="button" data-qf="all" class="${state.qaFilter === "all" ? "on" : ""}">全部 (${qaAll.length})</button>
          <button type="button" data-qf="follow_up" class="${state.qaFilter === "follow_up" ? "on" : ""}">有追问 (${qaAll.filter((q) => (q.follow_ups || []).length > 0).length})</button>
          <button type="button" data-qf="voice" class="${state.qaFilter === "voice" ? "on" : ""}">语音 (${qaAll.filter((q) => q.input_mode === "voice").length})</button>
          <button type="button" data-qf="text" class="${state.qaFilter === "text" ? "on" : ""}">文字 (${qaAll.filter((q) => q.input_mode === "text").length})</button>
          <button type="button" data-qf="skipped" class="${state.qaFilter === "skipped" ? "on" : ""}">跳过 (${qaAll.filter((q) => q.status === "skipped").length})</button>
        </div>
        <span class="faint">回答工作台：${esc(agentName)}${agentModel ? ` / ${esc(agentModel)}` : ""}</span>
      </div>
      <div class="qa-list">
        ${
          qaFiltered.length
            ? qaFiltered
                .map((q) => {
                  const secs =
                    q.asked_at && q.answered_at ? Math.round((Date.parse(q.answered_at) - Date.parse(q.asked_at)) / 1000) : null;
                  const modeLabel = { voice: "语音", text: "文字" }[q.input_mode] || "";
                  return `<article class="qa-card">
                    <div class="qa-meta">
                      <span class="tag tag-blue">${esc(q.slot)}</span>
                      <strong>${esc(slotLabel(q.slot, sub.brief_version || c.brief_version))}</strong>
                      ${modeLabel ? `<span class="tag">${modeLabel}</span>` : ""}
                      ${secs != null && secs >= 0 ? `<span class="tabular">耗时 ${secs >= 60 ? `${Math.floor(secs / 60)}分${secs % 60}秒` : `${secs}秒`}</span>` : ""}
                    </div>
                    <div class="qa-q">${esc(q.question)}</div>
                    <div class="qa-a">${q.status === "skipped" ? "<span class='faint'>（候选人跳过此题）</span>" : esc(q.answer)}</div>
                    ${(q.follow_ups || [])
                      .map(
                        (f) => `<div class="qa-fu"><div class="qa-q" style="font-size:12.5px">追问：${esc(f.question)}</div><div class="qa-a">${esc(f.answer)}</div></div>`,
                      )
                      .join("")}
                  </article>`;
                })
                .join("")
            : `<div class="empty-state">当前筛选条件下没有问答记录</div>`
        }
      </div>`;

    // Tab 3: Resume Attachments & Works
    const previewableMimes = new Set([
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
      "text/plain",
      "text/markdown",
      "text/plain; charset=utf-8",
      "text/markdown; charset=utf-8",
    ]);
    const attExtTag = (fn) => {
      const m = /\.([a-z0-9]+)$/i.exec(fn || "");
      const ext = (m ? m[1] : "FILE").toUpperCase();
      const cls = ext === "PDF" ? "pdf" : ["PNG", "JPG", "JPEG", "WEBP"].includes(ext) ? "img" : "doc";
      return { ext, cls };
    };
    const sup = sub.supplements || {};
    const resumePaneHtml = `
      <div class="resume-grid">
        <div>
          <div class="upload-zone" id="uploadZone">
            <svg class="ic" style="width:28px;height:28px;color:var(--color-brand)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <div class="upload-zone-title">上传候选人简历附件</div>
            <div class="upload-zone-sub">拖拽文件到此处，或点击下方按钮选择 · 支持 PDF / DOC / DOCX / Markdown / 图片（最大 10 MB）</div>
            <label class="btn btn-primary btn-sm" for="resumeFileInput">选择简历文件</label>
            <input class="ui-sr-file" id="resumeFileInput" type="file" accept=".pdf,.doc,.docx,.md,.txt,.png,.jpg,.jpeg,.webp" aria-label="上传简历附件">
            <div class="upload-status" id="uploadStatus"></div>
          </div>

          <div class="att-list" id="attList">
            ${
              attachments.length
                ? attachments
                    .map((a) => {
                      const info = attExtTag(a.filename);
                      const canPreview = previewableMimes.has(a.mime_type);
                      const dlUrl = `/api/admin/candidates/${c.id}/attachments/${a.id}`;
                      return `<div class="att-item">
                        <div class="att-icon ${info.cls}">${esc(info.ext)}</div>
                        <div class="att-info">
                          <div class="att-name" title="${esc(a.filename)}">${esc(a.filename)}</div>
                          <div class="att-meta">${fmtBytes(a.size_bytes)} · ${esc(a.uploaded_by)} 上传于 ${fmtFull(a.created_at)}</div>
                        </div>
                        <div class="att-actions">
                          ${canPreview ? `<button class="btn btn-sm btn-soft" type="button" data-preview-id="${a.id}" data-preview-name="${esc(a.filename)}" data-preview-mime="${esc(a.mime_type)}">预览</button>` : ""}
                          <a class="btn btn-sm" href="${dlUrl}" download="${esc(a.filename)}">下载</a>
                          <button class="btn btn-sm btn-danger" type="button" data-del-att="${a.id}" data-del-name="${esc(a.filename)}">删除</button>
                        </div>
                      </div>`;
                    })
                    .join("")
                : `<div class="empty-state" style="padding:28px 16px;border:1px solid var(--color-line);border-radius:12px"><strong>暂未上传简历附件</strong>可上传候选人 PDF/Word 简历或作品集截图归档</div>`
            }
          </div>
        </div>

        <div>
          <div class="insight-card">
            <h4>候选人提交作品链接 <span class="ph-count">${works.length}</span></h4>
            ${
              works.length
                ? works
                    .map(
                      (w) => `<a class="work-card" href="${esc(safeUrl(w.url))}" target="_blank" rel="noopener noreferrer">
                        <strong>${esc(w.note || "作品链接")}</strong>
                        <span>${esc(w.url)} ↗</span>
                      </a>`,
                    )
                    .join("")
                : `<div class="faint">候选人未附加外部作品链接</div>`
            }
          </div>

          <div class="insight-card">
            <h4>GEO / SEO / 自动化经历</h4>
            <div class="muted" style="line-height:1.65">${esc(sup.geo_seo_automation) || "<span class='faint'>候选人未填写</span>"}</div>
          </div>

          ${
            sup.message
              ? `<div class="insight-card"><h4>候选人补充留言</h4><div class="muted" style="line-height:1.65">${esc(sup.message)}</div></div>`
              : ""
          }
          ${
            sup.questions_for_host
              ? `<div class="insight-card"><h4>候选人想问的问题</h4><div class="muted" style="line-height:1.65">${esc(sup.questions_for_host)}</div></div>`
              : ""
          }
        </div>
      </div>`;

    // Tab 4: Progress Timeline & Integrity Signals
    const sysEvents = [
      c.source === "resume_upload" && c.issued_at
        ? { title: "简历上传建档", actor: "招聘后台", at: c.issued_at, detail: `预分配面试码 ${c.code}`, sys: true }
        : c.issued_at && { title: "领取面试码", actor: c.name, at: c.issued_at, detail: `面试码 ${c.code}`, sys: true },
      c.source === "resume_upload" && c.claimed_at && { title: "候选人验证并领取面试码", actor: c.name, at: c.claimed_at, detail: `面试码 ${c.code}`, sys: true },
      c.started_at && { title: "开始 AI 初面", actor: agentName, at: c.started_at, detail: agentModel ? `模型 ${agentModel}` : "已调用开始接口", sys: true },
      c.submitted_at && { title: "提交完整面试记录", actor: c.name, at: c.submitted_at, detail: `通过 ${chName} 通道提交`, sys: true },
      c.scored_at && { title: "完成 AI 自动评分", actor: c.model || "评分引擎", at: c.scored_at, detail: `总分 ${c.total} 分 · ${c.recommendation}`, sys: true },
    ].filter(Boolean);

    const auditEvents = (c.timeline || []).map((ev) => {
      let detailText = "";
      const d = ev.detail || {};
      if (ev.action === "review_status" && d.status) detailText = `状态变更为「${STATUS[d.status] || d.status}」${d.notes ? ` · 备注：${d.notes}` : ""}`;
      else if (ev.action === "review_notes" && d.notes != null) detailText = d.notes || "清空备注";
      else if (ev.action === "attachment_upload" && d.filename) detailText = `上传 ${d.filename}（${fmtBytes(d.size_bytes)}）`;
      else if (ev.action === "attachment_delete" && d.filename) detailText = `删除 ${d.filename}`;
      else if (ev.action === "candidate_education") detailText = `学历标记为「${d.education || "未填写"}」`;
      else if (ev.action === "candidate_profile") {
        const parts = [];
        if (d.name) parts.push(`姓名：${d.name}`);
        if (d.phone_updated) parts.push("已更新手机号");
        if (d.education !== undefined) parts.push(`学历：${d.education || "未填写"}`);
        if (d.work_years !== undefined) parts.push(`工作年限：${d.work_years || "未填写"}`);
        detailText = parts.join(" · ");
      } else if ((ev.action === "resume_intake" || ev.action === "resume_intake_match") && d.filename) {
        const f = d.parsed_fields || {};
        const summary = [f.name, f.education, f.work_years].filter(Boolean).join(" / ");
        detailText = `文件：${d.filename}${summary ? `（识别：${summary}）` : ""}`;
      } else if (ev.action === "interview_schedule" && d.title) detailText = `${d.title}（${SYNC_STATUS[d.sync_status]?.label || d.sync_status || ""}）`;
      else if (ev.action === "interview_schedule_delete" && d.title) detailText = `取消日程：${d.title}`;
      return {
        title: AUDIT_ACTION[ev.action] || ev.action,
        actor: ev.actor,
        at: ev.at,
        detail: detailText,
        sys: false,
      };
    });

    const schedules = c.schedules || [];
    const mergedTimeline = [...auditEvents, ...sysEvents].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

    const progressPaneHtml = `
      <div class="progress-split">
        <div>
          <div class="insight-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px">
              <h4 style="margin:0">面试日程与飞书日历 <span class="ph-count">${schedules.length}</span></h4>
              <button class="btn btn-sm btn-soft" type="button" id="openSchedFromTab">+ 安排面试</button>
            </div>
            ${
              schedules.length
                ? schedules
                    .map((sc) => {
                      const stInfo = SYNC_STATUS[sc.sync_status] || { label: sc.sync_status, cls: "" };
                      return `<div class="sched-item">
                        <div class="sched-main">
                          <strong>${esc(sc.title)} <span class="tag ${stInfo.cls}" style="margin-left:4px">${stInfo.label}</span></strong>
                          <div class="sched-sub">${fmtFull(sc.start_at)} – ${fmt(sc.end_at)} · ${esc(sc.location || "飞书视频会议")}${sc.interviewer_name ? ` · 面试官 ${esc(sc.interviewer_name)}` : ""}</div>
                          ${sc.sync_error ? `<div class="sched-sub" style="color:var(--color-danger-text)">${esc(sc.sync_error)}</div>` : ""}
                        </div>
                        <div class="bot-actions">
                          ${sc.sync_status !== "synced" ? `<button class="btn btn-sm btn-soft" type="button" data-resync-sched="${sc.id}">同步日历</button>` : ""}
                          <button class="btn btn-sm btn-danger" type="button" data-del-sched="${sc.id}">取消</button>
                        </div>
                      </div>`;
                    })
                    .join("")
                : `<div class="faint">尚未安排面试日程，点击右上角即可创建并同步至飞书日历</div>`
            }
          </div>

          <div class="insight-card">
            <h4>招聘流程轨迹 <span class="ph-count">${mergedTimeline.length}</span></h4>
            <div class="timeline-list">
              ${mergedTimeline
                .map(
                  (t) => `<div class="tl-item">
                    <i class="tl-dot ${t.sys ? "sys" : ""}"></i>
                    <div class="tl-title">${esc(t.title)}</div>
                    <div class="tl-meta">${esc(t.actor)} · ${fmtFull(t.at)}</div>
                    ${t.detail ? `<div class="tl-detail">${esc(t.detail)}</div>` : ""}
                  </div>`,
                )
                .join("")}
            </div>
          </div>

          <div class="insight-card">
            <h4>招聘内部备注（仅后台可见）</h4>
            <textarea class="note-box" id="noteInput" placeholder="记录沟通情况、约面时间、薪资预期或二面观察…">${esc(c.notes || "")}</textarea>
            <div class="note-actions">
              <span class="faint" id="noteState">${c.reviewer ? `${esc(c.reviewer)} 更新于 ${fmtFull(c.review_updated_at)}` : "支持失焦自动保存"}</span>
              <button class="btn btn-sm btn-primary" type="button" id="saveNoteBtn">保存备注</button>
            </div>
          </div>
        </div>

        <div class="insight-card">
          <h4>诚信信号与会话元数据</h4>
          <dl class="sig-grid">
            <div class="sig-item"><dt>回答 Agent</dt><dd>${esc(agentName)}${agentModel ? ` / ${esc(agentModel)}` : ""}</dd></div>
            <div class="sig-item"><dt>提交通道</dt><dd>${esc(chName)}</dd></div>
            <div class="sig-item"><dt>会话校验 (Nonce)</dt><dd>${sig.nonce === "matched" ? "已匹配开始接口" : sig.nonce === "mismatch" ? "校验不符" : "未调用开始接口"}</dd></div>
            <div class="sig-item"><dt>面试总用时</dt><dd>${sig.duration_minutes != null ? `${sig.duration_minutes} 分钟` : "未记录"}</dd></div>
            <div class="sig-item"><dt>逐题答题节奏</dt><dd>${(sig.answer_seconds || []).length ? `${Math.min(...sig.answer_seconds)}–${Math.max(...sig.answer_seconds)} 秒/题${sig.fast_answers ? "（偏快）" : ""}` : "无逐题时间"}</dd></div>
            <div class="sig-item"><dt>输入方式</dt><dd>${sig.input_modes ? `语音 ${sig.input_modes.voice} / 文字 ${sig.input_modes.text}${sig.input_modes.unknown ? ` / 未知 ${sig.input_modes.unknown}` : ""}` : "–"}</dd></div>
            <div class="sig-item"><dt>跳题 / 追问数</dt><dd>${sig.skipped ?? 0} 题跳过 / ${sig.follow_ups ?? 0} 次追问</dd></div>
            <div class="sig-item"><dt>面试说明版本</dt><dd>${esc(c.brief_version || "–")}</dd></div>
            ${
              (sig.prompt_injection || []).length
                ? `<div class="sig-item" style="grid-column:1 / -1;border-color:#f8cdd1;background:#fff5f6"><dt style="color:var(--color-danger-text)">疑似诱导评分命中片段</dt><dd style="color:var(--color-danger-text)">${esc(sig.prompt_injection.join("；"))}</dd></div>`
                : ""
            }
          </dl>
        </div>
      </div>`;

    const inputModes = sig.input_modes || { voice: 0, text: 0, unknown: 0 };

    $("detailView").innerHTML = `
      <div class="detail-topbar">
        <button class="btn" type="button" id="backToListBtn">← 返回候选人列表</button>
        <div class="detail-nav-group">
          ${prevItem ? `<button class="btn btn-sm" type="button" id="prevCandBtn">← 上一位：${esc(prevItem.name)}</button>` : ""}
          ${nextItem ? `<button class="btn btn-sm" type="button" id="nextCandBtn">下一位：${esc(nextItem.name)} →</button>` : ""}
        </div>
      </div>

      <!-- 候选人概览 + 当前招聘进度 -->
      <section class="ph-panel hero-card">
        <div class="hero-top">
          <div class="hero-identity">
            <div class="hero-avatar">${esc((c.name || "?").trim().slice(0, 1))}</div>
            <div class="hero-info">
              <div class="hero-name-row">
                <h2>${esc(c.name)}</h2>
                ${hasSub ? `<span class="tag ${STATUS_TAG[stKey] || ""}">${esc(STATUS[stKey] || stKey)}</span>` : renderInterviewStageBadge(c)}
                ${renderEduPill(c.education)}
                ${renderWorkYearsPill(c.work_years)}
                ${hasSub ? renderAgentPill(agentName) : ""}
                ${trackKey ? `<span class="tag">${esc(TRACK[trackKey] || trackKey)}</span>` : ""}
              </div>
              <div class="hero-meta-row">
                <span class="hero-meta-item">姓名：<input id="detailNameInput" class="hero-inline-input" type="text" value="${esc(c.name || "")}" placeholder="候选人姓名" maxlength="40" aria-label="候选人姓名"></span>
                <span class="hero-meta-item">面试码：<strong class="tabular">${esc(c.code)}</strong> <button class="copy-mini" type="button" id="copyCodeBtn">复制</button></span>
                <span class="hero-meta-item">手机号：<input id="detailPhoneInput" class="hero-inline-input is-phone" type="tel" value="${esc(c.phone || c.contact || "")}" placeholder="11位手机号" maxlength="20" aria-label="候选人手机号"> <button class="copy-mini" type="button" id="copyContactBtn">复制</button></span>
                <span class="hero-meta-item hero-edu-wrap">学历：<select id="detailEduSelect" class="hero-edu-select" aria-label="设置候选人学历">
                  <option value=""${!c.education ? " selected" : ""}>未填写</option>
                  ${EDU_OPTIONS.map((opt) => `<option value="${esc(opt)}"${c.education === opt ? " selected" : ""}>${esc(opt)}</option>`).join("")}
                  ${c.education && !EDU_OPTIONS.includes(c.education) ? `<option value="${esc(c.education)}" selected>${esc(c.education)}</option>` : ""}
                </select></span>
                <span class="hero-meta-item">工作年限：<input id="detailYearsInput" class="hero-inline-input" type="text" value="${esc(c.work_years || "")}" placeholder="如：5年" maxlength="24" aria-label="工作年限"></span>
                ${hasSub ? `<span class="hero-meta-item">提交于 <span class="tabular">${fmtFull(c.submitted_at)}</span></span>` : `<span class="hero-meta-item">建档于 <span class="tabular">${fmtFull(c.issued_at)}</span></span>`}
                ${agentModel ? `<span class="hero-meta-item">模型：${esc(agentModel)}</span>` : ""}
                ${chName ? `<span class="hero-meta-item">通道：${esc(chName)}</span>` : ""}
              </div>
              <div class="hero-badges">
                ${(sig.bonus_tags || []).map((b) => `<span class="tag tag-blue">加分 · ${esc(b)}</span>`).join("")}
                ${flagsHtml}
                ${c.needs_review ? `<span class="tag tag-warn">需人工复核</span>` : ""}
              </div>
            </div>
          </div>

          <div class="hero-score-box">
            <div class="score-ring-wrap">
              <svg width="72" height="72" viewBox="0 0 72 72">
                <circle cx="36" cy="36" r="${radius}" fill="none" stroke="#e5e9f0" stroke-width="6"/>
                <circle cx="36" cy="36" r="${radius}" fill="none" stroke="${ringColor}" stroke-width="6"
                  stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
                  stroke-linecap="round" transform="rotate(-90 36 36)"/>
              </svg>
              <div class="score-ring-center">
                <strong style="color:${ringColor}">${scored ? c.total : "–"}</strong>
                <small>综合分</small>
              </div>
            </div>
            <div class="score-box-meta">
              <div>
                ${
                  scored
                    ? `<span class="tag ${recTagCls(c.recommendation)}">${esc(c.recommendation)}</span>`
                    : !hasSub
                      ? renderInterviewStageBadge(c)
                      : `<span class="tag tag-blue">${c.session_status === "score_failed" ? "评分失败" : "评分中…"}</span>`
                }
              </div>
              <div class="sub-line">${scored ? `基础 ${r1(c.base)} + 加分 ${c.bonus ?? 0}` : !hasSub ? "等待候选人完成 AI 初面" : "等待模型评分"}</div>
              <div class="sub-line">${c.model ? `模型 ${esc(c.model)}` : ""}</div>
              ${
                (scored && !scoring(c.session_status)) || c.session_status === "score_failed"
                  ? `<button class="btn btn-sm" type="button" id="rescoreBtn">重新评分</button>`
                  : ""
              }
            </div>
          </div>
        </div>

        ${out.summary ? `<div class="hero-summary">${esc(out.summary)}</div>` : ""}

        <div class="progress-section">
          <div class="progress-head">
            <h3>当前招聘进度</h3>
            <span class="faint">${c.reviewer ? `最近由 ${esc(c.reviewer)} 更新于 ${fmtFull(c.review_updated_at)}` : "尚未进行人工状态流转"}</span>
          </div>
          <div class="stepper">${buildProgressSteps(c)}</div>
          <div class="decision-bar">
            <div class="decision-actions">
              <button class="btn btn-sm ${stKey === "invite" ? "on-green" : ""}" type="button" data-set-status="invite">安排约面</button>
              <button class="btn btn-sm ${stKey === "hold" ? "on-warn" : ""}" type="button" data-set-status="hold">标记待定</button>
              <button class="btn btn-sm ${stKey === "reject" ? "on-red" : ""}" type="button" data-set-status="reject">暂不推进</button>
              <button class="btn btn-sm ${stKey === "hired" ? "on" : ""}" type="button" data-set-status="hired">确认录用</button>
              ${stKey !== "new" ? `<button class="btn btn-sm" type="button" data-set-status="new">重置为新提交</button>` : ""}
              <button class="btn btn-sm btn-soft" type="button" id="openSchedBtn">安排面试 · 同步飞书日历</button>
              ${!hasSub ? `<button class="btn btn-sm btn-danger" type="button" id="deleteIntakeCandBtn">删除预建档</button>` : ""}
            </div>
            <div class="faint">简历附件 ${attachments.length} 份 · 作品链接 ${works.length} 个 · 面试日程 ${schedules.length} 场</div>
          </div>
        </div>
      </section>

      ${
        hasSub
          ? `<!-- 各维度可视化图表统计 -->
      <section class="analytics-grid" aria-label="各维度可视化图表统计">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h3>11 项核心维度雷达图</h3>
              <p>候选人能力轮廓与整体候选人池均分对比</p>
            </div>
            ${bench.count ? `<span class="tag">对比基线 ${bench.count} 人</span>` : ""}
          </div>
          <div class="ph-panel-body radar-wrap">
            ${buildRadarSvg(c.dimensions, bench.dim_avgs)}
          </div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h3>模块得分与答题节奏统计</h3>
              <p>三大能力模块对比候选人池均分（黑线为整体均分）</p>
            </div>
          </div>
          <div class="ph-panel-body">
            <div class="module-gauges">${moduleGaugesHtml}</div>
            <div class="pacing-box">
              <div class="pacing-head">
                <strong>Q1–Q10 逐题答题耗时</strong>
                <span class="faint">语音 ${inputModes.voice} · 文字 ${inputModes.text} · 跳过 ${sig.skipped ?? 0}</span>
              </div>
              ${buildPacingSvg(sub.qa, sub.brief_version || c.brief_version)}
            </div>
          </div>
        </article>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h3>各评分维度柱状分布</h3>
            <p>按 AI 应用能力（蓝）、运营能力（绿）、思考与适应（紫）分组展示，点击任意维度可查看原话证据</p>
          </div>
        </div>
        <div class="ph-panel-body">${dimBarsHtml}</div>
      </section>`
          : ""
      }

      <!-- 详细业务标签页：评分 / 面试记录 / 简历附件与作品 / 进度与诚信信号 -->
      <section class="ph-panel" id="detailTabsPanel">
        <div class="detail-tabs-bar" role="tablist">
          <button type="button" role="tab" class="detail-tab-btn ${state.detailTab === "score" ? "on" : ""}" data-tab="score">
            评分明细与建议 <span class="tab-badge">${(c.dimensions || []).length}</span>
          </button>
          <button type="button" role="tab" class="detail-tab-btn ${state.detailTab === "qa" ? "on" : ""}" data-tab="qa">
            面试记录 <span class="tab-badge">${qaAll.length}</span>
          </button>
          <button type="button" role="tab" class="detail-tab-btn ${state.detailTab === "resume" ? "on" : ""}" data-tab="resume">
            简历附件与作品 <span class="tab-badge">${attachments.length + works.length}</span>
          </button>
          <button type="button" role="tab" class="detail-tab-btn ${state.detailTab === "progress" ? "on" : ""}" data-tab="progress">
            进度轨迹与诚信信号 <span class="tab-badge">${mergedTimeline.length}</span>
          </button>
        </div>

        <div class="tab-pane ${state.detailTab === "score" ? "" : "hide"}">${scorePaneHtml}</div>
        <div class="tab-pane ${state.detailTab === "qa" ? "" : "hide"}">${qaPaneHtml}</div>
        <div class="tab-pane ${state.detailTab === "resume" ? "" : "hide"}">${resumePaneHtml}</div>
        <div class="tab-pane ${state.detailTab === "progress" ? "" : "hide"}">${progressPaneHtml}</div>
      </section>
    `;

    // Bind detail events
    $("backToListBtn").onclick = () => goList();
    if (prevItem) $("prevCandBtn").onclick = () => goDetail(prevItem.id);
    if (nextItem) $("nextCandBtn").onclick = () => goDetail(nextItem.id);

    $("copyContactBtn").onclick = async () => {
      try {
        const val = ($("detailPhoneInput")?.value || c.phone || c.contact || "").trim();
        await navigator.clipboard.writeText(val);
        showToast("已复制手机号");
      } catch {
        showToast("复制失败，请手动选中复制");
      }
    };

    const copyCodeBtn = $("copyCodeBtn");
    if (copyCodeBtn) {
      copyCodeBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(c.code || "");
          showToast(`已复制面试码 ${c.code}`);
        } catch {
          showToast("复制失败，请手动复制");
        }
      };
    }

    const nameInput = $("detailNameInput");
    if (nameInput) {
      nameInput.onchange = async () => {
        const nextName = nameInput.value.trim();
        if (!nextName) {
          showToast("姓名不能为空");
          nameInput.value = c.name || "";
          return;
        }
        if (nextName === c.name) return;
        nameInput.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ name: nextName }) });
          c.name = nextName;
          $("pageTitle").textContent = `候选人详情 · ${nextName}`;
          showToast(`已更新姓名为「${nextName}」`);
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "更新姓名失败");
          nameInput.value = c.name || "";
          nameInput.disabled = false;
        }
      };
    }

    const delIntakeBtn = $("deleteIntakeCandBtn");
    if (delIntakeBtn) {
      delIntakeBtn.onclick = async () => {
        if (!confirm(`确定删除未面试候选人「${c.name}」（${c.code}）及其简历附件吗？`)) return;
        delIntakeBtn.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "DELETE" });
          showToast(`已删除「${c.name}」的预建档记录`);
          await goList();
        } catch (err) {
          showToast(err.message || "删除失败");
          delIntakeBtn.disabled = false;
        }
      };
    }

    const phoneInput = $("detailPhoneInput");
    if (phoneInput) {
      phoneInput.onchange = async () => {
        const nextPhone = phoneInput.value.trim();
        if (nextPhone === (c.phone || c.contact || "")) return;
        phoneInput.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ phone: nextPhone }) });
          c.phone = nextPhone;
          c.contact = nextPhone;
          showToast(nextPhone ? "已更新候选人手机号" : "已清空手机号");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "更新手机号失败");
          phoneInput.value = c.phone || c.contact || "";
          phoneInput.disabled = false;
        }
      };
    }

    const yearsInput = $("detailYearsInput");
    if (yearsInput) {
      yearsInput.onchange = async () => {
        const nextYears = yearsInput.value.trim();
        if (nextYears === (c.work_years || "")) return;
        yearsInput.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ work_years: nextYears }) });
          c.work_years = nextYears;
          showToast(nextYears ? `已更新工作年限为「${nextYears}」` : "已清空工作年限");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "更新工作年限失败");
          yearsInput.value = c.work_years || "";
          yearsInput.disabled = false;
        }
      };
    }

    const eduSel = $("detailEduSelect");
    if (eduSel) {
      eduSel.onchange = async () => {
        const nextEdu = eduSel.value;
        eduSel.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ education: nextEdu }) });
          c.education = nextEdu;
          showToast(nextEdu ? `已更新学历为「${nextEdu}」` : "已清空学历标记");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "更新学历失败");
          eduSel.value = c.education || "";
          eduSel.disabled = false;
        }
      };
    }

    const rescoreBtn = $("rescoreBtn");
    if (rescoreBtn) {
      rescoreBtn.onclick = async () => {
        rescoreBtn.disabled = true;
        try {
          await api(`/candidates/${c.id}/rescore`, { method: "POST" });
          showToast("已提交重新评分任务");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message);
          rescoreBtn.disabled = false;
        }
      };
    }

    document.querySelectorAll("[data-set-status]").forEach((btn) => {
      btn.onclick = async () => {
        const nextStatus = btn.dataset.setStatus;
        btn.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
          showToast(`已更新状态为「${STATUS[nextStatus]}」`);
          await refreshAll(true);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll(".detail-tab-btn[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        state.detailTab = btn.dataset.tab;
        renderDetail();
      };
    });

    document.querySelectorAll(".dim-trigger[data-dim]").forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.dim;
        if (state.openDims.has(k)) state.openDims.delete(k);
        else state.openDims.add(k);
        btn.parentElement.classList.toggle("open", state.openDims.has(k));
      };
    });

    document.querySelectorAll("[data-jump-dim]").forEach((el) => {
      el.onclick = () => {
        const k = el.dataset.jumpDim;
        state.detailTab = "score";
        state.openDims.add(k);
        renderDetail();
        const target = $("dim-" + k);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
      };
    });

    document.querySelectorAll("#qaFilterPills button").forEach((btn) => {
      btn.onclick = () => {
        state.qaFilter = btn.dataset.qf;
        renderDetail();
      };
    });

    // Resume attachment upload (click & drag-drop)
    const fileInput = $("resumeFileInput");
    const zone = $("uploadZone");
    const uploadFile = async (file) => {
      if (!file) return;
      const stEl = $("uploadStatus");
      stEl.className = "upload-status";
      stEl.textContent = `正在上传 ${file.name}…`;
      const fd = new FormData();
      fd.append("file", file);
      try {
        await api(`/candidates/${c.id}/attachments`, { method: "POST", body: fd });
        showToast("简历附件已上传");
        state.detailTab = "resume";
        await refreshAll(true);
      } catch (err) {
        stEl.className = "upload-status err";
        stEl.textContent = err.message || "上传失败";
      }
    };
    if (fileInput) {
      fileInput.onchange = () => uploadFile(fileInput.files?.[0]);
    }
    if (zone) {
      ["dragenter", "dragover"].forEach((ev) =>
        zone.addEventListener(ev, (e) => {
          e.preventDefault();
          zone.classList.add("dragover");
        }),
      );
      ["dragleave", "drop"].forEach((ev) =>
        zone.addEventListener(ev, (e) => {
          e.preventDefault();
          zone.classList.remove("dragover");
        }),
      );
      zone.addEventListener("drop", (e) => {
        const file = e.dataTransfer?.files?.[0];
        if (file) uploadFile(file);
      });
    }

    // Attachment preview & delete
    document.querySelectorAll("[data-preview-id]").forEach((btn) => {
      btn.onclick = () => openPreviewModal(c.id, btn.dataset.previewId, btn.dataset.previewName, btn.dataset.previewMime);
    });
    document.querySelectorAll("[data-del-att]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(`确定删除附件「${btn.dataset.delName}」吗？`)) return;
        btn.disabled = true;
        try {
          await api(`/candidates/${c.id}/attachments/${btn.dataset.delAtt}`, { method: "DELETE" });
          showToast("附件已删除");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    // Reviewer notes & Interview Schedule buttons
    if ($("openSchedBtn")) $("openSchedBtn").onclick = () => openScheduleModal(c);
    if ($("openSchedFromTab")) $("openSchedFromTab").onclick = () => openScheduleModal(c);
    document.querySelectorAll("[data-resync-sched]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const r = await api(`/schedules/${btn.dataset.resyncSched}/sync`, { method: "POST" });
          showToast(r.schedule?.sync_status === "synced" ? "已同步至飞书日历" : r.schedule?.sync_error || "同步未完成");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });
    document.querySelectorAll("[data-del-sched]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm("确定取消并删除该面试日程吗？")) return;
        btn.disabled = true;
        try {
          await api(`/schedules/${btn.dataset.delSched}`, { method: "DELETE" });
          showToast("面试日程已取消");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    const noteInput = $("noteInput");
    const saveNote = async () => {
      if (!noteInput) return;
      if (noteInput.value === (c.notes || "")) return;
      const stEl = $("noteState");
      stEl.textContent = "保存中…";
      try {
        await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ notes: noteInput.value }) });
        c.notes = noteInput.value;
        stEl.textContent = "已保存";
        showToast("备注已保存");
      } catch (err) {
        stEl.textContent = err.message || "保存失败";
      }
    };
    if (noteInput) noteInput.onblur = saveNote;
    if ($("saveNoteBtn")) $("saveNoteBtn").onclick = saveNote;
  }

  // ==================== 候选人居中宽屏预览弹窗 ====================

  async function openCandidatePreview(id) {
    state.previewCandId = id;
    state.previewTab = "insights";
    const modal = $("candPreviewModal");
    modal.classList.remove("hide");
    document.body.style.overflow = "hidden";
    $("candPreviewTitle").innerHTML = `<span>正在加载候选人预览…</span>`;
    $("candPreviewBody").innerHTML = `<section class="ph-panel"><div class="empty-state"><strong>正在加载候选人数据…</strong>请稍候</div></section>`;
    syncPreviewNavButtons();
    try {
      const data = await api("/candidates/" + id);
      if (state.previewCandId !== id) return;
      state.previewData = data;
      if (data.has_submission === false) state.previewTab = "resume";
      renderCandidatePreview();
    } catch (err) {
      $("candPreviewBody").innerHTML = `<section class="ph-panel"><div class="empty-state"><strong>加载失败</strong>${esc(err.message)}</div></section>`;
    }
  }

  function syncPreviewNavButtons() {
    const idx = state.items.findIndex((x) => x.id === state.previewCandId);
    const prevBtn = $("candPreviewPrev");
    const nextBtn = $("candPreviewNext");
    prevBtn.disabled = idx <= 0;
    nextBtn.disabled = idx < 0 || idx >= state.items.length - 1;
    prevBtn.onclick = () => {
      if (idx > 0) openCandidatePreview(state.items[idx - 1].id);
    };
    nextBtn.onclick = () => {
      if (idx >= 0 && idx < state.items.length - 1) openCandidatePreview(state.items[idx + 1].id);
    };
  }

  function renderCandidatePreview() {
    const c = state.previewData;
    if (!c) return;
    syncPreviewNavButtons();

    const sub = c.submission || { context: {}, qa: [], supplements: {}, client: {} };
    const out = c.llm_output || {};
    const sig = c.signals || {};
    const bench = c.benchmark || { dim_avgs: {} };
    const attachments = c.attachments || [];
    const works = sub.supplements?.works || [];
    const scored = c.total != null;
    const stKey = c.review_status || "new";
    const agentName = sub.client?.product || c.client_product || "未知 Agent";
    const agentModel = sub.client?.model || c.client_model || "";
    const chName = CHANNEL[c.channel] || c.channel || "";
    const trackKey = out.ops_track_confirmed || sub.ops_track;

    const hasSub = c.has_submission !== undefined ? Boolean(c.has_submission) : true;
    $("candPreviewTitle").innerHTML = `
      <span>${esc(c.name)}</span>
      ${hasSub ? `<span class="tag ${STATUS_TAG[stKey] || ""}">${esc(STATUS[stKey] || stKey)}</span>` : renderInterviewStageBadge(c)}
      ${renderEduPill(c.education)}
      ${renderWorkYearsPill(c.work_years)}
      ${hasSub ? renderAgentPill(agentName) : ""}
      ${trackKey ? `<span class="tag">${esc(TRACK[trackKey] || trackKey)}</span>` : ""}
    `;

    $("candPreviewOpenDetail").onclick = () => {
      const targetId = c.id;
      closeCandidatePreview();
      goDetail(targetId);
    };

    const radius = 30;
    const circ = 2 * Math.PI * radius;
    const pct = scored ? Math.min(100, Math.max(0, c.total)) / 100 : 0;
    const offset = circ * (1 - pct);
    const ringColor = scoreColor(c.total);

    const moduleGaugesHtml = scored
      ? MODULES.map((m) => {
          const val = Number(c[m.field] ?? 0);
          const avg = bench[m.bench] != null ? Number(bench[m.bench]) : null;
          const pctW = Math.min(100, Math.round((val / m.max) * 100));
          const avgW = avg != null ? Math.min(100, Math.round((avg / m.max) * 100)) : null;
          const title = m.key === "ops" ? `${m.label}（${TRACK[trackKey] || "运营"}）` : m.label;
          return `<div class="gauge-card">
            <div class="gauge-head">
              <strong>${esc(title)}</strong>
              <span class="gauge-nums"><b style="color:${m.color}">${r1(val)}</b><span>/ ${m.max}${avg != null ? ` · 均分 ${r1(avg)}` : ""}</span></span>
            </div>
            <div class="gauge-track">
              <div class="gauge-fill" style="width:${pctW}%;background:${m.color}"></div>
              ${avgW != null ? `<div class="gauge-bench" style="left:${avgW}%" title="候选人池均分 ${r1(avg)}"></div>` : ""}
            </div>
          </div>`;
        }).join("")
      : `<div class="empty-state" style="padding:24px 12px">${hasSub ? "等待评分完成…" : "尚未完成 AI 初面"}</div>`;

    const listUl = (arr) =>
      arr && arr.length ? `<ul class="insight-list">${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<div class="faint">暂无</div>`;

    const previewableMimes = new Set([
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
      "text/plain",
      "text/markdown",
      "text/plain; charset=utf-8",
      "text/markdown; charset=utf-8",
    ]);

    let rightTabHtml = "";
    if (state.previewTab === "insights") {
      rightTabHtml = scored
        ? `<div style="display:grid;gap:12px">
            <div class="insight-card" style="margin-bottom:0"><h4>核心亮点</h4>${listUl(out.highlights)}</div>
            <div class="insight-card" style="margin-bottom:0"><h4>风险与疑点</h4>${listUl(out.concerns)}</div>
            <div class="insight-card" style="margin-bottom:0"><h4>约面建议追问</h4>${listUl(out.live_interview_questions)}</div>
          </div>`
        : `<div class="empty-state">${hasSub ? "评分完成后展示亮点、疑点与约面建议" : "候选人完成 AI 初面后将自动生成亮点、疑点与约面建议"}</div>`;
    } else if (state.previewTab === "qa") {
      const qaAll = sub.qa || [];
      rightTabHtml = `
        <div class="ctx-card" style="margin-bottom:12px">
          <div class="ctx-head"><span>背景摘要</span><span class="tag">${sub.context?.source === "memory" ? "AI 工作台记忆" : "自述"}</span></div>
          <div class="ctx-body" style="font-size:12.5px">${esc(sub.context?.summary) || "<span class='faint'>无</span>"}</div>
        </div>
        <div class="preview-qa-list">
          ${qaAll
            .map(
              (q) => `<div class="preview-qa-item">
                <div class="qa-meta" style="margin-bottom:5px"><span class="tag tag-blue">${esc(q.slot)}</span><strong>${esc(slotLabel(q.slot, sub.brief_version || c.brief_version))}</strong></div>
                <div class="qa-q">${esc(q.question)}</div>
                <div class="qa-a">${q.status === "skipped" ? "<span class='faint'>（跳过）</span>" : esc(q.answer)}</div>
              </div>`,
            )
            .join("")}
        </div>`;
    } else {
      rightTabHtml = `
        <div style="display:grid;gap:12px">
          <div>
            <div class="ph-metric-label" style="margin-bottom:8px">简历附件（${attachments.length}）</div>
            ${
              attachments.length
                ? `<div class="att-list" style="margin-top:0">${attachments
                    .map((a) => {
                      const canPreview = previewableMimes.has(a.mime_type);
                      const dlUrl = `/api/admin/candidates/${c.id}/attachments/${a.id}`;
                      const ext = (/\.([a-z0-9]+)$/i.exec(a.filename)?.[1] || "FILE").toUpperCase();
                      return `<div class="att-item">
                        <div class="att-icon ${ext === "PDF" ? "pdf" : "doc"}">${esc(ext)}</div>
                        <div class="att-info">
                          <div class="att-name" title="${esc(a.filename)}">${esc(a.filename)}</div>
                          <div class="att-meta">${fmtBytes(a.size_bytes)} · ${fmt(a.created_at)}</div>
                        </div>
                        <div class="att-actions">
                          ${canPreview ? `<button class="btn btn-sm btn-soft" type="button" data-prev-att-id="${a.id}" data-prev-att-name="${esc(a.filename)}" data-prev-att-mime="${esc(a.mime_type)}">预览</button>` : ""}
                          <a class="btn btn-sm" href="${dlUrl}" download="${esc(a.filename)}">下载</a>
                        </div>
                      </div>`;
                    })
                    .join("")}</div>`
                : `<div class="faint" style="padding:14px;border:1px dashed var(--color-line);border-radius:10px;text-align:center">暂未上传简历附件，可在完整详情页中上传归档</div>`
            }
          </div>
          <div>
            <div class="ph-metric-label" style="margin-bottom:8px">作品链接（${works.length}）</div>
            ${
              works.length
                ? works
                    .map(
                      (w) => `<a class="work-card" href="${esc(safeUrl(w.url))}" target="_blank" rel="noopener noreferrer"><strong>${esc(w.note || "作品链接")}</strong><span>${esc(w.url)} ↗</span></a>`,
                    )
                    .join("")
                : `<div class="faint">候选人未附加外部作品链接</div>`
            }
          </div>
        </div>`;
    }

    $("candPreviewBody").innerHTML = `
      <section class="preview-hero">
        <div class="hero-top">
          <div class="hero-identity">
            <div class="hero-avatar">${esc((c.name || "?").trim().slice(0, 1))}</div>
            <div class="hero-info">
              <div class="hero-meta-row" style="margin-top:0">
                <span class="hero-meta-item">面试码：<strong class="tabular">${esc(c.code)}</strong></span>
                <span class="hero-meta-item">手机号：<strong>${esc(c.phone || c.contact || "未填写")}</strong> ${c.phone || c.contact ? `<button class="copy-mini" type="button" id="pvCopyContact">复制</button>` : ""}</span>
                <span class="hero-meta-item">${hasSub ? `提交于 <span class="tabular">${fmtFull(c.submitted_at)}</span>` : `建档于 <span class="tabular">${fmtFull(c.issued_at)}</span>`}</span>
                <span class="hero-meta-item hero-edu-wrap">学历：<select id="pvEduSelect" class="hero-edu-select" aria-label="设置候选人学历">
                  <option value=""${!c.education ? " selected" : ""}>未填写</option>
                  ${EDU_OPTIONS.map((opt) => `<option value="${esc(opt)}"${c.education === opt ? " selected" : ""}>${esc(opt)}</option>`).join("")}
                  ${c.education && !EDU_OPTIONS.includes(c.education) ? `<option value="${esc(c.education)}" selected>${esc(c.education)}</option>` : ""}
                </select></span>
                ${c.work_years ? `<span class="hero-meta-item">工作年限：<strong>${esc(c.work_years)}</strong></span>` : ""}
                ${agentModel ? `<span class="hero-meta-item">模型：${esc(agentModel)}</span>` : ""}
                ${chName ? `<span class="hero-meta-item">通道：${esc(chName)}</span>` : ""}
              </div>
              ${out.summary ? `<div class="hero-summary" style="margin-top:10px">${esc(out.summary)}</div>` : ""}
            </div>
          </div>

          <div class="hero-score-box">
            <div class="score-ring-wrap">
              <svg width="72" height="72" viewBox="0 0 72 72">
                <circle cx="36" cy="36" r="${radius}" fill="none" stroke="#e5e9f0" stroke-width="6"/>
                <circle cx="36" cy="36" r="${radius}" fill="none" stroke="${ringColor}" stroke-width="6"
                  stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
                  stroke-linecap="round" transform="rotate(-90 36 36)"/>
              </svg>
              <div class="score-ring-center">
                <strong style="color:${ringColor}">${scored ? c.total : "–"}</strong>
                <small>综合分</small>
              </div>
            </div>
            <div class="score-box-meta">
              <div>${scored ? `<span class="tag ${recTagCls(c.recommendation)}">${esc(c.recommendation)}</span>` : !hasSub ? renderInterviewStageBadge(c) : `<span class="tag tag-blue">评分中</span>`}</div>
              <div class="sub-line">${scored ? `基础 ${r1(c.base)} + 加分 ${c.bonus ?? 0}` : !hasSub ? "等待候选人完成初面" : "等待评分"}</div>
              <div class="sub-line">简历 ${attachments.length} · 作品 ${works.length}</div>
            </div>
          </div>
        </div>

        <div class="progress-section" style="margin-top:14px;padding-top:14px">
          <div class="stepper">${buildProgressSteps(c)}</div>
          <div class="decision-bar">
            <div class="decision-actions">
              <button class="btn btn-sm ${stKey === "invite" ? "on-green" : ""}" type="button" data-pv-status="invite">安排约面</button>
              <button class="btn btn-sm ${stKey === "hold" ? "on-warn" : ""}" type="button" data-pv-status="hold">标记待定</button>
              <button class="btn btn-sm ${stKey === "reject" ? "on-red" : ""}" type="button" data-pv-status="reject">暂不推进</button>
              <button class="btn btn-sm ${stKey === "hired" ? "on" : ""}" type="button" data-pv-status="hired">确认录用</button>
              ${stKey !== "new" ? `<button class="btn btn-sm" type="button" data-pv-status="new">重置新提交</button>` : ""}
              <button class="btn btn-sm btn-soft" type="button" id="pvOpenSched">安排面试 · 同步飞书日历</button>
            </div>
            <span class="faint">${(sig.bonus_tags || []).map((b) => `#${esc(b)}`).join(" ")}</span>
          </div>
        </div>
      </section>

      <div class="preview-grid">
        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h3>维度雷达图与模块得分</h3>
              <p>对比候选人池整体均分基线</p>
            </div>
          </div>
          <div class="ph-panel-body">
            <div class="radar-wrap">${buildRadarSvg(c.dimensions, bench.dim_avgs)}</div>
            <div class="module-gauges" style="margin-top:14px">${moduleGaugesHtml}</div>
          </div>
        </article>

        <article class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title"><h3>候选人速览</h3></div>
            <div class="seg-pills" id="pvSubTabs">
              <button type="button" data-pvt="insights" class="${state.previewTab === "insights" ? "on" : ""}">亮点与建议</button>
              <button type="button" data-pvt="qa" class="${state.previewTab === "qa" ? "on" : ""}">面试问答 (${(sub.qa || []).length})</button>
              <button type="button" data-pvt="resume" class="${state.previewTab === "resume" ? "on" : ""}">简历与作品 (${attachments.length + works.length})</button>
            </div>
          </div>
          <div class="ph-panel-body">${rightTabHtml}</div>
        </article>
      </div>
    `;

    const pvCopyBtn = $("pvCopyContact");
    if (pvCopyBtn) {
      pvCopyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(c.phone || c.contact || "");
          showToast("已复制手机号");
        } catch {
          showToast("复制失败，请手动复制");
        }
      };
    }

    const pvEduSel = $("pvEduSelect");
    if (pvEduSel) {
      pvEduSel.onchange = async () => {
        const nextEdu = pvEduSel.value;
        pvEduSel.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ education: nextEdu }) });
          c.education = nextEdu;
          showToast(nextEdu ? `已更新学历为「${nextEdu}」` : "已清空学历标记");
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "更新学历失败");
          pvEduSel.value = c.education || "";
          pvEduSel.disabled = false;
        }
      };
    }

    document.querySelectorAll("[data-pv-status]").forEach((btn) => {
      btn.onclick = async () => {
        const nextStatus = btn.dataset.pvStatus;
        btn.disabled = true;
        try {
          await api(`/candidates/${c.id}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
          showToast(`已更新状态为「${STATUS[nextStatus]}」`);
          await refreshAll(true);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("#pvSubTabs button").forEach((btn) => {
      btn.onclick = () => {
        state.previewTab = btn.dataset.pvt;
        renderCandidatePreview();
      };
    });

    if ($("pvOpenSched")) $("pvOpenSched").onclick = () => openScheduleModal(c);

    document.querySelectorAll("[data-prev-att-id]").forEach((btn) => {
      btn.onclick = () =>
        openPreviewModal(c.id, btn.dataset.prevAttId, btn.dataset.prevAttName, btn.dataset.prevAttMime);
    });
  }

  function closeCandidatePreview() {
    state.previewCandId = null;
    state.previewData = null;
    $("candPreviewModal").classList.add("hide");
    $("candPreviewBody").innerHTML = "";
    if ($("resumeUploadModal").classList.contains("hide") && $("previewModal").classList.contains("hide")) {
      document.body.style.overflow = "";
    }
  }

  $("candPreviewClose").onclick = closeCandidatePreview;
  $("candPreviewModal").onclick = (e) => {
    if (e.target === $("candPreviewModal")) closeCandidatePreview();
  };

  // ==================== 简历一键上传宽屏弹窗 ====================

  const ALLOWED_RESUME_EXTS = new Set([".pdf", ".doc", ".docx", ".md", ".txt", ".png", ".jpg", ".jpeg", ".webp"]);
  const MAX_RESUME_BYTES = 10 * 1024 * 1024;

  async function openResumeUploadModal(candId) {
    state.uploadCandId = candId;
    state.uploadTasks = [];
    const fallback = state.items.find((x) => x.id === candId) || state.allCandidates.find((x) => x.id === candId) || null;
    state.uploadCandData = fallback ? { ...fallback, attachments: fallback.attachments || [] } : null;

    $("resumeUploadModal").classList.remove("hide");
    document.body.style.overflow = "hidden";
    renderResumeUploadModal();

    try {
      const data = await api(`/candidates/${candId}`);
      if (state.uploadCandId !== candId) return;
      state.uploadCandData = data;
      renderResumeUploadModal();
    } catch (err) {
      showToast(err.message || "加载候选人档案失败");
    }
  }

  function closeResumeUploadModal() {
    state.uploadCandId = null;
    state.uploadCandData = null;
    state.uploadTasks = [];
    $("resumeUploadModal").classList.add("hide");
    $("ruModalBody").innerHTML = "";
    $("ruFileInput").value = "";
    if ($("candPreviewModal").classList.contains("hide") && $("previewModal").classList.contains("hide")) {
      document.body.style.overflow = "";
    }
  }

  async function uploadFilesForModal(fileList) {
    const candId = state.uploadCandId;
    if (!candId || !fileList || !fileList.length) return;
    const files = Array.from(fileList);
    let okCount = 0;

    const mimeToExt = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "application/pdf": ".pdf" };
    for (const rawFile of files) {
      let f = rawFile;
      let extMatch = /\.[^.]+$/.exec(f.name || "");
      let ext = extMatch ? extMatch[0].toLowerCase() : "";
      if (!ext && mimeToExt[f.type]) {
        ext = mimeToExt[f.type];
        const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        f = new File([rawFile], `简历附件_${stamp}${ext}`, { type: f.type });
      }
      const task = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name || "未命名文件",
        size: f.size || 0,
        status: "uploading",
        error: "",
      };
      state.uploadTasks.unshift(task);
      if (!ALLOWED_RESUME_EXTS.has(ext)) {
        task.status = "error";
        task.error = "不支持该格式，请上传 PDF / Word / 图片 / MD / TXT";
        renderResumeUploadModal();
        continue;
      }
      if (f.size <= 0) {
        task.status = "error";
        task.error = "文件内容为空，请检查后重试";
        renderResumeUploadModal();
        continue;
      }
      if (f.size > MAX_RESUME_BYTES) {
        task.status = "error";
        task.error = `文件超过 10 MB（当前 ${fmtBytes(f.size)}）`;
        renderResumeUploadModal();
        continue;
      }
      renderResumeUploadModal();
      try {
        const fd = new FormData();
        fd.append("file", f);
        await api(`/candidates/${candId}/attachments`, { method: "POST", body: fd });
        task.status = "done";
        okCount += 1;
      } catch (err) {
        task.status = "error";
        task.error = err.message || "上传失败";
      }
      if (state.uploadCandId !== candId) return;
      renderResumeUploadModal();
    }

    if (okCount > 0) {
      showToast(`成功上传 ${okCount} 份简历附件`);
      try {
        const latest = await api(`/candidates/${candId}`);
        if (state.uploadCandId === candId) {
          state.uploadCandData = latest;
          renderResumeUploadModal();
        }
      } catch {}
      await refreshAll(true);
    }
  }

  function renderResumeUploadModal() {
    const c = state.uploadCandData;
    const candId = state.uploadCandId;
    if (!candId) return;

    const name = c?.name || `候选人 #${candId}`;
    const code = c?.code || `#${candId}`;
    const atts = c?.attachments || [];

    $("ruModalTitle").innerHTML = `
      <span>上传简历附件 · ${esc(name)}</span>
      <span class="tag">${esc(code)}</span>
      ${renderEduPill(c?.education)}
    `;

    $("ruOpenDetailBtn").onclick = () => {
      const targetId = candId;
      closeResumeUploadModal();
      goDetail(targetId);
    };

    const queueHtml = state.uploadTasks.length
      ? `<div class="ru-queue">
          ${state.uploadTasks
            .map((t) => {
              const badge =
                t.status === "done"
                  ? `<span class="tag tag-good">已归档 ✓</span>`
                  : t.status === "error"
                    ? `<span class="tag tag-red">失败</span>`
                    : `<span class="tag tag-blue">上传中…</span>`;
              return `<div class="ru-task">
                <div class="ru-task-info">
                  <div class="ru-task-name" title="${esc(t.name)}">${esc(t.name)}</div>
                  <div class="ru-task-meta">${fmtBytes(t.size)}</div>
                  ${t.error ? `<div class="ru-task-err">${esc(t.error)}</div>` : ""}
                </div>
                ${badge}
              </div>`;
            })
            .join("")}
        </div>`
      : "";

    const existingHtml = atts.length
      ? `<div class="ru-existing-list">
          ${atts
            .map(
              (a) => `<div class="ru-att-item">
                <div class="ru-att-main">
                  <div class="ru-att-name" title="${esc(a.filename)}">${esc(a.filename)}</div>
                  <div class="ru-att-sub">${fmtBytes(a.size_bytes)}${a.uploaded_by ? ` · ${esc(a.uploaded_by)}` : ""}</div>
                </div>
                <div class="ru-att-acts">
                  <button class="btn btn-sm btn-soft" type="button" data-ru-preview="${a.id}" data-ru-name="${esc(a.filename)}" data-ru-mime="${esc(a.mime_type || "")}">预览</button>
                  <button class="btn btn-sm btn-danger" type="button" data-ru-del="${a.id}" data-ru-name="${esc(a.filename)}">删除</button>
                </div>
              </div>`,
            )
            .join("")}
        </div>`
      : `<div style="padding:14px 12px;border-radius:9px;background:var(--color-wash);color:var(--color-faint);font-size:12px;text-align:center">暂未上传简历附件，请从左侧拖入或选择文件</div>`;

    $("ruModalBody").innerHTML = `
      <div class="ru-grid">
        <div>
          <div class="ru-dropzone" id="ruDropzone" role="button" tabindex="0" aria-label="拖拽或点击选择简历文件">
            <div class="ru-drop-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="17 8 12 3 7 8"/>
                <line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
            </div>
            <h4 class="ru-drop-title">拖拽简历文件到此处，或点击选择上传</h4>
            <p class="ru-drop-sub">支持同时上传简历、作品集或项目截图，上传完成后自动关联至 <b>${esc(name)}</b> 的候选人档案</p>
            <button class="btn btn-primary" type="button" id="ruPickBtn">
              <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              <span>选择本地简历文件</span>
            </button>
            <div class="ru-drop-formats">
              <span class="ru-fmt-pill rec">PDF（推荐在线预览）</span>
              <span class="ru-fmt-pill">DOC / DOCX</span>
              <span class="ru-fmt-pill">PNG / JPG / WEBP</span>
              <span class="ru-fmt-pill">MD / TXT</span>
              <span class="ru-fmt-pill">单文件 ≤ 10 MB</span>
            </div>
          </div>
          ${queueHtml}
        </div>

        <div class="ru-side">
          <div class="ru-card">
            <h4>上传引导与建议</h4>
            <ul class="ru-guide-list">
              <li><span class="ru-guide-num">1</span><span><strong>优先上传 PDF 格式</strong>：后台候选人列表与详情页均支持原样高清在线预览，免下载即看。</span></li>
              <li><span class="ru-guide-num">2</span><span><strong>规范文件命名</strong>：建议带上候选人姓名（如 <code>${esc(name)}_简历.pdf</code>），后续可在列表搜索框按文件名直达。</span></li>
              <li><span class="ru-guide-num">3</span><span><strong>实时同步团队</strong>：上传后自动同步至候选人详情页，所有有权限的 HR 与面试官均可随时查阅。</span></li>
            </ul>
          </div>

          <div class="ru-card">
            <h4>当前已归档附件 <span class="ph-count">${atts.length}</span></h4>
            ${existingHtml}
          </div>
        </div>
      </div>
    `;

    const dz = $("ruDropzone");
    const fileInput = $("ruFileInput");
    const triggerPick = () => {
      fileInput.value = "";
      fileInput.click();
    };
    $("ruPickBtn").onclick = (e) => {
      e.stopPropagation();
      triggerPick();
    };
    dz.onclick = triggerPick;
    dz.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        triggerPick();
      }
    };
    dz.ondragover = (e) => {
      e.preventDefault();
      dz.classList.add("drag");
    };
    dz.ondragleave = () => dz.classList.remove("drag");
    dz.ondrop = (e) => {
      e.preventDefault();
      dz.classList.remove("drag");
      if (e.dataTransfer?.files?.length) uploadFilesForModal(e.dataTransfer.files);
    };

    $("ruModalBody").querySelectorAll("[data-ru-preview]").forEach((btn) => {
      btn.onclick = () => openPreviewModal(candId, btn.dataset.ruPreview, btn.dataset.ruName, btn.dataset.ruMime);
    });
    $("ruModalBody").querySelectorAll("[data-ru-del]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(`确定删除简历附件「${btn.dataset.ruName}」吗？`)) return;
        btn.disabled = true;
        try {
          await api(`/candidates/${candId}/attachments/${btn.dataset.ruDel}`, { method: "DELETE" });
          showToast("已删除附件");
          const latest = await api(`/candidates/${candId}`);
          if (state.uploadCandId === candId) {
            state.uploadCandData = latest;
            renderResumeUploadModal();
          }
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "删除失败");
          btn.disabled = false;
        }
      };
    });
  }

  $("ruFileInput").onchange = (e) => {
    if (e.target.files?.length) uploadFilesForModal(e.target.files);
    e.target.value = "";
  };
  $("ruCloseBtn").onclick = closeResumeUploadModal;
  $("ruDoneBtn").onclick = closeResumeUploadModal;
  $("resumeUploadModal").onclick = (e) => {
    if (e.target === $("resumeUploadModal")) closeResumeUploadModal();
  };

  document.addEventListener("paste", (e) => {
    if ($("resumeUploadModal").classList.contains("hide") || !state.uploadCandId) return;
    const files = Array.from(e.clipboardData?.files || []);
    if (!files.length) return;
    e.preventDefault();
    uploadFilesForModal(files);
  });

  // ==================== 上传简历 · AI 自动识别建档弹窗 ====================

  function openIntakeResumeModal() {
    state.intakeTasks = [];
    $("intakeResumeModal").classList.remove("hide");
    document.body.style.overflow = "hidden";
    renderIntakeResumeModal();
  }

  function closeIntakeResumeModal() {
    $("intakeResumeModal").classList.add("hide");
    $("intakeModalBody").innerHTML = "";
    $("intakeFileInput").value = "";
    if (
      $("candPreviewModal").classList.contains("hide") &&
      $("resumeUploadModal").classList.contains("hide") &&
      $("previewModal").classList.contains("hide")
    ) {
      document.body.style.overflow = "";
    }
  }

  async function uploadIntakeFiles(fileList) {
    if (!fileList || !fileList.length) return;
    const files = Array.from(fileList);
    let okCount = 0;
    const rawJobId = $("jobSelect")?.value;
    const jobId = rawJobId && rawJobId !== "all" ? rawJobId : activeJobForLinks();
    const mimeToExt = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "application/pdf": ".pdf" };

    for (const rawFile of files) {
      let f = rawFile;
      const extMatch = /\.[^.]+$/.exec(f.name || "");
      let ext = extMatch ? extMatch[0].toLowerCase() : "";
      if (!ext && mimeToExt[f.type]) {
        ext = mimeToExt[f.type];
        const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        f = new File([rawFile], `候选人简历_${stamp}${ext}`, { type: f.type });
      }
      const task = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        filename: f.name || "未命名简历",
        size: f.size || 0,
        status: "parsing", // "parsing" | "done" | "error"
        error: "",
        matchedExisting: false,
        candidateId: null,
        code: "",
        method: "",
        model: "",
        warnings: [],
        fields: { name: "", phone: "", education: "", work_years: "" },
        saving: false,
        saved: false,
      };
      state.intakeTasks.unshift(task);
      if (!ALLOWED_RESUME_EXTS.has(ext)) {
        task.status = "error";
        task.error = "不支持该格式，请上传 PDF / Word / 图片 / MD / TXT";
        renderIntakeResumeModal();
        continue;
      }
      if (f.size <= 0) {
        task.status = "error";
        task.error = "文件内容为空，请检查后重试";
        renderIntakeResumeModal();
        continue;
      }
      if (f.size > MAX_RESUME_BYTES) {
        task.status = "error";
        task.error = `文件超过 10 MB（当前 ${fmtBytes(f.size)}）`;
        renderIntakeResumeModal();
        continue;
      }
      renderIntakeResumeModal();

      try {
        const fd = new FormData();
        fd.append("file", f);
        fd.append("job_id", jobId);
        const res = await api("/candidates/upload-resume", { method: "POST", body: fd });
        task.status = "done";
        task.matchedExisting = Boolean(res.matched_existing);
        task.candidateId = res.candidate?.id ?? null;
        task.code = res.candidate?.code || "";
        task.method = res.parsed?.method || "ai";
        task.model = res.parsed?.model || "";
        task.tokenName = res.parsed?.token_name || "";
        task.failoverUsed = Boolean(res.parsed?.failover_used);
        task.warnings = Array.isArray(res.parsed?.warnings) ? res.parsed.warnings : [];
        task.fields = {
          name: res.candidate?.name || "",
          phone: res.candidate?.phone || "",
          education: res.candidate?.education || "",
          work_years: res.candidate?.work_years || "",
        };
        okCount += 1;
      } catch (err) {
        task.status = "error";
        task.error = err.message || "上传或识别失败";
      }
      renderIntakeResumeModal();
    }

    if (okCount > 0) {
      showToast(`已上传并识别 ${okCount} 份简历，候选人列表已同步更新`);
      await refreshAll(true);
    }
  }

  function renderIntakeResumeModal() {
    const body = $("intakeModalBody");
    if (!body) return;
    const isResumeFirst = state.settings?.interview_mode === "resume_first";

    const resultsHtml = state.intakeTasks.length
      ? `<div class="intake-results">
          ${state.intakeTasks
            .map((t) => {
              if (t.status === "parsing") {
                return `<div class="intake-card">
                  <div class="intake-card-head">
                    <div class="intake-card-file">
                      <strong>${esc(t.filename)}</strong>
                      <span class="faint">${fmtBytes(t.size)}</span>
                    </div>
                    <span class="tag tag-blue">AI 正在识别姓名 / 手机号 / 学历 / 工作年限…</span>
                  </div>
                </div>`;
              }
              if (t.status === "error") {
                return `<div class="intake-card is-error">
                  <div class="intake-card-head">
                    <div class="intake-card-file">
                      <strong>${esc(t.filename)}</strong>
                      <span class="faint">${fmtBytes(t.size)}</span>
                    </div>
                    <span class="tag tag-red">上传失败</span>
                  </div>
                  <div style="font-size:12.5px;color:var(--color-danger-text)">${esc(t.error)}</div>
                </div>`;
              }
              const hasWarn = t.warnings.length > 0 || !t.fields.phone;
              const methodTag =
                t.method === "ai"
                  ? `<span class="tag tag-good">AI 识别${t.model ? ` · ${esc(t.model)}` : ""}</span>`
                  : `<span class="tag tag-blue">智能规则识别</span>`;
              const failoverTag = t.failoverUsed ? `<span class="tag tag-purple">故障自动切换</span>` : "";
              return `<div class="intake-card ${hasWarn ? "is-warn" : ""}" data-intake-card="${esc(t.id)}">
                <div class="intake-card-head">
                  <div class="intake-card-file">
                    <strong>${esc(t.filename)}</strong>
                    ${methodTag}
                    ${failoverTag}
                    ${t.matchedExisting ? `<span class="tag tag-purple">已关联同手机号档案</span>` : `<span class="tag">已新建档案</span>`}
                    ${t.code ? `<span class="tag tabular">${esc(t.code)}</span>` : ""}
                  </div>
                  <div style="display:flex;align-items:center;gap:6px">
                    ${t.code ? `<button type="button" class="btn btn-sm" data-intake-copy="${esc(t.code)}">复制面试码</button>` : ""}
                    ${t.candidateId ? `<button type="button" class="btn btn-sm btn-soft" data-intake-detail="${t.candidateId}">查看详情</button>` : ""}
                  </div>
                </div>
                <div class="intake-fields-grid">
                  <label class="intake-field">
                    <span>姓名 *</span>
                    <input class="input" type="text" data-intake-field="name" data-task-id="${esc(t.id)}" value="${esc(t.fields.name)}" placeholder="请输入姓名" maxlength="40">
                  </label>
                  <label class="intake-field">
                    <span>手机号${isResumeFirst ? "（领码核验必填）" : ""}</span>
                    <input class="input" type="tel" data-intake-field="phone" data-task-id="${esc(t.id)}" value="${esc(t.fields.phone)}" placeholder="请输入 11 位手机号" maxlength="20">
                  </label>
                  <label class="intake-field">
                    <span>最高学历</span>
                    <select data-intake-field="education" data-task-id="${esc(t.id)}">
                      <option value=""${!t.fields.education ? " selected" : ""}>未识别 / 留空</option>
                      ${EDU_OPTIONS.map((opt) => `<option value="${esc(opt)}"${t.fields.education === opt ? " selected" : ""}>${esc(opt)}</option>`).join("")}
                      ${t.fields.education && !EDU_OPTIONS.includes(t.fields.education) ? `<option value="${esc(t.fields.education)}" selected>${esc(t.fields.education)}</option>` : ""}
                    </select>
                  </label>
                  <label class="intake-field">
                    <span>工作年限</span>
                    <input class="input" type="text" data-intake-field="work_years" data-task-id="${esc(t.id)}" value="${esc(t.fields.work_years)}" placeholder="例如：5年 / 应届生" maxlength="24">
                  </label>
                </div>
                ${
                  t.warnings.length
                    ? `<div class="intake-warn-list">${t.warnings.map((w) => `<div>• ${esc(w)}</div>`).join("")}</div>`
                    : ""
                }
                <div class="intake-card-foot">
                  <span class="faint">${t.saved ? "已保存最新修改并同步列表 ✓" : "如识别有偏差，可直接修改上方字段后点击保存"}</span>
                  <button type="button" class="btn btn-sm btn-primary" data-intake-save="${esc(t.id)}"${t.saving ? " disabled" : ""}>${t.saving ? "保存中…" : "保存字段修改"}</button>
                </div>
              </div>`;
            })
            .join("")}
        </div>`
      : "";

    body.innerHTML = `
      <div class="ru-dropzone" id="intakeDropzone" role="button" tabindex="0" aria-label="拖拽或点击选择简历文件">
        <div class="ru-drop-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/>
            <line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
        </div>
        <h4 class="ru-drop-title">拖拽简历文件到此处，或点击批量上传</h4>
        <p class="ru-drop-sub">上传后系统将自动通过 AI 提取 <b>姓名、手机号、学历、工作年限</b> 并同步更新到候选人列表。${
          isResumeFirst
            ? "当前已开启「先上传简历」模式，建档后候选人即可凭姓名和手机号在前台获取面试码。"
            : "建档后即使处于开放式模式，候选人用同一姓名和手机号领码也会自动关联本简历。"
        }</p>
        <button class="btn btn-primary" type="button" id="intakePickBtn">
          <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          <span>选择本地简历文件（支持多选）</span>
        </button>
        <div class="ru-drop-formats">
          <span class="ru-fmt-pill rec">PDF（推荐）</span>
          <span class="ru-fmt-pill">DOCX / DOC</span>
          <span class="ru-fmt-pill">MD / TXT</span>
          <span class="ru-fmt-pill">PNG / JPG / WEBP</span>
          <span class="ru-fmt-pill">单文件 ≤ 10 MB</span>
        </div>
      </div>
      ${resultsHtml}
    `;

    const dz = $("intakeDropzone");
    const fileInput = $("intakeFileInput");
    const triggerPick = () => {
      fileInput.value = "";
      fileInput.click();
    };
    $("intakePickBtn").onclick = (e) => {
      e.stopPropagation();
      triggerPick();
    };
    dz.onclick = triggerPick;
    dz.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        triggerPick();
      }
    };
    dz.ondragover = (e) => {
      e.preventDefault();
      dz.classList.add("drag");
    };
    dz.ondragleave = () => dz.classList.remove("drag");
    dz.ondrop = (e) => {
      e.preventDefault();
      dz.classList.remove("drag");
      if (e.dataTransfer?.files?.length) uploadIntakeFiles(e.dataTransfer.files);
    };

    body.querySelectorAll("[data-intake-field]").forEach((el) => {
      const handler = () => {
        const task = state.intakeTasks.find((x) => x.id === el.dataset.taskId);
        if (!task) return;
        task.fields[el.dataset.intakeField] = el.value;
        task.saved = false;
      };
      el.addEventListener("input", handler);
      el.addEventListener("change", handler);
    });

    body.querySelectorAll("[data-intake-save]").forEach((btn) => {
      btn.onclick = async () => {
        const task = state.intakeTasks.find((x) => x.id === btn.dataset.intakeSave);
        if (!task || !task.candidateId) return;
        const name = (task.fields.name || "").trim();
        const phone = (task.fields.phone || "").trim();
        if (!name) {
          showToast("姓名不能为空");
          return;
        }
        task.saving = true;
        renderIntakeResumeModal();
        try {
          await api(`/candidates/${task.candidateId}`, {
            method: "PATCH",
            body: JSON.stringify({
              name,
              phone,
              education: (task.fields.education || "").trim(),
              work_years: (task.fields.work_years || "").trim(),
            }),
          });
          task.saved = true;
          task.warnings = phone ? task.warnings.filter((w) => !w.includes("手机号")) : task.warnings;
          showToast(`已更新「${name}」的基础信息`);
          await refreshAll(true);
        } catch (err) {
          showToast(err.message || "保存失败");
        } finally {
          task.saving = false;
          renderIntakeResumeModal();
        }
      };
    });

    body.querySelectorAll("[data-intake-copy]").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.intakeCopy || "");
          showToast(`已复制面试码 ${btn.dataset.intakeCopy}`);
        } catch {
          showToast("复制失败，请手动复制");
        }
      };
    });

    body.querySelectorAll("[data-intake-detail]").forEach((btn) => {
      btn.onclick = () => {
        const id = Number(btn.dataset.intakeDetail);
        closeIntakeResumeModal();
        goDetail(id);
      };
    });
  }

  $("intakeFileInput").onchange = (e) => {
    if (e.target.files?.length) uploadIntakeFiles(e.target.files);
    e.target.value = "";
  };
  $("intakeCloseBtn").onclick = closeIntakeResumeModal;
  $("intakeDoneBtn").onclick = closeIntakeResumeModal;
  $("intakeResumeModal").onclick = (e) => {
    if (e.target === $("intakeResumeModal")) closeIntakeResumeModal();
  };

  document.addEventListener("paste", (e) => {
    if ($("intakeResumeModal").classList.contains("hide")) return;
    const files = Array.from(e.clipboardData?.files || []);
    if (!files.length) return;
    e.preventDefault();
    uploadIntakeFiles(files);
  });

  // ==================== 系统设置页（岗位管理 + 面试入口模式） ====================

  const JOB_STATUS_META = {
    active: { label: "招聘中", cls: "tag-good" },
    draft: { label: "草稿", cls: "tag-warn" },
    archived: { label: "已归档", cls: "" },
  };

  function suggestSlugClient(title) {
    const t = String(title || "").trim();
    const ascii = t
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    if (ascii.length >= 2) return ascii;
    const map = [
      [/产品经理|产品/i, "ai-pm"],
      [/前端|web|react|vue/i, "frontend-dev"],
      [/后端|服务端|全栈|node|java|go|python/i, "backend-dev"],
      [/算法|大模型|agent/i, "ai-engineer"],
      [/设计|ui|ux|视觉/i, "product-designer"],
      [/销售|客户成功|bd|商务/i, "sales-bd"],
      [/内容|新媒体|编辑|文案/i, "content-growth"],
      [/市场|品牌|投放|增长|营销/i, "marketing-growth"],
      [/数据|分析/i, "data-analyst"],
      [/项目经理|项目|交付/i, "project-manager"],
      [/运营/i, "operations"],
      [/hr|招聘|人力/i, "hr-recruiter"],
    ];
    for (const [re, slug] of map) {
      if (re.test(t)) return slug;
    }
    return "";
  }

  function suggestPrefixClient(slug) {
    const letters = String(slug || "")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 4);
    return letters.length >= 2 ? letters : "JOB";
  }

  function renderJobsPanelHtml(canEdit) {
    const jobs = state.jobs || [];
    if (state.jobsBackendOutdated) {
      return `
        <section class="ph-panel">
          <div class="ph-panel-body">
            <div class="err-banner">当前线上后端尚未同步「岗位管理与独立页面（008 迁移）」接口，请更新并重启后端服务后再使用岗位管理功能。</div>
          </div>
        </section>`;
    }

    const cardsHtml = jobs.length
      ? jobs
          .map((j) => {
            const sm = JOB_STATUS_META[j.status] || JOB_STATUS_META.active;
            const pageUrl = `${location.origin}/${j.id}`;
            return `
              <article class="job-card ${j.status === "archived" ? "is-archived" : ""}">
                <div class="job-card-head">
                  <div>
                    <div class="job-card-title-row">
                      <strong>${esc(j.title)}</strong>
                      <span class="tag ${sm.cls}">${sm.label}</span>
                      ${j.is_default ? `<span class="tag tag-blue">默认岗位</span>` : ""}
                      ${j.generated_by_ai ? `<span class="tag tag-purple">AI 生成</span>` : ""}
                      ${j.page_mode === "custom_html" ? `<span class="tag">自定义 HTML</span>` : ""}
                    </div>
                    <div class="job-card-meta">
                      ${j.department ? `<span>${esc(j.department)}</span>` : ""}
                      ${j.location ? `<span>· ${esc(j.location)}</span>` : ""}
                      <span>· ${esc(j.employment_type || "全职")}</span>
                      <span>· 面试码前缀 <b>${esc(j.code_prefix || "GEO")}-</b></span>
                      <span>· 面试官：${esc(j.host_name || "招聘负责人")}</span>
                    </div>
                  </div>
                </div>

                <p class="job-card-summary">${esc(j.summary || "暂未填写岗位简介，点击「岗位设置」可完善 JD、AI 提示词与前台页面文案。")}</p>

                <div class="job-route-box">
                  <code title="${esc(pageUrl)}">${esc(pageUrl)}</code>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                    <button type="button" class="btn btn-sm" data-job-copy="${esc(j.id)}">复制链接</button>
                    <a class="btn btn-sm" href="/i/${encodeURIComponent(j.id)}/brief.md${j.status !== "active" ? "?preview=1" : ""}" target="_blank" rel="noopener">协议 ↗</a>
                  </div>
                </div>

                <div class="job-metrics-strip">
                  <div class="job-metric-cell">
                    <span>候选人总数</span>
                    <strong>${j.candidate_count ?? 0}</strong>
                  </div>
                  <div class="job-metric-cell">
                    <span>已完成初面</span>
                    <strong>${j.submitted_count ?? 0}</strong>
                  </div>
                  <div class="job-metric-cell">
                    <span>优先约面</span>
                    <strong style="color:var(--color-good)">${j.priority_count ?? 0}</strong>
                  </div>
                </div>

                <div class="job-card-foot">
                  <span class="faint">${j.updated_by ? `${esc(j.updated_by)} 更新于 ${fmtFull(j.updated_at)}` : `协议 v${esc(j.brief_version || "1.0")}`}</span>
                  <div class="job-card-actions">
                    <button type="button" class="btn btn-sm" data-job-preview="${esc(j.id)}">预览前台页</button>
                    ${
                      canEdit
                        ? `<button type="button" class="btn btn-sm" data-job-clone="${esc(j.id)}">克隆新建</button>
                           <button type="button" class="btn btn-sm btn-primary" data-job-edit="${esc(j.id)}">岗位设置</button>
                           ${
                             !j.is_default && j.id !== "geo-ops" && (j.candidate_count ?? 0) === 0
                               ? `<button type="button" class="btn btn-sm btn-danger" data-job-del="${esc(j.id)}">删除</button>`
                               : ""
                           }`
                        : `<button type="button" class="btn btn-sm" data-job-edit="${esc(j.id)}">查看配置</button>`
                    }
                  </div>
                </div>
              </article>`;
          })
          .join("")
      : `<div class="empty-state"><strong>暂无招聘岗位</strong>点击右上角「AI 一键生成新岗位」或「基于模板新建」快速创建。</div>`;

    return `
      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h2>岗位管理与前台页面配置 <span class="ph-count">${jobs.length}</span></h2>
            <p>集中管理每个岗位的 JD、岗位说明、AI 面试提示词、评分规则与独立候选人前台页面，支持模板复用与 AI 一键生成</p>
          </div>
          ${
            canEdit
              ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                   <button type="button" class="btn btn-sm" id="jobCreateTemplateBtn">+ 基于模板新建岗位</button>
                   <button type="button" class="btn btn-sm btn-ai" id="jobCreateAiBtn">✨ AI 一键生成新岗位</button>
                 </div>`
              : `<span class="tag">只读视图（仅超级管理员可新增与编辑）</span>`
          }
        </div>
        <div class="ph-panel-body">
          <div class="jobs-grid">${cardsHtml}</div>
        </div>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h3>两种新增岗位方式说明</h3>
            <p>无论快速复制现有模板，还是粘贴一段岗位说明由 AI 全自动生成，都会自动拥有独立 URL、面试协议与评分链路</p>
          </div>
        </div>
        <div class="ph-panel-body">
          <div class="settings-info-grid">
            <div class="settings-info-card">
              <strong>方式一：基于现有模板新建</strong>
              <p>克隆「GEO 运营」或任意已有岗位的完整前台模板与面试协议，按新岗位逐项微调 JD、提示词与页面文案，零排版成本。</p>
            </div>
            <div class="settings-info-card">
              <strong>方式二：AI 基于模板 + 岗位说明一键生成</strong>
              <p>只需填写新岗位名称与岗位说明/JD 要点，系统调用 AI 自动生成结构化 JD、10 题专属面试协议、评分指引及独立前台页面。</p>
            </div>
            <div class="settings-info-card">
              <strong>独立路由与数据隔离</strong>
              <p>每个岗位自动分配 <code>/{slug}</code> 前台页、<code>/i/{slug}/brief.md</code> 协议与专属面试码前缀，顶部岗位下拉框一键切换筛选。</p>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderSettingsView() {
    const root = $("settingsView");
    if (!root) return;
    const s = state.settings || { interview_mode: "open", can_edit: false };
    const draft = state.settingsDraftMode || s.interview_mode || "open";
    const canEdit = Boolean((s.can_edit || isSuperAdmin()) && !s.backend_outdated);
    const canEditJobs = Boolean((state.jobsCanEdit || isSuperAdmin()) && !state.jobsBackendOutdated);
    const dirty = draft !== s.interview_mode;
    const activeTab = state.settingsSubTab === "mode" ? "mode" : "jobs";
    const defaultSlug = activeJobForLinks();
    const publicUrl = `${location.origin}/${defaultSlug}`;

    const modePanelsHtml = `
        <section class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>面试入口模式设置</h2>
              <p>灵活切换「先上传简历」与「开放式面试」两种规则，保存后前台候选人领码页立即生效</p>
            </div>
            <span class="tag ${s.interview_mode === "resume_first" ? "tag-good" : "tag-blue"}">
              当前生效：${s.interview_mode === "resume_first" ? "先上传简历模式" : "开放式面试模式"}
            </span>
          </div>

          <div class="ph-panel-body">
            ${
              s.backend_outdated
                ? `<div class="err-banner">当前线上后端服务尚未同步本次系统设置与 AI 简历建档接口（006 迁移），请更新并重启后端服务后即可切换模式并使用「上传简历」。</div>`
                : !canEdit
                  ? `<div class="err-banner" style="background:#f5f7fa;border-color:var(--color-line);color:var(--color-sub)">当前为只读视图，仅超级管理员可切换面试入口模式；HR 可正常使用「上传简历」功能。</div>`
                  : ""
            }

            <div class="settings-mode-grid">
              <button type="button" class="mode-card ${draft === "resume_first" ? "is-selected" : ""} ${!canEdit ? "is-readonly" : ""}" data-select-mode="resume_first"${!canEdit ? " disabled" : ""}>
                <div class="mode-card-top">
                  <div class="mode-card-title">
                    <span class="mode-card-radio" aria-hidden="true"></span>
                    <strong>模式一：先上传简历（定向邀约）</strong>
                  </div>
                  ${s.interview_mode === "resume_first" ? `<span class="tag tag-good">当前生效</span>` : `<span class="tag">精准筛选</span>`}
                </div>
                <p class="mode-card-desc">由 HR 在「候选人列表」先上传候选人简历，AI 自动识别关键信息并建档；候选人仅在简历建档后，方可在前台凭 <b>姓名 + 手机号</b> 获取专属面试码。</p>
                <ol class="mode-flow-steps">
                  <li><span class="mode-flow-num">1</span><span>HR 上传简历，AI 自动提取 <b>姓名、手机号、学历、工作年限</b> 并同步至候选人列表</span></li>
                  <li><span class="mode-flow-num">2</span><span>候选人打开招聘页，输入简历上的 <b>姓名 + 11 位手机号</b> 核验身份</span></li>
                  <li><span class="mode-flow-num">3</span><span>核验通过后发放专属面试码；未上传简历的访客无法领码，杜绝无效提交</span></li>
                </ol>
                <div class="mode-card-foot">
                  <span>适用场景：Boss直聘/猎聘等渠道先初筛简历，再定向发 AI 初面</span>
                </div>
              </button>

              <button type="button" class="mode-card ${draft === "open" ? "is-selected" : ""} ${!canEdit ? "is-readonly" : ""}" data-select-mode="open"${!canEdit ? " disabled" : ""}>
                <div class="mode-card-top">
                  <div class="mode-card-title">
                    <span class="mode-card-radio" aria-hidden="true"></span>
                    <strong>模式二：开放式面试（自由领码）</strong>
                  </div>
                  ${s.interview_mode === "open" ? `<span class="tag tag-blue">当前生效</span>` : `<span class="tag">零门槛</span>`}
                </div>
                <p class="mode-card-desc">无需提前上传简历，任何候选人打开招聘页后，直接输入自己的 <b>姓名 + 11 位手机号</b> 即可立即生成专属面试码并开始 10 题 AI 初面。</p>
                <ol class="mode-flow-steps">
                  <li><span class="mode-flow-num">1</span><span>候选人直接访问公开招聘页，填写 <b>姓名 + 手机号</b> 即可秒领面试码</span></li>
                  <li><span class="mode-flow-num">2</span><span>如 HR 提前上传过同姓名与手机号的简历，系统仍会自动关联同一份档案</span></li>
                  <li><span class="mode-flow-num">3</span><span>提交初面后自动进入 AI 评分队列，HR 也可随时在列表中补充上传简历</span></li>
                </ol>
                <div class="mode-card-foot">
                  <span>适用场景：公众号推文、社群传播、官网直招等广撒网引流场景</span>
                </div>
              </button>
            </div>

            <div class="settings-save-bar">
              <span class="faint">${
                s.updated_by
                  ? `最近由 ${esc(s.updated_by)} 更新于 ${fmtFull(s.updated_at)}`
                  : "使用默认配置（开放式面试模式）"
              }</span>
              <div style="display:flex;align-items:center;gap:8px">
                <button type="button" class="btn" id="settingsGoUploadBtn">前往上传简历</button>
                ${
                  canEdit
                    ? `<button type="button" class="btn btn-primary" id="settingsSaveBtn"${!dirty || state.settingsSaving ? " disabled" : ""}>${
                        state.settingsSaving ? "保存中…" : dirty ? "保存并立即生效" : "当前配置已生效"
                      }</button>`
                    : ""
                }
              </div>
            </div>
          </div>
        </section>

        <section class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h3>AI 模型与 Token 智能切换</h3>
              <p>统一管理 DeepSeek、OpenAI 兼容接口与 Anthropic 模型密钥，主模型异常时自动切换至备用模型</p>
            </div>
            ${
              isSuperAdmin()
                ? `<button type="button" class="btn btn-sm btn-primary" id="settingsGoTokensBtn">进入 Token管理 →</button>`
                : `<span class="tag">仅管理员可管理</span>`
            }
          </div>
          <div class="ph-panel-body">
            <div class="settings-info-grid">
              <div class="settings-info-card">
                <strong>当前启用模型线路</strong>
                <p>${
                  s.ai_summary?.active_token_count > 0
                    ? `已启用 <b>${s.ai_summary.active_token_count}</b> 条线路，主用：<code>${esc(s.ai_summary.primary_model || "-")}</code>`
                    : `尚未配置后台 Token，当前回落环境变量：<code>${esc(s.ai_summary?.env_fallback?.model || "系统默认")}</code>`
                }</p>
              </div>
              <div class="settings-info-card">
                <strong>智能容灾切换</strong>
                <p>${
                  s.ai_summary?.failover_enabled !== false
                    ? "已开启：主模型限流、余额不足、超时或报错时自动顺延切换到下一优先级模型。"
                    : "已关闭：仅使用优先级最高的单条启用线路。"
                }</p>
              </div>
              <div class="settings-info-card">
                <strong>统一 AI 能力接入</strong>
                <p>初面 11 维度自动评分、简历四字段识别及岗位一键生成均已统一接入 Token 路由引擎。</p>
              </div>
            </div>
          </div>
        </section>

        <section class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h3>统一身份规则与候选人入口</h3>
              <p>前台领码字段已统一简化为「姓名 + 手机号」，确保两种模式之间无缝切换</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <button type="button" class="btn btn-sm" id="settingsCopyUrlBtn">复制候选人招聘页链接</button>
              <a class="btn btn-sm btn-soft" href="/${encodeURIComponent(defaultSlug)}" target="_blank" rel="noopener">预览候选人页 ↗</a>
            </div>
          </div>
          <div class="ph-panel-body">
            <div class="settings-info-grid">
              <div class="settings-info-card">
                <strong>统一凭「姓名 + 手机号」核验</strong>
                <p>不再区分微信号与手机号，自动兼容 +86、空格与短横线，手机号全程 AES-256-GCM 加密存储。</p>
              </div>
              <div class="settings-info-card">
                <strong>AI 自动识别 4 项核心简历字段</strong>
                <p>支持 PDF、DOCX、TXT、MD 及图片简历，上传后自动抽取姓名、手机号、学历与工作年限并写入候选人列表。</p>
              </div>
              <div class="settings-info-card">
                <strong>重复领码自动找回</strong>
                <p>简历建档后的候选人若更换设备或清空缓存，再次输入相同姓名与手机号可找回原面试码，避免重复记录。</p>
              </div>
            </div>
          </div>
        </section>
    `;

    root.innerHTML = `
      <div class="settings-wrap">
        <div class="settings-subbar">
          <div class="settings-subtabs" role="tablist" aria-label="系统设置模块切换">
            <button type="button" class="settings-subtab ${activeTab === "jobs" ? "on" : ""}" data-settings-tab="jobs">
              <span>岗位管理</span>
              <em>${(state.jobs || []).length}</em>
            </button>
            <button type="button" class="settings-subtab ${activeTab === "mode" ? "on" : ""}" data-settings-tab="mode">
              <span>面试入口模式</span>
              <em>${s.interview_mode === "resume_first" ? "先传简历" : "开放式"}</em>
            </button>
          </div>
          ${
            activeTab === "jobs" && canEditJobs
              ? `<span class="faint">提示：新增或修改岗位后立即生效，无需重启服务</span>`
              : ""
          }
        </div>

        ${activeTab === "jobs" ? renderJobsPanelHtml(canEditJobs) : modePanelsHtml}
      </div>
    `;

    root.querySelectorAll("[data-settings-tab]").forEach((btn) => {
      btn.onclick = () => {
        state.settingsSubTab = btn.dataset.settingsTab;
        renderSettingsView();
      };
    });

    if (activeTab === "jobs") {
      const btnAi = $("jobCreateAiBtn");
      if (btnAi) btnAi.onclick = () => openJobCreateModal("ai", "geo-ops");
      const btnTpl = $("jobCreateTemplateBtn");
      if (btnTpl) btnTpl.onclick = () => openJobCreateModal("template", "geo-ops");

      root.querySelectorAll("[data-job-copy]").forEach((btn) => {
        btn.onclick = async () => {
          const url = `${location.origin}/${btn.dataset.jobCopy}`;
          try {
            await navigator.clipboard.writeText(url);
            showToast("已复制岗位招聘页链接");
          } catch {
            showToast(url);
          }
        };
      });
      root.querySelectorAll("[data-job-preview]").forEach((btn) => {
        btn.onclick = () => {
          const j = (state.jobs || []).find((x) => x.id === btn.dataset.jobPreview);
          if (j) openJobPreviewModal(j);
        };
      });
      root.querySelectorAll("[data-job-clone]").forEach((btn) => {
        btn.onclick = () => openJobCreateModal("template", btn.dataset.jobClone);
      });
      root.querySelectorAll("[data-job-edit]").forEach((btn) => {
        btn.onclick = () => openJobStudioModal(btn.dataset.jobEdit, "basic");
      });
      root.querySelectorAll("[data-job-del]").forEach((btn) => {
        btn.onclick = async () => {
          const slug = btn.dataset.jobDel;
          const j = (state.jobs || []).find((x) => x.id === slug);
          if (!j) return;
          if (!confirm(`确定删除岗位「${j.title}（/${j.id}）」吗？删除后该前台页面与面试协议将立即下线。`)) return;
          try {
            await api(`/jobs/${encodeURIComponent(slug)}`, { method: "DELETE" });
            showToast(`已删除岗位「${j.title}」`);
            await Promise.all([loadJobs(), loadStats()]);
          } catch (err) {
            showToast(err.message || "删除岗位失败");
          }
        };
      });
      return;
    }

    root.querySelectorAll("[data-select-mode]").forEach((btn) => {
      btn.onclick = () => {
        if (!canEdit) return;
        state.settingsDraftMode = btn.dataset.selectMode;
        renderSettingsView();
      };
    });

    const saveBtn = $("settingsSaveBtn");
    if (saveBtn) {
      saveBtn.onclick = async () => {
        state.settingsSaving = true;
        renderSettingsView();
        try {
          const updated = await api("/settings", {
            method: "PATCH",
            body: JSON.stringify({ interview_mode: state.settingsDraftMode }),
          });
          state.settings = updated;
          state.settingsDraftMode = updated.interview_mode;
          syncModeIndicators(updated.interview_mode);
          showToast(
            updated.interview_mode === "resume_first"
              ? "已切换为「先上传简历」模式，前台立即生效"
              : "已切换为「开放式面试」模式，前台立即生效",
          );
        } catch (err) {
          showToast(err.message || "保存系统设置失败");
        } finally {
          state.settingsSaving = false;
          renderSettingsView();
        }
      };
    }

    const goTokensBtn = $("settingsGoTokensBtn");
    if (goTokensBtn) goTokensBtn.onclick = () => goTokens();

    const goUpload = $("settingsGoUploadBtn");
    if (goUpload) goUpload.onclick = () => goList().then(() => openIntakeResumeModal());

    const copyBtn = $("settingsCopyUrlBtn");
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(publicUrl);
          showToast("已复制候选人招聘页链接");
        } catch {
          showToast(publicUrl);
        }
      };
    }
  }

  // ==================== 岗位新建向导（模板新建 / AI 一键生成） ====================

  function openJobCreateModal(mode = "ai", templateJobId = "geo-ops") {
    state.jobCreateMode = mode === "template" ? "template" : "ai";
    state.jobCreateTemplateId = templateJobId || "geo-ops";
    state.jobCreateBusy = false;
    state.jobCreateErr = "";
    state.jobCreateAiResult = null;
    $("jobCreateModal").classList.remove("hide");
    document.body.style.overflow = "hidden";
    renderJobCreateModal();
  }

  function closeJobCreateModal() {
    $("jobCreateModal").classList.add("hide");
    state.jobCreateBusy = false;
    if ($("jobStudioModal").classList.contains("hide") && $("jobPreviewModal").classList.contains("hide")) {
      document.body.style.overflow = "";
    }
  }

  function renderJobCreateModal(preserveValues = null) {
    const body = $("jobCreateBody");
    const jobs = state.jobs.length ? state.jobs : [{ id: "geo-ops", title: "GEO 运营" }];
    const mode = state.jobCreateMode;
    const tplOptions = jobs
      .map(
        (j) =>
          `<option value="${esc(j.id)}"${j.id === state.jobCreateTemplateId ? " selected" : ""}>${esc(j.title)}（/${esc(j.id)}）</option>`,
      )
      .join("");
    const aiRes = state.jobCreateAiResult;
    const v = preserveValues || {};

    $("jobCreateModalTitle").textContent = mode === "ai" ? "✨ AI 一键生成新岗位（含 JD / 提示词 / 前台页面）" : "基于现有模板新建岗位";

    body.innerHTML = `
      <div class="job-create-modes">
        <button type="button" class="job-mode-choice ${mode === "ai" ? "is-active" : ""}" data-jc-mode="ai"${state.jobCreateBusy ? " disabled" : ""}>
          <div class="job-mode-choice-head">
            <strong>✨ 方式二：AI 基于模板 + 岗位说明一键生成</strong>
            <span class="tag tag-purple">推荐</span>
          </div>
          <p>只需输入新岗位名称与 JD 说明，AI 基于现有模板自动生成完整岗位职责、10 题专属面试提示词、评分指引与独立前台页面。</p>
        </button>

        <button type="button" class="job-mode-choice ${mode === "template" ? "is-active" : ""}" data-jc-mode="template"${state.jobCreateBusy ? " disabled" : ""}>
          <div class="job-mode-choice-head">
            <strong>方式一：基于现有模板克隆并手动改文案</strong>
            <span class="tag">快速复用</span>
          </div>
          <p>完整复用「GEO 运营」或任意已有岗位的候选人页面模板与面试协议结构，创建后直接进入岗位配置工作台逐项改文案。</p>
        </button>
      </div>

      ${
        mode === "ai"
          ? `<div class="job-ai-banner">
               <span>✨</span>
               <div><strong>AI 智能建岗引擎</strong>：自动读取参考模板的前台结构与 <code>jobai.interview.v1</code> 面试协议规范，结合你填写的岗位说明一次性生成结构化配置，生成后支持先预览再创建或继续微调。</div>
             </div>`
          : ""
      }

      <form id="jobCreateForm" style="display:grid;gap:14px">
        <div class="form-grid-2">
          <label class="form-field">
            <span>新岗位名称 *</span>
            <input class="input" id="jcTitle" type="text" placeholder="例如：AI 产品经理 / 前端研发工程师 / 内容增长专家" value="${esc(v.title || "")}" required maxlength="60">
          </label>
          <label class="form-field">
            <span>参考 / 克隆模板岗位</span>
            <select id="jcTemplate">${tplOptions}</select>
          </label>
          <label class="form-field">
            <span>独立页面路径 Slug${mode === "ai" ? "（可留空由 AI 自动生成）" : " *"}</span>
            <input class="input" id="jcSlug" type="text" placeholder="例如：ai-pm（小写字母、数字、短横线）" value="${esc(v.slug || "")}"${mode === "template" ? " required" : ""} maxlength="48">
            <div class="job-url-preview">前台地址：<code id="jcUrlPreview">${esc(location.origin)}/${esc(v.slug || "your-slug")}</code></div>
          </label>
          <label class="form-field">
            <span>面试码前缀（2–6 位大写字母）</span>
            <input class="input" id="jcPrefix" type="text" placeholder="例如：PM / DEV / MKT" value="${esc(v.prefix || "")}" maxlength="6">
            <div class="job-url-preview">面试码样式：<code id="jcPrefixPreview">${esc((v.prefix || "JOB").toUpperCase())}-8K2M9A</code></div>
          </label>
          <label class="form-field">
            <span>面试官称呼</span>
            <input class="input" id="jcHostName" type="text" placeholder="默认：招聘负责人" value="${esc(v.hostName || "招聘负责人")}" maxlength="40">
          </label>
          <label class="form-field">
            <span>面试官头衔</span>
            <input class="input" id="jcHostTitle" type="text" placeholder="JobAI 招聘团队负责人" value="${esc(v.hostTitle || "JobAI 招聘团队负责人")}" maxlength="120">
          </label>
          <label class="form-field">
            <span>部门 / 地点（可选）</span>
            <input class="input" id="jcDept" type="text" placeholder="例如：产品研发部" value="${esc(v.dept || "")}" maxlength="60">
          </label>
          <label class="form-field">
            <span>创建后发布状态</span>
            <select id="jcStatus">
              <option value="active"${(v.status || "active") === "active" ? " selected" : ""}>立即开放招聘（active，前台可直接访问）</option>
              <option value="draft"${v.status === "draft" ? " selected" : ""}>保存为草稿（draft，仅管理员可预览）</option>
            </select>
          </label>
        </div>

        ${
          mode === "ai"
            ? `<label class="form-field">
                 <span>新岗位说明 / JD 要点 / 招聘要求 *</span>
                 <textarea class="note-box" id="jcDesc" style="min-height:130px" required placeholder="请粘贴或口语化描述这个岗位要做什么、看重哪些能力、希望候选人用 AI 解决什么问题。&#10;例如：招聘 AI 产品经理，负责JobAI 监测平台与内容工作流产品的需求规划、原型设计和客户落地；要求深度用过 Claude/Cursor/Dify，有 B 端 SaaS 或 AI Agent 实战作品，懂增长或数据分析加分…">${esc(v.desc || "")}</textarea>
               </label>`
            : `<label class="form-field">
                 <span>岗位一句话简介（可选，将同步到前台首屏开场与 SEO 描述）</span>
                 <textarea class="note-box" id="jcSummary" style="min-height:74px" placeholder="例如：负责公司 AI SaaS 产品从 0 到 1 的需求规划、工作流设计与客户价值落地。">${esc(v.summary || "")}</textarea>
               </label>`
        }

        ${
          aiRes
            ? `<div class="studio-card" style="background:#f8faff;border-color:#c6d9ff">
                 <div class="studio-card-head">
                   <div>
                     <h4>✨ AI 已生成完整岗位方案预览</h4>
                     <p>生成引擎：<code>${esc(aiRes.model)}</code>${aiRes.token_name ? `（${esc(aiRes.token_name)}）` : ""} · 路径 <code>/${esc(aiRes.draft.id)}</code> · 前缀 <code>${esc(aiRes.draft.code_prefix)}-</code></p>
                   </div>
                   <span class="tag ${aiRes.method === "ai" ? "tag-good" : "tag-warn"}">${aiRes.method === "ai" ? "AI 定制生成" : "模板智能适配"}</span>
                 </div>
                 ${aiRes.warning ? `<div class="intake-warn-list" style="margin:0">${esc(aiRes.warning)}</div>` : ""}
                 <div style="font-size:12.5px;color:var(--color-ink);display:grid;gap:6px">
                   <div><strong>首屏主标题：</strong>${esc(aiRes.draft.page_config?.hero_title || "")}</div>
                   <div><strong>岗位简介：</strong>${esc(aiRes.draft.summary || "")}</div>
                   <div><strong>已生成内容：</strong>${(aiRes.draft.page_config?.responsibilities || []).length} 条岗位职责 · ${(aiRes.draft.page_config?.qualifications || []).length} 条任职要求 · 10 题专属 AI 初面协议 · 后台评分补充指引 · ${(aiRes.draft.page_config?.faqs || []).length} 条定制 FAQ</div>
                 </div>
               </div>`
            : ""
        }

        <div class="form-err" id="jcErr" role="alert">${esc(state.jobCreateErr || "")}</div>

        <div class="modal-form-foot" style="padding-top:6px;border-top:1px solid var(--color-line)">
          <button type="button" class="btn" id="jcCancelBtn"${state.jobCreateBusy ? " disabled" : ""}>取消</button>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${
              mode === "ai"
                ? `<button type="button" class="btn" id="jcAiPreviewBtn"${state.jobCreateBusy ? " disabled" : ""}>${
                    state.jobCreateBusy ? "AI 生成中（约 10–30 秒）…" : aiRes ? "重新 AI 生成预览" : "✨ 先 AI 生成预览"
                  }</button>
                   <button type="submit" class="btn btn-ai" id="jcSubmitBtn"${state.jobCreateBusy ? " disabled" : ""}>${
                     state.jobCreateBusy
                       ? "处理中…"
                       : aiRes
                         ? "确认创建并进入岗位设置 →"
                         : "✨ AI 一键生成并立即创建 →"
                   }</button>`
                : `<button type="submit" class="btn btn-primary" id="jcSubmitBtn"${state.jobCreateBusy ? " disabled" : ""}>${
                    state.jobCreateBusy ? "创建中…" : "基于模板创建并进入岗位设置 →"
                  }</button>`
            }
          </div>
        </div>
      </form>
    `;

    const captureForm = () => ({
      title: $("jcTitle")?.value || "",
      slug: $("jcSlug")?.value || "",
      prefix: $("jcPrefix")?.value || "",
      hostName: $("jcHostName")?.value || "",
      hostTitle: $("jcHostTitle")?.value || "",
      dept: $("jcDept")?.value || "",
      status: $("jcStatus")?.value || "active",
      desc: $("jcDesc")?.value || "",
      summary: $("jcSummary")?.value || "",
    });

    body.querySelectorAll("[data-jc-mode]").forEach((btn) => {
      btn.onclick = () => {
        const cur = captureForm();
        state.jobCreateMode = btn.dataset.jcMode;
        state.jobCreateErr = "";
        renderJobCreateModal(cur);
      };
    });

    const slugInput = $("jcSlug");
    const prefixInput = $("jcPrefix");
    const titleInput = $("jcTitle");
    const descInput = $("jcDesc");
    const tplSelect = $("jcTemplate");
    const invalidateAiDraftIfNeeded = () => {
      if (!state.jobCreateAiResult) return;
      state.jobCreateAiResult = null;
      const submitBtn = $("jcSubmitBtn");
      if (submitBtn && state.jobCreateMode === "ai") submitBtn.textContent = "✨ AI 一键生成并立即创建 →";
      const previewBtn = $("jcAiPreviewBtn");
      if (previewBtn) previewBtn.textContent = "✨ 先 AI 生成预览";
    };
    if (tplSelect) {
      tplSelect.onchange = () => {
        state.jobCreateTemplateId = tplSelect.value;
        invalidateAiDraftIfNeeded();
      };
    }
    if (descInput) descInput.addEventListener("input", invalidateAiDraftIfNeeded);

    const syncPreviews = () => {
      const s = (slugInput?.value || "").trim().toLowerCase() || "your-slug";
      const p = (prefixInput?.value || suggestPrefixClient(s)).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6) || "JOB";
      if ($("jcUrlPreview")) $("jcUrlPreview").textContent = `${location.origin}/${s}`;
      if ($("jcPrefixPreview")) $("jcPrefixPreview").textContent = `${p}-8K2M9A`;
    };
    if (slugInput) slugInput.oninput = syncPreviews;
    if (prefixInput) prefixInput.oninput = syncPreviews;
    if (titleInput) {
      titleInput.oninput = () => {
        invalidateAiDraftIfNeeded();
        if (!slugInput.dataset.touched && !slugInput.value.trim()) {
          const sug = suggestSlugClient(titleInput.value);
          if (sug) {
            slugInput.value = sug;
            if (!prefixInput.dataset.touched && !prefixInput.value.trim()) {
              prefixInput.value = suggestPrefixClient(sug);
            }
            syncPreviews();
          }
        }
      };
    }
    if (slugInput) slugInput.addEventListener("input", () => { slugInput.dataset.touched = "1"; });
    if (prefixInput) prefixInput.addEventListener("input", () => { prefixInput.dataset.touched = "1"; });

    $("jcCancelBtn").onclick = closeJobCreateModal;

    const aiPreviewBtn = $("jcAiPreviewBtn");
    if (aiPreviewBtn) {
      aiPreviewBtn.onclick = async () => {
        const vals = captureForm();
        if (!vals.title.trim()) {
          state.jobCreateErr = "请先填写新岗位名称";
          renderJobCreateModal(vals);
          return;
        }
        if (vals.desc.trim().length < 8) {
          state.jobCreateErr = "请填写至少 8 字的新岗位说明或 JD 要点";
          renderJobCreateModal(vals);
          return;
        }
        state.jobCreateBusy = true;
        state.jobCreateErr = "";
        renderJobCreateModal(vals);
        try {
          const res = await api("/jobs/ai-generate", {
            method: "POST",
            body: JSON.stringify({
              title: vals.title.trim(),
              slug: vals.slug.trim() || undefined,
              code_prefix: vals.prefix.trim() || undefined,
              department: vals.dept.trim() || undefined,
              host_name: vals.hostName.trim() || undefined,
              host_title: vals.hostTitle.trim() || undefined,
              description: vals.desc.trim(),
              template_job_id: state.jobCreateTemplateId,
              auto_create: false,
              status: vals.status,
            }),
          });
          state.jobCreateAiResult = res;
          vals.slug = vals.slug.trim() || res.draft.id;
          vals.prefix = vals.prefix.trim() || res.draft.code_prefix;
          showToast(res.method === "ai" ? `AI 已生成「${res.draft.title}」完整岗位方案` : "已基于模板智能适配生成方案");
        } catch (err) {
          state.jobCreateErr = err.message || "AI 生成失败，请稍后重试";
        } finally {
          state.jobCreateBusy = false;
          renderJobCreateModal(vals);
        }
      };
    }

    $("jobCreateForm").onsubmit = async (e) => {
      e.preventDefault();
      const vals = captureForm();
      state.jobCreateErr = "";

      if (mode === "template") {
        if (!vals.title.trim() || !vals.slug.trim()) {
          state.jobCreateErr = "请填写岗位名称和页面路径 Slug";
          renderJobCreateModal(vals);
          return;
        }
        state.jobCreateBusy = true;
        renderJobCreateModal(vals);
        try {
          const r = await api("/jobs", {
            method: "POST",
            body: JSON.stringify({
              id: vals.slug.trim().toLowerCase(),
              title: vals.title.trim(),
              code_prefix: vals.prefix.trim() || undefined,
              status: vals.status,
              department: vals.dept.trim(),
              host_name: vals.hostName.trim() || undefined,
              host_title: vals.hostTitle.trim() || undefined,
              summary: vals.summary.trim(),
              template_job_id: state.jobCreateTemplateId,
              page_mode: "template",
              generated_by_ai: false,
            }),
          });
          closeJobCreateModal();
          showToast(`已基于模板创建岗位「${r.job.title}」`);
          await Promise.all([loadJobs(), loadStats()]);
          openJobStudioModal(r.job.id, "jd");
        } catch (err) {
          state.jobCreateErr = err.message || "创建岗位失败";
          state.jobCreateBusy = false;
          renderJobCreateModal(vals);
        }
        return;
      }

      // AI Mode Submit: either commit existing AI preview draft or one-click generate & create
      if (state.jobCreateAiResult?.draft) {
        const d = state.jobCreateAiResult.draft;
        const finalSlug = (vals.slug.trim() || d.id).toLowerCase();
        const finalPrefix = (vals.prefix.trim() || d.code_prefix).toUpperCase();
        state.jobCreateBusy = true;
        renderJobCreateModal(vals);
        try {
          const r = await api("/jobs", {
            method: "POST",
            body: JSON.stringify({
              id: finalSlug,
              title: vals.title.trim() || d.title,
              code_prefix: finalPrefix,
              status: vals.status,
              department: vals.dept.trim() || d.department,
              location: d.location,
              employment_type: d.employment_type,
              host_name: vals.hostName.trim() || d.host_name,
              host_title: vals.hostTitle.trim() || d.host_title,
              summary: d.summary,
              jd_markdown: d.jd_markdown,
              requirements: d.requirements,
              bonus_note: d.bonus_note,
              brief_markdown: d.brief_markdown.replaceAll(`/${d.id}`, `/${finalSlug}`),
              brief_version: d.brief_version,
              scoring_prompt: d.scoring_prompt,
              page_mode: "template",
              page_config: d.page_config,
              template_job_id: state.jobCreateTemplateId,
              generated_by_ai: true,
            }),
          });
          closeJobCreateModal();
          showToast(`✨ 已创建 AI 生成岗位「${r.job.title}」`);
          await Promise.all([loadJobs(), loadStats()]);
          openJobStudioModal(r.job.id, "page");
        } catch (err) {
          state.jobCreateErr = err.message || "保存岗位失败";
          state.jobCreateBusy = false;
          renderJobCreateModal(vals);
        }
        return;
      }

      if (!vals.title.trim() || vals.desc.trim().length < 8) {
        state.jobCreateErr = "请填写新岗位名称与至少 8 字的新岗位说明";
        renderJobCreateModal(vals);
        return;
      }
      state.jobCreateBusy = true;
      renderJobCreateModal(vals);
      try {
        const r = await api("/jobs/ai-generate", {
          method: "POST",
          body: JSON.stringify({
            title: vals.title.trim(),
            slug: vals.slug.trim() || undefined,
            code_prefix: vals.prefix.trim() || undefined,
            department: vals.dept.trim() || undefined,
            host_name: vals.hostName.trim() || undefined,
            host_title: vals.hostTitle.trim() || undefined,
            description: vals.desc.trim(),
            template_job_id: state.jobCreateTemplateId,
            auto_create: true,
            status: vals.status,
          }),
        });
        closeJobCreateModal();
        showToast(
          r.method === "ai"
            ? `✨ AI 已自动生成并创建岗位「${r.created_job.title}」`
            : `已基于模板适配创建岗位「${r.created_job.title}」，可在工作台微调`,
        );
        await Promise.all([loadJobs(), loadStats()]);
        openJobStudioModal(r.created_job.id, "page");
      } catch (err) {
        state.jobCreateErr = err.message || "AI 生成创建岗位失败";
        state.jobCreateBusy = false;
        renderJobCreateModal(vals);
      }
    };
  }

  // ==================== 岗位配置工作台（JD / AI 提示词 / 前台页面） ====================

  async function openJobStudioModal(jobId, initialTab = "basic") {
    $("jobStudioModal").classList.remove("hide");
    document.body.style.overflow = "hidden";
    $("jobStudioTitle").textContent = "加载岗位配置中…";
    $("jobStudioTabs").innerHTML = "";
    $("jobStudioBody").innerHTML = `<div class="empty-state"><strong>正在读取岗位配置…</strong>请稍候</div>`;
    $("jobStudioFoot").innerHTML = "";
    try {
      const res = await api(`/jobs/${encodeURIComponent(jobId)}`);
      const j = res.job;
      const effCfg = JSON.parse(JSON.stringify(res.effective_page_config || {}));
      state.jobStudio = {
        id: j.id,
        tab: initialTab || "basic",
        canEdit: Boolean(res.can_edit),
        saving: false,
        aiBusy: false,
        err: "",
        dirty: false,
        form: {
          title: j.title || "",
          code_prefix: j.code_prefix || "GEO",
          status: j.status || "active",
          department: j.department || "",
          location: j.location || "",
          employment_type: j.employment_type || "全职",
          summary: j.summary || "",
          host_name: j.host_name || "招聘负责人",
          host_title: j.host_title || "",
          jd_markdown: res.effective_jd_markdown || "",
          requirements: res.effective_requirements || "",
          bonus_note: res.effective_bonus_note || "",
          brief_markdown: res.effective_brief_markdown || "",
          brief_version: res.effective_brief_version || j.brief_version || "2026-12-07.3",
          scoring_prompt: j.scoring_prompt || "",
          page_mode: j.page_mode || "template",
          custom_page_html: j.custom_page_html || "",
          page_config: effCfg,
        },
        isDefault: Boolean(j.is_default),
        publicUrl: j.public_url || `${location.origin}/${j.id}`,
        briefUrl: j.brief_url || `${location.origin}/i/${j.id}/brief.md`,
      };
      renderJobStudioModal();
    } catch (err) {
      $("jobStudioBody").innerHTML = `<div class="err-banner">${esc(err.message || "加载岗位配置失败")}</div>`;
    }
  }

  function closeJobStudioModal(force = false) {
    if (force !== true && state.jobStudio?.canEdit && state.jobStudio?.dirty) {
      if (!confirm("当前岗位配置有尚未保存的修改，确定放弃修改并关闭吗？")) return;
    }
    $("jobStudioModal").classList.add("hide");
    state.jobStudio = null;
    if ($("jobCreateModal").classList.contains("hide") && $("jobPreviewModal").classList.contains("hide")) {
      document.body.style.overflow = "";
    }
  }

  function syncJobStudioCurrentTabInputs() {
    const st = state.jobStudio;
    if (!st) return;
    const f = st.form;
    const cfg = f.page_config;
    if (st.tab === "basic") {
      if ($("jsTitle")) f.title = $("jsTitle").value.trim();
      if ($("jsPrefix")) f.code_prefix = $("jsPrefix").value.trim().toUpperCase();
      if ($("jsStatus")) f.status = $("jsStatus").value;
      if ($("jsDept")) f.department = $("jsDept").value.trim();
      if ($("jsLocation")) f.location = $("jsLocation").value.trim();
      if ($("jsType")) f.employment_type = $("jsType").value;
      if ($("jsHostName")) f.host_name = $("jsHostName").value.trim();
      if ($("jsHostTitle")) f.host_title = $("jsHostTitle").value.trim();
      if ($("jsSummary")) f.summary = $("jsSummary").value.trim();
    } else if (st.tab === "jd") {
      const respRows = Array.from(document.querySelectorAll("[data-spec-kind='resp']"));
      if (respRows.length) {
        cfg.responsibilities = respRows.map((row) => ({
          title: row.querySelector("[data-spec-title]")?.value.trim() || "",
          desc: row.querySelector("[data-spec-desc]")?.value.trim() || "",
        }));
        f.jd_markdown = cfg.responsibilities
          .filter((r) => r.title || r.desc)
          .map((r, i) => `${i + 1}. **${r.title || `职责${i + 1}`}**：${r.desc}`)
          .join("\n");
      }
      const qualRows = Array.from(document.querySelectorAll("[data-spec-kind='qual']"));
      if (qualRows.length) {
        cfg.qualifications = qualRows.map((row) => ({
          title: row.querySelector("[data-spec-title]")?.value.trim() || "",
          desc: row.querySelector("[data-spec-desc]")?.value.trim() || "",
        }));
        f.requirements = cfg.qualifications
          .filter((q) => q.title || q.desc)
          .map((q, i) => `${i + 1}. **${q.title || `要求${i + 1}`}**：${q.desc}`)
          .join("\n");
      }
      if ($("jsBonusNote")) {
        f.bonus_note = $("jsBonusNote").value.trim();
        cfg.bonus_text = f.bonus_note;
      }
      if ($("jsSkills")) cfg.skills = $("jsSkills").value.trim();
      if ($("jsRoleSub")) cfg.role_sub = $("jsRoleSub").value.trim();
    } else if (st.tab === "prompts") {
      if ($("jsBriefMd")) f.brief_markdown = $("jsBriefMd").value;
      if ($("jsBriefVer")) f.brief_version = $("jsBriefVer").value.trim();
      if ($("jsScoringPrompt")) f.scoring_prompt = $("jsScoringPrompt").value;
    } else if (st.tab === "page") {
      if ($("jsHeroTitle")) cfg.hero_title = $("jsHeroTitle").value.trim();
      if ($("jsHeroLead")) {
        cfg.hero_lead = $("jsHeroLead")
          .value.split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if ($("jsHeroFacts")) {
        cfg.hero_facts = $("jsHeroFacts")
          .value.split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if ($("jsSeoTitle")) cfg.seo_title = $("jsSeoTitle").value.trim();
      if ($("jsSeoDesc")) cfg.seo_description = $("jsSeoDesc").value.trim();
      if ($("jsFooterCopy")) cfg.footer_copy = $("jsFooterCopy").value.trim();
      cfg.sim = cfg.sim || {};
      if ($("jsSimOpenUser")) cfg.sim.open_user = $("jsSimOpenUser").value.trim();
      if ($("jsSimOpenAi")) cfg.sim.open_ai = $("jsSimOpenAi").value.trim();
      if ($("jsSimQaAi")) cfg.sim.qa_ai = $("jsSimQaAi").value.trim();
      if ($("jsSimQaUser")) cfg.sim.qa_user = $("jsSimQaUser").value.trim();
      const faqRows = Array.from(document.querySelectorAll("[data-faq-row]"));
      if (faqRows.length) {
        cfg.faqs = faqRows
          .map((row) => ({
            q: row.querySelector("[data-faq-q]")?.value.trim() || "",
            a: row.querySelector("[data-faq-a]")?.value.trim() || "",
          }))
          .filter((x) => x.q || x.a);
      }
      if ($("jsCustomHtml")) f.custom_page_html = $("jsCustomHtml").value;
    }
  }

  function renderJobStudioModal() {
    const st = state.jobStudio;
    if (!st) return;
    const f = st.form;
    const cfg = f.page_config || {};
    const ro = !st.canEdit ? " disabled" : "";

    $("jobStudioTitle").innerHTML = `${esc(f.title || st.id)} <span class="tag tag-blue">/${esc(st.id)}</span>`;
    $("jobStudioOpenLink").href = `/${encodeURIComponent(st.id)}?preview=1`;

    const tabs = [
      { id: "basic", label: "1. 基础信息与路由" },
      { id: "jd", label: "2. JD 与岗位说明" },
      { id: "prompts", label: "3. AI 面试提示词与评分" },
      { id: "page", label: "4. 前台候选人页面" },
    ];
    $("jobStudioTabs").innerHTML = tabs
      .map(
        (t) =>
          `<button type="button" class="job-studio-tab ${st.tab === t.id ? "on" : ""}" data-studio-tab="${t.id}">${t.label}</button>`,
      )
      .join("");

    const body = $("jobStudioBody");
    if (st.tab === "basic") {
      body.innerHTML = `
        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>岗位基础信息与公开入口</h4>
              <p>配置岗位展示名称、独立 URL、面试码前缀及招聘状态，保存后立即对外生效</p>
            </div>
            <span class="tag ${(JOB_STATUS_META[f.status] || JOB_STATUS_META.active).cls}">${(JOB_STATUS_META[f.status] || JOB_STATUS_META.active).label}</span>
          </div>
          <div class="form-grid-2">
            <label class="form-field">
              <span>岗位名称 *</span>
              <input class="input" id="jsTitle" type="text" value="${esc(f.title)}" maxlength="60"${ro}>
            </label>
            <label class="form-field">
              <span>招聘状态</span>
              <select id="jsStatus"${ro}>
                <option value="active"${f.status === "active" ? " selected" : ""}>招聘中（前台公开可访问与领码）</option>
                <option value="draft"${f.status === "draft" ? " selected" : ""}>草稿（仅后台管理员预览，前台不可领码）</option>
                <option value="archived"${f.status === "archived" ? " selected" : ""}>已归档（停止招聘，历史数据保留）</option>
              </select>
            </label>
            <label class="form-field">
              <span>前台页面路由（固定不可修改）</span>
              <div style="display:flex;gap:8px">
                <input class="input" type="text" value="${esc(`${location.origin}/${st.id}`)}" readonly>
                <button type="button" class="btn btn-sm" id="jsCopyPageUrlBtn">复制</button>
              </div>
            </label>
            <label class="form-field">
              <span>面试码前缀（2–6 位大写字母）</span>
              <input class="input" id="jsPrefix" type="text" value="${esc(f.code_prefix)}" maxlength="6"${ro}>
            </label>
            <label class="form-field">
              <span>所属部门</span>
              <input class="input" id="jsDept" type="text" value="${esc(f.department)}" placeholder="例如：产品研发部" maxlength="60"${ro}>
            </label>
            <label class="form-field">
              <span>工作地点</span>
              <input class="input" id="jsLocation" type="text" value="${esc(f.location)}" placeholder="例如：北京 / 远程可议" maxlength="60"${ro}>
            </label>
            <label class="form-field">
              <span>雇佣类型</span>
              <select id="jsType"${ro}>
                <option value="全职"${f.employment_type === "全职" ? " selected" : ""}>全职</option>
                <option value="兼职"${f.employment_type === "兼职" ? " selected" : ""}>兼职</option>
                <option value="实习"${f.employment_type === "实习" ? " selected" : ""}>实习</option>
              </select>
            </label>
            <label class="form-field">
              <span>面试官称呼（用于前台与 AI 面试开场）</span>
              <input class="input" id="jsHostName" type="text" value="${esc(f.host_name)}" maxlength="40"${ro}>
            </label>
          </div>
          <label class="form-field">
            <span>面试官头衔</span>
            <input class="input" id="jsHostTitle" type="text" value="${esc(f.host_title)}" maxlength="120"${ro}>
          </label>
          <label class="form-field">
            <span>岗位一句话简介</span>
            <textarea class="note-box" id="jsSummary" style="min-height:74px"${ro}>${esc(f.summary)}</textarea>
          </label>
        </div>
      `;
      const cp = $("jsCopyPageUrlBtn");
      if (cp) {
        cp.onclick = async () => {
          await navigator.clipboard.writeText(`${location.origin}/${st.id}`).catch(() => {});
          showToast("已复制前台页面链接");
        };
      }
    } else if (st.tab === "jd") {
      const resps = Array.isArray(cfg.responsibilities) && cfg.responsibilities.length ? cfg.responsibilities : [{ title: "", desc: "" }];
      const quals = Array.isArray(cfg.qualifications) && cfg.qualifications.length ? cfg.qualifications : [{ title: "", desc: "" }];
      body.innerHTML = `
        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>你会负责的工作（岗位职责 JD）</h4>
              <p>保存后同步渲染至前台「岗位职责」模块、SEO JobPosting 结构化数据以及 AI 评分上下文</p>
            </div>
            ${st.canEdit ? `<button type="button" class="btn btn-sm" id="jsAddRespBtn">+ 新增职责</button>` : ""}
          </div>
          <div class="spec-editor-list">
            ${resps
              .map(
                (r, idx) => `
              <div class="spec-editor-row" data-spec-kind="resp">
                <input class="input" data-spec-title type="text" placeholder="职责短标题，如：核心产品规划" value="${esc(r.title)}"${ro}>
                <textarea class="note-box" data-spec-desc style="min-height:54px" placeholder="具体职责描述…"${ro}>${esc(r.desc)}</textarea>
                ${st.canEdit && resps.length > 1 ? `<button type="button" class="btn btn-sm" data-del-resp="${idx}">删除</button>` : ""}
              </div>`,
              )
              .join("")}
          </div>
        </div>

        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>我希望你具备（任职要求）</h4>
              <p>聚焦真实项目、AI 实战能力与交付负责意识</p>
            </div>
            ${st.canEdit ? `<button type="button" class="btn btn-sm" id="jsAddQualBtn">+ 新增要求</button>` : ""}
          </div>
          <div class="spec-editor-list">
            ${quals
              .map(
                (q, idx) => `
              <div class="spec-editor-row" data-spec-kind="qual">
                <input class="input" data-spec-title type="text" placeholder="能力短标题，如：真实的 AI 实战案例" value="${esc(q.title)}"${ro}>
                <textarea class="note-box" data-spec-desc style="min-height:54px" placeholder="具体能力与案例要求…"${ro}>${esc(q.desc)}</textarea>
                ${st.canEdit && quals.length > 1 ? `<button type="button" class="btn btn-sm" data-del-qual="${idx}">删除</button>` : ""}
              </div>`,
              )
              .join("")}
          </div>
          <div class="form-grid-2" style="margin-top:6px">
            <label class="form-field">
              <span>加分项说明</span>
              <textarea class="note-box" id="jsBonusNote" style="min-height:68px"${ro}>${esc(f.bonus_note || cfg.bonus_text || "")}</textarea>
            </label>
            <div style="display:grid;gap:10px">
              <label class="form-field">
                <span>核心技能关键词（逗号分隔，用于 SEO）</span>
                <input class="input" id="jsSkills" type="text" value="${esc(cfg.skills || "")}" placeholder="AI Agent, 产品设计, 增长, 数据分析"${ro}>
              </label>
              <label class="form-field">
                <span>岗位说明副标题</span>
                <input class="input" id="jsRoleSub" type="text" value="${esc(cfg.role_sub || "")}"${ro}>
              </label>
            </div>
          </div>
        </div>
      `;

      if ($("jsAddRespBtn")) {
        $("jsAddRespBtn").onclick = () => {
          syncJobStudioCurrentTabInputs();
          st.form.page_config.responsibilities.push({ title: "", desc: "" });
          st.dirty = true;
          renderJobStudioModal();
        };
      }
      if ($("jsAddQualBtn")) {
        $("jsAddQualBtn").onclick = () => {
          syncJobStudioCurrentTabInputs();
          st.form.page_config.qualifications.push({ title: "", desc: "" });
          st.dirty = true;
          renderJobStudioModal();
        };
      }
      body.querySelectorAll("[data-del-resp]").forEach((btn) => {
        btn.onclick = () => {
          syncJobStudioCurrentTabInputs();
          st.form.page_config.responsibilities.splice(Number(btn.dataset.delResp), 1);
          st.dirty = true;
          renderJobStudioModal();
        };
      });
      body.querySelectorAll("[data-del-qual]").forEach((btn) => {
        btn.onclick = () => {
          syncJobStudioCurrentTabInputs();
          st.form.page_config.qualifications.splice(Number(btn.dataset.delQual), 1);
          st.dirty = true;
          renderJobStudioModal();
        };
      });
    } else if (st.tab === "prompts") {
      const sampleShort = [
        `请帮我完成JobAI「${f.title || st.id}」岗位的 AI 初面。`,
        `1. 先读取面试说明：${location.origin}/i/${st.id}/brief.md`,
        `2. 我的面试码：${(f.code_prefix || "GEO").toUpperCase()}-8K2M9A`,
        "3. 候选人信息：姓名 林晓，手机号 13800138000（已提供，开场无需重复询问，提交记录时直接填入 candidate.name 与 candidate.contact）",
        `请严格按说明的流程，以${f.host_name || "招聘负责人"}的名义和我开始一对一面试，一次只问一个问题。`,
      ].join("\n");

      body.innerHTML = `
        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>候选人领码后复制给 AI 的短指令预览（实时）</h4>
              <p>公开协议地址：<code>${esc(`${location.origin}/i/${st.id}/brief.md`)}</code></p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${
                st.canEdit
                  ? `<button type="button" class="btn btn-sm btn-ai" id="jsAiRegenBtn"${st.aiBusy ? " disabled" : ""}>${
                      st.aiBusy ? "✨ AI 正在根据 JD 生成…" : "✨ AI 根据当前 JD 重写提示词与页面"
                    }</button>`
                  : ""
              }
              <a class="btn btn-sm" href="/i/${encodeURIComponent(st.id)}/brief.md${f.status !== "active" ? "?preview=1" : ""}" target="_blank" rel="noopener">查看线上协议 ↗</a>
            </div>
          </div>
          <pre class="prompt-preview-terminal">${esc(sampleShort)}</pre>
        </div>

        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>AI 初面协议正文（brief.md）</h4>
              <p>候选人的 AI 工作台会读取这份协议完成 10 题面试与 JSON 提交，建议保留第 5 节 <code>jobai.interview.v1</code> 结构</p>
            </div>
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--color-sub)">
              <span>协议版本号</span>
              <input class="input" id="jsBriefVer" style="width:130px;height:30px;font-size:12px" type="text" value="${esc(f.brief_version)}"${ro}>
            </label>
          </div>
          <textarea class="code-textarea" id="jsBriefMd" style="min-height:340px"${ro}>${esc(f.brief_markdown)}</textarea>
        </div>

        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>后台 AI 自动评分补充提示词（scoring_prompt）</h4>
              <p>提交记录进入评分队列后，系统会把这里的高分证据、风险红线与岗位职责注入评分模型</p>
            </div>
          </div>
          <textarea class="note-box" id="jsScoringPrompt" style="min-height:140px" placeholder="例如：评估该岗位候选人时，重点关注其真实 AI 工具化案例、业务量化结果与端到端交付能力…"${ro}>${esc(f.scoring_prompt)}</textarea>
        </div>
      `;

      const regenBtn = $("jsAiRegenBtn");
      if (regenBtn) {
        regenBtn.onclick = async () => {
          syncJobStudioCurrentTabInputs();
          const desc = [f.summary, f.jd_markdown, f.requirements, f.bonus_note].filter(Boolean).join("\n\n");
          if (desc.trim().length < 8) {
            showToast("请先在「基础信息」或「JD 与岗位说明」填写岗位描述后再调用 AI 生成");
            return;
          }
          st.aiBusy = true;
          st.err = "";
          renderJobStudioModal();
          try {
            const res = await api("/jobs/ai-generate", {
              method: "POST",
              body: JSON.stringify({
                title: f.title,
                slug: st.id,
                code_prefix: f.code_prefix,
                department: f.department,
                location: f.location,
                employment_type: f.employment_type,
                host_name: f.host_name,
                host_title: f.host_title,
                description: desc,
                template_job_id: "geo-ops",
                auto_create: false,
              }),
            });
            const d = res.draft;
            const keepResps = (f.page_config?.responsibilities || []).filter((r) => r.title || r.desc);
            const keepQuals = (f.page_config?.qualifications || []).filter((q) => q.title || q.desc);
            const keepBonus = f.bonus_note?.trim() || f.page_config?.bonus_text?.trim();
            f.brief_markdown = d.brief_markdown;
            f.brief_version = d.brief_version;
            f.scoring_prompt = d.scoring_prompt;
            f.page_config = {
              ...f.page_config,
              ...d.page_config,
              ...(keepResps.length ? { responsibilities: keepResps } : {}),
              ...(keepQuals.length ? { qualifications: keepQuals } : {}),
              ...(keepBonus ? { bonus_text: keepBonus } : {}),
            };
            st.dirty = true;
            showToast(res.method === "ai" ? `✨ AI 已基于最新 JD 重写面试协议、评分指引与前台文案（已保留你手工编辑的 JD 条目，记得点击保存）` : "已基于模板更新提示词，点击保存即可生效");
          } catch (err) {
            st.err = err.message || "AI 重写失败";
          } finally {
            st.aiBusy = false;
            renderJobStudioModal();
          }
        };
      }
    } else if (st.tab === "page") {
      const sim = cfg.sim || {};
      const faqs = Array.isArray(cfg.faqs) && cfg.faqs.length ? cfg.faqs : [{ q: "", a: "" }];
      body.innerHTML = `
        <div class="studio-card">
          <div class="studio-card-head">
            <div>
              <h4>前台页面渲染模式</h4>
              <p>推荐使用「标准模板可视化编辑」，自动继承三步领码工作台、隐私说明、响应式布局与 AI 快捷打开栏</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <div class="seg-pills">
                <button type="button" class="${f.page_mode === "template" ? "on" : ""}" data-page-mode="template"${ro}>标准模板可视化</button>
                <button type="button" class="${f.page_mode === "custom_html" ? "on" : ""}" data-page-mode="custom_html"${ro}>自定义 HTML 源码</button>
              </div>
              ${
                st.canEdit && f.page_mode === "custom_html"
                  ? `<button type="button" class="btn btn-sm" id="jsExportTplHtmlBtn">从当前模板导入 HTML 源码</button>`
                  : ""
              }
            </div>
          </div>

          ${
            f.page_mode === "custom_html"
              ? `<div class="form-field">
                   <span>完整自定义 HTML 页面源码（系统会自动注入 <code>window.__HIRE_JOB__</code> 岗位上下文，保留 <code>/assets/candidate.js</code> 即可直接使用领码功能）</span>
                   <textarea class="code-textarea" id="jsCustomHtml" style="min-height:420px" placeholder="点击上方「从当前模板导入 HTML 源码」即可基于现有前台页面自由修改…"${ro}>${esc(f.custom_page_html)}</textarea>
                 </div>`
              : `
                <div class="form-grid-2">
                  <label class="form-field">
                    <span>首屏大标题（H1）</span>
                    <input class="input" id="jsHeroTitle" type="text" value="${esc(cfg.hero_title || "")}" placeholder="例如：招能一起打造 AI 产品的产品经理"${ro}>
                  </label>
                  <label class="form-field">
                    <span>页面 SEO 标题（&lt;title&gt;）</span>
                    <input class="input" id="jsSeoTitle" type="text" value="${esc(cfg.seo_title || "")}"${ro}>
                  </label>
                </div>

                <div class="form-grid-2">
                  <label class="form-field">
                    <span>首屏开场引导段落（每行一段，建议 3 段）</span>
                    <textarea class="note-box" id="jsHeroLead" style="min-height:110px"${ro}>${esc((cfg.hero_lead || []).join("\n"))}</textarea>
                  </label>
                  <div style="display:grid;gap:10px">
                    <label class="form-field">
                      <span>首屏 3 个核心亮点标签（每行 1 条）</span>
                      <textarea class="note-box" id="jsHeroFacts" style="min-height:66px"${ro}>${esc((cfg.hero_facts || []).join("\n"))}</textarea>
                    </label>
                    <label class="form-field">
                      <span>SEO 描述 & 页脚版权</span>
                      <input class="input" id="jsSeoDesc" type="text" value="${esc(cfg.seo_description || "")}" placeholder="SEO Meta Description"${ro}>
                      <input class="input" id="jsFooterCopy" type="text" style="margin-top:6px" value="${esc(cfg.footer_copy || "")}" placeholder="© JobAI · 岗位招聘"${ro}>
                    </label>
                  </div>
                </div>
              `
          }
        </div>

        ${
          f.page_mode === "template"
            ? `
              <div class="studio-card">
                <div class="studio-card-head">
                  <div>
                    <h4>首屏右侧「30 秒 AI 面试过程预览」对话示例</h4>
                    <p>让候选人 5 秒看懂该岗位 AI 初面会怎么问、如何回答</p>
                  </div>
                </div>
                <div class="form-grid-2">
                  <label class="form-field">
                    <span>开场 · 候选人粘贴指令示例</span>
                    <textarea class="note-box" id="jsSimOpenUser" style="min-height:64px"${ro}>${esc(sim.open_user || "")}</textarea>
                  </label>
                  <label class="form-field">
                    <span>开场 · AI 面试官打招呼示例</span>
                    <textarea class="note-box" id="jsSimOpenAi" style="min-height:64px"${ro}>${esc(sim.open_ai || "")}</textarea>
                  </label>
                  <label class="form-field">
                    <span>第 4 题 · AI 结合该岗位的个性化提问</span>
                    <textarea class="note-box" id="jsSimQaAi" style="min-height:74px"${ro}>${esc(sim.qa_ai || "")}</textarea>
                  </label>
                  <label class="form-field">
                    <span>第 4 题 · 候选人原话回答示例</span>
                    <textarea class="note-box" id="jsSimQaUser" style="min-height:74px"${ro}>${esc(sim.qa_user || "")}</textarea>
                  </label>
                </div>
              </div>

              <div class="studio-card">
                <div class="studio-card-head">
                  <div>
                    <h4>候选人常见问题（FAQ）</h4>
                    <p>同步输出至前台折叠问答区与 SEO FAQPage 结构化数据</p>
                  </div>
                  ${st.canEdit ? `<button type="button" class="btn btn-sm" id="jsAddFaqBtn">+ 新增问答</button>` : ""}
                </div>
                <div class="spec-editor-list">
                  ${faqs
                    .map(
                      (item, idx) => `
                    <div class="faq-editor-row" data-faq-row>
                      <div class="faq-editor-top">
                        <input class="input" data-faq-q type="text" placeholder="问题标题…" value="${esc(item.q)}"${ro}>
                        ${st.canEdit && faqs.length > 1 ? `<button type="button" class="btn btn-sm" data-del-faq="${idx}">删除</button>` : ""}
                      </div>
                      <textarea class="note-box" data-faq-a style="min-height:58px" placeholder="真诚具体的解答…"${ro}>${esc(item.a)}</textarea>
                    </div>`,
                    )
                    .join("")}
                </div>
              </div>
            `
            : ""
        }
      `;

      body.querySelectorAll("[data-page-mode]").forEach((btn) => {
        btn.onclick = () => {
          if (!st.canEdit) return;
          syncJobStudioCurrentTabInputs();
          f.page_mode = btn.dataset.pageMode;
          st.dirty = true;
          renderJobStudioModal();
        };
      });
      if ($("jsExportTplHtmlBtn")) {
        $("jsExportTplHtmlBtn").onclick = async () => {
          syncJobStudioCurrentTabInputs();
          try {
            const res = await api(`/jobs/${encodeURIComponent(st.id)}/export-html`, {
              method: "POST",
              body: JSON.stringify({
                title: f.title,
                code_prefix: f.code_prefix,
                host_name: f.host_name,
                host_title: f.host_title,
                summary: f.summary,
                bonus_note: f.bonus_note,
                page_config: f.page_config,
              }),
            });
            f.custom_page_html = res.html || "";
            st.dirty = true;
            renderJobStudioModal();
            showToast("已基于当前最新配置导入完整 HTML 源码");
          } catch (err) {
            showToast(err.message || "导出模板 HTML 失败");
          }
        };
      }
      if ($("jsAddFaqBtn")) {
        $("jsAddFaqBtn").onclick = () => {
          syncJobStudioCurrentTabInputs();
          st.form.page_config.faqs = st.form.page_config.faqs || [];
          st.form.page_config.faqs.push({ q: "", a: "" });
          st.dirty = true;
          renderJobStudioModal();
        };
      }
      body.querySelectorAll("[data-del-faq]").forEach((btn) => {
        btn.onclick = () => {
          syncJobStudioCurrentTabInputs();
          st.form.page_config.faqs.splice(Number(btn.dataset.delFaq), 1);
          st.dirty = true;
          renderJobStudioModal();
        };
      });
    }

    $("jobStudioTabs").querySelectorAll("[data-studio-tab]").forEach((btn) => {
      btn.onclick = () => {
        syncJobStudioCurrentTabInputs();
        st.tab = btn.dataset.studioTab;
        renderJobStudioModal();
      };
    });

    body.querySelectorAll("input, textarea, select").forEach((el) => {
      el.addEventListener("input", () => { st.dirty = true; });
    });

    $("jobStudioFoot").innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
        ${st.err ? `<span class="form-err" style="margin:0">${esc(st.err)}</span>` : `<span class="faint">前台地址：<code>/${esc(st.id)}</code> · 面试协议：<code>/i/${esc(st.id)}/brief.md</code></span>`}
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <button type="button" class="btn" id="jsFootCloseBtn">关闭</button>
        ${
          st.canEdit
            ? `<button type="button" class="btn btn-primary" id="jsSaveBtn"${st.saving ? " disabled" : ""}>${
                st.saving ? "保存中…" : "保存岗位配置并生效"
              }</button>`
            : ""
        }
      </div>
    `;

    $("jsFootCloseBtn").onclick = () => closeJobStudioModal(false);
    if ($("jsSaveBtn")) {
      $("jsSaveBtn").onclick = () => saveJobStudio();
    }
  }

  async function saveJobStudio(silent = false) {
    const st = state.jobStudio;
    if (!st || !st.canEdit) return false;
    syncJobStudioCurrentTabInputs();
    const f = st.form;
    if (!f.title.trim()) {
      st.err = "岗位名称不能为空";
      renderJobStudioModal();
      return false;
    }
    st.saving = true;
    st.err = "";
    renderJobStudioModal();
    try {
      await api(`/jobs/${encodeURIComponent(st.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: f.title,
          code_prefix: f.code_prefix,
          status: f.status,
          department: f.department,
          location: f.location,
          employment_type: f.employment_type,
          summary: f.summary,
          host_name: f.host_name,
          host_title: f.host_title,
          jd_markdown: f.jd_markdown,
          requirements: f.requirements,
          bonus_note: f.bonus_note,
          brief_markdown: f.brief_markdown,
          brief_version: f.brief_version,
          scoring_prompt: f.scoring_prompt,
          page_mode: f.page_mode,
          page_config: f.page_config,
          custom_page_html: f.custom_page_html,
        }),
      });
      st.dirty = false;
      if (!silent) showToast(`已保存岗位「${f.title}」配置并立即生效`);
      await Promise.all([loadJobs(), loadStats()]);
      return true;
    } catch (err) {
      st.err = err.message || "保存岗位配置失败";
      return false;
    } finally {
      st.saving = false;
      renderJobStudioModal();
    }
  }

  // ==================== 前台页面实时预览弹窗 ====================

  function openJobPreviewModal(job) {
    const slug = job.id || "geo-ops";
    const url = `${location.origin}/${slug}`;
    state.jobPreviewUrl = url;
    $("jobPreviewTitle").textContent = `前台页面预览 · ${job.title || slug}（/${slug}）`;
    $("jobPreviewExternal").href = `/${encodeURIComponent(slug)}?preview=1`;
    const frame = $("jobPreviewFrame");
    frame.classList.remove("is-mobile");
    frame.src = `/${encodeURIComponent(slug)}?preview=1&_t=${Date.now()}`;
    $("jobPreviewViewport").querySelectorAll("button").forEach((b) => {
      b.classList.toggle("on", b.dataset.vp === "desktop");
    });
    $("jobPreviewModal").classList.remove("hide");
    document.body.style.overflow = "hidden";
  }

  function closeJobPreviewModal() {
    $("jobPreviewModal").classList.add("hide");
    $("jobPreviewFrame").src = "about:blank";
    if ($("jobStudioModal").classList.contains("hide") && $("jobCreateModal").classList.contains("hide")) {
      document.body.style.overflow = "";
    }
  }

  $("jobCreateModalClose").onclick = closeJobCreateModal;
  $("jobCreateModal").onclick = (e) => { if (e.target === $("jobCreateModal")) closeJobCreateModal(); };
  $("jobStudioCloseBtn").onclick = () => closeJobStudioModal(false);
  $("jobStudioModal").onclick = (e) => { if (e.target === $("jobStudioModal")) closeJobStudioModal(); };
  $("jobStudioPreviewBtn").onclick = async () => {
    const st = state.jobStudio;
    if (!st) return;
    if (st.canEdit && st.dirty) {
      const ok = await saveJobStudio(true);
      if (!ok) return;
      showToast("已自动保存最新修改并打开预览");
    }
    openJobPreviewModal({ id: st.id, title: st.form.title });
  };
  $("jobPreviewClose").onclick = closeJobPreviewModal;
  $("jobPreviewModal").onclick = (e) => { if (e.target === $("jobPreviewModal")) closeJobPreviewModal(); };
  $("jobPreviewCopyUrl").onclick = async () => {
    try {
      await navigator.clipboard.writeText(state.jobPreviewUrl);
      showToast("已复制前台页面链接");
    } catch {
      showToast(state.jobPreviewUrl);
    }
  };
  $("jobPreviewViewport").querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => {
      const isMobile = btn.dataset.vp === "mobile";
      $("jobPreviewFrame").classList.toggle("is-mobile", isMobile);
      $("jobPreviewViewport").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    };
  });

  // ==================== AI Token 管理页（超级管理员） ====================

  const AI_PROVIDER_LABEL = {
    deepseek: "DeepSeek",
    openai_compat: "OpenAI 兼容",
    anthropic: "Anthropic Claude",
  };
  const AI_SCENE_LABEL = {
    scoring: "初面评分",
    resume_parse: "简历识别",
    job_generate: "岗位生成",
    test: "连通测试",
  };
  const AI_PRESETS = {
    deepseek: {
      name: "DeepSeek 官方线路",
      provider: "deepseek",
      base_url: "https://api.deepseek.com",
      model: "deepseek-v4-pro",
      thinking_enabled: true,
      reasoning_effort: "high",
      timeout_seconds: 180,
    },
    openai: {
      name: "OpenAI GPT 线路",
      provider: "openai_compat",
      base_url: "https://api.openai.com/v1",
      model: "gpt-4o",
      thinking_enabled: false,
      reasoning_effort: "high",
      timeout_seconds: 90,
    },
    anthropic: {
      name: "Anthropic Claude 线路",
      provider: "anthropic",
      base_url: "https://api.anthropic.com",
      model: "claude-sonnet-4-5",
      thinking_enabled: false,
      reasoning_effort: "high",
      timeout_seconds: 120,
    },
    kimi: {
      name: "Moonshot Kimi 线路",
      provider: "openai_compat",
      base_url: "https://api.moonshot.cn/v1",
      model: "kimi-k2-0711-preview",
      thinking_enabled: false,
      reasoning_effort: "high",
      timeout_seconds: 90,
    },
    qwen: {
      name: "通义千问 Qwen 线路",
      provider: "openai_compat",
      base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      model: "qwen-max",
      thinking_enabled: false,
      reasoning_effort: "high",
      timeout_seconds: 90,
    },
    custom: {
      name: "自定义 OpenAI 兼容网关",
      provider: "openai_compat",
      base_url: "https://",
      model: "",
      thinking_enabled: false,
      reasoning_effort: "high",
      timeout_seconds: 120,
    },
  };

  function syncTokenThinkingFields() {
    const isDs = $("tfProvider").value === "deepseek";
    $("tfThinkingRow").classList.toggle("hide", !isDs);
    $("tfEffortRow").classList.toggle("hide", !isDs || !$("tfThinking").checked);
  }

  function openAiTokenModal(tok = null) {
    $("aiTokenFormErr").textContent = "";
    $("tfId").value = tok ? String(tok.id) : "";
    $("aiTokenModalTitle").textContent = tok ? `编辑模型 Token · ${tok.name}` : "添加模型 Token";
    $("tfName").value = tok ? tok.name : "";
    $("tfProvider").value = tok ? tok.provider : "deepseek";
    $("tfBaseUrl").value = tok ? tok.base_url : "https://api.deepseek.com";
    $("tfModel").value = tok ? tok.model : "deepseek-v4-pro";
    $("tfApiKey").value = "";
    $("tfApiKey").required = !tok;
    $("tfApiKeyLabel").textContent = tok
      ? `API Key（当前 ${tok.api_key_mask || "已配置"}，留空保持不变）`
      : "API Key（AES-256-GCM 加密保存）*";
    $("tfApiKey").placeholder = tok ? "留空则保留现有加密密钥" : "sk-...";
    const nextPriority = tok
      ? tok.priority
      : (state.aiTokens.reduce((m, x) => Math.max(m, Number(x.priority || 0)), 0) || 0) + 10;
    $("tfPriority").value = String(nextPriority);
    $("tfTimeout").value = String(tok ? tok.timeout_seconds : 120);
    const scenes = Array.isArray(tok?.scenes) ? tok.scenes : ["scoring", "resume_parse", "job_generate"];
    $("tfSceneScoring").checked = scenes.includes("scoring");
    $("tfSceneResume").checked = scenes.includes("resume_parse");
    if ($("tfSceneJob")) $("tfSceneJob").checked = !tok || scenes.includes("job_generate");
    $("tfEnabled").checked = tok ? Boolean(tok.enabled) : true;
    $("tfThinking").checked = tok ? Boolean(tok.thinking_enabled) : true;
    $("tfEffort").value = tok ? tok.reasoning_effort || "high" : "high";
    syncTokenThinkingFields();
    $("aiTokenModal").classList.remove("hide");
    document.body.style.overflow = "hidden";
    setTimeout(() => $("tfName").focus(), 40);
  }

  function closeAiTokenModal() {
    $("aiTokenModal").classList.add("hide");
    $("aiTokenFormErr").textContent = "";
    if (
      $("candPreviewModal").classList.contains("hide") &&
      $("resumeUploadModal").classList.contains("hide") &&
      $("intakeResumeModal").classList.contains("hide") &&
      $("previewModal").classList.contains("hide")
    ) {
      document.body.style.overflow = "";
    }
  }

  $("tfProvider").onchange = syncTokenThinkingFields;
  $("tfThinking").onchange = syncTokenThinkingFields;
  $("tfPresets").querySelectorAll("[data-preset]").forEach((btn) => {
    btn.onclick = () => {
      const p = AI_PRESETS[btn.dataset.preset];
      if (!p) return;
      if (!$("tfId").value) $("tfName").value = p.name;
      $("tfProvider").value = p.provider;
      $("tfBaseUrl").value = p.base_url;
      $("tfModel").value = p.model;
      $("tfThinking").checked = p.thinking_enabled;
      $("tfEffort").value = p.reasoning_effort;
      $("tfTimeout").value = String(p.timeout_seconds);
      syncTokenThinkingFields();
    };
  });
  $("aiTokenModalClose").onclick = closeAiTokenModal;
  $("aiTokenModalCancel").onclick = closeAiTokenModal;
  $("aiTokenModal").onclick = (e) => {
    if (e.target === $("aiTokenModal")) closeAiTokenModal();
  };

  $("aiTokenForm").onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $("aiTokenFormErr");
    errEl.textContent = "";
    const scenes = [];
    if ($("tfSceneScoring").checked) scenes.push("scoring");
    if ($("tfSceneResume").checked) scenes.push("resume_parse");
    if ($("tfSceneJob")?.checked) scenes.push("job_generate");
    if (!scenes.length) {
      errEl.textContent = "请至少选择一个适用 AI 场景";
      return;
    }
    const id = $("tfId").value.trim();
    const apiKey = $("tfApiKey").value.trim();
    if (!id && apiKey.length < 4) {
      errEl.textContent = "请输入有效的 API Key";
      return;
    }

    const payload = {
      name: $("tfName").value.trim(),
      provider: $("tfProvider").value,
      base_url: $("tfBaseUrl").value.trim(),
      model: $("tfModel").value.trim(),
      priority: Number($("tfPriority").value || 10),
      timeout_seconds: Number($("tfTimeout").value || 120),
      scenes,
      enabled: $("tfEnabled").checked,
      thinking_enabled: $("tfProvider").value === "deepseek" ? $("tfThinking").checked : false,
      reasoning_effort: $("tfEffort").value || "high",
      ...(apiKey ? { api_key: apiKey } : {}),
    };

    const submitBtn = $("aiTokenFormSubmit");
    submitBtn.disabled = true;
    try {
      if (id) {
        await api(`/ai-tokens/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
        showToast("已更新模型 Token 配置");
      } else {
        await api("/ai-tokens", { method: "POST", body: JSON.stringify(payload) });
        showToast("已添加模型 Token 线路");
      }
      closeAiTokenModal();
      await Promise.all([loadAiTokens(), loadSettings()]);
    } catch (err) {
      errEl.textContent = err.message || "保存失败";
    } finally {
      submitBtn.disabled = false;
    }
  };

  let reorderingTokens = false;
  async function swapTokenPriority(idxA, idxB) {
    if (reorderingTokens) return;
    const list = state.aiTokens;
    const a = list[idxA];
    const b = list[idxB];
    if (!a || !b) return;
    reorderingTokens = true;
    const reordered = [...list];
    reordered[idxA] = b;
    reordered[idxB] = a;
    const items = reordered.map((t, idx) => ({ id: t.id, priority: (idx + 1) * 10 }));
    try {
      await api("/ai-tokens/reorder", { method: "POST", body: JSON.stringify({ items }) });
      showToast("已更新模型切换优先级顺序");
      await loadAiTokens();
    } catch (err) {
      showToast(err.message || "调整优先级失败");
    } finally {
      reorderingTokens = false;
    }
  }

  function renderTokensView() {
    const root = $("tokensView");
    if (!root) return;
    const items = state.aiTokens || [];
    const routing = state.aiRouting || { failover_enabled: true, cooldown_seconds: 180, env_fallback_enabled: true };
    const envFb = state.aiEnvFallback || { scorer: "deepseek", model: "-", configured: false };
    const logs = state.aiLogs || [];
    const st = state.aiTokenStats || { total_tokens: 0, enabled_tokens: 0, cooling_tokens: 0, calls_24h: 0, ok_24h: 0, failovers_24h: 0, avg_latency_ms: null };

    const enabledList = items.filter((t) => t.enabled);
    const primaryToken = enabledList[0] || null;

    // 构造可视化 A -> B -> C 智能容灾切换链路
    const chainNodes = [];
    enabledList.forEach((t, idx) => {
      const dotCls = t.in_cooldown ? "warn" : t.last_status === "ok" ? "" : t.last_status === "failed" ? "err" : "idle";
      const roleLabel = idx === 0 ? "主线路" : `备选 #${idx + 1}`;
      chainNodes.push(
        `<span class="token-chain-node ${idx === 0 ? "is-primary" : ""} ${t.in_cooldown ? "is-cooling" : ""}">
           <i class="token-chain-dot ${dotCls}"></i>
           <b>${roleLabel}</b>
           <span>${esc(t.name)}</span>
           <code style="font-size:11px;color:var(--color-sub)">${esc(t.model)}</code>
           ${t.in_cooldown ? `<span class="tag tag-warn">冷却 ${t.cooldown_remaining_seconds}s</span>` : ""}
         </span>`,
      );
    });
    if (routing.env_fallback_enabled && envFb.configured) {
      chainNodes.push(
        `<span class="token-chain-node is-fallback-env">
           <i class="token-chain-dot idle"></i>
           <span>环境变量兜底 · ${esc(envFb.model)}</span>
         </span>`,
      );
    }
    const chainHtml = chainNodes.length
      ? chainNodes.join(`<span class="token-chain-arrow">→</span>`)
      : `<span class="faint">尚未启用任何模型线路，请点击右上角「+ 添加模型 Token」配置您的主用与备用 AI API</span>`;

    root.innerHTML = `
      <div class="settings-wrap">
        ${
          state.aiTokensBackendOutdated
            ? `<div class="err-banner">当前线上后端服务尚未同步 Token管理接口（007 迁移），请更新并重启后端容器后即可在线管理多模型 API 与智能切换。</div>`
            : ""
        }

        <!-- KPI 统计条 -->
        <section class="ph-metrics" aria-label="AI Token 核心概览">
          <article class="ph-metric">
            <div class="ph-metric-top"><span class="ph-metric-label">启用模型线路</span></div>
            <div class="ph-metric-value-row"><strong class="c-brand">${st.enabled_tokens}</strong><span class="ph-metric-unit">/ ${st.total_tokens} 条已配置</span></div>
            <div class="ph-metric-sub">${st.cooling_tokens > 0 ? `冷却降权中 ${st.cooling_tokens} 条` : "全部启用线路状态正常"}</div>
          </article>
          <article class="ph-metric">
            <div class="ph-metric-top"><span class="ph-metric-label">当前主用模型</span></div>
            <div class="ph-metric-value-row"><strong style="font-size:18px;letter-spacing:-0.01em">${esc(primaryToken ? primaryToken.model : envFb.configured ? envFb.model : "未配置")}</strong></div>
            <div class="ph-metric-sub">${primaryToken ? `${esc(primaryToken.name)}（${AI_PROVIDER_LABEL[primaryToken.provider] || primaryToken.provider}）` : "当前使用环境变量默认配置"}</div>
          </article>
          <article class="ph-metric">
            <div class="ph-metric-top"><span class="ph-metric-label">智能故障切换</span></div>
            <div class="ph-metric-value-row"><strong class="${routing.failover_enabled ? "c-green" : ""}">${routing.failover_enabled ? "已开启" : "已关闭"}</strong><span class="ph-metric-unit">冷却 ${routing.cooldown_seconds}s</span></div>
            <div class="ph-metric-sub">${routing.failover_enabled ? "A 模型异常时自动切 B 模型" : "仅调用最高优先级线路"}</div>
          </article>
          <article class="ph-metric">
            <div class="ph-metric-top"><span class="ph-metric-label">近 24h AI 调用 / 自动切换</span></div>
            <div class="ph-metric-value-row"><strong>${st.calls_24h}</strong><span class="ph-metric-unit">成功 ${st.ok_24h}</span></div>
            <div class="ph-metric-sub">自动容灾切换 ${st.failovers_24h} 次${st.avg_latency_ms ? ` · 均耗时 ${(st.avg_latency_ms / 1000).toFixed(1)}s` : ""}</div>
          </article>
        </section>

        <!-- 智能切换链路与策略配置 -->
        <section class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>多模型智能切换链路与策略</h2>
              <p>所有 AI 初面评分与简历 AI 识别统一按此优先级顺序调度；当 A 模型出现限流、余额不足、超时或返回异常时自动切换至 B 模型</p>
            </div>
            <button class="btn btn-primary" type="button" id="addAiTokenBtn"${state.aiTokensBackendOutdated ? " disabled" : ""}>+ 添加模型 Token</button>
          </div>
          <div class="ph-panel-body">
            <div class="token-chain">${chainHtml}</div>

            <div class="routing-bar">
              <div class="routing-controls">
                <label class="routing-toggle">
                  <input type="checkbox" class="toggle-switch" id="rtFailoverToggle"${routing.failover_enabled ? " checked" : ""}${state.aiTokensBackendOutdated ? " disabled" : ""}>
                  <span>启用故障自动切换（A → B → C）</span>
                </label>
                <label class="routing-toggle">
                  <input type="checkbox" class="toggle-switch" id="rtEnvFallbackToggle"${routing.env_fallback_enabled ? " checked" : ""}${state.aiTokensBackendOutdated ? " disabled" : ""}>
                  <span>全部失败时允许回退环境变量配置</span>
                </label>
                <label class="routing-cooldown-wrap">
                  <span>异常冷却时长</span>
                  <select id="rtCooldownSel"${state.aiTokensBackendOutdated ? " disabled" : ""}>
                    <option value="0"${routing.cooldown_seconds === 0 ? " selected" : ""}>不冷却（每次重尝）</option>
                    <option value="60"${routing.cooldown_seconds === 60 ? " selected" : ""}>60 秒</option>
                    <option value="180"${routing.cooldown_seconds === 180 ? " selected" : ""}>180 秒（推荐）</option>
                    <option value="300"${routing.cooldown_seconds === 300 ? " selected" : ""}>5 分钟</option>
                    <option value="600"${routing.cooldown_seconds === 600 ? " selected" : ""}>10 分钟</option>
                  </select>
                </label>
              </div>
              <span class="faint">密钥均使用 AES-256-GCM 加密存储，接口绝不回传明文</span>
            </div>
          </div>
        </section>

        <!-- 模型 Token 列表 -->
        <section class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>已配置模型 Token 列表 <span class="ph-count">${items.length}</span></h2>
              <p>按优先级数值从小到大排序，可通过「上移 / 下移」实时调整主备顺序</p>
            </div>
          </div>
          <div class="ph-panel-body">
            ${
              items.length
                ? `<div class="token-list">
                    ${items
                      .map((t, idx) => {
                        const enabledIdx = enabledList.findIndex((x) => x.id === t.id);
                        const rankTitle = !t.enabled ? "已停用" : enabledIdx === 0 ? "主线路" : `备选 #${enabledIdx + 1}`;
                        const statusTag = t.in_cooldown
                          ? `<span class="tag tag-warn">冷却中 · 剩 ${t.cooldown_remaining_seconds}s</span>`
                          : t.last_status === "ok"
                            ? `<span class="tag tag-good">健康${t.last_latency_ms ? ` · ${t.last_latency_ms}ms` : ""}</span>`
                            : t.last_status === "failed"
                              ? `<span class="tag tag-red">上次调用异常</span>`
                              : `<span class="tag">待测试</span>`;
                        const testing = state.testingTokenId === t.id;
                        return `<article class="token-card ${!t.enabled ? "is-disabled" : ""} ${t.in_cooldown ? "is-cooling" : ""}">
                          <div class="token-card-left">
                            <div class="token-rank ${!t.enabled || enabledIdx > 0 ? "is-backup" : ""}">
                              <span>P${t.priority}</span>
                              <small>${rankTitle}</small>
                            </div>
                            <div class="token-card-body">
                              <div class="token-card-title">
                                <strong>${esc(t.name)}</strong>
                                <span class="tag tag-blue">${esc(AI_PROVIDER_LABEL[t.provider] || t.provider)}</span>
                                ${statusTag}
                                ${(t.scenes || []).map((sc) => `<span class="tag">${esc(AI_SCENE_LABEL[sc] || sc)}</span>`).join("")}
                                ${t.provider === "deepseek" && t.thinking_enabled ? `<span class="tag tag-purple">思考 · ${esc(t.reasoning_effort)}</span>` : ""}
                              </div>
                              <div class="token-meta-row">
                                <span>模型：<code>${esc(t.model)}</code></span>
                                <span>密钥：<code>${esc(t.api_key_mask || "已加密")}</code></span>
                                <span>地址：<code>${esc(t.base_url)}</code></span>
                                <span>超时：${t.timeout_seconds}s</span>
                                <span>累计调用 ${t.total_calls} 次${t.total_failures > 0 ? `（失败 ${t.total_failures}）` : ""}</span>
                                ${t.last_used_at ? `<span>最近调用 ${fmt(t.last_used_at)}</span>` : ""}
                              </div>
                              ${t.last_error ? `<div class="token-err-line">最近错误：${esc(t.last_error)}</div>` : ""}
                            </div>
                          </div>
                          <div class="token-card-actions">
                            <button type="button" class="btn btn-sm" data-tk-up="${idx}"${idx === 0 ? " disabled" : ""} title="提高优先级">↑</button>
                            <button type="button" class="btn btn-sm" data-tk-down="${idx}"${idx === items.length - 1 ? " disabled" : ""} title="降低优先级">↓</button>
                            <button type="button" class="btn btn-sm btn-soft" data-tk-test="${t.id}"${testing ? " disabled" : ""}>${testing ? "测试中…" : "测试连通"}</button>
                            ${t.in_cooldown ? `<button type="button" class="btn btn-sm" data-tk-unfreeze="${t.id}">解除冷却</button>` : ""}
                            <button type="button" class="btn btn-sm" data-tk-toggle="${t.id}" data-tk-enabled="${t.enabled ? "1" : "0"}">${t.enabled ? "停用" : "启用"}</button>
                            <button type="button" class="btn btn-sm" data-tk-edit="${t.id}">编辑</button>
                            <button type="button" class="btn btn-sm btn-danger" data-tk-del="${t.id}" data-tk-name="${esc(t.name)}">删除</button>
                          </div>
                        </article>`;
                      })
                      .join("")}
                  </div>`
                : `<div class="empty-state">
                     <strong>尚未在后台配置 AI 模型 Token</strong>
                     当前系统正在使用环境变量配置（${esc(envFb.scorer)} / ${esc(envFb.model)}）。点击右上角「+ 添加模型 Token」即可配置主备多模型并开启故障自动切换。
                   </div>`
            }
          </div>
        </section>

        <!-- AI 调用与自动切换日志 -->
        <section class="ph-panel">
          <div class="ph-panel-head">
            <div class="ph-panel-title">
              <h2>近期 AI 调用与自动切换日志 <span class="ph-count">${logs.length}</span></h2>
              <p>实时追踪初面评分、简历识别与连通测试所使用的线路、耗时及故障容灾切换记录</p>
            </div>
          </div>
          <div class="ph-panel-body" style="padding:0">
            ${
              logs.length
                ? `<div class="table-wrap">
                    <table class="ai-log-table">
                      <thead>
                        <tr>
                          <th>时间</th>
                          <th>场景</th>
                          <th>模型线路</th>
                          <th>状态 / 切换</th>
                          <th>耗时</th>
                          <th>对象 / 详情</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${logs
                          .map(
                            (l) => `<tr>
                              <td class="tabular">${fmtFull(l.created_at)}</td>
                              <td><span class="tag">${esc(AI_SCENE_LABEL[l.scene] || l.scene)}</span></td>
                              <td><strong>${esc(l.token_name)}</strong> <span class="faint">${esc(l.model)}</span></td>
                              <td>
                                ${l.status === "ok" ? `<span class="tag tag-good">成功</span>` : `<span class="tag tag-red">失败</span>`}
                                ${l.is_fallback ? `<span class="tag tag-purple" style="margin-left:4px">自动切换 #${l.attempt_index}</span>` : ""}
                              </td>
                              <td class="tabular">${l.latency_ms != null ? `${l.latency_ms} ms` : "–"}</td>
                              <td style="max-width:340px;word-break:break-word">${
                                l.error
                                  ? `<span style="color:var(--color-danger-text)">${esc(l.error)}</span>`
                                  : `<span class="faint">${esc(l.target_ref || "正常")}</span>`
                              }</td>
                            </tr>`,
                          )
                          .join("")}
                      </tbody>
                    </table>
                  </div>`
                : `<div class="empty-state">暂无后台 Token 调用日志</div>`
            }
          </div>
        </section>
      </div>
    `;

    $("addAiTokenBtn").onclick = () => openAiTokenModal(null);

    const saveRouting = async (patch) => {
      try {
        const r = await api("/ai-tokens/routing", { method: "PATCH", body: JSON.stringify(patch) });
        state.aiRouting = r.routing;
        showToast("已更新智能切换策略");
        renderTokensView();
      } catch (err) {
        showToast(err.message || "更新策略失败");
        await loadAiTokens();
      }
    };
    $("rtFailoverToggle").onchange = (e) => saveRouting({ failover_enabled: e.target.checked });
    $("rtEnvFallbackToggle").onchange = (e) => saveRouting({ env_fallback_enabled: e.target.checked });
    $("rtCooldownSel").onchange = (e) => saveRouting({ cooldown_seconds: Number(e.target.value) });

    root.querySelectorAll("[data-tk-up]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.tkUp);
        if (i > 0) swapTokenPriority(i, i - 1);
      };
    });
    root.querySelectorAll("[data-tk-down]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.tkDown);
        if (i < items.length - 1) swapTokenPriority(i, i + 1);
      };
    });
    root.querySelectorAll("[data-tk-edit]").forEach((btn) => {
      btn.onclick = () => {
        const tok = items.find((x) => x.id === Number(btn.dataset.tkEdit));
        if (tok) openAiTokenModal(tok);
      };
    });
    root.querySelectorAll("[data-tk-toggle]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.tkToggle);
        const nextEnabled = btn.dataset.tkEnabled !== "1";
        btn.disabled = true;
        try {
          await api(`/ai-tokens/${id}`, { method: "PATCH", body: JSON.stringify({ enabled: nextEnabled }) });
          showToast(nextEnabled ? "已启用该模型线路" : "已停用该模型线路");
          await Promise.all([loadAiTokens(), loadSettings()]);
        } catch (err) {
          showToast(err.message || "操作失败");
          btn.disabled = false;
        }
      };
    });
    root.querySelectorAll("[data-tk-unfreeze]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.tkUnfreeze);
        btn.disabled = true;
        try {
          await api(`/ai-tokens/${id}`, { method: "PATCH", body: JSON.stringify({ reset_cooldown: true }) });
          showToast("已解除冷却，该线路恢复正常调度");
          await loadAiTokens();
        } catch (err) {
          showToast(err.message || "解除冷却失败");
          btn.disabled = false;
        }
      };
    });
    root.querySelectorAll("[data-tk-test]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.tkTest);
        state.testingTokenId = id;
        renderTokensView();
        try {
          const res = await api(`/ai-tokens/${id}/test`, { method: "POST" });
          showToast(res.ok ? res.message : `连通测试失败：${res.message}`);
        } catch (err) {
          showToast(err.message || "测试失败");
        } finally {
          state.testingTokenId = null;
          await loadAiTokens();
        }
      };
    });
    root.querySelectorAll("[data-tk-del]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.tkDel);
        if (!confirm(`确定删除模型 Token「${btn.dataset.tkName}」吗？`)) return;
        btn.disabled = true;
        try {
          await api(`/ai-tokens/${id}`, { method: "DELETE" });
          showToast("已删除模型 Token");
          await Promise.all([loadAiTokens(), loadSettings()]);
        } catch (err) {
          showToast(err.message || "删除失败");
          btn.disabled = false;
        }
      };
    });
  }

  // ==================== 简历预览弹窗 ====================

  async function openPreviewModal(candId, attId, filename, mime) {
    const modal = $("previewModal");
    const body = $("previewBody");
    const url = `/api/admin/candidates/${candId}/attachments/${attId}`;
    $("previewTitle").textContent = filename || "附件预览";
    $("previewDownload").href = url;
    $("previewDownload").setAttribute("download", filename || "resume");
    modal.classList.remove("hide");
    document.body.style.overflow = "hidden";

    if (mime && mime.startsWith("image/")) {
      body.innerHTML = `<img src="${url}?inline=1" alt="${esc(filename)}">`;
    } else if (mime === "application/pdf") {
      body.innerHTML = `<iframe src="${url}?inline=1" title="${esc(filename)}"></iframe>`;
    } else if (mime && (mime.includes("msword") || mime.includes("wordprocessingml"))) {
      body.innerHTML = `<div class="empty-state"><strong>Word 文档暂不支持浏览器直接预览</strong>请点击右上角「下载原文件」打开查看（${esc(filename)}）</div>`;
    } else {
      body.innerHTML = `<div class="empty-state">正在读取文本内容…</div>`;
      try {
        const res = await fetch(`${url}?inline=1`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const txt = await res.text();
        body.innerHTML = `<pre class="modal-text">${esc(txt)}</pre>`;
      } catch {
        body.innerHTML = `<div class="empty-state">无法预览，请点击右上角下载原文件</div>`;
      }
    }
  }

  function closePreviewModal() {
    $("previewModal").classList.add("hide");
    $("previewBody").innerHTML = "";
    if ($("candPreviewModal").classList.contains("hide") && $("resumeUploadModal").classList.contains("hide")) {
      document.body.style.overflow = "";
    }
  }

  $("previewClose").onclick = closePreviewModal;
  $("previewModal").onclick = (e) => {
    if (e.target === $("previewModal")) closePreviewModal();
  };
  // ==================== 视图 3：用户管理（超级管理员） ====================

  function isBuiltinAdminUser(u) {
    return Boolean(u && (u.is_builtin || String(u.username || "").toLowerCase() === "admin"));
  }

  function isSelfUser(u) {
    if (!u || !state.me) return false;
    if (state.me.id != null) return Number(state.me.id) === Number(u.id);
    return isBuiltinAdminUser(u) && state.me.role === "super_admin" && state.me.via === "password";
  }

  function canChangeOwnPassword() {
    if (!state.me) return false;
    if (typeof state.me.can_change_password === "boolean") return state.me.can_change_password;
    return state.me.via !== "cli" && (state.me.id != null || state.me.username === "admin");
  }

  function renderMeIdentity() {
    if (!state.me) return;
    const name = state.me.name || "管理员";
    $("meName").textContent = name;
    $("meAvatar").textContent = name.slice(0, 1);
    const roleText = ROLE_LABEL[state.me.role] || "管理员";
    const subTitle = state.me.title && state.me.title !== roleText ? `${roleText} · ${state.me.title}` : roleText;
    $("meVia").textContent = subTitle;
    $("meVia").title = subTitle;
    if ($("changePwdBtn")) {
      $("changePwdBtn").classList.toggle("hide", !canChangeOwnPassword());
    }
  }

  function renderUsersView() {
    const users = state.users || [];
    const hrCount = users.filter((u) => u.role === "hr").length;
    const superCount = users.filter((u) => u.role === "super_admin").length;
    const activeCount = users.filter((u) => u.status === "active").length;
    const showSelfPwdBtn = canChangeOwnPassword();

    $("usersView").innerHTML = `
      <section class="ph-metrics" aria-label="用户账号统计">
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">后台账号总数</span></div>
          <div class="ph-metric-value-row"><strong>${users.length}</strong><span class="ph-metric-unit">人</span></div>
          <div class="ph-metric-sub">含系统内置超级管理员</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">HR 岗位账号</span></div>
          <div class="ph-metric-value-row"><strong class="c-green">${hrCount}</strong><span class="ph-metric-unit">人</span></div>
          <div class="ph-metric-sub">可查看、评估候选人并同步面试日历</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">超级管理员</span></div>
          <div class="ph-metric-value-row"><strong class="c-brand">${superCount}</strong><span class="ph-metric-unit">人</span></div>
          <div class="ph-metric-sub">含用户权限管理与飞书机器人绑定</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">正常启用</span></div>
          <div class="ph-metric-value-row"><strong class="c-amber">${activeCount}</strong><span class="ph-metric-unit">/ ${users.length}</span></div>
          <div class="ph-metric-sub">已停用 ${users.length - activeCount} 个账号</div>
        </article>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h2>用户与 HR 岗位管理 <span class="ph-count">${users.length}</span></h2>
            <p>超级管理员可管理全部后台账号（含系统管理员与 HR 岗位账号）并修改自己的登录密码</p>
          </div>
          <div class="list-head-actions">
            ${showSelfPwdBtn ? `<button class="btn" type="button" id="usersChangePwdBtn">修改我的密码</button>` : ""}
            <button class="btn btn-primary" type="button" id="addUserBtn">+ 新增 HR 岗位账号</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="cand-table" style="min-width:900px">
            <thead>
              <tr>
                <th>成员 / 账号</th>
                <th>角色权限</th>
                <th>岗位名称</th>
                <th>联系方式 / 飞书绑定</th>
                <th>状态</th>
                <th>最近登录</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              ${
                users.length
                  ? users
                      .map((u) => {
                        const isBuiltin = isBuiltinAdminUser(u);
                        const isSelf = isSelfUser(u);
                        const lockDanger = isSelf || isBuiltin;
                        const lockTip = isBuiltin ? "系统内置超级管理员不可停用或删除" : "不能停用或删除当前登录账号";
                        return `<tr>
                          <td>
                            <div class="who-cell">
                              <div class="cand-avatar">${esc((u.name || "?").slice(0, 1))}</div>
                              <div>
                                <div class="who-name">
                                  <span>${esc(u.name)}</span>
                                  ${isBuiltin ? `<span class="tag tag-warn">内置超管</span>` : ""}
                                  ${isSelf ? `<span class="tag tag-blue">当前登录</span>` : ""}
                                </div>
                                <div class="who-sub">${esc(u.username)}</div>
                              </div>
                            </div>
                          </td>
                          <td><span class="tag ${u.role === "super_admin" ? "tag-blue" : "tag-good"}">${ROLE_LABEL[u.role] || u.role}</span></td>
                          <td>${esc(u.title || (u.role === "super_admin" ? "超级管理员" : "HR 招聘专员"))}</td>
                          <td>
                            <div>${esc(u.email || "未填邮箱")}</div>
                            <div class="who-sub">${u.feishu_open_id ? `飞书 ${esc(u.feishu_open_id)}` : "未绑定飞书 Open ID"}</div>
                          </td>
                          <td><span class="tag ${u.status === "active" ? "tag-good" : "tag-red"}">${u.status === "active" ? "已启用" : "已停用"}</span></td>
                          <td>
                            <div class="time-main">${u.last_login_at ? fmtFull(u.last_login_at) : "尚未登录"}</div>
                            <div class="time-sub">由 ${esc(u.created_by)} 创建</div>
                          </td>
                          <td>
                            <div class="row-actions">
                              ${isSelf && showSelfPwdBtn ? `<button class="btn btn-sm btn-primary" type="button" data-change-self-pwd="1">修改密码</button>` : ""}
                              <button class="btn btn-sm" type="button" data-edit-user="${u.id}">编辑</button>
                              <button class="btn btn-sm" type="button" data-toggle-user="${u.id}" data-next-status="${u.status === "active" ? "disabled" : "active"}" ${lockDanger ? `disabled title="${lockTip}"` : ""}>${u.status === "active" ? "停用" : "启用"}</button>
                              <button class="btn btn-sm btn-danger" type="button" data-del-user="${u.id}" data-del-name="${esc(u.name)}" ${lockDanger ? `disabled title="${lockTip}"` : ""}>删除</button>
                            </div>
                          </td>
                        </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="7"><div class="empty-state"><strong>暂无后台账号</strong>点击右上角「新增 HR 岗位账号」创建第一位成员</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </section>
    `;

    $("addUserBtn").onclick = () => openUserModal(null);
    if ($("usersChangePwdBtn")) {
      $("usersChangePwdBtn").onclick = () => openPasswordModal();
    }
    document.querySelectorAll("[data-change-self-pwd]").forEach((btn) => {
      btn.onclick = () => openPasswordModal();
    });
    document.querySelectorAll("[data-edit-user]").forEach((btn) => {
      btn.onclick = () => {
        const u = state.users.find((x) => Number(x.id) === Number(btn.dataset.editUser));
        if (u) openUserModal(u);
      };
    });
    document.querySelectorAll("[data-toggle-user]").forEach((btn) => {
      btn.onclick = async () => {
        const nextStatus = btn.dataset.nextStatus;
        btn.disabled = true;
        try {
          await api(`/users/${btn.dataset.toggleUser}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
          showToast(nextStatus === "active" ? "账号已启用" : "账号已停用");
          await loadUsers();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });
    document.querySelectorAll("[data-del-user]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(`确定删除账号「${btn.dataset.delName}」吗？删除后该成员将无法登录后台。`)) return;
        btn.disabled = true;
        try {
          await api(`/users/${btn.dataset.delUser}`, { method: "DELETE" });
          showToast("账号已删除");
          await loadUsers();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });
  }

  function openUserModal(user) {
    const isBuiltin = isBuiltinAdminUser(user);
    const isSelf = isSelfUser(user);
    $("userFormErr").textContent = "";
    $("ufId").value = user ? String(user.id) : "";
    $("userModalTitle").textContent = user ? `编辑账号 · ${user.name}` : "新增 HR 岗位账号";
    $("ufName").value = user?.name || "";
    $("ufUsername").value = user?.username || "";
    $("ufUsername").disabled = Boolean(user);
    $("ufRole").value = user?.role || "hr";
    $("ufRole").disabled = isBuiltin || isSelf;
    $("ufTitle").value = user?.title || (user?.role === "super_admin" ? "超级管理员" : "HR 招聘专员");
    $("ufEmail").value = user?.email || "";
    $("ufFeishuOpenId").value = user?.feishu_open_id || "";
    $("ufPassword").value = "";
    $("ufPassword").required = !user;
    $("ufPassword").disabled = isSelf;
    $("ufPasswordField").classList.toggle("hide", isSelf);
    $("ufSelfPwdField").classList.toggle("hide", !isSelf);
    $("ufPasswordLabel").textContent = user ? "重置密码（留空则不修改）" : "初始密码（至少 6 位）*";
    $("userModal").classList.remove("hide");
  }

  function closeUserModal() {
    $("userModal").classList.add("hide");
  }
  $("userModalClose").onclick = closeUserModal;
  $("userModalCancel").onclick = closeUserModal;
  $("userModal").onclick = (e) => {
    if (e.target === $("userModal")) closeUserModal();
  };
  $("ufGoChangePwd").onclick = () => {
    closeUserModal();
    openPasswordModal();
  };

  function openPasswordModal() {
    $("passwordFormErr").textContent = "";
    $("pfCurrent").value = "";
    $("pfNew").value = "";
    $("pfConfirm").value = "";
    const uname = state.me?.username ? `（账号：${state.me.username}）` : "";
    $("pwdAccountTip").innerHTML = `正在为 <strong>${esc(state.me?.name || "当前管理员")}</strong>${esc(uname)} 修改登录密码，修改后请使用新密码登录。`;
    $("passwordModal").classList.remove("hide");
    setTimeout(() => $("pfCurrent").focus(), 30);
  }

  function closePasswordModal() {
    $("passwordModal").classList.add("hide");
  }
  $("passwordModalClose").onclick = closePasswordModal;
  $("passwordModalCancel").onclick = closePasswordModal;
  $("passwordModal").onclick = (e) => {
    if (e.target === $("passwordModal")) closePasswordModal();
  };
  $("changePwdBtn").onclick = () => openPasswordModal();

  $("passwordForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("passwordFormSubmit");
    const errEl = $("passwordFormErr");
    errEl.textContent = "";
    const currentPassword = $("pfCurrent").value;
    const newPassword = $("pfNew").value;
    const confirmPassword = $("pfConfirm").value;

    if (!currentPassword) {
      errEl.textContent = "请输入当前密码";
      return;
    }
    if (newPassword.length < 6) {
      errEl.textContent = "新密码至少 6 位";
      return;
    }
    if (newPassword !== confirmPassword) {
      errEl.textContent = "两次输入的新密码不一致";
      return;
    }
    if (newPassword === currentPassword) {
      errEl.textContent = "新密码不能与当前密码相同";
      return;
    }

    btn.disabled = true;
    try {
      await api("/me/password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      closePasswordModal();
      showToast("密码修改成功，下次登录请使用新密码");
    } catch (err) {
      errEl.textContent = err.message || "密码修改失败";
    } finally {
      btn.disabled = false;
    }
  };

  $("ufRole").onchange = () => {
    if (!$("ufId").value) {
      $("ufTitle").value = $("ufRole").value === "super_admin" ? "超级管理员" : "HR 招聘专员";
    }
  };

  $("userForm").onsubmit = async (e) => {
    e.preventDefault();
    const id = $("ufId").value;
    const btn = $("userFormSubmit");
    const errEl = $("userFormErr");
    errEl.textContent = "";
    btn.disabled = true;
    try {
      const payload = {
        name: $("ufName").value.trim(),
        role: $("ufRole").value,
        title: $("ufTitle").value.trim(),
        email: $("ufEmail").value.trim(),
        feishu_open_id: $("ufFeishuOpenId").value.trim(),
      };
      const pwd = $("ufPassword").disabled ? "" : $("ufPassword").value;
      if (!id) {
        payload.username = $("ufUsername").value.trim();
        payload.password = pwd;
        await api("/users", { method: "POST", body: JSON.stringify(payload) });
        showToast("HR 账号创建成功");
      } else {
        if (pwd) payload.password = pwd;
        if (!payload.email) payload.email = null;
        if (!payload.feishu_open_id) payload.feishu_open_id = null;
        const res = await api(`/users/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
        if (res.user && isSelfUser(res.user)) {
          state.me = {
            ...state.me,
            id: Number(res.user.id),
            name: res.user.name,
            role: res.user.role,
            title: res.user.title,
            username: res.user.username,
          };
          renderMeIdentity();
        }
        showToast(pwd ? "账号信息与密码已更新" : "账号信息已更新");
      }
      closeUserModal();
      await loadUsers();
    } catch (err) {
      errEl.textContent = err.message || "保存失败";
    } finally {
      btn.disabled = false;
    }
  };

  // ==================== 视图 4：飞书机器人与日历管理 ====================

  function renderBotsView() {
    const bots = state.bots || [];
    const schedules = state.schedules || [];
    const logs = state.botLogs || [];
    const canManage = isSuperAdmin();

    const dailyOnCount = bots.filter((b) => b.enabled && b.daily_report_enabled).length;
    const calOnCount = bots.filter((b) => b.enabled && b.calendar_sync_enabled && b.app_id && b.has_app_secret).length;
    const syncedSchedCount = schedules.filter((s) => s.sync_status === "synced").length;

    const subTabBody =
      state.botsSubTab === "schedules"
        ? schedules.length
          ? `<div class="table-wrap"><table class="cand-table" style="min-width:860px">
              <thead>
                <tr>
                  <th>候选人</th>
                  <th>面试主题与时间</th>
                  <th>面试官 / 地点</th>
                  <th>关联机器人</th>
                  <th>飞书日历状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                ${schedules
                  .map((sc) => {
                    const stInfo = SYNC_STATUS[sc.sync_status] || { label: sc.sync_status, cls: "" };
                    return `<tr>
                      <td>
                        <div class="who-name"><span>${esc(sc.candidate_name)}</span></div>
                        <div class="who-sub">${esc(sc.candidate_code)}</div>
                      </td>
                      <td>
                        <div style="font-weight:600">${esc(sc.title)}</div>
                        <div class="who-sub">${fmtFull(sc.start_at)} – ${fmt(sc.end_at)}</div>
                      </td>
                      <td>
                        <div>${esc(sc.interviewer_name || "未指定面试官")}</div>
                        <div class="who-sub">${esc(sc.location || "飞书视频会议")}</div>
                      </td>
                      <td>${esc(sc.bot_name || "默认配置")}</td>
                      <td>
                        <span class="tag ${stInfo.cls}">${stInfo.label}</span>
                        ${sc.feishu_event_id ? `<div class="who-sub">日程 ${esc(sc.feishu_event_id.slice(0, 18))}</div>` : ""}
                        ${sc.sync_error ? `<div class="who-sub" style="color:var(--color-danger-text)" title="${esc(sc.sync_error)}">${esc(sc.sync_error.slice(0, 28))}</div>` : ""}
                      </td>
                      <td>
                        <div class="row-actions">
                          ${sc.sync_status !== "synced" ? `<button class="btn btn-sm btn-soft" type="button" data-bot-resync="${sc.id}">同步日历</button>` : ""}
                          <button class="btn btn-sm" type="button" data-bot-open-cand="${sc.session_id}">看候选人</button>
                          <button class="btn btn-sm btn-danger" type="button" data-bot-del-sched="${sc.id}">取消</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table></div>`
          : `<div class="empty-state"><strong>暂无面试日程</strong>可在候选人预览弹窗或详情页点击「安排面试 · 同步飞书日历」创建</div>`
        : logs.length
          ? `<div class="table-wrap"><table class="log-table">
              <thead><tr><th>时间</th><th>机器人</th><th>类型</th><th>结果</th><th>摘要 / 错误信息</th><th>触发人</th></tr></thead>
              <tbody>
                ${logs
                  .map(
                    (l) => `<tr>
                      <td class="tabular" style="white-space:nowrap">${fmtFull(l.created_at)}</td>
                      <td>${esc(l.bot_name || "已删除机器人")}</td>
                      <td><span class="tag">${LOG_KIND[l.kind] || l.kind}</span></td>
                      <td><span class="tag ${l.status === "ok" ? "tag-good" : "tag-red"}">${l.status === "ok" ? "成功" : "失败"}</span></td>
                      <td>
                        <div>${esc(l.summary)}</div>
                        ${l.error ? `<div class="who-sub" style="color:var(--color-danger-text)">${esc(l.error)}</div>` : ""}
                      </td>
                      <td>${esc(l.created_by)}</td>
                    </tr>`,
                  )
                  .join("")}
              </tbody>
            </table></div>`
          : `<div class="empty-state"><strong>暂无推送与同步日志</strong>点击机器人的「测试连通」或「立即推送日报」后将在此记录</div>`;

    $("botsView").innerHTML = `
      <section class="ph-metrics" aria-label="飞书机器人统计">
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">已绑定飞书机器人</span></div>
          <div class="ph-metric-value-row"><strong>${bots.length}</strong><span class="ph-metric-unit">个</span></div>
          <div class="ph-metric-sub">已启用 ${bots.filter((b) => b.enabled).length} 个</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">自动推送日报</span></div>
          <div class="ph-metric-value-row"><strong class="c-brand">${dailyOnCount}</strong><span class="ph-metric-unit">个启用</span></div>
          <div class="ph-metric-sub">后台按设定时间自动汇总推送</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">飞书日历同步</span></div>
          <div class="ph-metric-value-row"><strong class="c-green">${calOnCount}</strong><span class="ph-metric-unit">个就绪</span></div>
          <div class="ph-metric-sub">约面时自动写入飞书日历并邀约</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">已同步飞书日程</span></div>
          <div class="ph-metric-value-row"><strong class="c-amber">${syncedSchedCount}</strong><span class="ph-metric-unit">/ ${schedules.length} 场</span></div>
          <div class="ph-metric-sub">最近推送日志 ${logs.length} 条</div>
        </article>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h2>已绑定飞书机器人 <span class="ph-count">${bots.length}</span></h2>
            <p>绑定飞书群自定义机器人 Webhook 与应用日历凭证后，可自动推送每日招聘日报、评分卡片并同步飞书面试日历</p>
          </div>
          ${canManage ? `<button class="btn btn-primary" type="button" id="addBotBtn">+ 绑定飞书机器人</button>` : `<span class="tag">HR 查看模式</span>`}
        </div>
        <div class="ph-panel-body">
          ${
            bots.length
              ? `<div class="bot-grid">${bots
                  .map(
                    (b) => `<article class="bot-card">
                      <div class="bot-card-top">
                        <div style="min-width:0;flex:1">
                          <div class="bot-name-row">
                            <strong>${esc(b.name)}</strong>
                            <span class="tag ${b.enabled ? "tag-good" : "tag-red"}">${b.enabled ? "运行中" : "已停用"}</span>
                            ${b.daily_report_enabled ? `<span class="tag tag-blue">自动日报 · 每日 ${esc(b.daily_report_time)}</span>` : `<span class="tag">日报未开启</span>`}
                            ${b.notify_on_score ? `<span class="tag tag-purple">新评分即时推送</span>` : ""}
                            ${
                              b.calendar_sync_enabled && b.app_id && b.has_app_secret
                                ? `<span class="tag tag-good">飞书日历已绑定</span>`
                                : b.calendar_sync_enabled
                                  ? `<span class="tag tag-warn">日历待填应用凭证</span>`
                                  : `<span class="tag">日历未开启</span>`
                            }
                          </div>
                          <div class="bot-url">Webhook：${esc(b.webhook_url)}${b.has_webhook_secret ? "（已启用签名校验）" : ""}</div>
                          ${b.app_id ? `<div class="bot-url">飞书应用 App ID：${esc(b.app_id)} · 目标日历：${esc(b.calendar_id || "primary")}</div>` : ""}
                        </div>
                        ${
                          canManage
                            ? `<div class="bot-actions">
                                <button class="btn btn-sm" type="button" data-test-bot="${b.id}">测试连通</button>
                                <button class="btn btn-sm btn-soft" type="button" data-push-daily="${b.id}">立即推送日报</button>
                                <button class="btn btn-sm" type="button" data-edit-bot="${b.id}">编辑</button>
                                <button class="btn btn-sm btn-danger" type="button" data-del-bot="${b.id}" data-bot-name="${esc(b.name)}">删除</button>
                              </div>`
                            : ""
                        }
                      </div>
                      <div class="bot-meta-row">
                        <span>最近日报：${b.last_daily_report_at ? `${esc(b.last_daily_report_date || "")}（${fmtFull(b.last_daily_report_at)}）` : "尚未推送"}</span>
                        <span>连通测试：${b.last_test_status === "ok" ? `通过 · ${fmtFull(b.last_test_at)}` : b.last_test_status === "failed" ? `失败 · ${fmtFull(b.last_test_at)}` : "未测试"}</span>
                        ${b.last_error ? `<span style="color:var(--color-danger-text)">最近错误：${esc(b.last_error)}</span>` : ""}
                      </div>
                    </article>`,
                  )
                  .join("")}</div>`
              : `<div class="empty-state"><strong>尚未绑定飞书机器人</strong>${canManage ? "点击右上角「绑定飞书机器人」配置群 Webhook、自动日报时间与飞书日历应用凭证" : "请联系超级管理员绑定飞书机器人"}</div>`
          }
        </div>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h2>${state.botsSubTab === "schedules" ? "飞书面试日历同步记录" : "机器人推送与同步日志"}</h2>
            <p>${state.botsSubTab === "schedules" ? "超管与 HR 安排的所有面试日程及飞书日历同步状态" : "记录最近 30 次测试连通、自动日报、评分卡片与日历同步结果"}</p>
          </div>
          <div class="seg-pills" id="botsSubTabs">
            <button type="button" data-bt="schedules" class="${state.botsSubTab === "schedules" ? "on" : ""}">面试日历 (${schedules.length})</button>
            <button type="button" data-bt="logs" class="${state.botsSubTab === "logs" ? "on" : ""}">推送日志 (${logs.length})</button>
          </div>
        </div>
        <div class="ph-panel-body" style="padding:${state.botsSubTab === "schedules" && schedules.length ? "0" : "16px 20px"}">
          ${subTabBody}
        </div>
      </section>
    `;

    if ($("addBotBtn")) $("addBotBtn").onclick = () => openBotModal(null);

    document.querySelectorAll("#botsSubTabs button").forEach((btn) => {
      btn.onclick = () => {
        state.botsSubTab = btn.dataset.bt;
        renderBotsView();
      };
    });

    document.querySelectorAll("[data-edit-bot]").forEach((btn) => {
      btn.onclick = () => {
        const b = state.bots.find((x) => Number(x.id) === Number(btn.dataset.editBot));
        if (b) openBotModal(b);
      };
    });

    document.querySelectorAll("[data-test-bot]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = "测试中…";
        try {
          const r = await api(`/bots/${btn.dataset.testBot}/test`, { method: "POST" });
          showToast(r.message || "测试通过");
          await loadBots();
        } catch (err) {
          showToast(err.message || "测试失败");
          await loadBots();
        }
      };
    });

    document.querySelectorAll("[data-push-daily]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = "推送中…";
        try {
          const r = await api(`/bots/${btn.dataset.pushDaily}/push-daily`, { method: "POST" });
          showToast(`已推送 ${r.report?.date || "今日"} 招聘日报`);
          await loadBots();
        } catch (err) {
          showToast(err.message || "日报推送失败");
          await loadBots();
        }
      };
    });

    document.querySelectorAll("[data-del-bot]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(`确定解绑并删除飞书机器人「${btn.dataset.botName}」吗？`)) return;
        btn.disabled = true;
        try {
          await api(`/bots/${btn.dataset.delBot}`, { method: "DELETE" });
          showToast("飞书机器人已删除");
          await loadBots();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("[data-bot-resync]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const r = await api(`/schedules/${btn.dataset.botResync}/sync`, { method: "POST" });
          showToast(r.schedule?.sync_status === "synced" ? "已同步至飞书日历" : r.schedule?.sync_error || "同步未完成");
          await loadBots();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("[data-bot-open-cand]").forEach((btn) => {
      btn.onclick = () => goDetail(Number(btn.dataset.botOpenCand));
    });

    document.querySelectorAll("[data-bot-del-sched]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm("确定取消该面试日程吗？")) return;
        btn.disabled = true;
        try {
          await api(`/schedules/${btn.dataset.botDelSched}`, { method: "DELETE" });
          showToast("面试日程已取消");
          await loadBots();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });
  }

  function openBotModal(bot) {
    $("botFormErr").textContent = "";
    $("bfId").value = bot ? String(bot.id) : "";
    $("botModalTitle").textContent = bot ? `编辑飞书机器人 · ${bot.name}` : "绑定飞书机器人";
    $("bfName").value = bot?.name || "";
    $("bfWebhookUrl").value = bot?.webhook_url || "";
    $("bfWebhookSecret").value = "";
    $("bfWebhookSecret").placeholder = bot?.has_webhook_secret ? "已加密保存；留空表示保持不变" : "开启签名校验时填写（可选）";
    $("bfEnabled").checked = bot ? Boolean(bot.enabled) : true;
    $("bfNotifyScore").checked = bot ? Boolean(bot.notify_on_score) : true;
    $("bfDailyEnabled").checked = bot ? Boolean(bot.daily_report_enabled) : true;
    $("bfDailyTime").value = bot?.daily_report_time || "18:00";
    $("bfCalEnabled").checked = bot ? Boolean(bot.calendar_sync_enabled) : false;
    $("bfAppId").value = bot?.app_id || "";
    $("bfAppSecret").value = "";
    $("bfAppSecret").placeholder = bot?.has_app_secret ? "已加密保存；留空表示保持不变" : "飞书开放平台应用 App Secret";
    $("bfCalendarId").value = bot?.calendar_id || "";
    syncCalConfigBox();
    $("botModal").classList.remove("hide");
  }

  function syncCalConfigBox() {
    const on = $("bfCalEnabled").checked;
    const box = $("bfCalConfig");
    box.style.opacity = on ? "1" : "0.6";
  }
  $("bfCalEnabled").onchange = syncCalConfigBox;

  function closeBotModal() {
    $("botModal").classList.add("hide");
  }
  $("botModalClose").onclick = closeBotModal;
  $("botModalCancel").onclick = closeBotModal;
  $("botModal").onclick = (e) => {
    if (e.target === $("botModal")) closeBotModal();
  };

  $("botForm").onsubmit = async (e) => {
    e.preventDefault();
    const id = $("bfId").value;
    const btn = $("botFormSubmit");
    const errEl = $("botFormErr");
    errEl.textContent = "";
    btn.disabled = true;
    try {
      const payload = {
        name: $("bfName").value.trim(),
        webhook_url: $("bfWebhookUrl").value.trim(),
        enabled: $("bfEnabled").checked,
        notify_on_score: $("bfNotifyScore").checked,
        daily_report_enabled: $("bfDailyEnabled").checked,
        daily_report_time: $("bfDailyTime").value,
        calendar_sync_enabled: $("bfCalEnabled").checked,
        app_id: $("bfAppId").value.trim() || (id ? null : undefined),
        calendar_id: $("bfCalendarId").value.trim() || (id ? null : undefined),
      };
      const whSec = $("bfWebhookSecret").value.trim();
      const appSec = $("bfAppSecret").value.trim();
      if (whSec) payload.webhook_secret = whSec;
      if (appSec) payload.app_secret = appSec;

      if (!id) {
        await api("/bots", { method: "POST", body: JSON.stringify(payload) });
        showToast("飞书机器人已绑定");
      } else {
        await api(`/bots/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
        showToast("飞书机器人配置已更新");
      }
      closeBotModal();
      await loadBots();
    } catch (err) {
      errEl.textContent = err.message || "保存失败";
    } finally {
      btn.disabled = false;
    }
  };

  // ==================== 视图 5：CLI 设备授权与线上发布 ====================

  function renderCliView() {
    const devices = state.cliDevices || [];
    const nowMs = Date.now();
    const isLivePending = (d) => d.status === "pending" && Date.parse(d.pair_expires_at) > nowMs;
    const pending = devices.filter(isLivePending);
    const active = devices.filter((d) => d.status === "active");
    const webReleases = state.webReleases || [];
    const codeReleases = state.codeReleases || [];

    const devStatusMap = {
      pending: { label: "待审批", cls: "tag-warn" },
      expired: { label: "配对已超时", cls: "" },
      active: { label: "永久授权中", cls: "tag-good" },
      rejected: { label: "已拒绝", cls: "" },
      revoked: { label: "已吊销", cls: "tag-red" },
    };

    const targetPending = state.highlightPairCode
      ? pending.find((d) => d.device_code === state.highlightPairCode)
      : pending[0];

    const pendingBanner = targetPending
      ? `<section class="ph-panel" style="border-color:var(--color-brand);background:#f8faff">
          <div class="ph-panel-body" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="tag tag-warn">待审批 CLI 设备</span>
                <strong style="font-size:15px">${esc(targetPending.name)}</strong>
                <span class="tag tag-blue tabular">配对码 ${esc(targetPending.device_code)}</span>
              </div>
              <div class="muted" style="margin-top:6px;font-size:12px">
                主机：${esc(targetPending.hostname || "未知")} · 平台：${esc(targetPending.platform || "未知")} · 批准后将授予与超级管理员一致的永久操作与发布权限（直至主动吊销）
              </div>
            </div>
            <div class="bot-actions">
              <button class="btn btn-primary" type="button" data-cli-approve="${esc(targetPending.device_code)}">批准永久授权</button>
              <button class="btn btn-danger" type="button" data-cli-reject="${esc(targetPending.device_code)}">拒绝</button>
            </div>
          </div>
        </section>`
      : "";

    const releaseBody =
      state.cliSubTab === "web"
        ? webReleases.length
          ? `<div class="table-wrap"><table class="cand-table" style="min-width:860px">
              <thead>
                <tr><th>发布版本号</th><th>状态</th><th>迭代说明</th><th>文件数 / 体积</th><th>SHA-256 摘要</th><th>发布人 / 时间</th><th>操作</th></tr>
              </thead>
              <tbody>
                ${webReleases
                  .map(
                    (r) => `<tr>
                      <td class="tabular"><strong>${esc(r.release_no)}</strong></td>
                      <td>${r.is_active ? `<span class="tag tag-good">当前线上</span>` : `<span class="tag">历史版本</span>`}</td>
                      <td>${esc(r.note || "–")}</td>
                      <td class="tabular">${r.file_count} 个 · ${fmtBytes(r.total_bytes)}</td>
                      <td class="tabular faint">${esc((r.bundle_sha256 || "").slice(0, 12))}</td>
                      <td><div>${esc(r.created_by)}</div><div class="who-sub">${fmtFull(r.created_at)}</div></td>
                      <td>
                        <div class="row-actions">
                          ${!r.is_active ? `<button class="btn btn-sm btn-soft" type="button" data-web-rollback="${esc(r.release_no)}">回滚到此版本</button>` : `<span class="faint">生效中</span>`}
                        </div>
                      </td>
                    </tr>`,
                  )
                  .join("")}
              </tbody>
            </table></div>`
          : `<div class="empty-state"><strong>暂无页面线上发布记录</strong>通过 CLI 运行 <code>npm run cli -- web deploy --note "迭代说明"</code> 可实现零停机发版</div>`
        : codeReleases.length
          ? `<div class="table-wrap"><table class="cand-table" style="min-width:860px">
              <thead>
                <tr><th>版本单号</th><th>类型</th><th>状态</th><th>迭代说明 / 版本</th><th>Git 分支与提交</th><th>发布人 / 时间</th><th>操作</th></tr>
              </thead>
              <tbody>
                ${codeReleases
                  .map(
                    (r) => `<tr>
                      <td class="tabular"><strong>${esc(r.release_no)}</strong></td>
                      <td><span class="tag ${r.kind === "brief" ? "tag-purple" : "tag-blue"}">${r.kind === "brief" ? "AI 面试协议" : "代码构建迭代"}</span></td>
                      <td>${r.is_active ? `<span class="tag tag-good">当前线上</span>` : `<span class="tag">已归档</span>`}</td>
                      <td><div>${esc(r.note || "–")}</div>${r.version ? `<div class="who-sub">版本 ${esc(r.version)}</div>` : ""}</td>
                      <td class="tabular">${esc(r.git_branch || "–")} ${r.git_commit ? `(${esc(r.git_commit.slice(0, 8))})` : ""}</td>
                      <td><div>${esc(r.created_by)}</div><div class="who-sub">${fmtFull(r.created_at)}</div></td>
                      <td>
                        <div class="row-actions">
                          ${r.kind === "brief" && !r.is_active ? `<button class="btn btn-sm btn-soft" type="button" data-code-rollback="${esc(r.release_no)}">回滚协议</button>` : `<span class="faint">–</span>`}
                        </div>
                      </td>
                    </tr>`,
                  )
                  .join("")}
              </tbody>
            </table></div>`
          : `<div class="empty-state"><strong>暂无代码或协议迭代记录</strong>通过 CLI 运行 <code>npm run cli -- code deploy --note "迭代说明"</code> 记录并发布迭代</div>`;

    $("cliView").innerHTML = `
      ${pendingBanner}

      <section class="ph-metrics" aria-label="CLI 设备与发布统计">
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">永久授权设备</span></div>
          <div class="ph-metric-value-row"><strong class="c-green">${active.length}</strong><span class="ph-metric-unit">台</span></div>
          <div class="ph-metric-sub">无过期时间，具备全部超管与发布权限</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">待审批配对</span></div>
          <div class="ph-metric-value-row"><strong class="c-amber">${pending.length}</strong><span class="ph-metric-unit">台</span></div>
          <div class="ph-metric-sub">终端运行 <code>npm run cli -- auth login</code> 发起</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">当前线上页面版本</span></div>
          <div class="ph-metric-value-row"><strong class="c-brand" style="font-size:17px">${esc(state.activeWebRelease || "本地磁盘")}</strong></div>
          <div class="ph-metric-sub">累计页面发布 ${webReleases.length} 次</div>
        </article>
        <article class="ph-metric">
          <div class="ph-metric-top"><span class="ph-metric-label">代码 / 协议迭代</span></div>
          <div class="ph-metric-value-row"><strong>${codeReleases.length}</strong><span class="ph-metric-unit">次</span></div>
          <div class="ph-metric-sub">当前协议：${esc(state.activeBriefRelease || "本地磁盘")}</div>
        </article>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h2>已授权与待审批 CLI 设备 <span class="ph-count">${devices.length}</span></h2>
            <p>AI 工作台或终端通过 <code>npm run cli -- auth login --server ${esc(location.origin)}</code> 申请配对，管理员审批后永久生效</p>
          </div>
        </div>
        <div class="table-wrap">
          <table class="cand-table" style="min-width:880px">
            <thead>
              <tr><th>设备名称 / 配对码</th><th>环境信息</th><th>状态 / 令牌前缀</th><th>审批信息</th><th>最近活跃</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${
                devices.length
                  ? devices
                      .map((d) => {
                        const effStatus = d.status === "pending" && !isLivePending(d) ? "expired" : d.status;
                        const st = devStatusMap[effStatus] || { label: effStatus, cls: "" };
                        return `<tr>
                          <td>
                            <div class="who-name"><span>${esc(d.name)}</span></div>
                            <div class="who-sub">${esc(d.device_code)} · 超级管理员权限</div>
                          </td>
                          <td>
                            <div>${esc(d.hostname || "–")}</div>
                            <div class="who-sub">${esc(d.platform || "–")}</div>
                          </td>
                          <td>
                            <span class="tag ${st.cls}">${st.label}</span>
                            ${d.token_prefix ? `<div class="who-sub tabular">${esc(d.token_prefix)}••••</div>` : ""}
                          </td>
                          <td>
                            <div>${d.approved_by ? `${esc(d.approved_by)} 批准` : effStatus === "expired" ? "已超时失效" : "尚未审批"}</div>
                            <div class="who-sub">${d.approved_at ? fmtFull(d.approved_at) : `发起于 ${fmtFull(d.created_at)}`}</div>
                          </td>
                          <td>
                            <div class="time-main">${d.last_used_at ? fmtFull(d.last_used_at) : "尚未使用"}</div>
                            <div class="time-sub">${esc(d.last_ip || "")}</div>
                          </td>
                          <td>
                            <div class="row-actions">
                              ${
                                effStatus === "pending"
                                  ? `<button class="btn btn-sm btn-primary" type="button" data-cli-approve="${esc(d.device_code)}">批准永久授权</button>
                                     <button class="btn btn-sm btn-danger" type="button" data-cli-reject="${esc(d.device_code)}">拒绝</button>`
                                  : effStatus === "active"
                                    ? `<button class="btn btn-sm btn-danger" type="button" data-cli-revoke="${d.id}" data-dev-name="${esc(d.name)}">吊销授权</button>`
                                    : `<span class="faint">${d.revoked_by ? `${esc(d.revoked_by)} 吊销` : effStatus === "expired" ? "已超时" : "已结束"}</span>`
                              }
                            </div>
                          </td>
                        </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="6"><div class="empty-state"><strong>暂无已绑定 CLI 设备</strong>在终端运行 <code>npm run cli -- auth login --server ${esc(location.origin)}</code> 发起首次永久授权</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </section>

      <section class="ph-panel">
        <div class="ph-panel-head">
          <div class="ph-panel-title">
            <h2>${state.cliSubTab === "web" ? "前端页面零停机发布记录" : "代码与 AI 面试协议迭代记录"}</h2>
            <p>${state.cliSubTab === "web" ? "支持通过 CLI 一键推送本地 web/ 页面更新并秒级回滚" : "记录 CLI 代码检查构建快照及在线面试协议 brief.md 迭代版本"}</p>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${state.cliSubTab === "web" && state.activeWebRelease ? `<button class="btn btn-sm" type="button" data-web-rollback="disk">恢复本地磁盘版本</button>` : ""}
            ${state.cliSubTab === "code" && state.activeBriefRelease ? `<button class="btn btn-sm" type="button" data-code-rollback="disk">协议恢复本地磁盘</button>` : ""}
            <div class="seg-pills" id="cliSubTabs">
              <button type="button" data-ct="web" class="${state.cliSubTab === "web" ? "on" : ""}">页面发布 (${webReleases.length})</button>
              <button type="button" data-ct="code" class="${state.cliSubTab === "code" ? "on" : ""}">代码与协议 (${codeReleases.length})</button>
            </div>
          </div>
        </div>
        <div class="ph-panel-body" style="padding:${(state.cliSubTab === "web" ? webReleases.length : codeReleases.length) ? "0" : "16px 20px"}">
          ${releaseBody}
        </div>
      </section>
    `;

    document.querySelectorAll("#cliSubTabs button").forEach((btn) => {
      btn.onclick = () => {
        state.cliSubTab = btn.dataset.ct;
        renderCliView();
      };
    });

    document.querySelectorAll("[data-cli-approve]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api(`/cli/devices/${encodeURIComponent(btn.dataset.cliApprove)}/approve`, { method: "POST" });
          showToast("已批准永久授权，CLI 将自动领取令牌");
          state.highlightPairCode = "";
          await loadCliData();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("[data-cli-reject]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api(`/cli/devices/${encodeURIComponent(btn.dataset.cliReject)}/reject`, { method: "POST" });
          showToast("已拒绝该设备授权请求");
          state.highlightPairCode = "";
          await loadCliData();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("[data-cli-revoke]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(`确定吊销设备「${btn.dataset.devName}」的永久授权吗？吊销后该设备将立即无法操作后台。`)) return;
        btn.disabled = true;
        try {
          await api(`/cli/devices/${btn.dataset.cliRevoke}/revoke`, { method: "POST" });
          showToast("设备授权已吊销");
          await loadCliData();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("[data-web-rollback]").forEach((btn) => {
      btn.onclick = async () => {
        const rel = btn.dataset.webRollback;
        if (!confirm(`确定将线上页面切换到「${rel === "disk" ? "本地磁盘默认版本" : rel}」吗？`)) return;
        btn.disabled = true;
        try {
          await api(`/web/releases/${encodeURIComponent(rel)}/rollback`, { method: "POST" });
          showToast("线上页面版本已切换");
          await loadCliData();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });

    document.querySelectorAll("[data-code-rollback]").forEach((btn) => {
      btn.onclick = async () => {
        const rel = btn.dataset.codeRollback;
        if (!confirm(`确定将在线 AI 面试协议切换到「${rel === "disk" ? "本地磁盘默认版本" : rel}」吗？`)) return;
        btn.disabled = true;
        try {
          await api(`/code/releases/${encodeURIComponent(rel)}/rollback`, { method: "POST" });
          showToast("面试协议版本已回滚");
          await loadCliData();
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      };
    });
  }

  // ==================== 安排面试并同步飞书日历弹窗 ====================

  async function openScheduleModal(cand) {
    if (!state.bots.length) await loadBots().catch(() => {});
    $("scheduleFormErr").textContent = "";
    $("sfSessionId").value = String(cand.id);
    $("scheduleModalTitle").textContent = `安排面试并同步飞书日历 · ${cand.name}`;
    $("sfTitle").value = `${cand.job_title || "GEO 运营"}复试 - ${cand.name}`;

    // 默认明天 14:00 - 15:00
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    const yyyy = tomorrow.getFullYear();
    const mm = String(tomorrow.getMonth() + 1).padStart(2, "0");
    const dd = String(tomorrow.getDate()).padStart(2, "0");
    $("sfDate").value = `${yyyy}-${mm}-${dd}`;
    $("sfStartTime").value = "14:00";
    $("sfEndTime").value = "15:00";
    $("sfInterviewer").value = state.me?.name || "";
    $("sfInterviewerOpenId").value = "";
    $("sfLocation").value = "飞书视频会议";
    $("sfNotes").value = "";

    const sel = $("sfBotId");
    const activeBots = (state.bots || []).filter((b) => b.enabled);
    sel.innerHTML =
      `<option value="">自动选择已绑定飞书机器人</option>` +
      activeBots
        .map(
          (b) =>
            `<option value="${b.id}">${esc(b.name)}${b.calendar_sync_enabled && b.app_id ? "（支持飞书日历）" : "（仅群通知）"}</option>`,
        )
        .join("");

    $("scheduleModal").classList.remove("hide");
  }

  function closeScheduleModal() {
    $("scheduleModal").classList.add("hide");
  }
  $("scheduleModalClose").onclick = closeScheduleModal;
  $("scheduleModalCancel").onclick = closeScheduleModal;
  $("scheduleModal").onclick = (e) => {
    if (e.target === $("scheduleModal")) closeScheduleModal();
  };

  $("scheduleForm").onsubmit = async (e) => {
    e.preventDefault();
    const sessionId = $("sfSessionId").value;
    const btn = $("scheduleFormSubmit");
    const errEl = $("scheduleFormErr");
    errEl.textContent = "";
    const dateVal = $("sfDate").value;
    const startVal = $("sfStartTime").value;
    const endVal = $("sfEndTime").value;
    const startIso = `${dateVal}T${startVal}:00+08:00`;
    const endIso = `${dateVal}T${endVal}:00+08:00`;
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      errEl.textContent = "结束时间必须晚于开始时间";
      return;
    }
    btn.disabled = true;
    try {
      const botVal = $("sfBotId").value;
      const r = await api(`/candidates/${sessionId}/schedules`, {
        method: "POST",
        body: JSON.stringify({
          bot_id: botVal ? Number(botVal) : null,
          title: $("sfTitle").value.trim(),
          start_at: startIso,
          end_at: endIso,
          interviewer_name: $("sfInterviewer").value.trim(),
          interviewer_open_id: $("sfInterviewerOpenId").value.trim(),
          location: $("sfLocation").value.trim(),
          notes: $("sfNotes").value.trim(),
        }),
      });
      closeScheduleModal();
      const st = r.schedule?.sync_status;
      showToast(st === "synced" ? "面试日程已创建并同步至飞书日历" : "面试日程已创建（待完善飞书日历凭证后可一键同步）");
      if (state.view === "detail") state.detailTab = "progress";
      await refreshAll(true);
    } catch (err) {
      errEl.textContent = err.message || "创建失败";
    } finally {
      btn.disabled = false;
    }
  };

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("jobPreviewModal").classList.contains("hide")) closeJobPreviewModal();
    else if (!$("jobStudioModal").classList.contains("hide")) closeJobStudioModal();
    else if (!$("jobCreateModal").classList.contains("hide")) closeJobCreateModal();
    else if (!$("previewModal").classList.contains("hide")) closePreviewModal();
    else if (!$("intakeResumeModal").classList.contains("hide")) closeIntakeResumeModal();
    else if (!$("resumeUploadModal").classList.contains("hide")) closeResumeUploadModal();
    else if (!$("scheduleModal").classList.contains("hide")) closeScheduleModal();
    else if (!$("passwordModal").classList.contains("hide")) closePasswordModal();
    else if (!$("userModal").classList.contains("hide")) closeUserModal();
    else if (!$("botModal").classList.contains("hide")) closeBotModal();
    else if (!$("aiTokenModal").classList.contains("hide")) closeAiTokenModal();
    else if (!$("candPreviewModal").classList.contains("hide")) closeCandidatePreview();
  });

  // ==================== 导航与筛选交互 ====================

  function openMobileNav() { $("shell").classList.add("nav-open"); }
  function closeMobileNav() { $("shell").classList.remove("nav-open"); }
  $("navOpen").onclick = openMobileNav;
  $("navClose").onclick = closeMobileNav;
  $("navOverlay").onclick = closeMobileNav;

  $("brandHome").onclick = (e) => {
    e.preventDefault();
    resetFilters();
    goList();
  };

  function resetFilters() {
    state.navPreset = "all";
    state.status = "all";
    state.agent = "all";
    state.track = "all";
    state.recommendation = "all";
    state.sort = "score_desc";
    state.q = "";
    $("searchInput").value = "";
    $("agentFilter").value = "all";
    $("trackFilter").value = "all";
    $("recFilter").value = "all";
    $("sortSelect").value = "score_desc";
  }

  document.querySelectorAll(".shell-nav .nav-item[data-nav]").forEach((btn) => {
    btn.onclick = async () => {
      const k = btn.dataset.nav;
      resetFilters();
      state.navPreset = k;
      if (k === "priority") {
        state.recommendation = "优先约面";
        $("recFilter").value = "优先约面";
      } else if (k === "needs_review") {
        state.recommendation = "needs_review";
        $("recFilter").value = "needs_review";
      } else if (k === "invite") {
        state.status = "invite";
      }
      await goList();
    };
  });

  $("navAnalytics").onclick = () => goAnalytics();
  $("jumpAnalyticsBtn").onclick = () => goAnalytics();
  $("openIntakeResumeBtn").onclick = () => openIntakeResumeModal();
  $("listModeBadge").onclick = () => goSettings(true, "mode");
  $("navSettings").onclick = () => goSettings(true);
  $("navTokens").onclick = () => goTokens();
  $("navUsers").onclick = () => goUsers();
  $("navBots").onclick = () => goBots();
  $("navCli").onclick = () => goCli();

  $("jobSelect").onchange = async (e) => {
    state.selectedJob = e.target.value || "all";
    syncJobShortcutLinks();
    if (state.view === "analytics") {
      await Promise.all([loadStats({ skipAnalyticsRender: true }), loadAnalyticsPool({ skipRender: true })]);
      renderAnalyticsView();
    } else {
      await refreshListAndStats();
    }
  };

  document.querySelectorAll("#statusTabs .status-tab").forEach((btn) => {
    btn.onclick = () => {
      state.status = btn.dataset.status;
      state.navPreset = state.status === "invite" ? "invite" : "all";
      updateNavActive();
      loadList();
    };
  });

  $("agentFilter").onchange = (e) => { state.agent = e.target.value; loadList(); };
  $("trackFilter").onchange = (e) => { state.track = e.target.value; loadList(); };
  $("recFilter").onchange = (e) => { state.recommendation = e.target.value; loadList(); };
  $("sortSelect").onchange = (e) => { state.sort = e.target.value; loadList(); };

  let qTimer = null;
  $("searchInput").oninput = (e) => {
    state.q = e.target.value;
    clearTimeout(qTimer);
    qTimer = setTimeout(loadList, 220);
  };

  $("resetFiltersBtn").onclick = () => {
    resetFilters();
    loadList();
  };

  $("refreshBtn").onclick = () => refreshAll(false);
  $("logoutBtn").onclick = async () => {
    try { sessionStorage.removeItem("jobai_nav_counts_v1"); } catch {}
    await api("/logout", { method: "POST" });
    location.href = "/admin/login";
  };

  function handleRouteChange() {
    const r = parseRoute();
    if (r.view === "analytics") goAnalytics(false);
    else if (r.view === "settings") goSettings(false);
    else if (r.view === "tokens") goTokens(false);
    else if (r.view === "users") goUsers(false);
    else if (r.view === "bots") goBots(false);
    else if (r.view === "cli") goCli(false, r.code);
    else if (r.view === "detail" && r.id) goDetail(r.id, false);
    else goList(false);
  }

  window.addEventListener("popstate", handleRouteChange);
  window.addEventListener("hashchange", handleRouteChange);

  // ==================== 初始化（SSR 壳层秒开 + 首屏原子提交 + 后台静默补齐） ====================

  (async () => {
    try {
      const boot = typeof window !== "undefined" ? window.__HIRE_ADMIN_BOOT__ : null;
      if (boot?.user) {
        state.me = boot.user;
        if (boot.interview_mode) {
          state.settings.interview_mode = boot.interview_mode;
          state.settingsDraftMode = boot.interview_mode;
          syncModeIndicators(boot.interview_mode);
        }
        if (Array.isArray(boot.jobs) && boot.jobs.length) {
          state.jobs = boot.jobs;
          state.selectedJob = boot.jobs.length > 1 ? "all" : boot.jobs[0].id;
          syncJobShortcutLinks();
        }
      } else {
        const me = await api("/me");
        state.me = me.user || { name: "管理员", role: "super_admin", via: "password" };
      }

      renderMeIdentity();
      $("navTokens").classList.toggle("hide", !isSuperAdmin());
      $("navUsers").classList.toggle("hide", !isSuperAdmin());
      $("navCli").classList.toggle("hide", !isSuperAdmin());

      const route = parseRoute();

      // 优先加载当前激活视图的核心数据，列表页将 KPI 与候选人列表打包在同一帧原子呈现
      if (route.view === "list") {
        showOnlyView("list");
        updateNavActive();
        await refreshListAndStats({ silent: true });
        setUpdatedNow();

        // 其余次要模块与身份细节在后台静默补齐，不阻塞首屏
        const bgLoads = [loadBots({ skipRender: true }), loadSettings({ skipRender: true }), loadJobs({ skipRender: true })];
        if (boot?.user) bgLoads.push(api("/me").then((r) => { if (r?.user) { state.me = r.user; renderMeIdentity(); } }).catch(() => {}));
        if (isSuperAdmin()) bgLoads.push(loadUsers({ skipRender: true }), loadCliData({ skipRender: true }), loadAiTokens({ skipRender: true }));
        Promise.allSettled(bgLoads);
      } else {
        if (route.view === "analytics") await goAnalytics(false);
        else if (route.view === "settings") await goSettings(false);
        else if (route.view === "tokens") await goTokens(false);
        else if (route.view === "users") await goUsers(false);
        else if (route.view === "bots") await goBots(false);
        else if (route.view === "cli") await goCli(false, route.code);
        else if (route.view === "detail" && route.id) await goDetail(route.id, false);

        // 仅拉取当前页尚未加载过的次要侧栏数据，杜绝重复请求与二次渲染
        const bgLoads = [];
        if (route.view !== "analytics") bgLoads.push(loadStats({ skipAnalyticsRender: true }));
        if (route.view !== "bots" && route.view !== "analytics") bgLoads.push(loadBots({ skipRender: true }));
        if (route.view !== "settings") bgLoads.push(loadSettings({ skipRender: true }), loadJobs({ skipRender: true }));
        if (boot?.user) bgLoads.push(api("/me").then((r) => { if (r?.user) { state.me = r.user; renderMeIdentity(); } }).catch(() => {}));
        if (isSuperAdmin()) {
          if (route.view !== "users") bgLoads.push(loadUsers({ skipRender: true }));
          if (route.view !== "cli") bgLoads.push(loadCliData({ skipRender: true }));
          if (route.view !== "tokens") bgLoads.push(loadAiTokens({ skipRender: true }));
        }
        Promise.allSettled(bgLoads);
      }
    } catch (err) {
      const kpiEl = $("kpiCards");
      if (kpiEl) kpiEl.classList.remove("is-loading");
      if (err.message !== "未登录") {
        showToast(err.message || "初始化失败");
      }
    }
  })();
})();
