use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{BufReader, Cursor};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, RwLock};
use std::time::UNIX_EPOCH;

use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::{ImageFormat, ImageReader};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::db::now;
use crate::error::{AppError, AppResult};

pub mod cleanup;
mod png_preview;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub path: String,
    pub name: String,
    pub folder: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub size: i64,
    pub favorite: bool,
    pub collection_project_id: Option<String>,
    pub imported_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetImportInput {
    pub path: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub folder: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetUpdateInput {
    pub name: String,
    pub folder: String,
    #[serde(default)]
    pub favorite: Option<bool>,
}

fn row_to_asset(row: &Row) -> rusqlite::Result<Asset> {
    Ok(Asset {
        id: row.get("id")?,
        path: row.get("path")?,
        name: row.get("name")?,
        folder: row.get("folder")?,
        width: row.get("width")?,
        height: row.get("height")?,
        size: row.get("size")?,
        favorite: row.get::<_, Option<bool>>("favorite")?.unwrap_or(false),
        collection_project_id: row.get("collection_project_id")?,
        imported_at: row.get("imported_at")?,
        updated_at: row.get::<_, Option<i64>>("updated_at")?.unwrap_or(row.get("imported_at")?),
        deleted_at: row.get("deleted_at")?,
    })
}

fn read_image_metadata(path: &Path) -> std::io::Result<(i64, Option<i64>, Option<i64>)> {
    let file = File::open(path)?;
    let size = file.metadata()?.len() as i64;
    let reader = ImageReader::new(BufReader::new(file)).with_guessed_format()?;
    let (width, height) = match reader.into_dimensions() {
        Ok((width, height)) => (Some(i64::from(width)), Some(i64::from(height))),
        Err(_) => (None, None),
    };
    Ok((size, width, height))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetPreview {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) data_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) preview_token: Option<String>,
    width: u32,
    height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_size_bytes: Option<u64>,
}

const MAX_PREVIEW_REGISTRY_ENTRIES: usize = 8192;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreviewFileEntry {
    pub path: PathBuf,
    pub mime: &'static str,
}

#[derive(Default)]
struct PreviewRegistryInner {
    entries: HashMap<String, PreviewFileEntry>,
    order: VecDeque<String>,
}

#[derive(Default)]
pub struct PreviewRegistry {
    inner: RwLock<PreviewRegistryInner>,
}

impl PreviewRegistry {
    pub fn register(&self, token: String, entry: PreviewFileEntry) {
        self.register_with_limit(token, entry, MAX_PREVIEW_REGISTRY_ENTRIES);
    }

    fn register_with_limit(&self, token: String, entry: PreviewFileEntry, max_entries: usize) {
        let mut guard = self.inner.write().unwrap_or_else(|err| err.into_inner());
        let existed = guard.entries.insert(token.clone(), entry).is_some();
        if !existed {
            guard.order.push_back(token);
            while guard.entries.len() > max_entries {
                if let Some(oldest) = guard.order.pop_front() {
                    guard.entries.remove(&oldest);
                } else {
                    break;
                }
            }
        }
    }

    pub fn resolve(&self, token: &str) -> Option<PreviewFileEntry> {
        if !is_valid_preview_token(token) {
            return None;
        }
        let guard = self.inner.read().unwrap_or_else(|err| err.into_inner());
        guard.entries.get(token).cloned()
    }
}

pub fn is_valid_preview_token(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= 80
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
        && !token.contains("..")
}

pub fn canvas_video_poster(path: &Path) -> AppResult<AssetPreview> {
    let format = match path
        .extension()
        .and_then(|part| part.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("mp4" | "mov") => "mov",
        Some("webm" | "mkv") => "matroska",
        _ => return Err(AppError::Invalid("请选择视频文件".into())),
    };
    if !fs::metadata(path)?.is_file() {
        return Err(AppError::Invalid("请选择视频文件".into()));
    }
    static RENDERING: Mutex<()> = Mutex::new(());
    let _permit = RENDERING.lock().unwrap_or_else(|err| err.into_inner());
    let mut ffmpeg = Command::new("ffmpeg");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        ffmpeg.creation_flags(0x08000000);
    }
    let output = ffmpeg
        .args([
            "-nostdin",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
        ])
        .args(["-threads", "1", "-f", format, "-i"])
        .arg(path)
        .args([
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-vf",
            "scale=min(384\\,iw):min(384\\,ih):force_original_aspect_ratio=decrease",
            "-c:v",
            "mjpeg",
            "-threads",
            "1",
            "-f",
            "image2pipe",
            "pipe:1",
        ])
        .output()?;
    if !output.status.success() || output.stdout.is_empty() {
        return Err(AppError::Invalid("无法读取视频首帧".into()));
    }
    let (width, height) = ImageReader::with_format(Cursor::new(&output.stdout), ImageFormat::Jpeg)
        .into_dimensions()
        .map_err(|_| AppError::Invalid("无法读取视频首帧".into()))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(output.stdout);
    Ok(AssetPreview {
        data_url: format!("data:image/jpeg;base64,{encoded}"),
        preview_token: None,
        width,
        height,
        file_size_bytes: None,
    })
}

pub fn preview(path: &Path, thumbnail: bool) -> AppResult<AssetPreview> {
    let mut reader = ImageReader::open(path)?.with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16_384);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(192 * 1024 * 1024);
    reader.limits(limits);
    let render_error =
        |err| AppError::Invalid(format!("无法预览图片（{}）：{err}", path.display()));
    let edge = if thumbnail { 256 } else { 1200 };
    let image = reader.decode().map_err(render_error)?;
    let mut bytes = Cursor::new(Vec::new());
    image
        .thumbnail(edge, edge)
        .write_to(&mut bytes, ImageFormat::Png)
        .map_err(render_error)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes.into_inner());
    Ok(AssetPreview {
        data_url: format!("data:image/png;base64,{encoded}"),
        preview_token: None,
        width: image.width(),
        height: image.height(),
        file_size_bytes: None,
    })
}

