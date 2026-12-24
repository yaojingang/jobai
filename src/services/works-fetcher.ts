import dns from "node:dns/promises";
import net from "node:net";

export type WorkSnapshotStatus =
  | "reachable"
  | "auth_required"
  | "protected_platform"
  | "unreachable"
  | "blocked_url";

export interface WorkSnapshot {
  url: string;
  note: string;
  status: WorkSnapshotStatus;
  title?: string;
  snippet: string;
  http_status?: number;
}

type FetchFn = typeof fetch;

const PROTECTED_HOSTS = [
  "feishu.cn",
  "larkoffice.com",
  "mp.weixin.qq.com",
  "xiaohongshu.com",
  "xhslink.com",
  "yuque.com",
  "notion.so",
  "docs.qq.com",
  "alidocs.dingtalk.com",
  "shimo.im",
  "douyin.com",
];

const MAX_WORKS_TO_FETCH = 5;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 256 * 1024;

export function isPrivateOrReservedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === undefined || b === undefined || Number.isNaN(a) || Number.isNaN(b)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    const v4 = lower.slice(7);
    if (net.isIPv4(v4)) return isPrivateOrReservedIp(v4);
  }
  return false;
}

function isProtectedPlatformHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return PROTECTED_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

export async function isSafePublicUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "无效 URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: "仅支持 http/https 协议" };
  }
  if (u.username || u.password) {
    return { ok: false, reason: "拒绝携带凭据的链接" };
  }
  const host = u.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, reason: "禁止访问内网或元数据地址" };
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) return { ok: false, reason: "禁止访问私网 IP" };
    return { ok: true, url: u };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) return { ok: false, reason: "域名无法解析" };
    for (const r of records) {
      if (isPrivateOrReservedIp(r.address)) {
        return { ok: false, reason: "域名解析到内网 IP，已阻断" };
      }
    }
  } catch {
    return { ok: false, reason: "域名解析失败" };
  }
  return { ok: true, url: u };
}

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = (titleMatch?.[1] ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);

  const metaDesc =
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,400})["']/i.exec(html)?.[1] ??
    /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{1,400})["']/i.exec(html)?.[1] ??
    "";

  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const combined = [metaDesc.trim(), body].filter(Boolean).join(" | ").slice(0, 1200);
  return { title, text: combined };
}

