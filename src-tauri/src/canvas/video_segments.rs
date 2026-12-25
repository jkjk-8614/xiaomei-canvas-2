use super::*;

fn detect_cuts(source: &Path) -> AppResult<Vec<f64>> {
    let info = probe_video(source)?;
    let out = tool("ffmpeg")
        .args(["-nostdin", "-i"]).arg(clean_cli_path(&source.canonicalize()?))
        .args(["-map","0:v:0","-an","-vf",
            "setpts=PTS-STARTPTS,scale=320:-2,format=yuv420p,select='gt(scene,0.30)',metadata=print:file=-",
            "-f","null","-"])
        .output().map_err(|_| AppError::Invalid("本地切镜需要 FFmpeg".into()))?;
    if !out.status.success() {
        return Err(AppError::Invalid(
            "检测剪辑点失败，请检查视频编码或切换单次分析".into(),
        ));
    }
    let mut cuts = vec![0.0];
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if let Some(t) = line
            .split_once("pts_time:")
            .and_then(|(_, v)| v.trim().parse::<f64>().ok())
            && t - cuts.last().unwrap() >= 0.24
            && info.duration_seconds - t >= 0.24
        {
            cuts.push(t);
        }
    }
    cuts.push(info.duration_seconds);
    Ok(cuts)
}

#[tauri::command]
pub async fn canvas_video_cuts(path: String) -> AppResult<Vec<f64>> {
    worker(move || detect_cuts(Path::new(&path))).await
}

fn segment(source: &Path, cache: &Path, times: &[f64], mode: &str) -> AppResult<String> {
    let info = probe_video(source)?;
    let source = clean_cli_path(&source.canonicalize()?);
    let valid_count = match mode {
        "sheet" => (2..=9).contains(&times.len()),
        "frame" | "clip" | "preview" => times.len() == 2,
        _ => false,
    };
    if !valid_count
        || times
            .iter()
            .any(|t| !t.is_finite() || *t < 0. || *t > info.duration_seconds + 0.02)
        || times.windows(2).any(|p| p[1] <= p[0])
    {
        return Err(AppError::Invalid(
            "镜头时间超出原片范围，请检查起止时间".into(),
        ));
    }
    let metadata = source.metadata()?;
    let key = Sha256::digest(format!(
        "v2-{source:?}-{}-{:?}-{mode}-{times:?}",
        metadata.len(),
        metadata.modified()?
    ));
    let ext = if matches!(mode, "sheet" | "frame") {
        "jpg"
    } else {
        "mp4"
    };
    fs::create_dir_all(cache)?;
    let path = cache.join(format!("{key:x}.{ext}"));
    if path.is_file() {
        return Ok(path.to_string_lossy().into_owned());
    }
    let tmp = cache.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
    let start = times[0];
    let duration = times[1] - start;
    if mode == "sheet" {
        let (w, h) = if info.width >= info.height {
            (512, 288)
        } else {
            (288, 512)
        };
        let filter = format!(
            "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2"
        );
        let mut image = image::RgbImage::new(w * 3, h * (times.len() - 1) as u32);
        for (i, p) in times.windows(2).enumerate() {
            let span = p[1] - p[0];
            let margin = (1.5 / info.fps.unwrap_or(24.).max(1.)).min(span / 4.);
            for (j, t) in [p[0], p[0] + span / 2., p[1] - margin]
                .into_iter()
                .enumerate()
            {
                let tile = extract_frame(&source, t, p[0], w, h, &filter)?;
                image::imageops::replace(
                    &mut image,
                    &tile,
                    (j as u32 * w).into(),
                    (i as u32 * h).into(),
                );
            }
        }
        image
            .save(&tmp)
            .map_err(|_| AppError::Invalid("保存分镜采样图失败".into()))?;
    } else {
        let mut cmd = tool("ffmpeg");
        let seek = if mode == "frame" {
            start + duration / 2.
        } else {
            start
        };
        // Seek near the cut, then decode to the requested timestamp before encoding.
        let preroll = seek.min(2.0);
        cmd.args(["-nostdin", "-ss", &format!("{:.6}", seek - preroll), "-i"])
            .arg(&source)
            .args(["-ss", &format!("{preroll:.6}"), "-map", "0:v:0"]);
        if mode == "frame" {
            cmd.args(["-t", &format!("{:.6}", times[1] - seek), "-frames:v", "1", "-q:v", "2"]);
        } else {
            let filter = if mode == "preview" {
                "scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2"
            } else {
                "pad=ceil(iw/2)*2:ceil(ih/2)*2"
            };
            cmd.args([
                "-t",
                &format!("{duration:.6}"),
                "-map",
                "0:a:0?",
                "-vf",
                filter,
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
            ]);
        }
        let result = cmd.arg(&tmp).output();
        if !result.is_ok_and(|o| o.status.success()) || !tmp.metadata().is_ok_and(|m| m.len() > 0) {
            let _ = fs::remove_file(&tmp);
            return Err(AppError::Invalid(
                "提取镜头失败，请检查 FFmpeg 和时间范围".into(),
            ));
        }
    }
    if let Err(e) = fs::rename(&tmp, &path) {
        let _ = fs::remove_file(&tmp);
        if !path.is_file() {
            return Err(e.into());
        }
    }
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn canvas_video_segment(
    state: State<'_, AppState>,
    path: String,
    times: Vec<f64>,
    mode: String,
) -> AppResult<String> {
    let cache = state.0.data_dir.join("video-segments");
    worker(move || segment(Path::new(&path), &cache, &times, &mode)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cuts_and_exports() {
        if Command::new("ffmpeg").arg("-version").output().is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("test.mp4");
        assert!(Command::new("ffmpeg").args(["-loglevel","error","-f","lavfi","-i","color=black:s=160x90:d=1[b];color=white:s=160x90:d=1[w];[b][w]concat=n=2:v=1:a=0","-f","lavfi","-i","anullsrc","-t","2","-c:v","libx264","-c:a","aac"]).arg(&source).status().unwrap().success());
        let cuts = detect_cuts(&source).unwrap();
        assert_eq!(cuts, vec![0., 1., 2.]);
        assert!(segment(&source, &dir, &[1., 0.], "clip").is_err());
        let sheet = segment(&source, &dir, &cuts, "sheet").unwrap();
        assert_eq!(image::image_dimensions(sheet).unwrap(), (1536, 576));
        for mode in ["preview", "clip", "frame"] {
            let file = segment(&source, &dir, &cuts[1..], mode).unwrap();
            let first = segment(&source, &dir, &cuts[..2], mode).unwrap();
            assert_ne!(first, file);
            let brightness = |path: &str| {
                if mode == "frame" {
                    image::open(path).unwrap().to_rgb8().get_pixel(80, 45)[0]
                } else {
                    extract_frame(Path::new(path), 0.5, 0.5, 160, 90, "null")
                        .unwrap().get_pixel(80, 45)[0]
                }
            };
            assert!(brightness(&first) < 10 && brightness(&file) > 245, "{mode}");
            if mode == "frame" {
                assert_eq!(image::image_dimensions(file).unwrap(), (160, 90));
            } else {
                let info = probe_video(Path::new(&file)).unwrap();
                assert!(info.has_audio && (info.duration_seconds - 1.).abs() < 0.1);
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
