import type { AppSettings, ThinkingEffort } from "./types";

export interface ModelRequestConfig {
  baseUrl: string;
  model: string;
  temperature: number;
  thinkingEffort?: ThinkingEffort | string | null;
}

function stripTrailingSlashes(value: string) {
  return value.trim().replace(/\/+$/g, "");
}

function hasVersionedPathSuffix(url: string) {
  return /\/v\d+(?:\.\d+)?[a-z0-9]*(?:\/[a-z0-9._-]+)*$/i.test(url);
}

function apiBaseWithVersion(baseUrl: string) {
  const normalized = stripTrailingSlashes(baseUrl);
  if (normalized.endsWith("/chat/completions")) {
    return normalized.slice(0, -"/chat/completions".length);
  }
  if (normalized.endsWith("/models")) {
    return normalized.slice(0, -"/models".length);
  }
  if (hasVersionedPathSuffix(normalized)) {
    return normalized;
  }
  return `${normalized}/v1`;
}

export function chatUrl(baseUrl: string) {
  return `${apiBaseWithVersion(baseUrl)}/chat/completions`;
}

export function modelsUrl(baseUrl: string) {
  return `${apiBaseWithVersion(baseUrl)}/models`;
}

export function normalizeThinkingEffort(value: unknown): ThinkingEffort {
  if (value === "off" || value === "low" || value === "medium" || value === "high") {
    return value;
  }
  return "low";
}

function bareModelName(model: string) {
  const trimmed = model.trim().toLowerCase();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

function isDashScopeHost(baseUrl: string) {
  return /dashscope\.aliyuncs\.com|\.maas\.aliyuncs\.com/i.test(baseUrl);
}

function isOpenRouterHost(baseUrl: string) {
  return /openrouter\.ai/i.test(baseUrl);
}

function clampTemperature(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function previewTextSafe(value: string, maxChars = 200) {
  return Array.from(value.trim()).slice(0, maxChars).join("");
}

export function buildChatRequestBody(
  config: ModelRequestConfig,
  systemPrompt: string,
  userPrompt: string,
  temperatureOverride?: number
): Record<string, unknown> {
  const baseUrl = config.baseUrl.trim();
  const model = config.model.trim();
  const bare = bareModelName(model);
  const effort = normalizeThinkingEffort(config.thinkingEffort);
  const requestedTemp =
    typeof temperatureOverride === "number" ? temperatureOverride : config.temperature;

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ]
  };

  const dashScope = isDashScopeHost(baseUrl);
  const openRouter = isOpenRouterHost(baseUrl);

  if (bare.startsWith("minimax-")) {
    if (bare.startsWith("minimax-m4") || bare.startsWith("minimax-m3.1")) {
      body.thinking = { type: "adaptive" };
      body.reasoning_effort = effort === "off" ? "low" : effort;
      return body;
    }
    if (bare.startsWith("minimax-m3")) {
      body.thinking = { type: effort === "off" ? "disabled" : "adaptive" };
      return body;
    }
    body.temperature = clampTemperature(requestedTemp, 0, 1);
    return body;
  }

  if (bare.startsWith("kimi-k3")) {
    if (dashScope) {
      return body;
    }
    if (bare.startsWith("kimi-k3.2")) {
      body.reasoning_effort = effort === "off" ? "low" : effort;
    } else {
      const mapped =
        effort === "off" || effort === "low"
          ? "low"
          : "high";
      body.reasoning_effort = mapped;
    }
    return body;
  }

  if (bare.startsWith("kimi-")) {
    body.temperature = clampTemperature(requestedTemp, 0, 2);
    return body;
  }

  if (bare.startsWith("deepseek-flash") || bare.startsWith("deepseek-v4")) {
    if (effort === "off") {
      if (dashScope) {
        body.enable_thinking = false;
      } else {
        body.thinking = { type: "disabled" };
      }
      body.temperature = clampTemperature(requestedTemp, 0, 1.99);
      return body;
    }
    if (dashScope) {
      body.enable_thinking = true;
    } else {
      body.thinking = { type: "enabled" };
    }
    body.reasoning_effort = effort === "low" ? "low" : "high";
    return body;
  }

  if (bare.startsWith("deepseek")) {
    if (bare.includes("reasoner") || bare.includes("thinking")) {
      return body;
    }
    body.temperature = clampTemperature(requestedTemp, 0, 1.99);
    return body;
  }

  if (bare.startsWith("qwen")) {
    if (!bare.includes("instruct")) {
      body.enable_thinking = effort !== "off";
    }
    if (bare.startsWith("qwen4-") && effort !== "off") {
      body.reasoning_effort = effort;
    }
    body.temperature = clampTemperature(requestedTemp, 0, 1.99);
    return body;
  }

  if (bare.startsWith("glm-")) {
    if (bare.startsWith("glm-5.4") || bare.startsWith("glm-5.3")) {
      body.thinking = { type: "enabled" };
      body.reasoning_effort =
        effort === "off" || effort === "low"
          ? "low"
          : "high";
    } else {
      body.thinking = { type: effort === "off" ? "disabled" : "enabled" };
    }
    body.temperature = clampTemperature(requestedTemp, 0.05, 1.0);
    return body;
  }

  if (/^(gpt-5|gpt-6|o1|o3|o4)([-.]|$)/.test(bare)) {
    if (bare.startsWith("gpt-5") || bare.startsWith("gpt-6")) {
      body.reasoning_effort = effort === "off" ? "low" : effort;
    }
    return body;
  }

  if (bare.startsWith("claude-")) {
    if (openRouter) {
      body.reasoning_effort = effort === "off" ? "low" : effort;
    }
    return body;
  }

  if (bare.startsWith("gemini-")) {
    body.temperature = clampTemperature(requestedTemp, 0, 2);
    if (openRouter) {
      body.reasoning_effort = effort === "off" ? "low" : effort;
    }
    return body;
  }

  body.temperature = clampTemperature(requestedTemp, 0, 2);
  return body;
}

