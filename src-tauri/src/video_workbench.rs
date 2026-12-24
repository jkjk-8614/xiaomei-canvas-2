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

pub(crate) fn pending_download_ids(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM video_workbench_jobs
         WHERE status = 'running' AND NULLIF(TRIM(remote_id), '') IS NOT NULL
         ORDER BY updated_at, created_at, id",
    )?;
    Ok(stmt.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?)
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

const SEEDANCE_PER_SECOND: &str = "seedance2.5（满血版-按秒）";

fn is_6789_videos_base(base: &str) -> bool {
    reqwest::Url::parse(base.trim()).is_ok_and(|url| {
        url.scheme() == "https"
            && matches!(url.host_str(), Some("6789api.top" | "www.6789api.top"))
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && matches!(url.path().trim_matches('/'), "" | "v1")
    })
}

fn canonical_6789_video_model(model: &str) -> Option<&'static str> {
    let trimmed = model.trim();
    if trimmed == SEEDANCE_PER_SECOND || trimmed == "seedance2.5(满血版-按秒)" {
        return Some(SEEDANCE_PER_SECOND);
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "happywan" => Some("Happywan"),
        "magi2" => Some("Magi2"),
        "minimax-h3" => Some("minimax-h3"),
        "muse-video" => Some("muse-video"),
        _ => None,
    }
}

fn uses_6789_videos(base: &str, model: &str) -> bool {
    is_6789_videos_base(base) && canonical_6789_video_model(model).is_some()
}

pub(crate) fn video_poll_interval(base: &str, model: &str) -> i64 {
    if Channel::from_base(base).is_some() { return 10; }
    let Some(canonical) = is_6789_videos_base(base)
        .then(|| canonical_6789_video_model(model))
        .flatten()
    else {
        return 0;
    };
    match canonical {
        SEEDANCE_PER_SECOND => 20,
        "minimax-h3" | "muse-video" => 5,
        _ => 15,
    }
}

fn minimax_size(ratio: &str, resolution: &str, has_images: bool) -> Result<&'static str, String> {
    let sizes = match ratio {
        "1:1" => ["1024x1024", "1440x1440"],
        "2:3" => ["832x1248", "1184x1760"],
        "3:2" => ["1248x832", "1760x1184"],
        "3:4" => ["896x1184", "1248x1664"],
        "4:3" => ["1184x896", "1664x1248"],
        "9:16" => ["768x1376", "1088x1920"],
        "16:9" => ["1376x768", "1920x1088"],
        "21:9" => ["1568x672", "2208x960"],
        _ => return Err("MiniMax H3 不支持此画幅".into()),
    };
    match resolution {
        "768p" => Ok(sizes[0]),
        "1080p" => Ok(sizes[1]),
        "2k" | "4k" if !has_images => Err("MiniMax H3 生成 2K 或 4K 视频需要参考图".into()),
        "2k" => Ok("2K"),
        "4k" => Ok("4K"),
        _ => Err("MiniMax H3 仅支持 768P、1080P、2K 或 4K".into()),
    }
}

