import { useCallback } from "react";
import type { AppSettings, DocumentSession, ProviderCheckResult } from "../../lib/types";
import { isSettingsReady, readableError } from "../../lib/helpers";
import { saveSettings, testProvider } from "../../lib/api";
import type {
  RefreshSessionState,
  ShowNotice,
  WithBusy
} from "./sessionActionShared";

export function useSettingsHandlers(options: {
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  setProviderStatus: React.Dispatch<React.SetStateAction<ProviderCheckResult | null>>;
  currentSession: DocumentSession | null;
  showNotice: ShowNotice;
  withBusy: WithBusy;
  closeSettings: () => void;
  readSegmentationPresetLockedReason: () => string | null;
  refreshSessionState: RefreshSessionState;
}) {
  const {
    settings,
    setSettings,
    setProviderStatus,
    currentSession,
    showNotice,
    withBusy,
    closeSettings,
    refreshSessionState
  } = options;

  const handleSaveSettings = useCallback(async (draft?: AppSettings) => {
    const target = draft ?? settings;
    if (
      !Number.isFinite(target.timeoutMs) ||
      target.timeoutMs < 1_000 ||
      !Number.isFinite(target.unitsPerBatch) ||
      target.unitsPerBatch < 1
    ) {
      showNotice("error", "保存失败：请检查超时（不少于 1000 毫秒）和单批处理单元数（不少于 1）。");
      return;
    }

    const shouldRefreshCurrentSession =
      !!currentSession &&
      (currentSession.segmentationPreset !== target.segmentationPreset ||
        currentSession.rewriteHeadings !== target.rewriteHeadings);

    try {
      const saved = await withBusy("save-settings", () => saveSettings(target));
      setSettings(saved);

      if (shouldRefreshCurrentSession && currentSession) {
        try {
          await refreshSessionState(currentSession.id, {
            preserveRewriteUnit: false,
            preserveSuggestion: true
          });
          showNotice("success", "配置已保存，当前文档已按新的切段策略刷新。");
        } catch (error) {
          showNotice("error", `配置已保存，但刷新当前文档失败：${readableError(error)}`);
          return;
        }
      } else {
        showNotice("success", "配置已保存，后续改写与选区处理将使用当前接口与提示词。");
      }

      if (isSettingsReady(saved)) {
        closeSettings();
      }
    } catch (error) {
      showNotice("error", `保存失败：${readableError(error)}`);
    }
  }, [
    closeSettings,
    currentSession,
    refreshSessionState,
    settings,
    setSettings,
    showNotice,
    withBusy
  ]);

  const handleTestProvider = useCallback(async (draft?: AppSettings) => {
    const target = draft ?? settings;
    try {
      const result = await withBusy("test-provider", () => testProvider(target));
      setProviderStatus(result);
      showNotice(result.ok ? "success" : "warning", result.message);
    } catch (error) {
      setProviderStatus({ ok: false, message: readableError(error) });
      showNotice("error", `连接测试失败：${readableError(error)}`);
    }
  }, [settings, setProviderStatus, showNotice, withBusy]);

  return {
    handleSaveSettings,
    handleTestProvider
  } as const;
}
