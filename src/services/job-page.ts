import { mergePageConfigWithDefaults, type JobRow } from "./jobs.js";

const CANONICAL_HOST = "https://jobai.example.com";

function escHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeInlineJson(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function hasCustomTemplateConfig(job: JobRow): boolean {
  if (job.id !== "geo-ops") return true;
  if (job.title && job.title !== "GEO 运营") return true;
  if (job.host_name && job.host_name !== "招聘负责人") return true;
  if (job.page_config && typeof job.page_config === "object" && Object.keys(job.page_config).length > 0) return true;
  return false;
}

function buildBootstrapScript(job: JobRow, publicBaseUrl: string, interviewMode: "open" | "resume_first" = "open"): string {
  const payload = {
    id: job.id,
    title: job.title,
    code_prefix: job.code_prefix || "GEO",
    host_name: job.host_name || "招聘负责人",
    host_title: job.host_title || "招聘团队负责人",
    brief_url: `${publicBaseUrl}/i/${job.id}/brief.md`,
    page_url: `${publicBaseUrl}/${job.id}`,
    interview_mode: interviewMode,
  };
  return `<script>window.__HIRE_JOB__=${safeInlineJson(payload)};</script>`;
}

function applyInterviewModeSsr(html: string, interviewMode: "open" | "resume_first"): string {
  if (interviewMode !== "resume_first") return html;
  let out = html;
  out = out.replace(
    /<div class="claim-mode-banner" id="claimModeBanner" hidden>/,
    () => `<div class="claim-mode-banner" id="claimModeBanner">`,
  );
  out = out.replace(
    /<span id="claimModeBannerText"><\/span>/,
    () => `<span id="claimModeBannerText">简历邀约模式：仅已由 HR 上传简历建档的候选人可凭姓名和手机号验证获取面试码</span>`,
  );
  out = out.replace(
    /<h3 class="claim-panel-title" id="claimPanelTitle">[^<]*<\/h3>/,
    () => `<h3 class="claim-panel-title" id="claimPanelTitle">第 1 步：验证身份并获取专属面试码</h3>`,
  );
  out = out.replace(
    /<p class="claim-panel-desc" id="claimPanelDesc">[^<]*<\/p>/,
    () => `<p class="claim-panel-desc" id="claimPanelDesc">请输入你简历上的真实姓名和 11 位手机号，系统核验通过后将立即发放专属面试码与定制指令。</p>`,
  );
  out = out.replace(
    /<strong id="wbStep1Title">[^<]*<\/strong>/,
    () => `<strong id="wbStep1Title">验证领码</strong>`,
  );
  out = out.replace(
    /<span id="wbStep1Sub">[^<]*<\/span>/,
    () => `<span id="wbStep1Sub">核验简历姓名与手机号</span>`,
  );
  out = out.replace(
    /<button class="c-btn c-btn-primary" id="claimBtn" type="submit">[^<]*<\/button>/,
    () => `<button class="c-btn c-btn-primary" id="claimBtn" type="submit">验证并获取面试码</button>`,
  );
  return out;
}

/** 基于标准候选人页面模板（web/index.html）为任意岗位渲染完整 SEO + 前台页面 */
export function renderTemplateHtmlForJob(
  baseTemplateHtml: string,
  job: JobRow,
  publicBaseUrl: string,
  interviewMode: "open" | "resume_first" = "open",
): string {
  const base = publicBaseUrl.replace(/\/+$/, "");
  let html = baseTemplateHtml.replaceAll(CANONICAL_HOST, base);

  const bootstrap = buildBootstrapScript(job, base, interviewMode);

  // 默认 geo-ops 且未在后台覆盖页面文案时，原样保留模板并只注入上下文与当前面试模式
  if (!hasCustomTemplateConfig(job)) {
    html = applyInterviewModeSsr(html, interviewMode);
    return html.includes("</head>") ? html.replace("</head>", () => `${bootstrap}\n</head>`) : `${bootstrap}\n${html}`;
  }

  const cfg = mergePageConfigWithDefaults(job.page_config, job);
  const pageUrl = `${base}/${job.id}`;
  const briefUrl = `${base}/i/${job.id}/brief.md`;
  const hostName = job.host_name || "招聘负责人";
  const hostTitle = job.host_title || "JobAI 招聘团队负责人";
  const hostAvatar = hostName.trim().slice(0, 1) || "招";
  const prefix = (job.code_prefix || "JOB").toUpperCase();
  const sampleCode = `${prefix}-8K2M9A`;
  const placeholderCode = `${prefix}-XXXXXX`;

  // 1. Head SEO & Social Tags（统一使用回调替换，避免内容里的 $& / $1 / $$ 触发特殊替换）
  html = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escHtml(cfg.seo_title)}</title>`);
  html = html.replace(
    /<meta name="description" content="[^"]*">/,
    () => `<meta name="description" content="${escHtml(cfg.seo_description)}">`,
  );
  html = html.replace(/<link rel="canonical" href="[^"]*">/, () => `<link rel="canonical" href="${escHtml(pageUrl)}">`);
  html = html.replace(
    /<meta property="og:title" content="[^"]*">/,
    () => `<meta property="og:title" content="${escHtml(cfg.seo_title)}">`,
  );
  html = html.replace(
    /<meta property="og:description" content="[^"]*">/,
    () => `<meta property="og:description" content="${escHtml(cfg.seo_description)}">`,
  );
  html = html.replace(
    /<meta property="og:url" content="[^"]*">/,
    () => `<meta property="og:url" content="${escHtml(pageUrl)}">`,
  );
  html = html.replace(
    /<meta name="twitter:title" content="[^"]*">/,
    () => `<meta name="twitter:title" content="${escHtml(cfg.seo_title)}">`,
  );
  html = html.replace(
    /<meta name="twitter:description" content="[^"]*">/,
    () => `<meta name="twitter:description" content="${escHtml(cfg.seo_description)}">`,
  );

  // 2. JSON-LD Structured Data
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://example.com/#organization",
        name: "JobAI",
        url: "https://example.com/",
      },
      {
        "@type": "WebPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: cfg.seo_title,
        inLanguage: "zh-CN",
        isPartOf: { "@id": "https://example.com/#organization" },
        about: { "@id": `${pageUrl}#job` },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "JobAI", item: "https://example.com/" },
          { "@type": "ListItem", position: 2, name: `${job.title}招聘`, item: pageUrl },
        ],
      },
      {
        "@type": "JobPosting",
        "@id": `${pageUrl}#job`,
        title: job.title,
        description: job.summary || cfg.seo_description,
        hiringOrganization: { "@id": "https://example.com/#organization" },
        employmentType: job.employment_type === "实习" ? "INTERN" : job.employment_type === "兼职" ? "PART_TIME" : "FULL_TIME",
        directApply: true,
        url: pageUrl,
        responsibilities: cfg.responsibilities.map((r) => `${r.title}：${r.desc}`).join("；"),
        qualifications: cfg.qualifications.map((q) => `${q.title}：${q.desc}`).join("；"),
        skills: cfg.skills,
      },
      {
        "@type": "FAQPage",
        mainEntity: cfg.faqs.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };
  html = html.replace(
    /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
    () => `<script type="application/ld+json">\n${safeInlineJson(jsonLd)}\n</script>`,
  );

  // 3. Brand link & Hero section
  html = html.replace(/<a class="cand-brand" href="\/geo-ops"/, () => `<a class="cand-brand" href="/${escHtml(job.id)}"`);
  html = html.replace(
    /<div class="hero-avatar" aria-hidden="true">[\s\S]*?<\/div>/,
    () => `<div class="hero-avatar" aria-hidden="true">${escHtml(hostAvatar)}</div>`,
  );
  html = html.replace(
    /<span class="hero-host-name">[\s\S]*?<\/span>/,
    () => `<span class="hero-host-name">${escHtml(hostName)}</span>`,
  );
  html = html.replace(
    /<span class="hero-host-title">[\s\S]*?<\/span>/,
    () => `<span class="hero-host-title">${escHtml(hostTitle)}</span>`,
  );
  html = html.replace(
    /<h1 class="hero-title" id="heroHeading">[\s\S]*?<\/h1>/,
    () => `<h1 class="hero-title" id="heroHeading">${escHtml(cfg.hero_title)}</h1>`,
  );
  const leadHtml = cfg.hero_lead.map((p) => `          <p>${escHtml(p)}</p>`).join("\n");
  html = html.replace(
    /<div class="hero-lead">[\s\S]*?<\/div>/,
    () => `<div class="hero-lead">\n${leadHtml}\n        </div>`,
  );
  const factsHtml = cfg.hero_facts
    .map((f) => `          <span class="hero-fact"><span class="hero-fact-dot" aria-hidden="true"></span>${escHtml(f)}</span>`)
    .join("\n");
  html = html.replace(
    /<div class="hero-facts" aria-label="面试基本说明">[\s\S]*?<\/div>/,
    () => `<div class="hero-facts" aria-label="面试基本说明">\n${factsHtml}\n        </div>`,
  );
  // 若该岗位更换了非「招聘负责人」的面试官，自动隐藏招聘负责人个人主页外链区避免人物错配
  if (hostName.trim() && hostName.trim() !== "招聘负责人") {
    html = html.replace(/<div class="hero-links">[\s\S]*?<\/div>/, "");
  }

  // 4. Simulation Preview Card
  const simBodyHtml = `<div class="sim-body">
          <div class="sim-panel is-active" id="simPanelOpen" role="tabpanel" aria-labelledby="simTabOpen" data-sim-panel="open">
            <div class="sim-msg sim-msg-user">
              <div class="sim-role"><span>你（粘贴指令发送）</span><span class="sim-chip">${escHtml(sampleCode)}</span></div>
              ${escHtml(cfg.sim.open_user)}
            </div>
            <div class="sim-msg sim-msg-ai">
              <div class="sim-role"><span>你的 AI（代表${escHtml(hostName)}）</span><span class="sim-chip sim-chip-good">先征得同意</span></div>
              ${escHtml(cfg.sim.open_ai)}
            </div>
          </div>

          <div class="sim-panel" id="simPanelQa" role="tabpanel" aria-labelledby="simTabQa" data-sim-panel="qa">
            <div class="sim-msg sim-msg-ai">
              <div class="sim-role"><span>${escHtml(cfg.sim.qa_ai_meta)}</span><span class="sim-chip">支持语音</span></div>
              ${escHtml(cfg.sim.qa_ai)}
            </div>
            <div class="sim-msg sim-msg-user">
              <div class="sim-role"><span>你的原话回答</span><span class="sim-chip">随时可跳过</span></div>
              ${escHtml(cfg.sim.qa_user)}
            </div>
          </div>

          <div class="sim-panel" id="simPanelConfirm" role="tabpanel" aria-labelledby="simTabConfirm" data-sim-panel="confirm">
            <div class="sim-msg sim-msg-ai">
              <div class="sim-role"><span>第 10 题后 · 先给你过目</span><span class="sim-chip sim-chip-good">未经确认不提交</span></div>
              ${escHtml(cfg.sim.confirm_ai)}
            </div>
            <div class="sim-msg sim-msg-user">
              <div class="sim-role"><span>你确认后提交</span><span class="sim-chip">自动回传 / 粘贴兜底</span></div>
              ${escHtml(cfg.sim.confirm_user)}
            </div>
          </div>
        </div>`;
  html = html.replace(/<div class="sim-body">[\s\S]*?(?=\s*<div class="sim-foot">)/, () => simBodyHtml);

  // 5. How section heading
  html = html.replace(
    /<h2 class="sec-title" id="howHeading">[\s\S]*?<\/h2>[\s\S]*?<\/div>\s*<p class="sec-sub">[\s\S]*?<\/p>/,
    () => `<h2 class="sec-title" id="howHeading">${escHtml(cfg.how_title)}</h2>\n        </div>\n        <p class="sec-sub">${escHtml(cfg.how_sub)}</p>`,
  );

  // 6. Role details section
  const respHtml = cfg.responsibilities
    .map(
      (r, idx) => `            <li>
              <span class="spec-idx">${String(idx + 1).padStart(2, "0")}</span>
              <span class="spec-text">${r.title ? `<strong>${escHtml(r.title)}：</strong>` : ""}${escHtml(r.desc)}</span>
            </li>`,
    )
    .join("\n");
  const qualHtml = cfg.qualifications
    .map(
      (q, idx) => `            <li>
              <span class="spec-idx">${String(idx + 1).padStart(2, "0")}</span>
              <span class="spec-text">${q.title ? `<strong>${escHtml(q.title)}：</strong>` : ""}${escHtml(q.desc)}</span>
            </li>`,
    )
    .join("\n");
  const roleSectionHtml = `<section class="cand-section" id="role" aria-labelledby="roleHeading">
    <div class="cand-container">
      <div class="sec-head">
        <div>
          <div class="sec-kicker" lang="en">${escHtml(cfg.role_kicker)}</div>
          <h2 class="sec-title" id="roleHeading">${escHtml(cfg.role_title)}</h2>
        </div>
        <p class="sec-sub">${escHtml(cfg.role_sub)}</p>
      </div>

      <div class="role-grid">
        <div class="role-col">
          <h3>你会负责的工作</h3>
          <ol class="spec-list">
${respHtml}
          </ol>
        </div>

        <div class="role-col">
          <h3>我希望你具备</h3>
          <ol class="spec-list">
${qualHtml}
          </ol>

          <div class="bonus-bar">
            <span class="bonus-pill">${escHtml(cfg.bonus_pill)}</span>
            <span>${escHtml(cfg.bonus_text)}</span>
          </div>
        </div>
      </div>
    </div>
  </section>`;
  html = html.replace(/<section class="cand-section" id="role"[\s\S]*?<\/section>/, () => roleSectionHtml);

  // 7. Workbench prompt preview & code placeholders
  const previewCodeHtml = `<pre class="preview-code">请帮我完成JobAI「${escHtml(job.title)}」岗位的 AI 初面。
1. 先读取面试说明：<span id="previewBriefUrl">${escHtml(briefUrl)}</span>
2. 我的面试码：<mark>${escHtml(placeholderCode)}</mark>
3. 候选人信息：姓名 林晓，手机号 138****8000（已提供，无需重复询问）
请严格按说明的流程，以${escHtml(hostName)}的名义和我开始一对一面试，一次只问一个问题。</pre>`;
  html = html.replace(/<pre class="preview-code">[\s\S]*?<\/pre>/, () => previewCodeHtml);
  html = html.replace(/<span id="codeValue">[^<]*<\/span>/, () => `<span id="codeValue">${escHtml(placeholderCode)}</span>`);
  html = html.replace(
    /<p>非常感谢你的时间。我会在 3 个工作日内亲自看完你的回答和作品，并通过你留下的联系方式回复你。招聘负责人<\/p>/,
    () => `<p>非常感谢你的时间。我会在 3 个工作日内亲自看完你的回答和作品，并通过你留下的联系方式回复你。${escHtml(hostName)}</p>`,
  );
  html = html.replaceAll("/i/geo-ops/brief.md", `/i/${escHtml(job.id)}/brief.md`);

  // 8. FAQ section（整块 section 替换，避免嵌套 div 匹配歧义）
  const faqItemsHtml = cfg.faqs
    .map(
      (f) => `        <details class="faq-item">
          <summary>
            <span>${escHtml(f.q)}</span>
            <span class="faq-plus" aria-hidden="true">+</span>
          </summary>
          <div class="faq-answer">${escHtml(f.a)}</div>
        </details>`,
    )
    .join("\n\n");
  const faqSectionHtml = `<section class="cand-section" id="faq" aria-labelledby="faqHeading">
    <div class="cand-container">
      <div class="sec-head">
        <div>
          <div class="sec-kicker" lang="en">FAQ</div>
          <h2 class="sec-title" id="faqHeading">候选人最常问的 ${cfg.faqs.length} 个问题</h2>
        </div>
      </div>

      <div class="faq-list">
${faqItemsHtml}
      </div>
    </div>
  </section>`;
  html = html.replace(/<section class="cand-section" id="faq"[\s\S]*?<\/section>/, () => faqSectionHtml);

  // 9. Footer
  html = html.replace(
    /<span>© JobAI · GEO 运营招聘<\/span>/,
    () => `<span>${escHtml(cfg.footer_copy)}</span>`,
  );

  // 10. Apply interview mode SSR & inject job bootstrap object
  html = applyInterviewModeSsr(html, interviewMode);
  return html.includes("</head>") ? html.replace("</head>", () => `${bootstrap}\n</head>`) : `${bootstrap}\n${html}`;
}

/** 渲染任意岗位的最终公开 HTML（支持模板模式 & 自定义 HTML 模式） */
export function renderJobPublicHtml(
  baseTemplateHtml: string,
  job: JobRow,
  publicBaseUrl: string,
  interviewMode: "open" | "resume_first" = "open",
): string {
  const base = publicBaseUrl.replace(/\/+$/, "");
  if (job.page_mode === "custom_html" && job.custom_page_html && job.custom_page_html.trim()) {
    let custom = job.custom_page_html.replaceAll(CANONICAL_HOST, base);
    const bootstrap = buildBootstrapScript(job, base, interviewMode);
    if (!custom.includes("window.__HIRE_JOB__")) {
      if (custom.includes("</head>")) {
        custom = custom.replace("</head>", () => `${bootstrap}\n</head>`);
      } else if (custom.includes("</body>")) {
        custom = custom.replace("</body>", () => `${bootstrap}\n</body>`);
      } else {
        custom = `${bootstrap}\n${custom}`;
      }
    }
    return custom;
  }
  return renderTemplateHtmlForJob(baseTemplateHtml, job, base, interviewMode);
}
