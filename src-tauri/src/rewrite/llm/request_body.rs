use serde_json::{json, Value};

use crate::models::{AppSettings, ThinkingEffort};

fn strip_trailing_slashes(value: &str) -> String {
    value.trim().trim_end_matches('/').to_string()
}

fn is_segment_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-')
}

fn version_suffix_end(bytes: &[u8]) -> Option<usize> {
    let mut index = 0usize;
    let digits_start = index;
    while index < bytes.len() && bytes[index].is_ascii_digit() {
        index += 1;
    }
    if index == digits_start {
        return None;
    }

    if index < bytes.len() && bytes[index] == b'.' {
        let after_dot = index + 1;
        let mut frac_end = after_dot;
        while frac_end < bytes.len() && bytes[frac_end].is_ascii_digit() {
            frac_end += 1;
        }
        if frac_end > after_dot {
            index = frac_end;
        }
    }

    while index < bytes.len() && bytes[index].is_ascii_alphanumeric() {
        index += 1;
    }
    Some(index)
}

fn has_versioned_path_suffix(url: &str) -> bool {
    let bytes = url.as_bytes();
    for (pos, byte) in bytes.iter().enumerate() {
        if *byte != b'/' || pos + 1 >= bytes.len() {
            continue;
        }
        let v_byte = bytes[pos + 1];
        if v_byte != b'v' && v_byte != b'V' {
            continue;
        }
        let rest = &bytes[pos + 2..];
        let Some(mut index) = version_suffix_end(rest) else {
            continue;
        };

        let mut valid_tail = true;
        while index < rest.len() {
            if rest[index] != b'/' {
                valid_tail = false;
                break;
            }
            index += 1;
            let seg_start = index;
            while index < rest.len() && is_segment_byte(rest[index]) {
                index += 1;
            }
            if index == seg_start {
                valid_tail = false;
                break;
            }
        }
        if valid_tail {
            return true;
        }
    }
    false
}

fn api_base_with_version(base_url: &str) -> String {
    let normalized = strip_trailing_slashes(base_url);
    if let Some(stripped) = normalized.strip_suffix("/chat/completions") {
        return stripped.to_string();
    }
    if let Some(stripped) = normalized.strip_suffix("/models") {
        return stripped.to_string();
    }
    if has_versioned_path_suffix(&normalized) {
        return normalized;
    }
    format!("{normalized}/v1")
}

pub(super) fn chat_url(base_url: &str) -> String {
    format!("{}/chat/completions", api_base_with_version(base_url))
}

pub(super) fn models_url(base_url: &str) -> String {
    format!("{}/models", api_base_with_version(base_url))
}

fn bare_model_name(model: &str) -> String {
    let lowered = model.trim().to_ascii_lowercase();
    lowered.rsplit('/').next().unwrap_or("").to_string()
}

fn is_dash_scope_host(base_url: &str) -> bool {
    let lower = base_url.to_ascii_lowercase();
    lower.contains("dashscope.aliyuncs.com") || lower.contains(".maas.aliyuncs.com")
}

fn is_open_router_host(base_url: &str) -> bool {
    base_url.to_ascii_lowercase().contains("openrouter.ai")
}

fn clamp_temperature(value: f32, min: f64, max: f64) -> f64 {
    if !value.is_finite() {
        return min;
    }
    ((value as f64).clamp(min, max) * 100.0).round() / 100.0
}

