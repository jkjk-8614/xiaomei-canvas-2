use super::*;

pub(super) fn sanitize_export_folder(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == '.' || c == '_' || c.is_whitespace());
    if trimmed.is_empty() {
        return "未命名商品".into();
    }
    trimmed.chars().take(48).collect()
}

pub(super) fn commerce_export_directory(state: &AppState, kind: CommerceExportKind, folder_name: &str) -> PathBuf {
    let root = match kind {
        CommerceExportKind::Images | CommerceExportKind::DetailLong => {
            state.current_output_dir().join("上传素材").join("图片")
        }
        CommerceExportKind::Info
        | CommerceExportKind::SkuList
        | CommerceExportKind::Video
        | CommerceExportKind::Feedback => state.0.data_dir.join("outputs").join("commerce_exports"),
    };
    root.join(sanitize_export_folder(folder_name))
}

/// 将商品信息、SKU列表、主图、SKU图、详情图片、详情长图或视频安全导出到本地文件夹。
#[tauri::command]
pub async fn commerce_export_materials(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    input: CommerceExportInput,
) -> AppResult<CommerceExportResult> {
    let export_dir = commerce_export_directory(&state, input.kind, &input.folder_name);
    let development = app.config().build.dev_url.clone();

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommerceExportResult> {
        std::fs::create_dir_all(&export_dir)
            .map_err(|err| AppError::State(format!("创建商品导出目录失败：{err}")))?;

        let dir_path = export_dir.to_string_lossy().to_string();
        match input.kind {
            CommerceExportKind::Info | CommerceExportKind::SkuList | CommerceExportKind::Feedback => {
                let text = input.text_content.unwrap_or_default();
                if text.trim().is_empty() {
                    return Err(AppError::Invalid("当前暂无可导出的文本资料".into()));
                }
                let ext = match input
                    .file_ext
                    .as_deref()
                    .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
                    .as_deref()
                {
                    Some("csv") => "csv",
                    Some("md") => "md",
                    Some("txt") => "txt",
                    _ => match input.kind {
                        CommerceExportKind::Info => "md",
                        _ => "txt",
                    },
                };
                let feedback_file = format!(
                    "{}.{ext}",
                    sanitize_export_folder(input.prefix.as_deref().unwrap_or("用户反馈"))
                );
                let filename = match input.kind {
                    CommerceExportKind::Info => format!("商品信息.{ext}"),
                    CommerceExportKind::SkuList => format!("SKU规格列表.{ext}"),
                    CommerceExportKind::Feedback => feedback_file,
                    _ => format!("资料.{ext}"),
                };
                let target = export_dir.join(&filename);
                let payload = if input.utf8_bom.unwrap_or(ext == "csv") && !text.starts_with('\u{feff}') {
                    format!("\u{feff}{text}")
                } else {
                    text
                };
                std::fs::write(&target, payload.as_bytes())
                    .map_err(|err| AppError::State(format!("写入导出文件失败：{err}")))?;
                let file_str = target.to_string_lossy().to_string();
                Ok(CommerceExportResult {
                    dir_path,
                    files: vec![file_str],
                    count: 1,
                })
            }
            CommerceExportKind::Images | CommerceExportKind::DetailLong => {
                let raw_urls = input.urls.unwrap_or_default();
                let limit = if matches!(input.kind, CommerceExportKind::DetailLong) {
                    48
                } else {
                    60
                };
                let valid_urls: Vec<Url> = raw_urls
                    .into_iter()
                    .filter_map(|raw| Url::parse(raw.trim()).ok())
                    .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
                    .take(limit)
                    .collect();
                if valid_urls.is_empty() {
                    return Err(AppError::Invalid("当前暂无可下载的公开商品图片".into()));
                }

                let client = crate::network::blocking()
                    .timeout(Duration::from_secs(12))
                    .redirect(reqwest::redirect::Policy::limited(5))
                    .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
                    .build()
                    .map_err(|err| AppError::State(format!("初始化下载客户端失败：{err}")))?;

                let prefix = sanitize_export_folder(input.prefix.as_deref().unwrap_or("img"));
                let mut decoded = Vec::new();
                let mut saved = Vec::new();

                for (idx, url) in valid_urls.into_iter().enumerate() {
                    let Ok(resp) = client
                        .get(url)
                        .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                        .send()
                    else {
                        continue;
                    };
                    if !resp.status().is_success() || !is_public_fetch_url(resp.url(), None) {
                        continue;
                    }
                    let mut bytes = Vec::with_capacity(64 * 1024);
                    if resp
                        .take(MAX_IMAGE_DOWNLOAD_BYTES as u64)
                        .read_to_end(&mut bytes)
                        .is_err()
                        || bytes.is_empty()
                    {
                        continue;
                    }
                    let Ok(img) = image::load_from_memory(&bytes) else {
                        continue;
                    };
                    if matches!(input.kind, CommerceExportKind::DetailLong) {
                        decoded.push(img);
                    } else {
                        let path = export_dir.join(format!("{prefix}_{:02}.png", idx + 1));
                        img.save_with_format(&path, ImageFormat::Png)
                            .map_err(|err| AppError::State(format!("保存图片失败：{err}")))?;
                        saved.push(path.to_string_lossy().to_string());
                    }
                }

                if matches!(input.kind, CommerceExportKind::DetailLong) {
                    if decoded.is_empty() {
                        return Err(AppError::State("未能下载到可用的详情图用于拼接".into()));
                    }
                    let stitched = stitch_vertical_images(&decoded)?;
                    let path = export_dir.join("详情长图.png");
                    stitched
                        .save_with_format(&path, ImageFormat::Png)
                        .map_err(|err| AppError::State(format!("保存详情长图失败：{err}")))?;
                    let path_str = path.to_string_lossy().to_string();
                    return Ok(CommerceExportResult {
                        dir_path,
                        files: vec![path_str],
                        count: 1,
                    });
                }

                if saved.is_empty() {
                    return Err(AppError::State("未能下载到有效商品图片，请稍后重试".into()));
                }
                let count = saved.len();
                Ok(CommerceExportResult {
                    dir_path,
                    files: saved,
                    count,
                })
            }
            CommerceExportKind::Video => {
                let raw_urls = input.urls.unwrap_or_default();
                let valid_urls: Vec<Url> = raw_urls
                    .into_iter()
                    .filter_map(|raw| Url::parse(raw.trim()).ok())
                    .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
                    .take(4)
                    .collect();
                if valid_urls.is_empty() {
                    return Err(AppError::Invalid("当前商品页暂未检测到可下载视频".into()));
                }

                let client = crate::network::blocking()
                    .timeout(Duration::from_secs(20))
                    .redirect(reqwest::redirect::Policy::limited(5))
                    .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
                    .build()
                    .map_err(|err| AppError::State(format!("初始化视频下载客户端失败：{err}")))?;

                const MAX_VIDEO_BYTES: u64 = 64 * 1024 * 1024;
                let mut saved = Vec::new();
                for (idx, url) in valid_urls.iter().enumerate() {
                    if let Ok(resp) = client.get(url.clone()).send() {
                        if resp.status().is_success() && is_public_fetch_url(resp.url(), None) {
                            let mut bytes = Vec::with_capacity(256 * 1024);
                            if resp.take(MAX_VIDEO_BYTES).read_to_end(&mut bytes).is_ok()
                                && bytes.len() > 1024
                            {
                                let path = export_dir.join(format!("商品视频_{:02}.mp4", idx + 1));
                                if std::fs::write(&path, &bytes).is_ok() {
                                    saved.push(path.to_string_lossy().to_string());
                                }
                            }
                        }
                    }
                }
                if saved.is_empty() {
                    let link_file = export_dir.join("商品视频链接.txt");
                    let body = valid_urls
                        .iter()
                        .map(|u| u.as_str())
                        .collect::<Vec<_>>()
                        .join("\n");
                    std::fs::write(&link_file, body.as_bytes())
                        .map_err(|err| AppError::State(format!("保存视频链接失败：{err}")))?;
                    saved.push(link_file.to_string_lossy().to_string());
                }
                let count = saved.len();
                Ok(CommerceExportResult {
                    dir_path,
                    files: saved,
                    count,
                })
            }
        }
    })
    .await
    .map_err(|err| AppError::State(format!("商品导出任务中断：{err}")))?
}

