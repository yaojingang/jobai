(() => {
  const $ = (id) => document.getElementById(id);
  const pathSlug = (location.pathname || "").replace(/^\/+|\/+$/g, "").split("/")[0] || "geo-ops";
  const JOB_CTX =
    (typeof window !== "undefined" && window.__HIRE_JOB__ && window.__HIRE_JOB__.id
      ? window.__HIRE_JOB__
      : { id: pathSlug || "geo-ops", title: "GEO 运营", code_prefix: "GEO", host_name: "招聘负责人" });
  const JOB_ID = JOB_CTX.id || "geo-ops";
  const STORE_KEY = `jobai-${JOB_ID}`;

  let state = null;
  let interviewMode = "open"; // "open" | "resume_first"
  let promptMode = "short"; // "short" | "full"
  let currentSessionStatus = "issued"; // "issued" | "started"
  let hasCopied = false;
  let resetPending = false;
  let resetTimer = null;
  let toastTimer = null;

  // ---------- Toast ----------
  function showToast(message) {
    const el = $("candToast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("is-open");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("is-open");
    }, 2800);
  }

  // ---------- Clipboard ----------
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function flashButton(btn, labelEl, nextText, restoreText, isPrimarySuccess = false) {
    if (!btn) return;
    btn.classList.add("is-copied");
    if (isPrimarySuccess) btn.classList.add("c-btn-success");
    if (labelEl) labelEl.textContent = nextText;
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.classList.remove("is-copied");
      if (isPrimarySuccess) btn.classList.remove("c-btn-success");
      if (labelEl) labelEl.textContent = restoreText;
    }, 2200);
  }

  // ---------- Simulated Interview Tabs (Hero Right) ----------
  function initSimTabs() {
    const tabs = Array.from(document.querySelectorAll("[data-sim-tab]"));
    const panels = Array.from(document.querySelectorAll("[data-sim-panel]"));
    if (!tabs.length) return;

    function activate(key) {
      tabs.forEach((t) => {
        const active = t.dataset.simTab === key;
        t.setAttribute("aria-selected", active ? "true" : "false");
        t.tabIndex = active ? 0 : -1;
      });
      panels.forEach((p) => {
        p.classList.toggle("is-active", p.dataset.simPanel === key);
      });
    }

    tabs.forEach((tab, idx) => {
      tab.addEventListener("click", () => activate(tab.dataset.simTab));
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
        tabs[nextIdx].focus();
        activate(tabs[nextIdx].dataset.simTab);
      });
    });
  }

  // ---------- Step Rail ----------
  function updateProgress(activeStep) {
    // activeStep: 1 (claim), 2 (copy), 3 (chat/submit), 4 (all done)
    const steps = [$("wbStep1"), $("wbStep2"), $("wbStep3")];
    steps.forEach((el, idx) => {
      if (!el) return;
      const stepNum = idx + 1;
      el.classList.remove("is-active", "is-done");
      const numEl = el.querySelector(".wb-step-num");
      if (stepNum < activeStep) {
        el.classList.add("is-done");
        if (numEl) numEl.textContent = "✓";
      } else if (stepNum === activeStep) {
        el.classList.add("is-active");
        if (numEl) numEl.textContent = String(stepNum);
      } else {
        if (numEl) numEl.textContent = String(stepNum);
      }
    });
  }

  // ---------- Render Issued Prompt Console ----------
  function getActivePrompt() {
    if (!state) return "";
    return promptMode === "full" ? state.prompts.full : state.prompts.short;
  }

  function formatDateZh(iso) {
    try {
      const d = new Date(iso);
      return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
    } catch {
      return "";
    }
  }

  function syncNavCta(label) {
    const navCta = $("navStartCta");
    if (navCta) navCta.textContent = label;
  }

  function renderIssued(sessionStatus) {
    if (!state) return;
    if (sessionStatus) currentSessionStatus = sessionStatus;

    $("claimWrap").style.display = "none";
    $("submittedCard").classList.remove("is-show");
    $("issuedWrap").classList.add("is-show");

    $("codeValue").textContent = state.code;
    $("expiresText").textContent = `有效期至 ${formatDateZh(state.expires_at)}`;

    const statusEl = $("sessionStatus");
    const statusText = $("sessionStatusText");
    if (statusEl && statusText) {
      if (currentSessionStatus === "started") {
        statusEl.classList.add("is-started");
        statusText.textContent = "面试进行中";
      } else {
        statusEl.classList.remove("is-started");
        statusText.textContent = "等待发送给 AI";
      }
    }

    const text = getActivePrompt();
    const shortLines = text.split("\n").length;
    $("promptText").textContent = text;
    $("promptCharCount").textContent = `${text.length} 字`;
    $("consoleModeLabel").textContent = promptMode === "full" ? "完整离线指令" : `联网短指令 · ${shortLines} 行`;

    // Sync segmented tabs
    const isShort = promptMode === "short";
    $("modeShort").setAttribute("aria-selected", isShort ? "true" : "false");
    $("modeShort").tabIndex = isShort ? 0 : -1;
    $("modeFull").setAttribute("aria-selected", isShort ? "false" : "true");
    $("modeFull").tabIndex = isShort ? -1 : 0;
    $("modeHint").textContent = isShort
      ? "适合可联网读取链接的 AI（ChatGPT、Claude、Cursor、Kimi 等）"
      : "内嵌全部规则，适合无法打开外链的 AI（豆包、DeepSeek 等）";

    // Update paste submit URLs with candidate code
    const submitUrl = `/submit?code=${encodeURIComponent(state.code)}`;
    if ($("postPasteLink")) $("postPasteLink").href = submitUrl;
    if ($("footerPasteLink")) $("footerPasteLink").href = submitUrl;

    // Update direct deep-link hrefs (short prompt fits safely in query param)
    const encodedShort = encodeURIComponent(state.prompts.short);
    if ($("launchChatGPT")) $("launchChatGPT").href = `https://chatgpt.com/?q=${encodedShort}`;
    if ($("launchClaude")) $("launchClaude").href = `https://claude.ai/new?q=${encodedShort}`;

    syncNavCta("查看面试指令");
    updateProgress(hasCopied || currentSessionStatus === "started" ? 3 : 2);
  }

  function renderSubmitted(code) {
    $("claimWrap").style.display = "none";
    $("issuedWrap").classList.remove("is-show");
    $("submittedCard").classList.add("is-show");
    $("submittedCode").textContent = code;
    if ($("submittedResultLink")) {
      $("submittedResultLink").href = `/result?code=${encodeURIComponent(code)}`;
    }
    syncNavCta("已提交记录");
    updateProgress(4);
  }

  function renderClaimView() {
    currentSessionStatus = "issued";
    $("issuedWrap").classList.remove("is-show");
    $("submittedCard").classList.remove("is-show");
    $("claimWrap").style.display = "grid";
    syncNavCta("领取面试码");
    updateProgress(1);
  }

  // ---------- Restore Existing Session (Zero-Flash Optimistic Render) ----------
  async function checkSavedSession() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    } catch {
      saved = null;
    }
    if (!saved || !saved.code) return;

    // 立即展示已领取的面试码工作台，避免先闪出领码表单再跳变
    state = saved;
    renderIssued("issued");

    try {
      const res = await fetch(`/api/v1/sessions/${encodeURIComponent(saved.code)}/status`);
      const st = res.ok ? await res.json() : null;
      if (st && (st.status === "issued" || st.status === "started")) {
        if (st.status !== currentSessionStatus) renderIssued(st.status);
        return;
      }
      localStorage.removeItem(STORE_KEY);
      state = null;
      if (st && st.status === "submitted") {
        renderSubmitted(saved.code);
      } else {
        renderClaimView();
      }
    } catch {
      // 网络波动时保持已展示的本地面试码可用
    }
  }

  function normalizeCnPhone(raw) {
    const cleaned = String(raw || "").replace(/[\s\-_().·\u00a0\u3000]/g, "");
    if (cleaned.startsWith("+86")) return cleaned.slice(3);
    if (cleaned.startsWith("0086")) return cleaned.slice(4);
    if (cleaned.startsWith("86") && cleaned.length === 13) return cleaned.slice(2);
    return cleaned;
  }

  function isValidCnPhone(raw) {
    return /^1[3-9]\d{9}$/.test(normalizeCnPhone(raw));
  }

  function applyInterviewModeUi(mode) {
    interviewMode = mode === "resume_first" ? "resume_first" : "open";
    const banner = $("claimModeBanner");
    const bannerText = $("claimModeBannerText");
    const title = $("claimPanelTitle");
    const desc = $("claimPanelDesc");
    const step1Title = $("wbStep1Title");
    const step1Sub = $("wbStep1Sub");
    const submitBtn = $("claimBtn");

    if (interviewMode === "resume_first") {
      if (banner) banner.hidden = false;
      if (bannerText) {
        bannerText.textContent = "简历邀约模式：凭已建档简历的姓名与手机号验证领码";
      }
      if (title) title.textContent = "验证身份并获取面试码";
      if (desc) {
        desc.textContent = "输入简历上的姓名和 11 位手机号，验证通过即可获取面试码与指令。";
      }
      if (step1Title) step1Title.textContent = "验证领码";
      if (step1Sub) step1Sub.textContent = "核验姓名与手机号";
      if (submitBtn && !submitBtn.disabled) submitBtn.textContent = "验证并获取面试码";
    } else {
      if (banner) banner.hidden = true;
      if (title) title.textContent = "领取专属面试码";
      if (desc) {
        desc.textContent = "填姓名和手机号即可领码，7 天内随时开始；聊完可顺手发简历给 AI 一并提交。";
      }
      if (step1Title) step1Title.textContent = "领取面试码";
      if (step1Sub) step1Sub.textContent = "填姓名与手机号";
      if (submitBtn && !submitBtn.disabled) submitBtn.textContent = "领取专属面试码";
    }
  }

  async function loadPublicConfig() {
    if (JOB_CTX && (JOB_CTX.interview_mode === "open" || JOB_CTX.interview_mode === "resume_first")) {
      applyInterviewModeUi(JOB_CTX.interview_mode);
      return;
    }
    try {
      const res = await fetch("/api/v1/config");
      if (!res.ok) return;
      const cfg = await res.json();
      applyInterviewModeUi(cfg.interview_mode);
    } catch {
      applyInterviewModeUi("open");
    }
  }

  // ---------- Form Validation & Claim ----------
  function initClaimForm() {
    const form = $("claimForm");
    const nameInput = $("name");
    const contactInput = $("contact");
    const agreeInput = $("agree");
    const nameErr = $("nameErr");
    const contactErr = $("contactErr");
    const formErr = $("claimError");
    const submitBtn = $("claimBtn");

    function clearFieldErrors() {
      nameErr.textContent = "";
      contactErr.textContent = "";
      formErr.textContent = "";
      nameInput.classList.remove("is-invalid");
      contactInput.classList.remove("is-invalid");
    }

    nameInput.addEventListener("input", () => {
      nameErr.textContent = "";
      nameInput.classList.remove("is-invalid");
    });
    contactInput.addEventListener("input", () => {
      contactErr.textContent = "";
      contactInput.classList.remove("is-invalid");
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearFieldErrors();

      const name = nameInput.value.trim();
      const rawPhone = contactInput.value.trim();
      const phone = normalizeCnPhone(rawPhone);

      let invalid = false;
      if (!name) {
        nameErr.textContent = "请输入你的姓名";
        nameInput.classList.add("is-invalid");
        invalid = true;
      }
      if (!isValidCnPhone(phone)) {
        contactErr.textContent = "请输入有效的 11 位中国大陆手机号";
        contactInput.classList.add("is-invalid");
        invalid = true;
      }
      if (!agreeInput.checked) {
        formErr.textContent = "请先勾选同意个人信息使用说明";
        invalid = true;
      }
      if (invalid) return;

      submitBtn.disabled = true;
      const origText = interviewMode === "resume_first" ? "验证并获取面试码" : "领取专属面试码";
      submitBtn.textContent = interviewMode === "resume_first" ? "正在核验简历并获取面试码…" : "正在生成专属面试码…";

      try {
        const eduInput = $("education");
        const education = interviewMode === "open" && eduInput ? eduInput.value.trim() : "";
        const res = await fetch("/api/v1/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            job: JOB_ID,
            name,
            phone,
            contact: phone,
            education,
            agree_privacy: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 409 && data.error?.code === "ALREADY_SUBMITTED" && data.error?.details?.code) {
            renderSubmitted(data.error.details.code);
            showToast("你已完成本次 AI 初面提交");
            return;
          }
          throw new Error(data.error?.message || "领取失败，请检查姓名与手机号后重试");
        }
        state = data;
        hasCopied = false;
        promptMode = "short";
        try {
          localStorage.setItem(STORE_KEY, JSON.stringify(state));
        } catch {
          // Ignore storage quota errors
        }
        renderIssued("issued");
        showToast(
          data.reclaimed
            ? `已找回你的专属面试码 ${state.code}，点击按钮即可复制指令`
            : `面试码 ${state.code} 已生成，点击按钮即可复制指令`,
        );
        $("issuedWrap").scrollIntoView({ behavior: "smooth", block: "nearest" });
      } catch (err) {
        formErr.textContent = err.message || "网络异常，请稍后重试";
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
    });
  }

  // ---------- Prompt Console & Launcher Actions ----------
  function initConsoleActions() {
    const modeTabs = [
      { el: $("modeShort"), mode: "short" },
      { el: $("modeFull"), mode: "full" },
    ];
    modeTabs.forEach((item, idx) => {
      item.el.addEventListener("click", () => {
        promptMode = item.mode;
        renderIssued();
      });
      item.el.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const next = modeTabs[(idx + 1) % modeTabs.length];
        promptMode = next.mode;
        renderIssued();
        next.el.focus();
      });
    });

    async function handleCopyPrompt(sourceBtn, labelEl, restoreText, isPrimary) {
      if (!state) return;
      const text = getActivePrompt();
      const ok = await copyText(text);
      if (!ok) {
        try {
          const pre = $("promptText");
          const range = document.createRange();
          range.selectNodeContents(pre);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } catch {
          // Ignore selection errors
        }
        showToast("已为你全选指令文本，直接按复制即可");
        return;
      }
      hasCopied = true;
      updateProgress(3);
      flashButton(sourceBtn, labelEl, "已复制到剪贴板", restoreText, isPrimary);
      const modeName = promptMode === "full" ? "完整离线指令" : "联网短指令";
      showToast(`已复制「${modeName}」，打开你的 AI 粘贴发送即可开始`);
      if ($("launchFeedback")) {
        $("launchFeedback").textContent = `已复制「${modeName}」。现在打开你常用的 AI 工作台新建对话，直接粘贴发送即可开始 10 题初面。`;
      }
    }

    $("copyBtn").addEventListener("click", () => {
      handleCopyPrompt($("copyBtn"), $("copyBtnLabel"), "一键复制面试指令", true);
    });

    $("consoleCopyBtn").addEventListener("click", () => {
      handleCopyPrompt($("consoleCopyBtn"), $("consoleCopyLabel"), "复制", false);
    });

    // Click code badge to copy code alone
    $("codeCopyBtn").addEventListener("click", async () => {
      if (!state) return;
      const ok = await copyText(state.code);
      if (ok) {
        flashButton($("codeCopyBtn"), $("codeCopyHint"), "已复制", "点击复制", false);
        showToast(`面试码 ${state.code} 已复制`);
      }
    });

    // Download .txt prompt file for IDE / drag-and-drop users
    $("downloadPromptBtn").addEventListener("click", () => {
      if (!state) return;
      const text = getActivePrompt();
      const suffix = promptMode === "full" ? "full" : "short";
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jobai-interview-${state.code}-${suffix}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`已下载指令文件（${state.code}）`);
    });

    // Refresh session status
    $("refreshStatusBtn").addEventListener("click", async () => {
      if (!state) return;
      const btn = $("refreshStatusBtn");
      btn.disabled = true;
      try {
        const res = await fetch(`/api/v1/sessions/${encodeURIComponent(state.code)}/status`);
        const st = res.ok ? await res.json() : null;
        if (st && st.status === "submitted") {
          localStorage.removeItem(STORE_KEY);
          renderSubmitted(state.code);
          showToast("已确认收到你的面试记录");
        } else if (st && (st.status === "issued" || st.status === "started")) {
          renderIssued(st.status);
          showToast(st.status === "started" ? "状态：面试进行中" : "状态：等待发送到 AI");
        } else {
          showToast("当前面试码已失效，可重新领取");
        }
      } catch {
        showToast("状态查询失败，请稍后再试");
      } finally {
        btn.disabled = false;
      }
    });

    // Two-step safe reset (no window.confirm)
    $("resetSessionBtn").addEventListener("click", () => {
      const btn = $("resetSessionBtn");
      if (!resetPending) {
        resetPending = true;
        btn.textContent = "再次点击确认重新领码";
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          resetPending = false;
          btn.textContent = "重新领码";
        }, 4000);
        return;
      }
      resetPending = false;
      clearTimeout(resetTimer);
      btn.textContent = "重新领码";
      localStorage.removeItem(STORE_KEY);
      state = null;
      hasCopied = false;
      renderClaimView();
      showToast("已清除本地记录，可重新领取面试码");
    });

    $("newCodeAfterSubmitBtn").addEventListener("click", () => {
      localStorage.removeItem(STORE_KEY);
      state = null;
      hasCopied = false;
      renderClaimView();
    });

    // AI Workbench quick launchers
    document.querySelectorAll("[data-launch]").forEach((el) => {
      el.addEventListener("click", async () => {
        if (!state) return;
        const tool = el.dataset.launch;
        const prefer = el.dataset.prefer || "short";
        const textToCopy = prefer === "full" ? state.prompts.full : state.prompts.short;

        // Sync console view if tool prefers full offline mode
        if (prefer === "full" && promptMode !== "full") {
          promptMode = "full";
          renderIssued();
        } else if (prefer === "short" && promptMode !== "short") {
          promptMode = "short";
          renderIssued();
        }

        const ok = await copyText(textToCopy);
        hasCopied = true;
        updateProgress(3);

        const modeLabel = prefer === "full" ? "完整离线指令" : "联网短指令";
        const tipMap = {
          chatgpt: `已复制「${modeLabel}」并尝试预填打开 ChatGPT，如未自动填入请直接粘贴发送。`,
          claude: `已复制「${modeLabel}」并尝试预填打开 Claude，如未自动填入请直接粘贴发送。`,
          kimi: `已复制「${modeLabel}」并打开 Kimi，在对话框直接粘贴发送即可开始。`,
          doubao: `已自动切换并复制「完整离线指令」（豆包无需读取外网链接），打开后直接粘贴发送即可。`,
          yuanbao: `已复制「${modeLabel}」并打开腾讯元宝，在对话框直接粘贴发送即可开始。`,
          deepseek: `已自动切换并复制「完整离线指令」（确保离线也能完整执行），打开 DeepSeek 直接粘贴发送即可。`,
          ide: `已复制「${modeLabel}」。在 Cursor / Claude Code / Codex / OpenClaw 新建对话，粘贴发送即可开始。`,
        };
        const msg = ok ? (tipMap[tool] || `已复制「${modeLabel}」`) : "自动复制受限，请手动复制上方指令";
        if ($("launchFeedback")) $("launchFeedback").textContent = msg;
        showToast(msg);
      });
    });
  }

  // ---------- Mobile Nav Drawer ----------
  function initMobileMenu() {
    const toggle = $("candNavToggle");
    const menu = $("candMobileMenu");
    if (!toggle || !menu) return;

    function setOpen(open) {
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "收起页面菜单" : "展开页面菜单");
      menu.hidden = !open;
      toggle.classList.toggle("is-open", open);
    }

    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      setOpen(menu.hidden);
    });

    menu.querySelectorAll("[data-mobile-nav-link]").forEach((a) => {
      a.addEventListener("click", () => setOpen(false));
    });

    document.addEventListener("click", (e) => {
      if (menu.hidden) return;
      if (!menu.contains(e.target) && !toggle.contains(e.target)) {
        setOpen(false);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !menu.hidden) setOpen(false);
    });
  }

  // ---------- Boot ----------
  document.addEventListener("DOMContentLoaded", () => {
    const previewBriefHost = $("previewBriefUrl");
    if (previewBriefHost && location.origin && location.origin !== "null") {
      previewBriefHost.textContent = `${location.origin}/i/${JOB_ID}/brief.md`;
    }
    initMobileMenu();
    initSimTabs();
    initClaimForm();
    initConsoleActions();
    loadPublicConfig();
    checkSavedSession();
  });
})();
