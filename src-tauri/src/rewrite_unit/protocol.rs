use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::{SlotUpdate, WritebackSlotRole};

const UNIT_RESPONSE_FORMAT: &str =
    r#"{"rewriteUnitId":"...","updates":[{"slotId":"...","text":"..."}]}"#;
const BATCH_RESPONSE_FORMAT: &str = r#"{"batchId":"...","results":[{"rewriteUnitId":"...","updates":[{"slotId":"...","text":"..."}]}]}"#;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RewriteUnitSlot {
    pub slot_id: String,
    pub text: String,
    #[serde(default)]
    pub separator_after: String,
    pub editable: bool,
    pub role: WritebackSlotRole,
}

impl RewriteUnitSlot {
    #[cfg(test)]
    pub fn editable(slot_id: &str, text: &str) -> Self {
        Self {
            slot_id: slot_id.to_string(),
            text: text.to_string(),
            separator_after: String::new(),
            editable: true,
            role: WritebackSlotRole::EditableText,
        }
    }

    #[cfg(test)]
    pub fn locked(slot_id: &str, text: &str, role: WritebackSlotRole) -> Self {
        Self {
            slot_id: slot_id.to_string(),
            text: text.to_string(),
            separator_after: String::new(),
            editable: false,
            role,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RewriteUnitRequest {
    pub rewrite_unit_id: String,
    pub format: String,
    pub display_text: String,
    pub slots: Vec<RewriteUnitSlot>,
}

impl RewriteUnitRequest {
    pub fn new(rewrite_unit_id: &str, format: &str, slots: Vec<RewriteUnitSlot>) -> Self {
        // 预计算容量，避免 collect() 多次重分配和 per-slot format!() 中间分配
        let cap: usize = slots
            .iter()
            .map(|s| s.text.len() + s.separator_after.len())
            .sum();
        let mut display_text = String::with_capacity(cap);
        for slot in &slots {
            display_text.push_str(&slot.text);
            display_text.push_str(&slot.separator_after);
        }
        Self {
            rewrite_unit_id: rewrite_unit_id.to_string(),
            format: format.to_string(),
            display_text,
            slots,
        }
    }

    pub fn system_prompt(&self, style_prompt: &str) -> String {
        format!(
            "{}你是文档改写助手。请只返回 JSON，格式必须为 {UNIT_RESPONSE_FORMAT}。\
             只能改写 editable=true 的 slot；locked slot 只能用于理解上下文，不能出现在 updates 中。\
             每个含文字的 editable=true 的 slot_id 都必须在 updates 中出现且只出现一次。\
             slot 中的 separatorAfter 表示原文换行/段落边界，只能用于理解结构，不能试图改动它，也不要并入 text。\
             text 字段只放改写后的正文，不要带“修改后：”“改写后：”等标签或任何说明。\
             必须原样返回 rewriteUnitId，不要输出解释或 Markdown 代码块。",
            style_instruction_block(style_prompt)
        )
    }

    pub fn user_prompt(&self) -> String {
        let payload =
            serde_json::to_string_pretty(self).expect("rewrite unit request should serialize");
        format!("请基于以下改写单元生成 JSON 结果：\n{payload}")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RewriteBatchRequest {
    pub batch_id: String,
    pub format: String,
    pub units: Vec<RewriteUnitRequest>,
}

impl RewriteBatchRequest {
    pub fn new(batch_id: &str, format: &str, units: Vec<RewriteUnitRequest>) -> Self {
        Self {
            batch_id: batch_id.to_string(),
            format: format.to_string(),
            units,
        }
    }

    pub fn system_prompt(&self, style_prompt: &str) -> String {
        format!(
            "{}你是文档批量改写助手。请只返回 JSON，格式必须为 {BATCH_RESPONSE_FORMAT}。\
             必须原样返回 batchId。results 的数量必须与输入 units 数量一致，顺序与输入 units 顺序完全一致，并原样返回每个 rewriteUnitId。\
             每个结果只能改写本 unit 中 editable=true 的 slot；locked slot 只能用于理解上下文，不能出现在 updates 中。\
             每个含文字的 editable=true 的 slot_id 都必须出现在该 unit 的 updates 中且只出现一次。\
             slot 中的 separatorAfter 表示原文换行/段落边界，只能用于理解结构，不能试图改动它，也不要并入 text。\
             text 字段只放改写后的正文，不要带“修改后：”“改写后：”等标签或任何说明。\
             不要输出解释、注释或 Markdown 代码块。",
            style_instruction_block(style_prompt)
        )
    }

    pub fn user_prompt(&self) -> String {
        let payload =
            serde_json::to_string_pretty(self).expect("rewrite batch request should serialize");
        format!("请基于以下改写批次生成 JSON 结果：\n{payload}")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RewriteUnitResponse {
    pub rewrite_unit_id: String,
    pub updates: Vec<SlotUpdate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RewriteBatchResponse {
    pub batch_id: String,
    pub results: Vec<RewriteUnitResponse>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRewriteUnitResponse {
    rewrite_unit_id: String,
    #[serde(default)]
    updates: Vec<RawSlotUpdate>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRewriteBatchResponse {
    batch_id: String,
    #[serde(default)]
    results: Vec<RawRewriteUnitResponse>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSlotUpdate {
    slot_id: String,
    text: String,
}

pub fn parse_rewrite_unit_response(
    request: &RewriteUnitRequest,
    raw: &str,
) -> Result<RewriteUnitResponse, String> {
    let parsed = parse_raw_response(raw)?;
    validate_rewrite_unit_id(request, &parsed)?;
    validate_slot_updates(request, &parsed.updates)?;
    validate_required_editable_slots(request, &parsed.updates)?;

    Ok(RewriteUnitResponse {
        rewrite_unit_id: parsed.rewrite_unit_id,
        updates: parsed
            .updates
            .into_iter()
            .map(|update| SlotUpdate::new(&update.slot_id, &update.text))
            .collect(),
    })
}

pub fn parse_rewrite_batch_response(
    request: &RewriteBatchRequest,
    raw: &str,
) -> Result<RewriteBatchResponse, String> {
    let parsed = parse_raw_batch_response(raw)?;
    validate_batch_id(request, &parsed)?;
    validate_batch_results(request, &parsed.results)?;

    Ok(RewriteBatchResponse {
        batch_id: parsed.batch_id,
        results: parsed
            .results
            .into_iter()
            .map(|result| RewriteUnitResponse {
                rewrite_unit_id: result.rewrite_unit_id,
                updates: result
                    .updates
                    .into_iter()
                    .map(|update| SlotUpdate::new(&update.slot_id, &update.text))
                    .collect(),
            })
            .collect(),
    })
}

fn style_instruction_block(style_prompt: &str) -> String {
    let trimmed = style_prompt.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    format!(
        "【改写风格与规则（用户选择的提示词模板）】\n{trimmed}\n\n\
         【最高优先级执行要求（覆盖上面模板中的输出格式、标签或附加说明要求）】\n\
         只应用上面模板的改写思路与语言风格；上面模板中凡涉及“标记为修改后/改写后”“输出所做更改”“输出分析过程”“先给说明再给结果”等格式要求一律忽略，只把最终改写后的正文文本写入对应槽位的 text 字段。\n\n"
    )
}

fn parses_as_json_object(candidate: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(candidate)
        .map(|value| value.is_object())
        .unwrap_or(false)
}

pub(crate) fn extract_json_object_str(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if parses_as_json_object(trimmed) {
        return Some(trimmed);
    }

    let bytes = trimmed.as_bytes();
    let len = bytes.len();
    let mut attempts = 0usize;

    for start in 0..len {
        if bytes[start] != b'{' {
            continue;
        }
        attempts += 1;
        if attempts > 64 {
            break;
        }

        let mut depth = 0usize;
        let mut in_string = false;
        let mut escaped = false;
        let mut index = start;

        while index < len {
            let byte = bytes[index];
            if in_string {
                if escaped {
                    escaped = false;
                } else if byte == b'\\' {
                    escaped = true;
                } else if byte == b'"' {
                    in_string = false;
                }
            } else if byte == b'"' {
                in_string = true;
            } else if byte == b'{' {
                depth += 1;
            } else if byte == b'}' {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    let candidate = &trimmed[start..=index];
                    if parses_as_json_object(candidate) {
                        return Some(candidate);
                    }
                    break;
                }
            }
            index += 1;
        }
    }

    None
}

fn parse_raw_response(raw: &str) -> Result<RawRewriteUnitResponse, String> {
    let json_text = extract_json_object_str(raw)
        .ok_or_else(|| "改写单元返回不是合法 JSON：未找到合法的 JSON 对象。".to_string())?;
    serde_json::from_str(json_text).map_err(|error| format!("改写单元返回不是合法 JSON：{error}"))
}

fn parse_raw_batch_response(raw: &str) -> Result<RawRewriteBatchResponse, String> {
    let json_text = extract_json_object_str(raw)
        .ok_or_else(|| "改写批次返回不是合法 JSON：未找到合法的 JSON 对象。".to_string())?;
    serde_json::from_str(json_text).map_err(|error| format!("改写批次返回不是合法 JSON：{error}"))
}

fn slot_has_word_characters(text: &str) -> bool {
    text.chars().any(|ch| ch.is_alphanumeric())
}

fn validate_required_editable_slots(
    request: &RewriteUnitRequest,
    updates: &[RawSlotUpdate],
) -> Result<(), String> {
    let missing = request
        .slots
        .iter()
        .filter(|slot| {
            slot.editable
                && slot_has_word_characters(&slot.text)
                && !updates
                    .iter()
                    .any(|update| update.slot_id == slot.slot_id)
        })
        .map(|slot| slot.slot_id.as_str())
        .collect::<Vec<_>>();

    if missing.is_empty() {
        return Ok(());
    }
    Err(format!(
        "模型未返回全部待改写槽位（缺失 slot_id：{}）。",
        missing.join(", ")
    ))
}

fn validate_rewrite_unit_id(
    request: &RewriteUnitRequest,
    response: &RawRewriteUnitResponse,
) -> Result<(), String> {
    if response.rewrite_unit_id == request.rewrite_unit_id {
        return Ok(());
    }
    Err(format!(
        "rewriteUnitId 不匹配：期望 {}，实际 {}。",
        request.rewrite_unit_id, response.rewrite_unit_id
    ))
}

fn validate_slot_updates(
    request: &RewriteUnitRequest,
    updates: &[RawSlotUpdate],
) -> Result<(), String> {
    let slot_permissions = request
        .slots
        .iter()
        .map(|slot| (slot.slot_id.as_str(), slot.editable))
        .collect::<HashMap<_, _>>();
    let mut seen = HashSet::new();

    for update in updates {
        validate_single_slot_update(&slot_permissions, &mut seen, update)?;
    }

    Ok(())
}

fn validate_batch_id(
    request: &RewriteBatchRequest,
    response: &RawRewriteBatchResponse,
) -> Result<(), String> {
    if response.batch_id == request.batch_id {
        return Ok(());
    }
    Err(format!(
        "batchId 不匹配：期望 {}，实际 {}。",
        request.batch_id, response.batch_id
    ))
}

fn validate_batch_results(
    request: &RewriteBatchRequest,
    results: &[RawRewriteUnitResponse],
) -> Result<(), String> {
    if request.units.len() != results.len() {
        return Err(format!(
            "results 数量不匹配：期望 {}，实际 {}。",
            request.units.len(),
            results.len()
        ));
    }

    for (unit, result) in request.units.iter().zip(results.iter()) {
        validate_rewrite_unit_id(unit, result)?;
        validate_slot_updates(unit, &result.updates)?;
        validate_required_editable_slots(unit, &result.updates)?;
    }

    Ok(())
}

fn validate_single_slot_update(
    slot_permissions: &HashMap<&str, bool>,
    seen: &mut HashSet<String>,
    update: &RawSlotUpdate,
) -> Result<(), String> {
    let editable = slot_permissions
        .get(update.slot_id.as_str())
        .ok_or_else(|| format!("未知 slot_id：{}。", update.slot_id))?;
    if !editable {
        return Err(format!("locked slot 不允许修改：{}。", update.slot_id));
    }
    if !seen.insert(update.slot_id.clone()) {
        return Err(format!("slot_id 重复：{}。", update.slot_id));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{parse_rewrite_unit_response, RewriteUnitRequest, RewriteUnitSlot};
    use crate::rewrite_unit::{RewriteBatchRequest, WritebackSlotRole};

    #[test]
    fn system_prompt_injects_style_prompt_with_priority_override() {
        let request = RewriteUnitRequest::new(
            "unit-1",
            "plainText",
            vec![RewriteUnitSlot::editable("s1", "正文")],
        );
        let prompt = request.system_prompt("去 AI 味，少用三段式");
        assert!(prompt.contains("去 AI 味，少用三段式"));
        assert!(prompt.contains("最高优先级"));
        assert!(prompt.contains("text 字段"));

        let plain = request.system_prompt("");
        assert!(!plain.contains("用户选择的提示词模板"));

        let batch = RewriteBatchRequest::new(
            "batch-1",
            "plainText",
            vec![RewriteUnitRequest::new(
                "unit-1",
                "plainText",
                vec![RewriteUnitSlot::editable("s1", "正文")],
            )],
        );
        assert!(batch.system_prompt("简洁自然").contains("简洁自然"));
    }

    #[test]
    fn parses_fenced_and_prose_wrapped_json_responses() {
        let request = RewriteUnitRequest::new(
            "unit-1",
            "plainText",
            vec![RewriteUnitSlot::editable("s1", "第一句。")],
        );
        let fenced = "```json\n{\"rewriteUnitId\":\"unit-1\",\"updates\":[{\"slotId\":\"s1\",\"text\":\"改写后。\"}]}\n```";
        let parsed = parse_rewrite_unit_response(&request, fenced).expect("parse fenced json");
        assert_eq!(parsed.updates[0].text, "改写后。");

        let wrapped = "以下是结果：\n{\"rewriteUnitId\":\"unit-1\",\"updates\":[{\"slotId\":\"s1\",\"text\":\"含 } 引号 \\\" 文本\"}]}\n以上。";
        let parsed2 = parse_rewrite_unit_response(&request, wrapped).expect("parse wrapped json");
        assert!(parsed2.updates[0].text.contains('}'));
    }

    #[test]
    fn rejects_missing_text_slots_but_allows_punctuation_only_omission() {
        let request = RewriteUnitRequest::new(
            "unit-1",
            "plainText",
            vec![
                RewriteUnitSlot::editable("s1", "正文内容"),
                RewriteUnitSlot::editable("s2", "，"),
                RewriteUnitSlot::editable("s3", "第二句正文"),
            ],
        );
        let partial = "{\"rewriteUnitId\":\"unit-1\",\"updates\":[{\"slotId\":\"s1\",\"text\":\"改写\"}]}";
        assert!(parse_rewrite_unit_response(&request, partial).is_err());

        let complete = "{\"rewriteUnitId\":\"unit-1\",\"updates\":[{\"slotId\":\"s1\",\"text\":\"改写\"},{\"slotId\":\"s3\",\"text\":\"第二句改写\"}]}";
        assert!(parse_rewrite_unit_response(&request, complete).is_ok());
    }

    #[test]
    fn rewrite_unit_request_display_text_preserves_slot_separators() {
        let request = super::RewriteUnitRequest::new(
            "unit-1",
            "markdown",
            vec![
                RewriteUnitSlot {
                    slot_id: "slot-1".to_string(),
                    text: "# ".to_string(),
                    separator_after: String::new(),
                    editable: false,
                    role: WritebackSlotRole::SyntaxToken,
                },
                RewriteUnitSlot {
                    slot_id: "slot-2".to_string(),
                    text: "标题".to_string(),
                    separator_after: "\n".to_string(),
                    editable: true,
                    role: WritebackSlotRole::EditableText,
                },
                RewriteUnitSlot {
                    slot_id: "slot-3".to_string(),
                    text: "正文".to_string(),
                    separator_after: String::new(),
                    editable: true,
                    role: WritebackSlotRole::EditableText,
                },
            ],
        );

        assert_eq!(request.display_text, "# 标题\n正文");
    }
}
