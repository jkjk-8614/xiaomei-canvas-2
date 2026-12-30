#[path = "video_segments.rs"]
pub mod segments;
#[path = "video_edits.rs"]
pub mod edits;
#[path = "video_processing.rs"]
pub mod processing;
use crate::{
    canvas_nodes::worker,
    commands::AppState,
    error::{AppError, AppResult},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command};

pub const MAX_DIRECT_VIDEO_BYTES: u64 = 14 * 1024 * 1024;

#[derive(Serialize)]
pub struct VideoSheet {
    path: String,
    seconds: f64,
    times: Vec<f64>,
    columns: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoProbeInfo {
    pub path: String,
    pub duration_seconds: f64,
    pub duration_formatted: String,
    pub width: u32,
    pub height: u32,
    pub aspect_ratio: String,
    pub fps: Option<f64>,
    pub has_audio: bool,
    pub file_size_bytes: u64,
    pub mime_type: String,
}

pub struct DirectVideoPayload {
    pub bytes: Vec<u8>,
    pub mime_type: &'static str,
    pub compressed: bool,
}

pub fn video_mime_for_path(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4") => Some("video/mp4"),
        Some("mov") => Some("video/quicktime"),
        Some("webm") => Some("video/webm"),
        Some("mkv") => Some("video/x-matroska"),
        _ => None,
    }
}

pub fn format_video_timestamp(seconds: f64) -> String {
    let clamped = if seconds.is_finite() && seconds > 0.0 {
        seconds
    } else {
        0.0
    };
    let total_centis = (clamped * 100.0).round() as u64;
    let minutes = total_centis / 6000;
    let secs = (total_centis % 6000) / 100;
    let centis = total_centis % 100;
    format!("{minutes:02}:{secs:02}.{centis:02}")
}

fn gcd_u32(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    a.max(1)
}

pub fn infer_aspect_ratio(width: u32, height: u32) -> String {
    if width == 0 || height == 0 {
        return "未知".into();
    }
    let ratio = f64::from(width) / f64::from(height);
    const COMMON: &[(&str, f64)] = &[
        ("16:9", 16.0 / 9.0),
        ("9:16", 9.0 / 16.0),
        ("1:1", 1.0),
        ("4:3", 4.0 / 3.0),
        ("3:4", 3.0 / 4.0),
        ("3:2", 3.0 / 2.0),
        ("2:3", 2.0 / 3.0),
        ("4:5", 4.0 / 5.0),
        ("5:4", 5.0 / 4.0),
        ("21:9", 21.0 / 9.0),
    ];
    for &(label, target) in COMMON {
        if ((ratio - target) / target).abs() <= 0.03 {
            return label.into();
        }
    }
    let d = gcd_u32(width, height);
    format!("{}:{}", width / d, height / d)
}

fn parse_ffprobe_rate(raw: Option<&str>) -> Option<f64> {
    let text = raw?.trim();
    if text.is_empty() || text == "0/0" {
        return None;
    }
    if let Some((num, den)) = text.split_once('/') {
        let n: f64 = num.trim().parse().ok()?;
        let d: f64 = den.trim().parse().ok()?;
        if n.is_finite() && d.is_finite() && n > 0.0 && d > 0.0 {
            let fps = (n / d * 100.0).round() / 100.0;
            return (fps > 0.0 && fps <= 240.0).then_some(fps);
        }
        return None;
    }
    let fps: f64 = text.parse().ok()?;
    (fps.is_finite() && fps > 0.0 && fps <= 240.0).then_some((fps * 100.0).round() / 100.0)
}

