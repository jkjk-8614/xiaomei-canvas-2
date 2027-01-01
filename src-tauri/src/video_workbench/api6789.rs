use super::*;

pub(super) const SEEDANCE_PER_SECOND: &str = "seedance2.5（满血版-按秒）";

const MUSE_2: &str = "muse-video-2-稳定";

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

pub(super) fn canonical_6789_video_model(model: &str) -> Option<&'static str> {
    let trimmed = model.trim();
    if trimmed == SEEDANCE_PER_SECOND || trimmed == "seedance2.5(满血版-按秒)" {
        return Some(SEEDANCE_PER_SECOND);
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "happywan" => Some("Happywan"),
        "magi2" => Some("Magi2"),
        "minimax-h3" => Some("minimax-h3"),
        MUSE_2 => Some(MUSE_2),
        "muse-video" => Some("muse-video"),
        _ => None,
    }
}

pub(super) fn uses_6789_videos(base: &str, model: &str) -> bool {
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
        "Magi2" | MUSE_2 => (5, 5),
        SEEDANCE_PER_SECOND => (10, 10),
        _ => (0, 0),
    };
    let mut media_order = Vec::new();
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
            return Err("6789 临时图床不支持此格式，请使用 PNG、JPEG、WebP、MP4、MOV、WebM、MP3、WAV 或 M4A".into());
        }
        if model == MUSE_2 {
            media_order.push(if mime.starts_with("image/") { ("image", images.len()) }
                else if mime.starts_with("audio/") { ("audio", sounds.len()) }
                else { ("video", clips.len()) });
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
        if !(model == MUSE_2 || (model == "Happywan" && sounds.is_empty())) || !clips.is_empty()
            || !matches!((mode.as_str(), images.len()), (Some("first"), 1) | (Some("both"), 2))
        {
            return Err(format!("6789 {model} 需要首帧，尾帧可选，请检查帧数和参考素材"));
        }
    }
    if job.image_paths.is_empty() { return Ok(()); }
    let hint = format!("{model} 需要 HTTPS 素材直链，请配置图床或自有 HTTPS 公网地址");
    if uploader.is_none() && !prefix.trim().starts_with("https://") { return Err(hint); }
    let https = |s: &str| reqwest::Url::parse(s).is_ok_and(|url| url.scheme() == "https" && url.host().is_some());
    let mut muse_links = std::collections::HashMap::new();
    if !images.is_empty() {
        let links = video_image_references(&images, prefix, uploader)?;
        if !links.iter().all(|link| https(link)) { return Err(hint); }
        for (index, link) in links.iter().enumerate() {
            check(link, index)?;
        }
        if frame.is_some() && model != MUSE_2 {
            body["first_frame_image"] = links[0].clone().into();
            if let Some(last) = links.get(1) { body["last_frame_image"] = last.clone().into(); }
            return Ok(());
        }
        match model {
            MUSE_2 => { muse_links.insert("image", links); }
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
        if model == MUSE_2 {
            muse_links.insert(if kind == "audios" { "audio" } else { "video" }, links);
            continue;
        }
        let key = if model == SEEDANCE_PER_SECOND { format!("reference_{kind}") } else { kind.into() };
        body[key] = links.into();
    }
    if model == MUSE_2 {
        let inputs: Vec<_> = media_order.into_iter().map(|(kind, index)| {
            let role = match kind {
                "audio" => "audio_reference",
                "image" if frame.is_some() && index == 0 => "first_frame",
                "image" if frame.is_some() => "last_frame",
                _ => "reference",
            };
            let url = &muse_links[kind][index];
            serde_json::json!({"kind":kind, "role":role, "url":url})
        }).collect();
        body["media_inputs"] = inputs.into();
    }
    Ok(())
}

pub(super) fn video_6789_request(
    client: &reqwest::blocking::Client,
    base: &str,
    key: &str,
    job: &VideoWorkbenchJob,
    prefix: &str,
    uploader: Option<&crate::media_storage::MediaUploader>,
    check: ImageCheck<'_>,
) -> Result<reqwest::blocking::RequestBuilder, String> {
    let raw_model = job.model.as_str();
    let model = canonical_6789_video_model(raw_model)
        .ok_or_else(|| format!("未知的 6789 视频型号：{raw_model}"))?;
    let seconds = match job.params.get("duration") {
        Some(value) if model == MUSE_2 => value.as_u64().ok_or("Muse Video 2 时长必须为 4–30 的整数秒")?,
        value => value.and_then(|v| v.as_u64()).unwrap_or(10),
    };
    let ratio = job.params["ratio"].as_str().unwrap_or(if model == MUSE_2 { "16:9" } else { "9:16" });
    let (min, max, limit, prompt_limit) = match model {
        "Happywan" => (2, 45, 50, None),
        "Magi2" => (4, 15, 10, Some(20_000)),
        "minimax-h3" => (5, 15, 9, None),
        MUSE_2 => (4, 30, 20, None),
        "muse-video" => (1, 10, 8, Some(15_000)),
        SEEDANCE_PER_SECOND => (5, 30, 30, None),
        _ => return Err(format!("未知的 6789 视频型号：{raw_model}")),
    };
    let valid_ratio = match model {
        MUSE_2 => matches!(ratio, "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "3:2" | "2:3" | "21:9"),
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
        "model": model, "prompt": job.prompt,
    });
    body[if model == MUSE_2 { "duration_seconds" } else { "seconds" }] = seconds.into();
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
        if model == MUSE_2 {
            body["resolution"] = "720p".into();
            body["generate_audio"] = true.into();
        } else if model == "muse-video" {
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
