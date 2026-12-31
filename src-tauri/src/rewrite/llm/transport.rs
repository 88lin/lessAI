use std::error::Error as _;
use std::time::Duration;

use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, RETRY_AFTER};
use serde_json::Value;

use crate::models::AppSettings;

use super::request_body;

const MAX_HTTP_RETRIES: usize = 2;

pub(super) fn format_reqwest_error(error: &reqwest::Error) -> String {
    let mut lines = Vec::new();
    lines.push(error.to_string());

    if error.is_timeout() {
        lines.push("提示：请求超时。可以在设置里把“超时（毫秒）”调大（例如 180000）。".to_string());
    }

    if error.is_connect() {
        lines.push(
            "提示：连接失败。常见原因：代理未生效 / DNS 异常 / 证书校验失败 / 网络被拦截。"
                .to_string(),
        );
    }

    if error.is_request() {
        lines.push(
            "提示：请求构造失败。请检查 Base URL 格式是否正确（建议填根地址或版本路径，如 /v1、/v4）。"
                .to_string(),
        );
    }

    if error.is_body() {
        lines.push("提示：请求体发送失败。可能是网络中断或服务端提前断开连接。".to_string());
    }

    if error.is_decode() {
        lines.push(
            "提示：响应解码失败。可能是接口返回格式不兼容 OpenAI chat/completions。".to_string(),
        );
    }

    // 追加底层错误链，帮助定位具体原因（例如证书、DNS、连接拒绝等）
    let mut source = error.source();
    while let Some(cause) = source {
        lines.push(format!("底层错误：{cause}"));
        source = cause.source();
    }

    lines.join("\n")
}

fn is_retryable_http_status(status: reqwest::StatusCode) -> bool {
    matches!(
        status.as_u16(),
        408 | 409 | 425 | 429 | 500 | 502 | 503 | 504
    )
}

fn retry_delay_ms(attempt: usize, retry_after: Option<&str>) -> u64 {
    if let Some(raw) = retry_after {
        if let Ok(seconds) = raw.trim().parse::<f64>() {
            if seconds.is_finite() && seconds >= 0.0 {
                return ((seconds * 1000.0).ceil() as u64).min(30_000);
            }
        }
    }
    (1000u64.saturating_mul(1u64 << attempt.min(4))).min(15_000)
}

pub(super) async fn call_chat_model(
    client: &reqwest::Client,
    settings: &AppSettings,
    system_prompt: &str,
    user_prompt: &str,
    temperature: f32,
) -> Result<String, String> {
    let mut last_error: Option<String> = None;

    for attempt in 0..=MAX_HTTP_RETRIES {
        match send_chat_request(client, settings, system_prompt, user_prompt, temperature).await {
            Ok(response) => {
                let status = response.status();
                let content_type = response
                    .headers()
                    .get(CONTENT_TYPE)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let retry_after = response
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .map(str::to_string);

                match response.text().await {
                    Ok(body) => {
                        if status.is_success() {
                            return parse_chat_response_body(&content_type, &body);
                        }

                        if is_retryable_http_status(status) && attempt < MAX_HTTP_RETRIES {
                            let delay = retry_delay_ms(attempt, retry_after.as_deref());
                            last_error = Some(format_chat_api_error(status, &body));
                            tokio::time::sleep(Duration::from_millis(delay)).await;
                            continue;
                        }
                        return Err(format_chat_api_error(status, &body));
                    }
                    Err(error) => {
                        let retryable = (error.is_timeout() || error.is_connect())
                            && attempt < MAX_HTTP_RETRIES;
                        let formatted = format_reqwest_error(&error);
                        if retryable {
                            last_error = Some(formatted);
                            tokio::time::sleep(Duration::from_millis(retry_delay_ms(attempt, None)))
                                .await;
                            continue;
                        }
                        return Err(formatted);
                    }
                }
            }
            Err(error) => {
                let retryable = (error.is_timeout() || error.is_connect()) && attempt < MAX_HTTP_RETRIES;
                let formatted = format_reqwest_error(&error);
                if retryable {
                    last_error = Some(formatted);
                    tokio::time::sleep(Duration::from_millis(retry_delay_ms(attempt, None))).await;
                    continue;
                }
                return Err(formatted);
            }
        }
    }

    Err(last_error.unwrap_or_else(|| "模型调用失败：请求未完成。".to_string()))
}

