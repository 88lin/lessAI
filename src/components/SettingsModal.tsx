import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import type {
  AppSettings,
  PromptTemplate,
  ProviderCheckResult,
  ReleaseVersionSummary,
  ThinkingEffort
} from "../lib/types";
import type { NoticeTone } from "../lib/constants";
import { isSettingsReady, readableError } from "../lib/helpers";
import { isDemoRuntime } from "../lib/runtimeMode";
import { listProviderModels } from "../lib/api";
import { applyProviderPreset } from "../lib/providerPresets";
import {
  applyDraftNumberBlur,
  applyDraftNumberSetting,
  applyDraftPromptPresetId,
  applyDraftRewriteHeadings,
  applyDraftRewriteMode,
  applyDraftSegmentationPreset,
  applyDraftStringSetting,
  applyDraftThinkingEffort,
  deleteDraftCustomPrompt,
  isDraftDirty,
  providerTestFingerprint,
  upsertDraftCustomPrompt
} from "../lib/settingsDraft";
import { ActionButton } from "./ActionButton";
import type { ConfirmModalOptions } from "./ConfirmModal";
import { StatusBadge } from "./StatusBadge";
import { PromptSettingsPage } from "./settings/PromptSettingsPage";
import { ProviderSettingsPage } from "./settings/ProviderSettingsPage";
import { RewriteStrategyPage } from "./settings/RewriteStrategyPage";
import { VersionSettingsPage } from "./settings/VersionSettingsPage";

type SettingsPage = "provider" | "version" | "strategy" | "prompt";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  providerStatus: ProviderCheckResult | null;
  busyAction: string | null;
  /** 切段/标题策略是否锁定（有修改记录时不允许改变） */
  segmentationPresetLocked: boolean;
  /** 锁定原因提示，用于 UI 解释与 title */
  segmentationPresetLockedReason: string;
  onClose: () => void;
  currentVersion: string;
  releaseVersions: ReleaseVersionSummary[];
  selectedReleaseTag: string;
  selectedRelease: ReleaseVersionSummary | null;
  selectedReleaseIsCurrent: boolean;
  releaseListLoadedAt: string | null;
  switchRequiresUpdaterManifest: boolean;
  onConfirm: (options: ConfirmModalOptions) => Promise<boolean>;
  onTestProvider: (draft: AppSettings) => void;
  onSaveSettings: (draft: AppSettings) => void;
  onCheckUpdate: () => void;
  onRefreshReleaseVersions: () => void;
  onSelectReleaseTag: (tag: string) => void;
  onSwitchSelectedRelease: () => void;
}

