use std::error::Error as StdError;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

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
#[cfg(test)]
pub fn build_messages(
    system_prompt: &str,
    history: &[crate::chat_sessions::HistoryMessage],
) -> Result<Vec<Value>, String> {
    build_messages_with_cache(system_prompt, history, None)
}

/// 把会话历史转换为 OpenAI 兼容的 messages 数组；提供预览缓存目录时按整次请求预算压缩附图。
pub fn build_messages_with_cache(
    system_prompt: &str,
    history: &[crate::chat_sessions::HistoryMessage],
    cache_dir: Option<&Path>,
) -> Result<Vec<Value>, String> {
    let attachment_paths: Vec<String> = history
        .iter()
        .filter(|turn| turn.role == "user")
        .flat_map(|turn| turn.attachments.iter())
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .map(str::to_owned)
        .collect();
    let encoded_attachments = if let Some(cache) = cache_dir {
        crate::chat_client::bounded_chat_image_data_urls(
            &attachment_paths,
            cache,
            crate::chat_client::STREAM_CHAT_IMAGES_BUDGET,
        )?
    } else {
        attachment_paths
            .iter()
            .map(|p| crate::chat_client::file_to_data_url(p))
            .collect::<Result<Vec<_>, _>>()?
    };
    let mut encoded_iter = encoded_attachments.into_iter();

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
                if path.trim().is_empty() {
                    continue;
                }
                if let Some(data_url) = encoded_iter.next() {
                    parts.push(json!({ "type": "image_url", "image_url": { "url": data_url } }));
                }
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
    if status == 413 {
        return "文本模型接口拒绝了过大的请求（413），请减少参考图数量或压缩图片后重试。".into();
    }
    if let Ok(env) = serde_json::from_str::<Envelope>(body)
        && let Some(msg) = env.error.and_then(|d| d.message)
    {
        return format!("对话接口返回 {status}：{msg}");
    }
    let trimmed = body.trim_start();
    if trimmed.starts_with('<') {
        return format!("对话接口返回了网页（HTTP {status}），请检查平台服务状态、API 地址或网络代理。");
    }
    let snippet: String = body.trim().chars().take(200).collect();
    if snippet.is_empty() {
        format!("对话接口返回 {status}")
    } else {
        format!("对话接口返回 {status}：{snippet}")
    }
}

fn reqwest_root_cause(err: &reqwest::Error) -> String {
    let mut detail = String::new();
    let mut source = err.source();
    while let Some(s) = source {
        let text = s.to_string();
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            detail = trimmed.to_owned();
        }
        source = s.source();
    }
    if detail.is_empty() {
        let raw = err.to_string();
        raw.split(" for url (").next().unwrap_or(&raw).trim().to_owned()
    } else {
        detail
    }
}

fn tls_closed(detail: &str) -> bool {
    detail.contains("close_notify") || detail.contains("rustls") && detail.contains("unexpected-eof")
}

