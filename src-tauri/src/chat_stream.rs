use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use reqwest::blocking::Client;
use serde_json::{Value, json};

use crate::chat_sessions::ChatUsage;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct StreamOutcome {
    pub content: String,
    pub reasoning: String,
    pub usage: ChatUsage,
    pub cancelled: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamChunk<'a> {
    Content(&'a str),
    Reasoning(&'a str),
}

#[derive(Debug, Clone, Copy, Default)]
pub struct StreamOptions {
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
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

pub(crate) fn completion_text(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| part.get("text").and_then(|t| t.as_str()))
            .collect::<String>(),
        _ => String::new(),
    }
}

pub(crate) fn completion_reasoning(message: &Value) -> String {
    for key in ["reasoning_content", "reasoning"] {
        match message.get(key) {
            Some(Value::String(text)) if !text.is_empty() => return text.clone(),
            Some(Value::Array(parts)) => {
                let text = parts
                    .iter()
                    .filter_map(|part| part.get("text").and_then(|t| t.as_str()))
                    .collect::<String>();
                if !text.is_empty() {
                    return text;
                }
            }
            _ => {}
        }
    }
    String::new()
}

fn usage_from(value: &Value) -> ChatUsage {
    let read = |key: &str| value.get(key).and_then(|v| v.as_i64()).unwrap_or(0);
    let prompt = read("prompt_tokens");
    let completion = read("completion_tokens");
    let total = read("total_tokens");
    ChatUsage {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: if total == 0 {
            prompt + completion
        } else {
            total
        },
    }
}

pub(crate) fn completion_error(chunk: &Value) -> Option<String> {
    if let Some(err) = chunk.get("error").filter(|err| !err.is_null()) {
        let message = err
            .get("message")
            .and_then(Value::as_str)
            .or_else(|| err.as_str())
            .unwrap_or("模型返回错误");
        return Some(message.to_string());
    }
    if let Some(code) = chunk.get("code").and_then(Value::as_i64)
        && code != 200
        && let Some(message) = chunk.get("msg").and_then(Value::as_str)
    {
        return Some(format!("对话接口返回错误（{code}）：{message}"));
    }
    None
}

fn apply_completion_chunk(
    chunk: &Value,
    outcome: &mut StreamOutcome,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> bool {
    if let Some(error) = completion_error(chunk) {
        outcome.error = Some(error);
        return false;
    }
    if let Some(usage) = chunk.get("usage").filter(|u| !u.is_null()) {
        outcome.usage = usage_from(usage);
    }
    let Some(choices) = chunk.get("choices").and_then(Value::as_array) else {
        return true;
    };
    for choice in choices {
        for node in ["delta", "message"]
            .into_iter()
            .filter_map(|key| choice.get(key))
        {
            let thought = completion_reasoning(node);
            if !thought.is_empty() {
                outcome.reasoning.push_str(&thought);
                if !on_chunk(StreamChunk::Reasoning(&thought)) {
                    outcome.cancelled = true;
                    return false;
                }
            }
            let piece = completion_text(node);
            if !piece.is_empty() {
                outcome.content.push_str(&piece);
                if !on_chunk(StreamChunk::Content(&piece)) {
                    outcome.cancelled = true;
                    return false;
                }
            }
        }
    }
    true
}

/// 逐行消费 SSE 响应，同时区分思考过程与正文；取消或出错时保留已生成的内容。
pub fn consume_stream_chunks<R: BufRead>(
    reader: R,
    cancel: &AtomicBool,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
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
        if !apply_completion_chunk(&chunk, &mut outcome, on_chunk) {
            break;
        }
    }
    if cancel.load(Ordering::Relaxed) {
        outcome.cancelled = true;
    }
    outcome
}

#[cfg(test)]
pub fn consume_stream<R: BufRead>(
    reader: R,
    cancel: &AtomicBool,
    on_delta: &mut dyn FnMut(&str) -> bool,
) -> StreamOutcome {
    consume_stream_chunks(reader, cancel, &mut |chunk| match chunk {
        StreamChunk::Content(text) => on_delta(text),
        StreamChunk::Reasoning(_) => true,
    })
}

pub fn stream_completion_with_options(
    base_url: &str,
    api_key: &str,
    model: &str,
    messages: Vec<Value>,
    options: StreamOptions,
    cancel: &AtomicBool,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> Result<StreamOutcome, String> {
    if model.trim().is_empty() {
        return Err("请选择对话模型".into());
    }
    let mut payload = json!({
        "model": model.trim(),
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    if let Some(obj) = payload.as_object_mut() {
        if let Some(temp) = options.temperature.filter(|t| t.is_finite()) {
            obj.insert("temperature".into(), json!(temp.clamp(0.0, 2.0)));
        }
        if let Some(max_t) = options.max_tokens.filter(|&m| m > 0) {
            obj.insert("max_tokens".into(), json!(max_t));
        }
    }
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
    let is_json = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|header| header.to_str().ok())
        .and_then(|header| header.split(';').next())
        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"));
    let reader = BufReader::new(resp);
    let mut outcome = if is_json {
        let mut outcome = StreamOutcome::default();
        let body = serde_json::from_reader::<_, Value>(reader);
        if cancel.load(Ordering::Relaxed) {
            outcome.cancelled = true;
        } else {
            match body {
                Ok(body) => {
                    apply_completion_chunk(&body, &mut outcome, on_chunk);
                }
                Err(err) => outcome.error = Some(format!("解析对话响应失败：{err}")),
            }
        }
        outcome
    } else {
        consume_stream_chunks(reader, cancel, on_chunk)
    };
    if outcome.error.is_none()
        && !outcome.cancelled
        && outcome.content.trim().is_empty()
        && outcome.reasoning.trim().is_empty()
    {
        outcome.error = Some("对话模型未返回内容，请重试或切换对话模型".into());
    }
    Ok(outcome)
}

pub fn stream_completion(
    base_url: &str,
    api_key: &str,
    model: &str,
    messages: Vec<Value>,
    cancel: &AtomicBool,
    on_delta: &mut dyn FnMut(&str) -> bool,
) -> Result<StreamOutcome, String> {
    stream_completion_with_options(
        base_url,
        api_key,
        model,
        messages,
        StreamOptions::default(),
        cancel,
        &mut |chunk| match chunk {
            StreamChunk::Content(text) => on_delta(text),
            StreamChunk::Reasoning(_) => true,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Read, Write};
    use std::net::TcpListener;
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
    fn consumes_reasoning_and_content_chunks() {
        let body = sse(&[
            r#"{"choices":[{"delta":{"reasoning_content":"先看图1材质"}}]}"#,
            r#"{"choices":[{"delta":{"reasoning_content":"，再匹配图2相框"}}]}"#,
            r#"{"choices":[{"delta":{"content":"最终提示词正文"}}]}"#,
        ]);
        let cancel = AtomicBool::new(false);
        let mut thoughts = String::new();
        let mut body_out = String::new();
        let outcome = consume_stream_chunks(Cursor::new(body), &cancel, &mut |chunk| {
            match chunk {
                StreamChunk::Reasoning(s) => thoughts.push_str(s),
                StreamChunk::Content(s) => body_out.push_str(s),
            }
            true
        });
        assert_eq!(outcome.reasoning, "先看图1材质，再匹配图2相框");
        assert_eq!(outcome.content, "最终提示词正文");
        assert_eq!(thoughts, outcome.reasoning);
        assert_eq!(body_out, outcome.content);
        assert!(!outcome.cancelled);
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

    fn serve_completion(
        content_type: &'static str,
        payload: &'static str,
    ) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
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
            request.push_str("\r\n");
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            request.push_str(&String::from_utf8_lossy(&body));
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\r\n{payload}",
                payload.len()
            )
            .unwrap();
            request
        });
        (format!("http://{address}"), server)
    }

    #[test]
    fn streams_over_http_with_bearer_auth() {
        let (url, server) = serve_completion(
            "text/event-stream",
            "data: {\"choices\":[{\"delta\":{\"content\":\"流式\"}}]}\n\ndata: [DONE]\n\n",
        );

        let cancel = AtomicBool::new(false);
        let outcome = stream_completion(
            &url,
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

    #[test]
    fn reads_sse_screen_plan_returned_to_non_streaming_request() {
        let (url, server) = serve_completion(
            "application/json",
            concat!(
                "\u{feff}\r\n: keep-alive\r\n\r\n",
                r#"data: {"choices":[{"delta":{"reasoning_content":"规划布局"}}]}"#,
                "\r\n\r\n",
                r#"data: {"choices":[{"delta":{"content":"[{\"headline\":\"第一屏\","}}]}"#,
                "\r\n\r\n",
                r#"data: {"choices":[{"delta":{"content":"\"prompt\":\"商品主视觉\"}]"}}]}"#,
                "\r\n\r\ndata: [DONE]\r\n\r\n",
            ),
        );
        let response =
            crate::chat_client::complete(&url, "test-key", "m1", "", "分屏", &[]).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&response.reply).unwrap(),
            json!([{"headline": "第一屏", "prompt": "商品主视觉"}])
        );
        assert_eq!(response.reasoning.as_deref(), Some("规划布局"));
        assert!(server.join().unwrap().contains("\"stream\":false"));
    }

    #[test]
    fn reverse_prompt_reads_streamed_text_and_rejects_gateway_pages() {
        use crate::chat_client::{ChatImages, complete_with_timeout};
        let root = std::env::temp_dir().join(format!("xm-reverse-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("sample.png");
        image::RgbImage::new(64, 64).save(&path).unwrap();
        let input = serde_json::from_value(json!({
            "providerId": "test", "model": "vision", "userPrompt": "反推", "imagePaths": [path]
        })).unwrap();
        for (mime, body) in [
            ("text/event-stream", "data: {\"choices\":[{\"delta\":{\"content\":\"黑色方块\"}}]}\n\ndata: [DONE]\n\n"),
            ("text/html", "<html>gateway</html>"),
        ] {
            let (url, server) = serve_completion(mime, body);
            let result = complete_with_timeout(
                &url, "test-key", &input, Some(ChatImages::Reverse(&root)), Duration::from_secs(5),
            );
            let request = server.join().unwrap();
            assert!(request.contains("data:image/png;base64,"));
            if mime == "text/html" {
                assert!(result.unwrap_err().contains("返回了网页"));
            } else {
                assert_eq!(result.unwrap().reply, "黑色方块");
            }
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sends_bounded_previews_for_screen_plan_references() {
        let root = std::env::temp_dir().join(format!("xm-screen-plan-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let source_bytes = 12 * 1024 * 1024;
        let mut image_paths = Vec::new();
        for (name, width, height) in [("product", 2304, 4096), ("long-reference", 512, 25_770)] {
            let path = root.join(format!("{name}.png"));
            image::RgbImage::from_pixel(width, height, image::Rgb([220, 170, 20]))
                .save(&path)
                .unwrap();
            std::fs::OpenOptions::new()
                .write(true)
                .open(&path)
                .unwrap()
                .set_len(source_bytes)
                .unwrap();
            image_paths.push(path);
        }

        let input = serde_json::from_value(json!({
            "providerId": "test-provider",
            "model": "m1",
            "userPrompt": "分屏",
            "imagePaths": image_paths,
        }))
        .unwrap();
        let (url, server) = serve_completion(
            "application/json",
            r#"{"choices":[{"message":{"content":"第一屏"}}]}"#,
        );
        let response = crate::chat_client::complete_with_options(
            &url,
            "test-key",
            &input,
            Some(&root.join("cache")),
        )
        .unwrap();
        assert_eq!(response.reply, "第一屏");
        assert_eq!(response.image_count, 2);

        let request = server.join().unwrap();
        let (_, body) = request.split_once("\r\n\r\n").unwrap();
        let payload: Value = serde_json::from_str(body).unwrap();
        let parts = payload["messages"][0]["content"].as_array().unwrap();
        assert_eq!(parts.len(), 3);
        for (part, path) in parts[1..].iter().zip(&image_paths) {
            let image_url = part["image_url"]["url"].as_str().unwrap();
            assert!(image_url.starts_with("data:image/jpeg;base64,"));
            assert!(image_url.len() < 1024 * 1024);
            assert_eq!(path.metadata().unwrap().len(), source_bytes);
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_json_completion_returned_to_streaming_request() {
        let (url, server) = serve_completion(
            "application/json; charset=utf-8",
            r#"{"choices":[{"message":{"content":[{"type":"text","text":"可传给绘画的提示词"}]}}],"usage":{"prompt_tokens":3,"completion_tokens":2}}"#,
        );
        let mut received = String::new();
        let outcome = stream_completion(
            &url,
            "test-key",
            "m1",
            vec![json!({ "role": "user", "content": "你好" })],
            &AtomicBool::new(false),
            &mut |text| {
                received.push_str(text);
                true
            },
        )
        .unwrap();
        assert_eq!(outcome.content, "可传给绘画的提示词");
        assert_eq!(received, outcome.content);
        assert_eq!(outcome.usage.total_tokens, 5);
        assert!(outcome.error.is_none());
        assert!(server.join().unwrap().contains("\"stream\":true"));
    }

    #[test]
    fn preserves_gateway_errors_sent_with_http_200() {
        for (payload, expected) in [
            (
                r#"{"code":429,"msg":"请求额度不足"}"#,
                "对话接口返回错误（429）：请求额度不足",
            ),
            (r#"{"error":{"message":"该模型不可用"}}"#, "该模型不可用"),
        ] {
            let (url, server) = serve_completion("application/json", payload);
            let outcome = stream_completion(
                &url,
                "test-key",
                "m1",
                vec![json!({ "role": "user", "content": "你好" })],
                &AtomicBool::new(false),
                &mut |_| panic!("错误响应不应产出正文"),
            )
            .unwrap();
            assert_eq!(outcome.error.as_deref(), Some(expected));
            assert!(outcome.content.is_empty());
            server.join().unwrap();
        }
    }
}
