mod diff;
mod llm;
mod prompt_template;
mod text;

pub(crate) const MAX_CONSECUTIVE_BATCH_FAILURES: usize = 5;

pub(crate) fn is_fatal_model_error(message: &str) -> bool {
    if let Some(rest) = message.trim().strip_prefix("模型调用失败：") {
        if rest.starts_with("401") || rest.starts_with("403") || rest.starts_with("404") {
            return true;
        }
    }

    let lower = message.to_ascii_lowercase();
    lower.contains("http 401")
        || lower.contains("http 403")
        || lower.contains("http 404")
        || lower.contains("401 unauthorized")
        || lower.contains("403 forbidden")
        || lower.contains("404 not found")
        || lower.contains("invalid_api_key")
        || lower.contains("invalid api key")
        || lower.contains("authentication failed")
        || lower.contains("insufficient_balance")
        || message.contains("余额不足")
}

pub use diff::{build_diff, build_diff_result};
pub use llm::{
    build_client, list_provider_models, rewrite_batch_with_client, rewrite_selection_text,
    rewrite_slot_texts, test_provider, SlotTextInput,
};
pub use text::{
    convert_line_endings, detect_line_ending, has_trailing_spaces_per_line, normalize_text,
    strip_trailing_spaces_per_line,
};

#[cfg(test)]
mod fatal_error_tests {
    use super::{is_fatal_model_error, MAX_CONSECUTIVE_BATCH_FAILURES};

    #[test]
    fn classifies_auth_and_missing_model_as_fatal_only() {
        assert!(is_fatal_model_error("模型调用失败：401 Unauthorized invalid key"));
        assert!(is_fatal_model_error("模型调用失败：404 Not Found model not found"));
        assert!(is_fatal_model_error("拉取失败：HTTP 403 Forbidden"));
        assert!(is_fatal_model_error("Error: Insufficient Balance (余额不足)"));
        assert!(!is_fatal_model_error("模型调用失败：429 Too Many Requests"));
        assert!(!is_fatal_model_error("模型调用失败：503 Service Unavailable"));
        assert!(!is_fatal_model_error("模型输出缺少槽位 401"));
        assert_eq!(MAX_CONSECUTIVE_BATCH_FAILURES, 5);
    }
}

#[cfg(test)]
mod llm_regression_tests;
#[cfg(test)]
mod tests;