// Validate the whole set before uploading anything. The canvas keeps all media
// in image_paths, while the gateway expects separate ordered lists by type.
fn attach_6789_media(
    body: &mut serde_json::Value,
    model: &str,
    job: &VideoWorkbenchJob,
    image_limit: usize,
    prefix: &str,
    uploader: Option<&crate::media_storage::MediaUploader>,
    check: ImageCheck<'_>,
) -> Result<(), String> {
    let (audio_limit, video_limit) = match model {
        "Happywan" => (10, 0),
        "Magi2" => (5, 5),
        SEEDANCE_PER_SECOND => (10, 10),
        _ => (0, 0),
    };
    let mut images = Vec::new();
    let mut sounds = Vec::new();
    let mut clips = Vec::new();
    for path in &job.image_paths {
        let file = Path::new(path);
        let mime = match file.extension().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            _ => crate::canvas_nodes::video_reference(file).map_err(|e| e.to_string())?.mime,
        };
        if model == SEEDANCE_PER_SECOND && !matches!(mime,
            "image/png" | "image/jpeg" | "image/webp" | "audio/mpeg" | "audio/wav" |
            "audio/mp4" | "video/mp4" | "video/webm" | "video/quicktime")
        {
            return Err(format!("Seedance 2.5 不支持该参考格式：{mime}"));
        }
        if uploader.is_some_and(|u| !u.supports_reference(mime)) {
            return Err("6789 临时图床仅支持图片，请为音视频选择其他图床或自有 HTTPS 地址".into());
        }
        if mime.starts_with("image/") {
            images.push(path.clone());
        } else if mime.starts_with("audio/") {
            sounds.push((file, mime));
        } else {
            clips.push((file, mime));
        }
    }
    if images.len() > image_limit || sounds.len() > audio_limit || clips.len() > video_limit {
        return Err(format!("{model} 最多支持 {image_limit} 张图片、{audio_limit} 段音频、{video_limit} 段视频"));
    }
    if model == "Happywan" && job.image_paths.len() > 50 {
        return Err("Happywan 参考图片和音频合计最多 50 项".into());
    }
    let frame = job.params.get("frameMode").filter(|v| !v.is_null());
    if let Some(mode) = frame {
        if model != "Happywan" || !sounds.is_empty() || !clips.is_empty()
            || !matches!((mode.as_str(), images.len()), (Some("first"), 1) | (Some("both"), 2))
        {
            return Err("6789 Happywan 需要首帧，尾帧可选，不能混用其他参考素材".into());
        }
    }
    if job.image_paths.is_empty() { return Ok(()); }
    let hint = format!("{model} 需要 HTTPS 素材直链，请配置图床或自有 HTTPS 公网地址");
    if uploader.is_none() && !prefix.trim().starts_with("https://") { return Err(hint); }
    let https = |s: &str| reqwest::Url::parse(s).is_ok_and(|url| url.scheme() == "https" && url.host().is_some());
    if !images.is_empty() {
        let links = video_image_references(&images, prefix, uploader)?;
        if !links.iter().all(|link| https(link)) { return Err(hint); }
        for (index, link) in links.iter().enumerate() {
            check(link, index)?;
        }
        if frame.is_some() {
            body["first_frame_image"] = links[0].clone().into();
            if let Some(last) = links.get(1) { body["last_frame_image"] = last.clone().into(); }
            return Ok(());
        }
        match model {
            "muse-video" => body["references"] = links.into_iter().map(|source|
                serde_json::json!({"type":"image","role":"reference","source":source})
            ).collect::<Vec<_>>().into(),
            SEEDANCE_PER_SECOND => body["reference_images"] = links.into(),
            _ => body["images"] = links.into(),
        }
    }
    for (kind, files) in [("audios", sounds), ("videos", clips)] {
        if files.is_empty() { continue; }
        let mut links = Vec::new();
        for (path, mime) in files {
            let link = if let Some(storage) = uploader {
                storage.upload_file(path, mime, false)
            } else {
                let name = path.file_name().and_then(|v| v.to_str()).ok_or("无法识别素材文件名")?;
                crate::media_storage::public_image_url(prefix.trim().trim_end_matches('/'), name)
            }.map_err(|e| e.to_string())?;
            if !https(&link) { return Err(hint); }
            links.push(link);
        }
        let key = if model == SEEDANCE_PER_SECOND { format!("reference_{kind}") } else { kind.into() };
        body[key] = links.into();
    }
    Ok(())
}