pub(super) fn parse_webview_snapshot(raw_json: &str) -> AppResult<CommerceProductSnapshot> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(CommerceProductSnapshot::default());
    }
    if let Ok(parsed) = serde_json::from_str::<CommerceProductSnapshot>(trimmed) {
        return Ok(parsed);
    }
    // 兼容若被双层 JSON 字符串包裹的返回
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(parsed) = serde_json::from_str::<CommerceProductSnapshot>(&inner) {
            return Ok(parsed);
        }
    }
    Err(AppError::State("商品页面数据结构解析失败".into()))
}

#[derive(Clone, Copy)]
pub(super) struct StitchOptions {
    max_width: u32,
    max_height: u32,
}

pub(super) fn stitch_vertical_images_with_options(
    images: &[image::DynamicImage],
    options: StitchOptions,
) -> AppResult<(RgbaImage, bool)> {
    if images.is_empty() {
        return Err(AppError::Invalid("没有可拼接的图片".into()));
    }
    let valid: Vec<&image::DynamicImage> = images
        .iter()
        .filter(|img| img.width() > 0 && img.height() > 0)
        .collect();
    if valid.is_empty() {
        return Err(AppError::Invalid("未能解析有效商品图片".into()));
    }

    let base_w = valid
        .iter()
        .map(|img| img.width())
        .max()
        .unwrap_or(750)
        .clamp(320, options.max_width);

    // 先估算在 base_w 下的完整总高度；超限时优先整体等比缩放保留全部详情内容不截断腰斩
    let raw_total_h: f64 = valid
        .iter()
        .map(|img| {
            let (w, h) = img.dimensions();
            ((h as f64) * (base_w as f64) / (w as f64)).max(1.0)
        })
        .sum();

    let (target_w, scaled_down) = if raw_total_h > options.max_height as f64 {
        let ratio = (options.max_height as f64) / raw_total_h;
        let fitted_w = ((base_w as f64) * ratio).floor().max(320.0) as u32;
        (fitted_w, true)
    } else {
        (base_w, false)
    };

    let mut resized: Vec<RgbaImage> = Vec::with_capacity(valid.len());
    let mut total_h: u32 = 0;
    for img in valid {
        let (w, h) = img.dimensions();
        let scaled_h = (((h as f64) * (target_w as f64) / (w as f64)).round() as u32).max(1);
        if total_h.saturating_add(scaled_h) > options.max_height {
            let remaining = options.max_height.saturating_sub(total_h);
            if remaining >= 120 {
                let full = img
                    .resize_exact(target_w, scaled_h, FilterType::Triangle)
                    .to_rgba8();
                let cropped = image::imageops::crop_imm(&full, 0, 0, target_w, remaining).to_image();
                total_h += remaining;
                resized.push(cropped);
            }
            break;
        }
        resized.push(
            img.resize_exact(target_w, scaled_h, FilterType::Triangle)
                .to_rgba8(),
        );
        total_h += scaled_h;
    }

    if resized.is_empty() || total_h == 0 {
        return Err(AppError::Invalid("未能解析有效商品图片".into()));
    }

    let mut canvas = RgbaImage::new(target_w, total_h);
    let mut y = 0u32;
    for part in resized {
        let ph = part.height();
        canvas
            .copy_from(&part, 0, y)
            .map_err(|err| AppError::State(format!("拼接详情长图失败：{err}")))?;
        y += ph;
    }
    Ok((canvas, scaled_down))
}