fn format_send_error(err: &reqwest::Error) -> String {
    let detail = reqwest_root_cause(err);
    log::warn!("对话流式请求发送失败：{detail}");
    if tls_closed(&detail) {
        "对话连接意外断开，未收到平台响应。请先查看平台请求记录，避免重复计费。若反复出现，请检查网络代理或切换对话平台。".into()
    } else if err.is_timeout() {
        format!("对话请求超时（{detail}），请稍后重试或减少附图数量。")
    } else if err.is_connect() {
        format!("无法连接对话服务（{detail}），请检查网络连接、系统代理或 API 地址。")
    } else if err.is_builder() {
        format!("对话请求配置无效（{detail}），请检查 API 请求地址和密钥格式。")
    } else {
        format!("对话请求发送中断（{detail}），请稍后重试或减少附图数量。")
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

// 只处理已编码的附图，避免重试时读到用户刚替换的素材。
fn compact_retry_images(payload: &mut Value, cancel: &AtomicBool) {
    let urls: Vec<_> = payload
        .get_mut("messages")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
        .filter_map(|msg| msg.get_mut("content").and_then(Value::as_array_mut))
        .flatten()
        .filter_map(|part| part.pointer_mut("/image_url/url"))
        .filter_map(|value| match value {
            Value::String(url) if url.starts_with("data:image/") => Some(url),
            _ => None,
        })
        .collect();
    const TARGET: usize = 768 * 1024;
    if urls.iter().map(|url| url.len()).sum::<usize>() <= TARGET {
        return;
    }
    let budget = (TARGET / urls.len()).max(96 * 1024);
    for url in urls {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        if url.len() > budget
            && let Some(smaller) = crate::chat_client::compact_retry_image(url, budget)
        {
            *url = smaller;
        }
    }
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
    let client = crate::network::blocking()
        .connect_timeout(Duration::from_secs(45))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let endpoint = crate::chat_client::chat_endpoint(base_url);
    let send = |payload: &mut Value| -> Result<Option<reqwest::blocking::Response>, String> {
        const FAST_RETRY_WINDOW: Duration = Duration::from_secs(25);
        for attempt in 0..2 {
            if cancel.load(Ordering::Relaxed) {
                return Ok(None);
            }
            let started = Instant::now();
            match client
                .post(&endpoint)
                .bearer_auth(api_key)
                .json(payload)
                .send()
            {
                Ok(resp) => return Ok(Some(resp)),
                Err(err) => {
                    if cancel.load(Ordering::Relaxed) {
                        return Ok(None);
                    }
                    let transient =
                        !err.is_builder() && (err.is_connect() || started.elapsed() < FAST_RETRY_WINDOW);
                    if attempt == 0 && transient {
                        if !err.is_connect() {
                            compact_retry_images(payload, cancel);
                        }
                        log::warn!(
                            "对话请求首次发送中断，准备重试一次：{}",
                            reqwest_root_cause(&err)
                        );
                        std::thread::sleep(Duration::from_millis(300));
                        continue;
                    }
                    return Err(format_send_error(&err));
                }
            }
        }
        unreachable!()
    };

    let Some(mut resp) = send(&mut payload)? else {
        return Ok(StreamOutcome {
            cancelled: true,
            ..Default::default()
        });
    };
    let mut status = resp.status();
    if status.as_u16() == 400 {
        let text = resp.text().unwrap_or_default();
        let lower = text.to_ascii_lowercase();
        if lower.contains("stream_options") || lower.contains("include_usage") {
            // 少数兼容网关不识别 stream_options，去掉后重试一次。
            if let Some(object) = payload.as_object_mut() {
                object.remove("stream_options");
            }
            let Some(retry_resp) = send(&mut payload)? else {
                return Ok(StreamOutcome {
                    cancelled: true,
                    ..Default::default()
                });
            };
            resp = retry_resp;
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

    #[test]
    fn retry_preserves_four_references_and_text() {
        use base64::Engine;
        let mut png = std::io::Cursor::new(Vec::new());
        let pixels = image::RgbImage::from_fn(400, 400, |x, y| {
            let n = (x + y * 400).wrapping_mul(2654435761);
            image::Rgb([n as u8, (n >> 12) as u8, (n >> 24) as u8])
        });
        image::DynamicImage::ImageRgb8(pixels)
            .write_to(&mut png, image::ImageFormat::Png).unwrap();
        let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner()));
        let images = vec![url.clone(), "https://example.org/a".into(), url.clone(), url];
        let messages = crate::chat_client::build_multimodal_messages("", &[], "策划", &images);
        let mut payload = json!({"messages": messages});
        let original = payload.clone();
        compact_retry_images(&mut payload, &AtomicBool::new(true));
        assert_eq!(payload, original);
        compact_retry_images(&mut payload, &AtomicBool::new(false));
        let parts = payload["messages"][0]["content"].as_array().unwrap();
        assert_eq!(parts.len(), 5);
        assert_eq!(parts[0]["text"], "策划");
        assert_eq!(parts[2]["image_url"]["url"], images[1]);
        assert!(parts[1]["image_url"]["url"].as_str().unwrap().starts_with("data:image/jpeg;"));
        assert!(payload.to_string().len() < original.to_string().len());
        assert!(tls_closed("peer closed connection without sending TLS close_notify"));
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

    #[test]
    fn formats_413_html_and_transport_errors_clearly() {
        assert!(error_message("", 413).contains("413"));
        assert!(error_message("<html><body>502 Bad Gateway</body></html>", 502).contains("返回了网页（HTTP 502）"));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        let err = stream_completion(
            &format!("http://{addr}"),
            "test-key",
            "m1",
            vec![json!({ "role": "user", "content": "你好" })],
            &AtomicBool::new(false),
            &mut |_| true,
        )
        .unwrap_err();
        assert!(!err.contains("error sending request for url"), "unexpected raw reqwest error: {err}");
        assert!(
            err.contains("无法连接对话服务") || err.contains("对话请求发送中断"),
            "unexpected formatted error: {err}"
        );
    }

    #[test]
    fn retries_once_on_transient_disconnect_before_response() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            // First attempt: accept and immediately drop to simulate gateway disconnect.
            let (first, _) = listener.accept().unwrap();
            drop(first);

            // Second attempt: serve a valid SSE response.
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    content_length = value.trim().parse().unwrap_or(0);
                }
            }
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            let payload = "data: {\"choices\":[{\"delta\":{\"content\":\"重试成功\"}}]}\n\ndata: [DONE]\n\n";
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n{payload}",
                payload.len()
            )
            .unwrap();
        });

        let outcome = stream_completion(
            &format!("http://{addr}"),
            "test-key",
            "m1",
            vec![json!({ "role": "user", "content": "重试测试" })],
            &AtomicBool::new(false),
            &mut |_| true,
        )
        .unwrap();
        assert_eq!(outcome.content, "重试成功");
        assert!(outcome.error.is_none());
        server.join().unwrap();
    }

    #[test]
    fn build_messages_with_cache_bounds_large_attachments() {
        let root = std::env::temp_dir().join(format!("xm-msg-cache-{}", uuid::Uuid::new_v4()));
        let cache = root.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        let path = root.join("big.png");
        image::RgbImage::from_pixel(2400, 1600, image::Rgb([100, 140, 200]))
            .save(&path)
            .unwrap();
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(10 * 1024 * 1024)
            .unwrap();

        let messages = build_messages_with_cache(
            "系统",
            &[crate::chat_sessions::HistoryMessage {
                role: "user".into(),
                content: "看图".into(),
                attachments: vec![path.to_string_lossy().into_owned()],
            }],
            Some(&cache),
        )
        .unwrap();
        let url = messages[1]["content"][1]["image_url"]["url"].as_str().unwrap();
        assert!(url.starts_with("data:image/jpeg;base64,"));
        assert!(url.len() <= crate::chat_client::STREAM_CHAT_IMAGES_BUDGET);
        std::fs::remove_dir_all(root).unwrap();
    }
}
