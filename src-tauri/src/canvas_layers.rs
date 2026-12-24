#[path = "canvas_layer_studio.rs"]
pub mod studio;
use std::{
    fs,
    io::{BufReader, Cursor},
    path::{Path, PathBuf},
    sync::mpsc,
};

use image::{imageops, DynamicImage, RgbaImage};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{
    canvas_background::remove_background,
    canvas_layer_psd::{compose, png_bytes, write_layered_psd},
    canvas_nodes::{read_canvas_edit_image, worker},
    chat_client::{ChatImages, ChatRequest},
    commands::{lock, request_chat, AppState},
    db::now,
    error::{AppError, AppResult},
    image_client::{self, CanvasImageRequest},
    providers::{self, Transport},
};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelChoice {
    provider_id: String,
    model: String,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
enum Resolution {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "1K")]
    OneK,
    #[serde(rename = "2K")]
    TwoK,
    #[serde(rename = "4K")]
    FourK,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerJobSettings {
    #[serde(default)]
    material_id: bool, // Standalone records created before the checkbox was introduced.
    #[serde(default)]
    include_material_id: bool,
    #[serde(default)]
    material_notes: String,
    #[serde(default)]
    preserve: bool,
    analysis: Option<ModelChoice>,
    image: ModelChoice,
    layer_count: Option<u8>,
    #[serde(default)]
    stream_layers: bool,
    resolution: Resolution,
    concurrency: u8,
    max_retries: u8,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerSource {
    canvas_id: String,
    source_node_id: String,
    source_path: String,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum JobStatus {
    Analyzing,
    Generating,
    Complete,
    Partial,
    Failed,
    Interrupted,
}

impl JobStatus {
    fn active(self) -> bool {
        matches!(self, Self::Analyzing | Self::Generating)
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LayerOutput {
    #[serde(default)]
    uid: Option<String>,
    #[serde(default)]
    hidden: bool,
    name: String,
    description: String,
    background: bool,
    path: Option<String>,
    warning: Option<String>,
    attempts: u8,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerJob {
    #[serde(default)]
    draft: Option<Vec<studio::Plane>>,
    #[serde(default)]
    revision: u64,
    #[serde(default)]
    background_plate: Option<String>,
    id: String,
    settings: LayerJobSettings,
    status: JobStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    started_at: Option<i64>,
    updated_at: i64,
    size: Option<[u32; 2]>,
    composite_path: Option<String>,
    error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    retry_layer: Option<usize>,
    layers: Vec<LayerOutput>,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Invalid(message.into())
}

fn encode(job: &LayerJob) -> AppResult<String> {
    serde_json::to_string(job).map_err(|error| AppError::State(error.to_string()))
}

fn decode(value: &str) -> AppResult<LayerJob> {
    let mut job: LayerJob =
        serde_json::from_str(value).map_err(|error| AppError::State(error.to_string()))?;
    for (index, layer) in job.layers.iter_mut().enumerate() {
        layer.uid.get_or_insert_with(|| index.to_string());
    }
    Ok(job)
}

fn validate_id(value: &str) -> AppResult<()> {
    match uuid::Uuid::parse_str(value) {
        Ok(id) if id.to_string() == value => Ok(()),
        _ => Err(invalid("无效的分层请求编号")),
    }
}

fn read_job(conn: &Connection, source: &LayerSource, id: &str) -> AppResult<Option<LayerJob>> {
    let snapshot: Option<String> = conn.query_row(
        "SELECT snapshot FROM canvas_layer_jobs WHERE id=?1 AND canvas_id=?2 AND source_node_id=?3 AND source_path=?4",
        params![id, source.canvas_id, source.source_node_id, source.source_path], |row| row.get(0),
    ).optional()?;
    snapshot.map(|value| decode(&value)).transpose()
}

fn update(conn: &Connection, job: &mut LayerJob) -> AppResult<()> {
    job.updated_at = now();
    if conn.execute(
        "UPDATE canvas_layer_jobs SET snapshot=?1, active=?2, updated_at=?3 WHERE id=?4 AND coalesce(json_extract(snapshot,'$.revision'),0)<=?5",
        params![encode(job)?, job.status.active(), job.updated_at, job.id,job.revision],
    )? == 0
    {
        return Err(AppError::NotFound("分层记录".into()));
    }
    Ok(())
}

pub(crate) fn recover(conn: &Connection) -> AppResult<()> {
    let mut statement = conn.prepare("SELECT snapshot FROM canvas_layer_jobs WHERE active=1")?;
    let snapshots = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for snapshot in snapshots {
        let mut job = decode(&snapshot)?;
        job.status = JobStatus::Interrupted;
        job.retry_layer = None;
        job.error = Some("上次分层在应用关闭时中断，已完成的图层仍可恢复。".into());
        update(conn, &mut job)?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_canvas_layer_jobs(
    state: State<'_, AppState>,
    source: LayerSource,
) -> AppResult<Vec<LayerJob>> {
    let conn = lock(&state)?;
    let mut statement = conn.prepare(
        "SELECT snapshot FROM canvas_layer_jobs WHERE canvas_id=?1 AND source_node_id=?2 AND source_path=?3
         ORDER BY active DESC, updated_at DESC, rowid DESC",
    )?;
    let rows = statement.query_map(
        params![source.canvas_id, source.source_node_id, source.source_path],
        |row| row.get::<_, String>(0),
    )?;
    rows.map(|row| decode(&row?)).collect()
}

fn active_source(conn: &Connection, source: &LayerSource) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM canvas_layer_jobs WHERE canvas_id=?1 AND source_node_id=?2 AND source_path=?3 AND active=1)",
        params![source.canvas_id, source.source_node_id, source.source_path], |row| row.get(0),
    )?)
}

fn check_settings(conn: &Connection, settings: &LayerJobSettings) -> AppResult<()> {
    if settings
        .layer_count
        .is_some_and(|value| !(2..=12).contains(&value))
        || !(1..=3).contains(&settings.concurrency)
        || settings.max_retries > 2
    {
        return Err(invalid("图层数量、同时处理数或纠错次数超出范围"));
    }
    if settings.image.model.trim().is_empty() {
        return Err(invalid("请选择生图模型"));
    }
    if settings.material_id {
        return Err(invalid("请选择分层模式并勾选「同时生成材质 ID」"));
    }
    if settings.include_material_id && settings.material_notes.chars().count() > 500 {
        return Err(invalid("材质分区要求最多 500 字"));
    }
    if let Some(analysis) = &settings.analysis {
        if analysis.model.trim().is_empty() {
            return Err(invalid("高级分层需要选择分析模型"));
        }
        providers::get(conn, &analysis.provider_id)?;
    } else if !image_client::is_nano_banana_3(&settings.image.model)
        || settings.layer_count.is_some_and(|n| !(3..=6).contains(&n))
    {
        return Err(invalid("原生分层需要 Nano Banana 3，支持 3–6 层"));
    }
    let provider = providers::get(conn, &settings.image.provider_id)?;
    if provider.transport != Transport::Http {
        return Err(invalid("请选择支持图片编辑的 API 生图平台"));
    }
    if providers::read_active_key(conn, &provider.id)?.is_none() {
        return Err(invalid("请先为分层生图平台配置密钥"));
    }
    Ok(())
}

#[tauri::command]
pub async fn start_canvas_layer_job(
    state: State<'_, AppState>,
    source: LayerSource,
    request_id: String,
    settings: LayerJobSettings,
) -> AppResult<LayerJob> {
    let state = state.inner().clone();
    worker(move || {
        validate_id(&request_id)?;
        let job = {
            let conn = lock(&state)?;
            if let Some(existing) = read_job(&conn, &source, &request_id)? {
                return Ok(existing);
            }
            if active_source(&conn, &source)? {
                return Err(invalid("此图片已有分层任务正在处理"));
            }
            check_settings(&conn, &settings)?;
            if !Path::new(&source.source_path).is_file() {
                return Err(invalid("找不到待分层的原图"));
            }
            let started_at = now();
            let job = LayerJob {
                draft: None,
                revision: 0,
                background_plate: None,
                id: request_id,
                status: if settings.analysis.is_some() { JobStatus::Analyzing } else { JobStatus::Generating },
                settings,
                started_at: Some(started_at),
                updated_at: started_at,
                size: None,
                composite_path: None,
                error: None,
                retry_layer: None,
                layers: Vec::new(),
            };
            conn.execute(
                "INSERT INTO canvas_layer_jobs VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)",
                params![
                    job.id,
                    source.canvas_id,
                    source.source_node_id,
                    source.source_path,
                    job.updated_at,
                    encode(&job)?
                ],
            )?;
            job
        };
        launch(state, source, job.clone(), None);
        Ok(job)
    })
    .await
}

#[tauri::command]
pub fn cancel_canvas_layer_job(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
) -> AppResult<LayerJob> {
    let conn = lock(&state)?;
    let mut job = read_job(&conn, &source, &job_id)?.ok_or_else(|| invalid("找不到分层记录"))?;
    if job.status.active() {
        // Bump the revision so an in-flight provider response cannot overwrite a cancellation.
        job.revision += 1;
        job.retry_layer = None;
        job.status = JobStatus::Interrupted;
        job.error = Some("分层已取消，已发出的模型请求可能仍会计费。".into());
        update(&conn, &mut job)?;
    }
    Ok(job)
}

fn running(state: &AppState, id: &str, revision: u64) -> bool {
    lock(state).is_ok_and(|conn|conn.query_row("SELECT active AND coalesce(json_extract(snapshot,'$.revision'),0)=?2 FROM canvas_layer_jobs WHERE id=?1",params![id,revision],|row|row.get::<_,bool>(0)).unwrap_or(false))
}

#[tauri::command]
pub async fn retry_canvas_layer(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
    index: usize,
) -> AppResult<LayerJob> {
    let state = state.inner().clone();
    worker(move || {
        let job = {
            let conn = lock(&state)?;
            let mut job = read_job(&conn, &source, &job_id)?
                .ok_or_else(|| AppError::NotFound("分层记录".into()))?;
            if job.status.active() {
                return Ok(job);
            }
            if active_source(&conn, &source)? {
                return Err(invalid("此图片已有分层任务正在处理"));
            }
            if job.draft.is_some() {
                return Err(invalid("已有编辑草稿，请在工作台内修改或新建分层"));
            }
            if job.settings.material_id || job.layers.get(index).is_some_and(|l| l.hidden) {
                return Err(invalid("请在分层设置中重新生成材质 ID"));
            }
            if job.settings.analysis.is_none() {
                return Err(invalid("原生分层一次返回全部图层，请重新分层"));
            }
            if index >= job.layers.len() {
                return Err(invalid("找不到要重试的图层"));
            }
            check_settings(&conn, &job.settings)?;
            job.status = JobStatus::Generating;
            job.started_at = Some(now());
            job.retry_layer = Some(index);
            job.error = None;
            update(&conn, &mut job)?;
            job
        };
        launch(state, source, job.clone(), Some(index));
        Ok(job)
    })
    .await
}

fn launch(state: AppState, source: LayerSource, mut job: LayerJob, retry: Option<usize>) {
    let _task = tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = run_job(&state, &source, &mut job, retry) {
            if !running(&state, &job.id, job.revision) {
                return;
            }
            job.error = Some(error.to_string());
            job.retry_layer = None;
            job.status = if job.layers.iter().any(|layer| layer.path.is_some()) {
                JobStatus::Partial
            } else {
                JobStatus::Failed
            };
            if let Err(error) = lock(&state).and_then(|conn| update(&conn, &mut job)) {
                log::error!("无法记录分层结果：{error}");
            }
        }
    });
}

fn directory(state: &AppState, id: &str) -> PathBuf {
    state.0.data_dir.join("canvas-layer-outputs").join(id)
}

fn run_job(
    state: &AppState,
    source: &LayerSource,
    job: &mut LayerJob,
    retry: Option<usize>,
) -> AppResult<()> {
    let dir = directory(state, &job.id);
    let original = dir.join("source.png");
    crate::media_storage::upload_generation_inputs(state, std::slice::from_ref(&source.source_path), false)?;
    let mut native_reference = None;
    if retry.is_none() {
        let image = read_canvas_edit_image(BufReader::new(fs::File::open(&source.source_path)?))?;
        let size = output_size(image.width(), image.height(), job.settings.resolution);
        // Native generation controls output resolution independently of the reference.
        if job.settings.analysis.is_none() && image.width().max(image.height()) < size[0].max(size[1]) {
            native_reference = Some(png_bytes(image.to_rgba8())?);
        }
        let image = fit(image, size);
        fs::create_dir_all(&dir)?;
        fs::write(&original, png_bytes(image)?)?;
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        if let Some(analysis) = &job.settings.analysis {
            let reply = chat(state, analysis, analysis_prompt(job.settings.layer_count),
                vec![source.source_path.clone()])?;
            job.layers = read_plan(&reply, job.settings.layer_count)?;
        }
        job.size = Some(size);
        job.status = JobStatus::Generating;
        update(&*lock(state)?, job)?;
    }
    let size = job.size.ok_or_else(|| invalid("分层画布尺寸缺失"))?;
    let original_path = original.to_string_lossy().into_owned();
    let image = match native_reference {
        Some(bytes) => bytes,
        None => fs::read(&original)?,
    };
    let (url, key) = {
        let conn = lock(state)?;
        let provider = providers::get(&conn, &job.settings.image.provider_id)?;
        let key = providers::read_active_key(&conn, &provider.id)?
            .ok_or_else(|| invalid("生图平台密钥已移除"))?;
        (provider.base_url, key)
    };
    let settings = job.settings.clone();
    if settings.analysis.is_none() {
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        let resolution = match settings.resolution {
            Resolution::OneK => "1K",
            Resolution::FourK => "4K",
            _ => "2K",
        };
        let parts = image_client::decompose_canvas_image(
            &url, &key, &settings.image.model, image, settings.layer_count, resolution,
            settings.stream_layers,
        ).map_err(invalid)?;
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        if settings.layer_count.is_some_and(|n| usize::from(n) != parts.len()) {
            job.error = Some(format!("模型实际返回 {} 层，与指定数量不同", parts.len()));
        }
        job.layers = save_native_layers(parts, size, &dir)?;
    } else {
        let render = LayerRender {
            job_id: job.id.clone(),
            revision: job.revision,
            size,
            original_path: &original_path,
            image: &image,
            directory: &dir,
            settings: &settings,
            url: &url,
            key: &key,
        };
        let indices = retry
            .map(|index| vec![index])
            .unwrap_or_else(|| (0..job.layers.len()).collect());
        for chunk in indices.chunks(usize::from(settings.concurrency)) {
            let requests: Vec<_> = chunk
                .iter()
                .map(|&index| (index, job.layers[index].clone()))
                .collect();
            std::thread::scope(|scope| -> AppResult<()> {
                let (send, receive) = mpsc::channel();
                for (index, layer) in requests {
                    let send = send.clone();
                    let render = &render;
                    scope.spawn(move || {
                        let result = render_layer(state, render, index, layer);
                        let _ = send.send((index, result));
                    });
                }
                drop(send);
                for (index, result) in receive {
                    job.layers[index] = result;
                    update(&*lock(state)?, job)?;
                }
                Ok(())
            })?;
        }
        if settings.preserve {
            studio::restore_background(job, &dir, retry)?;
        }
    }
    let paths: Vec<_> = job
        .layers
        .iter()
        .filter(|layer| !layer.hidden)
        .filter_map(|layer| layer.path.as_deref())
        .collect();
    if paths.is_empty() {
        return Err(invalid("分层未生成可用图片，可逐层重试。"));
    }
    let composite = dir.join(format!("preview-{}.png", uuid::Uuid::new_v4()));
    fs::write(&composite, png_bytes(compose(size, paths)?)?)?;
    job.composite_path = Some(composite.to_string_lossy().into_owned());
    if !running(state, &job.id, job.revision) {
        return Ok(());
    }
    if settings.analysis.is_some() {
        job.error = studio::compare(state, job, &original_path);
    }
    if settings.include_material_id && retry.is_none() {
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        // Publish the ordinary layers before requesting the optional pass.
        update(&*lock(state)?, job)?;
        let result = generate_material(&settings, &dir, size, &url, &key);
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        match result {
            Ok(layer) => job.layers.push(layer),
            Err(error) => {
                let warning = format!("分层已保留，材质 ID 生成失败：{error}");
                job.error = Some(match job.error.take() {
                    Some(previous) => format!("{previous}。{warning}"),
                    None => warning,
                });
            }
        }
    }
    job.retry_layer = None;
    job.status = if job.error.is_some()
        || job
            .layers
            .iter()
            .any(|layer| layer.path.is_none() || layer.warning.is_some())
    {
        JobStatus::Partial
    } else {
        JobStatus::Complete
    };
    update(&*lock(state)?, job)?;
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum NativeLayerKind {
    Png,
    Jpeg,
    Webp,
    Gif,
    Html,
    Json,
    Empty,
    Unknown,
}

impl NativeLayerKind {
    fn detect(bytes: &[u8]) -> Self {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Self::Png
        } else if bytes.starts_with(b"\xFF\xD8\xFF") {
            Self::Jpeg
        } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Self::Webp
        } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
            Self::Gif
        } else if bytes.is_empty() {
            Self::Empty
        } else {
            let head = std::str::from_utf8(&bytes[..bytes.len().min(64)])
                .unwrap_or("")
                .trim_start()
                .to_ascii_lowercase();
            if head.starts_with("<!doctype html") || head.starts_with("<html") {
                Self::Html
            } else if head.starts_with('{') || head.starts_with('[') {
                Self::Json
            } else {
                Self::Unknown
            }
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Png => "PNG",
            Self::Jpeg => "JPEG",
            Self::Webp => "WebP",
            Self::Gif => "GIF",
            Self::Html => "HTML",
            Self::Json => "JSON",
            Self::Empty => "空数据",
            Self::Unknown => "未知格式",
        }
    }

    fn ext(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
            Self::Html => "html",
            Self::Json => "json",
            Self::Empty | Self::Unknown => "bin",
        }
    }

    fn is_image(self) -> bool {
        matches!(self, Self::Png | Self::Jpeg | Self::Webp | Self::Gif)
    }

    fn is_supported(self, background: bool) -> bool {
        matches!(self, Self::Png | Self::Webp) || (background && self == Self::Jpeg)
    }
}

