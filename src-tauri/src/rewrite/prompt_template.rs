use crate::models::AppSettings;

const PROMPT_AIGC_V1: &str = include_str!("../../../prompt/1.txt");
const PROMPT_HUMANIZER_ZH: &str = include_str!("../../../prompt/2.txt");
const PROMPT_ACADEMIC_AIGC_REDUCTION: &str = include_str!("../../../prompt/3.txt");
const PROMPT_THESIS_AI_REDUCTION: &str = include_str!("../../../prompt/4.txt");
const PROMPT_CNKI_OLD_SCHOOL: &str = include_str!("../../../prompt/5.txt");

fn builtin_prompt_content(id: &str) -> Option<&'static str> {
    match id {
        "aigc_v1" => Some(PROMPT_AIGC_V1),
        "humanizer_zh" => Some(PROMPT_HUMANIZER_ZH),
        "academic_aigc_reduction" => Some(PROMPT_ACADEMIC_AIGC_REDUCTION),
        "thesis_ai_reduction" => Some(PROMPT_THESIS_AI_REDUCTION),
        "cnki_old_school" => Some(PROMPT_CNKI_OLD_SCHOOL),
        _ => None,
    }
}

pub(crate) fn resolve_prompt_template(settings: &AppSettings) -> String {
    if let Some(custom) = settings
        .custom_prompts
        .iter()
        .find(|item| item.id == settings.prompt_preset_id)
    {
        return custom.content.trim().to_string();
    }

    let content = builtin_prompt_content(&settings.prompt_preset_id)
        .or_else(|| builtin_prompt_content("humanizer_zh"))
        .unwrap_or(PROMPT_HUMANIZER_ZH);
    content.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::resolve_prompt_template;
    use crate::models::{AppSettings, PromptTemplate};

    #[test]
    fn resolves_default_humanizer_builtin_prompt() {
        let settings = AppSettings::default();
        let resolved = resolve_prompt_template(&settings);
        assert!(resolved.contains("Humanizer"));
        assert!(!resolved.is_empty());
    }

    #[test]
    fn custom_prompt_takes_precedence_and_is_trimmed() {
        let settings = AppSettings {
            prompt_preset_id: "custom:my".to_string(),
            custom_prompts: vec![PromptTemplate {
                id: "custom:my".to_string(),
                name: "我的模板".to_string(),
                content: "  只保留本句规则  \n".to_string(),
            }],
            ..AppSettings::default()
        };
        assert_eq!(resolve_prompt_template(&settings), "只保留本句规则");
    }

    #[test]
    fn unknown_preset_falls_back_to_default_humanizer() {
        let settings = AppSettings {
            prompt_preset_id: "does-not-exist".to_string(),
            ..AppSettings::default()
        };
        assert_eq!(
            resolve_prompt_template(&settings),
            resolve_prompt_template(&AppSettings::default())
        );
    }

    #[test]
    fn academic_preset_loads_dedicated_prompt_file() {
        let settings = AppSettings {
            prompt_preset_id: "academic_aigc_reduction".to_string(),
            ..AppSettings::default()
        };
        let resolved = resolve_prompt_template(&settings);
        assert_ne!(resolved, resolve_prompt_template(&AppSettings::default()));
        assert!(resolved.chars().count() > 100);
    }

    #[test]
    fn cnki_old_school_preset_resolves_adapted_prompt() {
        let settings = AppSettings {
            prompt_preset_id: "cnki_old_school".to_string(),
            ..AppSettings::default()
        };
        let resolved = resolve_prompt_template(&settings);
        assert!(resolved.contains("老派语法构件"));
        assert!(resolved.contains("专业术语保护红线"));
        assert!(!resolved.contains("【在此粘贴你的论文原文】"));
        assert_ne!(resolved, resolve_prompt_template(&AppSettings::default()));
    }
}
