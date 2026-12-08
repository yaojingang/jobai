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

export function shortPrompt(
  publicBaseUrl: string,
  code: string,
  candidate?: PromptCandidateInfo,
  job?: PromptJobInfo,
): string {
  const info = candidateInfoLine(candidate);
  const jobId = sanitizePromptValue(job?.id) || "geo-ops";
  const jobTitle = sanitizePromptValue(job?.title) || "GEO 运营";
  const hostName = sanitizePromptValue(job?.hostName) || "招聘负责人";
  const lines = [
    `请帮我完成JobAI「${jobTitle}」岗位的 AI 初面。`,
    `1. 先读取面试说明：${publicBaseUrl}/i/${jobId}/brief.md`,
    `2. 我的面试码：${code}`,
  ];
  if (info) lines.push(`3. ${info}`);
  lines.push(`请严格按说明的流程，以${hostName}的名义和我开始一对一面试，一次只问一个问题。`);
  return lines.join("\n");
}

export function fullPrompt(
  brief: Brief,
  code: string,
  candidate?: PromptCandidateInfo,
  job?: PromptJobInfo,
): string {
  const info = candidateInfoLine(candidate);
  const jobTitle = sanitizePromptValue(job?.title) || "GEO 运营";
  const hostName = sanitizePromptValue(job?.hostName) || "招聘负责人";
  const lines = [`请帮我完成JobAI「${jobTitle}」岗位的 AI 初面。我的面试码：${code}`];
  if (info) lines.push(info);
  lines.push(
    `下面是面试说明，请严格按说明的流程，以${hostName}的名义和我开始一对一面试，一次只问一个问题。`,
    "",
    brief.body.replaceAll("{code}", code),
  );
  return lines.join("\n");
}