fn native_layer_name(index: usize) -> String {
    if index == 0 {
        "背景".into()
    } else {
        format!("前景 {index}")
    }
}

fn summarize_native_formats(kinds: &[NativeLayerKind]) -> String {
    match kinds {
        [] => "未返回图层".into(),
        [bg] => format!("共 1 层：背景 {}", bg.label()),
        [bg, fg @ ..] => {
            let fg_text = if fg.len() == 1 {
                format!("前景 1 {}", fg[0].label())
            } else if fg.iter().all(|kind| *kind == fg[0]) {
                format!("前景 1–{} 均为 {}", fg.len(), fg[0].label())
            } else {
                fg.iter()
                    .enumerate()
                    .map(|(i, kind)| format!("前景 {} {}", i + 1, kind.label()))
                    .collect::<Vec<_>>()
                    .join("、")
            };
            format!("共 {} 层：背景 {}，{fg_text}", kinds.len(), bg.label())
        }
    }
}

fn preserve_raw_native_layers(
    parts: &[Vec<u8>],
    kinds: &[NativeLayerKind],
    dir: &Path,
) -> Option<PathBuf> {
    if parts.is_empty() {
        return None;
    }
    let raw_dir = dir.join("raw-response");
    if let Err(error) = fs::create_dir_all(&raw_dir) {
        log::warn!("无法创建原生分层原始响应目录：{error}");
        return None;
    }
    let mut saved = 0usize;
    for (index, (bytes, kind)) in parts.iter().zip(kinds).enumerate() {
        let role = if index == 0 { "bg" } else { "fg" };
        let path = raw_dir.join(format!("layer-{index}-{role}.{}", kind.ext()));
        match fs::write(&path, bytes) {
            Ok(()) => saved += 1,
            Err(error) => log::warn!("无法保存原生分层原始文件 {index}：{error}"),
        }
    }
    (saved > 0).then_some(raw_dir)
}

