use std::path::Path;
use std::time::Duration;

use base64::Engine;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatHistoryTurn {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub provider_id: String,
    pub model: String,
    #[serde(default)]
    pub system_prompt: String,
    pub user_prompt: String,
    #[serde(default)]
    pub image_paths: Vec<String>,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub history: Vec<ChatHistoryTurn>,
    #[serde(default)]
    pub temperature: Option<f32>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatResponse {
    pub reply: String,
    pub model: String,
    pub image_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    #[serde(default)]
    pub cancelled: bool,
}

/// 拆分模型正文中内联的 `<think>...</think>` 思考段，返回 `(提取出的思考文本, 干净正文)`。
pub fn split_think_blocks(raw: &str) -> (String, String) {
    let mut reasoning_parts = Vec::new();
    let mut visible = String::with_capacity(raw.len());
    let mut cursor = raw;

    while let Some(start) = cursor.find("<think>") {
        visible.push_str(&cursor[..start]);
        let after_open = &cursor[start + "<think>".len()..];
        if let Some(end) = after_open.find("</think>") {
            let thought = after_open[..end].trim();
            if !thought.is_empty() {
                reasoning_parts.push(thought.to_string());
            }
            cursor = &after_open[end + "</think>".len()..];
        } else {
            let thought = after_open.trim();
            if !thought.is_empty() {
                reasoning_parts.push(thought.to_string());
            }
            cursor = "";
            break;
        }
    }
    visible.push_str(cursor);
    (reasoning_parts.join("\n\n"), visible.trim().to_string())
}

pub fn chat_endpoint(base_url: &str) -> String {
    format!("{}/chat/completions", crate::image_client::api_prefix(base_url))
}

pub(crate) fn file_to_data_url(path: &str) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("无法读取参考图（{path}）：{e}"))?;
    let mime = match Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        _ => "image/png",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

pub(crate) fn canvas_chat_image_data_url(path: &str, cache_dir: &Path) -> Result<String, String> {
    const LARGE_IMAGE_BYTES: u64 = 8 * 1024 * 1024;
    const MAX_IMAGE_EDGE: u32 = 2048;

    let source = Path::new(path);
    if let Ok(metadata) = source.metadata()
        && metadata.len() > LARGE_IMAGE_BYTES
        && let Ok(preview) = crate::assets::canvas_preview(source, cache_dir, MAX_IMAGE_EDGE)
    {
        return Ok(preview.data_url);
    }
    file_to_data_url(path)
}

pub fn build_multimodal_messages(
    system_prompt: &str,
    history: &[ChatHistoryTurn],
    user_prompt: &str,
    image_data_urls: &[String],
) -> Vec<serde_json::Value> {
    let mut messages = Vec::new();
    if !system_prompt.trim().is_empty() {
        messages.push(serde_json::json!({
            "role": "system",
            "content": system_prompt.trim(),
        }));
    }

    for turn in history {
        let role = match turn.role.trim() {
            "assistant" => "assistant",
            "user" => "user",
            _ => continue,
        };
        let content = turn.content.trim();
        if content.is_empty() {
            continue;
        }
        messages.push(serde_json::json!({
            "role": role,
            "content": content,
        }));
    }

    if image_data_urls.is_empty() {
        messages.push(serde_json::json!({
            "role": "user",
            "content": user_prompt.trim(),
        }));
    } else {
        let mut parts = vec![serde_json::json!({
            "type": "text",
            "text": user_prompt.trim(),
        })];
        for url in image_data_urls {
            parts.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": url },
            }));
        }
        messages.push(serde_json::json!({
            "role": "user",
            "content": parts,
        }));
    }
    messages
}

#[cfg(test)]
pub fn build_chat_payload(
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    image_data_urls: &[String],
) -> serde_json::Value {
    serde_json::json!({
        "model": model.trim(),
        "messages": build_multimodal_messages(system_prompt, &[], user_prompt, image_data_urls),
    })
}

#[derive(Deserialize)]
struct CompletionEnvelope {
    choices: Vec<ChoiceItem>,
}

#[derive(Deserialize)]
struct ChoiceItem {
    message: ChoiceMessage,
}

#[derive(Deserialize)]
struct ChoiceMessage {
    content: Option<String>,
    #[serde(default)]
    reasoning_content: Option<String>,
    #[serde(default)]
    reasoning: Option<String>,
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: Option<ErrorDetail>,
}

#[derive(Deserialize)]
struct ErrorDetail {
    message: Option<String>,
}