pub fn probe_video(source: &Path) -> AppResult<VideoProbeInfo> {
    let invalid = |reason: &str| AppError::Invalid(reason.to_owned());
    let Some(mime_type) = video_mime_for_path(source) else {
        return Err(invalid("请选择本地 MP4、MOV、WebM 或 MKV 视频"));
    };
    if !source.is_file() {
        return Err(invalid("视频文件不存在或已被移动"));
    }
    let canonical = clean_cli_path(&source.canonicalize()?);
    let meta = canonical.metadata()?;
    let info = tool("ffprobe")
        .args([
            "-show_entries",
            "stream=codec_type,width,height,duration,avg_frame_rate,r_frame_rate:format=duration",
            "-of",
            "json",
            "-i",
        ])
        .arg(&canonical)
        .output()
        .map_err(|_| invalid("读取视频信息需要 FFprobe（FFmpeg 组件），请检查安装"))?;
    if !info.status.success() {
        return Err(invalid("无法读取视频信息，请检查视频编码或文件是否完整"));
    }
    let probe: serde_json::Value = serde_json::from_slice(&info.stdout).unwrap_or_default();
    let streams = probe["streams"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let video_stream = streams
        .iter()
        .find(|s| s["codec_type"].as_str() == Some("video"))
        .ok_or_else(|| invalid("视频文件不包含可读取的视频画面流"))?;
    let has_audio = streams
        .iter()
        .any(|s| s["codec_type"].as_str() == Some("audio"));
    let duration_seconds = [&video_stream["duration"], &probe["format"]["duration"]]
        .into_iter()
        .filter_map(|v| v.as_str()?.parse::<f64>().ok())
        .find(|s| s.is_finite() && *s > 0.0)
        .ok_or_else(|| invalid("无法读取视频时长，请检查编码或文件是否完整"))?;
    let width = video_stream["width"].as_u64().unwrap_or_default() as u32;
    let height = video_stream["height"].as_u64().unwrap_or_default() as u32;
    if width == 0 || height == 0 {
        return Err(invalid("无法读取视频画面尺寸"));
    }
    let fps = parse_ffprobe_rate(video_stream["avg_frame_rate"].as_str())
        .or_else(|| parse_ffprobe_rate(video_stream["r_frame_rate"].as_str()));

    Ok(VideoProbeInfo {
        path: source.to_string_lossy().into_owned(),
        duration_seconds,
        duration_formatted: format_video_timestamp(duration_seconds),
        width,
        height,
        aspect_ratio: infer_aspect_ratio(width, height),
        fps,
        has_audio,
        file_size_bytes: meta.len(),
        mime_type: mime_type.to_owned(),
    })
}

fn transcode_direct_video(
    source: &Path,
    dest: &Path,
    max_edge: u32,
    video_kbps: u32,
    audio_kbps: u32,
    max_fps: Option<u32>,
) -> AppResult<()> {
    let invalid = |reason: &str| AppError::Invalid(reason.to_owned());
    let mut scale_filter = format!(
        "scale='min({max_edge},iw)':'min({max_edge},ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2"
    );
    if let Some(fps) = max_fps {
        scale_filter = format!("fps=min(source_fps\\,{fps}),{scale_filter}");
    }
    let bitrate = format!("{video_kbps}k");
    let maxrate = format!("{}k", (video_kbps * 5 / 4).max(video_kbps + 80));
    let bufsize = format!("{}k", (video_kbps * 2).max(400));
    let audio_rate = format!("{audio_kbps}k");
    let tmp = dest.with_extension(format!("{}.mp4", uuid::Uuid::new_v4()));
    let output = tool("ffmpeg")
        .args(["-nostdin", "-y", "-i"])
        .arg(source)
        .args([
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            &scale_filter,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-b:v",
            &bitrate,
            "-maxrate",
            &maxrate,
            "-bufsize",
            &bufsize,
            "-c:a",
            "aac",
            "-ac",
            "1",
            "-b:a",
            &audio_rate,
            "-movflags",
            "+faststart",
        ])
        .arg(&tmp)
        .output()
        .map_err(|_| {
            invalid("视频超过直传体积限制，自动压缩需要 FFmpeg，请安装 FFmpeg 或先压缩视频后重试")
        })?;
    if !output.status.success() || !tmp.is_file() {
        let _ = fs::remove_file(&tmp);
        return Err(invalid("自动压缩视频失败，请检查视频编码或先转为标准 MP4"));
    }
    if let Err(err) = fs::rename(&tmp, dest) {
        let _ = fs::remove_file(&tmp);
        if !dest.is_file() {
            return Err(err.into());
        }
    }
    Ok(())
}

pub fn prepare_direct_video(
    source: &Path,
    cache: &Path,
    max_bytes: u64,
) -> AppResult<DirectVideoPayload> {
    let invalid = |reason: &str| AppError::Invalid(reason.to_owned());
    let Some(mime_type) = video_mime_for_path(source) else {
        return Err(invalid("请选择本地 MP4、MOV、WebM 或 MKV 视频"));
    };
    if !source.is_file() {
        return Err(invalid("视频文件不存在或已被移动"));
    }
    let canonical = clean_cli_path(&source.canonicalize()?);
    let meta = canonical.metadata()?;
    let file_len = meta.len();
    if file_len == 0 {
        return Err(invalid("视频文件为空，无法分析"));
    }
    let needs_remux = mime_type == "video/x-matroska";
    if file_len <= max_bytes && !needs_remux {
        let bytes = fs::read(&canonical)?;
        return Ok(DirectVideoPayload {
            bytes,
            mime_type,
            compressed: false,
        });
    }

    let key = Sha256::digest(format!(
        "direct-v1:{:?}:{}:{:?}:{max_bytes}",
        canonical,
        file_len,
        meta.modified()?
    ));
    let cached_path = cache.join(format!("{key:x}.mp4"));
    if cached_path.is_file()
        && let Ok(cached_meta) = cached_path.metadata()
        && cached_meta.len() > 0
        && cached_meta.len() <= max_bytes
    {
        return Ok(DirectVideoPayload {
            bytes: fs::read(&cached_path)?,
            mime_type: "video/mp4",
            compressed: true,
        });
    }

    fs::create_dir_all(cache)?;
    let duration = probe_video(&canonical)
        .map(|info| info.duration_seconds)
        .unwrap_or(60.0)
        .max(1.0);
    let target_total_kbps = ((max_bytes as f64 * 0.85 * 8.0) / duration / 1000.0) as u32;
    let first_audio = 64u32;
    let first_video = target_total_kbps.saturating_sub(first_audio).clamp(240, 1500);
    transcode_direct_video(&canonical, &cached_path, 720, first_video, first_audio, None)?;
    if cached_path.metadata()?.len() > max_bytes {
        let second_audio = 48u32;
        let second_video = ((target_total_kbps * 3 / 4).saturating_sub(second_audio)).clamp(140, 900);
        let _ = fs::remove_file(&cached_path);
        transcode_direct_video(
            &canonical,
            &cached_path,
            480,
            second_video,
            second_audio,
            Some(15),
        )?;
    }
    let final_len = cached_path.metadata()?.len();
    if final_len > max_bytes {
        let _ = fs::remove_file(&cached_path);
        return Err(invalid(
            "视频过长或体积过大，压缩后仍超过模型直传限制（约 14 MB），建议裁剪片段后分段拉片",
        ));
    }
    Ok(DirectVideoPayload {
        bytes: fs::read(&cached_path)?,
        mime_type: "video/mp4",
        compressed: true,
    })
}

fn tool(name: &str) -> Command {
    let mut cmd = crate::video_tools::command(name);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args([
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        "mov,matroska,webm",
    ]);
    cmd
}

fn clean_cli_path(path: &Path) -> std::path::PathBuf {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        if let Some(stripped) = raw.strip_prefix(r"\\?\UNC\") {
            return std::path::PathBuf::from(format!(r"\\{stripped}"));
        }
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return std::path::PathBuf::from(stripped);
        }
    }
    path.to_path_buf()
}