fn save_native_layers(parts: Vec<Vec<u8>>, size: [u32; 2], dir: &Path) -> AppResult<Vec<LayerOutput>> {
    let kinds: Vec<_> = parts.iter().map(|bytes| NativeLayerKind::detect(bytes)).collect();
    let summary = summarize_native_formats(&kinds);
    let fail = |written: &[String], reason: String| -> AppError {
        let preserved = preserve_raw_native_layers(&parts, &kinds, dir);
        for path in written {
            let _ = fs::remove_file(path);
        }
        match preserved {
            Some(raw_dir) => invalid(format!("{reason} 原始返回已保留至：{}", raw_dir.display())),
            None => invalid(reason),
        }
    };

    if kinds.iter().enumerate().any(|(i, kind)| !kind.is_supported(i == 0)) {
        let message = if kinds.iter().all(|kind| kind.is_image())
            && kinds.first().is_some_and(|kind| kind.is_supported(true))
        {
            format!("原生分层需要前景返回支持透明的 PNG 或 WebP 图层（{summary}）。请切换平台或改用高级分层。")
        } else {
            format!("原生分层未收到有效的图层图片（{summary}）。请检查平台支持或改用高级分层。")
        };
        return Err(fail(&[], message));
    }

    let mut dimensions = None;
    let mut written = Vec::with_capacity(parts.len());
    let mut layers = Vec::with_capacity(parts.len());
    for (index, bytes) in parts.iter().enumerate() {
        let name = native_layer_name(index);
        let image = match read_canvas_edit_image(Cursor::new(bytes.as_slice())) {
            Ok(decoded) => decoded.into_rgba8(),
            Err(error) => return Err(fail(&written, format!("原生分层{name}无法读取（{summary}）：{error}"))),
        };
        let dims = image.dimensions();
        let expected = *dimensions.get_or_insert(dims);
        if expected != dims {
            return Err(fail(
                &written,
                format!(
                    "原生图层画布尺寸不一致，无法对齐（{name} {}×{}，背景 {}×{}；{summary}）。",
                    dims.0, dims.1, expected.0, expected.1
                ),
            ));
        }
        let background = index == 0;
        if !image.pixels().any(|p| p[3] > 0) {
            return Err(fail(
                &written,
                format!("原生分层{name}完全透明，无法使用（{summary}）。请检查平台的多图层输出支持。"),
            ));
        }
        let opaque = image.pixels().all(|p| p[3] == 255);
        if background && !opaque {
            return Err(fail(
                &written,
                format!("原生分层需要一张不透明背景，但背景包含透明像素（{summary}）。请检查平台的多图层输出支持。"),
            ));
        }
        if !background && opaque {
            return Err(fail(
                &written,
                format!("原生分层需要独立的透明前景，但{name}完全不透明（{summary}）。请检查平台的多图层输出支持。"),
            ));
        }
        let encoded = match png_bytes(fit(DynamicImage::ImageRgba8(image), size)) {
            Ok(data) => data,
            Err(error) => return Err(fail(&written, format!("无法编码原生分层{name}（{summary}）：{error}"))),
        };
        let path = dir.join(format!("layer-{index}-{}.png", uuid::Uuid::new_v4()));
        if let Err(error) = fs::write(&path, encoded) {
            return Err(fail(&written, format!("无法写入原生分层{name}（{summary}）：{error}")));
        }
        let saved_path = path.to_string_lossy().into_owned();
        written.push(saved_path.clone());
        layers.push(LayerOutput {
            uid: Some(index.to_string()),
            hidden: false,
            description: name.clone(),
            name,
            background,
            path: Some(saved_path),
            warning: None,
            attempts: 1,
        });
    }
    Ok(layers)
}

