use std::{io::Read, path::Path, time::Duration};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::yanzu::Channel;

pub(crate) mod yanzu;
mod happywan;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoAssetGroup {
    pub id: String,
    pub name: String,
    pub image_paths: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoAssetGroupInput {
    pub name: String,
    #[serde(default)]
    pub image_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoWorkbenchJob {
    pub id: String,
    pub group_id: String,
    pub group_name: String,
    pub image_paths: Vec<String>,
    pub provider_id: String,
    pub model: String,
    pub prompt: String,
    pub params: serde_json::Value,
    pub status: String,
    pub remote_id: Option<String>,
    pub result_path: Option<String>,
    pub error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub attempts: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateVideoJobInput {
    #[serde(default)]
    pub group_id: String,
    pub group_name: String,
    #[serde(default)]
    pub image_paths: Vec<String>,
    pub provider_id: String,
    pub model: String,
    pub prompt: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

#[derive(Debug)]
pub struct SubmitError {
    pub message: String,
    pub retryable: bool,
    pub retry_delay: Duration,
}

impl From<String> for SubmitError {
    fn from(message: String) -> Self {
        Self { message, retryable: false, retry_delay: Duration::ZERO }
    }
}

const MAX_INLINE_IMAGE_BYTES: u64 = 12 * 1024 * 1024;

fn video_image_references(
    paths: &[String],
    public_base_url: &str,
    uploader: Option<&crate::media_storage::MediaUploader>,
) -> Result<Vec<String>, String> {
    use base64::Engine;

    let public_prefix = public_base_url.trim().trim_end_matches('/');
    paths.iter().map(|p| {
        let path = Path::new(p);
        let name = path.file_name().and_then(|name| name.to_str())
            .ok_or_else(|| format!("无法识别视频参考图文件名：{p}"))?;
        let mime = match path.extension().and_then(|ext| ext.to_str()).map(str::to_ascii_lowercase).as_deref() {
            Some("png") => "image/png",
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            Some("gif") => "image/gif",
            Some("bmp") => "image/bmp",
            _ => return Err(format!("通用 HTTP 视频接口暂仅支持图片参考素材：{name}")),
        };
        if let Some(uploader) = uploader {
            return uploader.upload_file(path, mime, false).map_err(|error| error.to_string());
        }
        if !public_prefix.is_empty() {
            return crate::media_storage::public_image_url(public_prefix, name).map_err(|e| e.to_string());
        }
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .and_then(|file| file.take(MAX_INLINE_IMAGE_BYTES + 1).read_to_end(&mut bytes))
            .map_err(|err| format!("无法读取视频参考图「{name}」：{err}"))?;
        if bytes.is_empty() {
            return Err(format!("视频参考图「{name}」是空文件。"));
        }
        if bytes.len() as u64 > MAX_INLINE_IMAGE_BYTES {
            return Err(format!("视频参考图「{name}」超过 12 MiB，请压缩图片或配置图床后重试。"));
        }
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    }).collect()
}

// Probe the final public URL anonymously, including URLs returned by an uploader.
// A HEAD response alone cannot distinguish an image from an HTML error page.
fn check_video_image(client: &reqwest::blocking::Client, url: &str, index: usize) -> Result<(), String> {
    use std::io::Read;

    if url.starts_with("data:image/") {
        return Ok(());
    }
    let fail = |reason: &str| {
        format!("第 {} 张视频参考图无法读取（{reason}），未提交视频任务。请检查公网直链，或选择「上传到已存图床」后重试。", index + 1)
    };
    let response = client.get(url)
        .header(reqwest::header::RANGE, "bytes=0-31")
        .timeout(Duration::from_secs(15))
        .send()
        .map_err(|e| fail(if e.is_timeout() { "连接超时" } else { "连接失败" }))?;
    if !matches!(response.status().as_u16(), 200 | 206) {
        return Err(fail(&format!("HTTP {}", response.status().as_u16())));
    }
    let mut header = Vec::with_capacity(32);
    response.take(32).read_to_end(&mut header).map_err(|_| fail("读取失败"))?;
    image::guess_format(&header).map_err(|_| fail("链接未返回图片"))?;
    Ok(())
}

type ImageCheck<'a> = &'a dyn Fn(&str, usize) -> Result<(), String>;

fn video_client() -> Result<reqwest::blocking::Client, String> {
    crate::network::blocking()
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("创建视频请求失败：{e}"))
}

fn video_download_client() -> Result<reqwest::blocking::Client, String> {
    crate::network::blocking()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("创建视频下载客户端失败：{e}"))
}

/// 通过标准 OpenAI 兼容视频中转接口提交任务（参考公开 `/v1/videos/generations` 协议）。
pub fn submit_remote_video_job(
    base_url: &str,
    api_key: &str,
    job: &VideoWorkbenchJob,
    public_base_url: &str,
    output_dir: &Path,
    uploader: Option<&crate::media_storage::MediaUploader>,
    before_submit: impl FnOnce(Option<serde_json::Value>) -> Result<(), String>,
) -> Result<(Option<String>, Option<String>), SubmitError> {
    if let Some(channel) = Channel::from_base(base_url) {
        before_submit(None)?;
        let id = yanzu::submit(channel, base_url, api_key, job, public_base_url, uploader)?;
        return Ok((Some(id), None));
    }
    let frames = canonical_6789_video_model(&job.model) == Some("Happywan")
        && !job.params["frameMode"].is_null();
    if frames && !uses_6789_videos(base_url, &job.model) {
        return Err("当前地址无法按 6789 Happywan 首尾帧协议提交，请检查平台地址".to_string().into());
    }
    if uses_6789_videos(base_url, &job.model) {
        let model = &job.model;
        let client = video_client()?;
        let verified = std::cell::RefCell::new(Vec::new());
        let request = video_6789_request(
            &client, base_url, api_key, job, public_base_url, uploader,
            &|url, index| {
                if !frames { return check_video_image(&client, url, index); }
                let info = happywan::verify(&client, url, Path::new(&job.image_paths[index]), index)?;
                verified.borrow_mut().push(info);
                Ok(())
            },
        )?;
        before_submit(frames.then(|| {
            serde_json::json!({
                "attempt": job.attempts, "frames": verified.into_inner(), "checkedAt": crate::db::now()
            })
        }))?;
        let response = request.send().map_err(|e| format!("{model} 提交未确认，请先核对平台任务记录再重试：{}", e.without_url()))?;
        let status = response.status();
        let value = response.json::<serde_json::Value>().unwrap_or_default();
        if !status.is_success() || matches!(remote_video_status(&value).as_str(), "failed" | "error") {
            return Err(format!("{model} 提交失败（HTTP {status}）：{}", remote_video_error(&value)).into());
        }
        let id = value["id"].as_str().or_else(|| value["data"]["id"].as_str()).filter(|id| valid_video_id(id))
            .ok_or_else(|| format!("{model} 未返回有效任务编号，请先核对平台任务记录再重试"))?;
        return Ok((Some(id.to_owned()), None));
    }
    let base = base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{base}/videos/generations")
    } else {
        format!("{base}/v1/videos/generations")
    };

    let image_refs = video_image_references(&job.image_paths, public_base_url, uploader)?;

    let duration = job.params.get("duration").and_then(|v| v.as_u64()).unwrap_or(10);
    let ratio = job
        .params
        .get("ratio")
        .and_then(|v| v.as_str())
        .unwrap_or("9:16");
    let resolution = job
        .params
        .get("resolution")
        .and_then(|v| v.as_str())
        .unwrap_or("720P");

    let mut body = serde_json::json!({
        "model": job.model,
        "prompt": job.prompt,
        "duration": duration,
        "aspect_ratio": ratio,
        "resolution": resolution,
    });
    if !image_refs.is_empty() {
        let probe = video_client()?;
        for (index, link) in image_refs.iter().enumerate() {
            check_video_image(&probe, link, index)?;
        }
        body["images"] = serde_json::json!(image_refs);
    }

    let client = crate::network::blocking()
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| format!("初始化请求客户端失败：{e}"))?;

