import { memo, useMemo, useState } from "react";
import { Eye, EyeOff, Orbit, RefreshCw } from "lucide-react";
import type { AppSettings, ProviderCheckResult, ThinkingEffort } from "../../lib/types";
import type { NoticeTone } from "../../lib/constants";
import {
  PROVIDER_PRESETS,
  THINKING_EFFORT_OPTIONS,
  matchProviderPresetId
} from "../../lib/providerPresets";
import { isTemperatureSentForSettings } from "../../lib/modelRequest";
import { ActionButton } from "../ActionButton";
import { StatusBadge } from "../StatusBadge";
import { DraftNumberInput } from "./DraftNumberInput";

interface ProviderSettingsPageProps {
  settings: AppSettings;
  demoRuntime: boolean;
  providerStatus: ProviderCheckResult | null;
  providerTone: NoticeTone;
  testProviderBusy: boolean;
  testProviderDisabled: boolean;
  availableModels: string[];
  fetchModelsBusy: boolean;
  fetchModelsError: string | null;
  onTestProvider: () => void;
  onFetchModels: () => void;
  onApplyProviderPreset: (presetId: string) => void;
  onUpdateThinkingEffort: (value: ThinkingEffort) => void;
  onUpdateStringSetting: <K extends "baseUrl" | "apiKey" | "model" | "updateProxy">(
    key: K,
    value: string
  ) => void;
  onUpdateNumberSetting: (
    key: "timeoutMs" | "temperature" | "maxConcurrency" | "unitsPerBatch",
    value: string
  ) => void;
  onBlurNumberSetting: (
    key: "timeoutMs" | "temperature" | "maxConcurrency" | "unitsPerBatch"
  ) => void;
}