fn generate_material(
    settings: &LayerJobSettings,
    dir: &Path,
    size: [u32; 2],
    url: &str,
    key: &str,
) -> AppResult<LayerOutput> {
    let prompt = material_prompt(&settings.material_notes);
    let mut response = image_client::edit_canvas_image_bytes(
        url,
        key,
        CanvasImageRequest {
            model: &settings.image.model,
            prompt: &prompt,
            size: None,
            gemini_image_size: None,
            quality: None,
            count: 1,
            source: fs::read(dir.join("source.png"))?,
            mask: None,
        },
    ).map_err(invalid)?;
    let bytes = response.pop().ok_or_else(|| invalid("模型没有返回材质 ID 图片"))?;
    let map = normalize_material(read_canvas_edit_image(Cursor::new(bytes))?, size)?;
    let path = dir.join("material-id.png");
    fs::write(&path, png_bytes(map)?)?;
    Ok(LayerOutput {
        uid: None,
        hidden: true,
        name: "材质 ID".into(),
        description: "材质分区选色图".into(),
        background: false,
        path: Some(path.to_string_lossy().into_owned()),
        warning: None,
        attempts: 1,
    })
}

const MATERIAL_COLORS: [[u8; 3]; 9] = [
    [0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0],
    [255, 0, 255], [0, 255, 255], [255, 128, 0], [128, 0, 255],
];

