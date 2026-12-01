use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use reqwest::blocking::{multipart, Client};
use serde::{Deserialize, Serialize};

use crate::tasks::{Task, TaskKind};

pub fn endpoint(base_url: &str, kind: TaskKind) -> String {
    let prefix = api_prefix(base_url);
    match kind {
        TaskKind::Text2Image => format!("{prefix}/images/generations"),
        TaskKind::Image2Image => format!("{prefix}/images/edits"),
    }
}

pub fn api_prefix(base_url: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    if reqwest::Url::parse(base).is_ok_and(|url| url.path().trim_matches('/').is_empty()) {
        format!("{base}/v1")
    } else {
        base.into()
    }
}

pub fn gemini_generate_content_endpoint(base_url: &str, model: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let model_segment = model.trim().trim_start_matches("models/");
    let encoded_model = model_segment
        .replace('%', "%25")
        .replace(' ', "%20")
        .replace('?', "%3F")
        .replace('#', "%23")
        .replace(':', "%3A");

    if let Some(prefix) = strip_suffix_ignore_ascii_case(trimmed, "/v1beta") {
        return format!("{prefix}/v1beta/models/{encoded_model}:generateContent");
    }
    if let Some(prefix) = strip_suffix_ignore_ascii_case(trimmed, "/v1") {
        return format!("{prefix}/v1beta/models/{encoded_model}:generateContent");
    }
    if let Some(prefix) = strip_suffix_ignore_ascii_case(trimmed, "/openai") {
        return format!("{prefix}/v1beta/models/{encoded_model}:generateContent");
    }
    format!("{trimmed}/v1beta/models/{encoded_model}:generateContent")
}

fn strip_suffix_ignore_ascii_case<'a>(value: &'a str, suffix: &str) -> Option<&'a str> {
    if value.len() < suffix.len() {
        return None;
    }
    let split = value.len() - suffix.len();
    if value.is_char_boundary(split) && value[split..].eq_ignore_ascii_case(suffix) {
        Some(&value[..split])
    } else {
        None
    }
}

pub fn is_gemini_image_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    let short = lower.rsplit('/').next().unwrap_or(&lower);
    short.contains("nano-banana")
        || short.contains("banana")
        || (short.starts_with("gemini") && short.contains("image"))
}

fn sniff_image_mime(bytes: &[u8], hint_name: Option<&str>) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return "image/png";
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return "image/jpeg";
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "image/webp";
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return "image/gif";
    }
    if let Some(ext) = hint_name
        .and_then(|n| Path::new(n).extension())
        .and_then(|s| s.to_str())
    {
        match ext.to_ascii_lowercase().as_str() {
            "jpg" | "jpeg" => return "image/jpeg",
            "webp" => return "image/webp",
            "gif" => return "image/gif",
            _ => {}
        }
    }
    "image/png"
}

pub fn infer_gemini_image_config(size: Option<&str>) -> Option<(String, String)> {
    let raw = size?.trim();
    let (w_str, h_str) = raw.split_once('x').or_else(|| raw.split_once('X'))?;
    let width: u32 = w_str.trim().parse().ok()?;
    let height: u32 = h_str.trim().parse().ok()?;
    if width == 0 || height == 0 {
        return None;
    }

    let ratio = f64::from(width) / f64::from(height);
    const CANDIDATES: &[(&str, f64)] = &[
        ("1:1", 1.0),
        ("2:3", 2.0 / 3.0),
        ("3:2", 3.0 / 2.0),
        ("3:4", 3.0 / 4.0),
        ("4:3", 4.0 / 3.0),
        ("4:5", 4.0 / 5.0),
        ("5:4", 5.0 / 4.0),
        ("9:16", 9.0 / 16.0),
        ("16:9", 16.0 / 9.0),
        ("21:9", 21.0 / 9.0),
    ];
    let aspect = CANDIDATES
        .iter()
        .min_by(|a, b| (a.1 - ratio).abs().total_cmp(&(b.1 - ratio).abs()))
        .map(|(label, _)| (*label).to_string())
        .unwrap_or_else(|| "1:1".to_string());

    let long_edge = width.max(height);
    let image_size = if long_edge >= 3000 {
        "4K"
    } else if long_edge >= 1600 {
        "2K"
    } else {
        "1K"
    };

    Some((aspect, image_size.to_string()))
}

fn build_generation_payload(
    model: &str,
    prompt: &str,
    size: Option<&str>,
    quality: Option<&str>,
    n: Option<u64>,
) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("model".into(), serde_json::Value::String(model.to_owned()));
    map.insert("prompt".into(), serde_json::Value::String(prompt.to_owned()));
    if let Some(size) = size {
        map.insert("size".into(), serde_json::Value::String(size.to_owned()));
    }
    if let Some(quality) = quality {
        map.insert("quality".into(), serde_json::Value::String(quality.to_owned()));
    }
    if let Some(n) = n {
        map.insert("n".into(), serde_json::Value::Number(n.into()));
    }
    serde_json::Value::Object(map)
}

#[cfg(test)]
pub fn generation_body(task: &Task) -> serde_json::Value {
    build_generation_payload(
        &task.model,
        &task.prompt,
        task.params.get("size").and_then(|v| v.as_str()),
        task.params.get("quality").and_then(|value| value.as_str()),
        task.params.get("n").and_then(|v| v.as_u64()),
    )
}

#[derive(Deserialize)]
struct ImageResponse {
    data: Vec<ImageItem>,
}

#[derive(Deserialize)]
struct ImageItem {
    b64_json: Option<String>,
    url: Option<String>,
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: Option<ErrorDetail>,
}

#[derive(Deserialize)]
struct ErrorDetail {
    message: Option<String>,
}

