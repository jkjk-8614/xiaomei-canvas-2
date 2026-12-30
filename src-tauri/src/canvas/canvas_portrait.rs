use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use base64::Engine;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::{
    canvas_nodes::worker,
    commands::AppState,
    error::{AppError, AppResult},
};

struct PortraitModelSpec {
    filename: &'static str,
    label: &'static str,
    url: &'static str,
    size: usize,
    sha256: &'static str,
}

const FACE_MODEL: PortraitModelSpec = PortraitModelSpec {
    filename: "face_landmarker.task",
    label: "人脸关键点模型",
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    size: 3_758_596,
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
};

const POSE_MODEL: PortraitModelSpec = PortraitModelSpec {
    filename: "pose_landmarker_lite.task",
    label: "人体姿态关键点模型",
    url: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
    size: 5_777_746,
    sha256: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
};

const MAX_PORTRAIT_IMAGE_BYTES: usize = 80 * 1024 * 1024;
static MODEL_DOWNLOAD_LOCK: Mutex<()> = Mutex::new(());

fn model_spec(kind: &str) -> AppResult<&'static PortraitModelSpec> {
    match kind {
        "face" => Ok(&FACE_MODEL),
        "pose" => Ok(&POSE_MODEL),
        _ => Err(AppError::Invalid(format!("不支持的人像模型类型：{kind}"))),
    }
}

fn valid_model_bytes(spec: &PortraitModelSpec, bytes: &[u8]) -> bool {
    bytes.len() == spec.size && format!("{:x}", Sha256::digest(bytes)) == spec.sha256
}

fn read_cached_model(cache_dir: &Path, spec: &PortraitModelSpec) -> Option<Vec<u8>> {
    let path = cache_dir.join(spec.filename);
    if fs::metadata(&path).is_ok_and(|info| info.len() == spec.size as u64) {
        if let Ok(bytes) = fs::read(&path) {
            if valid_model_bytes(spec, &bytes) {
                return Some(bytes);
            }
        }
    }
    None
}

fn load_or_download_model(data_dir: &Path, kind: &str) -> AppResult<Vec<u8>> {
    let spec = model_spec(kind)?;
    let cache_dir = data_dir.join("models").join("portrait");
    fs::create_dir_all(&cache_dir)?;

    if let Some(bytes) = read_cached_model(&cache_dir, spec) {
        return Ok(bytes);
    }

    let _guard = MODEL_DOWNLOAD_LOCK
        .lock()
        .map_err(|err| AppError::State(err.to_string()))?;

    if let Some(bytes) = read_cached_model(&cache_dir, spec) {
        return Ok(bytes);
    }

    let response = crate::network::blocking()
        .timeout(Duration::from_secs(120))
        .user_agent("xiaomei-canvas")
        .build()
        .and_then(|client| client.get(spec.url).send())
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|err| {
            AppError::State(format!(
                "{}下载失败，请检查网络连接或代理设置：{err}",
                spec.label
            ))
        })?;

    let mut bytes = Vec::with_capacity(spec.size);
    response
        .take(spec.size as u64 + 1)
        .read_to_end(&mut bytes)?;

    if !valid_model_bytes(spec, &bytes) {
        return Err(AppError::State(format!(
            "{}校验失败，请重试下载。",
            spec.label
        )));
    }

    let path = cache_dir.join(spec.filename);
    let partial = cache_dir.join(format!("{}.part", uuid::Uuid::new_v4()));
    fs::write(&partial, &bytes)?;
    if let Err(err) = fs::rename(&partial, &path) {
        let _ = fs::remove_file(&partial);
        return Err(err.into());
    }
    Ok(bytes)
}

