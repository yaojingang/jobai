import { describe, expect, it } from "vitest";
import { invokeProviderCompletion, isValidApiBaseUrl, maskApiKey, normalizeApiBaseUrl } from "../../src/services/ai-router.js";

describe("AI Router 工具函数与多协议调用", () => {
  it("密钥脱敏与 Base URL 校验", () => {
    expect(maskApiKey("sk-1234567890abcdef")).toBe("sk-123••••cdef");
    expect(maskApiKey("short")).toBe("sh••••");
    expect(normalizeApiBaseUrl("https://api.deepseek.com///")).toBe("https://api.deepseek.com");
    expect(isValidApiBaseUrl("https://api.openai.com/v1")).toBe(true);
    expect(isValidApiBaseUrl("http://172.16.0.10:3000/v1")).toBe(true);
    expect(isValidApiBaseUrl("file:///etc/passwd")).toBe(false);
    expect(isValidApiBaseUrl("not-a-url")).toBe(false);
    expect(isValidApiBaseUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isValidApiBaseUrl("http://metadata.google.internal/computeMetadata/v1")).toBe(false);
    expect(isValidApiBaseUrl("http://100.100.100.200/latest/meta-data")).toBe(false);
    expect(isValidApiBaseUrl("https://user:pass@api.openai.com/v1")).toBe(false);
  });

  it("OpenAI 兼容接口不支持 response_format 时自动降级重试", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: { message: "response_format is not supported" } }), { status: 400 });
      }
      return Response.json({
        model: "qwen-max",
        choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }],
      });
    }) as typeof fetch;

    const r = await invokeProviderCompletion(
      {
        provider: "openai_compat",
        base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1/",
        apiKey: "sk-qwen-test",
        model: "qwen-max",
        thinking_enabled: false,
        reasoning_effort: "high",
        timeoutMs: 10_000,
      },
      { systemPrompt: "sys", userPrompt: "hi", maxTokens: 128 },
      fakeFetch,
    );
    expect(r).toEqual({ content: "{\"ok\":true}", model: "qwen-max" });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(calls[0]!.body).toHaveProperty("response_format");
    expect(calls[1]!.body).not.toHaveProperty("response_format");
  });

  it("Anthropic 协议正确传递 x-api-key、anthropic-version 与多模态附件块", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      return Response.json({
        model: "claude-sonnet-4-5",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "{\"name\":\"林晓\"}" }],
      });
    }) as typeof fetch;

    const r = await invokeProviderCompletion(
      {
        provider: "anthropic",
        base_url: "https://api.anthropic.com",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4-5",
        thinking_enabled: false,
        reasoning_effort: "high",
        timeoutMs: 10_000,
      },
      {
        systemPrompt: "sys",
        userPrompt: "提取简历",
        maxTokens: 256,
        media: { kind: "image", mimeType: "image/png", dataB64: "AAAA" },
      },
      fakeFetch,
    );

    expect(capturedUrl).toBe("https://api.anthropic.com/v1/messages");
    expect(capturedHeaders["x-api-key"]).toBe("sk-ant-test");
    expect(capturedHeaders["anthropic-version"]).toBe("2023-06-01");
    const msgs = capturedBody.messages as { content: { type: string }[] }[];
    expect(msgs[0]!.content[0]!.type).toBe("image");
    expect(r).toEqual({ content: "{\"name\":\"林晓\"}", model: "claude-sonnet-4-5" });
  });

  it("OpenAI 兼容接口支持 image_url 多模态图片输入", async () => {
    let capturedBody: Record<string, unknown> = {};
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      return Response.json({
        model: "gpt-4o",
        choices: [{ finish_reason: "stop", message: { content: "{\"name\":\"陈明\"}" } }],
      });
    }) as typeof fetch;

    const r = await invokeProviderCompletion(
      {
        provider: "openai_compat",
        base_url: "https://api.openai.com/v1",
        apiKey: "sk-openai-test",
        model: "gpt-4o",
        thinking_enabled: false,
        reasoning_effort: "high",
        timeoutMs: 10_000,
      },
      {
        systemPrompt: "sys",
        userPrompt: "提取简历",
        maxTokens: 1024,
        hasText: false,
        media: { kind: "image", mimeType: "image/png", dataB64: "iVBORw0KGgo=" },
      },
      fakeFetch,
    );

    const msgs = capturedBody.messages as { role: string; content: unknown }[];
    const userContent = msgs[1]!.content as { type: string; image_url?: { url: string }; text?: string }[];
    expect(Array.isArray(userContent)).toBe(true);
    expect(userContent[0]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/png;base64,iVBORw0KGgo=" },
    });
    expect(userContent[1]).toEqual({ type: "text", text: "提取简历" });
    expect(r).toEqual({ content: "{\"name\":\"陈明\"}", model: "gpt-4o" });
  });

  it("DeepSeek 深度思考自动提升 max_tokens 至 32768，且有文本的 PDF 不跳过文本模型", async () => {
    let capturedBody: Record<string, unknown> = {};
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      return Response.json({
        model: "deepseek-chat",
        choices: [{ finish_reason: "stop", message: { content: "{\"name\":\"周远\"}" } }],
      });
    }) as typeof fetch;

    const r = await invokeProviderCompletion(
      {
        provider: "deepseek",
        base_url: "https://api.deepseek.com",
        apiKey: "sk-ds-test",
        model: "deepseek-chat",
        thinking_enabled: true,
        reasoning_effort: "high",
        timeoutMs: 10_000,
      },
      {
        systemPrompt: "sys",
        userPrompt: "姓名：周远 手机：13800138000",
        maxTokens: 8192,
        hasText: true,
        media: { kind: "document", mimeType: "application/pdf", dataB64: "JVBERi0x" },
      },
      fakeFetch,
    );

    expect(capturedBody.max_tokens).toBe(32768);
    expect(capturedBody.thinking).toEqual({ type: "enabled" });
    expect(capturedBody.reasoning_effort).toBe("high");
    expect(r).toEqual({ content: "{\"name\":\"周远\"}", model: "deepseek-chat" });

    // 纯图片在 DeepSeek 下直接跳过（不发起请求）
    let called = false;
    await expect(
      invokeProviderCompletion(
        {
          provider: "deepseek",
          base_url: "https://api.deepseek.com",
          apiKey: "sk-ds-test",
          model: "deepseek-chat",
          thinking_enabled: false,
          reasoning_effort: "high",
          timeoutMs: 10_000,
        },
        {
          systemPrompt: "sys",
          userPrompt: "提取图片简历",
          maxTokens: 1024,
          hasText: false,
          media: { kind: "image", mimeType: "image/jpeg", dataB64: "/9j/4AAQ" },
        },
        (async () => {
          called = true;
          return Response.json({});
        }) as typeof fetch,
      ),
    ).rejects.toThrow("不支持直接识别图片");
    expect(called).toBe(false);
  });
});
