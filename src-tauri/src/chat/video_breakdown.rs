use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::canvas::canvas_video_analysis::{MAX_DIRECT_VIDEO_BYTES, prepare_direct_video};
use crate::chat_stream::{StreamChunk, StreamOptions, StreamOutcome, stream_completion_with_options};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoBreakdownProtocol {
    #[default]
    Auto,
    Compatible,
    Gemini,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ResolvedVideoProtocol {
    Gemini,
    Compatible,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoBreakdownRequest {
    pub provider_id: String,
    pub model: String,
    pub video_path: String,
    #[serde(default)]
    pub protocol: VideoBreakdownProtocol,
    #[serde(default)]
    pub system_prompt: String,
    pub user_prompt: String,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub temperature: Option<f32>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
}

pub fn gemini_stream_content_endpoint(base_url: &str, model: &str) -> String {
    let endpoint = crate::image_client::gemini_generate_content_endpoint(base_url, model);
    if let Some(prefix) = endpoint.strip_suffix(":generateContent") {
        format!("{prefix}:streamGenerateContent?alt=sse")
    } else {
        format!("{endpoint}?alt=sse")
    }
}

fn is_gemini_model_name(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    let short = lower.rsplit('/').next().unwrap_or(&lower);
    short.starts_with("gemini") || short.contains("gemini-")
}

fn is_google_native_base_url(base_url: &str) -> bool {
    let trimmed = base_url.trim().trim_end_matches('/').to_ascii_lowercase();
    if trimmed.ends_with("/v1beta") {
        return true;
    }
    reqwest::Url::parse(&trimmed).is_ok_and(|url| {
        url.host_str()
            .is_some_and(|host| host.eq_ignore_ascii_case("generativelanguage.googleapis.com"))
    })
}

pub(crate) fn resolve_protocol_order(
    base_url: &str,
    model: &str,
    requested: VideoBreakdownProtocol,
) -> Vec<ResolvedVideoProtocol> {
    match requested {
        VideoBreakdownProtocol::Gemini => vec![ResolvedVideoProtocol::Gemini],
        VideoBreakdownProtocol::Compatible => vec![ResolvedVideoProtocol::Compatible],
        VideoBreakdownProtocol::Auto => {
            if is_google_native_base_url(base_url) {
                vec![ResolvedVideoProtocol::Gemini]
            } else if is_gemini_model_name(model) {
                vec![ResolvedVideoProtocol::Gemini, ResolvedVideoProtocol::Compatible]
            } else {
                vec![ResolvedVideoProtocol::Compatible]
            }
        }
    }
}

pub(crate) fn build_compatible_video_messages(
    system_prompt: &str,
    user_prompt: &str,
    video_data_url: &str,
) -> Vec<Value> {
    let mut messages = Vec::new();
    if !system_prompt.trim().is_empty() {
        messages.push(json!({
            "role": "system",
            "content": system_prompt.trim(),
        }));
    }
    messages.push(json!({
        "role": "user",
        "content": [
            { "type": "text", "text": user_prompt.trim() },
            { "type": "video_url", "video_url": { "url": video_data_url } }
        ]
    }));
    messages
}

pub(crate) fn build_gemini_video_payload(
    system_prompt: &str,
    user_prompt: &str,
    mime_type: &str,
    video_base64: &str,
    options: StreamOptions,
) -> Value {
    let mut payload = json!({
        "contents": [{
            "role": "user",
            "parts": [
                {
                    "inlineData": {
                        "mimeType": mime_type,
                        "data": video_base64,
                    }
                },
                {
                    "text": user_prompt.trim(),
                }
            ]
        }]
    });

    if let Some(obj) = payload.as_object_mut() {
        if !system_prompt.trim().is_empty() {
            obj.insert(
                "systemInstruction".into(),
                json!({
                    "parts": [{ "text": system_prompt.trim() }]
                }),
            );
        }
        let mut generation_config = serde_json::Map::new();
        if let Some(temp) = options.temperature.filter(|t| t.is_finite()) {
            generation_config.insert("temperature".into(), json!(temp.clamp(0.0, 2.0)));
        }
        if let Some(max_tokens) = options.max_tokens.filter(|&m| m > 0) {
            generation_config.insert("maxOutputTokens".into(), json!(max_tokens));
        }
        if !generation_config.is_empty() {
            obj.insert(
                "generationConfig".into(),
                Value::Object(generation_config),
            );
        }
    }

    payload
}

fn gemini_error_from_value(value: &Value) -> Option<String> {
    if let Some(err) = value.get("error").filter(|e| !e.is_null()) {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .or_else(|| err.as_str())
            .unwrap_or("Gemini 视频接口返回错误");
        return Some(msg.to_string());
    }
    if let Some(items) = value.as_array() {
        for item in items {
            if let Some(msg) = gemini_error_from_value(item) {
                return Some(msg);
            }
        }
    }
    None
}

fn apply_gemini_chunk(
    chunk: &Value,
    outcome: &mut StreamOutcome,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> bool {
    if let Some(err) = gemini_error_from_value(chunk) {
        outcome.error = Some(err);
        return false;
    }
    if let Some(items) = chunk.as_array() {
        for item in items {
            if !apply_gemini_chunk(item, outcome, on_chunk) {
                return false;
            }
        }
        return true;
    }
    let Some(candidates) = chunk.get("candidates").and_then(Value::as_array) else {
        return true;
    };
    for candidate in candidates {
        let Some(parts) = candidate
            .get("content")
            .and_then(|content| content.get("parts"))
            .and_then(Value::as_array)
        else {
            continue;
        };
        for part in parts {
            let Some(text) = part.get("text").and_then(Value::as_str) else {
                continue;
            };
            if text.is_empty() {
                continue;
            }
            let is_thought = part.get("thought").and_then(Value::as_bool).unwrap_or(false);
            if is_thought {
                outcome.reasoning.push_str(text);
                if !on_chunk(StreamChunk::Reasoning(text)) {
                    outcome.cancelled = true;
                    return false;
                }
            } else {
                outcome.content.push_str(text);
                if !on_chunk(StreamChunk::Content(text)) {
                    outcome.cancelled = true;
                    return false;
                }
            }
        }
    }
    true
}

pub(crate) fn consume_gemini_stream_chunks<R: BufRead>(
    reader: R,
    cancel: &AtomicBool,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> StreamOutcome {
    let mut outcome = StreamOutcome::default();
    let mut non_sse_buf = String::new();
    let mut saw_sse_data = false;

    for line in reader.lines() {
        if cancel.load(Ordering::Relaxed) {
            outcome.cancelled = true;
            break;
        }
        let line = match line {
            Ok(line) => line,
            Err(err) => {
                outcome.error = Some(format!("读取视频分析流式响应失败：{err}"));
                break;
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(data) = trimmed.strip_prefix("data:") {
            saw_sse_data = true;
            let data = data.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            if let Ok(chunk) = serde_json::from_str::<Value>(data)
                && !apply_gemini_chunk(&chunk, &mut outcome, on_chunk)
            {
                break;
            }
        } else if !saw_sse_data {
            non_sse_buf.push_str(trimmed);
            non_sse_buf.push('\n');
        }
    }

    if !saw_sse_data && outcome.error.is_none() && !outcome.cancelled && !non_sse_buf.trim().is_empty() {
        if non_sse_buf.trim_start().starts_with('<') {
            outcome.error = Some("视频分析接口返回了网页，请检查平台服务、API 地址或切换兼容协议。".into());
        } else {
            match serde_json::from_str::<Value>(non_sse_buf.trim()) {
                Ok(value) => {
                    let _ = apply_gemini_chunk(&value, &mut outcome, on_chunk);
                }
                Err(err) => {
                    outcome.error = Some(format!("解析 Gemini 视频分析响应失败：{err}"));
                }
            }
        }
    }

    if cancel.load(Ordering::Relaxed) {
        outcome.cancelled = true;
    }
    outcome
}

fn gemini_status_error(status: u16, body: &str) -> String {
    if status == 413 {
        return "视频直传请求体过大（413），请缩短视频时长或切换支持大视频的接口。".into();
    }
    if let Ok(value) = serde_json::from_str::<Value>(body)
        && let Some(msg) = gemini_error_from_value(&value)
    {
        return format!("Gemini 视频接口返回 {status}：{msg}");
    }
    let trimmed = body.trim_start();
    if trimmed.starts_with('<') {
        return format!("Gemini 视频接口返回了网页（HTTP {status}），请检查 API 地址或切换兼容协议。");
    }
    let snippet: String = body.trim().chars().take(200).collect();
    if snippet.is_empty() {
        format!("Gemini 视频接口返回 {status}")
    } else {
        format!("Gemini 视频接口返回 {status}：{snippet}")
    }
}

struct GeminiHttpError {
    status: Option<u16>,
    message: String,
    fallback_eligible: bool,
}

fn stream_gemini_video(
    base_url: &str,
    auto: bool,
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    mime_type: &str,
    video_base64: &str,
    options: StreamOptions,
    cancel: &AtomicBool,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> Result<StreamOutcome, GeminiHttpError> {
    let mut endpoint = gemini_stream_content_endpoint(base_url, model);
    let payload = build_gemini_video_payload(system_prompt, user_prompt, mime_type, video_base64, options);
    let client = crate::network::blocking()
        .connect_timeout(Duration::from_secs(45))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| GeminiHttpError {
            status: None,
            message: format!("初始化网络客户端失败：{e}"),
            fallback_eligible: false,
        })?;

    let is_google_official = reqwest::Url::parse(&endpoint)
        .is_ok_and(|u| u.host_str() == Some("generativelanguage.googleapis.com"));

    const FAST_RETRY_WINDOW: Duration = Duration::from_secs(25);
    let mut retried_transport = false;
    let mut tried_generate = false;
    let resp = loop {
        if cancel.load(Ordering::Relaxed) {
            return Ok(StreamOutcome {
                cancelled: true,
                ..Default::default()
            });
        }
        let started = Instant::now();
        let mut req = client.post(&endpoint).header("x-goog-api-key", api_key);
        if !is_google_official {
            req = req.bearer_auth(api_key);
        }
        match req.json(&payload).send() {
            Ok(resp) if auto && !tried_generate && matches!(resp.status().as_u16(), 404 | 405 | 501) => {
                // Some gateways expose generateContent without its streaming counterpart.
                tried_generate = true;
                endpoint = crate::image_client::gemini_generate_content_endpoint(base_url, model);
            }
            Ok(resp) => break resp,
            Err(err) => {
                if cancel.load(Ordering::Relaxed) {
                    return Ok(StreamOutcome {
                        cancelled: true,
                        ..Default::default()
                    });
                }
                let transient = !err.is_builder() && (err.is_connect() || started.elapsed() < FAST_RETRY_WINDOW);
                if !retried_transport && transient {
                    retried_transport = true;
                    std::thread::sleep(Duration::from_millis(300));
                    continue;
                }
                return Err(GeminiHttpError {
                    status: None,
                    message: if err.is_timeout() {
                        "视频直传分析超时，请稍后重试或缩短视频片段。".into()
                    } else if err.is_connect() {
                        "无法连接视频分析服务，请检查网络和 API 地址。".into()
                    } else {
                        format!("视频直传请求失败：{}", err.without_url())
                    },
                    fallback_eligible: false,
                });
            }
        }
    };
    let status = resp.status();
    if !status.is_success() {
        let code = status.as_u16();
        let body = resp.text().unwrap_or_default();
        let lower = body.to_ascii_lowercase();
        let fallback_eligible = matches!(code, 404 | 405 | 501)
            || body.trim_start().starts_with('<')
            || lower.contains("invalid url")
            || lower.contains("unknown path")
            || lower.contains("not found");
        return Err(GeminiHttpError {
            status: Some(code),
            message: gemini_status_error(code, &body),
            fallback_eligible,
        });
    }

    let mut outcome = consume_gemini_stream_chunks(BufReader::new(resp), cancel, on_chunk);
    if outcome.error.is_none()
        && !outcome.cancelled
        && outcome.content.trim().is_empty()
        && outcome.reasoning.trim().is_empty()
    {
        outcome.error = Some("模型未返回视频分镜分析结果，请重试或切换支持视频直传的模型".into());
    }
    Ok(outcome)
}

pub fn stream_video_breakdown(
    base_url: &str,
    api_key: &str,
    input: &VideoBreakdownRequest,
    cache_dir: &Path,
    cancel: &AtomicBool,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> Result<StreamOutcome, String> {
    if input.model.trim().is_empty() {
        return Err("请选择支持视频分析的对话模型".into());
    }
    if input.user_prompt.trim().is_empty() {
        return Err("视频分析指令不能为空".into());
    }
    if input.video_path.trim().is_empty() {
        return Err("请先连接或选择要拉片的视频文件".into());
    }

    let prepared = prepare_direct_video(
        Path::new(input.video_path.trim()),
        cache_dir,
        MAX_DIRECT_VIDEO_BYTES,
    )
    .map_err(|err| err.to_string())?;
    log::info!(
        "准备视频直传：mime={}，体积={} 字节，是否压缩={}",
        prepared.mime_type,
        prepared.bytes.len(),
        prepared.compressed
    );

    if cancel.load(Ordering::Relaxed) {
        return Ok(StreamOutcome {
            cancelled: true,
            ..Default::default()
        });
    }

    let video_b64 = base64::engine::general_purpose::STANDARD.encode(&prepared.bytes);
    let options = StreamOptions {
        temperature: input.temperature,
        max_tokens: input.max_tokens,
    };
    let protocols = resolve_protocol_order(base_url, &input.model, input.protocol);

    let mut last_error: Option<String> = None;
    for (idx, protocol) in protocols.iter().enumerate() {
        let has_fallback = idx + 1 < protocols.len();
        match protocol {
            ResolvedVideoProtocol::Gemini => {
                match stream_gemini_video(
                    base_url,
                    input.protocol == VideoBreakdownProtocol::Auto,
                    api_key,
                    &input.model,
                    &input.system_prompt,
                    &input.user_prompt,
                    prepared.mime_type,
                    &video_b64,
                    options,
                    cancel,
                    on_chunk,
                ) {
                    Ok(outcome) => return Ok(outcome),
                    Err(err) => {
                        if has_fallback && err.fallback_eligible {
                            log::info!(
                                "Gemini 原生端点不可用（status={:?}），自动回退为兼容视频直传协议",
                                err.status
                            );
                            last_error = Some(err.message);
                            continue;
                        }
                        return Err(err.message);
                    }
                }
            }
            ResolvedVideoProtocol::Compatible => {
                let data_url = format!("data:{};base64,{video_b64}", prepared.mime_type);
                let messages = build_compatible_video_messages(
                    &input.system_prompt,
                    &input.user_prompt,
                    &data_url,
                );
                match stream_completion_with_options(
                    base_url,
                    api_key,
                    &input.model,
                    messages,
                    options,
                    cancel,
                    on_chunk,
                ) {
                    Ok(outcome) => return Ok(outcome),
                    Err(err) => {
                        let friendly = if err.contains("video_url") {
                            format!(
                                "{err}（当前平台兼容接口可能不支持 video_url，可尝试将协议切换为「Gemini 原生」或改用支持视频直传的 Gemini 平台）"
                            )
                        } else {
                            err
                        };
                        if has_fallback {
                            last_error = Some(friendly);
                            continue;
                        }
                        if let Some(native) = last_error {
                            return Err(format!("原生直传失败（{native}），兼容直传也失败（{friendly}）。请核对模型和 API 地址，或选「抽帧」用识图模型分析画面（无音轨）。"));
                        }
                        return Err(friendly);
                    }
                }
            }
        }
    }

    Err(last_error.unwrap_or_else(|| "视频直传分析失败，请检查平台配置与模型能力".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Read, Write};
    use std::net::TcpListener;

    #[test]
    fn resolves_protocol_order_for_google_third_party_and_explicit_modes() {
        assert_eq!(
            resolve_protocol_order(
                "https://generativelanguage.googleapis.com/v1beta",
                "gemini-2.5-pro",
                VideoBreakdownProtocol::Auto
            ),
            vec![ResolvedVideoProtocol::Gemini]
        );
        assert_eq!(
            resolve_protocol_order(
                "https://www.6789api.top/v1",
                "gemini-3-pro",
                VideoBreakdownProtocol::Auto
            ),
            vec![ResolvedVideoProtocol::Gemini, ResolvedVideoProtocol::Compatible]
        );
        assert_eq!(
            resolve_protocol_order(
                "https://api.example.com/v1",
                "qwen-vl-max",
                VideoBreakdownProtocol::Auto
            ),
            vec![ResolvedVideoProtocol::Compatible]
        );
        assert_eq!(
            resolve_protocol_order(
                "https://www.6789api.top/v1",
                "gemini-3-pro",
                VideoBreakdownProtocol::Compatible
            ),
            vec![ResolvedVideoProtocol::Compatible]
        );
    }

    #[test]
    fn builds_gemini_stream_endpoint_and_payloads() {
        assert_eq!(
            gemini_stream_content_endpoint("https://www.6789api.top/v1", "gemini-3-pro"),
            "https://www.6789api.top/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse"
        );
        let payload = build_gemini_video_payload(
            "你是分镜专家",
            "分析这段视频",
            "video/mp4",
            "AAAA",
            StreamOptions {
                temperature: Some(0.2),
                max_tokens: Some(4096),
            },
        );
        assert_eq!(payload["systemInstruction"]["parts"][0]["text"], "你是分镜专家");
        assert_eq!(payload["contents"][0]["parts"][0]["inlineData"]["mimeType"], "video/mp4");
        assert_eq!(payload["contents"][0]["parts"][0]["inlineData"]["data"], "AAAA");
        assert_eq!(payload["contents"][0]["parts"][1]["text"], "分析这段视频");
        assert_eq!(payload["generationConfig"]["maxOutputTokens"], 4096);

        let compat = build_compatible_video_messages("系统规则", "拆解分镜", "data:video/mp4;base64,AAAA");
        assert_eq!(compat.len(), 2);
        assert_eq!(compat[1]["content"][1]["type"], "video_url");
        assert_eq!(compat[1]["content"][1]["video_url"]["url"], "data:video/mp4;base64,AAAA");
    }

    #[test]
    fn consumes_gemini_sse_with_thoughts_and_cancellation() {
        let stream = concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"先观察镜头\",\"thought\":true}]}}]}\n\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"### 一、视频整体内容\\n\"}]}}]}\n\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"* 视频时长：00:05.00\"}]}}]}\n\n"
        );
        let cancel = AtomicBool::new(false);
        let mut received = Vec::new();
        let outcome = consume_gemini_stream_chunks(Cursor::new(stream), &cancel, &mut |chunk| {
            match chunk {
                StreamChunk::Reasoning(r) => received.push(format!("R:{r}")),
                StreamChunk::Content(c) => received.push(format!("C:{c}")),
            }
            true
        });
        assert_eq!(outcome.reasoning, "先观察镜头");
        assert_eq!(outcome.content, "### 一、视频整体内容\n* 视频时长：00:05.00");
        assert!(!outcome.cancelled);
        assert!(outcome.error.is_none());
        assert_eq!(received.len(), 3);
    }

    #[test]
    fn auto_mode_falls_back_from_gemini_404_to_compatible_stream() {
        check_auto_fallback(false, false);
    }

    #[test]
    fn auto_mode_uses_native_json_when_stream_route_is_missing() {
        check_auto_fallback(true, false);
    }

    #[test]
    fn auto_mode_reports_both_route_failures_and_sampling_option() {
        check_auto_fallback(false, true);
    }

    fn check_auto_fallback(native_json: bool, compatible_missing: bool) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for idx in 0..if native_json { 2 } else { 3 } {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap();
                let req_head = String::from_utf8_lossy(&buf[..n]);
                if idx < 2 {
                    let route = if idx == 0 { ":streamGenerateContent" } else { ":generateContent" };
                    assert!(req_head.contains(route), "{req_head}");
                    if idx == 1 && native_json {
                        let body = json!({"candidates":[{"content":{"parts":[{"text":"镜头1分析完成"}]}}]});
                        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}").unwrap();
                        continue;
                    }
                    let resp = "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"error\":{\"message\":\"not found\"}}";
                    stream.write_all(resp.as_bytes()).unwrap();
                } else {
                    assert!(req_head.contains("/v1/chat/completions"), "{req_head}");
                    if compatible_missing {
                        stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\nResource not found").unwrap();
                        continue;
                    }
                    let sse = "data: {\"choices\":[{\"delta\":{\"content\":\"镜头1分析完成\"}}]}\n\ndata: [DONE]\n\n";
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n{sse}"
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                }
            }
        });

        let dir = std::env::temp_dir().join(format!("xm-vb-fallback-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let clip = dir.join("sample.mp4");
        std::fs::write(&clip, b"tiny-mp4-bytes").unwrap();

        let req = VideoBreakdownRequest {
            provider_id: "p1".into(),
            model: "gemini-3-pro".into(),
            video_path: clip.to_string_lossy().into_owned(),
            protocol: VideoBreakdownProtocol::Auto,
            system_prompt: "分镜专家".into(),
            user_prompt: "请分析视频".into(),
            run_id: None,
            temperature: Some(0.2),
            max_tokens: Some(4096),
        };
        let cancel = AtomicBool::new(false);
        let outcome = stream_video_breakdown(
            &format!("http://{addr}/v1"),
            "sk-test",
            &req,
            &dir,
            &cancel,
            &mut |_| true,
        );
        if compatible_missing {
            let error = outcome.err().unwrap();
            assert!(error.contains("Gemini 视频接口返回 404"), "{error}");
            assert!(error.contains("对话接口返回 404"), "{error}");
            assert!(error.contains("抽帧"), "{error}");
        } else {
            assert_eq!(outcome.unwrap().content, "镜头1分析完成");
        }
        server.join().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
