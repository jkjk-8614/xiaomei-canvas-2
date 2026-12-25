use super::*;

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

pub(super) fn save_native_layers(parts: Vec<Vec<u8>>, size: [u32; 2], dir: &Path) -> AppResult<Vec<LayerOutput>> {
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