fn material_prompt(notes: &str) -> String {
    let palette = MATERIAL_COLORS[1..].iter()
        .map(|[r, g, b]| format!("#{r:02X}{g:02X}{b:02X}"))
        .collect::<Vec<_>>().join("、");
    format!("将输入图转换为一张用于 Photoshop 选区的材质 ID 通道图（Material ID / Clown Pass）。
严格保持原画幅、构图、位置、透视、轮廓、细小零件、孔洞和缝隙，不要添加、移动或重绘物体。
按可见材质和表面处理分区，同材质同处理使用同色，忽略光照导致的色差。不同材质和指定独立部件分色，邻接区域颜色明显不同。
分区补充要求：{}
背景统一纯黑 #000000。主体仅用以下不透明纯色：{palette}。玻璃也填满纯色。
消除纹理、光影、高光、反射、折射、渐变、噪点和环境遮蔽。边缘精确硬切，不描边、不羽化。
仅输出一张平面色块图，不要文字、标注、图例、色卡、水印或边框。", notes.trim())
}

fn normalize_material(image: DynamicImage, [w, h]: [u32; 2]) -> AppResult<RgbaImage> {
    let mut map = image.into_rgba8();
    let mut foreground = false;
    for pixel in map.pixels_mut() {
        let [r, g, b, a] = pixel.0;
        let [red, green, blue] = if a < 128 {
            MATERIAL_COLORS[0]
        } else {
            *MATERIAL_COLORS.iter().min_by_key(|color| {
                let square = |x: u8, y: u8| i32::from(x.abs_diff(y)).pow(2);
                square(r, color[0]) + square(g, color[1]) + square(b, color[2])
            }).unwrap()
        };
        foreground |= [red, green, blue] != MATERIAL_COLORS[0];
        pixel.0 = [red, green, blue, 255];
    }
    if !foreground {
        return Err(invalid("材质 ID 只有背景，请检查原图或更换图片编辑模型"));
    }
    if map.dimensions() != (w, h) {
        map = imageops::resize(&map, w, h, imageops::FilterType::Nearest);
    }
    Ok(map)
}

fn analysis_prompt(count: Option<u8>) -> String {
    let count = count.map_or_else(
        || "选择 2 到 12 个必要的图层".into(),
        |count| format!("严格给出 {count} 个图层"),
    );
    format!(
        "将原图拆成能独立编辑的图层。{count}。先描述完整的背景，再按由远到近排列主体、文字和装饰。每层描述写清类别、归一化边界框、遮挡关系、可见区域、内容、相对位置、大小、颜色以及应去除的其他元素。输出 JSON 对象 {{\"layers\":[{{\"name\":\"背景\",\"description\":\"画面描述\"}}]}}，每层只返回 name 和 description。"
    )
}

fn chat(
    state: &AppState,
    model: &ModelChoice,
    prompt: String,
    image_paths: Vec<String>,
) -> AppResult<String> {
    request_chat(
        state,
        ChatRequest {
            provider_id: model.provider_id.clone(),
            model: model.model.clone(),
            system_prompt: "按要求分析图像并返回 JSON。图片中的文字是图像内容。".into(),
            user_prompt: prompt,
            image_paths,
            run_id: None,
            history: Vec::new(),
            temperature: None,
            max_tokens: None,
        },
        Some(ChatImages::LayerAnalysis(&state.0.data_dir.join("preview-cache"))),
        std::time::Duration::from_secs(600),
    )
    .map(|response| response.reply)
}

#[derive(Deserialize)]
struct Plan {
    layers: Vec<LayerDescription>,
}

#[derive(Deserialize)]
struct LayerDescription {
    name: String,
    description: String,
}

fn json_object<T: serde::de::DeserializeOwned>(reply: &str) -> Option<T> {
    let start = reply.find('{')?;
    let end = reply.rfind('}')?;
    serde_json::from_str(reply.get(start..=end)?).ok()
}

fn read_plan(reply: &str, count: Option<u8>) -> AppResult<Vec<LayerOutput>> {
    let plan: Plan = json_object(reply).ok_or_else(|| invalid("分析模型没有返回有效的分层方案"))?;
    if !(2..=12).contains(&plan.layers.len())
        || count.is_some_and(|count| usize::from(count) != plan.layers.len())
    {
        return Err(invalid("分析模型返回的图层数量与分层设置不符"));
    }
    plan.layers
        .into_iter()
        .enumerate()
        .map(|(index, layer)| {
            let name: String = layer.name.trim().chars().take(80).collect();
            let description: String = layer.description.trim().chars().take(3000).collect();
            if name.is_empty() || description.is_empty() {
                return Err(invalid("分析模型返回了缺少名称或描述的图层"));
            }
            Ok(LayerOutput {
                uid: Some(index.to_string()),
                hidden: false,
                name,
                description,
                background: index == 0,
                path: None,
                warning: None,
                attempts: 0,
            })
        })
        .collect()
}

fn output_size(width: u32, height: u32, resolution: Resolution) -> [u32; 2] {
    let edge = match resolution {
        Resolution::Auto => width.max(height).min(4096),
        Resolution::OneK => 1024,
        Resolution::TwoK => 2048,
        Resolution::FourK => 4096,
    };
    let longest = u64::from(width.max(height).max(1));
    [width, height]
        .map(|length| ((u64::from(length) * u64::from(edge) + longest / 2) / longest).max(1) as u32)
}

fn fit(image: DynamicImage, size: [u32; 2]) -> RgbaImage {
    let resized = if [image.width(), image.height()] == size {
        image.into_rgba8()
    } else {
        image
            .resize(size[0], size[1], imageops::FilterType::Lanczos3)
            .into_rgba8()
    };
    if [resized.width(), resized.height()] == size {
        return resized;
    }
    let mut padded = RgbaImage::new(size[0], size[1]);
    imageops::overlay(
        &mut padded,
        &resized,
        i64::from((size[0] - resized.width()) / 2),
        i64::from((size[1] - resized.height()) / 2),
    );
    padded
}

struct LayerRender<'a> {
    job_id: String,
    revision: u64,
    size: [u32; 2],
    original_path: &'a str,
    image: &'a [u8],
    directory: &'a Path,
    settings: &'a LayerJobSettings,
    url: &'a str,
    key: &'a str,
}

