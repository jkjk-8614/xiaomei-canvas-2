use super::*;

pub fn canvas_video_poster(path: &Path) -> AppResult<AssetPreview> {
    let format = match path
        .extension()
        .and_then(|part| part.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("mp4" | "mov" | "m4v") => "mov",
        Some("avi") => "avi",
        Some("webm" | "mkv") => "matroska",
        _ => return Err(AppError::Invalid("请选择视频文件".into())),
    };
    if !fs::metadata(path)?.is_file() {
        return Err(AppError::Invalid("请选择视频文件".into()));
    }
    static RENDERING: Mutex<()> = Mutex::new(());
    let _permit = RENDERING.lock().unwrap_or_else(|err| err.into_inner());
    let mut ffmpeg = crate::video_tools::command("ffmpeg");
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
    let ((width, height), orientation) =
        display_geometry(ImageReader::open(path)?.with_guessed_format()?).map_err(render_error)?;
    let image = reader.decode().map_err(render_error)?;
    let mut bytes = Cursor::new(Vec::new());
    let mut scaled = image.thumbnail(edge, edge);
    scaled.apply_orientation(orientation);
    scaled
        .write_to(&mut bytes, ImageFormat::Png)
        .map_err(render_error)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes.into_inner());
    Ok(AssetPreview {
        data_url: format!("data:image/png;base64,{encoded}"),
        preview_token: None,
        width,
        height,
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

fn preview_cache_key(path: &Path, size: u64, mtime_nanos: u128, max_edge: u32, orientation: Orientation) -> String {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut hasher = Sha256::new();
    hasher.update(canonical.to_string_lossy().as_bytes());
    hasher.update(b"|");
    hasher.update(size.to_le_bytes());
    hasher.update(mtime_nanos.to_le_bytes());
    hasher.update(max_edge.to_le_bytes());
    if orientation != Orientation::NoTransforms {
        hasher.update([orientation.to_exif()]);
    }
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

// Zoom previews use power-of-two levels. Allow a longer edge on tall or wide
// images while keeping the decoded RGBA surface within 64 MiB.
pub(super) fn canvas_preview_edge(width: u32, height: u32, requested: u32) -> u32 {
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
    orientation: Orientation,
) -> image::ImageResult<(image::DynamicImage, Orientation)> {
    // 缩略档位优先复用已存在的 1200px 缓存，避免重新解码 4K 原图。
    if max_edge < FULL_PREVIEW_EDGE {
        let full_key = preview_cache_key(path, file_size, mtime_nanos, FULL_PREVIEW_EDGE, orientation);
        for ext in ["jpg", "png"] {
            let candidate = cache_dir.join(format!("{full_key}.{ext}"));
            if is_non_empty_file(&candidate)
                && let Ok(decoded) = decode_image_with_limits(&candidate)
            {
                // The cached pixels already have the source orientation applied.
                return Ok((decoded, Orientation::NoTransforms));
            }
        }
    }
    if large_png && let Some(preview) = png_preview::read_scaled(path, max_edge)? {
        return Ok((preview, orientation));
    }
    Ok((decode_image_with_limits(path)?, orientation))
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
    let key = preview_cache_key(path, size, modified, 0, Orientation::NoTransforms);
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
    let ((orig_w, orig_h), orientation) = display_geometry(reader).map_err(render_error)?;
    let max_edge = canvas_preview_edge(orig_w, orig_h, max_edge);
    let key = preview_cache_key(path, file_size, mtime_nanos, max_edge, orientation);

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
    let (decoded, pending_orientation) = decode_preview_source(path, cache_dir, file_size, mtime_nanos, max_edge, large_png, orientation)
        .map_err(render_error)?;
    let mut resized = if decoded.width() > max_edge || decoded.height() > max_edge {
        decoded.resize(max_edge, max_edge, image::imageops::FilterType::Triangle)
    } else {
        decoded
    };

    resized.apply_orientation(pending_orientation);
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