fn video_6789_request(
    client: &reqwest::blocking::Client,
    base: &str,
    key: &str,
    job: &VideoWorkbenchJob,
    prefix: &str,
    uploader: Option<&crate::media_storage::MediaUploader>,
    check: ImageCheck<'_>,
) -> Result<reqwest::blocking::RequestBuilder, String> {
    let seconds = job.params["duration"].as_u64().unwrap_or(10);
    let ratio = job.params["ratio"].as_str().unwrap_or("9:16");
    let raw_model = job.model.as_str();
    let model = canonical_6789_video_model(raw_model)
        .ok_or_else(|| format!("未知的 6789 视频型号：{raw_model}"))?;
    let (min, max, limit, prompt_limit) = match model {
        "Happywan" => (2, 45, 50, None),
        "Magi2" => (4, 15, 10, Some(20_000)),
        "minimax-h3" => (5, 15, 9, None),
        "muse-video" => (1, 10, 8, Some(15_000)),
        SEEDANCE_PER_SECOND => (5, 30, 30, None),
        _ => return Err(format!("未知的 6789 视频型号：{raw_model}")),
    };
    let valid_ratio = match model {
        "muse-video" => matches!(ratio, "16:9" | "9:16"),
        SEEDANCE_PER_SECOND => matches!(ratio, "16:9" | "9:16" | "1:1"),
        "minimax-h3" => true, // minimax_size validates the pixel mapping.
        _ => matches!(ratio, "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "21:9"),
    };
    if !(min..=max).contains(&seconds) || !valid_ratio {
        return Err(format!("{model} 需要 {min}–{max} 秒的时长和有效画幅，请调整后重试"));
    }
    if job.prompt.trim().is_empty() {
        return Err("请输入视频提示词".into());
    }
    if let Some(cap) = prompt_limit && job.prompt.chars().count() > cap {
        return Err(format!("{model} 提示词最多支持 {cap} 个字符"));
    }
    let mut body = serde_json::json!({
        "model": model, "prompt": job.prompt, "seconds": seconds,
    });
    let resolution = job.params["resolution"].as_str()
        .unwrap_or(if model == "minimax-h3" { "768p" } else { "720p" }).to_ascii_lowercase();
    if model == "minimax-h3" {
        let size = minimax_size(ratio, &resolution, !job.image_paths.is_empty())?;
        body["size"] = size.into();
        body["workflow_id"] = if job.image_paths.is_empty() { "text-to-video" }
            else if matches!(size, "2K" | "4K") { "cf-multi-reference" }
            else { "multi-reference" }.into();
    } else {
        body["aspect_ratio"] = ratio.into();
        if model == "muse-video" {
            body["resolution"] = "720p".into();
            body["n"] = 1.into();
        } else if model != "Magi2" {
            if !matches!(resolution.as_str(), "480p" | "720p" | "1080p") {
                return Err(format!("{model} 仅支持 480p、720p 或 1080p"));
            }
            body["resolution"] = resolution.into();
        }
    }
    attach_6789_media(&mut body, model, job, limit, prefix, uploader, check)?;
    Ok(client.post(format!("{}/videos", crate::image_client::api_prefix(base)))
        .bearer_auth(key)
        .header("Idempotency-Key", format!("{}-{}", job.id, job.attempts))
        .json(&body))
}

/// 通过标准 OpenAI 兼容视频中转接口提交任务（参考公开 `/v1/videos/generations` 协议）。
pub fn submit_remote_video_job(
    base_url: &str,
    api_key: &str,
    job: &VideoWorkbenchJob,
    public_base_url: &str,
    output_dir: &Path,
    uploader: Option<&crate::media_storage::MediaUploader>,
    record_frames: impl FnOnce(&serde_json::Value) -> Result<(), String>,
) -> Result<(Option<String>, Option<String>), SubmitError> {
    if let Some(channel) = Channel::from_base(base_url) {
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
        if frames {
            record_frames(&serde_json::json!({
                "attempt": job.attempts, "frames": verified.into_inner(), "checkedAt": crate::db::now()
            }))?;
        }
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

fn valid_video_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}

fn poll_video_content(
    base: &str,
    key: &str,
    id: &str,
    dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<(String, Option<String>, Option<String>), String> {
    if !valid_video_id(id) {
        return Err("视频任务编号无效".into());
    }
    let client = video_client()?;
    let endpoint = format!("{}/videos/{id}", crate::image_client::api_prefix(base));
    let value = client
        .get(&endpoint)
        .bearer_auth(key)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json::<serde_json::Value>())
        .map_err(|e| format!("查询视频进度失败：{}", e.without_url()))?;
    match remote_video_status(&value).as_str() {
        "completed" | "succeeded" | "success" if value["video_available"] == false || value["data"]["video_available"] == false => Ok(("running".into(), None, None)),
        "completed" | "succeeded" | "success" => {
            let content_url = format!("{endpoint}/content");
            let resp = client
                .get(&content_url)
                .bearer_auth(key)
                .send()
                .map_err(|e| format!("下载视频失败：{}", e.without_url()))?;
            let resp = if resp.status().is_redirection() {
                let location = resp
                    .headers()
                    .get(reqwest::header::LOCATION)
                    .and_then(|h| h.to_str().ok())
                    .ok_or_else(|| "成片重定向缺少下载地址，稍后继续查询".to_string())?;
                let base_parsed = reqwest::Url::parse(&content_url)
                    .map_err(|_| "视频下载地址格式无效".to_string())?;
                let resolved = base_parsed
                    .join(location)
                    .map_err(|_| "成片重定向地址无效".to_string())?;
                let allowed_scheme = resolved.scheme() == "https"
                    || (resolved.scheme() == "http"
                        && matches!(resolved.host_str(), Some("127.0.0.1" | "localhost")));
                if !allowed_scheme {
                    return Err("成片重定向地址不安全，已阻止下载".into());
                }
                // Follow redirects without forwarding the Bearer API key.
                video_download_client()?
                    .get(resolved)
                    .send()
                    .map_err(|e| format!("下载视频失败：{}", e.without_url()))?
            } else {
                resp
            };
            if resp.status().as_u16() != 200
                || resp.content_length() == Some(0)
                || resp
                    .headers()
                    .get("content-type")
                    .and_then(|h| h.to_str().ok())
                    .is_some_and(|t| t.contains("json") || t.starts_with("text/") || t.contains("xml") || t.starts_with("image/"))
            {
                return Err(format!("成片暂不可用（HTTP {}），稍后继续查询", resp.status()));
            }
            Ok((
                "succeeded".into(),
                Some(save_video_response(resp, dir, job)?),
                None,
            ))
        }
        "failed" | "error" | "expired" => Ok(("failed".into(), None, Some(remote_video_error(&value)))),
        "cancelled" | "canceled" => Ok(("cancelled".into(), None, None)),
        _ => Ok(("running".into(), None, None)),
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
    if Channel::from_base(base_url).is_some() || uses_6789_videos(base_url, &job.model) {
        return poll_video_content(base_url, api_key, remote_id, output_dir, job);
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
            let download_client = video_download_client()?;
            let saved = download_video_file(&download_client, &url, output_dir, job)?;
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
        .or_else(|| parsed.get("task_status"))
        .or_else(|| {
            parsed.get("data").and_then(|d| {
                d.get("status")
                    .or_else(|| d.get("state"))
                    .or_else(|| d.get("task_status"))
            })
        })
        .and_then(|v| v.as_str())
        .unwrap_or("running")
        .to_ascii_lowercase()
}

fn remote_video_error(parsed: &serde_json::Value) -> String {
    parsed.get("error").or_else(|| parsed.get("data").and_then(|data| data.get("error")))
        .and_then(|v| v.as_str().or_else(|| v.get("message").and_then(|m| m.as_str()))
            .or_else(|| v.get("code").and_then(|c| c.as_str())))
        .or_else(|| ["/fail_reason", "/data/fail_reason", "/message", "/data/message"]
            .into_iter().find_map(|key| parsed.pointer(key)?.as_str()))
        .unwrap_or("上游视频生成失败")
        .to_string()
}

fn extract_video_url(value: &serde_json::Value) -> Option<String> {
    let candidates = [
        value.get("video_url"),
        value.get("url"),
        value.get("video").and_then(|v| v.get("url")),
        value.get("output").and_then(|v| v.as_str().map(|_| v).or_else(|| v.get(0))),
        value.get("outputs").and_then(|v| v.get(0)),
        value.get("content").and_then(|c| c.get("video_url").or_else(|| c.get("url"))),
        value.get("result").and_then(|r| r.get("video_url").or_else(|| r.get("url"))),
        value.get("data").and_then(|d| {
            d.get("video_url")
                .or_else(|| d.get("url"))
                .or_else(|| d.get("video").and_then(|v| v.get("url")))
                .or_else(|| d.get("output").and_then(|o| o.as_str().map(|_| o).or_else(|| o.get(0))))
                .or_else(|| d.get("outputs").and_then(|o| o.get(0)))
        }),
        value
            .get("data")
            .and_then(|d| d.get(0))
            .and_then(|d| d.get("video_url").or_else(|| d.get("url"))),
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

pub(crate) fn validate_video_response(resp: &reqwest::blocking::Response) -> Result<(), String> {
    let mime = resp.headers().get("content-type").and_then(|v| v.to_str().ok())
        .unwrap_or_default().to_ascii_lowercase();
    if !resp.status().is_success() || resp.content_length() == Some(0)
        || mime.starts_with("text/") || mime.contains("json") || mime.contains("xml") || mime.starts_with("image/")
    {
        return Err("下载结果为空或不是视频，请重新查询原任务".into());
    }
    Ok(())
}

fn save_video_response(
    mut resp: reqwest::blocking::Response,
    output_dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<String, String> {
    validate_video_response(&resp)?;
    std::fs::create_dir_all(output_dir).map_err(|e| format!("创建视频输出目录失败：{e}"))?;
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let extension = if content_type.starts_with("video/webm") {
        "webm"
    } else {
        "mp4"
    };
    let path = output_dir.join(format!("video_{}_{}.{extension}", job.id, job.attempts));
    let mut file = std::fs::File::create(&path).map_err(|e| format!("写入成片失败：{e}"))?;
    let copied = resp.copy_to(&mut file);
    drop(file);
    if !matches!(copied, Ok(1..)) {
        let err = copied.err().map(|e| e.without_url().to_string()).unwrap_or_else(|| "视频文件为空".into());
        let _ = std::fs::remove_file(&path);
        return Err(format!("保存成片失败：{err}"));
    }
    if !content_type.starts_with("video/") {
        let mut head = [0u8; 64];
        if let Ok(mut check) = std::fs::File::open(&path)
            && let Ok(n) = check.read(&mut head)
        {
            let trimmed = String::from_utf8_lossy(&head[..n]).trim_start().to_ascii_lowercase();
            if trimmed.starts_with("<!doctype")
                || trimmed.starts_with("<html")
                || trimmed.starts_with("<?xml")
                || trimmed.starts_with("{\"error")
                || trimmed.starts_with("{\"code\"")
                || trimmed.starts_with("{\"message\"")
            {
                let _ = std::fs::remove_file(&path);
                return Err("下载结果不是有效视频，请重新查询原任务".into());
            }
        }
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
    fn happywan_rejects_a_missing_last_frame_before_submission() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (name, status, bytes) in [
                ("first.png", 206, &b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"[..]),
                ("last.png", 404, b"missing"),
                ("login.png", 200, b"<html>login</html>"),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, _) = crate::image_client::tests::read_http_request(&mut stream);
                assert!(headers.starts_with(&format!("GET /{name} HTTP/")));
                assert!(!headers.to_lowercase().contains("authorization:"));
                assert!(headers.to_lowercase().contains("range: bytes=0-31"));
                write!(stream, "HTTP/1.1 {status} Status\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len()).unwrap();
                stream.write_all(bytes).unwrap();
            }
        });
        let conn = crate::db::open_in_memory().unwrap();
        let job = create_job(&conn, "video-preflight", CreateVideoJobInput {
            group_id: String::new(), group_name: "画布".into(),
            image_paths: vec!["first.png".into(), "last.png".into()],
            provider_id: "preset-6789api".into(), model: "Happywan".into(),
            prompt: "test".into(), params: serde_json::json!({"frameMode":"both","duration":10}),
        }).unwrap();
        let client = video_client().unwrap();
        let error = video_6789_request(
            &client, "https://www.6789api.top", "test", &job, "https://cdn.test", None,
            &|url, index| check_video_image(&client, &url.replace("https://cdn.test", &origin), index),
        ).unwrap_err();
        assert!(error.contains("第 2 张") && error.contains("HTTP 404"), "{error}");
        assert!(!SubmitError::from(error).retryable);
        let html = check_video_image(&client, &format!("{origin}/login.png"), 0).unwrap_err();
        assert!(html.contains("未返回图片"));
        server.join().unwrap();
    }

    #[test]
    fn video_content_waits_for_availability_and_downloads_the_original_task() {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (suffix, mime, body) in [
                ("", "application/json", r#"{"status":"completed","video_available":false}"#),
                ("", "application/json", r#"{"data":{"status":"succeeded"}}"#),
                ("/content", "video/webm", "test-content"),
                ("", "application/json", r#"{"status":"expired","fail_reason":"expired task"}"#),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let headers: Vec<_> = BufReader::new(&stream).lines().map(Result::unwrap)
                    .take_while(|line| !line.is_empty()).collect();
                assert_eq!(headers[0], format!("GET /v1/videos/task_1{suffix} HTTP/1.1"));
                assert!(headers.iter().any(|h| h.eq_ignore_ascii_case("authorization: Bearer test")));
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let conn = crate::db::open_in_memory().unwrap();
        let job = create_job(&conn, "video-poll", CreateVideoJobInput {
            group_id: String::new(), group_name: "画布".into(), image_paths: vec![],
            provider_id: "preset-6789api".into(), model: "muse-video".into(),
            prompt: "test".into(), params: serde_json::json!({}),
        }).unwrap();
        let dir = std::env::temp_dir().join(format!("xm_vid_poll_{}", uuid::Uuid::new_v4()));
        let poll = || poll_video_content(&base, "test", "task_1", &dir, &job).unwrap();
        assert_eq!(poll(), ("running".into(), None, None));
        let (status, path, _) = poll();
        assert_eq!(status, "succeeded");
        let path = path.unwrap();
        assert!(path.ends_with(".webm"));
        assert_eq!(std::fs::read(&path).unwrap(), b"test-content");
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(&dir).unwrap();
        assert_eq!(poll(), ("failed".into(), None, Some("expired task".into())));
        server.join().unwrap();
    }

    #[test]
    fn video_content_follows_redirect_without_auth_and_rejects_html_body() {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let base = format!("http://{addr}");
        let server = std::thread::spawn(move || {
            // 1. Poll status -> completed
            let (mut s, _) = listener.accept().unwrap();
            let _h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
            let b = r#"{"status":"completed"}"#;
            write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", b.len()).unwrap();
            // 2. /content -> 302 redirect to /cdn/video.mp4
            let (mut s, _) = listener.accept().unwrap();
            let h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
            assert!(h[0].starts_with("GET /v1/videos/task_redir/content "));
            assert!(h.iter().any(|l| l.eq_ignore_ascii_case("authorization: Bearer secret-token")));
            write!(s, "HTTP/1.1 302 Found\r\nLocation: http://{addr}/cdn/video.mp4\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            // 3. /cdn/video.mp4 -> MUST NOT have Authorization header
            let (mut s, _) = listener.accept().unwrap();
            let h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
            assert!(h[0].starts_with("GET /cdn/video.mp4 "));
            assert!(!h.iter().any(|l| l.to_ascii_lowercase().starts_with("authorization:")));
            let mp4 = b"\x00\x00\x00\x18ftypmp42";
            write!(s, "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", mp4.len()).unwrap();
            s.write_all(mp4).unwrap();
            // 4. Poll status -> completed, /content returns application/octet-stream with HTML error body
            let (mut s, _) = listener.accept().unwrap();
            let _h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
            write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", b.len()).unwrap();
            let (mut s, _) = listener.accept().unwrap();
            let _h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
            let html = "<!DOCTYPE html><html><body>502 Bad Gateway</body></html>";
            write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len()).unwrap();
        });
        let conn = crate::db::open_in_memory().unwrap();
        let job = create_job(&conn, "video-redir", CreateVideoJobInput {
            group_id: String::new(), group_name: "画布".into(), image_paths: vec![],
            provider_id: "preset-6789api".into(), model: "Happywan".into(),
            prompt: "test".into(), params: serde_json::json!({}),
        }).unwrap();
        let dir = std::env::temp_dir().join(format!("xm_vid_redir_{}", uuid::Uuid::new_v4()));
        let (status, path, _) = poll_video_content(&base, "secret-token", "task_redir", &dir, &job).unwrap();
        assert_eq!(status, "succeeded");
        let saved = path.unwrap();
        assert_eq!(std::fs::read(&saved).unwrap(), b"\x00\x00\x00\x18ftypmp42");
        let err = poll_video_content(&base, "secret-token", "task_redir", &dir, &job).unwrap_err();
        assert!(err.contains("不是有效视频"));
        assert!(!Path::new(&saved).exists());
        let _ = std::fs::remove_dir_all(&dir);
        server.join().unwrap();

        assert_eq!(
            extract_video_url(&serde_json::json!({"data":{"video":{"url":"https://cdn.test/a.mp4"}}})).as_deref(),
            Some("https://cdn.test/a.mp4")
        );
        assert_eq!(
            extract_video_url(&serde_json::json!({"content":{"video_url":"https://cdn.test/b.mp4"}})).as_deref(),
            Some("https://cdn.test/b.mp4")
        );
        assert_eq!(
            remote_video_status(&serde_json::json!({"data":{"task_status":"SUCCEEDED"}})),
            "succeeded"
        );
    }

    #[test]
    fn video_6789_model_payloads() {
        let base = "https://www.6789api.top";
        let client = reqwest::blocking::Client::new();
        let conn = crate::db::open_in_memory().unwrap();
        let mut job = create_job(&conn, "video-6789", CreateVideoJobInput {
            group_id: String::new(), group_name: "画布".into(),
            image_paths: vec!["one.png".into()], provider_id: "preset-6789api".into(),
            model: "minimax-h3".into(), prompt: "test".into(),
            params: serde_json::json!({"duration":8,"ratio":"3:4","resolution":"1080P"}),
        }).unwrap();
        let payload = |job: &VideoWorkbenchJob| -> Result<serde_json::Value, String> {
            assert!(uses_6789_videos(base, &job.model));
            assert!(!uses_6789_videos("https://example.org", &job.model));
            let request = video_6789_request(&client, base, "test", job, "https://cdn.test", None, &|_, _| Ok(()))?
                .build().unwrap();
            assert_eq!(request.url().as_str(), "https://www.6789api.top/v1/videos");
            Ok(serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap())
        };
        assert_eq!(payload(&job).unwrap(), serde_json::json!({
            "model":"minimax-h3","seconds":8,"size":"1248x1664","workflow_id":"multi-reference",
            "images":["https://cdn.test/one.png"],"prompt":"test"
        }));
        job.params["resolution"] = "4K".into();
        assert_eq!(payload(&job).unwrap()["workflow_id"], "cf-multi-reference");
        job.image_paths.clear();
        assert!(payload(&job).is_err());
        job.params["resolution"] = "768P".into();
        assert_eq!(payload(&job).unwrap()["workflow_id"], "text-to-video");
        job.image_paths.push("one.png".into());
        job.model = "muse-video".into();
        assert!(payload(&job).is_err());
        job.params["ratio"] = "16:9".into();
        job.params["resolution"] = "720P".into();
        assert_eq!(payload(&job).unwrap(), serde_json::json!({
            "model":"muse-video","seconds":8,"aspect_ratio":"16:9","resolution":"720p","n":1,
            "references":[{"type":"image","role":"reference","source":"https://cdn.test/one.png"}],"prompt":"test"
        }));
        job.model = SEEDANCE_PER_SECOND.into();
        assert_eq!(payload(&job).unwrap(), serde_json::json!({
            "model":SEEDANCE_PER_SECOND,"seconds":8,"aspect_ratio":"16:9","resolution":"720p",
            "reference_images":["https://cdn.test/one.png"],"prompt":"test"
        }));
        let mut media = job.clone();
        media.image_paths.extend(["a.wav".into(), "b.mov".into(), "c.mp3".into()]);
        let mixed = payload(&media).unwrap();
        assert_eq!(mixed["reference_audios"], serde_json::json!(["https://cdn.test/a.wav","https://cdn.test/c.mp3"]));
        assert_eq!(mixed["reference_videos"][0], "https://cdn.test/b.mov");
        media.model = "Magi2".into();
        let magi = payload(&media).unwrap();
        assert_eq!(magi["images"][0], "https://cdn.test/one.png");
        assert_eq!(magi["videos"], mixed["reference_videos"]);
        assert_eq!(magi["audios"], mixed["reference_audios"]);
        media.image_paths = vec!["clip.mp4".into(); 6];
        assert!(payload(&media).is_err());
        media.model = "happywan".into();
        assert!(payload(&media).is_err());
        media.image_paths = vec!["a.png".into(), "b.mp3".into()];
        let happy = payload(&media).unwrap();
        assert_eq!(happy["model"], "Happywan");
        assert_eq!(happy["audios"][0], "https://cdn.test/b.mp3");
        assert!(happy.get("first_frame_image").is_none());
        media.params["frameMode"] = "both".into();
        assert!(payload(&media).is_err());
        media.image_paths[1] = "end.jpg".into();
        let frames = payload(&media).unwrap();
        assert_eq!(frames["first_frame_image"], "https://cdn.test/a.png");
        assert_eq!(frames["last_frame_image"], "https://cdn.test/end.jpg");
        assert!(frames.get("images").is_none() && frames.get("audios").is_none());
        media.image_paths.pop();
        assert!(payload(&media).is_err());
        media.params["frameMode"] = "last".into();
        assert!(payload(&media).is_err());
        media.params["frameMode"] = "first".into();
        let first = payload(&media).unwrap();
        assert_eq!(first["first_frame_image"], frames["first_frame_image"]);
        assert!(first.get("last_frame_image").is_none());
        media.params["frameMode"] = serde_json::Value::Null;
        media.image_paths = vec!["x.wav".into(); 11];
        assert!(payload(&media).is_err());
        media.image_paths = vec!["a.jpg".into(); 50];
        media.image_paths.push("x.wav".into());
        assert!(payload(&media).is_err());
        job.params["duration"] = 31.into();
        assert!(payload(&job).is_err());
        assert_eq!(video_poll_interval(base, &job.model), 20);
        assert!(!uses_6789_videos(base, "seedance2.5（满血版）"));
        assert!(uses_6789_videos("https://6789api.top", "Happywan"));
        assert!(uses_6789_videos("https://6789api.top/v1/", "happywan"));
        assert!(uses_6789_videos("https://6789api.top/v1", "magi2"));
        assert!(uses_6789_videos("https://www.6789api.top/v1", "MiniMax-H3"));
        assert!(!uses_6789_videos("http://6789api.top/v1", "Happywan"));
        assert!(!uses_6789_videos("https://6789api.top/other", "Happywan"));
    }

    #[test]
    fn magi2_uses_public_images_seconds_and_a_distinct_request_per_attempt() {
        let base = "https://www.6789api.top/v1/";
        assert!(uses_6789_videos(base, "Magi2"));
        assert!(uses_6789_videos("https://www.6789api.top", "Magi2"));
        assert!(!uses_6789_videos("https://example.org", "Magi2"));
        assert!(!uses_6789_videos(base, "other"));
        let conn = crate::db::open_in_memory().unwrap();
        let mut job = create_job(&conn, "video-1", CreateVideoJobInput {
            group_id: String::new(), group_name: "画布".into(),
            image_paths: vec!["one.png".into()], provider_id: "preset-6789api".into(),
            model: "Magi2".into(), prompt: "test".into(),
            params: serde_json::json!({"duration":15,"ratio":"3:4","resolution":"720P"}),
        }).unwrap();
        let client = reqwest::blocking::Client::new();
        let request = |job: &VideoWorkbenchJob, prefix: &str| video_6789_request(&client, base, "test", job, prefix, None, &|_, _| Ok(()));
        assert!(request(&job, "").is_err());
        assert!(request(&job, "http://cdn.test").is_err());
        let req = request(&job, "https://cdn.test").unwrap().build().unwrap();
        assert_eq!(req.url().as_str(), "https://www.6789api.top/v1/videos");
        let body: serde_json::Value = serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(body, serde_json::json!({"model":"Magi2","seconds":15,"aspect_ratio":"3:4",
            "prompt":"test","images":["https://cdn.test/one.png"]}));
        assert!(uses_6789_videos(base, "Happywan"));
        assert!(!uses_6789_videos("https://example.org", "Happywan"));
        let mut happy = job.clone();
        happy.model = "Happywan".into();
        let req_happy = request(&happy, "https://cdn.test").unwrap().build().unwrap();
        assert_eq!(req_happy.url(), req.url());
        let payload: serde_json::Value = serde_json::from_slice(req_happy.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(payload, serde_json::json!({"model":"Happywan","seconds":15,"aspect_ratio":"3:4",
            "resolution":"720p","prompt":"test","images":["https://cdn.test/one.png"]}));
        happy.params["duration"] = 46.into();
        assert!(request(&happy, "https://cdn.test").is_err());
        happy.params["duration"] = 45.into();
        assert!(request(&happy, "https://cdn.test").is_ok());
        happy.params["resolution"] = "4K".into();
        assert!(request(&happy, "https://cdn.test").is_err());
        job.image_paths.clear();
        job.attempts += 1;
        let text = request(&job, "").unwrap().build().unwrap();
        assert_ne!(req.headers()["idempotency-key"], text.headers()["idempotency-key"]);
        assert!(!std::str::from_utf8(text.body().unwrap().as_bytes().unwrap()).unwrap().contains("images"));
        job.params["duration"] = 3.into();
        assert!(request(&job, "").is_err());
    }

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
        assert!(
            video_image_references(&[dir.join("clip.mp4").to_string_lossy().into_owned()], "", None)
                .unwrap_err()
                .contains("仅支持图片参考素材")
        );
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
