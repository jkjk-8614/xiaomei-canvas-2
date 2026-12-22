use std::{io::Read, path::Path, time::Duration};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::yanzu::Channel;

pub(crate) mod yanzu;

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

pub fn list_groups(conn: &Connection) -> AppResult<Vec<VideoAssetGroup>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, image_paths, created_at, updated_at
         FROM video_workbench_groups
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], map_group)?;
    let mut groups = Vec::new();
    for row in rows {
        groups.push(row?);
    }
    Ok(groups)
}

pub fn create_group(
    conn: &Connection,
    id: &str,
    input: VideoAssetGroupInput,
) -> AppResult<VideoAssetGroup> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("素材组名称不能为空".into()));
    }
    if name.chars().count() > 80 {
        return Err(AppError::Invalid("素材组名称不能超过 80 个字符".into()));
    }
    let now = crate::db::now();
    let paths_json = serde_json::to_string(&input.image_paths)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO video_workbench_groups (id, name, image_paths, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, name, paths_json, now, now],
    )?;
    Ok(VideoAssetGroup {
        id: id.to_string(),
        name: name.to_string(),
        image_paths: input.image_paths,
        created_at: now,
        updated_at: now,
    })
}

pub fn update_group(
    conn: &Connection,
    id: &str,
    input: VideoAssetGroupInput,
) -> AppResult<VideoAssetGroup> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("素材组名称不能为空".into()));
    }
    let now = crate::db::now();
    let paths_json = serde_json::to_string(&input.image_paths)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    let affected = conn.execute(
        "UPDATE video_workbench_groups SET name = ?1, image_paths = ?2, updated_at = ?3 WHERE id = ?4",
        params![name, paths_json, now, id],
    )?;
    if affected == 0 {
        return Err(AppError::NotFound("素材组不存在".into()));
    }
    let created_at: i64 = conn.query_row(
        "SELECT created_at FROM video_workbench_groups WHERE id = ?1",
        params![id],
        |row| row.get(0),
    )?;
    Ok(VideoAssetGroup {
        id: id.to_string(),
        name: name.to_string(),
        image_paths: input.image_paths,
        created_at,
        updated_at: now,
    })
}

pub fn delete_group(conn: &Connection, id: &str) -> AppResult<()> {
    let affected = conn.execute(
        "DELETE FROM video_workbench_groups WHERE id = ?1",
        params![id],
    )?;
    if affected == 0 {
        return Err(AppError::NotFound("素材组不存在".into()));
    }
    Ok(())
}

/// 扫描本地素材目录下的直接子文件夹，将含图片的子目录同步为素材组（已有同名组时合并新图）。
pub fn scan_directory_groups(conn: &Connection, root: &Path) -> AppResult<usize> {
    if !root.exists() || !root.is_dir() {
        return Ok(0);
    }
    let existing = list_groups(conn)?;
    let mut added = 0usize;
    let entries = std::fs::read_dir(root)?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let mut images = Vec::new();
        if let Ok(sub) = std::fs::read_dir(&path) {
            for file in sub.flatten() {
                let fp = file.path();
                if fp.is_file() && is_supported_image(&fp) {
                    images.push(fp.to_string_lossy().into_owned());
                }
            }
        }
        images.sort();
        if images.is_empty() {
            continue;
        }
        if let Some(found) = existing.iter().find(|g| g.name == name) {
            let mut merged = found.image_paths.clone();
            let before = merged.len();
            for img in images {
                if !merged.contains(&img) {
                    merged.push(img);
                }
            }
            if merged.len() > before {
                update_group(
                    conn,
                    &found.id,
                    VideoAssetGroupInput {
                        name: found.name.clone(),
                        image_paths: merged,
                    },
                )?;
                added += 1;
            }
        } else {
            create_group(
                conn,
                &uuid::Uuid::new_v4().to_string(),
                VideoAssetGroupInput {
                    name: name.to_string(),
                    image_paths: images,
                },
            )?;
            added += 1;
        }
    }
    Ok(added)
}

fn is_supported_image(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif")
    )
}

