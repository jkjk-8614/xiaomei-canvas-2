use std::collections::HashSet;
use std::io::Cursor;
use std::path::Path;
use std::time::Duration;

use base64::Engine;
use image::ImageDecoder;
use reqwest::blocking::{multipart, Client};
use serde::{Deserialize, Serialize};

use crate::tasks::{Task, TaskKind};
use crate::yanzu::Channel;

mod yanzu;

pub fn endpoint(base_url: &str, kind: TaskKind) -> String {
    let prefix = api_prefix(base_url);
    match kind {
        TaskKind::Text2Image => format!("{prefix}/images/generations"),
        TaskKind::Image2Image => format!("{prefix}/images/edits"),
        TaskKind::Video => unreachable!("video jobs never use the image client"),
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
    let trimmed = strip_suffix_ignore_ascii_case(trimmed, "/openai").unwrap_or(trimmed);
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

pub fn is_seedream_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    let short = lower.rsplit('/').next().unwrap_or(&lower);
    short.contains("seedream")
}

fn is_gpt_image_model(model: &str) -> bool {
    model
        .rsplit('/')
        .next()
        .is_some_and(|short| short.to_ascii_lowercase().contains("gpt-image"))
}

pub fn supports_openai_quality(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    let short = lower.rsplit('/').next().unwrap_or(&lower);
    short.contains("gpt-image") || short.contains("dall-e") || short == "auto"
}

pub fn clamp_size_to_2k(size: &str) -> Option<String> {
    let (w_str, h_str) = size.trim().split_once('x').or_else(|| size.trim().split_once('X'))?;
    let w: u32 = w_str.trim().parse().ok()?;
    let h: u32 = h_str.trim().parse().ok()?;
    if w == 0 || h == 0 {
        return None;
    }
    let area = u64::from(w) * u64::from(h);
    let max_area: u64 = 2048 * 2048;
    let max_edge: u32 = 2848;
    if area <= max_area && w.max(h) <= max_edge {
        return None;
    }
    let scale_area = (max_area as f64 / area as f64).sqrt();
    let scale_edge = f64::from(max_edge) / f64::from(w.max(h));
    let scale = scale_area.min(scale_edge);
    let align16 = |v: f64| -> u32 { (((v / 16.0).round() as i64) * 16).clamp(256, 2848) as u32 };
    let nw = align16(f64::from(w) * scale);
    let nh = align16(f64::from(h) * scale);
    if nw == w && nh == h {
        return None;
    }
    Some(format!("{nw}x{nh}"))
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

fn image_dimensions(size: Option<&str>) -> Option<(u32, u32)> {
    let raw = size?.trim();
    let (w_str, h_str) = raw.split_once('x').or_else(|| raw.split_once('X'))?;
    let width: u32 = w_str.trim().parse().ok()?;
    let height: u32 = h_str.trim().parse().ok()?;
    if width == 0 || height == 0 {
        return None;
    }
    Some((width, height))
}

pub(crate) fn is_nano_banana_3(model: &str) -> bool {
    model.trim().rsplit('/').next().is_some_and(|name| name.eq_ignore_ascii_case("gemini-nano-banana-3"))
}

fn is_nano_banana_8k(model: &str, width: u32, height: u32) -> bool {
    (is_nano_banana_3(model) || model == "nano-banana-3")
        && u64::from(width) * u64::from(height) >= 8192 * 4096
}

fn infer_gemini_image_config(size: Option<&str>, model: &str) -> Option<(String, String)> {
    let (width, height) = image_dimensions(size)?;
    let is_8k = is_nano_banana_8k(model, width, height);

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
    let extended_ratios: &[(&str, f64)] = if is_8k {
        &[("1:4", 0.25), ("1:8", 0.125), ("4:1", 4.0), ("8:1", 8.0)]
    } else {
        &[]
    };
    let aspect = CANDIDATES
        .iter()
        .chain(extended_ratios)
        .min_by(|a, b| (a.1 - ratio).abs().total_cmp(&(b.1 - ratio).abs()))
        .map(|(label, _)| (*label).to_string())
        .unwrap_or_else(|| "1:1".to_string());

    let long_edge = width.max(height);
    let image_size = if is_8k {
        "8K"
    } else if long_edge >= 3000 {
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
    if let Some(quality) = quality
        && supports_openai_quality(model)
    {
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
    #[serde(default)]
    data: Vec<ImageItem>,
}

#[derive(Deserialize)]
struct ImageItem {
    b64_json: Option<String>,
    url: Option<String>,
    fallback_url: Option<String>,
    mime_type: Option<String>,
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: Option<serde_json::Value>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub specs: Option<serde_json::Value>,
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

    if has_any_word(&["video", "i2v", "t2v", "s2v", "v2v", "gen3", "gen4", "pika", "luma", "vidu", "sora", "veo", "kling", "hailuo", "pixverse", "mochi", "happyhorse", "inkling", "happywan", "magi2", "omnihuman"])
        || short.contains("minimax-h3")
        || has_any_sub(&["seedance", "cogvideo", "runway", "gen-3", "gen-4", "gen4.", "wan2.", "wan-2", "wan2_", "wan3.", "wan-3", "wan3_", "wanx-video", "hunyuan-video", "jimeng-video", "minimax-video", "muse-video", "ray-2", "magi-2", "h3-highspeed", "lib-video"])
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
    let client = crate::network::blocking()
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
            out.push(DiscoveredModel { specs: None, id: id.into(), kind: model_kind_with_endpoints(id, outputs, endpoints) });
        }
    }
    Ok(out)
}

#[derive(Clone)]
struct ReferenceImage {
    bytes: Vec<u8>,
    file_name: String,
    mime: &'static str,
}

pub(crate) fn is_6789_api(base_url: &str) -> bool {
    reqwest::Url::parse(base_url.trim()).is_ok_and(|url| {
        matches!(url.host_str(), Some("6789api.top" | "www.6789api.top"))
    })
}

fn reference_upload_limit(base_url: &str, task: &Task) -> Option<usize> {
    const UPLOAD_LIMIT_6789: usize = 20 * 1024 * 1024;
    (task.kind == TaskKind::Image2Image
        && is_gpt_image_model(&task.model)
        && is_6789_api(base_url))
    .then_some(UPLOAD_LIMIT_6789)
}

fn fit_6789_gpt_image_2_size(base_url: &str, model: &str, size: Option<&str>) -> Option<String> {
    if !is_6789_api(base_url) {
        return None;
    }
    let model = model.trim().rsplit('/').next()?.to_ascii_lowercase();
    if model != "gpt-image-2" && !model.starts_with("gpt-image-2-") {
        return None;
    }

    const MAX_EDGE: u32 = 3840;
    const MAX_PIXELS: u64 = 8_294_400;
    let (width, height) = image_dimensions(size)?;
    let long_edge = width.max(height);
    let pixels = u64::from(width) * u64::from(height);
    if long_edge <= MAX_EDGE && pixels <= MAX_PIXELS {
        return None;
    }

    let scale = (f64::from(MAX_EDGE) / f64::from(long_edge))
        .min((MAX_PIXELS as f64 / pixels as f64).sqrt());
    let align = |edge: u32| ((f64::from(edge) * scale / 16.0).floor() as u32 * 16).max(16);
    Some(format!("{}x{}", align(width), align(height)))
}

fn fit_reference_upload(
    references: &mut [ReferenceImage],
    mut remaining: usize,
    max_edge: Option<u32>,
) -> Result<(), String> {
    let mut sizes: Vec<_> = references
        .iter()
        .map(|reference| reference.bytes.len())
        .collect();
    sizes.sort_unstable();
    // Preserve small references and split the rest of the budget across the larger ones.
    let mut pending = sizes.as_slice();
    let limit = loop {
        let Some((&size, rest)) = pending.split_first() else {
            return Ok(());
        };
        let limit = remaining / pending.len();
        if size > limit {
            break limit;
        }
        remaining -= size;
        pending = rest;
    };
    for (index, reference) in references.iter_mut().enumerate() {
        if reference.bytes.len() <= limit {
            continue;
        }
        let (bytes, extension) = crate::canvas_compression::compress_upload_image(
            std::mem::take(&mut reference.bytes),
            limit,
            max_edge,
        )
        .map_err(|_| {
            format!(
                "第 {} 张参考图无法自动压到平台上传上限内，请压缩参考图后重试。",
                index + 1
            )
        })?;
        reference.file_name = Path::new(&reference.file_name)
            .with_extension(extension)
            .to_string_lossy()
            .into_owned();
        reference.mime = sniff_image_mime(&bytes, Some(&reference.file_name));
        reference.bytes = bytes;
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ImageOutputFormat {
    TransparentPng,
    LayeredSvg,
}

impl ImageOutputFormat {
    pub(crate) fn from_params(params: &serde_json::Value) -> Result<Option<Self>, String> {
        params.get("outputFormat")
            .map(|format| serde_json::from_value(format.clone())
                .map_err(|_| "请选择透明 PNG 或分层 SVG 输出".into()))
            .transpose()
    }
}

#[derive(Clone)]
struct UnifiedImageRequest<'a> {
    model: &'a str,
    prompt: &'a str,
    kind: TaskKind,
    size: Option<&'a str>,
    gemini_image_size: Option<&'a str>,
    quality: Option<&'a str>,
    output_format: Option<ImageOutputFormat>,
    count: usize,
    references: Vec<ReferenceImage>,
    mask: Option<Vec<u8>>,
}

impl UnifiedImageRequest<'_> {
    fn requests_8k(&self) -> bool {
        image_dimensions(self.size).is_some_and(|(w, h)| is_nano_banana_8k(self.model, w, h))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ImageProtocol {
    GeminiGenerateContent,
    SeedreamGenerations,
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

    fn parse(status: u16, message: String, raw_body: String) -> Self {
        // A gateway can return a service error or an acknowledgement with a 2xx status.
        // Neither should trigger another generation through a different protocol.
        let detail = api_error_message(&raw_body);
        let retryable_fallback = status != 202 && detail.is_none();
        let message = match detail {
            Some(reason) => format!("接口返回 {status}：{reason}"),
            None if status == 202 => "接口返回 202：平台暂未返回图片，请先在平台查看原任务状态。".into(),
            None => message,
        };
        Self {
            status: Some(status),
            message,
            raw_body,
            retryable_fallback,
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

fn is_parameter_unsupported_error(status: u16, raw_body: &str) -> bool {
    if !matches!(status, 400 | 422) {
        return false;
    }
    let lower = raw_body.to_ascii_lowercase();
    if is_safety_or_auth_error(status, &lower) {
        return false;
    }
    if [
        "not supported model",
        "unsupported model",
        "unsupported endpoint",
        "unknown route",
        "invalid endpoint",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
    {
        return false;
    }
    [
        "请求参数不受支持",
        "参数不受支持",
        "不支持的参数",
        "不支持该参数",
        "参数无效",
        "参数错误",
        "分辨率不支持",
        "尺寸不支持",
        "unsupported parameter",
        "invalid parameter",
        "unknown parameter",
        "unrecognized request argument",
        "invalid_request_error",
        "invalid size",
        "unsupported size",
        "invalid quality",
        "does not support",
    ]
    .iter()
    .any(|needle| lower.contains(needle) || raw_body.contains(needle))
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
        if is_parameter_unsupported_error(status, raw_body) {
            return true;
        }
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
    if task.kind == TaskKind::Video { return Err("视频任务不能使用图片接口".into()); }
    std::fs::create_dir_all(output_dir).map_err(|e| format!("无法创建输出目录：{e}"))?;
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
    if let Some(limit) = reference_upload_limit(base_url, task) {
        fit_reference_upload(&mut references, limit, None)?;
    }

    let count = task
        .params
        .get("n")
        .and_then(|v| v.as_u64())
        .map(|n| n.clamp(1, 16) as usize)
        .unwrap_or(1);

    let output_format = ImageOutputFormat::from_params(&task.params)?;
    let req = UnifiedImageRequest {
        model: &task.model,
        prompt: &task.prompt,
        kind: task.kind,
        size: task.params.get("size").and_then(|v| v.as_str()),
        gemini_image_size: None,
        quality: task.params.get("quality").and_then(|v| v.as_str()),
        output_format,
        count,
        references,
        mask: None,
    };

    let client = image_request_client(&req, base_url)?;
    let channel = Channel::from_base(base_url);
    let items = match (channel, output_format) {
        (Some(Channel::Personal), _) => return Err("专用视频 Key 不能用于生图".into()),
        (Some(Channel::Standard), _) => yanzu::generate(&client, base_url, api_key, &req, &task.id)?,
        (_, Some(format)) => request_gemini_native_outputs(&client, base_url, api_key, &req, format)?,
        (_, None) => execute_with_protocol_fallback(&client, base_url, api_key, req)?,
    };
    save_image_items(&client, &items, output_dir, &task.id, output_format, channel)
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
        gemini_image_size: None,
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
    pub gemini_image_size: Option<&'a str>,
    pub quality: Option<&'a str>,
    pub count: u8,
    pub source: Vec<u8>,
    pub mask: Option<Vec<u8>>,
}

// Native decomposition generates and transfers up to six PNGs in one response.
const NATIVE_LAYER_TIMEOUT: Duration = Duration::from_secs(30 * 60);

fn native_layer_request(client: &Client, url: &str, api_key: &str) -> reqwest::blocking::RequestBuilder {
    gemini_request(client, url, api_key).timeout(NATIVE_LAYER_TIMEOUT)
}

pub(crate) fn decompose_canvas_image(
    base_url: &str,
    api_key: &str,
    model: &str,
    source: Vec<u8>,
    count: Option<u8>,
    resolution: &str,
    stream: bool,
) -> Result<Vec<Vec<u8>>, String> {
    let total = count.map_or_else(|| "3 to 6".into(), |n| n.to_string());
    let prompt = format!(
        "Decompose this image into {total} individually returned PNG layers, including the background. \
         Return them in stacking order, bottom first. Start with an opaque background, filling in \
         occluded areas. Isolate objects and lettering on separate transparent RGBA canvases. \
         Keep the original framing, coordinates, colors and typography. All canvases must have \
         identical dimensions. Never crop, re-center or rescale individual elements. \
         Do not include a preview, contact sheet or combined image."
    );
    let req = UnifiedImageRequest {
        model, prompt: &prompt, kind: TaskKind::Image2Image,
        size: None, gemini_image_size: None, quality: None, output_format: None,
        count: 1, mask: None,
        references: vec![ReferenceImage {
            bytes: source, file_name: "source.png".into(), mime: "image/png",
        }],
    };
    #[cfg(not(test))]
    let client = image_request_client(&req, base_url)?;
    #[cfg(test)]
    let client = Client::builder().no_proxy().build().unwrap();
    let mut payload = build_gemini_payload(&req, false);
    payload["generationConfig"] = serde_json::json!({
        "responseModalities": ["TEXT", "IMAGE"],
        "thinkingConfig": {"thinkingLevel": "HIGH", "includeThoughts": false},
        "imageConfig": {"imageSize": resolution, "imageOutputOptions": {"mimeType": "image/png"}}
    });
    let mut url = gemini_generate_content_endpoint(base_url, model);
    if stream {
        url.truncate(url.len() - "generateContent".len());
        url.push_str("streamGenerateContent?alt=sse");
    }
    let response = native_layer_request(&client, &url, api_key).json(&payload).send();
    let request_id = response.as_ref().ok().and_then(|r| {
        ["x-request-id", "x-oneapi-request-id", "x-new-api-request-id"].iter()
            .find_map(|name| r.headers().get(*name)?.to_str().ok().and_then(layer_request_id))
    });
    let items = read_image_response_with_context(response, true, extract_layer_response, true)
        .map_err(|e| {
            let message = match e.status {
                Some(503) => layer_unavailable(&e.message),
                _ if layer_error_is_503(&e.message) => layer_unavailable(&e.message),
                Some(502) => "平台网关未收到有效响应（502）。请先查看平台任务记录，避免重复扣费。".into(),
                Some(code @ (404 | 405 | 501)) if stream =>
                    format!("平台未提供流式分层接口（{code}），请改用普通接收。"),
                _ => e.message,
            };
            if let Some(id) = request_id && !message.contains("请求编号") {
                format!("{message} 请求编号 {id}")
            } else {
                message
            }
        })?;
    if !(3..=6).contains(&items.len()) {
        return Err(format!("接口返回了 {} 张图片，请确认平台支持 Nano Banana 3 原生多图层 PNG 输出（3–6 层）", items.len()));
    }
    items.iter().map(|item| image_item_bytes(&client, item)).collect()
}

pub fn edit_canvas_image_bytes(
    base_url: &str,
    api_key: &str,
    edit: CanvasImageRequest<'_>,
) -> Result<Vec<Vec<u8>>, String> {
    let count = usize::from(edit.count.max(1));
    let source_mime = sniff_image_mime(&edit.source, Some("source.png"));
    let req = UnifiedImageRequest {
        model: edit.model,
        prompt: edit.prompt,
        kind: TaskKind::Image2Image,
        size: edit.size,
        gemini_image_size: edit.gemini_image_size,
        quality: edit.quality,
        output_format: None,
        count,
        references: vec![ReferenceImage {
            bytes: edit.source,
            file_name: "source.png".to_string(),
            mime: source_mime,
        }],
        mask: edit.mask,
    };
    let client = image_request_client(&req, base_url)?;
    if let Some(channel) = Channel::from_base(base_url) {
        if channel == Channel::Personal {
            return Err("专用视频 Key 不能用于编辑图片".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        return yanzu::generate(&client, base_url, api_key, &req, &id)?
            .iter().take(count).map(yanzu::image_bytes).collect();
    }
    let items = execute_with_protocol_fallback(&client, base_url, api_key, req)?;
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
    req: UnifiedImageRequest<'_>,
) -> Result<Vec<ImageItem>, String> {
    let adjusted_size = fit_6789_gpt_image_2_size(base_url, req.model, req.size);
    let req = &UnifiedImageRequest {
        size: adjusted_size.as_deref().or(req.size),
        ..req
    };
    let gemini_preferred = is_gemini_image_model(req.model);
    let seedream_preferred = is_seedream_model(req.model) && req.mask.is_none();
    let plan: &[ImageProtocol] = if req.requests_8k() {
        &[ImageProtocol::GeminiGenerateContent, ImageProtocol::OpenAiImages]
    } else if gemini_preferred {
        &[
            ImageProtocol::GeminiGenerateContent,
            ImageProtocol::OpenAiImages,
            ImageProtocol::OpenAiChatCompletions,
        ]
    } else if seedream_preferred {
        &[
            ImageProtocol::SeedreamGenerations,
            ImageProtocol::OpenAiImages,
            ImageProtocol::OpenAiChatCompletions,
        ]
    } else if is_gpt_image_model(req.model) {
        &[ImageProtocol::OpenAiImages]
    } else {
        &[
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
            ImageProtocol::SeedreamGenerations => {
                request_seedream_images(client, base_url, api_key, req)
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

fn read_image_response(
    response: Result<reqwest::blocking::Response, reqwest::Error>,
    gemini_preferred: bool,
    parse_images: fn(&str) -> Result<Vec<ImageItem>, String>,
) -> Result<Vec<ImageItem>, ProtocolError> {
    read_image_response_with_context(response, gemini_preferred, parse_images, false)
}

fn read_image_response_with_context(
    response: Result<reqwest::blocking::Response, reqwest::Error>,
    gemini_preferred: bool,
    parse_images: fn(&str) -> Result<Vec<ImageItem>, String>,
    native_layers: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let transport = |action, error: reqwest::Error| {
        let timed_out = native_layers && error.is_timeout() && !error.is_connect();
        let connection_failed = native_layers && error.is_connect();
        let interrupted = native_layers && !error.is_builder();
        let message = image_network_error(action, error);
        ProtocolError::transport(if timed_out {
            "原生分层请求超时，平台可能仍在处理。请先查看平台任务记录，避免重复扣费。".into()
        } else if connection_failed {
            "原生分层连接失败，请检查平台地址和网络。重试前请查看平台任务记录，避免重复扣费。".into()
        } else if interrupted {
            format!("{action}时连接中断，未收到完整分层结果。请先查看平台任务记录，避免重复扣费。")
        } else {
            message
        })
    };
    let response = response.map_err(|error| transport("发送生图请求", error))?;
    let status = response.status();
    if native_layers && status.is_success() && response.headers()
        .get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("text/event-stream"))
    {
        return read_layer_events(std::io::BufReader::new(response)).map_err(ProtocolError::transport);
    }
    let text = response
        .text()
        .map_err(|error| transport("读取图片服务响应", error))?;
    if !status.is_success() {
        return Err(ProtocolError::http(status.as_u16(), text, gemini_preferred));
    }
    if native_layers && text.trim_start().starts_with('{') && text.contains("\"error\"")
        && let Ok(value) = serde_json::from_str::<serde_json::Value>(&text)
        && let Some(error) = value.get("error")
        && (error["code"] == 503 || error["code"] == "503")
    {
        return Err(ProtocolError::transport(layer_unavailable(error["message"].as_str().unwrap_or(""))));
    }
    parse_images(&text).map_err(|message| ProtocolError::parse(status.as_u16(), message, text))
}

fn image_network_error(action: &str, error: reqwest::Error) -> String {
    let message = if error.is_timeout() {
        format!("{action}超时，请稍后重试。")
    } else if error.is_builder() {
        format!("{action}失败，请检查 API 请求地址和密钥。")
    } else if error.is_connect() {
        "无法连接图片服务，请检查网络和 API 请求地址后重试。".into()
    } else {
        format!("{action}失败，请检查网络后重试。")
    };
    log::warn!("{action}失败：{}", error.without_url());
    message
}

#[derive(Clone, Copy)]
enum SeedreamImageField {
    Image,
    Images,
}

#[derive(Clone)]
struct SeedreamVariant {
    size: Option<String>,
    image_field: SeedreamImageField,
}

fn build_seedream_payload(
    req: &UnifiedImageRequest<'_>,
    data_urls: &[String],
    variant: &SeedreamVariant,
) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("model".into(), serde_json::Value::String(req.model.to_owned()));
    map.insert("prompt".into(), serde_json::Value::String(req.prompt.to_owned()));
    if let Some(size) = &variant.size {
        map.insert("size".into(), serde_json::Value::String(size.clone()));
    }
    if !data_urls.is_empty() {
        match variant.image_field {
            SeedreamImageField::Image => {
                let value = if data_urls.len() == 1 {
                    serde_json::Value::String(data_urls[0].clone())
                } else {
                    serde_json::Value::Array(
                        data_urls
                            .iter()
                            .cloned()
                            .map(serde_json::Value::String)
                            .collect(),
                    )
                };
                map.insert("image".into(), value);
            }
            SeedreamImageField::Images => {
                map.insert(
                    "images".into(),
                    serde_json::Value::Array(
                        data_urls
                            .iter()
                            .cloned()
                            .map(serde_json::Value::String)
                            .collect(),
                    ),
                );
            }
        }
    }
    serde_json::Value::Object(map)
}

fn request_seedream_once(
    client: &Client,
    url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    data_urls: &[String],
    variant: &SeedreamVariant,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let payload = build_seedream_payload(req, data_urls, variant);
    let response = client.post(url).bearer_auth(api_key).json(&payload).send();
    read_image_response(response, false, response_image_items)
}

fn request_seedream_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = endpoint(base_url, TaskKind::Text2Image);
    let b64 = base64::engine::general_purpose::STANDARD;
    let data_urls: Vec<String> = req
        .references
        .iter()
        .map(|r| format!("data:{};base64,{}", r.mime, b64.encode(&r.bytes)))
        .collect();

    let mut size_candidates: Vec<Option<String>> = Vec::new();
    if let Some(raw) = req.size.map(str::trim).filter(|s| !s.is_empty()) {
        size_candidates.push(Some(raw.to_string()));
        if let Some(clamped) = clamp_size_to_2k(raw) {
            size_candidates.push(Some(clamped));
            size_candidates.push(Some("2K".to_string()));
        }
    }
    size_candidates.push(None);

    let field_candidates: &[SeedreamImageField] = if data_urls.is_empty() {
        &[SeedreamImageField::Image]
    } else {
        &[SeedreamImageField::Image, SeedreamImageField::Images]
    };

    let mut variants = Vec::new();
    for &image_field in field_candidates {
        for size in &size_candidates {
            variants.push(SeedreamVariant {
                size: size.clone(),
                image_field,
            });
        }
    }

    let mut chosen: Option<SeedreamVariant> = None;
    let mut first_items: Option<Vec<ImageItem>> = None;
    let mut last_err: Option<ProtocolError> = None;

    for variant in variants {
        match request_seedream_once(client, &url, api_key, req, &data_urls, &variant) {
            Ok(items) => {
                chosen = Some(variant);
                first_items = Some(items);
                break;
            }
            Err(err) => {
                let can_retry_variant = err
                    .status
                    .is_some_and(|code| is_parameter_unsupported_error(code, &err.raw_body));
                if !can_retry_variant {
                    return Err(err);
                }
                last_err = Some(err);
            }
        }
    }

    let (Some(variant), Some(mut collected)) = (chosen, first_items) else {
        return Err(last_err.unwrap_or_else(|| {
            ProtocolError::transport("Seedream 生图接口调用失败".to_string())
        }));
    };

    while collected.len() < req.count {
        match request_seedream_once(client, &url, api_key, req, &data_urls, &variant) {
            Ok(mut more) if !more.is_empty() => collected.append(&mut more),
            _ => break,
        }
    }
    collected.truncate(req.count);
    Ok(collected)
}

fn request_openai_images_once(
    client: &Client,
    url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    size_override: Option<&str>,
    include_quality: bool,
    count_override: Option<u64>,
    image_field_name: &'static str,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let quality = if include_quality && supports_openai_quality(req.model) {
        req.quality
    } else {
        None
    };
    let response = match req.kind {
        TaskKind::Video => return Err(ProtocolError::transport("视频任务不能使用图片接口".into())),
        TaskKind::Text2Image => {
            let body = build_generation_payload(
                req.model,
                req.prompt,
                size_override,
                quality,
                count_override,
            );
            client.post(url).bearer_auth(api_key).json(&body).send()
        }
        TaskKind::Image2Image => {
            let form = build_unified_edit_form(
                req,
                size_override,
                quality,
                count_override,
                image_field_name,
            )
            .map_err(ProtocolError::transport)?;
            client.post(url).bearer_auth(api_key).multipart(form).send()
        }
    };
    read_image_response(response, gemini_preferred, response_image_items)
}

fn request_openai_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = endpoint(base_url, req.kind);
    let initial_n = Some(req.count as u64);
    let first_attempt = request_openai_images_once(
        client,
        &url,
        api_key,
        req,
        req.size,
        true,
        initial_n,
        "image",
        gemini_preferred,
    );

    let err = match first_attempt {
        Ok(items) => return Ok(items),
        Err(err) => err,
    };

    let param_rejected = err
        .status
        .is_some_and(|code| is_parameter_unsupported_error(code, &err.raw_body));
    if !param_rejected {
        return Err(err);
    }

    // 参数受拒时自动精简重试：移除 quality、单张循环、必要时将超大 4K 降档至 2K 或尝试 image[] 字段
    let keep_size = req.requests_8k();
    let clamped_2k = if keep_size { None } else { req.size.and_then(clamp_size_to_2k) };
    let mut retries: Vec<(Option<&str>, Option<u64>, &'static str)> = Vec::new();
    if req.count > 1 || req.quality.is_some() {
        retries.push((req.size, None, "image"));
    }
    if let Some(ref c2k) = clamped_2k {
        retries.push((Some(c2k.as_str()), None, "image"));
    }
    if req.kind == TaskKind::Image2Image && req.references.len() > 1 {
        retries.push((clamped_2k.as_deref().or(req.size), None, "image[]"));
    }
    if req.size.is_some() && !keep_size {
        retries.push((None, None, "image"));
    }

    for (size_opt, n_opt, field_name) in retries {
        match request_openai_images_once(
            client,
            &url,
            api_key,
            req,
            size_opt,
            false,
            n_opt,
            field_name,
            gemini_preferred,
        ) {
            Ok(mut collected) => {
                while collected.len() < req.count {
                    match request_openai_images_once(
                        client,
                        &url,
                        api_key,
                        req,
                        size_opt,
                        false,
                        n_opt,
                        field_name,
                        gemini_preferred,
                    ) {
                        Ok(mut more) if !more.is_empty() => collected.append(&mut more),
                        _ => break,
                    }
                }
                collected.truncate(req.count);
                return Ok(collected);
            }
            Err(next_err) => {
                if !next_err
                    .status
                    .is_some_and(|code| is_parameter_unsupported_error(code, &next_err.raw_body))
                {
                    return Err(next_err);
                }
            }
        }
    }

    // 非 Seedream 但走图生图且无遮罩时，部分兼容中转站仍只支持 /v1/images/generations JSON 传 image 数组
    if !keep_size && req.kind == TaskKind::Image2Image && req.mask.is_none() && !is_seedream_model(req.model)
        && let Ok(items) = request_seedream_images(client, base_url, api_key, req)
    {
        return Ok(items);
    }

    Err(err)
}

fn build_unified_edit_form(
    req: &UnifiedImageRequest<'_>,
    size_override: Option<&str>,
    quality_override: Option<&str>,
    count_override: Option<u64>,
    image_field_name: &'static str,
) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new()
        .text("model", req.model.to_owned())
        .text("prompt", req.prompt.to_owned());
    if let Some(size) = size_override {
        form = form.text("size", size.to_owned());
    }
    if let Some(quality) = quality_override {
        form = form.text("quality", quality.to_owned());
    }
    if let Some(n) = count_override
        && (n > 1 || req.mask.is_none())
    {
        form = form.text("n", n.to_string());
    }
    for reference in &req.references {
        let mime = if req.mask.is_some() {
            "image/png"
        } else {
            reference.mime
        };
        let part = multipart::Part::bytes(reference.bytes.clone())
            .file_name(reference.file_name.clone())
            .mime_str(mime)
            .map_err(|error| format!("无法封装编辑图片：{error}"))?;
        form = form.part(image_field_name, part);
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
    let mut image_config = serde_json::Map::new();
    if include_image_config && let Some((aspect_ratio, image_size)) = infer_gemini_image_config(req.size, req.model) {
        image_config.insert("aspectRatio".into(), aspect_ratio.into());
        let image_size = req.gemini_image_size.unwrap_or(&image_size);
        if image_size != "auto" {
            image_config.insert("imageSize".into(), image_size.into());
        }
    }
    match req.output_format {
        Some(ImageOutputFormat::TransparentPng) => {
            image_config.insert("background".into(), "TRANSPARENT".into());
        }
        Some(ImageOutputFormat::LayeredSvg) => {
            image_config.insert("task".into(), "SVG_LAYERING".into());
        }
        None => {}
    }
    if !image_config.is_empty() {
        generation_config.insert("imageConfig".into(), serde_json::Value::Object(image_config));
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
    let send = |request: &UnifiedImageRequest<'_>| {
        let payload = build_gemini_payload(request, include_image_config);
        let response = gemini_request(client, url, api_key).json(&payload).send();
        read_image_response(response, gemini_preferred, extract_gemini_images)
    };
    match send(req) {
        Err(err) if err.status == Some(413) && !req.references.is_empty() && req.mask.is_none() => {
            // Leave room for base64 and JSON. Only shrink copies after an explicit rejection.
            let total = req.references.iter().map(|r| r.bytes.len()).sum::<usize>();
            let budget = (total / 2).min(2800 * 1024);
            let mut retry = req.clone();
            if budget == 0 || fit_reference_upload(&mut retry.references, budget, Some(2048)).is_err() {
                return Err(err);
            }
            send(&retry)
        }
        result => result,
    }
}

fn gemini_request(client: &Client, url: &str, api_key: &str) -> reqwest::blocking::RequestBuilder {
    let request = client.post(url).header("x-goog-api-key", api_key);
    if reqwest::Url::parse(url).is_ok_and(|url| url.host_str() == Some("generativelanguage.googleapis.com")) {
        request
    } else {
        request.bearer_auth(api_key)
    }
}

fn request_gemini_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = gemini_generate_content_endpoint(base_url, req.model);
    let mut use_image_config = image_dimensions(req.size).is_some();
    let first = match request_gemini_once(client, &url, api_key, req, use_image_config, gemini_preferred) {
        Ok(items) => items,
        Err(err) if use_image_config && !req.requests_8k() && should_retry_gemini_without_image_config(&err) => {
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

fn request_gemini_native_outputs(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    format: ImageOutputFormat,
) -> Result<Vec<ImageItem>, String> {
    let url = gemini_generate_content_endpoint(base_url, req.model);
    let mut collected = Vec::new();
    for _ in 0..req.count {
        let items = request_gemini_once(client, &url, api_key, req, true, true).map_err(|err| err.message)?;
        let mut png = None;
        let mut svg = None;
        for item in items {
            match item.mime_type.as_deref() {
                Some("image/png") if png.is_none() => png = Some(item),
                Some("image/svg+xml") if svg.is_none() => svg = Some(item),
                _ => {}
            }
        }
        if format == ImageOutputFormat::LayeredSvg && svg.is_none() {
            return Err("接口未返回分层 SVG。请确认当前 API 平台支持 Nano Banana 3 的分层 SVG 输出".into());
        }
        let png = png.ok_or("接口未返回 PNG。请确认当前 API 平台支持所选的输出格式")?;
        collected.push(png);
        if format == ImageOutputFormat::LayeredSvg {
            collected.extend(svg);
        }
    }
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
    read_image_response(response, gemini_preferred, extract_chat_images)
}

fn item_from_data_or_url(raw: &str) -> Option<ImageItem> {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '<' | '>' | ')' | ']'));
    if let Some(rest) = trimmed.strip_prefix("data:image/")
        && let Some((subtype, b64_part)) = rest.split_once(";base64,")
    {
        let cleaned: String = b64_part.chars().filter(|c| !c.is_whitespace()).collect();
        if !cleaned.is_empty() {
            return Some(ImageItem {
                b64_json: Some(cleaned),
                url: None,
                fallback_url: None,
                mime_type: Some(format!("image/{subtype}")),
            });
        }
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(ImageItem {
            b64_json: None,
            url: Some(trimmed.to_string()),
            fallback_url: None,
            mime_type: None,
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
                fallback_url: None,
                mime_type: None,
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

fn gemini_part_mime(part: &serde_json::Value) -> Option<String> {
    part.get("mimeType").or_else(|| part.get("mime_type"))
        .and_then(|mime| mime.as_str()).map(str::to_owned)
}

fn layer_request_id(raw: &str) -> Option<String> {
    let id: String = raw.trim_start().chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(128).collect();
    (!id.is_empty()).then_some(id)
}

fn layer_error_is_503(text: &str) -> bool {
    text.contains("status_code=503") || text.contains("generation service temporarily unavailable")
}

fn layer_unavailable(detail: &str) -> String {
    let mut message = "平台生成服务暂不可用（503）。请切换生图平台或稍后再试，重试前先核对平台任务记录。".to_string();
    if let Some(id) = ["request id:", "request_id:", "request_id="].iter()
        .find_map(|key| detail.split_once(key).and_then(|(_, s)| layer_request_id(s)))
    {
        message.push_str(&format!(" 请求编号 {id}"));
    }
    message
}

const INCOMPLETE_LAYERS: &str = "分层响应不完整，请先查看平台任务记录，避免重复扣费。";

fn append_layer_chunk(chunk: &serde_json::Value, items: &mut Vec<ImageItem>) -> Result<(), String> {
    if let Some(error) = chunk.get("error").filter(|v| !v.is_null()) {
        let detail = error["message"].as_str().or_else(|| error.as_str()).unwrap_or("");
        let code = &error["code"];
        if code == 503 || code == "503" || layer_error_is_503(detail) {
            return Err(layer_unavailable(detail));
        }
        let code = code.as_u64().unwrap_or_default();
        return Err(format!("分层流返回错误（{code}），请先查看平台任务记录，避免重复扣费。"));
    }
    for candidate in chunk["candidates"].as_array().into_iter().flatten() {
        if let Some(reason) = candidate["finishReason"].as_str()
            && reason != "STOP"
        {
            return Err(format!("分层输出提前结束（{reason}）"));
        }
    }
    collect_gemini_images(chunk, items, true);
    Ok(())
}

fn read_layer_events(mut reader: impl std::io::BufRead) -> Result<Vec<ImageItem>, String> {
    let mut items = Vec::new();
    let mut event = String::new();
    let mut line = String::new();
    loop {
        line.clear();
        let eof = reader.read_line(&mut line).map_err(|_| INCOMPLETE_LAYERS)? == 0;
        let line = line.trim_end_matches(['\r', '\n']);
        if let Some(data) = line.strip_prefix("data:") {
            event.push_str(data.trim_start());
            event.push('\n');
        } else if line.is_empty() && !event.is_empty() {
            if event.trim() == "[DONE]" {
                break;
            }
            let chunk = serde_json::from_str(&event).map_err(|_| {
                if layer_error_is_503(&event) { layer_unavailable(&event) }
                else { INCOMPLETE_LAYERS.to_string() }
            })?;
            append_layer_chunk(&chunk, &mut items)?;
            event.clear();
        }
        if eof { break; }
    }
    if items.is_empty() { Err(INCOMPLETE_LAYERS.into()) } else { Ok(items) }
}

fn extract_layer_response(body: &str) -> Result<Vec<ImageItem>, String> {
    let body = body.trim_start();
    if body.starts_with('{') {
        return extract_gemini_images(body);
    }
    if body.starts_with('[') {
        let chunks: Vec<serde_json::Value> = serde_json::from_str(body).map_err(|_| INCOMPLETE_LAYERS)?;
        let mut items = Vec::new();
        for chunk in &chunks {
            append_layer_chunk(chunk, &mut items)?;
        }
        return Ok(items);
    }
    if body.starts_with("status_code=503") {
        return Err(layer_unavailable(body));
    }
    read_layer_events(Cursor::new(body))
}

fn extract_gemini_images(body: &str) -> Result<Vec<ImageItem>, String> {
    parse_gemini_images(body, true)
}

fn parse_gemini_images(body: &str, include_text: bool) -> Result<Vec<ImageItem>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;

    if value.get("data").and_then(|d| d.as_array()).is_some()
        && let Ok(items) = response_image_items(body)
    {
        return Ok(items);
    }

    let mut items = Vec::new();
    collect_gemini_images(&value, &mut items, include_text);
    if items.is_empty() {
        if let Some(reason) = value["candidates"][0]["finishReason"].as_str()
            && !reason.eq_ignore_ascii_case("STOP")
        {
            return Err(format!("模型未返回图片（finishReason: {reason}）"));
        }
        return Err("接口未返回任何图片".into());
    }
    Ok(items)
}

fn collect_gemini_images(value: &serde_json::Value, items: &mut Vec<ImageItem>, include_text: bool) {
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
                if part.get("thought").and_then(|value| value.as_bool()) == Some(true) {
                    continue;
                }
                if let Some(inline) = part.get("inlineData").or_else(|| part.get("inline_data"))
                    && (include_text || gemini_part_mime(inline).is_none_or(|mime| mime.starts_with("image/")))
                    && let Some(data) = inline.get("data").and_then(|d| d.as_str())
                {
                    let cleaned: String = data.chars().filter(|c| !c.is_whitespace()).collect();
                    if !cleaned.is_empty() {
                        items.push(ImageItem {
                            b64_json: Some(cleaned),
                            url: None,
                            fallback_url: None,
                            mime_type: gemini_part_mime(inline),
                        });
                    }
                }
                if let Some(file_data) = part.get("fileData").or_else(|| part.get("file_data"))
                    && (include_text || gemini_part_mime(file_data).is_none_or(|mime| mime.starts_with("image/")))
                    && let Some(uri) = file_data
                        .get("fileUri")
                        .or_else(|| file_data.get("file_uri"))
                        .and_then(|u| u.as_str())
                    && let Some(mut item) = item_from_data_or_url(uri)
                {
                    item.mime_type = gemini_part_mime(file_data).or(item.mime_type);
                    item.fallback_url = file_data.get("fallbackUri").or_else(|| file_data.get("fallback_uri"))
                        .and_then(|value| value.as_str()).map(str::to_owned);
                    items.push(item);
                }
                if include_text && let Some(text) = part.get("text").and_then(|t| t.as_str()) {
                    extract_images_from_text(text, items);
                }
            }
        }
    }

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
                            fallback_url: None,
                            mime_type: None,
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
                                fallback_url: None,
                                mime_type: None,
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

fn image_request_timeout(req: &UnifiedImageRequest<'_>) -> Duration {
    let minutes = if req.output_format == Some(ImageOutputFormat::LayeredSvg) {
        5
    } else if req.requests_8k() || req.gemini_image_size == Some("8K") {
        15
    } else {
        10
    };
    Duration::from_secs(minutes * 60)
}

fn image_request_client(req: &UnifiedImageRequest<'_>, base_url: &str) -> Result<Client, String> {
    let mut builder = crate::network::blocking();
    if Channel::from_base(base_url).is_some() {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    builder
        .timeout(image_request_timeout(req))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))
}

fn api_error_message(body: &str) -> Option<String> {
    let env: ErrorEnvelope = serde_json::from_str(body).ok()?;
    let detail = env.error.as_ref().and_then(|error| {
        error.get("message").and_then(serde_json::Value::as_str).or_else(|| error.as_str())
    });
    detail.or(env.message.as_deref())
        .map(str::trim)
        .filter(|message| !message.is_empty())
        .map(str::to_owned)
}

fn format_api_error(code: u16, body: &str) -> String {
    if let Some(msg) = api_error_message(body) {
        return format!("接口返回 {code}：{msg}");
    }
    if code == 403 {
        let start = body.trim_start().chars().take(15).collect::<String>().to_ascii_lowercase();
        if start.starts_with("<!doctype html") || start.starts_with("<html") {
            return "接口返回 403，平台拒绝了生图请求。请检查 API 地址和模型权限，或联系平台排查网关拦截。".into();
        }
    }
    let snippet: String = body.chars().take(200).collect();
    format!("接口返回 {code}：{snippet}")
}

fn save_image_items(
    client: &Client,
    items: &[ImageItem],
    output_dir: &Path,
    task_id: &str,
    output_format: Option<ImageOutputFormat>,
    channel: Option<Channel>,
) -> Result<Vec<String>, String> {
    let mut saved = Vec::with_capacity(items.len());
    let outcome = (|| {
        for (idx, item) in items.iter().enumerate() {
            let bytes = if channel.is_some() { yanzu::image_bytes(item)? } else { image_item_bytes(client, item)? };
            let (index, extension) = if output_format == Some(ImageOutputFormat::LayeredSvg) {
                // Each response adds a PNG and SVG in that order. They share a filename stem.
                let extension = if item.mime_type.as_deref() == Some("image/svg+xml") { "svg" } else { "png" };
                (idx / 2, extension)
            } else if channel.is_some() && output_format.is_none() {
                let extension = match sniff_image_mime(&bytes, None) {
                    "image/jpeg" => "jpg",
                    "image/webp" => "webp",
                    "image/gif" => "gif",
                    _ => "png",
                };
                (idx, extension)
            } else {
                (idx, "png")
            };
            if extension == "png" && output_format.is_some() {
                let decoder = image::codecs::png::PngDecoder::new(Cursor::new(&bytes))
                    .map_err(|err| format!("接口返回的 PNG 无法读取：{err}"))?;
                if output_format == Some(ImageOutputFormat::TransparentPng) && !decoder.color_type().has_alpha() {
                    return Err("接口返回的 PNG 没有透明通道。请确认当前 API 平台支持透明 PNG 输出".into());
                }
            }
            let target = output_dir.join(format!("{task_id}-{index}.{extension}"));
            if let Err(err) = std::fs::write(&target, bytes) {
                let _ = std::fs::remove_file(&target);
                return Err(format!("写入图片失败：{err}"));
            }
            saved.push(target.to_string_lossy().into_owned());
        }
        Ok(())
    })();
    if let Err(error) = outcome {
        for path in saved {
            let _ = std::fs::remove_file(path);
        }
        return Err(error);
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
    save_image_items(client, &items, output_dir, task_id, None, None)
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
        .map_err(|error| image_network_error("下载结果图", error))?;
    if !response.status().is_success() {
        return Err(format!("下载结果图返回 {}", response.status().as_u16()));
    }
    response.bytes()
        .map(|bytes| bytes.to_vec())
        .map_err(|error| image_network_error("读取结果图", error))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::tasks::TaskStatus;

    #[test]
    fn image_timeout_depends_on_resolution_and_output_format() {
        let mut req = UnifiedImageRequest {
            model: "gemini-nano-banana-3", prompt: "test", kind: TaskKind::Text2Image,
            size: Some("2480x3312"), gemini_image_size: None, quality: None,
            output_format: None, count: 1, references: vec![], mask: None,
        };
        assert_eq!(image_request_timeout(&req).as_secs(), 600);
        req.gemini_image_size = Some("8K");
        assert_eq!(image_request_timeout(&req).as_secs(), 900);
        req.gemini_image_size = None;
        req.size = Some("8192x8192");
        assert_eq!(image_request_timeout(&req).as_secs(), 900);
        req.output_format = Some(ImageOutputFormat::LayeredSvg);
        assert_eq!(image_request_timeout(&req).as_secs(), 300);
    }

    #[test]
    fn image_request_timeout_uses_a_chinese_reason() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/images/generations",
            listener.local_addr().unwrap()
        );
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_millis(50))
            .build()
            .unwrap();
        let Err(error) = read_image_response(client.post(url).send(), false, response_image_items) else {
            panic!("image request to an unresponsive listener should time out");
        };
        assert_eq!(error.message, "发送生图请求超时，请稍后重试。");
        assert!(!error.retryable_fallback);
    }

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
            svg_paths: vec![],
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
            {"id":"gemini-nano-banana-3","supported_endpoint_types":["gemini"]},
            {"id":"nano-banana-3"},
            {"id":"claude-opus-5"},
            {"id":"provider/veo-3"},
            {"id":"text-embedding-3-small"},
            {"id":"gpt-custom","architecture":{"output_modalities":["text","image"]}},
            {"id":"vendor/custom","architecture":{"output_modalities":["audio"]}},
            {"id":"doubao-seedream-3-0-t2i"},
            {"id":"doubao-seedance-1-0-pro"},
            {"id":"jimeng-3.0"},
            {"id":"kuaishou-kling-v2"},
            {"id":"Magi2"},
            {"id":"Happywan"},
            {"id":"minimax-h3"},
            {"id":"muse-video"},
            {"id":"custom-art","supported_endpoint_types":["openai","image-generation"]},
            {"id":" "},
            {"id":"invalid,model"}
        ]}"#).unwrap();
        let actual: Vec<_> = models.iter().map(|model| (model.id.as_str(), &model.kind)).collect();
        assert_eq!(actual, vec![
            ("gemini-3-pro-image-preview", &ModelKind::Image),
            ("gemini-nano-banana-3", &ModelKind::Image),
            ("nano-banana-3", &ModelKind::Image),
            ("claude-opus-5", &ModelKind::Chat),
            ("provider/veo-3", &ModelKind::Video),
            ("text-embedding-3-small", &ModelKind::Other),
            ("gpt-custom", &ModelKind::Image),
            ("vendor/custom", &ModelKind::Other),
            ("doubao-seedream-3-0-t2i", &ModelKind::Image),
            ("doubao-seedance-1-0-pro", &ModelKind::Video),
            ("jimeng-3.0", &ModelKind::Image),
            ("kuaishou-kling-v2", &ModelKind::Video),
            ("Magi2", &ModelKind::Video),
            ("Happywan", &ModelKind::Video),
            ("minimax-h3", &ModelKind::Video),
            ("muse-video", &ModelKind::Video),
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
        assert_eq!(result, vec![DiscoveredModel { specs: None, id: "gpt-image-1".into(), kind: ModelKind::Image }]);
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
    fn forbidden_html_does_not_show_page_source() {
        let message = format_api_error(403, " \n<!DOCTYPE html><title>网站防火墙</title>");
        assert!(message.contains("403") && !message.contains('<'));
        assert_eq!(format_api_error(403, r#"{"message":"模型未授权"}"#), "接口返回 403：模型未授权");
    }

    #[test]
    fn pending_and_error_responses_do_not_resubmit_an_image_request() {
        let queued = r#"{"id":"task_mock","status":"queued"}"#;
        let pending = ProtocolError::parse(202, "接口未返回任何图片".into(), queued.into());
        assert!(pending.message.contains("查看原任务状态"));
        assert!(!pending.retryable_fallback);

        for body in [r#"{"error":"上游服务不可用"}"#, r#"{"message":"上游服务不可用"}"#] {
            let error = ProtocolError::parse(200, "接口未返回任何图片".into(), body.into());
            assert_eq!(error.message, "接口返回 200：上游服务不可用");
            assert!(!error.retryable_fallback);
        }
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
        let google_url = gemini_generate_content_endpoint(
            "https://generativelanguage.googleapis.com/v1beta/openai",
            "gemini-nano-banana-3",
        );
        assert_eq!(
            google_url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent",
        );
        let google_request = gemini_request(&Client::new(), &google_url, "key").build().unwrap();
        assert_eq!(google_request.headers()["x-goog-api-key"], "key");
        assert!(!google_request.headers().contains_key("authorization"));
        assert_eq!(
            gemini_generate_content_endpoint("https://proxy.example.com/custom/v1", "gemini-3-pro-image-preview"),
            "https://proxy.example.com/custom/v1beta/models/gemini-3-pro-image-preview:generateContent"
        );
        assert!(is_gemini_image_model("nano-banana-2.1"));
        assert!(is_gemini_image_model("gemini-3.1-flash-image-preview"));
        assert!(!is_gemini_image_model("gpt-image-2"));
        assert!(!is_gemini_image_model("doubao-seedream-3-0-t2i"));

        assert_eq!(infer_gemini_image_config(Some("4096x4096"), "nano-banana-2.1"), Some(("1:1".into(), "4K".into())));
        assert_eq!(infer_gemini_image_config(Some("2048x1152"), "nano-banana-2.1"), Some(("16:9".into(), "2K".into())));
        assert_eq!(infer_gemini_image_config(Some("1024x1536"), "nano-banana-2.1"), Some(("2:3".into(), "1K".into())));
        let model = "models/gemini-nano-banana-3";
        assert_eq!(infer_gemini_image_config(Some("8192x8192"), model), Some(("1:1".into(), "8K".into())));
        assert_eq!(infer_gemini_image_config(Some("2816x22528"), model), Some(("1:8".into(), "8K".into())));
        assert_eq!(infer_gemini_image_config(Some("1408x11264"), model), Some(("9:16".into(), "4K".into())));
        assert_eq!(infer_gemini_image_config(Some("8192x8192"), "nano-banana-2.1"), Some(("1:1".into(), "4K".into())));
    }

    pub(crate) fn read_http_request(stream: &mut std::net::TcpStream) -> (String, String) {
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
    fn expansion_keeps_continuous_model_output_when_the_subject_moves() {
        use std::{fs, io::Write, net::TcpListener};
        use image::{Rgba, RgbaImage};

        let dir = std::env::temp_dir().join(format!("xm-expand-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("source.png");
        // A sloping sleeve crosses both vertical joins. The model moved it by six pixels.
        let pixel = |x: u32, y: u32| {
            if (x / 4 + 10..x / 4 + 36).contains(&y) { Rgba([33, 40, 50, 255u8]) }
            else { Rgba([232, 233, 234, 255]) }
        };
        let source = RgbaImage::from_fn(100, 120, |x, y| pixel(x + 36, y + 6));
        source.save(&path).unwrap();
        let generated = RgbaImage::from_fn(160, 120, pixel);
        let mut png = Cursor::new(Vec::new());
        generated.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let result = base64::engine::general_purpose::STANDARD.encode(png.into_inner());

        for model in ["seedream-5.5", "gemini-nano-banana-3"] {
            let gemini = is_gemini_image_model(model);
            let response = if gemini {
                serde_json::json!({"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":result}}]}}]})
            } else {
                serde_json::json!({"data":[{"b64_json":result}]})
            }.to_string();
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let request = read_http_request(&mut stream);
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
                request
            });
            let mut task = sample_task(serde_json::json!({
                "size": "160x120", "canvasExpansion": {
                    "margins": {"left":36, "right":24, "top":0, "bottom":0}, "resolution":160
                }
            }));
            task.kind = TaskKind::Image2Image;
            task.model = model.into();
            task.reference_paths.push(path.to_string_lossy().into_owned());
            let files = crate::canvas_nodes::run_expansion_task(
                &format!("http://{address}"), "test-key", &task, &dir,
            ).unwrap();
            let (headers, body) = server.join().unwrap();
            let body: serde_json::Value = serde_json::from_str(&body).unwrap();
            let reference = if gemini {
                assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
                assert_eq!(body["generationConfig"]["imageConfig"]["aspectRatio"], "4:3");
                let parts = body["contents"][0]["parts"].as_array().unwrap();
                assert_eq!(parts.len(), 2);
                parts[0]["inlineData"]["data"].as_str().unwrap()
            } else {
                assert!(headers.starts_with("POST /v1/images/generations "));
                assert_eq!(body["size"], "160x120");
                assert!(body.get("mask").is_none());
                assert!(body["prompt"].as_str().unwrap().contains("左侧补 36、右侧补 24、上方补 0、下方补 0"));
                body["image"].as_str().unwrap().strip_prefix("data:image/png;base64,").unwrap()
            };
            let bytes = base64::engine::general_purpose::STANDARD.decode(reference).unwrap();
            let padded = image::load_from_memory(&bytes).unwrap().into_rgba8();
            assert_eq!(padded.dimensions(), (160, 120));
            assert_eq!(padded.get_pixel(35, 0)[3], 0);
            assert_eq!(padded.get_pixel(136, 119)[3], 0);
            assert_eq!(image::imageops::crop_imm(&padded, 36, 0, 100, 120).to_image(), source);
            assert_eq!(image::open(&files[0]).unwrap().into_rgba8(), generated);
            fs::remove_file(&files[0]).unwrap();
        }
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn smart_edit_sends_adaptive_ratio_and_resolution_to_gemini() {
        use std::fs;
        use std::io::Write;
        use std::net::TcpListener;

        let working_dir = std::env::temp_dir().join(format!("xm-smart-edit-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&working_dir).unwrap();
        let source = working_dir.join("source.png");
        image::RgbImage::new(160, 120).save(&source).unwrap();
        let mut generated = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image::RgbImage::new(240, 320))
            .write_to(&mut generated, image::ImageFormat::Png).unwrap();
        let response = serde_json::json!({"candidates": [{"content": {"parts": [{"inlineData": {
            "mimeType": "image/png", "data": base64::engine::general_purpose::STANDARD.encode(generated.into_inner()),
        }}]}}]}).to_string();

        for (size, resolution, expected_ratio, expected_size, expected_dimensions) in [
            ("3312x2480", Some("4K"), "4:3", serde_json::json!("4K"), (3312, 2480)),
            ("2880x2880", Some("4K"), "1:1", serde_json::json!("4K"), (2880, 2880)),
            ("auto", None, "4:3", serde_json::Value::Null, (320, 240)),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let response = response.clone();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut stream);
                assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
                let body: serde_json::Value = serde_json::from_str(&body).unwrap();
                let config = &body["generationConfig"]["imageConfig"];
                assert_eq!(config["aspectRatio"], expected_ratio);
                assert_eq!(config["imageSize"], expected_size);
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
            });

            let mut task = sample_task(serde_json::json!({
                "size": size, "canvasSmartEdit": { "regions": [], "resolution": resolution },
            }));
            task.kind = TaskKind::Image2Image;
            task.model = "gemini-nano-banana-3".into();
            task.reference_paths.push(source.to_string_lossy().into_owned());
            let result = crate::canvas_nodes::run_smart_edit_task(
                &format!("http://{address}"), "test-key", &task, &working_dir,
            ).unwrap();
            assert_eq!(image::image_dimensions(&result[0]).unwrap(), expected_dimensions);
            fs::remove_file(&result[0]).unwrap();
            server.join().unwrap();
        }
        fs::remove_file(source).unwrap();
        fs::remove_dir(working_dir).unwrap();
    }

    #[test]
    fn native_decomposition_overrides_default_timeout_without_retrying() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let client = Client::builder().no_proxy().build().unwrap();
        let request = native_layer_request(&client, &url, "test");
        assert_eq!(request.try_clone().unwrap().build().unwrap().timeout(), Some(&Duration::from_secs(1800)));
        let response = request.timeout(Duration::from_millis(50)).send();
        let Err(error) = read_image_response_with_context(response, true, extract_gemini_images, true) else {
            panic!("expected a timeout");
        };
        assert!(error.message.contains("原生分层请求超时"));
        assert!(!error.retryable_fallback);
    }

    #[test]
    fn native_decomposition_reports_service_failure_and_request_id() {
        use std::io::Write;
        for (status, kind, body, expected) in [
            ("503 Unavailable", "text/plain", "generation service temporarily unavailable", "header-123"),
            ("200 OK", "application/json", r#"{"error":{"message":"status_code=503, generation service temporarily unavailable (request id: test_503)"}}"#, "test_503"),
            ("200 OK", "application/json", r#"{"error":{"code":503,"message":"Unavailable"}}"#, "header-123"),
            ("200 OK", "text/event-stream", "data: {\"error\":{\"code\":503,\"message\":\"(request id: stream-42)\"}}\n\n", "stream-42"),
        ] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                read_http_request(&mut socket);
                write!(socket, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nX-Request-Id: header-123\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            });
            let error = decompose_canvas_image(&format!("http://{address}"), "test",
                "gemini-nano-banana-3", vec![9], None, "2K", true).unwrap_err();
            server.join().unwrap();
            assert!(error.contains("暂不可用（503）") && error.ends_with(expected), "{error}");
        }
    }

    #[test]
    fn native_decomposition_stream_handles_keepalives_errors_and_disconnects() {
        use std::io::Write;
        use std::net::TcpListener;
        for mode in ["stream", "disconnect", "gateway", "unsupported", "truncated", "stream_error"] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut socket);
                assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:streamGenerateContent?alt=sse "));
                assert!(body.contains("1K") && body.contains("into 3 individually"));
                match mode {
                    "disconnect" => return,
                    "gateway" => return write!(socket, "HTTP/1.1 524 Timeout\r\nContent-Length: 0\r\n\r\n").unwrap(),
                    "unsupported" => return write!(socket, "HTTP/1.1 404 Missing\r\nContent-Length: 0\r\n\r\n").unwrap(),
                    _ => (),
                }
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: ping\r\n\r\ndata: {{}}\r\n\r\n").unwrap();
                for data in ["AA==", "AQ==", "Ag=="] {
                    let chunk = serde_json::json!({"candidates":[{"content":{"parts":[
                        {"thought":true,"inlineData":{"data":"ignored"}},
                        {"inlineData":{"mimeType":"image/png","data":data}}
                    ]}}]});
                    write!(socket, "data: {chunk}\r\n\r\n").unwrap();
                }
                let end = match mode {
                    "truncated" => "{",
                    "stream_error" => r#"{"error":{"code":504}}"#,
                    _ => "[DONE]",
                };
                write!(socket, "data: {end}\n\n").unwrap();
            });
            let result = decompose_canvas_image(&format!("http://{address}/v1"), "test",
                "gemini-nano-banana-3", vec![9], Some(3), "1K", true);
            server.join().unwrap();
            match mode {
                "stream" => assert_eq!(result.unwrap(), vec![vec![0], vec![1], vec![2]]),
                "gateway" => assert!(result.unwrap_err().contains("524")),
                "unsupported" => assert!(result.unwrap_err().contains("普通接收")),
                "stream_error" => assert!(result.unwrap_err().contains("504")),
                _ => {
                    let message = result.unwrap_err();
                    assert!(message.contains("重复扣费"), "{mode}: {message}");
                }
            }
        }
    }

    #[test]
    fn native_decomposition_uses_one_request_and_keeps_all_layers() {
        use std::io::Write;
        use std::net::TcpListener;
        use serde_json::json;

        for n in [1u8, 2, 3, 4, 5, 6, 7] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut stream);
                assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
                let request: serde_json::Value = serde_json::from_str(&body).unwrap();
                assert_eq!(request["contents"][0]["parts"][0]["inlineData"]["data"], "CQ==");
                assert!(body.contains("into 3 to 6 individually"));
                assert_eq!(request["generationConfig"]["thinkingConfig"],
                    json!({"thinkingLevel": "HIGH", "includeThoughts": false}));
                let config = &request["generationConfig"]["imageConfig"];
                assert_eq!(config["imageOutputOptions"]["mimeType"], "image/png");
                assert_eq!(config["imageSize"], "2K");
                assert!(config.get("background").is_none() && config.get("task").is_none());
                let mut parts = vec![json!({"thought":true,"inlineData":{"data":"ignored"}})];
                for i in 0..n {
                    let data = base64::engine::general_purpose::STANDARD.encode([i]);
                    parts.push(json!({"inlineData":{"mimeType":"image/png","data":data}}));
                }
                let body = json!({"candidates":[{"content":{"parts":parts}}]}).to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            });
            let result = decompose_canvas_image(&format!("http://{address}"), "test",
                "gemini-nano-banana-3", vec![9], None, "2K", false);
            server.join().unwrap();
            if !(3..=6).contains(&n) {
                assert!(result.unwrap_err().contains("原生多图层"));
            } else {
                assert_eq!(result.unwrap(), (0..n).map(|i| vec![i]).collect::<Vec<_>>());
            }
        }
    }

    #[test]
    fn nano_banana_native_outputs_keep_alpha_and_pair_svg_with_png() {
        use std::io::Write;
        use std::net::TcpListener;

        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(1, 1, image::Rgba([24, 56, 78, 0])))
            .write_to(&mut png, image::ImageFormat::Png).unwrap();
        let png = png.into_inner();
        let mut opaque_png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(1, 1, image::Rgb([24, 56, 78])))
            .write_to(&mut opaque_png, image::ImageFormat::Png).unwrap();
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><text>Poster</text></svg>"#;
        let b64 = base64::engine::general_purpose::STANDARD;
        let png_part = serde_json::json!({"inlineData": {"mimeType": "image/png", "data": b64.encode(&png)}});
        let opaque_part = serde_json::json!({"inlineData": {"mimeType": "image/png", "data": b64.encode(opaque_png.into_inner())}});
        let svg_part = serde_json::json!({"inlineData": {"mimeType": "image/svg+xml", "data": b64.encode(svg)}});
        let thought = serde_json::json!({"thought": true, "inlineData": {"mimeType": "image/png", "data": "ignored"}});

        for (format, parts, count, expected) in [
            ("transparent_png", vec![thought.clone(), png_part.clone()], 1, Ok(vec!["t-0.png"])),
            ("layered_svg", vec![thought, svg_part, png_part.clone()], 2,
                Ok(vec!["t-0.png", "t-0.svg", "t-1.png", "t-1.svg"])),
            ("layered_svg", vec![png_part], 1, Err("未返回分层 SVG")),
            ("transparent_png", vec![opaque_part], 1, Err("没有透明通道")),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let response = serde_json::json!({"candidates": [{"content": {"parts": parts}}]}).to_string();
            let server = std::thread::spawn(move || {
                for _ in 0..count {
                    let (mut stream, _) = listener.accept().unwrap();
                    let (headers, body) = read_http_request(&mut stream);
                    assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
                    let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
                    let config = &parsed["generationConfig"]["imageConfig"];
                    if format == "transparent_png" {
                        assert_eq!(config["background"], "TRANSPARENT");
                    } else {
                        assert_eq!(config["task"], "SVG_LAYERING");
                    }
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{response}", response.len()).unwrap();
                }
            });

            let dir = std::env::temp_dir().join(format!("xm-native-{}", uuid::Uuid::new_v4()));
            let mut task = sample_task(serde_json::json!({"outputFormat": format, "n": count}));
            task.id = "t".into();
            task.model = "gemini-nano-banana-3".into();
            let result = execute(&format!("http://{address}"), "key", &task, &dir);
            server.join().unwrap();
            match expected {
                Err(message) => {
                    assert!(result.unwrap_err().contains(message));
                    assert!(std::fs::read_dir(&dir).unwrap().next().is_none());
                }
                Ok(files) => {
                    let paths = result.unwrap();
                    assert_eq!(paths.len(), files.len());
                    for (path, file) in paths.iter().zip(files) {
                        assert_eq!(Path::new(path), dir.join(file));
                        let expected_bytes = if file.ends_with(".svg") { svg.as_slice() } else { png.as_slice() };
                        assert_eq!(std::fs::read(path).unwrap(), expected_bytes);
                        std::fs::remove_file(path).unwrap();
                    }
                }
            }
            std::fs::remove_dir(dir).unwrap();
        }
    }

    #[test]
    fn gemini_retries_two_references_only_once_after_413() {
        use std::{io::Write, net::TcpListener};

        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(4096, 128)
            .write_to(&mut png, image::ImageFormat::Png).unwrap();
        let mut bytes = png.into_inner();
        bytes.resize(100_000, 0);
        let reference = ReferenceImage { bytes, file_name: "a.png".into(), mime: "image/png" };
        let req = UnifiedImageRequest {
            model: "gemini-nano-banana-3", prompt: "保留梯子", kind: TaskKind::Image2Image,
            size: Some("1536x1024"), gemini_image_size: None, quality: None,
            output_format: None, count: 1, references: vec![reference.clone(), reference], mask: None,
        };
        for reject_again in [false, true] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let mut bodies = Vec::new();
                for attempt in 0..2 {
                    let (mut stream, _) = listener.accept().unwrap();
                    bodies.push(read_http_request(&mut stream).1);
                    let (status, body) = if attempt == 0 || reject_again {
                        ("413 Too Large", "")
                    } else {
                        ("200 OK", r#"{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"YWJj"}}]}}]}"#)
                    };
                    write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                }
                bodies
            });
            let result = request_gemini_once(&Client::new(), &url, "test", &req, true, true);
            if reject_again {
                assert_eq!(result.err().unwrap().status, Some(413));
            } else {
                assert!(result.is_ok());
            }
            let bodies = server.join().unwrap();
            assert!(bodies[1].len() < bodies[0].len() / 2);
            let retry: serde_json::Value = serde_json::from_str(&bodies[1]).unwrap();
            assert_eq!(retry["generationConfig"], build_gemini_payload(&req, true)["generationConfig"]);
            let parts = &retry["contents"][0]["parts"];
            assert_eq!(parts[2]["text"], req.prompt);
            for i in 0..2 {
                let data = &parts[i]["inlineData"];
                assert_eq!(data["mimeType"], "image/jpeg");
                let decoded = base64::engine::general_purpose::STANDARD.decode(data["data"].as_str().unwrap()).unwrap();
                assert_eq!(image::load_from_memory(&decoded).unwrap().to_rgb8().dimensions(), (2048, 64));
                assert_eq!(req.references[i].bytes.len(), 100_000);
            }
        }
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

        let mut task = sample_task(serde_json::json!({"size": "10880x6120", "n": 1}));
        task.kind = TaskKind::Image2Image;
        task.model = "gemini-nano-banana-3".into();
        task.prompt = "将背景改成纯白并精修相框".into();
        task.reference_paths = vec![ref_path.to_string_lossy().into_owned()];

        let out = execute(&format!("http://{address}/v1"), "k-6789", &task, &dir).unwrap();
        let (headers, body) = server.join().unwrap();
        let headers_lower = headers.to_ascii_lowercase();
        assert!(headers_lower.starts_with("post /v1beta/models/gemini-nano-banana-3:generatecontent http/1.1\r\n"));
        assert!(headers_lower.contains("authorization: bearer k-6789\r\n"));
        assert!(headers_lower.contains("x-goog-api-key: k-6789\r\n"));

        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["generationConfig"]["imageConfig"]["aspectRatio"], "16:9");
        assert_eq!(parsed["generationConfig"]["imageConfig"]["imageSize"], "8K");
        assert_eq!(parsed["contents"][0]["parts"][0]["inlineData"]["mimeType"], "image/png");
        assert_eq!(parsed["contents"][0]["parts"][1]["text"], "将背景改成纯白并精修相框");

        assert_eq!(out.len(), 1);
        assert_eq!(std::fs::read(&out[0]).unwrap(), b"gemini-retouch");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn nano_banana_8k_reports_size_rejection_without_downgrading() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for expected_path in ["/v1beta/models/gemini-nano-banana-3:generateContent", "/v1/images/generations"] {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut stream);
                assert!(headers.starts_with(&format!("POST {expected_path} ")));
                let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
                if expected_path.ends_with(":generateContent") {
                    assert_eq!(parsed["generationConfig"]["imageConfig"]["imageSize"], "8K");
                } else {
                    assert_eq!(parsed["size"], "8192x8192");
                }
                let error = r#"{"error":{"message":"unsupported size: imageSize 8K"}}"#;
                write!(stream, "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{error}", error.len()).unwrap();
            }
        });

        let req = UnifiedImageRequest {
            model: "gemini-nano-banana-3", prompt: "test", kind: TaskKind::Text2Image,
            size: Some("8192x8192"), gemini_image_size: None, quality: None, output_format: None, count: 1, references: vec![], mask: None,
        };
        let base = format!("http://{address}");
        let outcome = execute_with_protocol_fallback(&image_request_client(&req, &base).unwrap(), &base, "test-key", req);
        assert_eq!(outcome.err().as_deref(), Some("接口返回 400：unsupported size: imageSize 8K"));
        server.join().unwrap();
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
    fn caps_reference_uploads_for_6789_gpt_image_edits() {
        let mut task = sample_task(serde_json::json!({}));
        task.model = "gpt-image-2-medium".into();
        assert_eq!(reference_upload_limit("https://www.6789api.top", &task), None);

        task.kind = TaskKind::Image2Image;
        assert_eq!(
            reference_upload_limit("https://www.6789api.top/v1/", &task),
            Some(20 * 1024 * 1024)
        );
        assert_eq!(reference_upload_limit("https://images.example", &task), None);
        task.model = "seedream-5.5".into();
        assert_eq!(reference_upload_limit("https://www.6789api.top", &task), None);
    }

    #[test]
    fn fits_oversized_gpt_image_2_dimensions_for_6789() {
        let provider = "https://www.6789api.top/v1";
        let model = "gpt-image-2-medium";
        assert_eq!(
            fit_6789_gpt_image_2_size(provider, model, Some("3840x3840")).as_deref(),
            Some("2880x2880"),
        );
        assert_eq!(fit_6789_gpt_image_2_size(provider, model, Some("2160x3840")), None);
        assert_eq!(fit_6789_gpt_image_2_size(provider, model, Some("auto")), None);
        assert_eq!(fit_6789_gpt_image_2_size(provider, "gpt-image-1", Some("2304x4096")), None);
        assert_eq!(fit_6789_gpt_image_2_size("https://images.example", model, Some("2304x4096")), None);
    }

    #[test]
    fn gpt_image_2_6789_sends_4k_portrait_and_preserves_accepted_error() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for (status, response) in [
                ("200 OK", r#"{"data":[{"b64_json":"aW1hZ2U="}]}"#),
                ("202 Accepted", r#"{"error":{"message":"生成服务返回 HTTP 502 错误响应","type":"openai_error","code":"bad_response_status_code"}}"#),
                ("202 Accepted", r#"{"data":[{"b64_json":"aW1hZ2U="}]}"#),
                ("200 OK", r#"{"error":{"message":"生成服务返回 HTTP 502 错误响应"}}"#),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut stream);
                assert!(headers.starts_with("POST /v1/images/edits "));
                assert!(body.contains("name=\"size\"\r\n\r\n2160x3840\r\n"));
                assert!(body.contains("name=\"quality\"\r\n\r\nhigh\r\n"));
                assert_eq!(body.matches("name=\"image\";").count(), 2);
                write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
            }
        });

        let client = Client::builder()
            .no_proxy()
            .resolve("www.6789api.top", address)
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let base_url = format!("http://www.6789api.top:{}", address.port());
        let request = || UnifiedImageRequest {
            model: "gpt-image-2-medium",
            prompt: "test",
            kind: TaskKind::Image2Image,
            size: Some("2304x4096"),
            gemini_image_size: None,
            quality: Some("high"),
            output_format: None,
            count: 1,
            references: ["product.png", "reference.png"].map(|file_name| ReferenceImage {
                bytes: b"test-image".to_vec(),
                file_name: file_name.to_owned(),
                mime: "image/png",
            }).into(),
            mask: None,
        };

        for status in [202, 200] {
            let images = execute_with_protocol_fallback(&client, &base_url, "test-key", request()).unwrap();
            assert_eq!(image_item_bytes(&client, &images[0]).unwrap(), b"image");
            let error = execute_with_protocol_fallback(&client, &base_url, "test-key", request()).err();
            assert_eq!(error.unwrap(), format!("接口返回 {status}：生成服务返回 HTTP 502 错误响应"));
        }
        server.join().unwrap();
    }

    #[test]
    fn compresses_large_references_in_order_without_changing_their_dimensions() {
        use image::ImageEncoder;

        let mut rng = 0x729b_e68du32;
        let image = image::RgbImage::from_fn(256, 256, |_, _| {
            rng ^= rng << 13;
            rng ^= rng >> 17;
            rng ^= rng << 5;
            let [r, g, b, _] = rng.to_le_bytes();
            image::Rgb([r, g, b])
        });
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(image.as_raw(), 256, 256, image::ExtendedColorType::Rgb8)
            .unwrap();
        let png_reference = |name: &str| ReferenceImage {
            bytes: png.clone(),
            file_name: name.into(),
            mime: "image/png",
        };
        let small = b"already within the budget";
        let mut references = [
            png_reference("first.png"),
            ReferenceImage {
                bytes: small.to_vec(),
                file_name: "small.png".into(),
                mime: "image/png",
            },
            png_reference("last.png"),
        ];
        let limit = 100_000;
        fit_reference_upload(&mut references, limit, None).unwrap();

        assert!(references.iter().map(|item| item.bytes.len()).sum::<usize>() <= limit);
        assert_eq!(references[1].file_name, "small.png");
        assert_eq!(references[1].bytes, small);
        for (reference, name) in [(&references[0], "first.jpg"), (&references[2], "last.jpg")] {
            assert_eq!(reference.file_name, name);
            assert_eq!(reference.mime, "image/jpeg");
            let decoded = image::load_from_memory(&reference.bytes).unwrap();
            assert_eq!((decoded.width(), decoded.height()), image.dimensions());
        }
    }

    #[test]
    fn gpt_image_preserves_the_images_endpoint_error() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, _) = read_http_request(&mut stream);
            assert!(headers.starts_with("POST /v1/images/edits "));
            let body = r#"{"error":{"message":"model not found"}}"#;
            write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        });

        let dir = std::env::temp_dir().join(format!("xm-gpt-image-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let reference = dir.join("input.png");
        std::fs::write(&reference, b"reference-image").unwrap();
        let mut task = sample_task(serde_json::json!({"size": "2160x3840", "n": 1}));
        task.kind = TaskKind::Image2Image;
        task.model = "gpt-image-2-medium".into();
        task.reference_paths = vec![reference.to_string_lossy().into_owned()];

        let result = execute(&format!("http://{address}"), "test-key", &task, &dir);
        server.join().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(result.unwrap_err(), "接口返回 404：model not found");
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

    #[test]
    fn seedream_multi_ref_uses_generations_json_and_recovers_from_4k_and_multi_count() {
        use std::io::Write;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut seen_sizes = Vec::new();
            for step in 0..3 {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut stream);
                let first_line = headers.lines().next().unwrap_or("");
                assert!(
                    first_line.starts_with("POST /v1/images/generations "),
                    "unexpected route: {first_line}"
                );
                let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
                assert_eq!(parsed["model"], "seedream-5.5");
                assert!(parsed.get("quality").is_none(), "seedream must not receive quality");
                assert!(parsed.get("n").is_none(), "seedream must not receive n > 1");
                let refs = parsed["image"].as_array().expect("4 reference images array");
                assert_eq!(refs.len(), 4);
                assert!(refs[0].as_str().unwrap().starts_with("data:image/png;base64,"));

                let size = parsed["size"].as_str().unwrap_or("").to_string();
                seen_sizes.push(size.clone());
                if size == "4096x4096" {
                    let err_body = r#"{"error":{"message":"请求参数不受支持。"}}"#;
                    write!(
                        stream,
                        "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{err_body}",
                        err_body.len()
                    )
                    .unwrap();
                } else {
                    let b64 = base64::engine::general_purpose::STANDARD
                        .encode(format!("seedream-img-{step}").as_bytes());
                    let ok_body = format!(r#"{{"data":[{{"b64_json":"{b64}"}}]}}"#);
                    write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{ok_body}",
                        ok_body.len()
                    )
                    .unwrap();
                }
            }
            seen_sizes
        });

        let dir = std::env::temp_dir().join(format!("xm-seedream-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let png_bytes: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
        let mut ref_paths = Vec::new();
        for idx in 1..=4 {
            let p = dir.join(format!("ref-{idx}.png"));
            std::fs::write(&p, png_bytes).unwrap();
            ref_paths.push(p.to_string_lossy().into_owned());
        }

        let mut task = sample_task(serde_json::json!({
            "size": "4096x4096",
            "n": 2,
            "quality": "auto"
        }));
        task.kind = TaskKind::Image2Image;
        task.model = "seedream-5.5".into();
        task.reference_paths = ref_paths;

        let out = execute(&format!("http://{address}"), "k-seedream", &task, &dir).unwrap();
        let seen_sizes = server.join().unwrap();
        assert_eq!(seen_sizes, vec!["4096x4096", "2048x2048", "2048x2048"]);
        assert_eq!(out.len(), 2);
        assert_eq!(std::fs::read(&out[0]).unwrap(), b"seedream-img-1");
        assert_eq!(std::fs::read(&out[1]).unwrap(), b"seedream-img-2");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clamps_4k_sizes_to_2k_and_filters_quality_by_model() {
        assert_eq!(clamp_size_to_2k("4096x4096").as_deref(), Some("2048x2048"));
        assert_eq!(clamp_size_to_2k("2048x2048"), None);
        assert_eq!(clamp_size_to_2k("1024x1024"), None);
        assert!(is_seedream_model("seedream-5.5"));
        assert!(is_seedream_model("doubao/doubao-seedream-4-5"));
        assert!(!is_seedream_model("gpt-image-2"));
        assert!(supports_openai_quality("gpt-image-2"));
        assert!(!supports_openai_quality("seedream-5.5"));
    }
}