fn parse_chat_response_body(content_type: &str, body: &str) -> Result<String, String> {
    if content_type.contains("text/event-stream") || content_type.contains("ndjson") {
        return parse_stream_chat_response_body(body);
    }

    parse_json_chat_response_body(body)
}

async fn send_chat_request(
    client: &reqwest::Client,
    settings: &AppSettings,
    system_prompt: &str,
    user_prompt: &str,
    temperature: f32,
) -> Result<reqwest::Response, reqwest::Error> {
    let request_body = request_body::build_chat_request_body(
        settings,
        system_prompt,
        user_prompt,
        temperature,
    );

    client
        .post(request_body::chat_url(&settings.base_url))
        .header(AUTHORIZATION, format!("Bearer {}", settings.api_key.trim()))
        .header(CONTENT_TYPE, "application/json")
        .header(
            ACCEPT,
            "application/json, text/event-stream, application/x-ndjson",
        )
        .json(&request_body)
        .send()
        .await
}

fn parse_json_chat_response_body(body: &str) -> Result<String, String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Err("模型返回内容为空。".to_string());
    }
    let value: Value =
        serde_json::from_str(trimmed).map_err(|error| format!("响应解析失败：{error}"))?;

    // 中转 API 可能返回非 OpenAI 标准格式的错误，先检查。
    // 仅在没有 choices 数组或 choices 为空时才视为错误，避免将正常响应中的非 error 字段误判。
    if value["choices"].as_array().is_none_or(|arr| arr.is_empty()) {
        if let Some(error_message) = extract_api_error_message(trimmed) {
            return Err(format!("模型返回错误：{error_message}"));
        }
    }

    if let Some(content) = extract_response_content(&value, ResponseContentMode::Json) {
        return sanitize_completion_text(Some(content));
    }

    let choice = &value["choices"][0];
    let finish_reason = choice["finish_reason"].as_str().unwrap_or("");
    if finish_reason == "content_filter" {
        return Err("模型触发了内容安全过滤（content_filter），本段未返回结果。".to_string());
    }
    let reasoning = choice["message"]["reasoning_content"]
        .as_str()
        .unwrap_or("")
        .trim();
    if !reasoning.is_empty() {
        return Err(
            "模型只返回了思考过程、未返回最终正文（思考内容可能耗尽了输出额度）。请将“思考强度”调低（如“低”）后重试。"
                .to_string(),
        );
    }
    if finish_reason == "length" {
        return Err(
            "模型输出达到最大 Token 长度被截断（finish_reason=length）。建议减小“单批处理单元数”或降低“思考强度”。"
                .to_string(),
        );
    }

    // 响应解析失败时截取部分原文，帮助用户排查中转 API 兼容性。
    let preview = body_preview(body);
    Err(format!(
        "模型没有返回有效文本。响应格式可能与 OpenAI chat/completions 不兼容。响应预览：{preview}"
    ))
}

fn body_preview(body: &str) -> String {
    let trimmed = body.trim();
    let limit = 300usize;
    let char_count = trimmed.chars().count();
    if char_count <= limit {
        trimmed.to_string()
    } else {
        let preview = trimmed.chars().take(limit).collect::<String>();
        format!("{preview}…（共 {char_count} 字符）")
    }
}

pub(in crate::rewrite) fn parse_stream_chat_response_body(body: &str) -> Result<String, String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Err("模型返回内容为空。".to_string());
    }

    if body_looks_like_ndjson(body) {
        return parse_ndjson_chat_response_body(body);
    }

    parse_sse_chat_response_body(body)
}

