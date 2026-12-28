use std::io::{BufRead, BufReader, Cursor, Read};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use base64::Engine;
use image::{ImageReader, codecs::jpeg::JpegEncoder};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::chat_stream::{
    completion_error, completion_reasoning, completion_text, consume_stream_chunks,
};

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

pub(crate) const STREAM_CHAT_IMAGES_BUDGET: usize = 1800 * 1024;
const SINGLE_CHAT_IMAGE_LARGE_BYTES: u64 = 8 * 1024 * 1024;
const MIN_PER_IMAGE_B64_BUDGET: usize = 160 * 1024;

#[cfg(test)]
pub(crate) fn canvas_chat_image_data_url(path: &str, cache_dir: &Path) -> Result<String, String> {
    const MAX_IMAGE_EDGE: u32 = 2048;

    let source = Path::new(path);
    if let Ok(metadata) = source.metadata()
        && metadata.len() > SINGLE_CHAT_IMAGE_LARGE_BYTES
        && let Ok(preview) = crate::assets::canvas_preview(source, cache_dir, MAX_IMAGE_EDGE)
    {
        return Ok(preview.data_url);
    }
    file_to_data_url(path)
}

fn estimated_data_url_len(file_bytes: u64) -> usize {
    usize::try_from(file_bytes.div_ceil(3).saturating_mul(4))
        .unwrap_or(usize::MAX)
        .saturating_add(32)
}

fn flatten_rgba_to_white(image: &image::DynamicImage) -> image::RgbImage {
    if !image.color().has_alpha() {
        return image.to_rgb8();
    }
    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut rgb = image::RgbImage::new(width, height);
    for (src, dst) in rgba.pixels().zip(rgb.pixels_mut()) {
        let [r, g, b, a] = src.0;
        if a == u8::MAX {
            *dst = image::Rgb([r, g, b]);
        } else {
            let alpha = u16::from(a);
            let inv = 255 - alpha;
            *dst = image::Rgb([
                ((u16::from(r) * alpha + 255 * inv + 127) / 255) as u8,
                ((u16::from(g) * alpha + 255 * inv + 127) / 255) as u8,
                ((u16::from(b) * alpha + 255 * inv + 127) / 255) as u8,
            ]);
        }
    }
    rgb
}

fn decode_compact_source(path: &Path, preview_data_url: Option<&str>) -> Option<image::DynamicImage> {
    if let Some(url) = preview_data_url
        && !url.starts_with("data:image/gif;")
        && let Some((_, encoded)) = url.split_once(',')
        && let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded)
        && let Ok(decoded) = image::load_from_memory(&bytes)
    {
        return Some(decoded);
    }
    let mut reader = ImageReader::open(path).ok()?.with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().ok()
}

fn compact_jpeg_data_url(
    path: &Path,
    preview_data_url: Option<&str>,
    budget: usize,
) -> Option<String> {
    let source = decode_compact_source(path, preview_data_url)?;
    encode_compact_jpeg(source, budget)
}