fn decode_portrait_image(data: &str) -> AppResult<(&'static str, Vec<u8>)> {
    let (mime, encoded) = data
        .split_once(";base64,")
        .ok_or_else(|| AppError::Invalid("无法读取精修图片数据".into()))?;
    if encoded.len() > MAX_PORTRAIT_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err(AppError::Invalid("精修图片超过 80 MB 上限".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| AppError::Invalid("精修图片编码无效".into()))?;
    if bytes.is_empty() || bytes.len() > MAX_PORTRAIT_IMAGE_BYTES {
        return Err(AppError::Invalid("精修图片大小无效或超过 80 MB 上限".into()));
    }
    let extension = match mime {
        "data:image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
        "data:image/jpeg" if bytes.starts_with(b"\xff\xd8\xff") => "jpg",
        "data:image/webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            "webp"
        }
        _ => return Err(AppError::Invalid("仅支持保存 PNG、JPEG 或 WebP 格式".into())),
    };
    Ok((extension, bytes))
}

fn sanitize_stem(source_name: Option<&str>) -> String {
    let raw = source_name
        .and_then(|name| Path::new(name).file_stem())
        .and_then(|stem| stem.to_str())
        .unwrap_or("人像");
    let cleaned: String = raw
        .chars()
        .filter(|ch| !matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') && !ch.is_control())
        .take(40)
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "人像".to_string()
    } else {
        trimmed.to_string()
    }
}

fn write_portrait_output(
    output_root: &Path,
    data: &str,
    source_name: Option<&str>,
) -> AppResult<PathBuf> {
    let (extension, bytes) = decode_portrait_image(data)?;
    let directory = output_root.join("生成素材").join("人像精修");
    fs::create_dir_all(&directory)?;
    let stem = sanitize_stem(source_name);
    let suffix = &uuid::Uuid::new_v4().simple().to_string()[..8];
    let path = directory.join(format!("{stem}_精修_{suffix}.{extension}"));
    fs::write(&path, bytes)?;
    Ok(path)
}

#[tauri::command]
pub async fn read_canvas_portrait_model(
    state: State<'_, AppState>,
    kind: String,
) -> AppResult<tauri::ipc::Response> {
    let data_dir = state.0.data_dir.clone();
    let bytes = worker(move || load_or_download_model(&data_dir, &kind)).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn save_canvas_portrait_image(
    state: State<'_, AppState>,
    data: String,
    source_name: Option<String>,
) -> AppResult<String> {
    let output_root = state.current_output_dir();
    worker(move || {
        let path = write_portrait_output(&output_root, &data, source_name.as_deref())?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_spec_lookup_rejects_unknown_kind() {
        assert_eq!(model_spec("face").unwrap().filename, "face_landmarker.task");
        assert_eq!(
            model_spec("pose").unwrap().filename,
            "pose_landmarker_lite.task"
        );
        assert!(model_spec("hand").is_err());
    }

    #[test]
    fn valid_model_bytes_checks_length_and_digest() {
        let sample = PortraitModelSpec {
            filename: "sample.task",
            label: "示例模型",
            url: "https://example.invalid/sample.task",
            size: 5,
            sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
        };
        assert!(valid_model_bytes(&sample, b"hello"));
        assert!(!valid_model_bytes(&sample, b"hell!"));
        assert!(!valid_model_bytes(&sample, b"hello!"));
    }

    #[test]
    fn decode_and_write_portrait_image_validates_magic_and_persists_file() {
        let png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        let data_url = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(png_bytes)
        );
        let (ext, decoded) = decode_portrait_image(&data_url).unwrap();
        assert_eq!(ext, "png");
        assert_eq!(decoded, png_bytes);

        let wrong_magic = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(b"not-a-png")
        );
        assert!(decode_portrait_image(&wrong_magic).is_err());
        assert!(decode_portrait_image("invalid").is_err());

        let temp_root = std::env::temp_dir().join(format!("xm-portrait-{}", uuid::Uuid::new_v4()));
        let saved = write_portrait_output(&temp_root, &data_url, Some("C:\\demo\\模特:01?.jpg")).unwrap();
        assert!(saved.is_file());
        let name = saved.file_name().unwrap().to_string_lossy();
        assert!(name.starts_with("模特01_精修_"));
        assert!(name.ends_with(".png"));
        assert_eq!(fs::read(&saved).unwrap(), png_bytes);
        let _ = fs::remove_dir_all(&temp_root);
    }
}