fn parse_ndjson_chat_response_body(body: &str) -> Result<String, String> {
    let mut merged = String::new();
    let mut saw_json = false;

    for raw_line in body.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if !line.starts_with('{') {
            return Err("流式响应解析失败：NDJSON 行不是 JSON 对象。".to_string());
        }

        let value: Value =
            serde_json::from_str(line).map_err(|error| format!("流式响应解析失败：{error}"))?;
        saw_json = true;
        if value.get("error").is_some() {
            let detail = extract_api_error_message(line)
                .unwrap_or_else(|| line.chars().take(200).collect());
            return Err(format!("模型流式返回错误：{detail}"));
        }
        if let Some(delta) = extract_response_content(&value, ResponseContentMode::Stream) {
            merged.push_str(&delta);
        }
    }

    if !saw_json {
        return Err("流式响应解析失败：无法识别 NDJSON 内容。".to_string());
    }

    sanitize_completion_text(Some(merged))
}

fn parse_sse_chat_response_body(body: &str) -> Result<String, String> {
    let mut merged = String::new();
    let mut saw_data = false;

    for raw_line in body.lines() {
        let line = raw_line.trim();
        if line.is_empty()
            || line.starts_with(':')
            || line.starts_with("event:")
            || line.starts_with("id:")
            || line.starts_with("retry:")
        {
            continue;
        }
        if !line.starts_with("data:") {
            continue;
        }

        saw_data = true;
        let payload = line["data:".len()..].trim();
        if payload.is_empty() || payload == "[DONE]" {
            continue;
        }

        let value: Value =
            serde_json::from_str(payload).map_err(|error| format!("流式响应解析失败：{error}"))?;
        if value.get("error").is_some() {
            let detail = extract_api_error_message(payload)
                .unwrap_or_else(|| payload.chars().take(200).collect());
            return Err(format!("模型流式返回错误：{detail}"));
        }
        if let Some(delta) = extract_response_content(&value, ResponseContentMode::Stream) {
            merged.push_str(&delta);
        }
    }

    if !saw_data {
        return Err("流式响应解析失败：缺少 data 行。".to_string());
    }

    sanitize_completion_text(Some(merged))
}

pub(super) fn format_chat_api_error(status: reqwest::StatusCode, body: &str) -> String {
    let detail = extract_api_error_message(body)
        .or_else(|| {
            let trimmed = body.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        })
        .unwrap_or_default();

    if detail.is_empty() {
        format!("模型调用失败：{status}")
    } else {
        format!("模型调用失败：{status} {detail}")
    }
}

pub(in crate::rewrite) fn extract_api_error_message(body: &str) -> Option<String> {
    let value: Value = serde_json::from_str(body).ok()?;

    if let Some(message) = value["error"]["message"]
        .as_str()
        .or_else(|| value["error"].as_str())
        .or_else(|| value["message"].as_str())
        .or_else(|| value["msg"].as_str())
        .or_else(|| value["detail"].as_str())
        .map(|message| message.trim().to_string())
        .filter(|message| !message.is_empty())
    {
        return Some(message);
    }

    let base_resp = &value["base_resp"];
    let status_code = base_resp["status_code"].as_i64()?;
    if status_code != 0 {
        if let Some(msg) = base_resp["status_msg"]
            .as_str()
            .map(str::trim)
            .filter(|msg| !msg.is_empty())
        {
            return Some(msg.to_string());
        }
        return Some(format!("接口返回错误码 {status_code}"));
    }

    None
}

fn sanitize_completion_text(content: Option<String>) -> Result<String, String> {
    let Some(content) = content else {
        return Err(
            "模型没有返回有效文本，请检查 Base URL 是否正确（如是否为 /v1 路径）以及 API Key 是否有效。"
                .to_string(),
        );
    };

    let sanitized = content.trim().to_string();
    if sanitized.is_empty() {
        return Err("模型返回内容为空。".to_string());
    }

    Ok(sanitized)
}

