import aigcV1Prompt from "../../prompt/1.txt?raw";
import humanizerZhPrompt from "../../prompt/2.txt?raw";
import academicAigcReductionPrompt from "../../prompt/3.txt?raw";
import thesisAiReductionPrompt from "../../prompt/4.txt?raw";
// 适配自 mengxizhuo/fuckAIGC（MIT License）
import cnkiOldSchoolPrompt from "../../prompt/5.txt?raw";
import type { AppSettings, PromptPresetId } from "./types";

export interface PromptPresetDefinition {
  id: PromptPresetId;
  label: string;
  hint: string;
  content: string;
}

export const PROMPT_PRESETS: ReadonlyArray<PromptPresetDefinition> = [
  {
    id: "aigc_v1",
    label: "方案 1：论文 / 技术文档改写",
    hint: "更偏“解释性 + 写作展开”，尽量保持原意与字数接近",
    content: aigcV1Prompt
  },
  {
    id: "humanizer_zh",
    label: "方案 2：Humanizer-ZH",
    hint: "更偏“去 AI 痕迹”，减少模板化表达与空洞修饰",
    content: humanizerZhPrompt
  },
  {
    id: "academic_aigc_reduction",
    label: "方案 3：学术 AIGC 痕迹深度压降",
    hint: "更偏中文论文 AIGC 高风险模式处理，压低套话、三段式与泛化表达",
    content: academicAigcReductionPrompt
  },
  {
    id: "thesis_ai_reduction",
    label: "方案 4：学术自然优化",
    hint: "更偏学术论文人性化改写，降低机器感，同时尽量保留原有信息密度",
    content: thesisAiReductionPrompt
  },
  {
    id: "cnki_old_school",
    label: "方案 5：知网老派朴素降维（fuckAIGC 适配）",
    hint: "偏向 1985–2005 老教材/老论文朴素直白语体与双黑名单清理，已按短片段/槽位适配并保护专业术语；建议切整句或段落",
    content: cnkiOldSchoolPrompt
  }
] as const;

export function resolvePromptTemplateContent(
  settings: Pick<AppSettings, "promptPresetId" | "customPrompts">
): string {
  const custom = settings.customPrompts.find(
    (item) => item.id === settings.promptPresetId
  );
  if (custom) {
    return custom.content.trim();
  }

  const builtin =
    PROMPT_PRESETS.find((preset) => preset.id === settings.promptPresetId) ??
    PROMPT_PRESETS.find((preset) => preset.id === "humanizer_zh") ??
    PROMPT_PRESETS[0];
  return builtin ? builtin.content.trim() : "";
}

export function makePromptPreview(content: string, maxChars = 320) {
  const normalized = content.trim().replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const compact = normalized.replace(/\n{3,}/g, "\n\n");
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars)}...`;
}