#[derive(Deserialize)]
struct ModelsEnvelope {
    data: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    id: String,
    architecture: Option<ModelArchitecture>,
    #[serde(default)]
    supported_endpoint_types: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct ModelArchitecture {
    output_modalities: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelKind {
    Image,
    Chat,
    Video,
    Other,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct DiscoveredModel {
    pub id: String,
    pub kind: ModelKind,
}

fn model_kind_with_endpoints(id: &str, outputs: &[String], endpoints: &[String]) -> ModelKind {
    use ModelKind::*;

    for (modality, kind) in [("video", Video), ("image", Image), ("text", Chat)] {
        if outputs.iter().any(|output| output.eq_ignore_ascii_case(modality)) {
            return kind;
        }
    }
    if !outputs.is_empty() {
        return Other;
    }

    let endpoint_lower: Vec<String> = endpoints.iter().map(|e| e.to_ascii_lowercase()).collect();
    if endpoint_lower.iter().any(|e| e.contains("video")) {
        return Video;
    }
    if endpoint_lower.iter().any(|e| e.contains("image") || e.contains("mj") || e.contains("midjourney")) {
        return Image;
    }

    model_kind(id, &[])
}

pub fn model_kind(id: &str, outputs: &[String]) -> ModelKind {
    use ModelKind::*;

    for (modality, kind) in [("video", Video), ("image", Image), ("text", Chat)] {
        if outputs.iter().any(|output| output.eq_ignore_ascii_case(modality)) {
            return kind;
        }
    }
    if !outputs.is_empty() {
        return Other;
    }

    let full = id.trim().to_ascii_lowercase();
    let short = full.rsplit('/').next().unwrap_or(&full);
    let words: Vec<_> = short
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let has_word = |needle: &str| words.contains(&needle);
    let has_any_word = |list: &[&str]| list.iter().any(|w| has_word(w));
    let has_any_sub = |list: &[&str]| list.iter().any(|sub| short.contains(sub));

    if has_any_word(&[
        "embedding", "embeddings", "embed", "rerank", "reranker", "moderation",
        "tts", "whisper", "transcribe", "transcription", "realtime", "asr",
        "speech", "audio", "suno", "udio", "bge",
    ]) {
        return Other;
    }

    if has_any_word(&["video", "i2v", "t2v", "s2v", "v2v", "gen3", "gen4", "pika", "luma", "vidu", "sora", "veo", "kling", "hailuo", "pixverse", "mochi"])
        || has_any_sub(&["seedance", "cogvideo", "runway", "gen-3", "gen-4", "wan2.", "wan-2", "wan2_", "wanx-video", "hunyuan-video", "jimeng-video", "minimax-video", "ray-2"])
    {
        return Video;
    }

    if has_any_word(&["image", "images", "img", "flux", "imagen", "mj", "midjourney", "sdxl", "sd3", "kolors", "ideogram", "recraft", "kontext", "cogview", "wanx", "hidream", "bagel", "dalle", "jimeng"])
        || has_any_sub(&["dall-e", "stable-diffusion", "seedream", "nano-banana", "banana", "sd-3", "gpt-image", "qwen-image", "z-image", "ernie-irag"])
    {
        return Image;
    }

    if has_any_word(&[
        "gpt", "chatgpt", "claude", "gemini", "deepseek", "qwen", "qwq", "llama",
        "mistral", "mixtral", "grok", "glm", "kimi", "moonshot", "doubao",
        "o1", "o3", "o4", "gemma", "phi", "yi", "baichuan", "hunyuan", "ernie",
        "minimax", "abab", "sonar", "step", "internlm", "nemotron", "nova", "command",
    ]) || ["gpt-", "chatgpt-", "claude", "gemini", "deepseek", "qwen", "llama", "mistral", "grok", "glm-", "kimi", "doubao", "o1", "o3", "o4"]
        .iter().any(|prefix| short.starts_with(prefix))
    {
        return Chat;
    }
    Other
}

pub fn models_endpoint(base_url: &str) -> String {
    format!("{}/models", api_prefix(base_url))
}

pub fn fetch_models(base_url: &str, api_key: &str) -> Result<Vec<DiscoveredModel>, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let resp = client
        .get(models_endpoint(base_url))
        .bearer_auth(api_key)
        .send()
        .map_err(|e| {
            if e.is_timeout() {
                "拉取模型超时，请重试。".to_string()
            } else {
                format!("请求模型列表失败，请检查请求地址和网络连接。{e}")
            }
        })?;
    let status = resp.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 | 403 => format!("模型接口返回 {status}，请检查 API Key 和模型访问权限。"),
            404 => "找不到模型列表接口（404），请检查平台的请求地址。".into(),
            _ => format!("模型接口返回 {status}，请稍后重试。"),
        });
    }
    let text = resp.text().map_err(|e| format!("读取模型列表失败：{e}"))?;
    parse_models(&text)
}

fn parse_models(text: &str) -> Result<Vec<DiscoveredModel>, String> {
    let env: ModelsEnvelope =
        serde_json::from_str(text).map_err(|_| "平台未返回有效的模型列表，请检查请求地址。".to_string())?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for model in &env.data {
        let id = model.id.trim();
        if !id.is_empty() && !id.chars().any(|c| matches!(c, '\n' | '\r' | ','))
            && seen.insert(id)
        {
            let outputs = model.architecture.as_ref()
                .and_then(|architecture| architecture.output_modalities.as_deref())
                .unwrap_or_default();
            let endpoints = model.supported_endpoint_types.as_deref().unwrap_or_default();
            out.push(DiscoveredModel { id: id.into(), kind: model_kind_with_endpoints(id, outputs, endpoints) });
        }
    }
    Ok(out)
}

struct ReferenceImage {
    bytes: Vec<u8>,
    file_name: String,
    mime: &'static str,
}

struct UnifiedImageRequest<'a> {
    model: &'a str,
    prompt: &'a str,
    kind: TaskKind,
    size: Option<&'a str>,
    quality: Option<&'a str>,
    count: usize,
    references: Vec<ReferenceImage>,
    mask: Option<Vec<u8>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ImageProtocol {
    GeminiGenerateContent,
    OpenAiImages,
    OpenAiChatCompletions,
}