fn body_looks_like_ndjson(body: &str) -> bool {
    let mut json_lines = 0usize;
    for raw_line in body.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        // SSE 不应走 NDJSON 判断。
        if line.starts_with("data:") || line.starts_with("event:") || line.starts_with(':') {
            return false;
        }
        if line.starts_with('{') && line.ends_with('}') {
            json_lines = json_lines.saturating_add(1);
            if json_lines >= 2 {
                return true;
            }
            continue;
        }
        return false;
    }
    false
}

#[derive(Clone, Copy)]
enum ResponseContentMode {
    Json,
    Stream,
}

fn extract_response_content(value: &Value, mode: ResponseContentMode) -> Option<String> {
    let paths = match mode {
        ResponseContentMode::Json => &[
            ChoiceTextPath::MessageContent,
            ChoiceTextPath::DeltaContent,
            ChoiceTextPath::Text,
        ][..],
        ResponseContentMode::Stream => &[
            ChoiceTextPath::DeltaContent,
            ChoiceTextPath::DeltaText,
            ChoiceTextPath::MessageContent,
            ChoiceTextPath::Text,
        ][..],
    };

    extract_choice_text(&value["choices"][0], paths)
}

#[derive(Clone, Copy)]
enum ChoiceTextPath {
    MessageContent,
    DeltaContent,
    DeltaText,
    Text,
}

fn extract_choice_text(choice: &Value, paths: &[ChoiceTextPath]) -> Option<String> {
    for path in paths {
        let value = match path {
            ChoiceTextPath::MessageContent => &choice["message"]["content"],
            ChoiceTextPath::DeltaContent => &choice["delta"]["content"],
            ChoiceTextPath::DeltaText => &choice["delta"]["text"],
            ChoiceTextPath::Text => &choice["text"],
        };
        if let Some(text) = extract_text_field(value) {
            return Some(text);
        }
    }
    None
}

fn extract_text_field(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        return Some(text.to_string());
    }

    if let Some(items) = value.as_array() {
        let merged = items
            .iter()
            .filter_map(|item| {
                item["text"]
                    .as_str()
                    .or_else(|| item["content"].as_str())
                    .or_else(|| item["value"].as_str())
            })
            .collect::<Vec<_>>()
            .join("");
        if !merged.is_empty() {
            return Some(merged);
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::{
        body_preview, extract_api_error_message, parse_stream_chat_response_body, retry_delay_ms,
    };

    #[test]
    fn retry_delay_respects_retry_after_seconds_and_caps() {
        assert_eq!(retry_delay_ms(0, Some("0")), 0);
        assert_eq!(retry_delay_ms(0, Some("2")), 2000);
        assert_eq!(retry_delay_ms(0, Some("120")), 30_000);
        assert_eq!(retry_delay_ms(0, None), 1000);
        assert_eq!(retry_delay_ms(1, None), 2000);
    }

    #[test]
    fn base_resp_error_is_extracted_but_zero_code_is_ignored() {
        assert_eq!(
            extract_api_error_message(
                r#"{"base_resp":{"status_code":1004,"status_msg":"鉴权失败"},"choices":[]}"#
            ),
            Some("鉴权失败".to_string())
        );
        assert_eq!(
            extract_api_error_message(r#"{"base_resp":{"status_code":0,"status_msg":""}}"#),
            None
        );
    }

    #[test]
    fn sse_parser_ignores_event_and_id_lines_and_surfaces_stream_errors() {
        let sse = ": keepalive\nevent: message\nid: 1\ndata: {\"choices\":[{\"delta\":{\"content\":\"改写\"}}]}\n\ndata: [DONE]\n";
        assert_eq!(
            parse_stream_chat_response_body(sse).expect("parse sse"),
            "改写".to_string()
        );

        let err_sse = "event: error\ndata: {\"error\":{\"message\":\"限流\"}}\n";
        let err = parse_stream_chat_response_body(err_sse).expect_err("expected stream error");
        assert!(err.contains("限流"));
    }

    #[test]
    fn body_preview_truncates_utf8_without_panicking() {
        let body = "中文🙂".repeat(120);
        let preview = body_preview(&body);

        assert!(preview.ends_with("…（共 360 字符）"));
        assert!(preview.starts_with("中文🙂中文🙂"));
    }
}
