import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { DeepSeekScorer } from "../../src/llm/deepseek.js";
import { ScoringError } from "../../src/llm/scorer.js";
import { makeScoreOutput, makeSubmission } from "../fixtures.js";

type Call = { url: string; init: RequestInit };

function fakeFetch(status: number, body: string) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const chat = (content: string | null, finish_reason = "stop") =>
  JSON.stringify({ model: "deepseek-v4-pro", choices: [{ finish_reason, message: { content } }] });

const opts = { apiKey: "test-key", model: "deepseek-v4-pro", baseUrl: "https://api.deepseek.com/", effort: "high" as const };
const sub = makeSubmission("GEO-ABC234");
const req = { submission: sub, track: "content_growth" as const, injectionHits: [] };

describe("DeepSeekScorer", () => {
  it("开启思考与 JSON 模式，解析评分结果", async () => {
    const { fn, calls } = fakeFetch(200, `\n\n${chat(JSON.stringify(makeScoreOutput(Array(11).fill(4))))}`);
    const r = await new DeepSeekScorer(opts, fn).score(req);
    expect(r.model).toBe("deepseek-v4-pro");
    expect(r.output.dimensions).toHaveLength(11);

    const { url, init } = calls[0]!;
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("deepseek-v4-pro");
    expect(body.thinking).toEqual({ type: "enabled" });
    expect(body.reasoning_effort).toBe("high");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body).not.toHaveProperty("temperature");
    expect(body.messages[0].content).toContain("json");
    expect(body.messages[0].content).toContain("ai_case_authenticity");
    expect(body.messages[1].content).not.toContain(sub.candidate.name);
  });

  it("分数写成字符串、标记超出范围时自动修正", async () => {
    const out = makeScoreOutput(Array(11).fill(3)) as unknown as Record<string, unknown>;
    out.dimensions = (out.dimensions as { score: number }[]).map((d) => ({ ...d, score: String(d.score) }));
    out.flags = ["generic_answers", "unknown_flag"];
    const { fn } = fakeFetch(200, chat(JSON.stringify(out)));
    const r = await new DeepSeekScorer(opts, fn).score(req);
    expect(r.output.dimensions[0]!.score).toBe(3);
    expect(r.output.flags).toEqual(["generic_answers"]);
  });

  it("空内容、截断、审核拦截、密钥与余额错误都抛出评分错误", async () => {
    const run = (status: number, body: string) => new DeepSeekScorer(opts, fakeFetch(status, body).fn).score(req);
    await expect(run(200, chat("  "))).rejects.toThrow("空内容");
    await expect(run(200, chat("{}", "length"))).rejects.toThrow("截断");
    await expect(run(200, chat("{}", "content_filter"))).rejects.toThrow("审核");
    await expect(run(200, chat("{\"dimensions\":[]}"))).rejects.toThrow(ScoringError);
    await expect(run(401, JSON.stringify({ error: { message: "bad key" } }))).rejects.toThrow("密钥");
    await expect(run(402, JSON.stringify({ error: { message: "Insufficient Balance" } }))).rejects.toThrow("余额");
    await expect(run(502, "<html>bad gateway</html>")).rejects.toThrow(ScoringError);
  });
});

describe("评分配置", () => {
  const base = {
    DATABASE_URL: "postgres://x",
    SESSION_SECRET: "s".repeat(32),
    CONTACT_ENC_KEY: Buffer.alloc(32).toString("base64"),
    ADMIN_PASSWORD: "pw",
  };

  it("默认使用 DeepSeek V4 Pro，缺少密钥时拒绝启动", () => {
    expect(() => loadConfig(base)).toThrow("DEEPSEEK_API_KEY");
    const cfg = loadConfig({ ...base, DEEPSEEK_API_KEY: "k" });
    expect(cfg.SCORER).toBe("deepseek");
    expect(cfg.DEEPSEEK_MODEL).toBe("deepseek-v4-pro");
    expect(cfg.DEEPSEEK_EFFORT).toBe("high");
    expect(loadConfig({ ...base, SCORER: "mock" }).SCORER).toBe("mock");
  });
});
