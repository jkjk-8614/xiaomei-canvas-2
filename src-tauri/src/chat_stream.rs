use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use reqwest::blocking::Client;
use serde_json::{json, Value};

use crate::chat_sessions::ChatUsage;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct StreamOutcome {
    pub content: String,
    pub usage: ChatUsage,
    pub cancelled: bool,
    pub error: Option<String>,
}

/// 把会话历史转换为 OpenAI 兼容的 messages 数组；用户消息带图片时使用多模态 parts。
pub fn build_messages(
    system_prompt: &str,
    history: &[crate::chat_sessions::HistoryMessage],
) -> Result<Vec<Value>, String> {
    let mut messages = Vec::new();
    if !system_prompt.trim().is_empty() {
        messages.push(json!({ "role": "system", "content": system_prompt.trim() }));
    }
    for turn in history {
        if turn.content.trim().is_empty() && turn.attachments.is_empty() {
            continue;
        }
        if turn.role == "user" && !turn.attachments.is_empty() {
            let mut parts = vec![json!({ "type": "text", "text": turn.content.trim() })];
            for path in &turn.attachments {
                let trimmed = path.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let data_url = crate::chat_client::file_to_data_url(trimmed)?;
                parts.push(json!({ "type": "image_url", "image_url": { "url": data_url } }));
            }
            messages.push(json!({ "role": "user", "content": parts }));
        } else {
            messages.push(json!({ "role": turn.role, "content": turn.content.trim() }));
        }
    }
    Ok(messages)
}

fn error_message(body: &str, status: u16) -> String {
    #[derive(serde::Deserialize)]
    struct Envelope {
        error: Option<Detail>,
    }
    #[derive(serde::Deserialize)]
    struct Detail {
        message: Option<String>,
    }
    if let Ok(env) = serde_json::from_str::<Envelope>(body)
        && let Some(msg) = env.error.and_then(|d| d.message)
    {
        return format!("对话接口返回 {status}：{msg}");
    }
    let snippet: String = body.trim().chars().take(200).collect();
    if snippet.is_empty() {
        format!("对话接口返回 {status}")
    } else {
        format!("对话接口返回 {status}：{snippet}")
    }
}

fn delta_text(delta: &Value) -> String {
    match delta.get("content") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| part.get("text").and_then(|t| t.as_str()))
            .collect::<String>(),
        _ => String::new(),
    }
}

fn usage_from(value: &Value) -> ChatUsage {
    let read = |key: &str| value.get(key).and_then(|v| v.as_i64()).unwrap_or(0);
    let prompt = read("prompt_tokens");
    let completion = read("completion_tokens");
    let total = read("total_tokens");
    ChatUsage {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: if total == 0 { prompt + completion } else { total },
    }
}

/// 逐行消费 SSE 响应；取消或出错时保留已生成的内容。
pub fn consume_stream<R: BufRead>(
    reader: R,
    cancel: &AtomicBool,
    on_delta: &mut dyn FnMut(&str) -> bool,
) -> StreamOutcome {
    let mut outcome = StreamOutcome::default();
    for line in reader.lines() {
        if cancel.load(Ordering::Relaxed) {
            outcome.cancelled = true;
            break;
        }
        let line = match line {
            Ok(line) => line,
            Err(err) => {
                outcome.error = Some(format!("读取流式响应失败：{err}"));
                break;
            }
        };
        let line = line.trim();
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        let data = data.trim();
        if data.is_empty() {
            continue;
        }
        if data == "[DONE]" {
            break;
        }
        let Ok(chunk) = serde_json::from_str::<Value>(data) else {
            continue;
        };
        if let Some(err) = chunk.get("error") {
            let message = err
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("模型返回错误");
            outcome.error = Some(message.to_string());
            break;
        }
        if let Some(usage) = chunk.get("usage").filter(|u| !u.is_null()) {
            outcome.usage = usage_from(usage);
        }
        let Some(choices) = chunk.get("choices").and_then(|c| c.as_array()) else {
            continue;
        };
        for choice in choices {
            for key in ["delta", "message"] {
                if let Some(piece) = choice.get(key).map(delta_text).filter(|t| !t.is_empty()) {
                    outcome.content.push_str(&piece);
                    if !on_delta(&piece) {
                        outcome.cancelled = true;
                        return outcome;
                    }
                }
            }
        }
    }
    if cancel.load(Ordering::Relaxed) {
        outcome.cancelled = true;
    }
    outcome
}