export const ProviderSettingsPage = memo(function ProviderSettingsPage({
  settings,
  demoRuntime,
  providerStatus,
  providerTone,
  testProviderBusy,
  testProviderDisabled,
  availableModels,
  fetchModelsBusy,
  fetchModelsError,
  onTestProvider,
  onFetchModels,
  onApplyProviderPreset,
  onUpdateThinkingEffort,
  onUpdateStringSetting,
  onUpdateNumberSetting,
  onBlurNumberSetting
}: ProviderSettingsPageProps) {
  const [showApiKey, setShowApiKey] = useState(false);
  const presetId = matchProviderPresetId(settings.baseUrl);
  const activePreset = PROVIDER_PRESETS.find((item) => item.id === presetId) ?? null;
  const thinkingOption =
    THINKING_EFFORT_OPTIONS.find((item) => item.value === settings.thinkingEffort) ??
    THINKING_EFFORT_OPTIONS[1];
  const temperatureSent = isTemperatureSentForSettings(settings);

  const modelOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const model of activePreset?.models ?? []) {
      map.set(model.id, model.label ?? model.id);
    }
    for (const id of availableModels) {
      if (!map.has(id)) map.set(id, id);
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [activePreset, availableModels]);

  return (
    <div className="settings-page">
      <div className="settings-page-head">
        <h3>模型与接口</h3>
        <StatusBadge tone={providerTone}>
          {providerStatus ? (providerStatus.ok ? "连接正常" : "待修正") : "未测试"}
        </StatusBadge>
      </div>

      <div className="field-block">
        <label className="field">
          <span>服务商预设（一键填入官方接口与最新模型）</span>
          <select
            value={presetId}
            onChange={(event) => onApplyProviderPreset(event.target.value)}
          >
            <option value="custom">自定义接口（手动填写 Base URL）</option>
            {PROVIDER_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </label>
        <span className="workspace-hint">
          {activePreset
            ? activePreset.hint
            : "支持任意 OpenAI 兼容接口。切换服务商预设后，建议先“测试连接”再保存配置。"}
        </span>
      </div>

      <div className="field-grid">
        <label className="field">
          <span>Base URL</span>
          <input
            value={settings.baseUrl}
            onChange={(event) => onUpdateStringSetting("baseUrl", event.target.value)}
            placeholder="https://api.deepseek.com/v1"
          />
        </label>
        <div className="field">
          <span>API Key</span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type={showApiKey ? "text" : "password"}
              value={settings.apiKey}
              onChange={(event) => onUpdateStringSetting("apiKey", event.target.value)}
              placeholder="sk-..."
              autoComplete="off"
              style={{ flex: 1, minWidth: 0 }}
            />
            <button
              type="button"
              className="switch-chip"
              style={{ width: "auto", flexShrink: 0, padding: "8px 10px" }}
              onClick={() => setShowApiKey((current) => !current)}
              aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
              title={showApiKey ? "隐藏 API Key" : "显示 API Key"}
            >
              {showApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>
      </div>
      <span className="workspace-hint">
        Base URL 支持填域名根地址、以 /v1、/v4、/v1beta/openai 等版本路径结尾的地址，或直接填完整的 .../chat/completions 地址，会自动识别。
      </span>

      <div className="field-block">
        <div className="field-line">
          <span>Model</span>
          <strong>{settings.model || "未填写"}</strong>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input
            list="lessai-model-suggestions"
            value={settings.model}
            onChange={(event) => onUpdateStringSetting("model", event.target.value)}
            placeholder={activePreset?.defaultModel || "输入模型名称，或点击右侧拉取模型"}
            style={{ flex: 1, minWidth: 0 }}
          />
          <datalist id="lessai-model-suggestions">
            {modelOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </datalist>
          <ActionButton
            icon={RefreshCw}
            label={fetchModelsBusy ? "拉取中" : "拉取模型"}
            busy={fetchModelsBusy}
            disabled={fetchModelsBusy || !settings.baseUrl.trim() || !settings.apiKey.trim()}
            onClick={onFetchModels}
            variant="secondary"
          />
        </div>

        {modelOptions.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {modelOptions.slice(0, 24).map((option) => (
              <button
                key={option.id}
                type="button"
                className={`switch-chip ${settings.model === option.id ? "is-active" : ""}`}
                style={{ width: "auto", padding: "6px 10px", fontSize: "0.78rem" }}
                title={option.label}
                onClick={() => onUpdateStringSetting("model", option.id)}
              >
                {option.id}
              </button>
            ))}
          </div>
        ) : null}

        {availableModels.length > 0 ? (
          <span className="workspace-hint">
            已拉取 {availableModels.length} 个可用模型，可在上方输入框下拉选择或直接点击上方模型标签（显示前 24 个，其余输入关键字即可匹配）。
          </span>
        ) : (
          <span className="workspace-hint">
            可以直接手输模型名，也可以点击“拉取模型”从接口自动获取你账号可用的最新模型列表。
          </span>
        )}
        {fetchModelsError ? (
          <div className="empty-inline">
            <span>{fetchModelsError}</span>
          </div>
        ) : null}
      </div>

      <div className="field-grid">
        <label className="field">
          <span>思考强度（推理力度）</span>
          <select
            value={settings.thinkingEffort}
            onChange={(event) =>
              onUpdateThinkingEffort(event.target.value as ThinkingEffort)
            }
          >
            {THINKING_EFFORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>超时（毫秒）</span>
          <DraftNumberInput
            min={1000}
            step={1000}
            value={settings.timeoutMs}
            onChange={(event) => onUpdateNumberSetting("timeoutMs", event.target.value)}
            onBlur={() => onBlurNumberSetting("timeoutMs")}
          />
        </div>
      </div>
      <span className="workspace-hint">
        {thinkingOption.hint} 思考模型响应较慢，超时建议保持在 180000ms（3 分钟）以上；过短会导致思考未完成就被中断。
      </span>

      <div className="settings-page-actions">
        <ActionButton
          icon={Orbit}
          label="测试连接"
          busy={testProviderBusy}
          disabled={testProviderDisabled}
          onClick={onTestProvider}
          variant="secondary"
        />
        <span className="workspace-hint">直接测试上方当前填写的内容（未保存也可测试）。</span>
      </div>

      <div className="field-block">
        <div className="field-line">
          <span>Temperature</span>
          <strong>{settings.temperature.toFixed(1)}</strong>
        </div>
        <input
          type="range"
          min={0}
          max={2}
          step={0.1}
          value={settings.temperature}
          disabled={!temperatureSent}
          onChange={(event) => onUpdateNumberSetting("temperature", event.target.value)}
        />
        <span className="workspace-hint">
          {temperatureSent
            ? "仅在当前模型与思考模式下生效（例如 DeepSeek 关闭思考时生效）。"
            : "当前模型（或当前思考模式下）固定/不支持自定义温度，请求时会自动省略该参数；切换“思考强度”为关闭后部分模型可恢复设置温度。"}
        </span>
      </div>

      <div className="field-block">
        <div className="field-line">
          <span>网络代理</span>
          <strong>{demoRuntime ? "网页托管" : "网络"}</strong>
        </div>
        <label className="field">
          <span>代理地址（可选）</span>
          <input
            value={settings.updateProxy}
            onChange={(event) => onUpdateStringSetting("updateProxy", event.target.value)}
            placeholder="http://127.0.0.1:7890"
            disabled={demoRuntime}
            title={demoRuntime ? "网页版请求由浏览器/系统代理决定，此项仅桌面版生效。" : ""}
          />
        </label>
        <span className="workspace-hint">
          {demoRuntime
            ? "网页版请求由浏览器/系统代理配置决定，此项仅桌面版生效。"
            : "留空则使用系统代理/直连；用于 AI 模型请求、拉取模型列表与应用更新相关网络请求。"}
        </span>
      </div>

      {providerStatus ? (
        <div className="empty-inline">
          <span>{providerStatus.message}</span>
        </div>
      ) : null}
    </div>
  );
});