export function isTemperatureSentForSettings(
  settings: Pick<AppSettings, "baseUrl" | "model" | "temperature" | "thinkingEffort">
) {
  const body = buildChatRequestBody(settings, "probe", "probe");
  return Object.prototype.hasOwnProperty.call(body, "temperature");
}

function tryParseJsonObject(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export function extractJsonObjectString(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (tryParseJsonObject(trimmed)) {
    return trimmed;
  }

  const withoutFences = trimmed
    .replace(/^```(?:json|JSON)?\s*/, "")
    .replace(/\s*```$/, "")
    .trim();
  if (withoutFences !== trimmed && tryParseJsonObject(withoutFences)) {
    return withoutFences;
  }

  const len = trimmed.length;
  for (let start = 0; start < len; start += 1) {
    if (trimmed[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = start; index < len; index += 1) {
      const ch = trimmed[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const slice = trimmed.slice(start, index + 1);
          if (tryParseJsonObject(slice)) {
            return slice;
          }
          break;
        }
      }
    }
  }

  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractMessageText(content: unknown): string | null {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") return item;
        if (isRecord(item) && typeof item.text === "string") return item.text;
        return "";
      })
      .join("");
  }
  return null;
}

export function extractChatContent(payload: unknown): string {
  if (!isRecord(payload)) {
    throw new Error("模型返回格式不受支持。");
  }

  if (isRecord(payload.base_resp)) {
    const statusCode = payload.base_resp.status_code;
    if (typeof statusCode === "number" && statusCode !== 0) {
      const statusMsg = payload.base_resp.status_msg;
      throw new Error(
        `模型接口返回错误（base_resp ${statusCode}）：${
          typeof statusMsg === "string" && statusMsg.trim() ? statusMsg.trim() : "未知错误"
        }`
      );
    }
  }

  if (isRecord(payload.error)) {
    const message = payload.error.message;
    if (typeof message === "string" && message.trim()) {
      throw new Error(message.trim());
    }
  }

  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0 || !isRecord(choices[0])) {
    throw new Error("模型没有返回可用结果。");
  }

  const choice = choices[0];
  const finishReason = typeof choice.finish_reason === "string" ? choice.finish_reason : "";
  if (finishReason === "content_filter") {
    throw new Error("模型触发了内容安全过滤（content_filter），本段未返回结果。");
  }

  const message = isRecord(choice.message) ? choice.message : null;
  const rawText = extractMessageText(message?.content ?? choice.text);
  const text = rawText == null ? "" : rawText.trim();

  if (text) {
    return text;
  }

  const reasoning =
    message && typeof message.reasoning_content === "string" ? message.reasoning_content.trim() : "";
  if (reasoning) {
    throw new Error(
      "模型只返回了思考过程、未返回最终正文（思考内容可能耗尽了输出额度）。请将“思考强度”调低（如“低”）后重试。"
    );
  }
  if (finishReason === "length") {
    throw new Error(
      "模型输出达到最大 Token 长度被截断（finish_reason=length）。建议减小“单批处理单元数”或降低“思考强度”。"
    );
  }

  throw new Error("模型返回内容为空。");
}