pub fn list_jobs(conn: &Connection) -> AppResult<Vec<VideoWorkbenchJob>> {
    let mut stmt = conn.prepare(
        "SELECT id, group_id, group_name, image_paths, provider_id, model, prompt,
                params_json, status, remote_id, result_path, error, created_at, updated_at, attempts
         FROM video_workbench_jobs
         ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map([], map_job)?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

pub fn create_job(
    conn: &Connection,
    id: &str,
    input: CreateVideoJobInput,
) -> AppResult<VideoWorkbenchJob> {
    if input.group_name.trim().is_empty() {
        return Err(AppError::Invalid("素材组名称不能为空".into()));
    }
    if input.prompt.trim().is_empty() {
        return Err(AppError::Invalid("视频提示词不能为空".into()));
    }
    if input.model.trim().is_empty() {
        return Err(AppError::Invalid("请选择视频模型".into()));
    }
    let now = crate::db::now();
    let paths_json = serde_json::to_string(&input.image_paths)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    let params_json = serde_json::to_string(&input.params)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO video_workbench_jobs
         (id, group_id, group_name, image_paths, provider_id, model, prompt, params_json,
          status, remote_id, result_path, error, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'queued', NULL, NULL, NULL, ?9, ?10)",
        params![
            id,
            input.group_id.trim(),
            input.group_name.trim(),
            paths_json,
            input.provider_id.trim(),
            input.model.trim(),
            input.prompt.trim(),
            params_json,
            now,
            now
        ],
    )?;
    get_job(conn, id)
}

pub fn get_job(conn: &Connection, id: &str) -> AppResult<VideoWorkbenchJob> {
    conn.query_row(
        "SELECT id, group_id, group_name, image_paths, provider_id, model, prompt,
                params_json, status, remote_id, result_path, error, created_at, updated_at, attempts
         FROM video_workbench_jobs
         WHERE id = ?1",
        params![id],
        map_job,
    )
    .map_err(|_| AppError::NotFound("视频任务不存在".into()))
}

/// Only the caller that atomically queued the next attempt may submit it.
pub fn update_job_state(
    conn: &Connection,
    previous: &VideoWorkbenchJob,
    status: &str,
    remote_id: Option<&str>,
    result_path: Option<&str>,
    error: Option<&str>,
    retryable: bool,
) -> AppResult<(VideoWorkbenchJob, bool)> {
    let auto_retry = status == "failed" && retryable && previous.attempts == 1
        && previous.params["autoRetry"].as_bool() == Some(true);
    let changed = conn.execute(
        "UPDATE video_workbench_jobs
         SET status = CASE WHEN ?1 THEN 'queued' ELSE ?2 END,
             remote_id = CASE WHEN ?1 THEN NULL ELSE COALESCE(?3, remote_id) END,
             result_path = CASE WHEN ?1 THEN NULL ELSE COALESCE(?4, result_path) END,
             error = CASE WHEN ?1 THEN NULL ELSE ?5 END,
             attempts = attempts + ?1,
             updated_at = ?6
         WHERE id = ?7 AND status = ?8 AND attempts = ?9",
        params![auto_retry, status, remote_id, result_path, error, crate::db::now(),
            previous.id, previous.status, previous.attempts],
    )?;
    let updated = get_job(conn, &previous.id)?;
    let should_submit = auto_retry && changed == 1 && updated.status == "queued"
        && updated.attempts == previous.attempts + 1;
    Ok((updated, should_submit))
}

pub fn retry_job(conn: &Connection, id: &str) -> AppResult<VideoWorkbenchJob> {
    let changed = conn.execute(
        "UPDATE video_workbench_jobs
         SET status = 'queued', attempts = attempts + 1, remote_id = NULL, result_path = NULL, error = NULL, updated_at = ?2,
             params_json = CASE WHEN json_type(params_json, '$.yanzuRequestId') = 'text'
                 THEN json_set(json_remove(params_json, '$.yanzuBase', '$.yanzuKeyId'), '$.yanzuRequestId', ?3)
                 ELSE params_json END
         WHERE id = ?1 AND status = 'failed'",
        params![id, crate::db::now(), uuid::Uuid::new_v4().to_string()],
    )?;
    if changed == 0 {
        return Err(AppError::State("只有失败的视频任务可以重试".into()));
    }
    get_job(conn, id)
}

pub fn cancel_job(conn: &Connection, id: &str) -> AppResult<VideoWorkbenchJob> {
    conn.execute(
        "UPDATE video_workbench_jobs SET status = 'cancelled', error = NULL, updated_at = ?2
         WHERE id = ?1 AND status IN ('queued', 'running')",
        params![id, crate::db::now()],
    )?;
    get_job(conn, id)
}

pub fn recover_interrupted(conn: &Connection) -> AppResult<()> {
    conn.execute(
        "UPDATE video_workbench_jobs SET status = 'running', remote_id = 'yanzu:receipt', updated_at = ?1
         WHERE status = 'queued' AND json_type(params_json, '$.yanzuRequestId') = 'text'
           AND json_type(params_json, '$.yanzuBase') = 'text'",
        [crate::db::now()],
    )?;
    conn.execute(
        "UPDATE video_workbench_jobs SET status = 'failed', error = '应用关闭时视频提交尚未完成，请重试。', updated_at = ?1
         WHERE status = 'queued' OR (status = 'running' AND NULLIF(TRIM(remote_id), '') IS NULL)",
        [crate::db::now()],
    )?;
    Ok(())
}

pub fn delete_job(conn: &Connection, id: &str) -> AppResult<()> {
    let affected = conn.execute(
        "DELETE FROM video_workbench_jobs WHERE id = ?1 AND status IN ('succeeded', 'failed', 'cancelled')",
        params![id],
    )?;
    if affected == 0 {
        get_job(conn, id)?;
        return Err(AppError::State("请先取消排队或运行中的视频任务".into()));
    }
    Ok(())
}

pub fn clear_finished_jobs(conn: &Connection) -> AppResult<usize> {
    let affected = conn.execute(
        "DELETE FROM video_workbench_jobs WHERE status IN ('succeeded', 'failed', 'cancelled')",
        [],
    )?;
    Ok(affected)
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
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            Some("gif") => "image/gif",
            Some("bmp") => "image/bmp",
            _ => "image/png",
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

/// 通过标准 OpenAI 兼容视频中转接口提交任务（参考公开 `/v1/videos/generations` 协议）。
pub fn submit_remote_video_job(
    base_url: &str,
    api_key: &str,
    job: &VideoWorkbenchJob,
    public_base_url: &str,
    output_dir: &Path,
    uploader: Option<&crate::media_storage::MediaUploader>,
) -> Result<(Option<String>, Option<String>), SubmitError> {
    if let Some(channel) = Channel::from_base(base_url) {
        let id = yanzu::submit(channel, base_url, api_key, job, public_base_url, uploader)?;
        return Ok((Some(id), None));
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
        body["images"] = serde_json::json!(image_refs);
    }

    let client = crate::network::blocking()
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| format!("初始化请求客户端失败：{e}"))?;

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
        let saved = download_video_file(&client, &url, output_dir, job)?;
        return Ok((None, Some(saved)));
    }

    let remote_id = parsed
        .get("id")
        .or_else(|| parsed.get("task_id"))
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

pub fn poll_remote_video_job(
    base_url: &str,
    api_key: &str,
    job: &VideoWorkbenchJob,
    output_dir: &Path,
) -> Result<(String, Option<String>, Option<String>), String> {
    let Some(remote_id) = job.remote_id.as_deref() else {
        return Err("缺少远端任务编号，无法查询状态".into());
    };
    if Channel::from_base(base_url).is_some() {
        return yanzu::poll(base_url, api_key, remote_id, output_dir, job);
    }
    let base = base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{base}/videos/generations/{remote_id}")
    } else {
        format!("{base}/v1/videos/generations/{remote_id}")
    };

    let client = crate::network::blocking()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("初始化请求客户端失败：{e}"))?;

    let resp = client
        .get(&endpoint)
        .bearer_auth(api_key)
        .send()
        .map_err(|e| format!("查询视频进度失败：{e}"))?;
    let status = resp.status();
    let text = resp.text().unwrap_or_default();
    if !status.is_success() {
        let preview: String = text.chars().take(240).collect();
        return Err(format!("查询接口返回 HTTP {}：{}", status.as_u16(), preview));
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "查询接口返回了非 JSON 响应".to_string())?;
    let raw_state = remote_video_status(&parsed);

    if matches!(raw_state.as_str(), "succeeded" | "completed" | "success" | "done") {
        if let Some(url) = extract_video_url(&parsed) {
            let saved = download_video_file(&client, &url, output_dir, job)?;
            return Ok(("succeeded".into(), Some(saved), None));
        }
        return Err("任务已结束但未返回视频下载地址".into());
    }
    if matches!(raw_state.as_str(), "failed" | "error") {
        return Ok(("failed".into(), None, Some(remote_video_error(&parsed))));
    }
    if matches!(raw_state.as_str(), "cancelled" | "canceled") {
        return Ok(("cancelled".into(), None, None));
    }
    Ok(("running".into(), None, None))
}

