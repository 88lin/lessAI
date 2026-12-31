use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::models::{AppSettings, DocumentFormat, ProviderCheckResult};
use crate::network_proxy::normalize_proxy_url;
use crate::rewrite_unit::{
    parse_rewrite_batch_response, parse_rewrite_unit_response, RewriteBatchRequest,
    RewriteBatchResponse, RewriteUnitRequest, RewriteUnitResponse, SlotUpdate,
};
use crate::settings_validation::validate_numeric_settings;

mod plain_support;
mod request_body;
mod selection;
pub(in crate::rewrite) mod transport;
mod validate;

/// 编辑器逐槽位改写输入：前端直接传入已定义好的槽位文本与分隔符。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotTextInput {
    pub slot_id: String,
    pub text: String,
    pub separator_after: String,
}

pub fn build_client(settings: &AppSettings) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_millis(settings.timeout_ms))
        .connect_timeout(Duration::from_secs(15));

    if let Some(proxy_url) = normalize_proxy_url(&settings.update_proxy) {
        let proxy = reqwest::Proxy::all(&proxy_url)
            .map_err(|error| format!("代理地址无效（{proxy_url}）：{error}"))?;
        builder = builder.no_proxy().proxy(proxy);
    }

    builder.build().map_err(|error| error.to_string())
}

pub async fn test_provider(settings: &AppSettings) -> Result<ProviderCheckResult, String> {
    validate_settings(settings)?;

    let client = build_client(settings)?;
    let probe =
        transport::call_chat_model(&client, settings, "你是连通性探针。只回复 OK。", "OK", 0.0)
            .await;

    if let Err(error) = probe {
        return Ok(ProviderCheckResult {
            ok: false,
            message: format!("chat/completions 调用失败：{error}"),
        });
    }

    Ok(ProviderCheckResult {
        ok: true,
        message: "连接测试通过，chat/completions 可访问。".to_string(),
    })
}

pub async fn rewrite_selection_text_with_client(
    client: &reqwest::Client,
    settings: &AppSettings,
    source_text: &str,
    format: DocumentFormat,
    rewrite_headings: bool,
) -> Result<String, String> {
    selection::rewrite_selection_text_with_client(
        client,
        settings,
        source_text,
        format,
        rewrite_headings,
    )
    .await
}

pub async fn rewrite_unit_with_client(
    client: &reqwest::Client,
    settings: &AppSettings,
    request: &RewriteUnitRequest,
) -> Result<RewriteUnitResponse, String> {
    let style_prompt = crate::rewrite::prompt_template::resolve_prompt_template(settings);
    let system_prompt = request.system_prompt(&style_prompt);
    let user_prompt = request.user_prompt();
    let raw = transport::call_chat_model(
        client,
        settings,
        &system_prompt,
        &user_prompt,
        settings.temperature,
    )
    .await?;
    parse_rewrite_unit_response(request, &raw)
}

pub async fn rewrite_batch_with_client(
    client: &reqwest::Client,
    settings: &AppSettings,
    request: &RewriteBatchRequest,
) -> Result<RewriteBatchResponse, String> {
    let style_prompt = crate::rewrite::prompt_template::resolve_prompt_template(settings);
    let system_prompt = request.system_prompt(&style_prompt);
    let user_prompt = request.user_prompt();
    let raw = transport::call_chat_model(
        client,
        settings,
        &system_prompt,
        &user_prompt,
        settings.temperature,
    )
    .await?;
    parse_rewrite_batch_response(request, &raw)
}

pub async fn rewrite_selection_text(
    settings: &AppSettings,
    source_text: &str,
    format: DocumentFormat,
    rewrite_headings: bool,
) -> Result<String, String> {
    let client = build_client(settings)?;
    rewrite_selection_text_with_client(&client, settings, source_text, format, rewrite_headings)
        .await
}

/// 对已有槽位执行逐槽位改写，直接返回 `Vec<SlotUpdate>`。
/// 复用 `rewrite_unit_with_client` 管线，避免前端合并后再 diff 拆分。
pub async fn rewrite_slot_texts_with_client(
    client: &reqwest::Client,
    settings: &AppSettings,
    slot_inputs: &[SlotTextInput],
    format: DocumentFormat,
) -> Result<Vec<SlotUpdate>, String> {
    validate_settings(settings)?;

    let slots: Vec<crate::rewrite_unit::WritebackSlot> = slot_inputs
        .iter()
        .enumerate()
        .map(|(i, input)| crate::rewrite_unit::WritebackSlot {
            id: input.slot_id.clone(),
            order: i,
            text: input.text.clone(),
            editable: true,
            role: crate::rewrite_unit::WritebackSlotRole::EditableText,
            presentation: None,
            anchor: None,
            separator_after: input.separator_after.clone(),
        })
        .collect();

    if !slots
        .iter()
        .any(|s| s.editable && !s.text.trim().is_empty())
    {
        return Err("选区不包含可改写文本。".to_string());
    }

    let request = crate::rewrite_unit::build_rewrite_unit_request_from_slots(
        "editor-selection",
        &slots,
        format,
    );
    let response = rewrite_unit_with_client(client, settings, &request).await?;
    selection::normalize_selection_updates(&slots, response)
}