fn image_mime_for_path(path: &Path, format: Option<ImageFormat>) -> &'static str {
    match format {
        Some(ImageFormat::Jpeg) => "image/jpeg",
        Some(ImageFormat::WebP) => "image/webp",
        Some(ImageFormat::Gif) => "image/gif",
        Some(ImageFormat::Png) => "image/png",
        _ => match path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref()
        {
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            Some("gif") => "image/gif",
            _ => "image/png",
        },
    }
}

fn has_transparent_pixel(image: &image::DynamicImage) -> bool {
    if !image.color().has_alpha() {
        return false;
    }
    if let Some(rgba) = image.as_rgba8() {
        return rgba.pixels().any(|pixel| pixel[3] < 255);
    }
    image.to_rgba8().pixels().any(|pixel| pixel[3] < 255)
}

fn preview_cache_key(path: &Path, size: u64, mtime_nanos: u128, max_edge: u32) -> String {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut hasher = Sha256::new();
    hasher.update(canonical.to_string_lossy().as_bytes());
    hasher.update(b"|");
    hasher.update(size.to_le_bytes());
    hasher.update(mtime_nanos.to_le_bytes());
    hasher.update(max_edge.to_le_bytes());
    let digest = hasher.finalize();
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

fn extension_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "png",
    }
}

fn is_non_empty_file(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() > 0)
}

enum CanvasPreviewSource {
    File {
        token: String,
        path: PathBuf,
        mime: &'static str,
    },
    Inline {
        mime: &'static str,
        bytes: Vec<u8>,
    },
}

struct CanvasPreviewOutcome {
    source: CanvasPreviewSource,
    width: u32,
    height: u32,
    file_size_bytes: u64,
}

const FULL_PREVIEW_EDGE: u32 = 1200;
const MAX_PREVIEW_PIXELS: u64 = 4096 * 4096;

// Zoom previews use power-of-two levels. Allow a longer edge on tall or wide
// images while keeping the decoded RGBA surface within 64 MiB.
fn canvas_preview_edge(width: u32, height: u32, requested: u32) -> u32 {
    let long = u64::from(width.max(height));
    let short = u64::from(width.min(height));
    let mut limit = 32768_u64;
    while limit * limit * short > MAX_PREVIEW_PIXELS * long {
        limit /= 2;
    }
    requested.clamp(256, limit as u32)
}

fn decode_image_with_limits(path: &Path) -> Result<image::DynamicImage, image::ImageError> {
    let mut decode_reader = ImageReader::open(path)?.with_guessed_format()?;
    let mut limits = image::Limits::default();
    // 长图可以超过单边 16K，解码仍受内存上限约束。
    limits.max_alloc = Some(256 * 1024 * 1024);
    decode_reader.limits(limits);
    decode_reader.decode()
}

fn decode_preview_source(
    path: &Path,
    cache_dir: &Path,
    file_size: u64,
    mtime_nanos: u128,
    max_edge: u32,
    large_png: bool,
) -> Result<image::DynamicImage, image::ImageError> {
    // 缩略档位优先复用已存在的 1200px 缓存，避免重新解码 4K 原图。
    if max_edge < FULL_PREVIEW_EDGE {
        let full_key = preview_cache_key(path, file_size, mtime_nanos, FULL_PREVIEW_EDGE);
        for ext in ["jpg", "png"] {
            let candidate = cache_dir.join(format!("{full_key}.{ext}"));
            if is_non_empty_file(&candidate)
                && let Ok(decoded) = decode_image_with_limits(&candidate)
            {
                return Ok(decoded);
            }
        }
    }
    if large_png && let Some(preview) = png_preview::read_scaled(path, max_edge)? {
        return Ok(preview);
    }
    decode_image_with_limits(path)
}

fn preview_file_version(path: &Path) -> AppResult<(u64, u128)> {
    let metadata = fs::metadata(path)?;
    let file_size = metadata.len();
    let mtime_nanos = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    Ok((file_size, mtime_nanos))
}

pub fn register_canvas_original(path: &Path, registry: &PreviewRegistry) -> AppResult<String> {
    let (size, modified) = preview_file_version(path)?;
    let format = ImageReader::open(path)?.with_guessed_format()?.format();
    let mime = image_mime_for_path(path, format);
    let key = preview_cache_key(path, size, modified, 0);
    let token = format!("original-{key}.{}", extension_for_mime(mime));
    registry.register(token.clone(), PreviewFileEntry { path: path.to_owned(), mime });
    Ok(token)
}

