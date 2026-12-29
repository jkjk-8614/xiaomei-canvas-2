use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{BufReader, Cursor};
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::process::Command;
use std::sync::{Mutex, RwLock};
use std::time::UNIX_EPOCH;

use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::{ImageDecoder, ImageFormat, ImageReader, metadata::Orientation};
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

pub(crate) fn display_geometry(
    reader: ImageReader<BufReader<File>>,
) -> image::ImageResult<((u32, u32), Orientation)> {
    let mut decoder = reader.into_decoder()?;
    let (w, h) = decoder.dimensions();
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let size = match orientation {
        Orientation::Rotate90 | Orientation::Rotate270
        | Orientation::Rotate90FlipH | Orientation::Rotate270FlipH => (h, w),
        _ => (w, h),
    };
    Ok((size, orientation))
}

fn read_image_metadata(path: &Path) -> std::io::Result<(i64, Option<i64>, Option<i64>)> {
    let file = File::open(path)?;
    let size = file.metadata()?.len() as i64;
    let reader = ImageReader::new(BufReader::new(file)).with_guessed_format()?;
    let (width, height) = match display_geometry(reader) {
        Ok(((width, height), _)) => (Some(i64::from(width)), Some(i64::from(height))),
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

const BUCKETS: [&str; 3] = ["生成素材", "上传素材", "本地素材"];
const MEDIA: [(&str, &[&str]); 3] = [
    ("图片", &["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "svg"]),
    ("视频", &["mp4", "mov", "webm", "mkv", "avi", "m4v"]),
    ("音频", &["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus"]),
];

pub(crate) fn media_extensions() -> Vec<&'static str> {
    MEDIA.iter().flat_map(|(_, extensions)| extensions.iter().copied()).collect()
}

fn media_folder(extension: &str) -> Option<&'static str> {
    MEDIA.iter().find(|(_, extensions)| extensions.contains(&extension.to_ascii_lowercase().as_str()))
        .map(|(folder, _)| *folder)
}

pub(crate) fn ensure_layout(root: &Path) -> std::io::Result<()> {
    for bucket in BUCKETS {
        for (kind, _) in MEDIA {
            fs::create_dir_all(root.join(bucket).join(kind))?;
        }
    }
    Ok(())
}

pub(crate) fn import_to_library(
    conn: &Connection, root: &Path, id: &str, mut input: AssetImportInput,
) -> AppResult<Asset> {
    let bucket = input.folder.split(['/', '\\']).next().unwrap_or_default();
    if !BUCKETS.contains(&bucket) {
        return import(conn, id, input);
    }
    let source = PathBuf::from(input.path.trim());
    let extension = source.extension().and_then(|s| s.to_str()).unwrap_or_default();
    let kind = media_folder(extension)
        .ok_or_else(|| AppError::Invalid("请选择图片、视频或音频文件".into()))?;
    let directory = root.join(bucket).join(kind);
    if source.starts_with(&directory) {
        return import(conn, id, input);
    }
    let mut file = File::open(&source)?;
    fs::create_dir_all(&directory)?;
    let destination = directory.join(format!("{id}.{extension}"));
    let mut target = File::create_new(&destination)?;
    let source_name = source.file_name().map(|name| name.to_string_lossy().into_owned());
    let result = (|| {
        std::io::copy(&mut file, &mut target)?;
        drop(target);
        if input.name.as_deref().is_none_or(|name| name.trim().is_empty()) {
            input.name = source_name;
        }
        input.path = destination.to_string_lossy().into_owned();
        import(conn, id, input)
    })();
    if result.is_err() {
        let _ = fs::remove_file(destination);
    }
    result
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

mod previews;
pub use previews::*;

mod scan;
pub use scan::*;

mod folders;
pub use folders::*;

#[cfg(test)]
mod tests;