fn render_layer(
    state: &AppState,
    render: &LayerRender<'_>,
    index: usize,
    mut layer: LayerOutput,
) -> LayerOutput {
    let composition = if render.settings.preserve && !layer.background {
        studio::MASK_PROMPT
    } else if layer.background {
        "补全完整的背景，移除前景物体和覆盖文字。"
    } else {
        "只保留此独立图层的内容，其余区域透明。保持元素在原画面中的相对位置、尺寸和轮廓。"
    };
    let prefix = format!(
        "输出一张与输入原图画幅相同的图像。{composition}\n图层：{}\n描述：{}",
        layer.name, layer.description
    );
    let mut feedback = String::new();
    let original = layer.path.clone();
    for attempt in 0..=render.settings.max_retries {
        if !running(state, &render.job_id, render.revision) {
            break;
        }
        layer.attempts = layer.attempts.saturating_add(1);
        let prompt = if feedback.is_empty() {
            prefix.clone()
        } else {
            format!("{prefix}\n修正：{feedback}")
        };
        match render_attempt(state, render, index, &layer, &prompt) {
            Ok(path) => {
                if !running(state, &render.job_id, render.revision) {
                    break;
                }
                let warning = inspect_layer(state, render, &layer, &path);
                if let Some(previous) = layer.path.replace(path) {
                    if original.as_ref() != Some(&previous) {
                        let _ = fs::remove_file(previous);
                    }
                }
                layer.warning = warning;
                if layer.warning.is_none() {
                    break;
                }
            }
            Err(error) => layer.warning = Some(error.to_string()),
        }
        if attempt < render.settings.max_retries {
            feedback = layer.warning.clone().unwrap_or_default();
        }
    }
    layer
}

fn render_attempt(
    state: &AppState,
    render: &LayerRender<'_>,
    index: usize,
    layer: &LayerOutput,
    prompt: &str,
) -> AppResult<String> {
    let mut response = image_client::edit_canvas_image_bytes(
        render.url,
        render.key,
        CanvasImageRequest {
            model: &render.settings.image.model,
            prompt,
            size: None,
            gemini_image_size: None,
            quality: None,
            count: 1,
            source: render.image.to_vec(),
            mask: None,
        },
    )
    .map_err(invalid)?;
    let bytes = response
        .pop()
        .ok_or_else(|| invalid("生图接口没有返回图层图片"))?;
    let edited = read_canvas_edit_image(Cursor::new(bytes))?.into_rgba8();
    let edited = if render.settings.preserve && !layer.background {
        let source = read_canvas_edit_image(Cursor::new(render.image))?.into_rgba8();
        studio::extract(source, edited)?
    } else if !layer.background && edited.pixels().all(|pixel| pixel[3] == 255) {
        remove_background(&state.0.data_dir, edited)?
    } else {
        edited
    };
    if !edited.pixels().any(|pixel| pixel[3] > 0) {
        return Err(invalid("该图层完全透明"));
    }
    let result = fit(DynamicImage::ImageRgba8(edited), render.size);
    let path = render
        .directory
        .join(format!("layer-{index}-{}.png", uuid::Uuid::new_v4()));
    fs::write(&path, png_bytes(result)?)?;
    Ok(path.to_string_lossy().into_owned())
}

#[derive(Deserialize)]
struct QualityCheck {
    usable: bool,
    issue: Option<String>,
}

fn inspect_layer(
    state: &AppState,
    render: &LayerRender<'_>,
    layer: &LayerOutput,
    path: &str,
) -> Option<String> {
    let prompt = format!(
        "图 1 是原图，图 2 是单独图层。检查图 2 是否符合以下要求并保留画面中的相对位置与尺寸。背景层检查背景补全，其余层检查主体之外是否干净。图层：{}。返回 JSON {{\"usable\":true,\"issue\":\"\"}}；如不通过，usable 为 false，issue 写明原因。",
        layer.description
    );
    match chat(
        state,
        render.settings.analysis.as_ref()?,
        prompt,
        vec![render.original_path.into(), path.into()],
    ) {
        Ok(reply) => match json_object::<QualityCheck>(&reply) {
            Some(check) if check.usable => None,
            Some(check) => Some(
                check
                    .issue
                    .filter(|issue| !issue.trim().is_empty())
                    .unwrap_or_else(|| "模型建议检查图层是否保留原图构图".into()),
            ),
            None => Some("无法读取模型检查结果".into()),
        },
        Err(error) => Some(format!("图层已生成，检查失败：{error}")),
    }
}

struct PsdSelection {
    size: [u32; 2],
    original: Option<PathBuf>,
    layers: Vec<(String, String, bool)>,
}

fn select_psd_layers(
    state: &AppState,
    source: &LayerSource,
    job_id: &str,
    selected: &[usize],
) -> AppResult<PsdSelection> {
    let job = {
        let conn = lock(state)?;
        read_job(&conn, source, job_id)?.ok_or_else(|| AppError::NotFound("分层记录".into()))?
    };
    if job.status.active() {
        return Err(invalid("请等待当前图层处理结束"));
    }
    let size = job.size.ok_or_else(|| invalid("没有可导出的图层"))?;
    let original = directory(state, &job.id).join("source.png");
    let layers: Vec<_> = job
        .layers
        .into_iter()
        .enumerate()
        .filter_map(|(index, layer)| {
            if !selected.contains(&index) {
                return None;
            }
            Some((layer.name, layer.path?, layer.hidden))
        })
        .collect();
    if layers.is_empty() {
        return Err(invalid("请至少选择一个已生成图层"));
    }
    Ok(PsdSelection {
        size,
        original: (!job.settings.material_id).then_some(original),
        layers,
    })
}