export const SettingsModal = memo(function SettingsModal({
  open,
  settings,
  providerStatus,
  busyAction,
  segmentationPresetLocked,
  segmentationPresetLockedReason,
  onClose,
  currentVersion,
  releaseVersions,
  selectedReleaseTag,
  selectedRelease,
  selectedReleaseIsCurrent,
  releaseListLoadedAt,
  switchRequiresUpdaterManifest,
  onConfirm,
  onTestProvider,
  onSaveSettings,
  onCheckUpdate,
  onRefreshReleaseVersions,
  onSelectReleaseTag,
  onSwitchSelectedRelease
}: SettingsModalProps) {
  const [page, setPage] = useState<SettingsPage>("provider");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [testedFingerprint, setTestedFingerprint] = useState<string | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [fetchModelsBusy, setFetchModelsBusy] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState<string | null>(null);
  const autoLoadedVersionListRef = useRef(false);
  const closeConfirmingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const demoRuntime = isDemoRuntime();
  const versionSettingsEnabled = !demoRuntime;

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(settings);
      setPage("provider");
      setTestedFingerprint(null);
      setFetchModelsError(null);
      setAvailableModels([]);
    }
    wasOpenRef.current = open;
  }, [open, settings]);

  const dirty = useMemo(() => isDraftDirty(draft, settings), [draft, settings]);

  const handleRequestClose = useCallback(async () => {
    if (!dirty) {
      onClose();
      return;
    }
    if (closeConfirmingRef.current) return;
    closeConfirmingRef.current = true;
    try {
      const discard = await onConfirm({
        title: "关闭前放弃未保存的修改？",
        message:
          "当前设置中有尚未保存的修改。直接关闭不会保存这些修改，后台改写也不会使用它们。\n\n如需保留，请先点击“取消”返回设置并点击底部“保存配置”。",
        okLabel: "放弃修改并关闭",
        cancelLabel: "继续编辑",
        variant: "danger"
      });
      if (discard) {
        setDraft(settings);
        onClose();
      }
    } finally {
      closeConfirmingRef.current = false;
    }
  }, [dirty, onClose, onConfirm, settings]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      if (event.key === "Escape") {
        if (document.querySelectorAll('[role="dialog"]').length > 1) {
          return;
        }
        event.stopPropagation();
        void handleRequestClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, handleRequestClose]);

  useEffect(() => {
    if (!open) {
      autoLoadedVersionListRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (
      !open ||
      page !== "version" ||
      releaseListLoadedAt ||
      busyAction ||
      autoLoadedVersionListRef.current
    ) {
      return;
    }
    autoLoadedVersionListRef.current = true;
    onRefreshReleaseVersions();
  }, [busyAction, onRefreshReleaseVersions, open, page, releaseListLoadedAt]);

  useEffect(() => {
    if (versionSettingsEnabled) return;
    if (page === "version") {
      setPage("provider");
    }
  }, [page, versionSettingsEnabled]);

  const effectiveProviderStatus = useMemo(() => {
    if (!testedFingerprint) return null;
    return testedFingerprint === providerTestFingerprint(draft) ? providerStatus : null;
  }, [draft, providerStatus, testedFingerprint]);

  const providerTone: NoticeTone =
    effectiveProviderStatus == null
      ? "info"
      : effectiveProviderStatus.ok
        ? "success"
        : "warning";

  const settingsReady = useMemo(() => isSettingsReady(draft), [draft]);

  const handleTestDraft = useCallback(() => {
    setTestedFingerprint(providerTestFingerprint(draft));
    onTestProvider(draft);
  }, [draft, onTestProvider]);

  const handleFetchModels = useCallback(async () => {
    if (fetchModelsBusy) return;
    setFetchModelsBusy(true);
    setFetchModelsError(null);
    try {
      const models = await listProviderModels(draft);
      setAvailableModels(models);
      if (models.length === 0) {
        setFetchModelsError("接口返回了空的模型列表，请检查 Base URL 或账号权限。");
      }
    } catch (error) {
      setAvailableModels([]);
      setFetchModelsError(readableError(error));
    } finally {
      setFetchModelsBusy(false);
    }
  }, [draft, fetchModelsBusy]);

  const handleUpdateStringSetting = useCallback(
    (key: "baseUrl" | "apiKey" | "model" | "updateProxy", value: string) => {
      if (key === "baseUrl") {
        setAvailableModels([]);
        setFetchModelsError(null);
      }
      setDraft((current) =>
        applyDraftStringSetting(current, key, value, demoRuntime)
      );
    },
    [demoRuntime]
  );

  const handleUpdateNumberSetting = useCallback(
    (
      key: "timeoutMs" | "temperature" | "maxConcurrency" | "unitsPerBatch",
      value: string
    ) => {
      setDraft((current) => applyDraftNumberSetting(current, key, value));
    },
    []
  );

  const handleBlurNumberSetting = useCallback(
    (key: "timeoutMs" | "temperature" | "maxConcurrency" | "unitsPerBatch") => {
      setDraft((current) => applyDraftNumberBlur(current, key));
    },
    []
  );

  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      data-window-drag-exclude="true"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          void handleRequestClose();
        }
      }}
    >
      <div className="modal-card">
        <header className="modal-header">
          <div className="modal-header-title">
            <h2>设置</h2>
            <p className="modal-subtitle">
              连接、版本、改写策略、提示词都在这里统一管理
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={() => void handleRequestClose()}
            aria-label="关闭设置"
            title="关闭"
          >
            <X />
          </button>
        </header>

        <div className="modal-body">
          <nav className="settings-nav" aria-label="设置分类">
            <button
              type="button"
              className={`settings-nav-item ${page === "provider" ? "is-active" : ""}`}
              onClick={() => setPage("provider")}
            >
              <strong>模型与接口</strong>
              <span>Base URL / Key / Model</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${page === "version" ? "is-active" : ""}`}
              onClick={() => setPage("version")}
              disabled={!versionSettingsEnabled}
              title={
                versionSettingsEnabled
                  ? "检查更新 / 版本切换"
                  : "网页版不支持应用内更新与版本切换"
              }
            >
              <strong>版本管理</strong>
              <span>
                {versionSettingsEnabled
                  ? "检查更新 / 版本切换"
                  : "网页版不可用（仅桌面版）"}
              </span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${page === "strategy" ? "is-active" : ""}`}
              onClick={() => setPage("strategy")}
            >
              <strong>改写策略</strong>
              <span>切段 / 默认执行模式</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${page === "prompt" ? "is-active" : ""}`}
              onClick={() => setPage("prompt")}
            >
              <strong>提示词</strong>
              <span>内置 + 自定义模板</span>
            </button>
          </nav>

          <section className="settings-content" aria-label="设置内容">
            {page === "provider" ? (
              <ProviderSettingsPage
                settings={draft}
                demoRuntime={demoRuntime}
                providerStatus={effectiveProviderStatus}
                providerTone={providerTone}
                testProviderBusy={busyAction === "test-provider"}
                testProviderDisabled={
                  Boolean(busyAction) && busyAction !== "test-provider"
                }
                availableModels={availableModels}
                fetchModelsBusy={fetchModelsBusy}
                fetchModelsError={fetchModelsError}
                onTestProvider={handleTestDraft}
                onFetchModels={() => void handleFetchModels()}
                onApplyProviderPreset={(presetId) => {
                  setAvailableModels([]);
                  setFetchModelsError(null);
                  setDraft((current) => applyProviderPreset(current, presetId));
                }}
                onUpdateThinkingEffort={(value: ThinkingEffort) =>
                  setDraft((current) => applyDraftThinkingEffort(current, value))
                }
                onUpdateStringSetting={handleUpdateStringSetting}
                onUpdateNumberSetting={handleUpdateNumberSetting}
                onBlurNumberSetting={handleBlurNumberSetting}
              />
            ) : null}

            {page === "version" ? (
              <VersionSettingsPage
                currentVersion={currentVersion}
                releaseVersions={releaseVersions}
                selectedReleaseTag={selectedReleaseTag}
                selectedRelease={selectedRelease}
                selectedReleaseIsCurrent={selectedReleaseIsCurrent}
                releaseListLoadedAt={releaseListLoadedAt}
                switchRequiresUpdaterManifest={switchRequiresUpdaterManifest}
                checkUpdateBusy={busyAction === "check-update"}
                checkUpdateDisabled={
                  Boolean(busyAction) && busyAction !== "check-update"
                }
                switchReleaseBusy={busyAction === "switch-release-version"}
                switchReleaseDisabled={
                  Boolean(busyAction) && busyAction !== "switch-release-version"
                }
                onCheckUpdate={onCheckUpdate}
                onSelectReleaseTag={onSelectReleaseTag}
                onSwitchSelectedRelease={onSwitchSelectedRelease}
              />
            ) : null}

            {page === "strategy" ? (
              <RewriteStrategyPage
                settings={draft}
                settingsReady={settingsReady}
                segmentationPresetLocked={segmentationPresetLocked}
                segmentationPresetLockedReason={segmentationPresetLockedReason}
                onUpdateSegmentationPreset={(value) =>
                  setDraft((current) =>
                    applyDraftSegmentationPreset(current, value, segmentationPresetLocked)
                  )
                }
                onUpdateRewriteHeadings={(value) =>
                  setDraft((current) =>
                    applyDraftRewriteHeadings(current, value, segmentationPresetLocked)
                  )
                }
                onUpdateRewriteMode={(value) =>
                  setDraft((current) => applyDraftRewriteMode(current, value))
                }
                onUpdateNumberSetting={handleUpdateNumberSetting}
                onBlurNumberSetting={handleBlurNumberSetting}
              />
            ) : null}

            {page === "prompt" ? (
              <PromptSettingsPage
                settings={draft}
                onUpdatePromptPresetId={(value) =>
                  setDraft((current) => applyDraftPromptPresetId(current, value))
                }
                onUpsertCustomPrompt={(value: PromptTemplate) =>
                  setDraft((current) => upsertDraftCustomPrompt(current, value))
                }
                onDeleteCustomPrompt={(templateId) =>
                  setDraft((current) => deleteDraftCustomPrompt(current, templateId))
                }
                onConfirm={onConfirm}
              />
            ) : null}
          </section>
        </div>

        <footer className="modal-footer">
          <div className="modal-footer-left">
            <StatusBadge tone={settingsReady ? "success" : "warning"}>
              {settingsReady
                ? dirty
                  ? "有未保存的修改"
                  : "设置已保存"
                : "需要配置 Base URL / Key / Model"}
            </StatusBadge>
          </div>

          <div className="modal-footer-actions">
            <ActionButton
              icon={Check}
              label="保存配置"
              busy={busyAction === "save-settings"}
              disabled={Boolean(busyAction) && busyAction !== "save-settings"}
              onClick={() => onSaveSettings(draft)}
              variant="primary"
            />
          </div>
        </footer>
      </div>
    </div>
  );
});
