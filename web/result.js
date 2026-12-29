(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  let toastTimer = null;
  function showToast(msg) {
    const el = $("rptToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-open");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-open"), 2800);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      const pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch {
      return "";
    }
  }

  function renderStageSteps(status, hasSubmission) {
    const nodes = [
      { label: "登记/领码" },
      { label: "AI 初面" },
      { label: "初试" },
      { label: "复试" },
      { label: "录用" },
    ];
    return `<div class="mini-steps">${nodes
      .map((n, idx) => {
        let cls = "";
        let mark = String(idx + 1);
        if (status === "hired") {
          cls = "is-done";
          mark = "✓";
        } else if (status === "second_round") {
          if (idx < 3) { cls = "is-done"; mark = "✓"; }
          else if (idx === 3) { cls = "is-active"; mark = "4"; }
        } else if (status === "first_done") {
          if (idx < 3) { cls = "is-done"; mark = "✓"; }
          else if (idx === 3) { cls = "is-active"; mark = "4"; }
        } else if (status === "first_pending") {
          if (idx < 2) { cls = "is-done"; mark = "✓"; }
          else if (idx === 2) { cls = "is-active"; mark = "3"; }
        } else if (status === "agent_done") {
          if (idx === 0) { cls = "is-done"; mark = "✓"; }
          else if (idx === 1) { cls = "is-active"; mark = "2"; }
        } else if (status === "pending_agent") {
          if (idx === 0) { cls = "is-done"; mark = "✓"; }
          else if (idx === 1) { cls = "is-active"; mark = "2"; }
        } else if (status === "rejected") {
          if (idx === 0) { cls = "is-done"; mark = "✓"; }
          else if (idx === 1 && hasSubmission) { cls = "is-gentle-end"; mark = "✓"; }
        }
        return `<div class="m-step ${cls}"><span class="m-step-dot">${mark}</span><span>${n.label}</span></div>`;
      })
      .join("")}</div>`;
  }

  function renderItems(items) {
    const notice =
      items.length > 1
        ? `<div style="font-size:12.5px;color:var(--r-sub)">共查询到 <strong>${items.length}</strong> 条投递记录：</div>`
        : "";
    $("lookupResult").innerHTML =
      notice +
      items
        .map((rec) => {
          const toneCls =
            rec.tone === "hired"
              ? "tone-hired"
              : rec.tone === "progress"
                ? "tone-progress"
                : rec.tone === "warm"
                  ? "tone-warm"
                  : "tone-pending";
          const actionHtml = rec.has_report && rec.report_url
            ? `<a class="lookup-submit" href="${esc(rec.report_url)}" style="height:42px;font-size:13.5px;width:auto">查看我的个人 AI 面试成长报告 →</a>`
            : rec.review_status === "pending_agent"
              ? `<a class="lookup-submit" href="/${encodeURIComponent(rec.job_id || "geo-ops")}#start" style="height:42px;font-size:13.5px;width:auto">前往完成 AI 初面 →</a>`
              : `<span style="font-size:12.5px;color:var(--r-sub)">评估完成后将自动为您开放个人 AI 面试成长报告</span>`;
          return `<article class="res-card">
            <div class="res-head">
              <div class="res-who">
                <h3>${esc(rec.candidate_name)} · ${esc(rec.job_title)}</h3>
                <p>面试码 ${esc(rec.code_mask)} · ${esc(rec.phone_mask)}${rec.updated_at ? ` · 更新于 ${esc(fmtTime(rec.updated_at))}` : ""}</p>
              </div>
              <span class="status-badge-gentle ${toneCls}"><span class="status-dot"></span>${esc(rec.badge_label)}</span>
            </div>
            ${renderStageSteps(rec.review_status, rec.has_submission)}
            <div class="res-msg-box">${esc(rec.message)}</div>
            <div class="res-cta-row">
              ${actionHtml}
              ${rec.schedule ? `<span class="meta-chip">📅 <b>${esc(rec.schedule)}</b></span>` : ""}
            </div>
          </article>`;
        })
        .join("");
  }

  function renderDisambiguation(query, message, errText) {
    $("lookupResult").innerHTML = `<article class="res-card">
      <div class="res-head">
        <div class="res-who">
          <h3>请完成一次轻量身份校验</h3>
          <p>${esc(message)}</p>
        </div>
        <span class="status-badge-gentle tone-warm">隐私防重名保护</span>
      </div>
      <div class="disambig-box">
        <div style="font-size:13px;color:#1e3a8a">请补充您的 <strong>手机号后 4 位</strong> 或 <strong>完整面试码</strong>（例如 <code>8000</code> 或 <code>GEO-8K2M9A</code>）：</div>
        <form class="disambig-row" id="disambigForm">
          <input class="disambig-input" id="disambigInput" type="text" placeholder="手机后 4 位或面试码" maxlength="20" autocomplete="off">
          <button type="submit" class="lookup-submit" style="height:42px;padding:0 18px;font-size:13.5px;width:auto">验证并查看</button>
        </form>
        ${errText ? `<div style="font-size:12.5px;color:#c53042;font-weight:500">${esc(errText)}</div>` : ""}
      </div>
    </article>`;
    $("disambigForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = $("disambigInput").value.trim();
      if (!v) return showToast("请输入手机号后 4 位或面试码");
      doLookup(query, v);
    });
    $("disambigInput").focus();
  }

  async function doLookup(rawQuery, verifier = "") {
    const query = String(rawQuery || "").trim();
    if (!query) {
      showToast("请输入您的姓名或 11 位手机号");
      return;
    }
    const btn = $("lookupSubmitBtn");
    btn.disabled = true;
    btn.textContent = "查询中…";
    if (!verifier) {
      $("lookupResult").innerHTML = `<div class="res-card"><span class="skel-pulse" style="height:22px;width:48%;margin-bottom:12px"></span><span class="skel-pulse" style="height:66px;width:100%"></span></div>`;
    }

    try {
      const res = await fetch("/api/v1/result/lookup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, verifier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        $("lookupResult").innerHTML = `<article class="res-card"><div class="res-msg-box">${esc(data.error?.message || "查询失败，请稍后重试")}</div></article>`;
        return;
      }

      if (data.status === "not_found") {
        $("lookupResult").innerHTML = `<article class="res-card">
          <div class="res-msg-box">未查询到「<strong>${esc(query)}</strong>」对应的面试记录，请核对姓名或 11 位手机号拼写是否正确；如尚未参加 AI 初面，可先返回招聘页领取面试码开始。</div>
          <div class="res-cta-row"><a class="r-pill-btn" href="/geo-ops#start">前往招聘页领取面试码 →</a></div>
        </article>`;
        return;
      }
      if (data.status === "need_verification") {
        renderDisambiguation(query, data.message || "请补充手机号后 4 位或面试码确认本人身份", "");
        return;
      }
      if (data.status === "verification_failed") {
        renderDisambiguation(query, "请重新核对您的手机号后 4 位或面试码", data.message || "校验未通过");
        return;
      }
      if (data.status === "ok" && Array.isArray(data.items) && data.items.length) {
        renderItems(data.items);
      }
    } catch {
      $("lookupResult").innerHTML = `<article class="res-card"><div class="res-msg-box">网络波动，暂时无法连接服务，请稍后重试。</div></article>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "立即查询";
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("lookupForm").addEventListener("submit", (e) => {
      e.preventDefault();
      doLookup($("lookupInput").value);
    });

    const params = new URLSearchParams(location.search);
    const initial = (params.get("q") || params.get("code") || "").trim();
    if (initial) {
      $("lookupInput").value = initial;
      doLookup(initial);
    }
  });
})();