fn canvas_preview_outcome(
    path: &Path,
    cache_dir: &Path,
    max_edge: u32,
) -> AppResult<CanvasPreviewOutcome> {
    let (file_size, mtime_nanos) = preview_file_version(path)?;
    let reader = ImageReader::open(path)?.with_guessed_format()?;
    let format = reader.format();
    let render_error =
        |err| AppError::Invalid(format!("无法预览图片（{}）：{err}", path.display()));
    let (orig_w, orig_h) = reader.into_dimensions().map_err(render_error)?;
    let max_edge = canvas_preview_edge(orig_w, orig_h, max_edge);
    let key = preview_cache_key(path, file_size, mtime_nanos, max_edge);

    if matches!(format, Some(ImageFormat::Gif))
        || (orig_w <= max_edge && orig_h <= max_edge && file_size <= 512 * 1024)
    {
        let mime = image_mime_for_path(path, format);
        let ext = extension_for_mime(mime);
        return Ok(CanvasPreviewOutcome {
            source: CanvasPreviewSource::File {
                token: format!("{key}.{ext}"),
                path: path.to_path_buf(),
                mime,
            },
            width: orig_w,
            height: orig_h,
            file_size_bytes: file_size,
        });
    }

    let jpg_cache = cache_dir.join(format!("{key}.jpg"));
    if is_non_empty_file(&jpg_cache) {
        return Ok(CanvasPreviewOutcome {
            source: CanvasPreviewSource::File {
                token: format!("{key}.jpg"),
                path: jpg_cache,
                mime: "image/jpeg",
            },
            width: orig_w,
            height: orig_h,
            file_size_bytes: file_size,
        });
    }
    let png_cache = cache_dir.join(format!("{key}.png"));
    if is_non_empty_file(&png_cache) {
        return Ok(CanvasPreviewOutcome {
            source: CanvasPreviewSource::File {
                token: format!("{key}.png"),
                path: png_cache,
                mime: "image/png",
            },
            width: orig_w,
            height: orig_h,
            file_size_bytes: file_size,
        });
    }

    let large_png = format == Some(ImageFormat::Png)
        && u64::from(orig_w) * u64::from(orig_h) > MAX_PREVIEW_PIXELS;
    let decoded = decode_preview_source(path, cache_dir, file_size, mtime_nanos, max_edge, large_png)
        .map_err(render_error)?;
    let resized = if decoded.width() > max_edge || decoded.height() > max_edge {
        decoded.resize(max_edge, max_edge, image::imageops::FilterType::Triangle)
    } else {
        decoded
    };

    let mut bytes = Vec::new();
    let (mime, ext, target_path) = if has_transparent_pixel(&resized) {
        let mut cursor = Cursor::new(&mut bytes);
        resized
            .write_to(&mut cursor, ImageFormat::Png)
            .map_err(render_error)?;
        ("image/png", "png", png_cache)
    } else {
        let rgb = resized.into_rgb8();
        let quality = match max_edge {
            ..=512 => 82,
            513..=2048 => 88,
            _ => 94,
        };
        let mut encoder = JpegEncoder::new_with_quality(&mut bytes, quality);
        encoder.encode_image(&rgb).map_err(render_error)?;
        ("image/jpeg", "jpg", jpg_cache)
    };

    let mut cached_on_disk = false;
    if fs::create_dir_all(cache_dir).is_ok() {
        let tmp = cache_dir.join(format!("{key}.{}.tmp", uuid::Uuid::new_v4()));
        if fs::write(&tmp, &bytes).is_ok() {
            if fs::rename(&tmp, &target_path).is_ok() {
                cached_on_disk = true;
            } else {
                let _ = fs::remove_file(&tmp);
                cached_on_disk = is_non_empty_file(&target_path);
            }
        }
    }

    let source = if cached_on_disk {
        CanvasPreviewSource::File {
            token: format!("{key}.{ext}"),
            path: target_path,
            mime,
        }
    } else {
        CanvasPreviewSource::Inline { mime, bytes }
    };

    Ok(CanvasPreviewOutcome {
        source,
        width: orig_w,
        height: orig_h,
        file_size_bytes: file_size,
    })
}