pub(super) fn stitch_vertical_images(images: &[image::DynamicImage]) -> AppResult<RgbaImage> {
    let (img, _) = stitch_vertical_images_with_options(
        images,
        StitchOptions {
            max_width: MAX_STITCH_WIDTH_HD,
            max_height: MAX_STITCH_HEIGHT_HD,
        },
    )?;
    Ok(img)
}

fn download_public_images(
    raw_urls: Vec<String>,
    development: Option<&Url>,
    limit: usize,
) -> AppResult<Vec<(String, image::DynamicImage)>> {
    let valid_urls: Vec<Url> = raw_urls
        .into_iter()
        .filter_map(|raw| Url::parse(raw.trim()).ok())
        .filter(|parsed| is_public_fetch_url(parsed, development))
        .take(limit)
        .collect();
    if valid_urls.is_empty() {
        return Err(AppError::Invalid("当前商品页暂无可下载的公开图片链接".into()));
    }

    let client = crate::network::blocking()
        .timeout(Duration::from_secs(14))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
        .build()
        .map_err(|err| AppError::State(format!("初始化图片下载客户端失败：{err}")))?;

    let mut decoded = Vec::new();
    for target in valid_urls {
        let Ok(response) = client
            .get(target.clone())
            .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
            .send()
        else {
            continue;
        };
        if !response.status().is_success() || !is_public_fetch_url(response.url(), None) {
            continue;
        }
        let mut bytes = Vec::with_capacity(64 * 1024);
        if response
            .take(MAX_IMAGE_DOWNLOAD_BYTES as u64)
            .read_to_end(&mut bytes)
            .is_err()
            || bytes.is_empty()
        {
            continue;
        }
        if let Ok(img) = image::load_from_memory(&bytes) {
            decoded.push((target.to_string(), img));
        }
    }
    Ok(decoded)
}

