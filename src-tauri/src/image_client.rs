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

pub fn generation_body(task: &Task) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("model".into(), serde_json::Value::String(task.model.clone()));
    map.insert("prompt".into(), serde_json::Value::String(task.prompt.clone()));
    if let Some(size) = task.params.get("size").and_then(|v| v.as_str()) {
        map.insert("size".into(), serde_json::Value::String(size.to_string()));
    }
    if let Some(quality) = task.params.get("quality").and_then(|value| value.as_str()) {
        map.insert("quality".into(), serde_json::Value::String(quality.to_owned()));
    }
    if let Some(n) = task.params.get("n").and_then(|v| v.as_u64()) {
        map.insert("n".into(), serde_json::Value::Number(n.into()));
    }
    serde_json::Value::Object(map)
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

    let id = id.rsplit('/').next().unwrap_or(id).to_ascii_lowercase();
    let words: Vec<_> = id.split(|c: char| !c.is_ascii_alphanumeric()).collect();
    if ["embedding", "embeddings", "rerank", "moderation", "tts", "whisper", "transcribe", "realtime"]
        .iter().any(|word| words.contains(word))
    {
        return Other;
    }
    if words.contains(&"video") || words.contains(&"i2v") || words.contains(&"t2v")
        || ["sora", "veo", "kling", "seedance", "wan", "hailuo", "luma", "vidu"]
            .iter().any(|prefix| id.starts_with(prefix))
    {
        return Video;
    }
    if words.contains(&"image") || ["dall-e", "flux", "imagen", "midjourney", "stable-diffusion", "seedream", "nano-banana"]
        .iter().any(|prefix| id.starts_with(prefix))
    {
        return Image;
    }
    if ["gpt-", "chatgpt-", "claude", "gemini", "deepseek", "qwen", "llama", "mistral", "grok", "glm-", "kimi", "doubao", "o1", "o3", "o4"]
        .iter().any(|prefix| id.starts_with(prefix))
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
            out.push(DiscoveredModel { id: id.into(), kind: model_kind(id, outputs) });
        }
    }
    Ok(out)
}

pub fn execute(
    base_url: &str,
    api_key: &str,
    task: &Task,
    output_dir: &Path,
) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(output_dir).map_err(|e| format!("无法创建输出目录：{e}"))?;
    let client = image_request_client()?;

    let url = endpoint(base_url, task.kind);
    let response = match task.kind {
        TaskKind::Text2Image => client
            .post(&url)
            .bearer_auth(api_key)
            .json(&generation_body(task))
            .send(),
        TaskKind::Image2Image => {
            let form = build_edit_form(task)?;
            client.post(&url).bearer_auth(api_key).multipart(form).send()
        }
    };
    save_response_images(&client, &image_response_body(response)?, output_dir, &task.id)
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
    let png_part = |bytes, name| {
        multipart::Part::bytes(bytes)
            .file_name(name)
            .mime_str("image/png")
            .map_err(|error| format!("无法封装编辑图片：{error}"))
    };
    let mut form = multipart::Form::new()
        .text("model", edit.model.to_owned())
        .text("prompt", edit.prompt.to_owned())
        .part("image", png_part(edit.source, "source.png")?);
    if let Some(mask) = edit.mask {
        form = form.part("mask", png_part(mask, "mask.png")?);
    }
    if let Some(size) = edit.size {
        form = form.text("size", size.to_owned());
    }
    if let Some(quality) = edit.quality {
        form = form.text("quality", quality.to_owned());
    }
    if edit.count > 1 {
        form = form.text("n", edit.count.to_string());
    }
    let response = client
        .post(endpoint(base_url, TaskKind::Image2Image))
        .bearer_auth(api_key)
        .multipart(form)
        .send();
    let items = response_image_items(&image_response_body(response)?)?;
    items.iter().take(usize::from(edit.count))
        .map(|item| image_item_bytes(&client, item)).collect()
}

fn image_request_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))
}

fn image_response_body(response: Result<reqwest::blocking::Response, reqwest::Error>) -> Result<String, String> {
    let response = response.map_err(|e| format!("请求失败：{e}"))?;
    let status = response.status();
    let text = response.text().map_err(|e| format!("读取响应失败：{e}"))?;
    if !status.is_success() {
        return Err(format_api_error(status.as_u16(), &text));
    }
    Ok(text)
}

fn build_edit_form(task: &Task) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new()
        .text("model", task.model.clone())
        .text("prompt", task.prompt.clone());
    if let Some(size) = task.params.get("size").and_then(|v| v.as_str()) {
        form = form.text("size", size.to_string());
    }
    if let Some(quality) = task.params.get("quality").and_then(|value| value.as_str()) {
        form = form.text("quality", quality.to_owned());
    }
    if let Some(n) = task.params.get("n").and_then(|v| v.as_u64()) {
        form = form.text("n", n.to_string());
    }
    for (idx, p) in task.reference_paths.iter().enumerate() {
        let bytes = std::fs::read(p).map_err(|e| format!("读取参考图失败（{p}）：{e}"))?;
        let name = Path::new(p)
            .file_name()
            .and_then(|s| s.to_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("ref-{idx}.png"));
        let part = multipart::Part::bytes(bytes).file_name(name);
        form = form.part("image", part);
    }
    Ok(form)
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

fn save_response_images(
    client: &Client,
    body: &str,
    output_dir: &Path,
    task_id: &str,
) -> Result<Vec<String>, String> {
    let items = response_image_items(body)?;
    let mut saved = Vec::with_capacity(items.len());
    for (idx, item) in items.iter().enumerate() {
        let target: PathBuf = output_dir.join(format!("{task_id}-{idx}.png"));
        std::fs::write(&target, image_item_bytes(client, item)?)
            .map_err(|e| format!("写入图片失败：{e}"))?;
        saved.push(target.to_string_lossy().into_owned());
    }
    Ok(saved)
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
}