fn remote_video_status(parsed: &serde_json::Value) -> String {
    parsed
        .get("status")
        .or_else(|| parsed.get("state"))
        .or_else(|| parsed.get("data").and_then(|d| d.get("status")))
        .and_then(|v| v.as_str())
        .unwrap_or("running")
        .to_ascii_lowercase()
}

fn remote_video_error(parsed: &serde_json::Value) -> String {
    parsed.get("error").or_else(|| parsed.get("data").and_then(|data| data.get("error")))
        .and_then(|v| v.as_str().or_else(|| v.get("message").and_then(|m| m.as_str()))
            .or_else(|| v.get("code").and_then(|c| c.as_str())))
        .unwrap_or("上游视频生成失败")
        .to_string()
}

fn extract_video_url(value: &serde_json::Value) -> Option<String> {
    let candidates = [
        value.get("video_url"),
        value.get("url"),
        value.get("output").and_then(|v| v.get(0)),
        value.get("data").and_then(|d| d.get("video_url").or_else(|| d.get("url"))),
        value
            .get("data")
            .and_then(|d| d.get(0))
            .and_then(|d| d.get("url")),
    ];
    for item in candidates.into_iter().flatten() {
        if let Some(s) = item.as_str()
            && (s.starts_with("https://") || s.starts_with("http://"))
        {
            return Some(s.to_string());
        }
    }
    None
}