pub(super) fn build_chat_request_body(
    settings: &AppSettings,
    system_prompt: &str,
    user_prompt: &str,
    temperature: f32,
) -> Value {
    let base_url = settings.base_url.trim();
    let model = settings.model.trim();
    let bare = bare_model_name(model);
    let effort = settings.thinking_effort;

    let mut body = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });

    let dash_scope = is_dash_scope_host(base_url);
    let open_router = is_open_router_host(base_url);

    if bare.starts_with("minimax-") {
        if bare.starts_with("minimax-m4") || bare.starts_with("minimax-m3.1") {
            body["thinking"] = json!({ "type": "adaptive" });
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium => "medium",
                ThinkingEffort::High => "high",
            });
            return body;
        }
        if bare.starts_with("minimax-m3") {
            body["thinking"] = json!({
                "type": if effort == ThinkingEffort::Off { "disabled" } else { "adaptive" }
            });
            return body;
        }
        body["temperature"] = json!(clamp_temperature(temperature, 0.0, 1.0));
        return body;
    }

    if bare.starts_with("kimi-k3") {
        if dash_scope {
            return body;
        }
        if bare.starts_with("kimi-k3.2") {
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium => "medium",
                ThinkingEffort::High => "high",
            });
        } else {
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium | ThinkingEffort::High => "high",
            });
        }
        return body;
    }

    if bare.starts_with("kimi-") {
        body["temperature"] = json!(clamp_temperature(temperature, 0.0, 2.0));
        return body;
    }

    if bare.starts_with("deepseek-flash") || bare.starts_with("deepseek-v4") {
        if effort == ThinkingEffort::Off {
            if dash_scope {
                body["enable_thinking"] = json!(false);
            } else {
                body["thinking"] = json!({ "type": "disabled" });
            }
            body["temperature"] = json!(clamp_temperature(temperature, 0.0, 1.99));
            return body;
        }
        if dash_scope {
            body["enable_thinking"] = json!(true);
        } else {
            body["thinking"] = json!({ "type": "enabled" });
        }
        body["reasoning_effort"] = json!(if effort == ThinkingEffort::Low {
            "low"
        } else {
            "high"
        });
        return body;
    }

    if bare.starts_with("deepseek") {
        if bare.contains("reasoner") || bare.contains("thinking") {
            return body;
        }
        body["temperature"] = json!(clamp_temperature(temperature, 0.0, 1.99));
        return body;
    }

    if bare.starts_with("qwen") {
        if !bare.contains("instruct") {
            body["enable_thinking"] = json!(effort != ThinkingEffort::Off);
        }
        if bare.starts_with("qwen4-") && effort != ThinkingEffort::Off {
            let mapped = match effort {
                ThinkingEffort::Low => "low",
                ThinkingEffort::Medium => "medium",
                ThinkingEffort::High => "high",
                ThinkingEffort::Off => "low",
            };
            body["reasoning_effort"] = json!(mapped);
        }
        body["temperature"] = json!(clamp_temperature(temperature, 0.0, 1.99));
        return body;
    }

    if bare.starts_with("glm-") {
        if bare.starts_with("glm-5.4") || bare.starts_with("glm-5.3") {
            body["thinking"] = json!({ "type": "enabled" });
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium | ThinkingEffort::High => "high",
            });
        } else {
            body["thinking"] = json!({
                "type": if effort == ThinkingEffort::Off { "disabled" } else { "enabled" }
            });
        }
        body["temperature"] = json!(clamp_temperature(temperature, 0.05, 1.0));
        return body;
    }

    let is_gpt_reasoning = ["gpt-5", "gpt-6", "o1", "o3", "o4"].iter().any(|prefix| {
        bare.strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('-') || rest.starts_with('.'))
    });
    if is_gpt_reasoning {
        if bare.starts_with("gpt-5") || bare.starts_with("gpt-6") {
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium => "medium",
                ThinkingEffort::High => "high",
            });
        }
        return body;
    }

    if bare.starts_with("claude-") {
        if open_router {
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium => "medium",
                ThinkingEffort::High => "high",
            });
        }
        return body;
    }

    if bare.starts_with("gemini-") {
        body["temperature"] = json!(clamp_temperature(temperature, 0.0, 2.0));
        if open_router {
            body["reasoning_effort"] = json!(match effort {
                ThinkingEffort::Off | ThinkingEffort::Low => "low",
                ThinkingEffort::Medium => "medium",
                ThinkingEffort::High => "high",
            });
        }
        return body;
    }

    body["temperature"] = json!(clamp_temperature(temperature, 0.0, 2.0));
    body
}

#[cfg(test)]
mod tests {
    use super::{build_chat_request_body, chat_url, models_url};
    use crate::models::{AppSettings, ThinkingEffort};