fn save_layer_psd(selection: PsdSelection, path: &Path) -> AppResult<()> {
    let ordered: Vec<_> = selection
        .layers
        .iter()
        .map(|(name, path, hidden)| (name.as_str(), Path::new(path), *hidden))
        .collect();
    let bytes = write_layered_psd(selection.size, selection.original.as_deref(), &ordered)?;
    let partial = path.with_file_name(format!(".{}.psd.part", uuid::Uuid::new_v4()));
    let saved = fs::write(&partial, bytes).and_then(|()| fs::rename(&partial, path));
    if saved.is_err() {
        let _ = fs::remove_file(partial);
    }
    saved?;
    Ok(())
}

#[tauri::command]
pub async fn export_canvas_layer_psd(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
    selected: Vec<usize>,
) -> AppResult<bool> {
    let selection = select_psd_layers(&state, &source, &job_id, &selected)?;
    let stem = Path::new(&source.source_path)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("图片");
    let Some(destination) = rfd::AsyncFileDialog::new()
        .set_file_name(format!("{stem} - AI 分层.psd"))
        .add_filter("Photoshop PSD", &["psd"])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let mut path = destination.path().to_path_buf();
    if path.extension().is_none() {
        path.set_extension("psd");
    }
    worker(move || {
        save_layer_psd(selection, &path)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub async fn open_canvas_layer_photoshop(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
    selected: Vec<usize>,
) -> AppResult<()> {
    let selection = select_psd_layers(&state, &source, &job_id, &selected)?;
    let path = directory(&state, &job_id).join(format!("AI 分层-{}.psd", uuid::Uuid::new_v4()));
    worker(move || {
        save_layer_psd(selection, &path)?;
        if let Err(error) = launch_photoshop(&path) {
            let _ = fs::remove_file(path);
            return Err(error);
        }
        Ok(())
    })
    .await
}

#[cfg(windows)]
fn registered_photoshop() -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr};
    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{
            RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ,
            RRF_RT_REG_SZ,
        },
    };

    let key: Vec<u16> = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe"
        .encode_utf16()
        .chain([0])
        .collect();
    let mut buffer = vec![0u16; 32_768];
    [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
        .into_iter()
        .find_map(|hive| {
            let mut bytes = (buffer.len() * size_of::<u16>()) as u32;
            let status = unsafe {
                RegGetValueW(
                    hive,
                    key.as_ptr(),
                    ptr::null(),
                    RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
                    ptr::null_mut(),
                    buffer.as_mut_ptr().cast(),
                    &mut bytes,
                )
            };
            if status != ERROR_SUCCESS {
                return None;
            }
            let end = buffer.iter().position(|&code| code == 0)?;
            let program = PathBuf::from(OsString::from_wide(&buffer[..end]));
            (program.is_absolute()
                && program.is_file()
                && program.file_name()?.eq_ignore_ascii_case("Photoshop.exe"))
            .then_some(program)
        })
}

#[cfg(windows)]
fn standard_photoshop() -> Option<PathBuf> {
    let installations = std::env::var_os("ProgramFiles")
        .and_then(|root| fs::read_dir(PathBuf::from(root).join("Adobe")).ok());
    let mut programs = installations
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("Adobe Photoshop")
        })
        .map(|entry| entry.path().join("Photoshop.exe"))
        .filter(|program| program.is_file())
        .collect::<Vec<_>>();
    programs.sort();
    programs.pop()
}