    before_submit(None)?;
    let resp = client
        .post(&endpoint)
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .map_err(|e| format!("视频接口连接失败：{e}"))?;

    let status = resp.status();
    let limited = status == reqwest::StatusCode::TOO_MANY_REQUESTS;
    let retry_delay = if limited {
        let seconds = resp.headers().get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok()).and_then(|value| value.parse::<u64>().ok());
        Duration::from_secs(seconds.unwrap_or(2).clamp(1, 30))
    } else {
        Duration::ZERO
    };
    let text = resp.text().unwrap_or_default();
    if !status.is_success() {
        let preview: String = text.chars().take(240).collect();
        return Err(SubmitError {
            message: format!("视频接口返回 HTTP {}：{}", status.as_u16(), preview),
            retryable: limited,
            retry_delay,
        });
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "视频接口返回了非 JSON 响应".to_string())?;

    if matches!(remote_video_status(&parsed).as_str(), "failed" | "error") {
        return Err(SubmitError { message: remote_video_error(&parsed), retryable: true, retry_delay: Duration::ZERO });
    }
    if let Some(url) = extract_video_url(&parsed) {
        let download_client = video_download_client()?;
        let saved = download_video_file(&download_client, &url, output_dir, job)?;
        return Ok((None, Some(saved)));
    }

    let remote_id = parsed
        .get("id")
        .or_else(|| parsed.get("task_id"))
        .or_else(|| parsed.get("request_id"))
        .or_else(|| parsed.get("data").and_then(|d| d.get("id").or_else(|| d.get("task_id"))))
        .and_then(|v| v.as_str())
        .filter(|id| !id.trim().is_empty())
        .map(str::to_owned);

    if let Some(id) = remote_id {
        Ok((Some(id), None))
    } else {
        Err("视频接口响应中未包含任务编号或成片地址".to_string().into())
    }
}

fn map_group(row: &rusqlite::Row<'_>) -> rusqlite::Result<VideoAssetGroup> {
    let paths_raw: String = row.get(2)?;
    let image_paths = serde_json::from_str(&paths_raw).unwrap_or_default();
    Ok(VideoAssetGroup {
        id: row.get(0)?,
        name: row.get(1)?,
        image_paths,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
    })
}

fn map_job(row: &rusqlite::Row<'_>) -> rusqlite::Result<VideoWorkbenchJob> {
    let paths_raw: String = row.get(3)?;
    let params_raw: String = row.get(7)?;
    Ok(VideoWorkbenchJob {
        id: row.get(0)?,
        group_id: row.get(1)?,
        group_name: row.get(2)?,
        image_paths: serde_json::from_str(&paths_raw).unwrap_or_default(),
        provider_id: row.get(4)?,
        model: row.get(5)?,
        prompt: row.get(6)?,
        params: serde_json::from_str(&params_raw).unwrap_or_else(|_| serde_json::json!({})),
        status: row.get(8)?,
        remote_id: row.get(9)?,
        result_path: row.get(10)?,
        error: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        attempts: row.get(14)?,
    })
}

mod groups;
pub use groups::*;

mod jobs;
pub use jobs::*;

mod api6789;
pub(crate) use api6789::*;

mod polling;
pub use polling::*;

mod download;
pub(crate) use download::*;

#[cfg(test)]
mod tests;