    #[test]
    fn chat_and_models_urls_handle_versioned_and_full_paths() {
        assert_eq!(
            chat_url("https://api.deepseek.com/v1"),
            "https://api.deepseek.com/v1/chat/completions"
        );
        assert_eq!(
            chat_url("https://api.deepseek.com"),
            "https://api.deepseek.com/v1/chat/completions"
        );
        assert_eq!(
            chat_url("https://open.bigmodel.cn/api/paas/v4"),
            "https://open.bigmodel.cn/api/paas/v4/chat/completions"
        );
        assert_eq!(
            chat_url("https://generativelanguage.googleapis.com/v1beta/openai"),
            "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
        );
        assert_eq!(
            chat_url("https://dashscope.aliyuncs.com/compatible-mode/v1"),
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
        );
        assert_eq!(
            chat_url("https://example.com/v1/chat/completions"),
            "https://example.com/v1/chat/completions"
        );
        assert_eq!(
            models_url("https://api.deepseek.com/v1/chat/completions"),
            "https://api.deepseek.com/v1/models"
        );
        assert_eq!(
            models_url("https://open.bigmodel.cn/api/paas/v4"),
            "https://open.bigmodel.cn/api/paas/v4/models"
        );
        assert!(!chat_url("https://example.com/notv1").contains("notv1/chat"));
    }

    fn body_for(
        model: &str,
        effort: ThinkingEffort,
        base_url: &str,
        temp: f32,
    ) -> serde_json::Value {
        let settings = AppSettings {
            base_url: base_url.to_string(),
            model: model.to_string(),
            thinking_effort: effort,
            ..AppSettings::default()
        };
        build_chat_request_body(&settings, "sys", "user", temp)
    }

    #[test]
    fn maps_modern_thinking_models_to_compatible_parameters() {
        let ds_off = body_for(
            "deepseek-flash",
            ThinkingEffort::Off,
            "https://api.deepseek.com/v1",
            0.8,
        );
        assert_eq!(ds_off["thinking"]["type"], "disabled");
        assert_eq!(ds_off["temperature"], serde_json::json!(0.8));

        let ds_low = body_for(
            "deepseek-flash",
            ThinkingEffort::Low,
            "https://api.deepseek.com/v1",
            0.8,
        );
        assert_eq!(ds_low["thinking"]["type"], "enabled");
        assert_eq!(ds_low["reasoning_effort"], "low");
        assert!(ds_low.get("temperature").is_none());

        let kimi = body_for(
            "kimi-k3.2-flash",
            ThinkingEffort::Off,
            "https://api.moonshot.cn/v1",
            0.8,
        );
        assert!(kimi.get("temperature").is_none());
        assert_eq!(kimi["reasoning_effort"], "low");

        let kimi_pro = body_for(
            "kimi-k3.1-pro",
            ThinkingEffort::Medium,
            "https://api.moonshot.cn/v1",
            0.8,
        );
        assert_eq!(kimi_pro["reasoning_effort"], "high");

        let minimax = body_for(
            "MiniMax-M4",
            ThinkingEffort::High,
            "https://api.minimax.cn/v1",
            0.8,
        );
        assert!(minimax.get("temperature").is_none());
        assert_eq!(minimax["thinking"]["type"], "adaptive");
        assert_eq!(minimax["reasoning_effort"], "high");

        let glm = body_for(
            "glm-5.4",
            ThinkingEffort::Off,
            "https://open.bigmodel.cn/api/paas/v4",
            0.8,
        );
        assert_eq!(glm["thinking"]["type"], "enabled");
        assert_eq!(glm["reasoning_effort"], "low");

        let qwen = body_for(
            "qwen4-max",
            ThinkingEffort::Off,
            "https://dashscope.aliyuncs.com/compatible-mode/v1",
            2.0,
        );
        assert_eq!(qwen["enable_thinking"], serde_json::json!(false));
        assert!(qwen["temperature"].as_f64().unwrap_or(2.0) < 2.0);

        let gpt = body_for(
            "gpt-6.3-astra",
            ThinkingEffort::Low,
            "https://api.openai.com/v1",
            0.8,
        );
        assert!(gpt.get("temperature").is_none());
        assert_eq!(gpt["reasoning_effort"], "low");
    }
}