pub(crate) fn compact_retry_image(url: &str, budget: usize) -> Option<String> {
    let (mime, encoded) = url.split_once(";base64,")?;
    if !matches!(mime, "data:image/jpeg" | "data:image/png" | "data:image/webp") {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(encoded).ok()?;
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    encode_compact_jpeg(reader.decode().ok()?, budget).filter(|jpeg| jpeg.len() < url.len())
}

fn encode_compact_jpeg(source: image::DynamicImage, budget: usize) -> Option<String> {
    const PREFIX: &str = "data:image/jpeg;base64,";
    let raw_budget = (budget.saturating_sub(PREFIX.len()) * 3 / 4).max(16 * 1024);
    let mut smallest: Option<Vec<u8>> = None;
    let mut last_dims: Option<(u32, u32)> = None;

    for &edge in &[1600_u32, 1280, 1024, 768, 512] {
        let resized = if source.width() > edge || source.height() > edge {
            source.resize(edge, edge, image::imageops::FilterType::Triangle)
        } else {
            source.clone()
        };
        let dims = (resized.width(), resized.height());
        if last_dims == Some(dims) {
            continue;
        }
        last_dims = Some(dims);
        let rgb = flatten_rgba_to_white(&resized);
        for &quality in &[85_u8, 76, 66] {
            let mut bytes = Vec::new();
            let mut encoder = JpegEncoder::new_with_quality(Cursor::new(&mut bytes), quality);
            if encoder.encode_image(&rgb).is_err() {
                continue;
            }
            if bytes.len() <= raw_budget {
                let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                return Some(format!("{PREFIX}{b64}"));
            }
            if smallest.as_ref().is_none_or(|best| bytes.len() < best.len()) {
                smallest = Some(bytes);
            }
        }
    }
    smallest.map(|bytes| {
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        format!("{PREFIX}{b64}")
    })
}

fn compact_chat_image_url(path: &str, cache_dir: &Path, budget: usize) -> Result<String, String> {
    let source = Path::new(path);
    let mut smallest: Option<String> = None;

    if let Ok(first) = crate::assets::canvas_preview(source, cache_dir, 2048) {
        if first.data_url.len() <= budget || first.data_url.starts_with("data:image/gif;") {
            return Ok(first.data_url);
        }
        let is_png = first.data_url.starts_with("data:image/png;");
        smallest = Some(first.data_url);
        if is_png
            && let Some(jpeg) = compact_jpeg_data_url(source, smallest.as_deref(), budget)
            && smallest.as_ref().is_none_or(|best| jpeg.len() < best.len())
        {
            return Ok(jpeg);
        }
    }

    for &edge in &[1200_u32, 1024, 768, 512] {
        let Ok(preview) = crate::assets::canvas_preview(source, cache_dir, edge) else {
            break;
        };
        if preview.data_url.len() <= budget || preview.data_url.starts_with("data:image/gif;") {
            return Ok(preview.data_url);
        }
        if smallest.as_ref().is_none_or(|best| preview.data_url.len() < best.len()) {
            smallest = Some(preview.data_url);
        }
    }

    if let Some(jpeg) = compact_jpeg_data_url(source, smallest.as_deref(), budget)
        && smallest.as_ref().is_none_or(|best| jpeg.len() < best.len())
    {
        return Ok(jpeg);
    }
    smallest.map_or_else(|| file_to_data_url(path), Ok)
}

/// 将整次对话/分镜请求携带的多张附图压缩到总 Base64 预算内（保持原顺序），
/// 避免多张原图或带透明通道的大 PNG 撑爆网关请求体。
pub(crate) fn bounded_chat_image_data_urls(
    paths: &[String],
    cache_dir: &Path,
    total_budget: usize,
) -> Result<Vec<String>, String> {
    let entries: Vec<&str> = paths
        .iter()
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .collect();
    if entries.is_empty() {
        return Ok(Vec::new());
    }

    let mut sizes = Vec::with_capacity(entries.len());
    let mut total_estimated = 0usize;
    let mut any_large = false;
    for path in &entries {
        let meta = std::fs::metadata(path)
            .map_err(|e| format!("无法读取参考图（{path}）：{e}"))?;
        let file_len = meta.len();
        if file_len > SINGLE_CHAT_IMAGE_LARGE_BYTES {
            any_large = true;
        }
        let est = estimated_data_url_len(file_len);
        total_estimated = total_estimated.saturating_add(est);
        sizes.push((file_len, est));
    }

    if !any_large && total_estimated <= total_budget {
        let mut urls = Vec::with_capacity(entries.len());
        for path in &entries {
            urls.push(file_to_data_url(path)?);
        }
        return Ok(urls);
    }

    let mut order: Vec<usize> = (0..entries.len()).collect();
    order.sort_by_key(|&idx| (sizes[idx].1, idx));

    let mut results = vec![String::new(); entries.len()];
    let mut remaining_budget = total_budget;
    let mut remaining_count = entries.len();
    for idx in order {
        let path = entries[idx];
        let (file_len, est) = sizes[idx];
        let per_image_budget = (remaining_budget / remaining_count).max(MIN_PER_IMAGE_B64_BUDGET);
        let url = if file_len <= SINGLE_CHAT_IMAGE_LARGE_BYTES && est <= per_image_budget {
            file_to_data_url(path)?
        } else {
            compact_chat_image_url(path, cache_dir, per_image_budget)?
        };
        remaining_budget = remaining_budget.saturating_sub(url.len());
        remaining_count -= 1;
        results[idx] = url;
    }
    Ok(results)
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
struct ErrorEnvelope {
    error: Option<ErrorDetail>,
}

#[derive(Deserialize)]
struct ErrorDetail {
    message: Option<String>,
}

fn read_completion_body(mut reader: impl BufRead) -> Result<(String, String), String> {
    let mut first_line = String::new();
    // 部分兼容网关即使收到 stream: false，仍然会发送 SSE。
    let start = loop {
        first_line.clear();
        let bytes = reader
            .read_line(&mut first_line)
            .map_err(|err| format!("读取对话响应失败：{err}"))?;
        if bytes == 0 {
            return Err("文本模型接口返回了空响应，请重试或切换文本模型".into());
        }
        let head = first_line.trim_start_matches(|ch: char| ch.is_whitespace() || ch == '\u{feff}');
        if !head.is_empty() {
            break first_line.len() - head.len();
        }
    };
    let head = &first_line[start..];
    let body = head.as_bytes().chain(reader);
    if ["data:", "event:", ":", "id:", "retry:"]
        .iter()
        .any(|prefix| head.starts_with(prefix))
    {
        let outcome = consume_stream_chunks(body, &AtomicBool::new(false), &mut |_| true);
        if let Some(error) = outcome.error {
            return Err(error);
        }
        return Ok((outcome.content, outcome.reasoning));
    }
    if head.starts_with('<') {
        return Err(
            "文本模型接口返回了网页，未收到模型回复。请检查平台服务、API 地址和网络代理。"
                .into(),
        );
    }

    let response: Value = serde_json::from_reader(body)
        .map_err(|_| "文本模型接口返回了无法识别的数据，请重试或检查 API 平台地址")?;
    if let Some(error) = completion_error(&response) {
        return Err(error);
    }
    let choices = response
        .get("choices")
        .and_then(Value::as_array)
        .ok_or("文本模型接口的响应缺少回复，请重试或切换文本模型")?;
    Ok(choices
        .first()
        .and_then(|choice| choice.get("message"))
        .map(|message| (completion_text(message), completion_reasoning(message)))
        .unwrap_or_default())
}

#[cfg(test)]
pub fn complete_with_options(
    base_url: &str,
    api_key: &str,
    input: &ChatRequest,
    preview_cache: Option<&Path>,
) -> Result<ChatResponse, String> {
    complete_with_timeout(
        base_url,
        api_key,
        input,
        preview_cache.map(ChatImages::Preview),
        DEFAULT_CHAT_TIMEOUT,
    )
}

#[derive(Clone, Copy)]
pub(crate) enum ChatImages<'a> {
    Preview(&'a Path),
    Reverse(&'a Path),
    LayerAnalysis(&'a Path),
}

fn stream_analysis(base_url: &str, images: Option<ChatImages<'_>>) -> bool {
    matches!(images, Some(ChatImages::Reverse(_) | ChatImages::LayerAnalysis(_)))
        && crate::image_client::is_6789_api(base_url)
}

fn reverse_image_url(path: &str, cache: &Path, count: usize) -> Result<String, String> {
    // 按整次请求分摊约 2 MiB 的 Base64 预算，保留能满足预算的最大预览。
    let budget = 2 * 1024 * 1024 / count.max(1);
    let url = preview_image_url(path, cache, &[2048, 1536, 1024, 768, 512], budget)?;
    if url.len() > budget
        && !url.starts_with("data:image/gif;")
        && let Some(jpeg) = compact_jpeg_data_url(Path::new(path), Some(&url), budget)
        && jpeg.len() < url.len()
    {
        return Ok(jpeg);
    }
    Ok(url)
}

fn layer_plan_image_url(path: &str, cache: &Path) -> Result<String, String> {
    // Only the initial layout analysis needs a compact preview on 6789API.
    preview_image_url(path, cache, &[1024, 768, 512], 512 * 1024)
}

fn preview_image_url(path: &str, cache: &Path, edges: &[u32], budget: usize) -> Result<String, String> {
    let mut smallest: Option<String> = None;
    for &edge in edges {
        let Ok(preview) = crate::assets::canvas_preview(Path::new(path), cache, edge) else {
            break;
        };
        if preview.data_url.len() <= budget || preview.data_url.starts_with("data:image/gif;") {
            return Ok(preview.data_url);
        }
        if smallest.as_ref().is_none_or(|url| preview.data_url.len() < url.len()) {
            smallest = Some(preview.data_url);
        }
    }
    smallest.map_or_else(|| file_to_data_url(path), Ok)
}

pub(crate) const DEFAULT_CHAT_TIMEOUT: Duration = Duration::from_secs(180);

pub(crate) fn multimodal_timeout(batch_planning: bool) -> Duration {
    if batch_planning {
        Duration::from_secs(600)
    } else {
        DEFAULT_CHAT_TIMEOUT
    }
}

pub(crate) fn complete_with_timeout(
    base_url: &str,
    api_key: &str,
    input: &ChatRequest,
    images: Option<ChatImages<'_>>,
    timeout: Duration,
) -> Result<ChatResponse, String> {
    if input.user_prompt.trim().is_empty() {
        return Err("用户要求不能为空".into());
    }
    if input.model.trim().is_empty() {
        return Err("请选择对话模型".into());
    }
    let stream = stream_analysis(base_url, images);
    let data_urls = if let Some(ChatImages::Preview(cache_dir)) = images {
        bounded_chat_image_data_urls(&input.image_paths, cache_dir, STREAM_CHAT_IMAGES_BUDGET)?
    } else {
        let mut urls = Vec::with_capacity(input.image_paths.len());
        for p in &input.image_paths {
            let trimmed = p.trim();
            if !trimmed.is_empty() {
                let data_url = match images {
                    Some(ChatImages::Reverse(cache)) => {
                        reverse_image_url(trimmed, cache, input.image_paths.len())?
                    }
                    // Keep the original alpha channel for two-image layer checks.
                    Some(ChatImages::LayerAnalysis(cache))
                        if stream && input.image_paths.len() == 1 =>
                    {
                        layer_plan_image_url(trimmed, cache)?
                    }
                    Some(ChatImages::LayerAnalysis(_)) => file_to_data_url(trimmed)?,
                    Some(ChatImages::Preview(_)) => unreachable!(),
                    None => file_to_data_url(trimmed)?,
                };
                urls.push(data_url);
            }
        }
        urls
    };
    let messages = build_multimodal_messages(
        &input.system_prompt,
        &input.history,
        &input.user_prompt,
        &data_urls,
    );
    let mut payload = serde_json::json!({
        "model": input.model.trim(),
        "messages": messages,
        "stream": stream,
    });
    if let Some(obj) = payload.as_object_mut() {
        if let Some(temp) = input.temperature.filter(|t| t.is_finite()) {
            obj.insert("temperature".into(), serde_json::json!(temp.clamp(0.0, 2.0)));
        }
        if let Some(max_t) = input.max_tokens.filter(|&m| m > 0) {
            obj.insert("max_tokens".into(), serde_json::json!(max_t));
        }
    }
    let client = crate::network::blocking()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;

    let resp = client
        .post(chat_endpoint(base_url))
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .map_err(|e| {
            if e.is_connect() {
                "无法连接对话服务，请检查网络和 API 地址。".to_owned()
            } else if e.is_timeout() {
                format!("对话请求超时（{} 秒），请稍后重试或换用响应更快的模型。", timeout.as_secs())
            } else {
                format!("对话请求失败：{}", e.without_url())
            }
        })?;

    let status = resp.status();
    if status == reqwest::StatusCode::PAYLOAD_TOO_LARGE {
        return Err("文本模型接口拒绝了过大的请求（413），请减少参考图或先用「长图切片」裁短参考图。".into());
    }
    if !status.is_success() {
        let text = resp.text().map_err(|e| format!("读取对话响应失败：{e}"))?;
        if let Ok(env) = serde_json::from_str::<ErrorEnvelope>(&text)
            && let Some(msg) = env.error.and_then(|d| d.message)
        {
            return Err(format!("对话接口返回 {}：{msg}", status.as_u16()));
        }
        if text.trim_start().starts_with('<') {
            return Err(format!("对话接口返回了网页（HTTP {}），请检查平台服务和网络代理。", status.as_u16()));
        }
        let snippet: String = text.chars().take(200).collect();
        return Err(format!("对话接口返回 {}：{snippet}", status.as_u16()));
    }

    let (raw_content, explicit_reasoning) = read_completion_body(BufReader::new(resp))?;
    let (inline_reasoning, reply) = split_think_blocks(&raw_content);
    let reasoning = [explicit_reasoning.trim(), &inline_reasoning]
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
    complete_with_options(base_url, api_key, &request, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layer_analysis_streams_only_for_6789() {
        let images = Some(ChatImages::LayerAnalysis(Path::new("cache")));
        assert!(stream_analysis("https://www.6789api.top/v1", images));
        assert!(stream_analysis("https://6789api.top", images));
        assert!(!stream_analysis("https://other.example/v1", images));
        assert!(!stream_analysis("https://6789api.top", None));
    }

    #[test]
    fn batch_planning_gets_ten_minutes_per_request() {
        assert_eq!(multimodal_timeout(true), Duration::from_secs(600));
        assert_eq!(multimodal_timeout(false), DEFAULT_CHAT_TIMEOUT);
    }

    #[test]
    fn slow_chat_reports_timeout_without_endpoint() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let input = serde_json::from_value(serde_json::json!({
            "providerId":"test", "model":"test", "userPrompt":"test"
        })).unwrap();
        let error = complete_with_timeout(&url, "test", &input, None, Duration::from_secs(1))
            .unwrap_err();
        assert!(error.contains("请求超时（1 秒）"), "{error}");
        assert!(!error.contains("127.0.0.1"));
    }

    #[test]
    fn reads_json_completion_and_keeps_the_first_choice() {
        let body = r#"
        {
            "choices": [
                {"message": {"content": [{"type": "text", "text": "第一屏"}], "reasoning": "规划布局"}},
                {"message": {"content": "其他答案"}}
            ]
        }
        "#;
        let (reply, reasoning) = read_completion_body(body.as_bytes()).unwrap();
        assert_eq!(reply, "第一屏");
        assert_eq!(reasoning, "规划布局");
    }

    #[test]
    fn explains_unusable_gateway_responses() {
        for (body, expected) in [
            ("\r\n ", "文本模型接口返回了空响应"),
            (
                "<!DOCTYPE html><title>Gateway</title>",
                "文本模型接口返回了网页",
            ),
            ("Bad Gateway", "文本模型接口返回了无法识别的数据"),
            (r#"{"error":{"message":"模型不可用"}}"#, "模型不可用"),
            (r#"{"code":429,"msg":"请求额度不足"}"#, "请求额度不足"),
        ] {
            let error = read_completion_body(body.as_bytes()).unwrap_err();
            assert!(error.contains(expected), "{error}");
        }
    }

    #[test]
    fn layer_plan_limits_pixels_even_for_small_files() {
        let root = std::env::temp_dir().join(format!("xm-plan-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("poster.png");
        image::RgbImage::new(1500, 2048).save(&path).unwrap();
        let file = path.to_str().unwrap();
        let url = layer_plan_image_url(file, &root).unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(url.split_once(',').unwrap().1).unwrap();
        assert_eq!(image::load_from_memory(&bytes).unwrap().into_rgb8().dimensions(), (750, 1024));
        assert_eq!(image::image_dimensions(&path).unwrap(), (1500, 2048));
        assert_eq!(reverse_image_url(file, &root, 1).unwrap(), file_to_data_url(file).unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reverse_prompt_compresses_medium_images_and_reports_missing_files() {
        let root = std::env::temp_dir().join(format!("xm-reverse-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("reference.png");
        let file = path.to_str().unwrap();
        assert!(reverse_image_url(file, &root, 1).is_err());
        image::RgbImage::new(800, 600).save(&path).unwrap();
        assert_eq!(reverse_image_url(file, &root, 1).unwrap(), file_to_data_url(file).unwrap());
        std::fs::OpenOptions::new().write(true).open(&path).unwrap()
            .set_len(3 * 1024 * 1024).unwrap();
        let url = reverse_image_url(file, &root, 4).unwrap();
        assert!(url.starts_with("data:image/jpeg;base64,"));
        assert!(url.len() < 512 * 1024);
        assert_eq!(path.metadata().unwrap().len(), 3 * 1024 * 1024);
        std::fs::remove_dir_all(root).unwrap();
    }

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

    #[test]
    fn bounded_chat_images_flattens_alpha_pngs_and_keeps_total_within_budget() {
        let root = std::env::temp_dir().join(format!("xm-bounded-chat-{}", uuid::Uuid::new_v4()));
        let cache_dir = root.join("cache");
        std::fs::create_dir_all(&cache_dir).unwrap();

        let make_noisy_rgba_png = |name: &str, seed: u32| {
            let path = root.join(name);
            let mut img = image::RgbaImage::new(750, 1100);
            for (x, y, pixel) in img.enumerate_pixels_mut() {
                if x < 40 && y < 40 {
                    *pixel = image::Rgba([20, 40, 60, 0]);
                } else {
                    let v = x
                        .wrapping_mul(374_761_393)
                        .wrapping_add(y.wrapping_mul(668_265_263))
                        .wrapping_add(seed);
                    *pixel = image::Rgba([(v & 0xff) as u8, ((v >> 8) & 0xff) as u8, ((v >> 16) & 0xff) as u8, 255]);
                }
            }
            img.save(&path).unwrap();
            path
        };

        let alpha_a = make_noisy_rgba_png("a.png", 11);
        let small = root.join("small.png");
        image::RgbImage::from_pixel(64, 64, image::Rgb([180, 120, 90])).save(&small).unwrap();
        let alpha_b = make_noisy_rgba_png("b.png", 29);

        let a_orig_len = alpha_a.metadata().unwrap().len();
        let b_orig_len = alpha_b.metadata().unwrap().len();
        assert!(a_orig_len > 1024 * 1024, "fixture a should exceed 1 MiB, got {a_orig_len}");
        assert!(b_orig_len > 1024 * 1024, "fixture b should exceed 1 MiB, got {b_orig_len}");

        let paths = vec![
            alpha_a.to_string_lossy().into_owned(),
            small.to_string_lossy().into_owned(),
            alpha_b.to_string_lossy().into_owned(),
        ];
        let small_original = file_to_data_url(&paths[1]).unwrap();

        let urls = bounded_chat_image_data_urls(&paths, &cache_dir, STREAM_CHAT_IMAGES_BUDGET).unwrap();
        assert_eq!(urls.len(), 3);
        assert_eq!(urls[1], small_original, "small image should stay untouched and preserve order");
        assert!(urls[0].starts_with("data:image/jpeg;base64,"), "alpha PNG should flatten to JPEG");
        assert!(urls[2].starts_with("data:image/jpeg;base64,"), "alpha PNG should flatten to JPEG");
        let total_len: usize = urls.iter().map(String::len).sum();
        assert!(total_len <= STREAM_CHAT_IMAGES_BUDGET, "total b64 {total_len} exceeded budget");

        // Transparent corner should flatten onto white rather than black.
        let decoded = image::load_from_memory(
            &base64::engine::general_purpose::STANDARD
                .decode(urls[0].strip_prefix("data:image/jpeg;base64,").unwrap())
                .unwrap(),
        )
        .unwrap()
        .to_rgb8();
        let corner = decoded.get_pixel(4, 4).0;
        assert!(corner[0] > 240 && corner[1] > 240 && corner[2] > 240, "expected white corner, got {corner:?}");

        // Source files remain untouched on disk.
        assert_eq!(alpha_a.metadata().unwrap().len(), a_orig_len);
        assert_eq!(alpha_b.metadata().unwrap().len(), b_orig_len);

        // Missing file still reports a clear error.
        let missing = vec![root.join("missing.png").to_string_lossy().into_owned()];
        assert!(bounded_chat_image_data_urls(&missing, &cache_dir, STREAM_CHAT_IMAGES_BUDGET).is_err());

        std::fs::remove_dir_all(root).unwrap();
    }
}