struct ProtocolError {
    status: Option<u16>,
    message: String,
    raw_body: String,
    retryable_fallback: bool,
}

impl ProtocolError {
    fn transport(message: String) -> Self {
        Self {
            status: None,
            message,
            raw_body: String::new(),
            retryable_fallback: false,
        }
    }

    fn parse(message: String, raw_body: String) -> Self {
        Self {
            status: Some(200),
            message,
            raw_body,
            retryable_fallback: true,
        }
    }

    fn http(status: u16, raw_body: String, gemini_preferred: bool) -> Self {
        let message = format_api_error(status, &raw_body);
        let retryable_fallback = is_fallback_http_error(status, &raw_body, gemini_preferred);
        Self {
            status: Some(status),
            message,
            raw_body,
            retryable_fallback,
        }
    }
}

fn is_safety_or_auth_error(status: u16, body_lower: &str) -> bool {
    if matches!(status, 401 | 402 | 403 | 429) {
        return true;
    }
    [
        "content_policy_violation",
        "moderation_blocked",
        "prohibited_content",
        "safety_block",
        "invalid_api_key",
        "insufficient_quota",
    ]
    .iter()
    .any(|needle| body_lower.contains(needle))
}

fn is_fallback_http_error(status: u16, raw_body: &str, gemini_preferred: bool) -> bool {
    let lower = raw_body.to_ascii_lowercase();
    if is_safety_or_auth_error(status, &lower) {
        return false;
    }
    if matches!(status, 404 | 405 | 501) {
        return true;
    }
    if gemini_preferred && matches!(status, 400 | 422 | 500 | 502 | 503) {
        return true;
    }
    if status == 400 || status == 422 {
        return [
            "not supported model for image generation",
            "use an imagen or configured gemini image model",
            "not supported for",
            "unsupported endpoint",
            "unsupported model",
            "does not support image",
            "invalid endpoint",
            "unknown route",
            "unknown url",
            "images/edits",
            "images/generations",
            "generatecontent",
            "only supports chat",
            "use /v1/chat/completions",
            "use /v1beta/models",
        ]
        .iter()
        .any(|needle| lower.contains(needle));
    }
    false
}

fn should_retry_gemini_without_image_config(err: &ProtocolError) -> bool {
    if err.status != Some(400) {
        return false;
    }
    let lower = err.raw_body.to_ascii_lowercase();
    [
        "imageconfig",
        "image_config",
        "imagesize",
        "image_size",
        "aspectratio",
        "aspect_ratio",
        "unknown name",
        "invalid json payload",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

pub fn execute(
    base_url: &str,
    api_key: &str,
    task: &Task,
    output_dir: &Path,
) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(output_dir).map_err(|e| format!("无法创建输出目录：{e}"))?;
    let client = image_request_client()?;

    let mut references = Vec::with_capacity(task.reference_paths.len());
    for (idx, p) in task.reference_paths.iter().enumerate() {
        let bytes = std::fs::read(p).map_err(|e| format!("读取参考图失败（{p}）：{e}"))?;
        let file_name = Path::new(p)
            .file_name()
            .and_then(|s| s.to_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("ref-{idx}.png"));
        let mime = sniff_image_mime(&bytes, Some(&file_name));
        references.push(ReferenceImage { bytes, file_name, mime });
    }

    let count = task
        .params
        .get("n")
        .and_then(|v| v.as_u64())
        .map(|n| n.clamp(1, 16) as usize)
        .unwrap_or(1);

    let req = UnifiedImageRequest {
        model: &task.model,
        prompt: &task.prompt,
        kind: task.kind,
        size: task.params.get("size").and_then(|v| v.as_str()),
        quality: task.params.get("quality").and_then(|v| v.as_str()),
        count,
        references,
        mask: None,
    };

    let items = execute_with_protocol_fallback(&client, base_url, api_key, &req)?;
    save_image_items(&client, &items, output_dir, &task.id)
}

pub fn inpaint_marked_region(
    base_url: &str,
    api_key: &str,
    model: &str,
    prompt: &str,
    source: Vec<u8>,
    mask: Vec<u8>,
) -> Result<Vec<u8>, String> {
    let instruction = if prompt.trim().is_empty() {
        "清除透明遮罩标记的内容，以周围画面的纹理、光线和结构补全该区域。保留其他位置的构图、颜色与内容。"
    } else {
        prompt.trim()
    };
    let images = edit_canvas_image_bytes(base_url, api_key, CanvasImageRequest {
        model,
        prompt: instruction,
        size: None,
        quality: None,
        count: 1,
        source,
        mask: Some(mask),
    })?;
    images.into_iter().next().ok_or_else(|| "接口未返回任何图片".into())
}

#[cfg(test)]
pub fn erase_marked_region(
    base_url: &str,
    api_key: &str,
    model: &str,
    source: Vec<u8>,
    mask: Vec<u8>,
) -> Result<Vec<u8>, String> {
    inpaint_marked_region(base_url, api_key, model, "", source, mask)
}

pub struct CanvasImageRequest<'a> {
    pub model: &'a str,
    pub prompt: &'a str,
    pub size: Option<&'a str>,
    pub quality: Option<&'a str>,
    pub count: u8,
    pub source: Vec<u8>,
    pub mask: Option<Vec<u8>>,
}

pub fn edit_canvas_image_bytes(
    base_url: &str,
    api_key: &str,
    edit: CanvasImageRequest<'_>,
) -> Result<Vec<Vec<u8>>, String> {
    let client = image_request_client()?;
    let count = usize::from(edit.count.max(1));
    let source_mime = sniff_image_mime(&edit.source, Some("source.png"));
    let req = UnifiedImageRequest {
        model: edit.model,
        prompt: edit.prompt,
        kind: TaskKind::Image2Image,
        size: edit.size,
        quality: edit.quality,
        count,
        references: vec![ReferenceImage {
            bytes: edit.source,
            file_name: "source.png".to_string(),
            mime: source_mime,
        }],
        mask: edit.mask,
    };
    let items = execute_with_protocol_fallback(&client, base_url, api_key, &req)?;
    items
        .iter()
        .take(count)
        .map(|item| image_item_bytes(&client, item))
        .collect()
}

