(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const stripTitlePunct = (s) => String(s ?? "").trim().replace(/[。.!！;；:：]+$/g, "");

  let toastTimer = null;
  function showToast(msg) {
    const el = $("rptToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-open");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-open"), 2800);
  }

  function extractToken() {
    const m = /^\/r\/([a-zA-Z0-9]{6,32})\/?$/.exec(location.pathname || "");
    if (m) return m[1];
    return new URLSearchParams(location.search).get("token") || "";
  }

  function formatDuration(secs) {
    if (!secs || secs <= 0) return "";
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return m > 0 ? `${m} 分 ${String(s).padStart(2, "0")} 秒` : `${s} 秒`;
  }

  function formatDateZh(iso) {
    try {
      const d = new Date(iso);
      return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    } catch {
      return "";
    }
  }

  let data = null;
  let radarFilter = "all";
  let activeDimKey = "";
  let pickedCoop = new Set(["new_role"]);

  function renderHeroAndStage() {
    const r = data.report;
    const st = data.review_status;
    const sc = r.stage_conclusion || null;

    $("rptHeaderCode").textContent = data.report_code || "AI REPORT";
    if (r.job_id) $("navHomeLink").href = `/${encodeURIComponent(r.job_id)}`;
    document.title = `${r.candidate_name} · 个人 AI 初面评估报告 · JobAI`;

    let badgeTone = sc?.tone || "tone-warm";
    if (!badgeTone.startsWith("tone-")) badgeTone = `tone-${badgeTone}`;
    let badgeText = `AI 初面评估报告 · ${r.job_title}`;
    let titleHtml = `${esc(r.candidate_name)}，感谢你参与「${esc(r.job_title)}」<span class="grad-word">AI 初面</span>`;
    let coopTitle = "期待在未来的合适时机再次同行";

    if (st === "hired") {
      badgeTone = "tone-hired";
      badgeText = `已录用 · ${r.job_title}`;
      titleHtml = `欢迎加入我们，${esc(r.candidate_name)}`;
      coopTitle = "新旅程开启 · 期待一起创造更多成果";
    } else if (st === "first_pending" || st === "first_done" || st === "second_round") {
      badgeTone = "tone-progress";
      badgeText = st === "second_round" ? `已进入复试 · ${r.job_title}` : `已进入初试 · ${r.job_title}`;
      titleHtml = `${esc(r.candidate_name)}，恭喜进入「${esc(r.job_title)}」<span class="grad-word">下一轮面试</span>`;
      coopTitle = "保持联系 · 期待接下来的深入交流";
    } else if (st === "agent_done") {
      badgeTone = "tone-pending";
      badgeText = `AI 初面已完成 · 审阅中`;
    } else if (st === "rejected") {
      badgeTone = "tone-warm";
      badgeText = `AI 初面已完成 · 暂未进入下一轮`;
    }

    $("rptStatusBadge").className = `status-badge-gentle ${badgeTone}`;
    $("rptStatusText").textContent = badgeText;
    $("rptDate").textContent = formatDateZh(r.generated_at);
    $("rptTitle").innerHTML = titleHtml;

    const chips = [
      `<span class="meta-chip">岗位 <b>${esc(r.job_title)}</b></span>`,
      `<span class="meta-chip">方向 <b>${esc(r.track_label)}</b></span>`,
      r.duration_seconds ? `<span class="meta-chip">对话耗时 <b>${esc(formatDuration(r.duration_seconds))}</b></span>` : "",
      `<span class="meta-chip">完成题数 <b>${Number(r.answered_count || 0)} / ${Number(r.total_questions || 10)} 题</b></span>`,
      r.client_product ? `<span class="meta-chip">工作台 <b>${esc(r.client_product)}</b></span>` : "",
    ];
    $("rptMetaStrip").innerHTML = chips.filter(Boolean).join("");

    // 当前阶段与评估结论卡片
    const stageCard = $("stageFitCard");
    stageCard.className = `stage-fit-card ${badgeTone}`;
    $("stageFitLabel").textContent = sc?.stage_label || badgeText;
    $("stageFitHeadline").textContent = stripTitlePunct(
      sc?.headline ||
        (st === "rejected"
          ? "非常认可你在交流中展现的实力，本次暂未与当下岗位需求完全匹配"
          : "已收到你的初面记录，招聘团队正在认真审阅"),
    );

    const paragraphs = sc?.summary?.length ? sc.summary : r.opening_paragraphs || [];
    $("rptLetter").innerHTML = paragraphs.map((p) => `<p>${esc(p)}</p>`).join("");

    const strengthTags = Array.isArray(sc?.strengths_tags) ? sc.strengths_tags : [];
    const roleFocus = sc?.role_focus_note || "";
    if (st === "rejected" && (strengthTags.length || roleFocus)) {
      $("fitFocusGrid").classList.remove("hide");
      $("fitStrengthBox").classList.toggle("hide", !strengthTags.length);
      $("fitRoleFocusBox").classList.toggle("hide", !roleFocus);
      $("fitFocusGrid").classList.toggle("is-single", !strengthTags.length || !roleFocus);
      $("fitStrengthTags").innerHTML = strengthTags
        .map((t) => `<span class="fit-strength-tag">${esc(t)}</span>`)
        .join("");
      $("fitRoleFocusNote").textContent = roleFocus;
    } else {
      $("fitFocusGrid").classList.add("hide");
    }

    // 推进中与已录用候选人无需展示 Pass 场景的「未来合作池 / 契合新岗位优先联系」卡片
    const showCoopCard = st === "rejected" || st === "agent_done";
    $("coopCard").classList.toggle("hide", !showCoopCard);

    $("hostAvatar").textContent = (r.host_name || "招").trim().slice(0, 1) || "招";
    $("hostName").textContent = r.host_name || "招聘负责人";
    $("hostTitle").textContent = r.host_title || "JobAI 招聘团队";
    $("rptArchetype").innerHTML = `<span>✦</span> ${esc(stripTitlePunct(r.archetype_title || "AI 实战实践者"))}`;

    if (data.upcoming_schedule?.start_at) {
      const when = new Date(data.upcoming_schedule.start_at).toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      $("stageScheduleBadge").textContent = `已约面试：${when}${data.upcoming_schedule.location ? ` · ${data.upcoming_schedule.location}` : ""}`;
      $("stageScheduleBadge").classList.remove("hide");
    } else {
      $("stageScheduleBadge").classList.add("hide");
    }

    $("coopTitle").textContent = stripTitlePunct(coopTitle);
    $("coopDesc").textContent = r.closing_note || "";
  }

  function renderRings() {
    const showPct = data.show_percentage !== false;
    const rad = 25;
    const circ = 2 * Math.PI * rad;
    $("ringGrid").innerHTML = (data.report.modules || [])
      .map((m) => {
        const pct = Math.min(100, Math.max(0, Number(m.pct || 0)));
        const offset = circ * (1 - pct / 100);
        const centerMain = showPct ? `${pct}%` : String(m.tier || "").slice(0, 2);
        const centerSub = showPct ? "成熟度" : String(m.tier || "").slice(2);
        return `<article class="ring-card">
          <div class="ring-card-row">
            <div class="ring-svg-box">
              <svg viewBox="0 0 64 64" aria-hidden="true">
                <circle cx="32" cy="32" r="${rad}" fill="none" stroke="${esc(m.soft)}" stroke-width="6.5"/>
                <circle class="ring-progress" cx="32" cy="32" r="${rad}" fill="none" stroke="${esc(m.color)}" stroke-width="6.5"
                  stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"/>
              </svg>
              <div class="ring-center">
                <strong style="color:${esc(m.color)}">${esc(centerMain)}</strong>
                <small>${esc(centerSub)}</small>
              </div>
            </div>
            <div class="ring-info">
              <h3>${esc(stripTitlePunct(m.label))}</h3>
              <span class="ring-tier" style="background:${esc(m.soft)};color:${esc(m.color)}">${esc(m.tier)}</span>
            </div>
          </div>
          <p class="ring-note">${esc(m.note)}</p>
        </article>`;
      })
      .join("");
  }

  function renderRadar() {
    const dims = data.report.dimensions || [];
    if (!dims.length) {
      $("radarSection").classList.add("hide");
      return;
    }
    if (!activeDimKey || !dims.some((d) => d.key === activeDimKey)) {
      const top = [...dims].sort((a, b) => Number(b.pct || 0) - Number(a.pct || 0))[0];
      activeDimKey = top ? top.key : dims[0].key;
    }

    const showPct = data.show_percentage !== false;
    const W = 460, H = 348, cx = W / 2, cy = H / 2 + 4, R = 112;
    const n = dims.length;
    const pt = (idx, ratio) => {
      const ang = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
      return [cx + Math.cos(ang) * R * ratio, cy + Math.sin(ang) * R * ratio];
    };

    let web = "";
    [0.25, 0.5, 0.75, 1].forEach((lv) => {
      const pts = dims.map((_, i) => pt(i, lv).map((v) => v.toFixed(1)).join(",")).join(" ");
      web += `<polygon points="${pts}" fill="${lv === 1 ? "rgba(245,247,250,0.65)" : "none"}" stroke="#e6ebf2" stroke-width="1"/>`;
    });

    let axes = "";
    dims.forEach((d, i) => {
      const [x, y] = pt(i, 1);
      const dimmed = radarFilter !== "all" && d.module !== radarFilter;
      const isSel = d.key === activeDimKey;
      axes += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e9edf4" stroke-width="1"/>`;
      const [lx, ly] = pt(i, 1.24);
      const anchor = Math.abs(lx - cx) < 14 ? "middle" : lx > cx ? "start" : "end";
      axes += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" font-size="${isSel ? "12" : "11"}"
        font-weight="${isSel ? "700" : "500"}" fill="${isSel ? "#0f62fe" : dimmed ? "#b7c0ce" : "#3b4354"}"
        style="cursor:pointer" data-dim-pick="${esc(d.key)}">${esc(d.label)}</text>`;
    });

    const hasBench = dims.some((d) => d.bench_pct != null);
    const benchSvg = hasBench
      ? `<polygon points="${dims
          .map((d, i) => pt(i, Math.min(1, Number(d.bench_pct ?? 65) / 100)).map((v) => v.toFixed(1)).join(","))
          .join(" ")}" fill="rgba(154,163,178,0.08)" stroke="#9aa3b2" stroke-width="1.4" stroke-dasharray="4 3"/>`
      : "";

    const candCoords = dims.map((d, i) => pt(i, Math.min(1, Number(d.pct || 0) / 100)));
    const candPts = candCoords.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
    const modColor = { ai: "#0f62fe", ops: "#0e9f6e", thinking: "#7c5cfc" };

    const dots = candCoords
      .map((p, i) => {
        const d = dims[i];
        const dimmed = radarFilter !== "all" && d.module !== radarFilter;
        const isSel = d.key === activeDimKey;
        const col = modColor[d.module] || "#0f62fe";
        return `
          ${isSel ? `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="10" fill="${col}" opacity="0.16"/>` : ""}
          <circle class="radar-node" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${isSel ? 6 : dimmed ? 3.2 : 4.5}"
            fill="${dimmed ? "#cbd5e1" : col}" stroke="#ffffff" stroke-width="${isSel ? 2.4 : 1.8}" data-dim-pick="${esc(d.key)}">
            <title>${esc(d.full_label)} · ${esc(d.keyword)}</title>
          </circle>`;
      })
      .join("");

    $("radarSvg").innerHTML = `
      <defs>
        <linearGradient id="lkRadarFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0f62fe" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#7c5cfc" stop-opacity="0.14"/>
        </linearGradient>
      </defs>
      ${web}
      ${axes}
      ${benchSvg}
      <polygon points="${candPts}" fill="url(#lkRadarFill)" stroke="#0f62fe" stroke-width="2.1" stroke-linejoin="round"/>
      ${dots}
    `;

    $("radarLegend").innerHTML = `
      <span><i class="leg-dot" style="background:#0f62fe"></i>你的能力轮廓</span>
      ${hasBench ? `<span><i class="leg-dash"></i>同期候选人均值参考</span>` : ""}
    `;

    $("radarSvg")
      .querySelectorAll("[data-dim-pick]")
      .forEach((el) => {
        el.addEventListener("click", () => {
          activeDimKey = el.dataset.dimPick;
          renderRadar();
        });
      });

    const cur = dims.find((d) => d.key === activeDimKey) || dims[0];
    const mod = (data.report.modules || []).find((m) => m.key === cur.module) || { color: "#0f62fe", soft: "#edf2ff" };
    $("radarInspector").innerHTML = `
      <div class="radar-insp-top">
        <strong><span class="leg-dot" style="background:${esc(mod.color)}"></span>${esc(cur.full_label)}</strong>
        <span class="radar-insp-tag" style="background:${esc(mod.soft)};color:${esc(mod.color)}">${esc(cur.keyword)}${showPct ? ` · ${Number(cur.pct)}%` : ""}</span>
      </div>
      <p class="radar-insp-note">${esc(cur.note)}</p>
      ${cur.quote ? `<div class="radar-insp-quote">${esc(cur.quote)}</div>` : ""}
    `;
  }

  function renderDimAccordions() {
    const showPct = data.show_percentage !== false;
    const mods = data.report.modules || [];
    const dims = data.report.dimensions || [];
    $("dimGroupList").innerHTML = mods
      .map((m, idx) => {
        const items = dims.filter((d) => d.module === m.key);
        if (!items.length) return "";
        return `<details class="dim-acc"${idx === 0 ? " open" : ""}>
          <summary>
            <div class="dim-acc-left">
              <span class="dim-acc-dot" style="background:${esc(m.color)}"></span>
              <div class="dim-acc-title">
                <strong>${esc(stripTitlePunct(m.label))}</strong>
                <span>${items.length} 项细分维度 · ${esc(m.tier)}</span>
              </div>
            </div>
            <div class="dim-acc-right">
              <span class="tabular" style="color:${esc(m.color)}">${showPct ? `${Number(m.pct)}%` : esc(m.tier)}</span>
              <svg class="dim-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
            </div>
          </summary>
          <div class="dim-acc-body">
            ${items
              .map(
                (d) => `<div class="dim-row">
                  <div class="dim-row-top">
                    <strong>${esc(d.full_label)}</strong>
                    <span class="dim-row-kw">${esc(d.keyword)}${showPct ? ` · ${Number(d.pct)}%` : ""}</span>
                  </div>
                  <div class="dim-bar-track">
                    <div class="dim-bar-fill" style="width:${Math.min(100, Number(d.pct || 0))}%;background:${esc(m.color)}"></div>
                  </div>
                  <p class="dim-row-desc">${esc(d.note)}</p>
                </div>`,
              )
              .join("")}
          </div>
        </details>`;
      })
      .join("");
  }

  function renderPacing() {
    const items = data.report.pacing || [];
    const valid = items.filter((i) => i.secs != null && !i.skipped);
    if (!valid.length && !data.report.pacing_insight) {
      $("pacingSection").classList.add("hide");
      return;
    }
    if (!valid.length) {
      $("pacingSvg").classList.add("hide");
      $("pacingLegend").classList.add("hide");
    } else {
      const W = 560, H = 132;
      const pad = { top: 22, right: 10, bottom: 26, left: 10 };
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;
      const maxS = Math.max(90, ...valid.map((p) => Number(p.secs || 0)));
      const step = plotW / Math.max(1, items.length);
      const bw = Math.min(28, step * 0.54);

      $("pacingSvg").innerHTML = items
        .map((it, idx) => {
          const cx = pad.left + idx * step + step / 2;
          const h = it.secs != null && !it.skipped ? Math.max(8, (Number(it.secs) / maxS) * plotH) : 6;
          const fill = it.skipped ? "#cbd5e1" : it.mode === "voice" ? "#0e9f6e" : "#0f62fe";
          const lbl = it.secs != null && !it.skipped ? `${it.secs}s` : "–";
          return `
            <g style="cursor:pointer" data-pacing-idx="${idx}">
              <rect x="${(cx - bw / 2).toFixed(1)}" y="${(pad.top + plotH - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="6" fill="${fill}" opacity="${it.secs != null && !it.skipped ? "0.88" : "0.35"}"/>
              <text x="${cx.toFixed(1)}" y="${(pad.top + plotH - h - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="#697386" class="tabular">${esc(lbl)}</text>
              <text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="11.5" fill="#475569" font-weight="600">${esc(it.slot)}</text>
            </g>`;
        })
        .join("");

      $("pacingSvg")
        .querySelectorAll("[data-pacing-idx]")
        .forEach((g) => {
          g.addEventListener("click", () => {
            const it = items[Number(g.dataset.pacingIdx)];
            if (!it) return;
            const modeText = it.mode === "voice" ? "语音作答" : "文字作答";
            showToast(it.secs != null ? `${it.slot} ${it.name}：耗时 ${it.secs} 秒（${modeText}）` : `${it.slot} ${it.name}`);
          });
        });
    }

    $("pacingInsight").innerHTML = `<span aria-hidden="true">✦</span><span>${esc(data.report.pacing_insight || "")}</span>`;
  }

  function renderHighlights() {
    const list = data.report.highlights || [];
    if (!list.length) {
      $("highlightsSection").classList.add("hide");
      return;
    }
    $("highlightsGrid").innerHTML = list
      .map(
        (h) => `<article class="hl-card">
          <span class="hl-num">${esc(h.num)}</span>
          <h4>${esc(stripTitlePunct(h.title))}</h4>
          <p>${esc(h.detail)}</p>
          ${h.quote ? `<div class="hl-quote">${esc(h.quote)}</div>` : ""}
        </article>`,
      )
      .join("");
  }

  function syncCoopAndNps() {
    if (Array.isArray(data.coop_tags) && data.coop_tags.length) {
      pickedCoop = new Set(data.coop_tags);
    }
    $("coopTags")
      .querySelectorAll(".coop-tag")
      .forEach((btn) => {
        const key = btn.dataset.coop;
        const base = btn.textContent.replace(/^✓\s*/, "");
        const on = pickedCoop.has(key);
        btn.classList.toggle("is-picked", on);
        btn.textContent = on ? `✓ ${base}` : base;
      });
    if (data.coop_interest) {
      $("coopSubmitBtn").classList.add("is-done");
      $("coopSubmitLabel").textContent = "已记录未来合作意向";
    }
    if (data.feedback_rating) {
      $("npsBtns")
        .querySelectorAll(".nps-btn")
        .forEach((btn) => btn.classList.toggle("is-on", btn.dataset.nps === data.feedback_rating));
    }
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawShareCardCanvas() {
    const r = data.report;
    const showPct = data.show_percentage !== false;
    const cvs = $("shareCardCanvas");
    const ctx = cvs.getContext("2d");
    const W = cvs.width, H = cvs.height;

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#f5f8ff");
    bg.addColorStop(0.45, "#fbfbfd");
    bg.addColorStop(1, "#f4f6fb");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#0f62fe";
    drawRoundRect(ctx, 48, 48, 36, 36, 10); ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 18px -apple-system, PingFang SC, sans-serif";
    ctx.textAlign = "center"; ctx.fillText("J", 66, 72);
    ctx.textAlign = "left";
    ctx.fillStyle = "#16181d";
    ctx.font = "700 22px -apple-system, PingFang SC, sans-serif";
    ctx.fillText("JobAI · AI 初面评估报告", 98, 74);
    ctx.fillStyle = "#8e98a8";
    ctx.font = "500 16px SF Mono, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.fillText(data.report_code || "AI REPORT", W - 48, 72);

    ctx.textAlign = "left";
    ctx.fillStyle = "#16181d";
    ctx.font = "700 36px -apple-system, PingFang SC, sans-serif";
    ctx.fillText(`${r.candidate_name} · ${stripTitlePunct(r.archetype_title)}`.slice(0, 22), 48, 156);
    ctx.fillStyle = "#697386";
    ctx.font = "500 20px -apple-system, PingFang SC, sans-serif";
    ctx.fillText(`${r.job_title} · ${r.track_label} · ${r.client_product || "AI 工作台"}`.slice(0, 34), 48, 194);

    // 三大能力环卡片
    ctx.fillStyle = "#ffffff";
    drawRoundRect(ctx, 48, 230, W - 96, 224, 24); ctx.fill();
    ctx.strokeStyle = "rgba(22,24,29,0.07)"; ctx.lineWidth = 2; ctx.stroke();

    (r.modules || []).slice(0, 3).forEach((m, idx) => {
      const cx = 160 + idx * 215, cy = 326, rad = 52;
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = m.soft || "#edf2ff"; ctx.lineWidth = 11; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (Number(m.pct || 0) / 100));
      ctx.strokeStyle = m.color || "#0f62fe"; ctx.lineCap = "round"; ctx.lineWidth = 11; ctx.stroke();
      ctx.fillStyle = m.color || "#0f62fe"; ctx.textAlign = "center";
      ctx.font = "700 25px -apple-system, PingFang SC, sans-serif";
      ctx.fillText(showPct ? `${Number(m.pct)}%` : String(m.tier || "").slice(0, 2), cx, cy + 9);
      ctx.fillStyle = "#16181d"; ctx.font = "600 18px -apple-system, PingFang SC, sans-serif";
      ctx.fillText(String(m.label || "").slice(0, 6), cx, cy + 86);
      ctx.fillStyle = m.color || "#0f62fe"; ctx.font = "600 15px -apple-system, PingFang SC, sans-serif";
      ctx.fillText(String(m.tier || ""), cx, cy + 110);
    });

    // 能力轮廓雷达
    const dims = r.dimensions || [];
    ctx.fillStyle = "#ffffff";
    drawRoundRect(ctx, 48, 478, W - 96, 372, 24); ctx.fill();
    ctx.strokeStyle = "rgba(22,24,29,0.07)"; ctx.lineWidth = 2; ctx.stroke();
    if (dims.length >= 3) {
      const rcx = W / 2, rcy = 664, rR = 114, n = dims.length;
      [0.33, 0.66, 1].forEach((lv) => {
        ctx.beginPath();
        dims.forEach((_, i) => {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
          const x = rcx + Math.cos(a) * rR * lv, y = rcy + Math.sin(a) * rR * lv;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath(); ctx.strokeStyle = "#e6ebf2"; ctx.lineWidth = 1.5; ctx.stroke();
      });
      ctx.beginPath();
      dims.forEach((d, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        const x = rcx + Math.cos(a) * rR * (Number(d.pct || 0) / 100);
        const y = rcy + Math.sin(a) * rR * (Number(d.pct || 0) / 100);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath(); ctx.fillStyle = "rgba(15,98,254,0.18)"; ctx.fill();
      ctx.strokeStyle = "#0f62fe"; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = "#475569"; ctx.font = "500 15px -apple-system, PingFang SC, sans-serif";
      dims.forEach((d, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        const lx = rcx + Math.cos(a) * (rR + 34), ly = rcy + Math.sin(a) * (rR + 30);
        ctx.textAlign = Math.abs(lx - rcx) < 16 ? "center" : lx > rcx ? "left" : "right";
        ctx.fillText(String(d.label || ""), lx, ly + 5);
      });
    }

    // 底部深空卡片（按当前招聘阶段动态适配文案，无末尾句号）
    const st = data.review_status;
    const footerBanner =
      st === "hired"
        ? "欢迎加入团队，期待一起创造更多成果"
        : st === "first_pending" || st === "first_done" || st === "second_round"
          ? "恭喜通过 AI 初面，期待下一轮深入交流"
          : "感谢认真参与，期待未来合适时机再次同行";
    ctx.fillStyle = "#111520";
    drawRoundRect(ctx, 48, 876, W - 96, 132, 24); ctx.fill();
    ctx.textAlign = "left";
    ctx.fillStyle = "#7ea8ff"; ctx.font = "600 15px SF Mono, Menlo, monospace";
    ctx.fillText("JOBAI HIRE AGENT · EVALUATION REPORT", 78, 916);
    ctx.fillStyle = "#ffffff"; ctx.font = "600 22px -apple-system, PingFang SC, sans-serif";
    ctx.fillText(footerBanner, 78, 956);
    ctx.fillStyle = "#9aa7be"; ctx.font = "500 16px -apple-system, PingFang SC, sans-serif";
    ctx.fillText(`JobAI · ${location.host}/result`, 78, 988);
  }

  function bindEvents(token) {
    $("radarFilters")
      .querySelectorAll("[data-rf]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          radarFilter = btn.dataset.rf;
          $("radarFilters")
            .querySelectorAll("[data-rf]")
            .forEach((b) => b.classList.toggle("is-on", b === btn));
          if (radarFilter !== "all") {
            const first = (data.report.dimensions || []).find((d) => d.module === radarFilter);
            if (first) activeDimKey = first.key;
          }
          renderRadar();
        });
      });

    $("coopTags")
      .querySelectorAll(".coop-tag")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.dataset.coop;
          if (pickedCoop.has(k)) pickedCoop.delete(k);
          else pickedCoop.add(k);
          const base = btn.textContent.replace(/^✓\s*/, "");
          btn.classList.toggle("is-picked", pickedCoop.has(k));
          btn.textContent = pickedCoop.has(k) ? `✓ ${base}` : base;
        });
      });

    $("coopSubmitBtn").addEventListener("click", async () => {
      const btn = $("coopSubmitBtn");
      btn.disabled = true;
      try {
        const res = await fetch(`/api/v1/reports/${encodeURIComponent(token)}/interest`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ interested: true, tags: [...pickedCoop] }),
        });
        if (!res.ok) throw new Error("保存失败，请稍后重试");
        btn.classList.add("is-done");
        $("coopSubmitLabel").textContent = "已记录未来合作意向";
        showToast("已同步至精选人才合作池，有契合机会将优先联系你");
      } catch (err) {
        showToast(err.message || "网络波动，请稍后重试");
      } finally {
        btn.disabled = false;
      }
    });

    $("npsBtns")
      .querySelectorAll(".nps-btn")
      .forEach((btn) => {
        btn.addEventListener("click", async () => {
          const rating = btn.dataset.nps;
          $("npsBtns")
            .querySelectorAll(".nps-btn")
            .forEach((b) => b.classList.toggle("is-on", b === btn));
          try {
            await fetch(`/api/v1/reports/${encodeURIComponent(token)}/feedback`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ rating }),
            });
            showToast("感谢你的反馈，已收到");
          } catch {
            showToast("反馈记录失败，请稍后再试");
          }
        });
      });

    $("btnSaveImage").addEventListener("click", () => {
      drawShareCardCanvas();
      $("shareCardModal").classList.remove("hide");
    });
    $("closeShareModal").addEventListener("click", () => $("shareCardModal").classList.add("hide"));
    $("shareCardModal").addEventListener("click", (e) => {
      if (e.target === $("shareCardModal")) $("shareCardModal").classList.add("hide");
    });
    $("downloadShareCardBtn").addEventListener("click", () => {
      const a = document.createElement("a");
      a.download = `JobAI初面评估报告-${data.report.candidate_name || "个人"}.png`;
      a.href = $("shareCardCanvas").toDataURL("image/png");
      a.click();
      showToast("已保存个人 AI 能力卡片 PNG");
    });
    $("printReportBtn").addEventListener("click", () => {
      $("shareCardModal").classList.add("hide");
      window.print();
    });
  }

  async function boot() {
    const token = extractToken();
    if (!token) {
      $("rptLoading").classList.add("hide");
      $("rptError").classList.remove("hide");
      return;
    }
    try {
      const res = await fetch(`/api/v1/reports/${encodeURIComponent(token)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.report) {
        $("rptErrorTitle").textContent = "未找到对应的个人评估报告";
        $("rptErrorDesc").textContent = body.error?.message || "请确认链接完整，或前往进度查询页输入姓名或手机号重新获取。";
        $("rptLoading").classList.add("hide");
        $("rptError").classList.remove("hide");
        return;
      }
      data = body;
      $("rptLoading").classList.add("hide");
      $("rptMain").classList.remove("hide");
      $("btnSaveImage").classList.remove("hide");
      renderHeroAndStage();
      renderRings();
      renderRadar();
      renderDimAccordions();
      renderPacing();
      renderHighlights();
      syncCoopAndNps();
      bindEvents(token);
    } catch {
      $("rptLoading").classList.add("hide");
      $("rptError").classList.remove("hide");
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
