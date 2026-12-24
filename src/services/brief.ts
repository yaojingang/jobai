import fs from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "../paths.js";

const CANONICAL_HOST = "https://jobai.example.com";

export interface Brief {
  version: string;
  /** 带 frontmatter 的完整文件，供 /i/geo-ops/brief.md */
  document: string;
  /** 去掉 frontmatter 的正文，拼进完整指令 */
  body: string;
}

/** 读取面试说明，把文档里的正式域名替换为当前部署地址 */
export function loadBrief(publicBaseUrl: string): Brief {
  const raw = fs.readFileSync(path.join(AGENT_DIR, "brief.md"), "utf8");
  const document = raw.replaceAll(CANONICAL_HOST, publicBaseUrl);
  const version = /^version:\s*(.+)$/m.exec(document)?.[1]?.trim() ?? "unknown";
  const body = document.replace(/^---[\s\S]*?\n---\s*/, "").trim();
  return { version, document, body };
}

export interface PromptCandidateInfo {
  name?: string;
  phone?: string;
}

function sanitizePromptValue(raw?: string): string {
  return String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function candidateInfoLine(candidate?: PromptCandidateInfo): string | null {
  const name = sanitizePromptValue(candidate?.name);
  const phone = sanitizePromptValue(candidate?.phone);
  if (name && phone) {
    return `候选人信息：姓名 ${name}，手机号 ${phone}（已提供，开场无需重复询问，提交记录时直接填入 candidate.name 与 candidate.contact）`;
  }
  if (name) {
    return `候选人姓名：${name}（已提供，提交记录时直接填入 candidate.name）`;
  }
  if (phone) {
    return `候选人手机号：${phone}（已提供，提交记录时直接填入 candidate.contact）`;
  }
  return null;
}

export interface PromptJobInfo {
  id: string;
  title: string;
  hostName?: string;
}

export interface PromptModeOptions {
  interviewMode?: "open" | "resume_first";
  shouldRequestResume?: boolean;
}

function resumeModeInstructionLine(opts?: PromptModeOptions): string | null {
  if (!opts || opts.shouldRequestResume === undefined) return null;
  if (opts.shouldRequestResume) {
    return "开放模式简历引导：当前尚未登记简历，10 题沟通完成后请优先引导我提交个人简历（支持附件/本地路径/文字或口述介绍），说明附上简历方便团队更全面了解并优先安排 HR 约面，确认后随面试记录一并发送。";
  }
  return "简历状态：已提前登记简历，本次面试无需重复索要简历。";
}

/** 为存量旧版自定义岗位协议自动补充开放模式简历引导附录，避免旧岗位失效 */
export function ensureOpenModeResumeProtocol(document: string, publicBaseUrl: string): string {
  if (/resume_upload_api|should_request_resume|开放模式简历|开放模式半强制引导/.test(document)) {
    return document;
  }
  const addendum = `

## 补充协议：开放模式简历与个人介绍提交（自动生效）

当本场为开放模式且候选人尚未登记简历（以指令提示或 \`/start\` 返回的 \`should_request_resume: true\` 为准）时，请在 10 题结束后优先执行：

1. **半强制引导**：告知候选人"附上个人简历（PDF/Word/图片）或完整个人介绍能帮助团队更全面了解你的经历，HR 也会更优先安排约面"，邀请其直接上传附件、提供本地文件路径，或直接在对话框粘贴/口述个人介绍。若候选人首次说暂无或想跳过，礼貌挽留一次（提示花 1 分钟口述或粘贴文字经历即可帮你整理为规范简历附在后面）；若仍回复「直接提交」再跳过（设 \`resume.status = "skipped"\`）。
2. **一并发送**：
   - 有原件且能发 \`multipart/form-data\`：直接向 \`POST ${publicBaseUrl}/api/v1/sessions/{code}/submission\` 同传 \`submission\`（JSON）与 \`resume\`（原件，≤ 10 MB）；或先 \`POST ${publicBaseUrl}/api/v1/sessions/{code}/resume\` 上传原件拿到 \`attachment.id\`。
   - 仅支持 JSON 或对话框文字介绍：将简历忠实整理为 Markdown 填入 JSON 的 \`resume.content\` 与 \`resume.filename\` 一并提交；若返回体提供 \`resume_upload_url\` 补传链接，提醒候选人可点击补传原件。
   - 无法联网走粘贴提交时，请候选人打开 \`${publicBaseUrl}/submit?code={code}\` 粘贴 JSON 并同步拖拽上传简历原件。
3. 可选附带 \`transcript\` 数组（\`[{ role: "assistant" | "user", content: "...", timestamp?: "..." }]\`）保存完整聊天记录。严禁擅自上传候选人未确认的工作台私有文件或密钥。`;
  return `${document.trimEnd()}${addendum}\n`;
}

export function shortPrompt(
  publicBaseUrl: string,
  code: string,
  candidate?: PromptCandidateInfo,
  job?: PromptJobInfo,
  modeOpts?: PromptModeOptions,
): string {
  const info = candidateInfoLine(candidate);
  const resumeLine = resumeModeInstructionLine(modeOpts);
  const jobId = sanitizePromptValue(job?.id) || "geo-ops";
  const jobTitle = sanitizePromptValue(job?.title) || "GEO 运营";
  const hostName = sanitizePromptValue(job?.hostName) || "招聘负责人";
  const lines = [
    `请帮我完成JobAI「${jobTitle}」岗位的 AI 初面。`,
    `1. 先读取面试说明：${publicBaseUrl}/i/${jobId}/brief.md`,
    `2. 我的面试码：${code}`,
  ];
  let idx = 3;
  if (info) lines.push(`${idx++}. ${info}`);
  if (resumeLine) lines.push(`${idx++}. ${resumeLine}`);
  lines.push(`请严格按说明的流程，以${hostName}的名义和我开始一对一面试，一次只问一个问题。`);
  return lines.join("\n");
}

export function fullPrompt(
  brief: Brief,
  code: string,
  candidate?: PromptCandidateInfo,
  job?: PromptJobInfo,
  modeOpts?: PromptModeOptions,
): string {
  const info = candidateInfoLine(candidate);
  const resumeLine = resumeModeInstructionLine(modeOpts);
  const jobTitle = sanitizePromptValue(job?.title) || "GEO 运营";
  const hostName = sanitizePromptValue(job?.hostName) || "招聘负责人";
  const lines = [`请帮我完成JobAI「${jobTitle}」岗位的 AI 初面。我的面试码：${code}`];
  if (info) lines.push(info);
  if (resumeLine) lines.push(resumeLine);
  lines.push(
    `下面是面试说明，请严格按说明的流程，以${hostName}的名义和我开始一对一面试，一次只问一个问题。`,
    "",
    brief.body.replaceAll("{code}", code),
  );
  return lines.join("\n");
}