fn execute_with_protocol_fallback(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
) -> Result<Vec<ImageItem>, String> {
    let gemini_preferred = is_gemini_image_model(req.model);
    let plan: [ImageProtocol; 3] = if gemini_preferred {
        [
            ImageProtocol::GeminiGenerateContent,
            ImageProtocol::OpenAiImages,
            ImageProtocol::OpenAiChatCompletions,
        ]
    } else {
        [
            ImageProtocol::OpenAiImages,
            ImageProtocol::GeminiGenerateContent,
            ImageProtocol::OpenAiChatCompletions,
        ]
    };

    let mut primary_error: Option<String> = None;
    for protocol in plan {
        let outcome = match protocol {
            ImageProtocol::GeminiGenerateContent => {
                request_gemini_images(client, base_url, api_key, req, gemini_preferred)
            }
            ImageProtocol::OpenAiImages => {
                request_openai_images(client, base_url, api_key, req, gemini_preferred)
            }
            ImageProtocol::OpenAiChatCompletions => {
                request_openai_chat_images(client, base_url, api_key, req, gemini_preferred)
            }
        };
        match outcome {
            Ok(items) => return Ok(items),
            Err(err) => {
                if !err.retryable_fallback {
                    return Err(err.message);
                }
                if primary_error.is_none() {
                    primary_error = Some(err.message);
                }
            }
        }
    }

    Err(primary_error.unwrap_or_else(|| "生图接口调用失败".to_string()))
}

fn send_http_body(
    response: Result<reqwest::blocking::Response, reqwest::Error>,
    gemini_preferred: bool,
) -> Result<String, ProtocolError> {
    let response = response.map_err(|e| ProtocolError::transport(format!("请求失败：{e}")))?;
    let status = response.status();
    let text = response
        .text()
        .map_err(|e| ProtocolError::transport(format!("读取响应失败：{e}")))?;
    if !status.is_success() {
        return Err(ProtocolError::http(status.as_u16(), text, gemini_preferred));
    }
    Ok(text)
}

fn request_openai_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = endpoint(base_url, req.kind);
    let response = match req.kind {
        TaskKind::Text2Image => {
            let body = build_generation_payload(
                req.model,
                req.prompt,
                req.size,
                req.quality,
                Some(req.count as u64),
            );
            client.post(&url).bearer_auth(api_key).json(&body).send()
        }
        TaskKind::Image2Image => {
            let form = build_unified_edit_form(req).map_err(ProtocolError::transport)?;
            client.post(&url).bearer_auth(api_key).multipart(form).send()
        }
    };
    let body = send_http_body(response, gemini_preferred)?;
    response_image_items(&body).map_err(|msg| ProtocolError::parse(msg, body))
}

fn build_unified_edit_form(req: &UnifiedImageRequest<'_>) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new()
        .text("model", req.model.to_owned())
        .text("prompt", req.prompt.to_owned());
    if let Some(size) = req.size {
        form = form.text("size", size.to_owned());
    }
    if let Some(quality) = req.quality {
        form = form.text("quality", quality.to_owned());
    }
    if req.count > 1 || req.mask.is_none() {
        form = form.text("n", req.count.to_string());
    }
    for reference in &req.references {
        let mut part = multipart::Part::bytes(reference.bytes.clone())
            .file_name(reference.file_name.clone());
        if req.mask.is_some() {
            part = part
                .mime_str("image/png")
                .map_err(|error| format!("无法封装编辑图片：{error}"))?;
        }
        form = form.part("image", part);
    }
    if let Some(mask) = &req.mask {
        let mask_part = multipart::Part::bytes(mask.clone())
            .file_name("mask.png")
            .mime_str("image/png")
            .map_err(|error| format!("无法封装编辑图片：{error}"))?;
        form = form.part("mask", mask_part);
    }
    Ok(form)
}

fn build_gemini_payload(req: &UnifiedImageRequest<'_>, include_image_config: bool) -> serde_json::Value {
    let b64 = base64::engine::general_purpose::STANDARD;
    let mut parts = Vec::with_capacity(req.references.len() + 2);
    for reference in &req.references {
        parts.push(serde_json::json!({
            "inlineData": {
                "mimeType": reference.mime,
                "data": b64.encode(&reference.bytes),
            }
        }));
    }
    if let Some(mask) = &req.mask {
        parts.push(serde_json::json!({
            "inlineData": {
                "mimeType": "image/png",
                "data": b64.encode(mask),
            }
        }));
    }
    parts.push(serde_json::json!({ "text": req.prompt }));

    let mut generation_config = serde_json::Map::new();
    generation_config.insert(
        "responseModalities".into(),
        serde_json::json!(["TEXT", "IMAGE"]),
    );
    if include_image_config
        && let Some((aspect_ratio, image_size)) = infer_gemini_image_config(req.size)
    {
        generation_config.insert(
            "imageConfig".into(),
            serde_json::json!({
                "aspectRatio": aspect_ratio,
                "imageSize": image_size,
            }),
        );
    }

    serde_json::json!({
        "contents": [{
            "role": "user",
            "parts": parts,
        }],
        "generationConfig": serde_json::Value::Object(generation_config),
    })
}

fn request_gemini_once(
    client: &Client,
    url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    include_image_config: bool,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let payload = build_gemini_payload(req, include_image_config);
    let response = client
        .post(url)
        .bearer_auth(api_key)
        .header("x-goog-api-key", api_key)
        .json(&payload)
        .send();
    let body = send_http_body(response, gemini_preferred)?;
    extract_gemini_images(&body).map_err(|msg| ProtocolError::parse(msg, body))
}

