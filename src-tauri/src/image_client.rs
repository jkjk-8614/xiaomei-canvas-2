use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use reqwest::blocking::{multipart, Client};
use serde::Deserialize;

use crate::tasks::{Task, TaskKind};

pub fn endpoint(base_url: &str, kind: TaskKind) -> String {
    let base = base_url.trim().trim_end_matches('/');
    let prefix = if base.ends_with("/v1") {
        base.to_string()
    } else {
        format!("{base}/v1")
    };
    match kind {
        TaskKind::Text2Image => format!("{prefix}/images/generations"),
        TaskKind::Image2Image => format!("{prefix}/images/edits"),
    }
}

pub fn generation_body(task: &Task) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("model".into(), serde_json::Value::String(task.model.clone()));
    map.insert("prompt".into(), serde_json::Value::String(task.prompt.clone()));
    if let Some(size) = task.params.get("size").and_then(|v| v.as_str()) {
        map.insert("size".into(), serde_json::Value::String(size.to_string()));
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
}

pub fn models_endpoint(base_url: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    if base.ends_with("/v1") {
        format!("{base}/models")
    } else {
        format!("{base}/v1/models")
    }
}

pub fn fetch_models(base_url: &str, api_key: &str) -> Result<Vec<String>, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let resp = client
        .get(models_endpoint(base_url))
        .bearer_auth(api_key)
        .send()
        .map_err(|e| format!("请求模型列表失败：{e}"))?;
    let status = resp.status();
    let text = resp.text().map_err(|e| format!("读取响应失败：{e}"))?;
    if !status.is_success() {
        return Err(format_api_error(status.as_u16(), &text));
    }
    let env: ModelsEnvelope =
        serde_json::from_str(&text).map_err(|e| format!("解析模型列表失败：{e}"))?;
    let mut out = Vec::new();
    for m in env.data {
        let id = m.id.trim().to_string();
        if !id.is_empty() && !out.contains(&id) {
            out.push(id);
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
    let client = Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;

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
    }
    .map_err(|e| format!("请求失败：{e}"))?;

    let status = response.status();
    let text = response.text().map_err(|e| format!("读取响应失败：{e}"))?;
    if !status.is_success() {
        return Err(format_api_error(status.as_u16(), &text));
    }
    save_response_images(&client, &text, output_dir, &task.id)
}

fn build_edit_form(task: &Task) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new()
        .text("model", task.model.clone())
        .text("prompt", task.prompt.clone());
    if let Some(size) = task.params.get("size").and_then(|v| v.as_str()) {
        form = form.text("size", size.to_string());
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
    let parsed: ImageResponse =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;
    if parsed.data.is_empty() {
        return Err("接口未返回任何图片".into());
    }
    let mut saved = Vec::with_capacity(parsed.data.len());
    for (idx, item) in parsed.data.iter().enumerate() {
        let bytes = if let Some(b64) = &item.b64_json {
            base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|e| format!("图片编码无效：{e}"))?
        } else if let Some(url) = &item.url {
            let resp = client
                .get(url)
                .send()
                .map_err(|e| format!("下载结果图失败：{e}"))?;
            if !resp.status().is_success() {
                return Err(format!("下载结果图返回 {}", resp.status().as_u16()));
            }
            resp.bytes()
                .map_err(|e| format!("读取结果图失败：{e}"))?
                .to_vec()
        } else {
            return Err("结果项缺少 b64_json 和 url".into());
        };
        let target: PathBuf = output_dir.join(format!("{task_id}-{idx}.png"));
        std::fs::write(&target, bytes).map_err(|e| format!("写入图片失败：{e}"))?;
        saved.push(target.to_string_lossy().into_owned());
    }
    Ok(saved)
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
            attempts: 1,
            remote_id: None,
            created_at: 0,
            updated_at: 0,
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
