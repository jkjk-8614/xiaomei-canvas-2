use std::collections::HashSet;
use std::io::Cursor;
use std::path::Path;
use std::time::Duration;

use base64::Engine;
use reqwest::blocking::{multipart, Client};
use serde::{Deserialize, Serialize};

use crate::tasks::{Task, TaskKind};
use crate::yanzu::Channel;

pub(crate) mod transfer;
mod apimart;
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

fn reference_mime(bytes: &[u8]) -> Option<&'static str> {
    use image::ImageFormat;
    match image::guess_format(bytes).ok()? {
        format @ (ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif | ImageFormat::WebP
            | ImageFormat::Bmp | ImageFormat::Avif) => Some(format.to_mime_type()),
        _ => None,
    }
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
    infer_image_config(size, model, false)
}

fn infer_image_config(size: Option<&str>, model: &str, extended: bool) -> Option<(String, String)> {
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
    let extended_ratios: &[(&str, f64)] = if is_8k || extended {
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

pub(crate) fn traces_transfer(base: &str, task: &Task) -> bool {
    task.kind != TaskKind::Video && Channel::from_base(base).is_none()
        && !apimart::supports(base, &task.model)
        && task.params.get("canvasExpansion").is_none()
        && task.params.get("canvasSmartEdit").is_none()
}

// Publish in completion order so a slow first request never blocks a preview.
fn parallel_images<T: Send>(
    count: usize,
    run: impl FnOnce(usize) -> Result<Vec<T>, String> + Clone + Send,
    mut publish: impl FnMut(&[T]),
) -> Result<Vec<T>, String> {
    if count == 1 { return run(0); }
    std::thread::scope(|scope| {
        let (tx, rx) = std::sync::mpsc::channel();
        let mut errors = Vec::new();
        for slot in 0..count {
            let request = run.clone();
            let sender = tx.clone();
            let worker = std::thread::Builder::new().spawn_scoped(scope, move || {
                let trace = transfer::Recording::start();
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| request(slot)))
                    .unwrap_or_else(|_| Err("生图线程异常退出".into()));
                let _ = sender.send((slot, result, trace.finish()));
            });
            if let Err(error) = worker {
                errors.push(format!("无法启动生图线程：{error}"));
            }
        }
        drop(tx);
        let mut outputs = Vec::new();
        for (slot, result, trace) in rx {
            transfer::append_slot(slot, trace);
            match result {
                Ok(images) if images.is_empty() => errors.push("接口未返回图片".to_string()),
                Ok(images) => {
                    outputs.extend(images);
                    publish(&outputs);
                }
                Err(error) => errors.push(error),
            }
        }
        if outputs.is_empty() {
            return Err(errors.into_iter().next().unwrap_or_else(|| "接口未返回图片".into()));
        }
        Ok(outputs)
    })
}

#[cfg(test)]
fn execute(base_url: &str, api_key: &str, task: &Task, output_dir: &Path) -> Result<Vec<String>, String> {
    execute_streaming(base_url, api_key, task, output_dir, |_| {})
}

pub fn execute_streaming(
    base_url: &str,
    api_key: &str,
    task: &Task,
    output_dir: &Path,
    publish: impl FnMut(&[String]),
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
        let mime = reference_mime(&bytes)
            .ok_or_else(|| format!("第 {} 张参考图无法识别，请选择有效的图片文件", idx + 1))?;
        references.push(ReferenceImage { bytes, file_name, mime });
    }
    if let Some(limit) = reference_upload_limit(base_url, task) {
        fit_reference_upload(&mut references, limit, None)?;
    }

    let count = task.requested_images();

    let output_format = ImageOutputFormat::from_params(&task.params)?;
    let req = UnifiedImageRequest {
        model: &task.model,
        prompt: &task.prompt,
        kind: task.kind,
        size: task.params.get("size").and_then(|v| v.as_str()),
        gemini_image_size: None,
        quality: task.params.get("quality").and_then(|v| v.as_str()),
        output_format,
        count: 1,
        references,
        mask: None,
    };

    transfer::mark("准备参考图", Some(req.references.iter().map(|r| r.bytes.len()).sum()));
    let client = image_request_client(&req, base_url)?;
    let channel = Channel::from_base(base_url);
    let client = &client;
    parallel_images(count, move |slot| {
        let mut items = match (channel, output_format) {
            (Some(Channel::Personal), _) => return Err("专用视频 Key 不能用于生图".into()),
            (Some(Channel::Standard), _) => yanzu::generate(client, base_url, api_key, &req, &task.id, slot)?,
            (_, Some(format)) => request_gemini_native_outputs(client, base_url, api_key, &req, format)?,
            (_, None) => execute_with_protocol_fallback(client, base_url, api_key, req)?,
        };
        // A layered result has a PNG preview paired with its SVG.
        items.truncate(if output_format == Some(ImageOutputFormat::LayeredSvg) { 2 } else { 1 });
        // Keep already displayed files immutable across cancelled batch retries.
        let offset = if count > 1 { (task.attempts - 1).max(0) as usize * 16 } else { 0 };
        save_image_items(client, &items, output_dir, &task.id, output_format, channel, offset + slot)
    }, publish)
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
        count: 1,
        references: vec![ReferenceImage {
            bytes: edit.source,
            file_name: "source.png".to_string(),
            mime: source_mime,
        }],
        mask: edit.mask,
    };
    let client = image_request_client(&req, base_url)?;
    let client = &client;
    let channel = Channel::from_base(base_url);
    let id = uuid::Uuid::new_v4().to_string();
    parallel_images(count, move |slot| {
        if let Some(channel) = channel {
            if channel == Channel::Personal {
                return Err("专用视频 Key 不能用于编辑图片".into());
            }
            return yanzu::generate(client, base_url, api_key, &req, &id, slot)?
                .iter().take(1).map(yanzu::image_bytes).collect();
        }
        execute_with_protocol_fallback(client, base_url, api_key, req)?
            .iter().take(1).map(|item| image_item_bytes(client, item)).collect()
    }, |_| {})
}

fn execute_with_protocol_fallback(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: UnifiedImageRequest<'_>,
) -> Result<Vec<ImageItem>, String> {
    if req.mask.is_none() && apimart::supports(base_url, req.model) {
        return apimart::generate(client, base_url, api_key, &req);
    }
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
    let text = response.text();
    transfer::mark("接收响应正文", text.as_ref().ok().map(String::len));
    let text = text.map_err(|error| transport("读取图片服务响应", error))?;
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
    let parsed = parse_images(&text);
    transfer::mark("解析响应", None);
    parsed.map_err(|message| ProtocolError::parse(status.as_u16(), message, text))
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

mod discovery;
pub use discovery::*;

mod seedream;
use seedream::*;

mod openai;
use openai::*;

mod gemini;
use gemini::*;

mod responses;
use responses::*;

#[cfg(test)]
pub(crate) mod tests;

mod retry_policy;
use retry_policy::*;

mod output;
use output::*;
