import crypto from "node:crypto";
import path from "node:path";
import type { Db } from "../db/pool.js";
import { withTx } from "../db/pool.js";
import { sha256Hex } from "./crypto.js";
import type { Brief } from "./brief.js";

const WEB_ALLOWED_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

const MAX_SINGLE_WEB_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_TOTAL_WEB_BUNDLE_BYTES = 10 * 1024 * 1024; // 10 MB

export interface StoredWebFile {
  content_b64: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface WebReleaseSummary {
  id: number;
  release_no: string;
  note: string;
  manifest: { path: string; size_bytes: number; sha256: string }[];
  file_count: number;
  total_bytes: number;
  bundle_sha256: string;
  is_active: boolean;
  created_by: string;
  created_at: string;
}

export function makeReleaseNo(prefix: "WEB" | "CODE"): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export function validateWebFilePath(raw: string): { ok: true; clean: string; mime: string } | { ok: false; error: string } {
  const clean = raw.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!clean || clean.includes("..") || clean.startsWith(".") || clean.includes("/.")) {
    return { ok: false, error: `禁止越界或隐藏文件路径：${raw}` };
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(clean)) {
    return { ok: false, error: `仅允许 web 根目录下的安全文件名：${raw}` };
  }
  const ext = path.extname(clean).toLowerCase();
  const mime = WEB_ALLOWED_MIME[ext];
  if (!mime) {
    return { ok: false, error: `不支持的静态文件后缀：${clean}` };
  }
  return { ok: true, clean, mime };
}

export async function createWebRelease(
  db: Db,
  input: { note: string; files: { path: string; content_b64: string }[]; actor: string },
): Promise<WebReleaseSummary> {
  if (!input.files.length) throw new Error("发布包至少包含 1 个前端文件");

  const storedFiles: Record<string, StoredWebFile> = {};
  const manifest: { path: string; size_bytes: number; sha256: string }[] = [];
  let totalBytes = 0;

  for (const f of input.files) {
    const check = validateWebFilePath(f.path);
    if (!check.ok) throw new Error(check.error);
    const buf = Buffer.from(f.content_b64, "base64");
    if (buf.length > MAX_SINGLE_WEB_FILE_BYTES) {
      throw new Error(`文件 ${check.clean} 超过单文件 2 MB 限制`);
    }
    totalBytes += buf.length;
    if (totalBytes > MAX_TOTAL_WEB_BUNDLE_BYTES) {
      throw new Error("页面发布包总大小不能超过 10 MB");
    }
    const sha = sha256Hex(buf);
    storedFiles[check.clean] = {
      content_b64: buf.toString("base64"),
      mime: check.mime,
      size: buf.length,
      sha256: sha,
    };
    manifest.push({ path: check.clean, size_bytes: buf.length, sha256: sha });
  }

  manifest.sort((a, b) => a.path.localeCompare(b.path));
  const bundleSha = sha256Hex(JSON.stringify(manifest));
  const releaseNo = makeReleaseNo("WEB");

  return withTx(db, async (tx) => {
    await tx.query("UPDATE web_releases SET is_active = false WHERE is_active = true");
    const { rows } = await tx.query<WebReleaseSummary>(
      `INSERT INTO web_releases
         (release_no, note, manifest, files, file_count, total_bytes, bundle_sha256, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8)
       RETURNING id, release_no, note, manifest, file_count, total_bytes, bundle_sha256, is_active, created_by, created_at`,
      [releaseNo, input.note, JSON.stringify(manifest), JSON.stringify(storedFiles), manifest.length, totalBytes, bundleSha, input.actor],
    );
    return rows[0]!;
  });
}

export async function rollbackWebRelease(db: Db, releaseNo: string): Promise<{ active_release_no: string | null }> {
  if (releaseNo === "disk" || releaseNo === "default") {
    await db.query("UPDATE web_releases SET is_active = false WHERE is_active = true");
    return { active_release_no: null };
  }
  return withTx(db, async (tx) => {
    const target = await tx.query<{ id: number }>("SELECT id FROM web_releases WHERE release_no = $1", [releaseNo]);
    if (!target.rows[0]) throw new Error(`页面发布版本 ${releaseNo} 不存在`);
    await tx.query("UPDATE web_releases SET is_active = false WHERE is_active = true");
    await tx.query("UPDATE web_releases SET is_active = true WHERE id = $1", [target.rows[0].id]);
    return { active_release_no: releaseNo };
  });
}

// 按 release_no 缓存已解压的前端文件包（最多保留 3 个版本），避免每次静态请求解压 JSONB TOAST
const webBundleCache = new Map<string, Map<string, { body: Buffer; mime: string }>>();

function cacheBundle(releaseNo: string, files: Record<string, StoredWebFile>) {
  const map = new Map<string, { body: Buffer; mime: string }>();
  for (const [k, v] of Object.entries(files)) {
    map.set(k, { body: Buffer.from(v.content_b64, "base64"), mime: v.mime });
  }
  webBundleCache.set(releaseNo, map);
  if (webBundleCache.size > 3) {
    const oldest = webBundleCache.keys().next().value;
    if (oldest) webBundleCache.delete(oldest);
  }
  return map;
}

export async function getActiveWebFile(
  db: Db,
  filename: string,
): Promise<{ releaseNo: string; body: Buffer; mime: string } | null> {
  const active = await db.query<{ release_no: string }>(
    "SELECT release_no FROM web_releases WHERE is_active = true LIMIT 1",
  );
  const releaseNo = active.rows[0]?.release_no;
  if (!releaseNo) return null;

  let bundle = webBundleCache.get(releaseNo);
  if (!bundle) {
    const { rows } = await db.query<{ files: Record<string, StoredWebFile> }>(
      "SELECT files FROM web_releases WHERE release_no = $1 LIMIT 1",
      [releaseNo],
    );
    if (!rows[0]?.files) return null;
    bundle = cacheBundle(releaseNo, rows[0].files);
  }
  const hit = bundle.get(filename);
  if (!hit) return null;
  return { releaseNo, body: hit.body, mime: hit.mime };
}

export async function resolveActiveBrief(db: Db, fallback: Brief, publicBaseUrl: string): Promise<Brief & { release_no?: string }> {
  const { rows } = await db.query<{ release_no: string; version: string; payload: string | null }>(
    `SELECT release_no, version, payload
     FROM code_releases
     WHERE kind = 'brief' AND is_active = true AND payload IS NOT NULL
     ORDER BY id DESC
     LIMIT 1`,
  );
  const row = rows[0];
  if (!row || !row.payload) return fallback;
  const document = row.payload.replaceAll("https://jobai.example.com", publicBaseUrl);
  const versionMatch = /^version:\s*(.+)$/m.exec(document);
  const body = document.replace(/^---[\s\S]*?\n---\s*/, "").trim();
  return {
    version: versionMatch?.[1]?.trim() || row.version || fallback.version,
    document,
    body,
    release_no: row.release_no,
  };
}