fn extract_frame(
    source: &Path,
    time: f64,
    earliest: f64,
    tw: u32,
    th: u32,
    filter: &str,
) -> AppResult<image::RgbImage> {
    let invalid = |reason: &str| AppError::Invalid(reason.to_owned());
    let mut attempts = vec![time];
    if time > 0.0 {
        let earlier = (time - 0.15).max(earliest);
        if (earlier - time).abs() > 1e-6 {
            attempts.push(earlier);
        }
    }
    for candidate in attempts {
        let frame = tool("ffmpeg")
            .args(["-nostdin", "-ss", &format!("{candidate:.6}"), "-i"])
            .arg(source)
            .args([
                "-map",
                "0:v:0",
                "-frames:v",
                "1",
                "-an",
                "-vf",
                filter,
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "pipe:1",
            ])
            .output()
            .map_err(|_| invalid("视频抽帧需要 FFmpeg，请检查安装"))?;
        if frame.status.success()
            && let Some(tile) = image::RgbImage::from_raw(tw, th, frame.stdout)
        {
            return Ok(tile);
        }
    }
    Err(invalid("视频抽帧失败，请检查视频编码或转为标准 MP4"))
}

fn sheet(source: &Path, cache: &Path) -> AppResult<VideoSheet> {
    let invalid = |reason: &str| AppError::Invalid(reason.to_owned());
    let ext = source
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "mp4" | "mov" | "webm" | "mkv") || !source.is_file() {
        return Err(invalid("请选择本地 MP4、MOV、WebM 或 MKV 视频"));
    }
    let source = clean_cli_path(&source.canonicalize()?);
    let meta = source.metadata()?;
    let key = Sha256::digest(format!(
        "v2:{:?}:{}:{:?}",
        source,
        meta.len(),
        meta.modified()?
    ));
    let path = cache.join(format!("{key:x}.jpg"));
    let info = tool("ffprobe")
        .args([
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,duration:format=duration",
            "-of",
            "json",
            "-i",
        ])
        .arg(&source)
        .output()
        .map_err(|_| invalid("视频分析需要 FFprobe，请检查 FFmpeg 安装"))?;
    let probe: serde_json::Value = serde_json::from_slice(&info.stdout).unwrap_or_default();
    let video = &probe["streams"][0];
    let seconds = [&video["duration"], &probe["format"]["duration"]]
        .into_iter()
        .filter_map(|v| v.as_str()?.parse::<f64>().ok())
        .find(|s| s.is_finite() && *s > 0.0)
        .ok_or_else(|| invalid("无法读取视频时长，请检查编码或文件是否完整"))?;
    let w = video["width"].as_u64().unwrap_or_default();
    let h = video["height"].as_u64().unwrap_or_default();
    if !info.status.success() || w == 0 || h == 0 || w.saturating_mul(h) > 64_000_000 {
        return Err(invalid("视频没有可读取的画面或分辨率过大"));
    }
    let columns = if w >= h { 3 } else { 4 };
    let (tw, th) = if w >= h { (512, 320) } else { (320, 512) };
    let times: Vec<_> = (0..12).map(|i| seconds * i as f64 / 12.0).collect();
    if !path.is_file() {
        fs::create_dir_all(cache)?;
        let mut canvas = image::RgbImage::new(tw * columns, th * (12 / columns));
        let filter = format!("scale={tw}:{th}:force_original_aspect_ratio=decrease,pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2");
        for (i, time) in times.iter().enumerate() {
            let tile = extract_frame(&source, *time, *time, tw, th, &filter)?;
            image::imageops::replace(
                &mut canvas,
                &tile,
                (i as u32 % columns * tw).into(),
                (i as u32 / columns * th).into(),
            );
        }
        let tmp = cache.join(format!("{}.jpg", uuid::Uuid::new_v4()));
        canvas
            .save(&tmp)
            .map_err(|_| invalid("无法缓存视频采样图"))?;
        if let Err(e) = fs::rename(&tmp, &path) {
            let _ = fs::remove_file(tmp);
            if !path.is_file() {
                return Err(e.into());
            }
        }
    }
    Ok(VideoSheet {
        path: path.to_string_lossy().into_owned(),
        seconds,
        times,
        columns,
    })
}