pub fn stream_completion(
    base_url: &str,
    api_key: &str,
    model: &str,
    messages: Vec<Value>,
    cancel: &AtomicBool,
    on_delta: &mut dyn FnMut(&str) -> bool,
) -> Result<StreamOutcome, String> {
    if model.trim().is_empty() {
        return Err("请选择对话模型".into());
    }
    let payload = json!({
        "model": model.trim(),
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let send = |payload: &Value| {
        client
            .post(crate::chat_client::chat_endpoint(base_url))
            .bearer_auth(api_key)
            .json(payload)
            .send()
            .map_err(|e| format!("对话请求失败：{e}"))
    };

    let mut payload = payload;
    let mut resp = send(&payload)?;
    let mut status = resp.status();
    if status.as_u16() == 400 {
        let text = resp.text().unwrap_or_default();
        let lower = text.to_ascii_lowercase();
        if lower.contains("stream_options") || lower.contains("include_usage") {
            // 少数兼容网关不识别 stream_options，去掉后重试一次。
            if let Some(object) = payload.as_object_mut() {
                object.remove("stream_options");
            }
            resp = send(&payload)?;
            status = resp.status();
            if !status.is_success() {
                let text = resp.text().unwrap_or_default();
                return Err(error_message(&text, status.as_u16()));
            }
        } else {
            return Err(error_message(&text, 400));
        }
    } else if !status.is_success() {
        let text = resp.text().unwrap_or_default();
        return Err(error_message(&text, status.as_u16()));
    }
    let reader = BufReader::new(resp);
    let mut outcome = consume_stream(reader, cancel, on_delta);
    if outcome.error.is_none() && !outcome.cancelled && outcome.content.trim().is_empty() {
        outcome.error = Some("模型返回内容为空".into());
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::sync::atomic::AtomicBool;

    fn sse(chunks: &[&str]) -> String {
        let mut text = String::new();
        for chunk in chunks {
            text.push_str("data: ");
            text.push_str(chunk);
            text.push_str("\n\n");
        }
        text.push_str("data: [DONE]\n\n");
        text
    }

    #[test]
    fn builds_history_with_system_prompt() {
        let messages = build_messages(
            "你是助手",
            &[crate::chat_sessions::HistoryMessage {
                role: "user".into(),
                content: "看图".into(),
                attachments: vec![],
            }],
        )
        .unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["role"], "system");
        assert_eq!(messages[1]["content"], "看图");
    }

    #[test]
    fn consumes_text_deltas_and_usage() {
        let body = sse(&[
            r#"{"choices":[{"delta":{"role":"assistant"}}]}"#,
            r#"{"choices":[{"delta":{"content":"你好"}}]}"#,
            r#"{"choices":[{"delta":{"content":"，世界"}}]}"#,
            r#"{"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":5,"total_tokens":12}}"#,
        ]);
        let cancel = AtomicBool::new(false);
        let mut pieces = String::new();
        let outcome = consume_stream(Cursor::new(body), &cancel, &mut |piece| {
            pieces.push_str(piece);
            true
        });
        assert_eq!(outcome.content, "你好，世界");
        assert_eq!(pieces, "你好，世界");
        assert_eq!(outcome.usage.total_tokens, 12);
        assert_eq!(outcome.usage.prompt_tokens, 7);
        assert!(outcome.error.is_none());
        assert!(!outcome.cancelled);
    }

    #[test]
    fn supports_array_content_and_errors() {
        let body = sse(&[r#"{"choices":[{"delta":{"content":[{"type":"text","text":"分镜"}]}}]}"#]);
        let cancel = AtomicBool::new(false);
        let outcome = consume_stream(Cursor::new(body), &cancel, &mut |_| true);
        assert_eq!(outcome.content, "分镜");

        let bad = "data: {\"error\":{\"message\":\"模型不可用\"}}\n\n";
        let outcome = consume_stream(Cursor::new(bad), &cancel, &mut |_| true);
        assert_eq!(outcome.error.as_deref(), Some("模型不可用"));
    }

    #[test]
    fn cancel_keeps_partial_content() {
        let body = sse(&[r#"{"choices":[{"delta":{"content":"第一段"}}]}"#]);
        let cancel = AtomicBool::new(false);
        let mut seen = 0;
        let outcome = consume_stream(Cursor::new(body), &cancel, &mut |_| {
            seen += 1;
            if seen == 1 {
                cancel.store(true, Ordering::Relaxed);
            }
            true
        });
        assert!(outcome.cancelled);
        assert_eq!(outcome.content, "第一段");
    }

    #[test]
    fn formats_http_errors() {
        assert_eq!(
            error_message(r#"{"error":{"message":"密钥无效"}}"#, 401),
            "对话接口返回 401：密钥无效"
        );
        assert_eq!(error_message("", 503), "对话接口返回 503");
    }

    #[test]
    fn streams_over_http_with_bearer_auth() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut request = String::new();
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    content_length = value.trim().parse().unwrap_or(0);
                }
                request.push_str(&line);
            }
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            request.push_str(&String::from_utf8_lossy(&body));
            let payload = "data: {\"choices\":[{\"delta\":{\"content\":\"流式\"}}]}\n\ndata: [DONE]\n\n";
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n{payload}",
                payload.len()
            )
            .unwrap();
            request
        });

        let cancel = AtomicBool::new(false);
        let outcome = stream_completion(
            &format!("http://{address}"),
            "test-key",
            "m1",
            vec![json!({ "role": "user", "content": "你好" })],
            &cancel,
            &mut |_| true,
        )
        .unwrap();
        assert_eq!(outcome.content, "流式");
        assert!(outcome.error.is_none());

        let request = server.join().unwrap().to_ascii_lowercase();
        assert!(request.starts_with("post /v1/chat/completions http/1.1"));
        assert!(request.contains("authorization: bearer test-key"));
        assert!(request.contains("\"stream\":true"));
        assert!(request.contains("你好"));
    }
}
