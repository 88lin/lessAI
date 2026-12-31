import {
  RETRYABLE_HTTP_STATUSES,
  buildChatRequestBody,
  chatUrl,
  computeRetryDelayMs,
  extractApiErrorMessageFromBody,
  extractChatContent,
  modelsUrl,
  normalizeThinkingEffort,
  parseStreamResponseText,
  previewTextSafe,
  sleepWithSignal
} from "./modelRequest";
import type { AppSettings } from "./types";

const MAX_HTTP_RETRIES = 2;

export function ensureSettingsReady(settings: AppSettings) {
  if (!settings.baseUrl.trim()) {
    throw new Error("Base URL 不能为空。");
  }
  if (!settings.apiKey.trim()) {
    throw new Error("API Key 不能为空。");
  }
  if (!settings.model.trim()) {
    throw new Error("模型名称不能为空。");
  }
}

export function validateSettings(settings: AppSettings): AppSettings {
  if (settings.timeoutMs < 1_000) {
    throw new Error("超时（毫秒）必须大于等于 1000。");
  }
  if (settings.maxConcurrency < 1 || settings.maxConcurrency > 8) {
    throw new Error("自动并发数必须在 1 到 8 之间。");
  }
  if (settings.unitsPerBatch < 1) {
    throw new Error("单批处理单元数必须大于等于 1。");
  }
  if (settings.temperature < 0 || settings.temperature > 2) {
    throw new Error("Temperature 必须在 0 到 2 之间。");
  }
  return {
    ...settings,
    thinkingEffort: normalizeThinkingEffort(settings.thinkingEffort)
  };
}

function createModelRequestSignal(timeoutMs: number, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let timeoutError: Error | null = null;

  const abort = (reason?: unknown) => {
    if (!controller.signal.aborted) {
      controller.abort(reason);
    }
  };
  const handleExternalAbort = () => abort(externalSignal?.reason);

  if (externalSignal?.aborted) {
    abort(externalSignal.reason);
  } else {
    externalSignal?.addEventListener("abort", handleExternalAbort, { once: true });
  }

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      if (!controller.signal.aborted) {
        timedOut = true;
        timeoutError = new Error(`模型调用超时：超过 ${timeoutMs}ms。`);
        abort(timeoutError);
        reject(timeoutError);
      }
    }, timeoutMs);
  });

  return {
    signal: controller.signal,
    timeoutPromise,
    timedOut: () => timedOut,
    timeoutError: () => timeoutError,
    cleanup: () => {
      if (timeoutId != null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      externalSignal?.removeEventListener("abort", handleExternalAbort);
    }
  };
}

async function performChatAttempt(
  settings: AppSettings,
  body: Record<string, unknown>,
  signal?: AbortSignal
) {
  const requestSignal = createModelRequestSignal(settings.timeoutMs, signal);
  try {
    const response = await Promise.race([
      fetch(chatUrl(settings.baseUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.apiKey.trim()}`
        },
        body: JSON.stringify(body),
        signal: requestSignal.signal
      }),
      requestSignal.timeoutPromise
    ]);
    const raw = await Promise.race([response.text(), requestSignal.timeoutPromise]);
    const contentType = response.headers.get("content-type") ?? "";
    return {
      ok: response.ok,
      status: response.status,
      retryAfter: response.headers.get("retry-after"),
      contentType,
      raw
    };
  } finally {
    requestSignal.cleanup();
  }
}

export async function callChatModel(
  settings: AppSettings,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
  temperatureOverride?: number
) {
  const body = buildChatRequestBody(
    {
      baseUrl: settings.baseUrl,
      model: settings.model,
      temperature:
        typeof temperatureOverride === "number"
          ? temperatureOverride
          : settings.temperature,
      thinkingEffort: settings.thinkingEffort
    },
    systemPrompt,
    userPrompt
  );

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= MAX_HTTP_RETRIES; attempt += 1) {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException("Aborted", "AbortError");
    }

    let attemptResult: Awaited<ReturnType<typeof performChatAttempt>> | null = null;
    try {
      attemptResult = await performChatAttempt(settings, body, signal);
    } catch (error) {
      if (signal?.aborted) {
        throw signal.reason ?? error;
      }
      lastError = new Error(
        error instanceof Error && error.message
          ? error.message
          : `网络请求失败：${String(error)}`
      );
    }

    if (attemptResult) {
      if (attemptResult.ok) {
        if (/text\/event-stream|ndjson/i.test(attemptResult.contentType)) {
          return parseStreamResponseText(attemptResult.raw);
        }
        let json: unknown = null;
        try {
          json = JSON.parse(attemptResult.raw);
        } catch {
          json = null;
        }
        if (json == null) {
          const preview = previewTextSafe(attemptResult.raw);
          throw new Error(
            preview
              ? `模型返回格式不受支持：${preview}`
              : "模型返回格式不受支持。"
          );
        }
        return extractChatContent(json);
      }

      const detail =
        extractApiErrorMessageFromBody(attemptResult.raw) || previewTextSafe(attemptResult.raw);
      lastError = new Error(
        `模型调用失败：HTTP ${attemptResult.status}${detail ? ` ${detail}` : ""}`
      );
      if (!RETRYABLE_HTTP_STATUSES.has(attemptResult.status)) {
        throw lastError;
      }
    }

    if (attempt < MAX_HTTP_RETRIES) {
      await sleepWithSignal(
        computeRetryDelayMs(attempt, attemptResult?.retryAfter),
        signal
      );
    }
  }

  throw lastError ?? new Error("模型调用失败。");
}

export async function listProviderModels(
  settings: AppSettings,
  signal?: AbortSignal
): Promise<string[]> {
  if (!settings.baseUrl.trim()) {
    throw new Error("Base URL 不能为空。");
  }
  if (!settings.apiKey.trim()) {
    throw new Error("API Key 不能为空。");
  }

  const timeoutMs = Math.min(Math.max(settings.timeoutMs, 10_000), 60_000);
  const requestSignal = createModelRequestSignal(timeoutMs, signal);
  let response: Response;
  let raw: string;
  try {
    response = await Promise.race([
      fetch(modelsUrl(settings.baseUrl), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${settings.apiKey.trim()}`,
          Accept: "application/json"
        },
        signal: requestSignal.signal
      }),
      requestSignal.timeoutPromise
    ]);
    raw = await Promise.race([response.text(), requestSignal.timeoutPromise]);
  } catch (error) {
    if (requestSignal.timedOut()) {
      throw requestSignal.timeoutError() ?? new Error("拉取模型列表超时。");
    }
    throw error;
  } finally {
    requestSignal.cleanup();
  }

  if (!response.ok) {
    const detail =
      extractApiErrorMessageFromBody(raw) || previewTextSafe(raw);
    throw new Error(`拉取模型失败：HTTP ${response.status}${detail ? ` ${detail}` : ""}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("拉取模型失败：接口未返回合法 JSON。");
  }

  const container =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  const list = Array.isArray(container?.data)
    ? container.data
    : Array.isArray(container?.models)
      ? container.models
      : null;
  if (!list) {
    throw new Error("拉取模型失败：响应中未找到 data 模型数组。");
  }

  const ids = new Set<string>();
  for (const item of list) {
    if (typeof item === "string" && item.trim()) {
      ids.add(item.trim());
      continue;
    }
    if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id : record.name;
      if (typeof id === "string" && id.trim()) {
        ids.add(id.trim());
      }
    }
  }

  return Array.from(ids).sort((left, right) => left.localeCompare(right));
}