/// 将详情图按高清无截断模式拼接为完整 PNG，并返回本地路径与实际像素尺寸，供弹窗预览或继续发送画布。
#[tauri::command]
pub async fn commerce_build_detail_long(
    app: AppHandle,
    urls: Vec<String>,
) -> AppResult<CommerceDetailLongPreview> {
    let development = app.config().build.dev_url.clone();
    let cache_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(browser_error)?
        .join("outputs")
        .join("commerce_cache");

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommerceDetailLongPreview> {
        std::fs::create_dir_all(&cache_dir)
            .map_err(|err| AppError::State(format!("创建商品图片缓存目录失败：{err}")))?;
        let downloaded = download_public_images(urls, development.as_ref(), 48)?;
        if downloaded.is_empty() {
            return Err(AppError::State("未能下载到可用的详情图，请稍后重试".into()));
        }
        let count = downloaded.len();
        let imgs: Vec<image::DynamicImage> = downloaded.into_iter().map(|(_, img)| img).collect();
        let (stitched, scaled) = stitch_vertical_images_with_options(
            &imgs,
            StitchOptions {
                max_width: MAX_STITCH_WIDTH_HD,
                max_height: MAX_STITCH_HEIGHT_HD,
            },
        )?;
        let (width, height) = stitched.dimensions();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let file_path = cache_dir.join(format!("detail_long_hd_{stamp}.png"));
        stitched
            .save_with_format(&file_path, ImageFormat::Png)
            .map_err(|err| AppError::State(format!("保存高清详情长图失败：{err}")))?;
        Ok(CommerceDetailLongPreview {
            path: file_path.to_string_lossy().to_string(),
            width,
            height,
            image_count: count,
            scaled,
        })
    })
    .await
    .map_err(|err| AppError::State(format!("拼接高清详情长图任务中断：{err}")))?
}