pub fn complete_with_options(
    base_url: &str,
    api_key: &str,
    input: &ChatRequest,
) -> Result<ChatResponse, String> {
    if input.user_prompt.trim().is_empty() {
        return Err("用户要求不能为空".into());
    }
    if input.model.trim().is_empty() {
        return Err("请选择对话模型".into());
    }
    let mut data_urls = Vec::with_capacity(input.image_paths.len());
    for p in &input.image_paths {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            data_urls.push(file_to_data_url(trimmed)?);
        }
    }
    let messages = build_multimodal_messages(
        &input.system_prompt,
        &input.history,
        &input.user_prompt,
        &data_urls,
    );
    let mut payload = serde_json::json!({
        "model": input.model.trim(),
        "messages": messages,
    });
    if let Some(obj) = payload.as_object_mut() {
        if let Some(temp) = input.temperature.filter(|t| t.is_finite()) {
            obj.insert("temperature".into(), serde_json::json!(temp.clamp(0.0, 2.0)));
        }
        if let Some(max_t) = input.max_tokens.filter(|&m| m > 0) {
            obj.insert("max_tokens".into(), serde_json::json!(max_t));
        }
    }
    let client = Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;

    let resp = client
        .post(chat_endpoint(base_url))
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .map_err(|e| format!("对话请求失败：{e}"))?;

    let status = resp.status();
    let text = resp.text().map_err(|e| format!("读取对话响应失败：{e}"))?;
    if !status.is_success() {
        if let Ok(env) = serde_json::from_str::<ErrorEnvelope>(&text)
            && let Some(msg) = env.error.and_then(|d| d.message)
        {
            return Err(format!("对话接口返回 {}：{msg}", status.as_u16()));
        }
        let snippet: String = text.chars().take(200).collect();
        return Err(format!("对话接口返回 {}：{snippet}", status.as_u16()));
    }

    let parsed: CompletionEnvelope =
        serde_json::from_str(&text).map_err(|e| format!("解析对话响应失败：{e}"))?;
    let msg = parsed.choices.into_iter().next().map(|c| c.message);
    let raw_content = msg
        .as_ref()
        .and_then(|m| m.content.as_deref())
        .unwrap_or_default();
    let explicit_reasoning = msg
        .as_ref()
        .and_then(|m| m.reasoning_content.as_deref().or(m.reasoning.as_deref()))
        .unwrap_or_default()
        .trim()
        .to_string();
    let (inline_reasoning, reply) = split_think_blocks(raw_content);
    let reasoning = [explicit_reasoning, inline_reasoning]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    if reply.is_empty() && reasoning.is_empty() {
        return Err("模型返回内容为空".into());
    }
    Ok(ChatResponse {
        reply,
        model: input.model.trim().to_string(),
        image_count: data_urls.len(),
        reasoning: (!reasoning.is_empty()).then_some(reasoning),
        cancelled: false,
    })
}

#[cfg(test)]
#[allow(dead_code)]
pub fn complete(
    base_url: &str,
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    image_paths: &[String],
) -> Result<ChatResponse, String> {
    let request = ChatRequest {
        provider_id: String::new(),
        model: model.to_string(),
        system_prompt: system_prompt.to_string(),
        user_prompt: user_prompt.to_string(),
        image_paths: image_paths.to_vec(),
        run_id: None,
        history: Vec::new(),
        temperature: None,
        max_tokens: None,
    };
    complete_with_options(base_url, api_key, &request)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_chat_sends_a_smaller_copy_of_a_large_reference() {
        let root = std::env::temp_dir().join(format!("xm-chat-image-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("reference.png");
        let cache_dir = root.join("cache");
        let image = image::RgbImage::from_pixel(3072, 1536, image::Rgb([220, 170, 20]));
        image.save(&path).unwrap();
        let path_text = path.to_str().unwrap();

        let original_url = file_to_data_url(path_text).unwrap();
        assert_eq!(
            canvas_chat_image_data_url(path_text, &cache_dir).unwrap(),
            original_url
        );

        let large_size = 12 * 1024 * 1024;
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(large_size)
            .unwrap();
        let resized_url = canvas_chat_image_data_url(path_text, &cache_dir).unwrap();
        let encoded = resized_url.strip_prefix("data:image/jpeg;base64,").unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .unwrap();
        let resized = image::load_from_memory(&bytes).unwrap();

        assert_eq!((resized.width(), resized.height()), (2048, 1024));
        assert!(resized_url.len() < 1024 * 1024);
        assert_eq!(path.metadata().unwrap().len(), large_size);
        assert_eq!(image::image_dimensions(&path).unwrap(), (3072, 1536));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn builds_text_and_multimodal_payloads() {
        assert_eq!(
            chat_endpoint("https://api.deepseek.com"),
            "https://api.deepseek.com/v1/chat/completions"
        );
        let text_only = build_chat_payload("deepseek-chat", "你是助手", "你好", &[]);
        assert_eq!(text_only["messages"].as_array().unwrap().len(), 2);
        assert_eq!(text_only["messages"][1]["content"], "你好");

        let mm = build_chat_payload(
            "gpt-4o",
            "",
            "把图1相框换成图2相框",
            &["data:image/png;base64,AAA".into()],
        );
        assert_eq!(mm["messages"].as_array().unwrap().len(), 1);
        assert_eq!(mm["messages"][0]["content"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn builds_history_and_splits_think_blocks() {
        let messages = build_multimodal_messages(
            "系统规则",
            &[
                ChatHistoryTurn { role: "user".into(), content: "第一轮".into() },
                ChatHistoryTurn { role: "assistant".into(), content: "第一轮回答".into() },
                ChatHistoryTurn { role: "system".into(), content: "应忽略".into() },
            ],
            "第二轮追问",
            &[],
        );
        assert_eq!(messages.len(), 4);
        assert_eq!(messages[1]["role"], "user");
        assert_eq!(messages[2]["role"], "assistant");
        assert_eq!(messages[3]["content"], "第二轮追问");

        let (thought, body) = split_think_blocks("<think>先分析图1光影</think>\n最终中文提示词");
        assert_eq!(thought, "先分析图1光影");
        assert_eq!(body, "最终中文提示词");
    }
}
