use std::path::Path;
use std::time::Duration;

use base64::Engine;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};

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
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatResponse {
    pub reply: String,
    pub model: String,
    pub image_count: usize,
}

pub fn chat_endpoint(base_url: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    if base.ends_with("/v1") {
        format!("{base}/chat/completions")
    } else {
        format!("{base}/v1/chat/completions")
    }
}

fn file_to_data_url(path: &str) -> Result<String, String> {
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

pub fn build_chat_payload(
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    image_data_urls: &[String],
) -> serde_json::Value {
    let mut messages = Vec::new();
    if !system_prompt.trim().is_empty() {
        messages.push(serde_json::json!({
            "role": "system",
            "content": system_prompt.trim(),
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

    serde_json::json!({
        "model": model.trim(),
        "messages": messages,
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
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: Option<ErrorDetail>,
}

#[derive(Deserialize)]
struct ErrorDetail {
    message: Option<String>,
}

pub fn complete(
    base_url: &str,
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    image_paths: &[String],
) -> Result<ChatResponse, String> {
    if user_prompt.trim().is_empty() {
        return Err("用户要求不能为空".into());
    }
    if model.trim().is_empty() {
        return Err("请选择对话模型".into());
    }
    let mut data_urls = Vec::with_capacity(image_paths.len());
    for p in image_paths {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            data_urls.push(file_to_data_url(trimmed)?);
        }
    }
    let payload = build_chat_payload(model, system_prompt, user_prompt, &data_urls);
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
    let reply = parsed
        .choices
        .into_iter()
        .next()
        .and_then(|c| c.message.content)
        .unwrap_or_default()
        .trim()
        .to_string();
    if reply.is_empty() {
        return Err("模型返回内容为空".into());
    }
    Ok(ChatResponse {
        reply,
        model: model.trim().to_string(),
        image_count: data_urls.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