pub fn canvas_preview_for_protocol(
    path: &Path,
    cache_dir: &Path,
    max_edge: u32,
    registry: &PreviewRegistry,
) -> AppResult<AssetPreview> {
    // Zoom requests come directly from visible nodes. Serialize the expensive
    // decodes and let duplicate requests reuse the file written by the first.
    static ZOOM_RENDER: Mutex<()> = Mutex::new(());
    let _permit = (max_edge > FULL_PREVIEW_EDGE)
        .then(|| ZOOM_RENDER.lock().unwrap_or_else(|err| err.into_inner()));
    let outcome = canvas_preview_outcome(path, cache_dir, max_edge)?;
    match outcome.source {
        CanvasPreviewSource::File { token, path, mime } => {
            registry.register(token.clone(), PreviewFileEntry { path, mime });
            Ok(AssetPreview {
                data_url: String::new(),
                preview_token: Some(token),
                width: outcome.width,
                height: outcome.height,
                file_size_bytes: Some(outcome.file_size_bytes),
            })
        }
        CanvasPreviewSource::Inline { mime, bytes } => {
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            Ok(AssetPreview {
                data_url: format!("data:{mime};base64,{encoded}"),
                preview_token: None,
                width: outcome.width,
                height: outcome.height,
                file_size_bytes: Some(outcome.file_size_bytes),
            })
        }
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn canvas_preview(path: &Path, cache_dir: &Path, max_edge: u32) -> AppResult<AssetPreview> {
    let outcome = canvas_preview_outcome(path, cache_dir, max_edge)?;
    let (mime, bytes) = match outcome.source {
        CanvasPreviewSource::File { path, mime, .. } => (mime, fs::read(path)?),
        CanvasPreviewSource::Inline { mime, bytes } => (mime, bytes),
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(AssetPreview {
        data_url: format!("data:{mime};base64,{encoded}"),
        preview_token: None,
        width: outcome.width,
        height: outcome.height,
        file_size_bytes: Some(outcome.file_size_bytes),
    })
}

pub fn indexed_paths(conn: &Connection) -> AppResult<HashSet<PathBuf>> {
    let mut stmt =
        conn.prepare("SELECT path FROM assets UNION ALL SELECT path FROM asset_index_exclusions")?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0).map(PathBuf::from))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub struct DiscoveredAsset {
    path: String,
    name: String,
    folder: String,
    size: i64,
}

pub fn scan_directory(
    root: &Path,
    indexed: &HashSet<PathBuf>,
) -> AppResult<(Vec<DiscoveredAsset>, usize)> {
    let root_error =
        |err| AppError::Invalid(format!("无法读取素材目录（{}）：{err}", root.display()));
    let root_entries = fs::read_dir(root).map_err(root_error)?;
    let canonical_root = root.canonicalize().map_err(root_error)?;
    let mut visited = HashSet::from([canonical_root.clone()]);
    let mut directories = vec![root_entries];
    let mut assets = Vec::new();
    let mut skipped = 0;

    while let Some(entries) = directories.pop() {
        for entry in entries {
            let Ok((entry, kind)) = entry.and_then(|entry| {
                let kind = entry.file_type()?;
                Ok((entry, kind))
            }) else {
                skipped += 1;
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                match path.canonicalize() {
                    Ok(target)
                        if target.starts_with(&canonical_root)
                            && visited.insert(target.clone()) =>
                    {
                        match fs::read_dir(&path) {
                            Ok(children) => directories.push(children),
                            Err(_) => skipped += 1,
                        }
                    }
                    Ok(_) => {}
                    Err(_) => skipped += 1,
                }
                continue;
            }
            if !kind.is_file() || indexed.contains(&path) {
                continue;
            }
            let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
                continue;
            };
            if !matches!(
                ext.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "gif"
            ) {
                continue;
            }
            match entry.metadata() {
                Ok(metadata) if metadata.len() > 0 => {
                    let folder = path
                        .parent()
                        .and_then(|parent| parent.strip_prefix(root).ok())
                        .map(|relative| relative.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    assets.push(DiscoveredAsset {
                        path: path.to_string_lossy().into_owned(),
                        name: entry.file_name().to_string_lossy().into_owned(),
                        folder,
                        size: metadata.len() as i64,
                    });
                }
                _ => skipped += 1,
            }
        }
    }
    Ok((assets, skipped))
}

pub fn register_discovered(conn: &Connection, images: Vec<DiscoveredAsset>) -> AppResult<usize> {
    if images.is_empty() {
        return Ok(0);
    }
    let indexed = indexed_paths(conn)?;
    let tx = conn.unchecked_transaction()?;
    let imported_at = now();
    let mut added = 0;
    {
        let mut insert = tx.prepare(
            "INSERT INTO assets (id, path, name, folder, size, imported_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(path) DO NOTHING",
        )?;
        for image in images {
            if !indexed.contains(Path::new(&image.path)) {
                added += insert.execute(params![
                    uuid::Uuid::new_v4().to_string(),
                    image.path,
                    image.name,
                    image.folder,
                    image.size,
                    imported_at
                ])?;
            }
        }
    }
    tx.commit()?;
    Ok(added)
}

// Keep metadata for files restored in place. Access errors do not prove deletion.
pub fn retain_available(items: &mut Vec<Asset>) {
    items.retain(|asset| {
        asset.deleted_at.is_some() || !matches!(Path::new(&asset.path).try_exists(), Ok(false))
    });
}

pub fn list(conn: &Connection, include_deleted: bool) -> AppResult<Vec<Asset>> {
    let sql = if include_deleted {
        "SELECT * FROM assets ORDER BY imported_at DESC, name ASC"
    } else {
        "SELECT * FROM assets WHERE deleted_at IS NULL ORDER BY imported_at DESC, name ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], row_to_asset)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Asset> {
    conn.query_row(
        "SELECT * FROM assets WHERE id = ?1",
        params![id],
        row_to_asset,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("素材 {id}")))
}

pub fn import(conn: &Connection, id: &str, input: AssetImportInput) -> AppResult<Asset> {
    import_with_project(conn, id, input, None)
}

fn import_with_project(conn: &Connection, id: &str, input: AssetImportInput, project_id: Option<&str>) -> AppResult<Asset> {
    let trimmed_path = input.path.trim();
    if trimmed_path.is_empty() {
        return Err(AppError::Invalid("素材路径不能为空".into()));
    }
    let file_path = Path::new(trimmed_path);
    let (size, width, height) = read_image_metadata(file_path)
        .map_err(|e| AppError::Invalid(format!("无法读取素材文件（{trimmed_path}）：{e}")))?;
    let default_name = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名素材")
        .to_string();
    let name = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_name)
        .to_string();
    let folder = input.folder.trim().to_string();

    if let Some(existing_id) = conn
        .query_row(
            "SELECT id FROM assets WHERE path = ?1",
            params![trimmed_path],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        conn.execute(
            "UPDATE assets
             SET name = ?2, folder = ?3, width = ?4, height = ?5, size = ?6, deleted_at = NULL, updated_at = ?7
             WHERE id = ?1",
            params![existing_id, name, folder, width, height, size, now()],
        )?;
        return get(conn, &existing_id);
    }

    let transaction = if conn.is_autocommit() { Some(conn.unchecked_transaction()?) } else { None };
    conn.execute(
        "INSERT INTO assets (id, path, name, folder, width, height, size, imported_at, deleted_at, collection_project_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
        params![id, trimmed_path, name, folder, width, height, size, now(), project_id],
    )?;
    conn.execute(
        "DELETE FROM asset_index_exclusions WHERE path = ?1",
        params![trimmed_path],
    )?;
    if let Some(tx) = transaction { tx.commit()?; }
    get(conn, id)
}

pub fn update(conn: &Connection, id: &str, input: AssetUpdateInput) -> AppResult<Asset> {
    if input.name.trim().is_empty() {
        return Err(AppError::Invalid("素材名称不能为空".into()));
    }
    let changed = conn.execute(
        "UPDATE assets SET name = ?2, folder = ?3, favorite = COALESCE(?4, favorite), updated_at = ?5 WHERE id = ?1",
        params![id, input.name.trim(), input.folder.trim(), input.favorite, now()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn list_folders(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT name FROM asset_folders UNION SELECT folder FROM assets WHERE folder <> '' AND deleted_at IS NULL",
    )?;
    let folders = stmt.query_map([], |row| row.get(0))?;
    Ok(folders.collect::<rusqlite::Result<_>>()?)
}

pub fn save_folder(conn: &Connection, name: &str, previous: Option<&str>) -> AppResult<()> {
    let name = name.trim().replace('/', "\\");
    let previous = previous.map(|value| value.trim().replace('/', "\\"));
    if name.split('\\').any(|part| part.trim().is_empty()) {
        return Err(AppError::Invalid("文件夹名称不能为空".into()));
    }
    if previous.as_ref() == Some(&name) {
        return Ok(());
    }
    let tx = conn.unchecked_transaction()?;
    let destination = format!("{name}\\");
    if list_folders(&tx)?.iter().any(|folder| {
        let folder = folder.replace('/', "\\");
        folder == name || folder.starts_with(&destination)
    }) {
        return Err(AppError::Invalid("已有同名文件夹".into()));
    }
    if let Some(previous) = previous {
        if previous.is_empty() || name.starts_with(&format!("{previous}\\")) {
            return Err(AppError::Invalid("请选择有效的目标文件夹".into()));
        }
        // Match complete path components, including literal % and _ in folder names.
        tx.execute(
            r"UPDATE assets SET folder = ?2 || substr(replace(folder, '/', '\'), length(?1) + 1), updated_at = ?3
              WHERE instr(replace(folder, '/', '\') || '\', ?1 || '\') = 1",
            params![previous, name, now()],
        )?;
        tx.execute(
            r"UPDATE asset_folders SET name = ?2 || substr(replace(name, '/', '\'), length(?1) + 1)
              WHERE instr(replace(name, '/', '\') || '\', ?1 || '\') = 1",
            params![previous, name],
        )?;
    }
    tx.execute("INSERT OR IGNORE INTO asset_folders (name) VALUES (?1)", [name])?;
    tx.commit()?;
    Ok(())
}

pub fn trash_folder(conn: &Connection, name: &str, ids: &[String]) -> AppResult<()> {
    let name = name.trim().replace('/', "\\");
    if !matches!(name.split_once('\\'), Some(("本地素材" | "local", sub)) if !sub.trim().is_empty()) {
        return Err(AppError::Invalid("请选择本地素材子文件夹".into()));
    }
    let tx = conn.unchecked_transaction()?;
    let changed = tx.execute(
        r"UPDATE assets SET deleted_at = ?1 WHERE deleted_at IS NULL
          AND instr(replace(folder, '/', '\') || '\', ?2 || '\') = 1
          AND id IN (SELECT value FROM json_each(?3))",
        params![now(), name, serde_json::json!(ids).to_string()],
    )?;
    if changed != ids.len() {
        return Err(AppError::State("文件夹内容已变化，请刷新后重试".into()));
    }
    tx.execute(
        r"DELETE FROM asset_folders WHERE instr(replace(name, '/', '\') || '\', ?1 || '\') = 1",
        [name],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn save_canvas_image(
    conn: &Connection,
    directory: &Path,
    source: &Path,
    folder: String,
    project_id: Option<&str>,
) -> AppResult<Asset> {
    let format = ImageReader::open(source)?.with_guessed_format()?.format();
    let extension = match format {
        Some(ImageFormat::Png) => "png",
        Some(ImageFormat::Jpeg) => "jpg",
        Some(ImageFormat::WebP) => "webp",
        Some(ImageFormat::Gif) => "gif",
        _ => return Err(AppError::Invalid("请选择 PNG、JPEG、WebP 或 GIF 图片".into())),
    };
    let (_, width, height) = read_image_metadata(source)?;
    if width.is_none() || height.is_none() {
        return Err(AppError::Invalid("无法读取图片尺寸".into()));
    }
    fs::create_dir_all(directory)?;
    let id = uuid::Uuid::new_v4().to_string();
    let destination = directory.join(format!("{id}.{extension}"));
    fs::copy(source, &destination).inspect_err(|_| { let _ = fs::remove_file(&destination); })?;
    let result = import_with_project(conn, &id, AssetImportInput {
        path: destination.to_string_lossy().into_owned(),
        name: source.file_name().map(|name| name.to_string_lossy().into_owned()),
        folder,
    }, project_id);
    if result.is_err() {
        let _ = fs::remove_file(destination);
    }
    result
}

pub fn move_collection_asset(conn: &Connection, id: &str, project_id: &str) -> AppResult<Asset> {
    // NULL follows canvas references. An empty ID explicitly selects the unassigned group.
    let changed = conn.execute(
        "UPDATE assets SET collection_project_id = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, project_id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn trash(conn: &Connection, id: &str) -> AppResult<Asset> {
    let changed = conn.execute(
        "UPDATE assets SET deleted_at = ?2 WHERE id = ?1",
        params![id, now()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn restore(conn: &Connection, id: &str) -> AppResult<Asset> {
    let changed = conn.execute(
        "UPDATE assets SET deleted_at = NULL WHERE id = ?1",
        params![id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn purge(conn: &Connection, id: &str) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO asset_index_exclusions (path) SELECT path FROM assets WHERE id = ?1",
        params![id],
    )?;
    let changed = tx.execute("DELETE FROM assets WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    Ok(tx.commit()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn tiny_png() -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(320, 240)
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap();
        bytes.into_inner()
    }

    #[test]
    #[ignore = "requires ffmpeg on PATH"]
    fn canvas_video_poster_reads_the_first_frame_and_bounds_its_size() {
        let path = std::env::temp_dir().join(format!("视频首帧-{}.mp4", uuid::Uuid::new_v4()));
        let status = Command::new("ffmpeg")
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=red:size=320x640:duration=0.2",
                "-f",
                "lavfi",
                "-i",
                "color=blue:size=320x640:duration=0.2",
                "-filter_complex",
                "[0:v][1:v]concat=n=2:v=1:a=0",
                "-c:v",
                "mpeg4",
                "-threads",
                "1",
            ])
            .arg(&path)
            .status()
            .unwrap();
        assert!(status.success());
        let preview = canvas_video_poster(&path);
        fs::remove_file(path).unwrap();
        let preview = preview.unwrap();
        assert_eq!((preview.width, preview.height), (192, 384));
        let encoded = preview
            .data_url
            .strip_prefix("data:image/jpeg;base64,")
            .unwrap();
        let bytes = base64::engine::general_purpose::STANDARD.decode(encoded).unwrap();
        let image = image::load_from_memory(&bytes).unwrap().to_rgb8();
        let [red, green, blue] = image.get_pixel(96, 192).0;
        assert!(red > 220 && green < 30 && blue < 30);
    }

    #[test]
    fn import_update_trash_restore_purge() {
        let dir = std::env::temp_dir().join(format!("xm-asset-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("商品图.png");
        std::fs::write(&file, tiny_png()).unwrap();

        let conn = open_in_memory().unwrap();
        let asset = import(
            &conn,
            "a1",
            AssetImportInput {
                path: file.to_string_lossy().into_owned(),
                name: None,
                folder: "美妆".into(),
            },
        )
        .unwrap();
        assert_eq!(asset.name, "商品图.png");
        assert_eq!(asset.folder, "美妆");
        assert_eq!(asset.width, Some(320));
        assert_eq!(asset.height, Some(240));

        let updated = update(
            &conn,
            "a1",
            AssetUpdateInput {
                name: "精华液主图".into(),
                folder: "护肤".into(),
                favorite: Some(true),
            },
        )
        .unwrap();
        assert_eq!(updated.name, "精华液主图");
        assert_eq!(updated.folder, "护肤");

        trash(&conn, "a1").unwrap();
        assert!(list(&conn, false).unwrap().is_empty());
        assert_eq!(list(&conn, true).unwrap().len(), 1);

        restore(&conn, "a1").unwrap();
        assert_eq!(list(&conn, false).unwrap().len(), 1);

        purge(&conn, "a1").unwrap();
        assert!(list(&conn, true).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn folder_actions_preserve_siblings_empty_subfolders_and_unconfirmed_assets() {
        let conn = open_in_memory().unwrap();
        conn.execute_batch(r"
            INSERT INTO assets (id, name, path, folder, imported_at) VALUES
                ('a','a','a.png','本地素材/图_%/商品',1),
                ('b','b','b.png','本地素材\图_%备份',1),
                ('c','c','c.png','本地素材\图12\商品',1);").unwrap();
        save_folder(&conn, "本地素材/图_%/空", None).unwrap();
        save_folder(&conn, "本地素材/商品集", Some(r"本地素材\图_%")).unwrap();
        assert!(list_folders(&conn).unwrap().contains(&r"本地素材\商品集\空".to_string()));
        assert_eq!(get(&conn, "a").unwrap().folder, r"本地素材\商品集\商品");
        assert_eq!(get(&conn, "b").unwrap().folder, r"本地素材\图_%备份");
        assert_eq!(get(&conn, "c").unwrap().folder, r"本地素材\图12\商品");
        assert!(trash_folder(&conn, "本地素材", &[]).is_err());
        assert!(trash_folder(&conn, "本地素材/商品集", &["a".into(), "b".into()]).is_err());
        assert!(get(&conn, "a").unwrap().deleted_at.is_none());
        trash_folder(&conn, "本地素材/商品集", &["a".into()]).unwrap();
        assert!(!list_folders(&conn).unwrap().iter().any(|folder| folder.contains("商品集")));
        restore(&conn, "a").unwrap();
        assert!(list_folders(&conn).unwrap().contains(&r"本地素材\商品集\商品".to_string()));
    }

    #[test]
    fn canvas_assets_keep_a_copy_and_can_rename_the_folder() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let original = root.join("画布结果.png");
        let destination = root.join("favorites");
        fs::write(&original, tiny_png()).unwrap();
        let conn = open_in_memory().unwrap();
        save_folder(&conn, "素材", None).unwrap();
        let asset = save_canvas_image(&conn, &destination, &original, "素材".into(), Some("people")).unwrap();
        assert_eq!(get(&conn, &asset.id).unwrap().collection_project_id.as_deref(), Some("people"));
        let moved = move_collection_asset(&conn, &asset.id, "landscape").unwrap();
        assert_eq!(moved.path, asset.path);
        assert_eq!(get(&conn, &asset.id).unwrap().collection_project_id.as_deref(), Some("landscape"));
        assert_eq!(move_collection_asset(&conn, &asset.id, "").unwrap().collection_project_id.as_deref(), Some(""));
        assert!(move_collection_asset(&conn, "missing", "people").is_err());
        assert_eq!(fs::read(&asset.path).unwrap(), fs::read(&original).unwrap());
        assert_ne!(Path::new(&asset.path), original);
        save_folder(&conn, "精选", Some("素材")).unwrap();
        assert_eq!(get(&conn, &asset.id).unwrap().folder, "精选");
        assert_eq!(list_folders(&conn).unwrap(), vec!["精选"]);
        assert!(save_folder(&conn, "精选", None).is_err());

        let nested_file = root.join("嵌套.png");
        fs::write(&nested_file, tiny_png()).unwrap();
        let nested = import(&conn, "nested-1", AssetImportInput {
            path: nested_file.to_string_lossy().into_owned(),
            name: None,
            folder: "本地素材\\ps相框\\图片".into(),
        }).unwrap();
        save_folder(&conn, "本地素材\\PS精选相框", Some("本地素材\\ps相框")).unwrap();
        assert_eq!(get(&conn, &nested.id).unwrap().folder, "本地素材\\PS精选相框\\图片");
        fs::remove_file(nested_file).unwrap();
        fs::remove_file(original).unwrap();
        assert!(Path::new(&asset.path).is_file());
        fs::remove_file(&asset.path).unwrap();
        fs::remove_dir(destination).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn external_deletion_hides_only_live_files_and_preserves_the_index() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let path = root.join("商品.png");
        fs::write(&path, tiny_png()).unwrap();
        let conn = open_in_memory().unwrap();
        let (images, _) = scan_directory(&root, &HashSet::new()).unwrap();
        register_discovered(&conn, images).unwrap();
        let visible = || {
            let mut items = list(&conn, true).unwrap();
            retain_available(&mut items);
            items
        };
        let original = visible().pop().unwrap();
        fs::remove_file(&path).unwrap();
        assert!(visible().is_empty());
        fs::write(&path, tiny_png()).unwrap();
        assert_eq!(visible(), vec![original.clone()]);
        trash(&conn, &original.id).unwrap();
        fs::remove_file(&path).unwrap();
        assert!(visible()[0].deleted_at.is_some());
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn directory_scan_preserves_existing_assets_and_removed_indexes() {
        let root = std::env::temp_dir().join(format!("xm-图片空间-{}", uuid::Uuid::new_v4()));
        let folder = root.join("素材 子目录");
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("商品图.PNG");
        fs::write(&path, tiny_png()).unwrap();
        fs::write(folder.join("空文件.png"), b"").unwrap();
        fs::write(root.join("说明.txt"), b"text").unwrap();

        let conn = open_in_memory().unwrap();
        let (images, skipped) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
        assert_eq!(skipped, 1);
        assert_eq!(register_discovered(&conn, images).unwrap(), 1);
        let asset = list(&conn, false).unwrap().pop().unwrap();
        assert_eq!(asset.folder, "素材 子目录");
        assert!(asset.size > 0);

        let thumbnail = preview(&path, true).unwrap();
        assert_eq!((thumbnail.width, thumbnail.height), (320, 240));
        let png = thumbnail
            .data_url
            .strip_prefix("data:image/png;base64,")
            .unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(png)
            .unwrap();
        let rendered = image::load_from_memory(&bytes).unwrap();
        assert_eq!((rendered.width(), rendered.height()), (256, 192));

        update(
            &conn,
            &asset.id,
            AssetUpdateInput {
                name: "已重命名".into(),
                folder: "自定义分类".into(),
                favorite: None,
            },
        )
        .unwrap();
        trash(&conn, &asset.id).unwrap();
        let (rescan, _) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
        assert_eq!(register_discovered(&conn, rescan).unwrap(), 0);
        let unchanged = get(&conn, &asset.id).unwrap();
        assert_eq!(unchanged.name, "已重命名");
        assert_eq!(unchanged.folder, "自定义分类");
        assert!(unchanged.deleted_at.is_some());

        let (stale_scan, _) = scan_directory(&root, &HashSet::new()).unwrap();
        purge(&conn, &asset.id).unwrap();
        assert_eq!(register_discovered(&conn, stale_scan).unwrap(), 0);
        let (rescan, _) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
        assert!(rescan.is_empty());
        assert!(path.is_file());
        import(
            &conn,
            "manual",
            AssetImportInput {
                path: path.to_string_lossy().into_owned(),
                name: None,
                folder: String::new(),
            },
        )
        .unwrap();
        assert_eq!(list(&conn, false).unwrap().len(), 1);
        assert!(scan_directory(&root.join("不存在"), &HashSet::new()).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn zoom_preview_keeps_long_image_detail_within_pixel_budget() {
        assert_eq!(canvas_preview_edge(1603, 39900, 1200), 1200);
        assert_eq!(canvas_preview_edge(1603, 39900, 16384), 16384);
        assert_eq!(canvas_preview_edge(39900, 1603, u32::MAX), 16384);
        assert_eq!(canvas_preview_edge(9480, 11283, u32::MAX), 4096);
        assert_eq!(canvas_preview_edge(1, u32::MAX, u32::MAX), 32768);

        let root = std::env::temp_dir().join(format!("xm-zoom-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("detail.png");
        image::GrayImage::from_pixel(256, 6400, image::Luma([60]))
            .save(&path)
            .unwrap();
        let cache = root.join("cache");
        let registry = PreviewRegistry::default();
        for (edge, expected) in [(1200, (48, 1200)), (4096, (164, 4096))] {
            let preview = canvas_preview_for_protocol(&path, &cache, edge, &registry).unwrap();
            assert_eq!((preview.width, preview.height), (256, 6400));
            let entry = registry.resolve(preview.preview_token.as_deref().unwrap()).unwrap();
            assert_eq!(image::image_dimensions(entry.path).unwrap(), expected);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn canvas_preview_preserves_original_dimensions_and_file_size() {
        let root = std::env::temp_dir().join(format!("xm-preview-{}", uuid::Uuid::new_v4()));
        let cache = root.join("cache");
        fs::create_dir_all(&root).unwrap();

        let small_path = root.join("small.png");
        image::RgbImage::from_pixel(32, 24, image::Rgb([220, 140, 80]))
            .save(&small_path)
            .unwrap();
        let small = canvas_preview(&small_path, &cache, 1024).unwrap();
        assert_eq!((small.width, small.height), (32, 24));
        assert_eq!(
            small.file_size_bytes,
            Some(fs::metadata(&small_path).unwrap().len())
        );

        let opaque_path = root.join("large-opaque.png");
        let mut opaque_img = image::RgbaImage::from_pixel(2400, 1600, image::Rgba([220, 140, 80, 255]));
        opaque_img.put_pixel(10, 10, image::Rgba([30, 60, 90, 255]));
        image::DynamicImage::ImageRgba8(opaque_img)
            .save_with_format(&opaque_path, ImageFormat::Png)
            .unwrap();

        let first = canvas_preview(&opaque_path, &cache, 1024).unwrap();
        assert_eq!((first.width, first.height), (2400, 1600));
        assert_eq!(
            first.file_size_bytes,
            Some(fs::metadata(&opaque_path).unwrap().len())
        );
        assert!(first.data_url.starts_with("data:image/jpeg;base64,"));
        let decoded = image::load_from_memory(
            &base64::engine::general_purpose::STANDARD
                .decode(first.data_url.strip_prefix("data:image/jpeg;base64,").unwrap())
                .unwrap(),
        )
        .unwrap();
        assert!(decoded.width() <= 1024 && decoded.height() <= 1024);

        let cached = canvas_preview(&opaque_path, &cache, 1024).unwrap();
        assert_eq!((cached.width, cached.height), (2400, 1600));
        assert_eq!(cached.file_size_bytes, first.file_size_bytes);
        assert_eq!(cached.data_url, first.data_url);

        let transparent_path = root.join("large-alpha.png");
        let mut alpha_img = image::RgbaImage::from_pixel(1600, 1600, image::Rgba([120, 200, 150, 255]));
        alpha_img.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
        image::DynamicImage::ImageRgba8(alpha_img)
            .save_with_format(&transparent_path, ImageFormat::Png)
            .unwrap();
        let alpha_preview = canvas_preview(&transparent_path, &cache, 1024).unwrap();
        assert_eq!((alpha_preview.width, alpha_preview.height), (1600, 1600));
        assert_eq!(
            alpha_preview.file_size_bytes,
            Some(fs::metadata(&transparent_path).unwrap().len())
        );
        assert!(alpha_preview.data_url.starts_with("data:image/png;base64,"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn canvas_preview_protocol_registers_tokens_without_base64_and_bounds_registry() {
        let root = std::env::temp_dir().join(format!("xm-proto-{}", uuid::Uuid::new_v4()));
        let cache = root.join("cache");
        fs::create_dir_all(&root).unwrap();
        let registry = PreviewRegistry::default();

        let small_path = root.join("small.png");
        image::RgbImage::from_pixel(48, 36, image::Rgb([180, 120, 90]))
            .save(&small_path)
            .unwrap();
        let small = canvas_preview_for_protocol(&small_path, &cache, 1024, &registry).unwrap();
        assert!(small.data_url.is_empty());
        let small_token = small.preview_token.as_deref().unwrap();
        assert!(small_token.ends_with(".png"));
        let resolved_small = registry.resolve(small_token).unwrap();
        assert_eq!(resolved_small.path, small_path);
        assert_eq!(resolved_small.mime, "image/png");

        let large_path = root.join("large.png");
        let mut large_img = image::RgbaImage::from_pixel(1800, 1200, image::Rgba([20, 80, 160, 255]));
        large_img.put_pixel(1, 1, image::Rgba([200, 10, 40, 255]));
        image::DynamicImage::ImageRgba8(large_img)
            .save_with_format(&large_path, ImageFormat::Png)
            .unwrap();
        let large = canvas_preview_for_protocol(&large_path, &cache, 1024, &registry).unwrap();
        assert!(large.data_url.is_empty());
        assert_eq!((large.width, large.height), (1800, 1200));
        let large_token = large.preview_token.as_deref().unwrap();
        let original = register_canvas_original(&large_path, &registry).unwrap();
        assert_ne!(original, large_token);
        assert_eq!(registry.resolve(&original).unwrap().path, large_path);
        assert_eq!(register_canvas_original(&large_path, &registry).unwrap(), original);
        assert!(large_token.ends_with(".jpg"));
        let resolved_large = registry.resolve(large_token).unwrap();
        assert!(resolved_large.path.starts_with(&cache));
        assert!(resolved_large.path.is_file());
        assert_eq!(resolved_large.mime, "image/jpeg");

        // 非法 token 必须被拒绝
        assert!(registry.resolve("../secret.png").is_none());
        assert!(registry.resolve("a/b.png").is_none());
        assert!(registry.resolve("").is_none());

        // 注册表容量上限淘汰最旧条目
        let bounded = PreviewRegistry::default();
        bounded.register_with_limit("a.jpg".into(), PreviewFileEntry { path: small_path.clone(), mime: "image/jpeg" }, 2);
        bounded.register_with_limit("b.jpg".into(), PreviewFileEntry { path: small_path.clone(), mime: "image/jpeg" }, 2);
        bounded.register_with_limit("a.jpg".into(), PreviewFileEntry { path: small_path.clone(), mime: "image/jpeg" }, 2);
        bounded.register_with_limit("c.jpg".into(), PreviewFileEntry { path: small_path, mime: "image/jpeg" }, 2);
        assert!(bounded.resolve("a.jpg").is_none());
        assert!(bounded.resolve("b.jpg").is_some());
        assert!(bounded.resolve("c.jpg").is_some());

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn canvas_preview_thumb_reuses_1200_cache_and_keeps_original_metadata() {
        let root = std::env::temp_dir().join(format!("xm-lod-{}", uuid::Uuid::new_v4()));
        let cache = root.join("cache");
        fs::create_dir_all(&root).unwrap();
        let registry = PreviewRegistry::default();

        let opaque_path = root.join("hero-4k.png");
        let mut opaque_img = image::RgbaImage::from_pixel(2400, 1600, image::Rgba([60, 120, 210, 255]));
        opaque_img.put_pixel(100, 100, image::Rgba([240, 80, 40, 255]));
        image::DynamicImage::ImageRgba8(opaque_img)
            .save_with_format(&opaque_path, ImageFormat::Png)
            .unwrap();
        let orig_size = fs::metadata(&opaque_path).unwrap().len();

        let full = canvas_preview_for_protocol(&opaque_path, &cache, 1200, &registry).unwrap();
        let thumb = canvas_preview_for_protocol(&opaque_path, &cache, 384, &registry).unwrap();
        assert_eq!((full.width, full.height), (2400, 1600));
        assert_eq!((thumb.width, thumb.height), (2400, 1600));
        assert_eq!(thumb.file_size_bytes, Some(orig_size));

        let full_entry = registry.resolve(full.preview_token.as_deref().unwrap()).unwrap();
        let thumb_entry = registry.resolve(thumb.preview_token.as_deref().unwrap()).unwrap();
        assert_ne!(full_entry.path, thumb_entry.path);
        assert_eq!(thumb_entry.mime, "image/jpeg");

        let thumb_decoded = image::open(&thumb_entry.path).unwrap();
        assert!(thumb_decoded.width() <= 384 && thumb_decoded.height() <= 384);
        assert_eq!((thumb_decoded.width(), thumb_decoded.height()), (384, 256));

        let alpha_path = root.join("sticker.png");
        let mut alpha_img = image::RgbaImage::from_pixel(1600, 1600, image::Rgba([100, 180, 120, 255]));
        alpha_img.put_pixel(5, 5, image::Rgba([0, 0, 0, 0]));
        image::DynamicImage::ImageRgba8(alpha_img)
            .save_with_format(&alpha_path, ImageFormat::Png)
            .unwrap();
        let _full_alpha = canvas_preview_for_protocol(&alpha_path, &cache, 1200, &registry).unwrap();
        let thumb_alpha = canvas_preview_for_protocol(&alpha_path, &cache, 384, &registry).unwrap();
        let alpha_entry = registry.resolve(thumb_alpha.preview_token.as_deref().unwrap()).unwrap();
        assert_eq!(alpha_entry.mime, "image/png");
        let alpha_decoded = image::open(&alpha_entry.path).unwrap();
        assert_eq!((alpha_decoded.width(), alpha_decoded.height()), (384, 384));

        fs::remove_dir_all(root).unwrap();
    }
}