fn request_gemini_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = gemini_generate_content_endpoint(base_url, req.model);
    let mut use_image_config = infer_gemini_image_config(req.size).is_some();
    let first = match request_gemini_once(client, &url, api_key, req, use_image_config, gemini_preferred) {
        Ok(items) => items,
        Err(err) if use_image_config && should_retry_gemini_without_image_config(&err) => {
            use_image_config = false;
            request_gemini_once(client, &url, api_key, req, false, gemini_preferred)?
        }
        Err(err) => return Err(err),
    };

    let mut collected = first;
    while collected.len() < req.count {
        match request_gemini_once(client, &url, api_key, req, use_image_config, gemini_preferred) {
            Ok(mut more) if !more.is_empty() => collected.append(&mut more),
            _ => break,
        }
    }
    collected.truncate(req.count);
    Ok(collected)
}

fn request_openai_chat_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let url = format!("{}/chat/completions", api_prefix(base_url));
    let content = if req.references.is_empty() && req.mask.is_none() {
        serde_json::Value::String(req.prompt.to_owned())
    } else {
        let mut items = Vec::with_capacity(req.references.len() + 2);
        for reference in &req.references {
            let data_url = format!("data:{};base64,{}", reference.mime, b64.encode(&reference.bytes));
            items.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": data_url },
            }));
        }
        if let Some(mask) = &req.mask {
            let data_url = format!("data:image/png;base64,{}", b64.encode(mask));
            items.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": data_url },
            }));
        }
        items.push(serde_json::json!({ "type": "text", "text": req.prompt }));
        serde_json::Value::Array(items)
    };

    let payload = serde_json::json!({
        "model": req.model,
        "stream": false,
        "messages": [{
            "role": "user",
            "content": content,
        }],
    });

    let response = client
        .post(&url)
        .bearer_auth(api_key)
        .json(&payload)
        .send();
    let body = send_http_body(response, gemini_preferred)?;
    extract_chat_images(&body).map_err(|msg| ProtocolError::parse(msg, body))
}

fn item_from_data_or_url(raw: &str) -> Option<ImageItem> {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '<' | '>' | ')' | ']'));
    if let Some(rest) = trimmed.strip_prefix("data:image/")
        && let Some((_, b64_part)) = rest.split_once(";base64,")
    {
        let cleaned: String = b64_part.chars().filter(|c| !c.is_whitespace()).collect();
        if !cleaned.is_empty() {
            return Some(ImageItem {
                b64_json: Some(cleaned),
                url: None,
            });
        }
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(ImageItem {
            b64_json: None,
            url: Some(trimmed.to_string()),
        });
    }
    None
}

fn extract_images_from_text(text: &str, out: &mut Vec<ImageItem>) {
    let mut cursor = text;
    while let Some(pos) = cursor.find("data:image/") {
        let rest = &cursor[pos..];
        let Some(marker) = rest.find(";base64,") else {
            cursor = &rest["data:image/".len()..];
            continue;
        };
        let b64_start = marker + ";base64,".len();
        let after = &rest[b64_start..];
        let end = after
            .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '\r' | '\n')))
            .unwrap_or(after.len());
        let cleaned: String = after[..end].chars().filter(|c| !c.is_whitespace()).collect();
        if !cleaned.is_empty() {
            out.push(ImageItem {
                b64_json: Some(cleaned),
                url: None,
            });
        }
        cursor = &after[end..];
    }

    let mut md_cursor = text;
    while let Some(start) = md_cursor.find("![") {
        let rest = &md_cursor[start + 2..];
        let Some(mid) = rest.find("](") else {
            break;
        };
        let url_part = &rest[mid + 2..];
        let Some(end) = url_part.find(')') else {
            break;
        };
        let candidate = url_part[..end].trim();
        if !candidate.starts_with("data:image/")
            && let Some(item) = item_from_data_or_url(candidate)
        {
            out.push(item);
        }
        md_cursor = &url_part[end + 1..];
    }

    if out.is_empty() {
        for token in text.split_whitespace() {
            if let Some(item) = item_from_data_or_url(token) {
                out.push(item);
            }
        }
    }
}

fn extract_gemini_images(body: &str) -> Result<Vec<ImageItem>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;

    if value.get("data").and_then(|d| d.as_array()).is_some()
        && let Ok(items) = response_image_items(body)
    {
        return Ok(items);
    }

    let mut items = Vec::new();
    if let Some(candidates) = value.get("candidates").and_then(|v| v.as_array()) {
        for candidate in candidates {
            let Some(parts) = candidate
                .get("content")
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.as_array())
            else {
                continue;
            };
            for part in parts {
                if let Some(inline) = part.get("inlineData").or_else(|| part.get("inline_data"))
                    && let Some(data) = inline.get("data").and_then(|d| d.as_str())
                {
                    let cleaned: String = data.chars().filter(|c| !c.is_whitespace()).collect();
                    if !cleaned.is_empty() {
                        items.push(ImageItem {
                            b64_json: Some(cleaned),
                            url: None,
                        });
                    }
                }
                if let Some(file_data) = part.get("fileData").or_else(|| part.get("file_data"))
                    && let Some(uri) = file_data
                        .get("fileUri")
                        .or_else(|| file_data.get("file_uri"))
                        .and_then(|u| u.as_str())
                    && let Some(item) = item_from_data_or_url(uri)
                {
                    items.push(item);
                }
                if let Some(text) = part.get("text").and_then(|t| t.as_str()) {
                    extract_images_from_text(text, &mut items);
                }
            }
        }
    }

    if items.is_empty() {
        if let Some(reason) = value
            .get("candidates")
            .and_then(|c| c.as_array())
            .and_then(|arr| arr.first())
            .and_then(|c| c.get("finishReason"))
            .and_then(|r| r.as_str())
            && !reason.eq_ignore_ascii_case("STOP")
        {
            return Err(format!("模型未返回图片（finishReason: {reason}）"));
        }
        return Err("接口未返回任何图片".into());
    }
    Ok(items)
}