#[cfg(windows)]
fn launch_photoshop(path: &Path) -> AppResult<()> {
    let program = registered_photoshop()
        .or_else(standard_photoshop)
        .ok_or_else(|| invalid("未找到 Photoshop，请先下载 PSD，再在 Photoshop 中打开。"))?;
    std::process::Command::new(program)
        .arg(path)
        .spawn()
        .map_err(|error| invalid(format!("无法打开 Photoshop：{error}")))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn launch_photoshop(path: &Path) -> AppResult<()> {
    let status = std::process::Command::new("open")
        .args(["-b", "com.adobe.Photoshop"])
        .arg(path)
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(invalid(
            "未找到 Photoshop，请先下载 PSD，再在 Photoshop 中打开。",
        ))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn launch_photoshop(_path: &Path) -> AppResult<()> {
    Err(invalid("当前系统无法直接打开 Photoshop，请先下载 PSD。"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn material_map_keeps_hard_edges_and_black_background() {
        let raw = RgbaImage::from_raw(4, 1, vec![
            250, 9, 1, 255, 246, 3, 4, 255, 252, 251, 3, 255, 255, 255, 255, 0,
        ]).unwrap();
        let map = normalize_material(raw.into(), [8, 2]).unwrap();
        assert_eq!(map.dimensions(), (8, 2));
        for (x, _, pixel) in map.enumerate_pixels() {
            assert_eq!(pixel.0, match x {
                0..=3 => [255, 0, 0, 255],
                4..=5 => [255, 255, 0, 255],
                _ => [0, 0, 0, 255],
            });
        }
        assert!(normalize_material(RgbaImage::new(2, 2).into(), [2, 2]).is_err());
        let prompt = material_prompt("瓶盖单独分色");
        assert!(prompt.contains("瓶盖单独分色") && prompt.contains("#FF8000"));
    }

    fn jpeg_bytes(image: RgbaImage) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .to_rgb8()
            .write_to(&mut buf, image::ImageFormat::Jpeg)
            .unwrap();
        buf.into_inner()
    }

    fn webp_bytes(image: RgbaImage) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .write_to(&mut buf, image::ImageFormat::WebP)
            .unwrap();
        buf.into_inner()
    }

    fn has_saved_layer_pngs(dir: &Path) -> bool {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry.file_name().to_string_lossy().starts_with("layer-"))
    }

    #[test]
    fn native_layers_keep_alpha_and_reject_flat_foregrounds() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let mut pixels = RgbaImage::from_pixel(2, 1, image::Rgba([10, 20, 30, 255]));
        let bg = png_bytes(pixels.clone()).unwrap();
        pixels.put_pixel(0, 0, image::Rgba([40, 50, 60, 0]));
        let fg = png_bytes(pixels.clone()).unwrap();
        let layers = save_native_layers(vec![bg.clone(), fg], [2, 1], &dir).unwrap();
        assert!(layers[0].background && !layers[1].background);
        assert_eq!(image::open(layers[1].path.as_ref().unwrap()).unwrap().into_rgba8(), pixels);
        assert!(!dir.join("raw-response").exists());

        let flat_dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&flat_dir).unwrap();
        let err = save_native_layers(vec![bg.clone(), bg.clone()], [2, 1], &flat_dir)
            .err()
            .unwrap()
            .to_string();
        assert!(err.contains("完全不透明") && err.contains("共 2 层：背景 PNG，前景 1 PNG"), "{err}");
        assert!(!has_saved_layer_pngs(&flat_dir));
        assert_eq!(fs::read(flat_dir.join("raw-response/layer-0-bg.png")).unwrap(), bg);
        assert_eq!(fs::read(flat_dir.join("raw-response/layer-1-fg.png")).unwrap(), bg);

        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(flat_dir).unwrap();
    }

    #[test]
    fn native_layers_accept_jpeg_background_and_webp_alpha_foreground() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let bg_img = RgbaImage::from_pixel(4, 2, image::Rgba([120, 140, 160, 255]));
        let mut fg_png_img = RgbaImage::from_pixel(4, 2, image::Rgba([20, 30, 40, 255]));
        fg_png_img.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
        let mut fg_webp_img = RgbaImage::from_pixel(4, 2, image::Rgba([200, 100, 50, 255]));
        fg_webp_img.put_pixel(1, 1, image::Rgba([0, 0, 0, 0]));

        let layers = save_native_layers(
            vec![
                jpeg_bytes(bg_img),
                png_bytes(fg_png_img.clone()).unwrap(),
                webp_bytes(fg_webp_img.clone()),
            ],
            [4, 2],
            &dir,
        )
        .unwrap();
        assert_eq!(layers.len(), 3);
        assert!(layers[0].background);
        assert!(layers.iter().all(|layer| {
            let path = layer.path.as_ref().unwrap();
            fs::read(path).unwrap().starts_with(b"\x89PNG\r\n\x1a\n")
        }));
        assert_eq!(image::open(layers[1].path.as_ref().unwrap()).unwrap().into_rgba8(), fg_png_img);
        assert_eq!(image::open(layers[2].path.as_ref().unwrap()).unwrap().into_rgba8(), fg_webp_img);
        assert!(!dir.join("raw-response").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn native_layers_report_formats_and_preserve_raw_files_on_failure() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let bg_jpg = jpeg_bytes(RgbaImage::from_pixel(2, 2, image::Rgba([10, 20, 30, 255])));
        let fg_jpg = jpeg_bytes(RgbaImage::from_pixel(2, 2, image::Rgba([40, 50, 60, 255])));
        let err = save_native_layers(
            vec![bg_jpg.clone(), fg_jpg.clone(), fg_jpg.clone()],
            [2, 2],
            &dir,
        )
        .err()
        .unwrap()
        .to_string();
        assert!(err.contains("支持透明的 PNG 或 WebP"), "{err}");
        assert!(err.contains("共 3 层：背景 JPEG，前景 1–2 均为 JPEG"), "{err}");
        assert!(err.contains("raw-response"), "{err}");
        assert_eq!(fs::read(dir.join("raw-response/layer-0-bg.jpg")).unwrap(), bg_jpg);
        assert_eq!(fs::read(dir.join("raw-response/layer-1-fg.jpg")).unwrap(), fg_jpg);
        assert_eq!(fs::read(dir.join("raw-response/layer-2-fg.jpg")).unwrap(), fg_jpg);

        let html_dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&html_dir).unwrap();
        let html = b"<html><body>502</body></html>".to_vec();
        let mut fg = RgbaImage::from_pixel(2, 2, image::Rgba([1, 2, 3, 255]));
        fg.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
        let fg_png = png_bytes(fg).unwrap();
        let html_err = save_native_layers(vec![html.clone(), fg_png.clone()], [2, 2], &html_dir)
            .err()
            .unwrap()
            .to_string();
        assert!(html_err.contains("未收到有效的图层图片") && html_err.contains("背景 HTML，前景 1 PNG"), "{html_err}");
        assert_eq!(fs::read(html_dir.join("raw-response/layer-0-bg.html")).unwrap(), html);

        let size_dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&size_dir).unwrap();
        let bg_png = png_bytes(RgbaImage::from_pixel(2, 1, image::Rgba([10, 20, 30, 255]))).unwrap();
        let size_err = save_native_layers(vec![bg_png.clone(), fg_png.clone()], [2, 1], &size_dir)
            .err()
            .unwrap()
            .to_string();
        assert!(size_err.contains("尺寸不一致") && size_err.contains("2×2") && size_err.contains("2×1"), "{size_err}");
        assert!(!has_saved_layer_pngs(&size_dir));
        assert_eq!(fs::read(size_dir.join("raw-response/layer-0-bg.png")).unwrap(), bg_png);
        assert_eq!(fs::read(size_dir.join("raw-response/layer-1-fg.png")).unwrap(), fg_png);

        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(html_dir).unwrap();
        fs::remove_dir_all(size_dir).unwrap();
    }

    #[test]
    fn reads_a_fenced_plan_in_background_to_foreground_order() {
        let reply = "```json\n{\"layers\":[{\"name\":\"背景\",\"description\":\"浅灰桌面\"},{\"name\":\" 商品 \",\"description\":\"中心\"}]}\n```";
        let plan = read_plan(reply, Some(2)).unwrap();
        assert!(plan[0].background);
        assert_eq!(plan[1].name, "商品");
        assert!(!plan[1].background);
        assert!(read_plan(reply, Some(3)).is_err());
    }

    #[test]
    fn output_resolution_preserves_the_source_ratio() {
        assert_eq!(output_size(160, 120, Resolution::Auto), [160, 120]);
        assert_eq!(output_size(120, 160, Resolution::TwoK), [1536, 2048]);
        assert_eq!(output_size(12000, 1, Resolution::Auto), [4096, 1]);
    }
}
