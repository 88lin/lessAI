import type { AppSettings, ThinkingEffort } from "./types";

export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: Array<{ id: string; label?: string }>;
  hint: string;
}

export const PROVIDER_PRESETS: ReadonlyArray<ProviderPreset> = [
  {
    id: "deepseek",
    label: "DeepSeek 官方（默认推荐）",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-flash",
    models: [
      { id: "deepseek-flash", label: "DeepSeek-V4.1-Flash-1214（最新）" },
      { id: "deepseek-v4-pro", label: "DeepSeek-V4-Pro（更强深度改写）" }
    ],
    hint: "国内直连稳定。注意旧的 deepseek-chat / deepseek-reasoner 已于 2026-07 官方停用，请使用 deepseek-flash 或 deepseek-v4-pro。"
  },
  {
    id: "kimi",
    label: "Kimi（月之暗面官方）",
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "kimi-k3.2-flash",
    models: [
      { id: "kimi-k3.2-flash", label: "Kimi K3.2 Flash（2026-12 最新）" },
      { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro（旗舰，需账号有权限）" },
      { id: "kimi-k3.1-pro-highspeed", label: "Kimi K3.1 Pro Highspeed" },
      { id: "kimi-k3", label: "Kimi K3" }
    ],
    hint: "K3 系列固定 temperature=1 且默认思考强度为 max；LessAI 会自动省略 temperature 并传入你选择的思考强度（默认低），大幅加快改写。"
  },
  {
    id: "qwen",
    label: "通义千问（阿里云百炼）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen4-max",
    models: [
      { id: "qwen4-max", label: "Qwen4-Max（最新旗舰）" },
      { id: "qwen3.8-max", label: "Qwen3.8-Max" },
      { id: "qwen3.7-plus", label: "Qwen3.7-Plus（均衡）" },
      { id: "qwen3.8-flash", label: "Qwen3.8-Flash（快速）" }
    ],
    hint: "支持华北2（北京）等业务空间专属域名（https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1），可直接粘贴到 Base URL。"
  },
  {
    id: "zhipu",
    label: "智谱 GLM（BigModel）",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-5.4",
    models: [
      { id: "glm-5.4", label: "GLM-5.4（2026-12 旗舰）" },
      { id: "glm-5.3", label: "GLM-5.3" },
      { id: "glm-4.7", label: "GLM-4.7" }
    ],
    hint: "GLM-5.4 / GLM-5.3 强制开启思考、不能传 disabled；选择“关闭思考”时会自动按最低思考档（low）请求。"
  },
  {
    id: "minimax",
    label: "MiniMax 官方",
    baseUrl: "https://api.minimax.cn/v1",
    defaultModel: "MiniMax-M4",
    models: [
      { id: "MiniMax-M4", label: "MiniMax-M4（最新旗舰）" },
      { id: "MiniMax-M4-Highspeed", label: "MiniMax-M4-Highspeed（高速版）" },
      { id: "MiniMax-M3.1-Flash", label: "MiniMax-M3.1-Flash" }
    ],
    hint: "MiniMax M4 系固定 temperature=1、top_p=0.95 且思考不可关闭；LessAI 会自动省略固定采样参数并传入思考强度。"
  },
  {
    id: "openai",
    label: "OpenAI 官方",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6.3-astra",
    models: [{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra（2026-12 旗舰）" }],
    hint: "需要可访问 OpenAI 的网络环境（可在下方配置网络代理）。推理系列不支持自定义 temperature，会自动省略。"
  },
  {
    id: "gemini",
    label: "Google Gemini（OpenAI 兼容端点）",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-helium",
    models: [{ id: "gemini-helium", label: "Gemini Helium（2026-12-18 最新）" }],
    hint: "使用 Google 官方 OpenAI 兼容接口，Base URL 已按 /v1beta/openai 路径正确处理；需要可访问 Google 的网络环境。"
  },
  {
    id: "openrouter",
    label: "OpenRouter 聚合（可调用 Claude / GPT / Gemini）",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-5.6",
    models: [
      { id: "anthropic/claude-sonnet-5.6", label: "Claude Sonnet 5.6" },
      { id: "anthropic/claude-opus-5.6", label: "Claude Opus 5.6" },
      { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra" },
      { id: "google/gemini-helium", label: "Gemini Helium" }
    ],
    hint: "一个 Key 调用多家海外模型；部分中转模型对 temperature / reasoning 有特定限制，LessAI 会按已知模型自动适配。"
  },
  {
    id: "siliconflow",
    label: "硅基流动 SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "",
    models: [],
    hint: "填入 API Key 后点击“拉取模型”即可获取你账号可用的最新模型列表，无需手动记模型名。"
  }
] as const;

export const THINKING_EFFORT_OPTIONS: ReadonlyArray<{
  value: ThinkingEffort;
  label: string;
  hint: string;
}> = [
  {
    value: "off",
    label: "关闭思考（不支持关闭的模型自动降为最低档）",
    hint: "响应最快；DeepSeek 非思考模式会正常应用 Temperature。"
  },
  {
    value: "low",
    label: "低强度（推荐用于改写）",
    hint: "兼顾速度与质量，避免默认 max 档思考过长导致超时。"
  },
  {
    value: "medium",
    label: "中强度（仅部分模型支持，自动就近映射）",
    hint: "支持 medium 的模型原样传入，不支持三档映射的模型自动转为 high 或 low。"
  },
  {
    value: "high",
    label: "高强度（更精细但耗时更长）",
    hint: "适合复杂长句深度改写；建议同时将超时保持在 180000ms 以上。"
  }
];

export function matchProviderPresetId(baseUrl: string): string {
  const value = baseUrl.trim().toLowerCase();
  if (!value) return "custom";

  const hostMatch = (hosts: string[]) => hosts.some((host) => value.includes(host));
  if (hostMatch(["api.deepseek.com"])) return "deepseek";
  if (hostMatch(["api.moonshot.cn", "api.moonshot.ai"])) return "kimi";
  if (hostMatch(["dashscope.aliyuncs.com", ".maas.aliyuncs.com"])) return "qwen";
  if (hostMatch(["open.bigmodel.cn", "api.z.ai"])) return "zhipu";
  if (hostMatch(["api.minimax.cn", "api.minimaxi.com", "api.minimax.io"])) return "minimax";
  if (hostMatch(["api.openai.com"])) return "openai";
  if (hostMatch(["generativelanguage.googleapis.com"])) return "gemini";
  if (hostMatch(["openrouter.ai"])) return "openrouter";
  if (hostMatch(["api.siliconflow.cn", "api.siliconflow.com"])) return "siliconflow";
  return "custom";
}

export function applyProviderPreset(
  settings: AppSettings,
  presetId: string
): AppSettings {
  const preset = PROVIDER_PRESETS.find((item) => item.id === presetId);
  if (!preset) return settings;

  return {
    ...settings,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel || settings.model,
    timeoutMs: Math.max(settings.timeoutMs, 120_000)
  };
}