/// 将勾选的商品图片、高清详情长图或整理后的评价/问大家文本一键发送到指定小美画布。
#[tauri::command]
pub async fn commerce_send_assets_to_canvas(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    input: CommerceSendToCanvasInput,
) -> AppResult<CanvasProject> {
    let canvas_id = input.canvas_id.trim().to_string();
    if canvas_id.is_empty() {
        return Err(AppError::Invalid("请先选择目标画布".into()));
    }
    let stitch_long = input.stitch_long.unwrap_or(false);
    let group_as_gallery = input.group_as_gallery.unwrap_or(true);
    let has_prompt = input
        .prompt_text
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());
    let local_paths: Vec<String> = input
        .local_image_paths
        .unwrap_or_default()
        .into_iter()
        .filter(|p| !p.trim().is_empty() && PathBuf::from(p.trim()).is_file())
        .collect();
    if input.image_urls.is_empty() && local_paths.is_empty() && !has_prompt {
        return Err(AppError::Invalid("请至少选择一项图片或文本再发送到画布".into()));
    }

    let safe_title = sanitize_export_folder(&input.title);
    let dest_dir = state
        .current_output_dir()
        .join("上传素材").join("图片")
        .join(&safe_title);
    let development = app.config().build.dev_url.clone();
    let image_urls = input.image_urls;

    let prepared_images: Vec<(String, String)> =
        tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<(String, String)>> {
            let mut result: Vec<(String, String)> = Vec::new();

            if !image_urls.is_empty() {
                std::fs::create_dir_all(&dest_dir)
                    .map_err(|err| AppError::State(format!("创建商品画布素材目录失败：{err}")))?;
                let limit = if stitch_long { 48 } else { 30 };
                let downloaded = download_public_images(image_urls, development.as_ref(), limit)?;
                if stitch_long {
                    if downloaded.is_empty() {
                        return Err(AppError::State("未能下载到可用的详情图进行拼接".into()));
                    }
                    let imgs: Vec<image::DynamicImage> =
                        downloaded.into_iter().map(|(_, img)| img).collect();
                    let stitched = stitch_vertical_images(&imgs)?;
                    let stamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0);
                    let path = dest_dir.join(format!("详情长图_{stamp}.png"));
                    stitched
                        .save_with_format(&path, ImageFormat::Png)
                        .map_err(|err| AppError::State(format!("保存详情长图失败：{err}")))?;
                    result.push((
                        path.to_string_lossy().to_string(),
                        format!("{safe_title} · 详情长图"),
                    ));
                } else {
                    for (idx, (url, img)) in downloaded.into_iter().enumerate() {
                        let mut hasher = Sha256::new();
                        hasher.update(url.as_bytes());
                        let digest = format!("{:x}", hasher.finalize());
                        let path = dest_dir.join(format!("{safe_title}_{:02}_{}.png", idx + 1, &digest[..8]));
                        img.save_with_format(&path, ImageFormat::Png)
                            .map_err(|err| AppError::State(format!("保存商品图片失败：{err}")))?;
                        result.push((
                            path.to_string_lossy().to_string(),
                            format!("{safe_title}_{:02}", idx + 1),
                        ));
                    }
                }
            }

            for (idx, path) in local_paths.into_iter().enumerate() {
                let label = PathBuf::from(&path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{safe_title}_本地_{:02}", idx + 1));
                result.push((path, label));
            }
            Ok(result)
        })
        .await
        .map_err(|err| AppError::State(format!("准备画布素材任务中断：{err}")))??;

    if prepared_images.is_empty() && !has_prompt {
        return Err(AppError::State("未能获取到可发送到画布的有效素材".into()));
    }

    let conn = lock(&state)?;
    append_canvas_commerce_assets(
        &conn,
        &canvas_id,
        prepared_images,
        Some(input.title),
        group_as_gallery,
        input.prompt_text,
    )
}