fn extract_chat_images(body: &str) -> Result<Vec<ImageItem>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;
    let mut items = Vec::new();

    if let Some(choices) = value.get("choices").and_then(|v| v.as_array()) {
        for choice in choices {
            let Some(message) = choice.get("message") else {
                continue;
            };
            if let Some(images) = message.get("images").and_then(|v| v.as_array()) {
                for entry in images {
                    if let Some(raw) = entry.as_str() {
                        if let Some(item) = item_from_data_or_url(raw) {
                            items.push(item);
                        }
                    } else if let Some(b64) = entry.get("b64_json").and_then(|v| v.as_str()) {
                        items.push(ImageItem {
                            b64_json: Some(b64.trim().to_string()),
                            url: None,
                        });
                    } else if let Some(raw) = entry
                        .get("image_url")
                        .and_then(|v| v.get("url").or(Some(v)))
                        .and_then(|v| v.as_str())
                        .or_else(|| entry.get("url").and_then(|v| v.as_str()))
                        && let Some(item) = item_from_data_or_url(raw)
                    {
                        items.push(item);
                    }
                }
            }
            match message.get("content") {
                Some(serde_json::Value::String(text)) => extract_images_from_text(text, &mut items),
                Some(serde_json::Value::Array(parts)) => {
                    for part in parts {
                        if let Some(b64) = part.get("b64_json").and_then(|v| v.as_str()) {
                            items.push(ImageItem {
                                b64_json: Some(b64.trim().to_string()),
                                url: None,
                            });
                        } else if let Some(raw) = part
                            .get("image_url")
                            .and_then(|v| v.get("url").or(Some(v)))
                            .and_then(|v| v.as_str())
                            .or_else(|| part.get("url").and_then(|v| v.as_str()))
                            && let Some(item) = item_from_data_or_url(raw)
                        {
                            items.push(item);
                        } else if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
                            extract_images_from_text(text, &mut items);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    if items.is_empty() {
        return Err("接口未返回任何图片".into());
    }
    Ok(items)
}

fn image_request_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))
}

fn format_api_error(code: u16, body: &str) -> String {
    if let Ok(env) = serde_json::from_str::<ErrorEnvelope>(body)
        && let Some(msg) = env.error.and_then(|d| d.message)
    {
        return format!("接口返回 {code}：{msg}");
    }
    let snippet: String = body.chars().take(200).collect();
    format!("接口返回 {code}：{snippet}")
}

fn save_image_items(
    client: &Client,
    items: &[ImageItem],
    output_dir: &Path,
    task_id: &str,
) -> Result<Vec<String>, String> {
    let mut saved = Vec::with_capacity(items.len());
    for (idx, item) in items.iter().enumerate() {
        let target: PathBuf = output_dir.join(format!("{task_id}-{idx}.png"));
        std::fs::write(&target, image_item_bytes(client, item)?)
            .map_err(|e| format!("写入图片失败：{e}"))?;
        saved.push(target.to_string_lossy().into_owned());
    }
    Ok(saved)
}

#[cfg(test)]
fn save_response_images(
    client: &Client,
    body: &str,
    output_dir: &Path,
    task_id: &str,
) -> Result<Vec<String>, String> {
    let items = response_image_items(body)?;
    save_image_items(client, &items, output_dir, task_id)
}

fn response_image_items(body: &str) -> Result<Vec<ImageItem>, String> {
    let parsed: ImageResponse =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;
    if parsed.data.is_empty() {
        return Err("接口未返回任何图片".into());
    }
    Ok(parsed.data)
}

fn image_item_bytes(client: &Client, item: &ImageItem) -> Result<Vec<u8>, String> {
    if let Some(b64) = &item.b64_json {
        return base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("图片编码无效：{e}"));
    }
    let url = item.url.as_deref().ok_or("结果项缺少 b64_json 和 url")?;
    let response = client
        .get(url)
        .send()
        .map_err(|e| format!("下载结果图失败：{e}"))?;
    if !response.status().is_success() {
        return Err(format!("下载结果图返回 {}", response.status().as_u16()));
    }
    response.bytes()
        .map(|bytes| bytes.to_vec())
        .map_err(|e| format!("读取结果图失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tasks::TaskStatus;

    fn sample_task(params: serde_json::Value) -> Task {
        Task {
            id: "t1".into(),
            kind: TaskKind::Text2Image,
            status: TaskStatus::Running,
            provider_id: "p1".into(),
            model: "gpt-image-1".into(),
            prompt: "一只猫".into(),
            params,
            reference_paths: vec![],
            result_paths: vec![],
            error: None,
            remote_id: None,
            attempts: 1,
            created_at: 0,
            updated_at: 0,
            started_at: Some(0),
            canvas_log_hidden: false,
        }
    }

    #[test]
    fn builds_endpoints() {
        assert_eq!(
            endpoint("https://api.example.com", TaskKind::Text2Image),
            "https://api.example.com/v1/images/generations"
        );
        assert_eq!(
            endpoint("https://api.example.com/v1/", TaskKind::Image2Image),
            "https://api.example.com/v1/images/edits"
        );
        assert_eq!(
            models_endpoint("https://api.example.com/"),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            models_endpoint("https://api.example.com/v1"),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            models_endpoint("https://api.example.com/compatible-mode/v1/"),
            "https://api.example.com/compatible-mode/v1/models"
        );
    }

    #[test]
    fn parses_and_classifies_model_catalog() {
        let models = parse_models(r#"{"data":[
            {"id":" gemini-3-pro-image-preview "},
            {"id":"gemini-3-pro-image-preview"},
            {"id":"claude-opus-5"},
            {"id":"provider/veo-3"},
            {"id":"text-embedding-3-small"},
            {"id":"gpt-custom","architecture":{"output_modalities":["text","image"]}},
            {"id":"vendor/custom","architecture":{"output_modalities":["audio"]}},
            {"id":"doubao-seedream-3-0-t2i"},
            {"id":"doubao-seedance-1-0-pro"},
            {"id":"jimeng-3.0"},
            {"id":"kuaishou-kling-v2"},
            {"id":"custom-art","supported_endpoint_types":["openai","image-generation"]},
            {"id":" "},
            {"id":"invalid,model"}
        ]}"#).unwrap();
        let actual: Vec<_> = models.iter().map(|model| (model.id.as_str(), &model.kind)).collect();
        assert_eq!(actual, vec![
            ("gemini-3-pro-image-preview", &ModelKind::Image),
            ("claude-opus-5", &ModelKind::Chat),
            ("provider/veo-3", &ModelKind::Video),
            ("text-embedding-3-small", &ModelKind::Other),
            ("gpt-custom", &ModelKind::Image),
            ("vendor/custom", &ModelKind::Other),
            ("doubao-seedream-3-0-t2i", &ModelKind::Image),
            ("doubao-seedance-1-0-pro", &ModelKind::Video),
            ("jimeng-3.0", &ModelKind::Image),
            ("kuaishou-kling-v2", &ModelKind::Video),
            ("custom-art", &ModelKind::Image),
        ]);
        assert!(parse_models(r#"{"data":[]}"#).unwrap().is_empty());
        assert!(parse_models(r#"{"error":{"message":"invalid token"}}"#).is_err());
        assert!(parse_models("<html>").is_err());
    }

    #[test]
    fn requests_catalog_with_bearer_auth() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut request = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                request.push_str(&line);
            }
            let body = r#"{"object":"list","data":[{"id":"gpt-image-1"}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            request
        });
        let result = fetch_models(&format!("http://{address}"), "test-key").unwrap();
        let request = server.join().unwrap().to_ascii_lowercase();
        assert!(request.starts_with("get /v1/models http/1.1\r\n"));
        assert!(request.contains("authorization: bearer test-key\r\n"));
        assert_eq!(result, vec![DiscoveredModel { id: "gpt-image-1".into(), kind: ModelKind::Image }]);
    }

    #[test]
    fn erase_sends_source_and_alpha_mask_as_separate_png_parts() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let source = b"source-png-fixture".to_vec();
        let mask = b"mask-png-fixture".to_vec();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut headers = String::new();
            let mut length = 0;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
                headers.push_str(&line);
            }
            let mut received = vec![0; length];
            reader.read_exact(&mut received).unwrap();
            let payload = r#"{"data":[{"b64_json":"Zml4dHVyZS1yZXN1bHQ="}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{payload}", payload.len()).unwrap();
            (headers.to_ascii_lowercase(), String::from_utf8(received).unwrap())
        });

        let result = erase_marked_region(&format!("http://{address}"), "qa-key", "qa-image", source, mask).unwrap();
        let (headers, payload) = server.join().unwrap();
        assert!(headers.starts_with("post /v1/images/edits http/1.1\r\n"));
        assert!(headers.contains("authorization: bearer qa-key\r\n"));
        assert!(payload.contains("name=\"image\"; filename=\"source.png\"\r\nContent-Type: image/png\r\n\r\nsource-png-fixture"));
        assert!(payload.contains("name=\"mask\"; filename=\"mask.png\"\r\nContent-Type: image/png\r\n\r\nmask-png-fixture"));
        assert_eq!(result, b"fixture-result");
    }

    #[test]
    fn builds_generation_body() {
        let t = sample_task(serde_json::json!({"size": "1024x1024", "n": 2, "extra": true}));
        let body = generation_body(&t);
        assert_eq!(body["model"], "gpt-image-1");
        assert_eq!(body["prompt"], "一只猫");
        assert_eq!(body["size"], "1024x1024");
        assert_eq!(body["n"], 2);
        assert!(body.get("extra").is_none());
    }

    #[test]
    fn saves_base64_and_formats_errors() {
        let dir = std::env::temp_dir().join(format!("xm-img-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let client = Client::new();
        let raw = r#"{"data":[{"b64_json":"aGVsbG8="}]}"#;
        let out = save_response_images(&client, raw, &dir, "t9").unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(std::fs::read(&out[0]).unwrap(), b"hello");
        let _ = std::fs::remove_dir_all(&dir);

        let err = format_api_error(401, r#"{"error":{"message":"bad key"}}"#);
        assert_eq!(err, "接口返回 401：bad key");
    }

    #[test]
    fn builds_gemini_endpoints_and_image_configs() {
        assert_eq!(
            gemini_generate_content_endpoint("https://www.6789api.top", "nano-banana-2.1"),
            "https://www.6789api.top/v1beta/models/nano-banana-2.1:generateContent"
        );
        assert_eq!(
            gemini_generate_content_endpoint("https://www.6789api.top/v1/", "nano-banana-2.1"),
            "https://www.6789api.top/v1beta/models/nano-banana-2.1:generateContent"
        );
        assert_eq!(
            gemini_generate_content_endpoint("https://generativelanguage.googleapis.com/v1beta", "models/gemini-2.5-flash-image"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"
        );
        assert_eq!(
            gemini_generate_content_endpoint("https://proxy.example.com/custom/v1", "gemini-3-pro-image-preview"),
            "https://proxy.example.com/custom/v1beta/models/gemini-3-pro-image-preview:generateContent"
        );
        assert!(is_gemini_image_model("nano-banana-2.1"));
        assert!(is_gemini_image_model("gemini-3.1-flash-image-preview"));
        assert!(!is_gemini_image_model("gpt-image-2"));
        assert!(!is_gemini_image_model("doubao-seedream-3-0-t2i"));

        assert_eq!(infer_gemini_image_config(Some("4096x4096")), Some(("1:1".into(), "4K".into())));
        assert_eq!(infer_gemini_image_config(Some("2048x1152")), Some(("16:9".into(), "2K".into())));
        assert_eq!(infer_gemini_image_config(Some("1024x1536")), Some(("2:3".into(), "1K".into())));
    }

    fn read_http_request(stream: &mut std::net::TcpStream) -> (String, String) {
        use std::io::{BufRead, BufReader, Read};
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut reader = BufReader::new(stream);
        let mut headers = String::new();
        let mut length = 0usize;
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap_or(0);
            }
            headers.push_str(&line);
        }
        let mut body = vec![0u8; length];
        if length > 0 {
            reader.read_exact(&mut body).unwrap();
        }
        (headers, String::from_utf8_lossy(&body).into_owned())
    }

    #[test]
    fn nano_banana_image2image_routes_to_gemini_generate_content() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut stream);
            let payload = r#"{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"Z2VtaW5pLXJldG91Y2g="}}]}}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{payload}", payload.len()).unwrap();
            (headers, body)
        });

        let dir = std::env::temp_dir().join(format!("xm-gemini-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ref_path = dir.join("frame.png");
        let mut png_bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        png_bytes.extend_from_slice(b"ref-body");
        std::fs::write(&ref_path, &png_bytes).unwrap();

        let mut task = sample_task(serde_json::json!({"size": "4096x4096", "n": 1}));
        task.kind = TaskKind::Image2Image;
        task.model = "nano-banana-2.1".into();
        task.prompt = "将背景改成纯白并精修相框".into();
        task.reference_paths = vec![ref_path.to_string_lossy().into_owned()];

        let out = execute(&format!("http://{address}/v1"), "k-6789", &task, &dir).unwrap();
        let (headers, body) = server.join().unwrap();
        let headers_lower = headers.to_ascii_lowercase();
        assert!(headers_lower.starts_with("post /v1beta/models/nano-banana-2.1:generatecontent http/1.1\r\n"));
        assert!(headers_lower.contains("authorization: bearer k-6789\r\n"));
        assert!(headers_lower.contains("x-goog-api-key: k-6789\r\n"));

        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["generationConfig"]["imageConfig"]["aspectRatio"], "1:1");
        assert_eq!(parsed["generationConfig"]["imageConfig"]["imageSize"], "4K");
        assert_eq!(parsed["contents"][0]["parts"][0]["inlineData"]["mimeType"], "image/png");
        assert_eq!(parsed["contents"][0]["parts"][1]["text"], "将背景改成纯白并精修相框");

        assert_eq!(out.len(), 1);
        assert_eq!(std::fs::read(&out[0]).unwrap(), b"gemini-retouch");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_from_openai_images_400_to_gemini_generate_content() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut seen_paths = Vec::new();
            for step in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, _body) = read_http_request(&mut stream);
                let first_line = headers.lines().next().unwrap_or("").to_string();
                seen_paths.push(first_line);
                if step == 0 {
                    let err_body = r#"{"error":{"message":"not supported model for image generation, use an Imagen or configured Gemini image model"}}"#;
                    write!(stream, "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{err_body}", err_body.len()).unwrap();
                } else {
                    let ok_body = r#"{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"ZmFsbGJhY2stb2s="}}]}}]}"#;
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{ok_body}", ok_body.len()).unwrap();
                }
            }
            seen_paths
        });

        let dir = std::env::temp_dir().join(format!("xm-fb-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ref_path = dir.join("input.png");
        std::fs::write(&ref_path, b"raw-img").unwrap();

        let mut task = sample_task(serde_json::json!({"size": "2048x2048", "n": 1}));
        task.kind = TaskKind::Image2Image;
        task.model = "custom-proxy-art-v2".into();
        task.reference_paths = vec![ref_path.to_string_lossy().into_owned()];

        let out = execute(&format!("http://{address}"), "k-proxy", &task, &dir).unwrap();
        let paths = server.join().unwrap();
        assert!(paths[0].starts_with("POST /v1/images/edits "));
        assert!(paths[1].starts_with("POST /v1beta/models/custom-proxy-art-v2:generateContent "));
        assert_eq!(std::fs::read(&out[0]).unwrap(), b"fallback-ok");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_chat_completions_markdown_image() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut routes = Vec::new();
            for step in 0..3 {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, _body) = read_http_request(&mut stream);
                routes.push(headers.lines().next().unwrap_or("").to_string());
                if step < 2 {
                    let body = r#"{"error":{"message":"not supported model for image generation"}}"#;
                    write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
                } else {
                    let body = r#"{"choices":[{"message":{"content":"已完成精修\n![result](data:image/png;base64,Y2hhdC1pbWFnZQ==)"}}]}"#;
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
                }
            }
            routes
        });

        let dir = std::env::temp_dir().join(format!("xm-chat-img-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut task = sample_task(serde_json::json!({"size": "1024x1024", "n": 1}));
        task.model = "nano-banana-2".into();

        let out = execute(&format!("http://{address}"), "k-chat", &task, &dir).unwrap();
        let routes = server.join().unwrap();
        assert!(routes[0].starts_with("POST /v1beta/models/nano-banana-2:generateContent "));
        assert!(routes[1].starts_with("POST /v1/images/generations "));
        assert!(routes[2].starts_with("POST /v1/chat/completions "));
        assert_eq!(std::fs::read(&out[0]).unwrap(), b"chat-image");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn auth_401_does_not_trigger_fallback_requests() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (_headers, _body) = read_http_request(&mut stream);
            let body = r#"{"error":{"message":"invalid api key"}}"#;
            write!(stream, "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        });

        let dir = std::env::temp_dir().join(format!("xm-401-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut task = sample_task(serde_json::json!({"size": "1024x1024", "n": 1}));
        task.model = "nano-banana-2.1".into();

        let err = execute(&format!("http://{address}"), "bad-key", &task, &dir).unwrap_err();
        server.join().unwrap();
        assert_eq!(err, "接口返回 401：invalid api key");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