async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, maxBytes);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const remaining = maxBytes - total;
    if (remaining <= 0) {
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
    total += Math.min(value.byteLength, remaining);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchSingleWork(
  work: { url: string; note?: string },
  fetchFn: FetchFn,
  skipDnsCheck: boolean,
): Promise<WorkSnapshot> {
  const note = String(work.note ?? "").trim().slice(0, 200);
  const rawUrl = String(work.url ?? "").trim();
  if (!rawUrl) {
    return { url: rawUrl, note, status: "blocked_url", snippet: "空链接" };
  }

  let parsedUrl: URL;
  if (skipDnsCheck) {
    try {
      parsedUrl = new URL(rawUrl);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return { url: rawUrl, note, status: "blocked_url", snippet: "仅支持 http/https 协议" };
      }
    } catch {
      return { url: rawUrl, note, status: "blocked_url", snippet: "无效 URL" };
    }
  } else {
    const check = await isSafePublicUrl(rawUrl);
    if (!check.ok) {
      return { url: rawUrl, note, status: "blocked_url", snippet: `安全校验未通过：${check.reason}` };
    }
    parsedUrl = check.url;
  }

  const protectedHost = isProtectedPlatformHost(parsedUrl.hostname);

  // 针对 GitHub 公开仓库尝试读取标准 API 元信息（更结构化且不含干扰 HTML）
  const ghRepoMatch =
    parsedUrl.hostname.toLowerCase() === "github.com"
      ? /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/.exec(parsedUrl.pathname)
      : null;

  if (ghRepoMatch) {
    try {
      const apiUrl = `https://api.github.com/repos/${ghRepoMatch[1]}/${ghRepoMatch[2]}`;
      const res = await fetchFn(apiUrl, {
        headers: { "user-agent": "JobAIAgent/1.1", accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const repo = (await res.json()) as {
          full_name?: string;
          description?: string;
          language?: string;
          stargazers_count?: number;
          updated_at?: string;
          topics?: string[];
        };
        const snippet = [
          repo.description ? `简介：${repo.description}` : "",
          repo.language ? `主语言：${repo.language}` : "",
          repo.stargazers_count != null ? `Stars：${repo.stargazers_count}` : "",
          repo.topics?.length ? `标签：${repo.topics.slice(0, 6).join(", ")}` : "",
          repo.updated_at ? `最近更新：${repo.updated_at.slice(0, 10)}` : "",
        ]
          .filter(Boolean)
          .join("；");
        return {
          url: rawUrl,
          note,
          status: "reachable",
          title: repo.full_name || `${ghRepoMatch[1]}/${ghRepoMatch[2]}`,
          snippet: snippet || "GitHub 公开仓库可达",
          http_status: res.status,
        };
      }
      if (res.status === 404) {
        return {
          url: rawUrl,
          note,
          status: "unreachable",
          snippet: "GitHub 仓库不存在或为私有仓库（HTTP 404）",
          http_status: 404,
        };
      }
    } catch {
      // GitHub API 失败时回落普通网页抓取
    }
  }

  try {
    // 禁止自动跟随重定向，防止外部公网链接通过 302 跳转内网/元数据地址（SSRF 重定向绕过防护）
    let currentUrl = parsedUrl;
    let res: Response | null = null;
    for (let hop = 0; hop <= 3; hop++) {
      res = await fetchFn(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; JobAIVerifier/1.1)",
          accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        const nextStr = new URL(loc, currentUrl).toString();
        if (!skipDnsCheck) {
          const hopCheck = await isSafePublicUrl(nextStr);
          if (!hopCheck.ok) {
            return { url: rawUrl, note, status: "blocked_url", snippet: `重定向目标安全校验未通过：${hopCheck.reason}` };
          }
          currentUrl = hopCheck.url;
        } else {
          currentUrl = new URL(nextStr);
        }
        continue;
      }
      break;
    }
    if (!res) {
      return { url: rawUrl, note, status: "unreachable", snippet: "链接访问未获得响应" };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        url: rawUrl,
        note,
        status: protectedHost ? "auth_required" : "protected_platform",
        snippet: protectedHost
          ? `平台受登录或权限保护（HTTP ${res.status}），非死链，建议正式面试由候选人现场展示`
          : `页面拒绝抓取（HTTP ${res.status}），建议人工打开核验`,
        http_status: res.status,
      };
    }

    if (!res.ok) {
      return {
        url: rawUrl,
        note,
        status: "unreachable",
        snippet: `链接访问失败（HTTP ${res.status}）`,
        http_status: res.status,
      };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("text/") && !contentType.includes("json") && !contentType.includes("xml") && contentType !== "") {
      return {
        url: rawUrl,
        note,
        status: "reachable",
        snippet: `资源可达（类型：${contentType.split(";")[0]}）`,
        http_status: res.status,
      };
    }

    const rawBody = await readBodyCapped(res, MAX_BODY_BYTES);
    const { title, text } = contentType.includes("text/plain") || contentType.includes("json")
      ? { title: "", text: rawBody.replace(/\s+/g, " ").trim().slice(0, 1200) }
      : stripHtmlToText(rawBody);

    const looksLikeLoginWall =
      protectedHost &&
      (text.length < 80 || /(登录|扫码登录|权限不足|无权访问|请先登录|验证)/i.test(`${title} ${text.slice(0, 200)}`));

    if (looksLikeLoginWall) {
      return {
        url: rawUrl,
        note,
        status: "auth_required",
        ...(title ? { title } : {}),
        snippet: "平台文档/内容需登录授权查看，非死链；正式面试时可请候选人共享屏幕核验",
        http_status: res.status,
      };
    }

    return {
      url: rawUrl,
      note,
      status: "reachable",
      ...(title ? { title } : {}),
      snippet: text || "页面可达（正文为空或动态渲染）",
      http_status: res.status,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      url: rawUrl,
      note,
      status: protectedHost ? "protected_platform" : "unreachable",
      snippet: protectedHost
        ? `受限平台抓取超时/受阻（${msg.slice(0, 80)}），建议人工核验`
        : `链接无法访问或超时（${msg.slice(0, 80)}）`,
    };
  }
}

/** 并发抓取候选人提交的作品链接快照（带 SSRF 防护与受限平台识别） */
export async function fetchWorkSnapshots(
  works: { url: string; note?: string }[] | undefined,
  opts?: { fetchFn?: FetchFn; enabled?: boolean; skipDnsCheck?: boolean },
): Promise<WorkSnapshot[]> {
  if (!works || !works.length) return [];
  const sliced = works.slice(0, MAX_WORKS_TO_FETCH);
  if (opts?.enabled === false) {
    return sliced.map((w) => ({
      url: w.url,
      note: w.note ?? "",
      status: "unreachable",
      snippet: "离线模式未抓取外部链接",
    }));
  }
  const fetchFn = opts?.fetchFn ?? fetch;
  return Promise.all(sliced.map((w) => fetchSingleWork(w, fetchFn, Boolean(opts?.skipDnsCheck))));
}