fn download_video_file(
    client: &reqwest::blocking::Client,
    url: &str,
    output_dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<String, String> {
    let resp = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("下载成片失败：{e}"))?;
    save_video_response(resp, output_dir, job)
}

fn save_video_response(
    mut resp: reqwest::blocking::Response,
    output_dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<String, String> {
    std::fs::create_dir_all(output_dir).map_err(|e| format!("创建视频输出目录失败：{e}"))?;
    let path = output_dir.join(format!("video_{}_{}.mp4", job.id, job.attempts));
    let mut file = std::fs::File::create(&path).map_err(|e| format!("写入成片失败：{e}"))?;
    if let Err(err) = resp.copy_to(&mut file) {
        let _ = std::fs::remove_file(&path);
        return Err(format!("保存成片失败：{err}"));
    }
    Ok(path.to_string_lossy().into_owned())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manages_video_groups_and_jobs_lifecycle() {
        let conn = crate::db::open_in_memory().unwrap();
        let g = create_group(
            &conn,
            "g-1",
            VideoAssetGroupInput {
                name: "水晶相框 A 款".into(),
                image_paths: vec!["a.png".into(), "b.png".into()],
            },
        )
        .unwrap();
        assert_eq!(g.image_paths.len(), 2);

        let updated = update_group(
            &conn,
            "g-1",
            VideoAssetGroupInput {
                name: "水晶相框升级款".into(),
                image_paths: vec!["a.png".into()],
            },
        )
        .unwrap();
        assert_eq!(updated.name, "水晶相框升级款");
        assert_eq!(list_groups(&conn).unwrap().len(), 1);

        let job1 = create_job(
            &conn,
            "j-1",
            CreateVideoJobInput {
                group_id: "g-1".into(),
                group_name: "水晶相框升级款".into(),
                image_paths: vec!["a.png".into()],
                provider_id: "p-1".into(),
                model: "seedance-2.5".into(),
                prompt: "多镜头实拍商品展示".into(),
                params: serde_json::json!({"duration": 10, "ratio": "9:16", "resolution": "720P"}),
            },
        )
        .unwrap();
        assert_eq!(job1.status, "queued");
        assert!(delete_job(&conn, "j-1").is_err());

        let (done, _) = update_job_state(
            &conn,
            &job1,
            "succeeded",
            Some("remote-99"),
            Some("out.mp4"),
            None,
            false,
        )
        .unwrap();
        assert_eq!(done.status, "succeeded");
        assert_eq!(done.result_path.as_deref(), Some("out.mp4"));

        let running = create_job(
            &conn,
            "j-2",
            CreateVideoJobInput {
                group_id: "g-1".into(),
                group_name: "运行中组".into(),
                image_paths: vec![],
                provider_id: "p-1".into(),
                model: "seedance-2.5".into(),
                prompt: "细节特写".into(),
                params: serde_json::json!({}),
            },
        )
        .unwrap();
        update_job_state(&conn, &running, "running", Some("remote-42"), None, None, false).unwrap();
        assert!(delete_job(&conn, "j-2").is_err());

        let cleared = clear_finished_jobs(&conn).unwrap();
        assert_eq!(cleared, 1);
        let remaining = list_jobs(&conn).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "j-2");
        cancel_job(&conn, "j-2").unwrap();
        delete_job(&conn, "j-2").unwrap();
        assert!(list_jobs(&conn).unwrap().is_empty());

        delete_group(&conn, "g-1").unwrap();
        assert!(list_groups(&conn).unwrap().is_empty());
    }

    #[test]
    fn video_retry_is_bounded_and_late_responses_cannot_cross_attempts_or_cancellation() {
        let conn = crate::db::open_in_memory().unwrap();
        let first = create_job(&conn, "job", CreateVideoJobInput {
            group_id: "group".into(),
            group_name: "测试素材组".into(),
            image_paths: vec![],
            provider_id: "platform".into(),
            model: "video".into(),
            prompt: "测试镜头".into(),
            params: serde_json::json!({"autoRetry": true}),
        }).unwrap();
        let (running, _) = update_job_state(&conn, &first, "running", Some("first-id"), None, None, false).unwrap();
        let (second, submit) = update_job_state(&conn, &running, "failed", None, None, Some("失败"), true).unwrap();
        assert!(submit);
        assert_eq!((second.status.as_str(), second.attempts, second.remote_id.as_deref()), ("queued", 2, None));
        let (_, duplicate) = update_job_state(&conn, &running, "failed", None, None, Some("重复回写"), true).unwrap();
        assert!(!duplicate);
        let (running_again, _) = update_job_state(&conn, &second, "running", Some("second-id"), None, None, false).unwrap();
        let (late, _) = update_job_state(&conn, &running, "succeeded", None, Some("old.mp4"), None, false).unwrap();
        assert_eq!((late.status.as_str(), late.result_path, late.remote_id.as_deref()), ("running", None, Some("second-id")));
        let (failed, submit) = update_job_state(&conn, &running_again, "failed", None, None, Some("第二次失败"), true).unwrap();
        assert!(!submit);
        assert_eq!((failed.status.as_str(), failed.attempts), ("failed", 2));
        let third = retry_job(&conn, "job").unwrap();
        assert_eq!((third.status.as_str(), third.attempts, third.remote_id.as_deref()), ("queued", 3, None));
        cancel_job(&conn, "job").unwrap();
        let (late, _) = update_job_state(&conn, &third, "running", Some("third-id"), None, None, false).unwrap();
        assert_eq!((late.status.as_str(), late.remote_id), ("cancelled", None));
    }

    #[test]
    fn missing_and_oversize_inline_references_fail_the_entire_request() {
        let dir = std::env::temp_dir().join(format!("xm_vid_ref_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let small = dir.join("small.png");
        let large = dir.join("large.png");
        std::fs::write(&small, b"small").unwrap();
        std::fs::File::create(&large).unwrap().set_len(MAX_INLINE_IMAGE_BYTES + 1).unwrap();
        let paths = |path: &Path| vec![small.to_string_lossy().into_owned(), path.to_string_lossy().into_owned()];
        assert!(video_image_references(&paths(&dir.join("missing.png")), "", None).unwrap_err().contains("missing.png"));
        assert!(video_image_references(&paths(&large), "", None).unwrap_err().contains("12 MiB"));
        assert_eq!(video_image_references(&paths(&large), "https://images.example", None).unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn scans_subfolders_as_video_groups() {
        let conn = crate::db::open_in_memory().unwrap();
        let temp = std::env::temp_dir().join(format!("xm_vid_scan_{}", uuid::Uuid::new_v4()));
        let sub = temp.join("桌摆相框");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("01.png"), b"fake").unwrap();
        std::fs::write(sub.join("readme.txt"), b"ignore").unwrap();

        let count = scan_directory_groups(&conn, &temp).unwrap();
        assert_eq!(count, 1);
        let groups = list_groups(&conn).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].name, "桌摆相框");
        assert_eq!(groups[0].image_paths.len(), 1);

        // 幂等重扫不重复建组
        assert_eq!(scan_directory_groups(&conn, &temp).unwrap(), 0);
        let _ = std::fs::remove_dir_all(&temp);
    }
}