/// 将商品主图或详情图 URL 安全下载到本地缓存目录；当 `stitch_long == true` 时自动纵向拼成一张详情页长图 PNG，
/// 返回可直接交给多模态对话或画布节点使用的本地文件路径列表。
#[tauri::command]
pub async fn commerce_prepare_reference_images(
    app: AppHandle,
    urls: Vec<String>,
    stitch_long: Option<bool>,
) -> AppResult<Vec<String>> {
    let stitch = stitch_long.unwrap_or(false);
    let max_count = if stitch { 32 } else { 6 };
    let development = app.config().build.dev_url.clone();
    let valid_urls: Vec<Url> = urls
        .into_iter()
        .filter_map(|raw| Url::parse(raw.trim()).ok())
        .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
        .take(max_count)
        .collect();

    if valid_urls.is_empty() {
        return Err(AppError::Invalid("当前商品页暂无可下载的公开图片链接".into()));
    }

    let cache_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(browser_error)?
        .join("outputs")
        .join("commerce_cache");

    tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<String>> {
        std::fs::create_dir_all(&cache_dir)
            .map_err(|err| AppError::State(format!("创建商品图片缓存目录失败：{err}")))?;

        let client = crate::network::blocking()
            .timeout(Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::limited(5))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
            .build()
            .map_err(|err| AppError::State(format!("初始化图片下载客户端失败：{err}")))?;

        let mut decoded_images = Vec::new();
        let mut saved_paths = Vec::new();

        for target in valid_urls {
            let Ok(response) = client
                .get(target.clone())
                .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                .send()
            else {
                continue;
            };
            if !response.status().is_success() || !is_public_fetch_url(response.url(), None) {
                continue;
            }
            let mut bytes = Vec::with_capacity(64 * 1024);
            if response
                .take(MAX_IMAGE_DOWNLOAD_BYTES as u64)
                .read_to_end(&mut bytes)
                .is_err()
                || bytes.is_empty()
            {
                continue;
            }
            let Ok(img) = image::load_from_memory(&bytes) else {
                continue;
            };
            if stitch {
                decoded_images.push(img);
            } else {
                let mut hasher = Sha256::new();
                hasher.update(target.as_str().as_bytes());
                let digest = format!("{:x}", hasher.finalize());
                let file_path = cache_dir.join(format!("main_{}.png", &digest[..16]));
                img.save_with_format(&file_path, ImageFormat::Png)
                    .map_err(|err| AppError::State(format!("保存商品图片失败：{err}")))?;
                saved_paths.push(file_path.to_string_lossy().to_string());
            }
        }

        if stitch {
            if decoded_images.is_empty() {
                return Err(AppError::State("未能下载到可用的详情图，请尝试手动导入或粘贴截图".into()));
            }
            let (stitched, _) = stitch_vertical_images_with_options(
                &decoded_images,
                StitchOptions {
                    max_width: MAX_STITCH_WIDTH_AI,
                    max_height: MAX_STITCH_HEIGHT_AI,
                },
            )?;
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let file_path = cache_dir.join(format!("detail_long_{stamp}.png"));
            stitched
                .save_with_format(&file_path, ImageFormat::Png)
                .map_err(|err| AppError::State(format!("保存详情页长图失败：{err}")))?;
            return Ok(vec![file_path.to_string_lossy().to_string()]);
        }

        if saved_paths.is_empty() {
            return Err(AppError::State("未能下载到可用的商品主图，请尝试手动导入或粘贴截图".into()));
        }
        Ok(saved_paths)
    })
    .await
    .map_err(|err| AppError::State(format!("商品图片下载任务中断：{err}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::DynamicImage;

    #[test]
    fn stitch_vertical_images_combines_heights_with_width_cap() {
        let img1 = DynamicImage::ImageRgba8(RgbaImage::new(400, 200));
        let img2 = DynamicImage::ImageRgba8(RgbaImage::new(800, 400));
        let out = stitch_vertical_images(&[img1, img2]).unwrap();
        assert_eq!(out.width(), 800);
        assert_eq!(out.height(), 800);
    }

    #[test]
    fn stitch_vertical_images_scales_down_instead_of_truncating_tall_pages() {
        // 4 张 1200x1000 在 max_height=2000 下应等比缩放到 600px 宽、总高 2000px，完整保留 4 张不腰斩
        let parts: Vec<DynamicImage> = (0..4)
            .map(|_| DynamicImage::ImageRgba8(RgbaImage::new(1200, 1000)))
            .collect();
        let (out, scaled) = stitch_vertical_images_with_options(
            &parts,
            StitchOptions {
                max_width: 1200,
                max_height: 2000,
            },
        )
        .unwrap();
        assert!(scaled);
        assert_eq!(out.width(), 600);
        assert_eq!(out.height(), 2000);
    }
}