pub async fn rewrite_slot_texts(
    settings: &AppSettings,
    slot_inputs: &[SlotTextInput],
    format: DocumentFormat,
) -> Result<Vec<SlotUpdate>, String> {
    let client = build_client(settings)?;
    rewrite_slot_texts_with_client(&client, settings, slot_inputs, format).await
}

fn parse_model_list_ids(body: &str) -> Result<Vec<String>, String> {
    let value: serde_json::Value = serde_json::from_str(body)
        .map_err(|error| format!("拉取模型列表失败：响应不是合法 JSON（{error}）"))?;
    let list = value["data"]
        .as_array()
        .or_else(|| value["models"].as_array())
        .ok_or_else(|| "拉取模型列表失败：响应中未找到 data 模型数组。".to_string())?;

    let mut ids = std::collections::BTreeSet::new();
    for item in list {
        if let Some(id) = item.as_str() {
            let trimmed = id.trim();
            if !trimmed.is_empty() {
                ids.insert(trimmed.to_string());
            }
            continue;
        }
        if let Some(id) = item["id"].as_str().or_else(|| item["name"].as_str()) {
            let trimmed = id.trim();
            if !trimmed.is_empty() {
                ids.insert(trimmed.to_string());
            }
        }
    }

    Ok(ids.into_iter().collect())
}

pub async fn list_provider_models(settings: &AppSettings) -> Result<Vec<String>, String> {
    validate_numeric_settings(settings)?;
    if settings.base_url.trim().is_empty() {
        return Err("Base URL 不能为空。".to_string());
    }
    if settings.api_key.trim().is_empty() {
        return Err("API Key 不能为空。".to_string());
    }

    let client = build_client(settings)?;
    let response = client
        .get(request_body::models_url(&settings.base_url))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", settings.api_key.trim()))
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|error| transport::format_reqwest_error(&error))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| transport::format_reqwest_error(&error))?;

    if !status.is_success() {
        let detail = transport::extract_api_error_message(&body).unwrap_or_default();
        return Err(format!(
            "拉取模型列表失败：HTTP {}{}",
            status.as_u16(),
            if detail.is_empty() {
                String::new()
            } else {
                format!(" {detail}")
            }
        ));
    }

    parse_model_list_ids(&body)
}

fn validate_settings(settings: &AppSettings) -> Result<(), String> {
    validate_numeric_settings(settings)?;
    if settings.base_url.trim().is_empty() {
        return Err("Base URL 不能为空。".to_string());
    }
    if settings.api_key.trim().is_empty() {
        return Err("API Key 不能为空。".to_string());
    }
    if settings.model.trim().is_empty() {
        return Err("模型名称不能为空。".to_string());
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{build_client, parse_model_list_ids, validate_settings};

    #[test]
    fn parse_model_list_ids_sorts_dedupes_and_supports_variants() {
        let parsed = parse_model_list_ids(
            r#"{"data":[{"id":"z-model"},{"id":"a-model"},{"id":"a-model"},"str-model",{"name":"n-model"}]}"#,
        )
        .expect("parse model ids");
        assert_eq!(parsed, vec!["a-model", "n-model", "str-model", "z-model"]);
        assert!(parse_model_list_ids("not json").is_err());
        assert!(parse_model_list_ids("{}").is_err());
    }
    use crate::models::AppSettings;

    #[test]
    fn validate_settings_rejects_zero_units_per_batch() {
        let mut settings = valid_settings();
        settings.units_per_batch = 0;

        let error = validate_settings(&settings).expect_err("expected invalid batch size");

        assert_eq!(error, "单批处理单元数必须大于等于 1。");
    }

    #[test]
    fn validate_settings_rejects_max_concurrency_above_limit() {
        let mut settings = valid_settings();
        settings.max_concurrency = 9;

        let error = validate_settings(&settings).expect_err("expected invalid max concurrency");

        assert_eq!(error, "自动并发数必须在 1 到 8 之间。");
    }

    #[test]
    fn build_client_rejects_invalid_proxy() {
        let mut settings = valid_settings();
        settings.update_proxy = "://bad".to_string();

        let error = build_client(&settings).expect_err("expected invalid proxy url");

        assert!(error.contains("代理地址无效"), "unexpected error: {error}");
    }

    fn valid_settings() -> AppSettings {
        AppSettings {
            base_url: "https://api.deepseek.com/v1".to_string(),
            api_key: "test-key".to_string(),
            model: "deepseek-flash".to_string(),
            ..AppSettings::default()
        }
    }
}