#[tauri::command]
pub async fn canvas_video_sheet(state: State<'_, AppState>, path: String) -> AppResult<VideoSheet> {
    let cache = state.0.data_dir.join("video-sheets");
    worker(move || sheet(Path::new(&path), &cache)).await
}

#[tauri::command]
pub async fn canvas_video_probe(path: String) -> AppResult<VideoProbeInfo> {
    worker(move || probe_video(Path::new(&path))).await
}
use tauri::State;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_timestamps_and_aspect_ratios_accurately() {
        assert_eq!(format_video_timestamp(0.0), "00:00.00");
        assert_eq!(format_video_timestamp(2.3), "00:02.30");
        assert_eq!(format_video_timestamp(65.456), "01:05.46");
        assert_eq!(infer_aspect_ratio(1920, 1080), "16:9");
        assert_eq!(infer_aspect_ratio(1080, 1920), "9:16");
        assert_eq!(infer_aspect_ratio(1080, 1080), "1:1");
        assert_eq!(infer_aspect_ratio(1200, 1500), "4:5");
        assert_eq!(infer_aspect_ratio(1000, 300), "10:3");
        assert_eq!(parse_ffprobe_rate(Some("30000/1001")), Some(29.97));
        assert_eq!(parse_ffprobe_rate(Some("24/1")), Some(24.0));
        assert_eq!(parse_ffprobe_rate(Some("0/0")), None);
    }

    #[test]
    fn direct_video_passes_small_mp4_without_ffmpeg() {
        let dir = std::env::temp_dir().join(format!("xm-direct-video-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("clip.mp4");
        fs::write(&src, b"ftypmp42samplebytes").unwrap();
        let payload = prepare_direct_video(&src, &dir, MAX_DIRECT_VIDEO_BYTES).unwrap();
        assert_eq!(payload.mime_type, "video/mp4");
        assert!(!payload.compressed);
        assert_eq!(payload.bytes, b"ftypmp42samplebytes");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn direct_video_rejects_unsupported_extension() {
        let dir = std::env::temp_dir().join(format!("xm-direct-bad-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("note.txt");
        fs::write(&src, b"hello").unwrap();
        let err = prepare_direct_video(&src, &dir, MAX_DIRECT_VIDEO_BYTES)
            .err()
            .unwrap();
        assert!(err.to_string().contains("MP4"));
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    #[ignore = "needs FFmpeg and FFprobe"]
    fn video_sheet_samples_in_order() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let src = dir.join("样片.mp4");
        assert!(Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=160x90:d=2:r=24",
                "-an"
            ])
            .arg(&src)
            .status()
            .unwrap()
            .success());
        let first = sheet(&src, &dir).unwrap();
        assert_eq!(first.times.len(), 12);
        assert_eq!(first.times[6], 1.0);
        assert_eq!(image::image_dimensions(&first.path).unwrap(), (1536, 1280));
        assert_eq!(first.path, sheet(&src, &dir).unwrap().path);
        fs::remove_file(first.path).unwrap();
        fs::remove_file(src).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
