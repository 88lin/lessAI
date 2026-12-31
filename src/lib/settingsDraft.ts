import type { AppSettings, PromptTemplate, ThinkingEffort } from "./types";

export type DraftStringKey = "baseUrl" | "apiKey" | "model" | "updateProxy";
export type DraftNumberKey =
  | "timeoutMs"
  | "temperature"
  | "maxConcurrency"
  | "unitsPerBatch";

export function applyDraftStringSetting<K extends DraftStringKey>(
  settings: AppSettings,
  key: K,
  value: string,
  demoRuntime = false
): AppSettings {
  if (demoRuntime && key === "updateProxy") {
    return settings;
  }
  return { ...settings, [key]: value };
}

export function applyDraftNumberSetting(
  settings: AppSettings,
  key: DraftNumberKey,
  value: string
): AppSettings {
  const parsed =
    key === "timeoutMs" || key === "maxConcurrency" || key === "unitsPerBatch"
      ? Number.parseInt(value, 10)
      : Number.parseFloat(value);

  if (!Number.isFinite(parsed)) {
    return settings;
  }

  if (key === "temperature") {
    return { ...settings, temperature: Math.max(0, Math.min(2, parsed)) };
  }
  if (key === "maxConcurrency") {
    return { ...settings, maxConcurrency: Math.max(1, Math.min(8, parsed)) };
  }
  return { ...settings, [key]: parsed };
}

export function applyDraftNumberBlur(
  settings: AppSettings,
  key: DraftNumberKey
): AppSettings {
  if (key === "timeoutMs") {
    const next = Number.isFinite(settings.timeoutMs)
      ? Math.max(1_000, Math.round(settings.timeoutMs))
      : 180_000;
    return next === settings.timeoutMs ? settings : { ...settings, timeoutMs: next };
  }
  if (key === "unitsPerBatch") {
    const next = Number.isFinite(settings.unitsPerBatch)
      ? Math.max(1, Math.min(100, Math.round(settings.unitsPerBatch)))
      : 1;
    return next === settings.unitsPerBatch
      ? settings
      : { ...settings, unitsPerBatch: next };
  }
  return settings;
}

export function applyDraftSegmentationPreset(
  settings: AppSettings,
  value: AppSettings["segmentationPreset"],
  locked: boolean
): AppSettings {
  if (locked) return settings;
  return { ...settings, segmentationPreset: value };
}

export function applyDraftRewriteHeadings(
  settings: AppSettings,
  value: boolean,
  locked: boolean
): AppSettings {
  if (locked) return settings;
  return { ...settings, rewriteHeadings: value };
}

export function applyDraftRewriteMode(
  settings: AppSettings,
  value: AppSettings["rewriteMode"]
): AppSettings {
  return { ...settings, rewriteMode: value };
}

export function applyDraftThinkingEffort(
  settings: AppSettings,
  value: ThinkingEffort
): AppSettings {
  return { ...settings, thinkingEffort: value };
}

export function applyDraftPromptPresetId(
  settings: AppSettings,
  value: AppSettings["promptPresetId"]
): AppSettings {
  return { ...settings, promptPresetId: value };
}

export function upsertDraftCustomPrompt(
  settings: AppSettings,
  template: PromptTemplate
): AppSettings {
  const existingIndex = settings.customPrompts.findIndex(
    (item) => item.id === template.id
  );
  const nextPrompts =
    existingIndex >= 0
      ? settings.customPrompts.map((item) =>
          item.id === template.id ? template : item
        )
      : [...settings.customPrompts, template];
  return { ...settings, customPrompts: nextPrompts };
}

export function deleteDraftCustomPrompt(
  settings: AppSettings,
  templateId: string
): AppSettings {
  const nextPrompts = settings.customPrompts.filter(
    (item) => item.id !== templateId
  );
  const nextPresetId =
    settings.promptPresetId === templateId
      ? "humanizer_zh"
      : settings.promptPresetId;
  return { ...settings, promptPresetId: nextPresetId, customPrompts: nextPrompts };
}

export function isDraftDirty(draft: AppSettings, saved: AppSettings) {
  return JSON.stringify(draft) !== JSON.stringify(saved);
}

export function providerTestFingerprint(settings: AppSettings) {
  return JSON.stringify([
    settings.baseUrl.trim(),
    settings.apiKey.trim(),
    settings.model.trim(),
    settings.updateProxy.trim(),
    settings.timeoutMs,
    settings.thinkingEffort
  ]);
}
