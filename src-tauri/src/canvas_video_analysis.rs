use crate::{
    canvas_nodes::worker,
    commands::AppState,
    error::{AppError, AppResult},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command};

#[derive(Serialize)]
pub struct VideoSheet {
    path: String,
    seconds: f64,
    times: Vec<f64>,
    columns: u32,
}

fn tool(name: &str) -> Command {
    let mut cmd = Command::new(name);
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
    tw: u32,
    th: u32,
    filter: &str,
) -> AppResult<image::RgbImage> {
    let invalid = |reason: &str| AppError::Invalid(reason.to_owned());
    let mut attempts = vec![time];
    if time > 0.0 {
        let earlier = (time - 0.15).max(0.0);
        if (earlier - time).abs() > 1e-6 {
            attempts.push(earlier);
        }
        if earlier > 0.0 {
            attempts.push(0.0);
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
        "v1:{:?}:{}:{:?}",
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
            let tile = extract_frame(&source, *time, tw, th, &filter)?;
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
use tauri::State;

#[cfg(test)]
mod tests {
    use super::*;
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