export function extractApiErrorMessageFromBody(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!isRecord(parsed)) return null;
    if (isRecord(parsed.error) && typeof parsed.error.message === "string") {
      return parsed.error.message.trim() || null;
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }
    for (const key of ["message", "msg", "detail"]) {
      const value = parsed[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    if (isRecord(parsed.base_resp)) {
      const code = parsed.base_resp.status_code;
      const msg = parsed.base_resp.status_msg;
      if (typeof code === "number" && code !== 0 && typeof msg === "string" && msg.trim()) {
        return msg.trim();
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function parseRetryAfterMs(headerValue: string | null | undefined, nowMs = Date.now()) {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.min(30_000, Math.max(0, Math.ceil(Number(trimmed) * 1000)));
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return Math.min(30_000, Math.max(0, parsed - nowMs));
  }
  return null;
}

export function computeRetryDelayMs(
  attemptIndex: number,
  retryAfterHeader?: string | null,
  nowMs = Date.now(),
  jitterRatio = 0.2
) {
  const retryAfter = parseRetryAfterMs(retryAfterHeader, nowMs);
  const base = retryAfter ?? Math.min(15_000, 1000 * Math.pow(2, attemptIndex));
  const jitter = Math.round(base * jitterRatio * Math.random());
  return base + jitter;
}

export function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extractDeltaText(value: unknown): string {
  if (!isRecord(value)) return "";
  const choices = value.choices;
  if (!Array.isArray(choices) || choices.length === 0 || !isRecord(choices[0])) {
    return "";
  }
  const choice = choices[0];
  if (isRecord(choice.delta)) {
    return extractMessageText(choice.delta.content ?? choice.delta.text) ?? "";
  }
  if (isRecord(choice.message)) {
    return extractMessageText(choice.message.content) ?? "";
  }
  return extractMessageText(choice.text) ?? "";
}

export function parseStreamResponseText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("模型流式响应为空。");
  }

  let merged = "";
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("data:")) {
      const payload = line.slice("data:".length).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed: unknown = JSON.parse(payload);
        if (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === "string") {
          throw new Error(parsed.error.message);
        }
        merged += extractDeltaText(parsed);
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new Error(`流式响应包含非 JSON 数据：${payload.slice(0, 120)}`);
        }
        throw error;
      }
    } else if (line.startsWith("{")) {
      const parsed: unknown = JSON.parse(line);
      merged += extractDeltaText(parsed);
    }
  }

  const result = merged.trim();
  if (!result) {
    throw new Error("模型流式响应未包含正文内容。");
  }
  return result;
}

export const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([
  408, 409, 425, 429, 500, 502, 503, 504
]);

export const MAX_CONSECUTIVE_BATCH_FAILURES = 5;

export function isFatalModelError(message: string) {
  return (
    /HTTP (401|403|404)\b/.test(message) ||
    /status 401\b|status 403\b/i.test(message) ||
    /invalid[_\s-]*api[_\s-]*key|authentication failed|unauthorized/i.test(message) ||
    /insufficient[_\s-]*balance|余额不足/i.test(message)
  );
}
