use super::*;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Edit {
    Crop {
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    },
    Trim {
        start: f64,
        end: f64,
    },
    Reverse,
    Audio,
    Compress {
        crf: u8,
    },
    Gif {
        start: f64,
        end: f64,
    },
    Lut {
        cube: String,
    },
    Hd,
    Interpolate {
        fps: u32,
        credits: u32,
    },
}

fn invalid(msg: &str) -> AppError {
    AppError::Invalid(msg.into())
}

fn edit(path: &Path, root: &Path, edit: Edit) -> AppResult<String> {
    let source = clean_cli_path(&path.canonicalize()?);
    let info = probe_video(&source)?;
    fs::create_dir_all(root)?;
    let ext = match edit {
        Edit::Audio => "m4a",
        Edit::Gif { .. } => "gif",
        _ => "mp4",
    };
    let output = root.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
    let mut cmd = tool("ffmpeg");
    cmd.args(["-nostdin", "-i"]).arg(&source);
    let mut filter = "pad=ceil(iw/2)*2:ceil(ih/2)*2".to_string();
    let mut crf = 18;
    let mut lut = None;
    match edit {
        Edit::Interpolate { fps, credits } => {
            if !matches!(fps, 30 | 60) {
                return Err(invalid("请选择 30 或 60 帧"));
            }
            crate::local_cli::dreamina_canvas::interpolate(&source, &output, fps, credits)
                .map_err(AppError::Invalid)?;
            probe_video(&output)?;
            return Ok(output.to_string_lossy().into_owned());
        }
        Edit::Crop {
            x,
            y,
            width,
            height,
        } => {
            if width < 2
                || height < 2
                || width % 2 != 0
                || height % 2 != 0
                || x.saturating_add(width) > info.width
                || y.saturating_add(height) > info.height
            {
                return Err(invalid("裁切区域超出视频或宽高不是偶数"));
            }
            filter = format!("crop={width}:{height}:{x}:{y}:exact=1");
        }
        Edit::Trim { start, end } | Edit::Gif { start, end } => {
            if !start.is_finite()
                || !end.is_finite()
                || start < 0.
                || end <= start
                || end > info.duration_seconds + 0.05
            {
                return Err(invalid("请检查起止时间"));
            }
            cmd.args(["-ss", &start.to_string(), "-t", &(end - start).to_string()]);
            if ext == "gif" {
                if end - start > 30. {
                    return Err(invalid("动图最长 30 秒，请缩短范围"));
                }
                cmd.args([
                    "-an",
                    "-vf",
                    "fps=12,scale='min(640,iw)':-2:flags=lanczos",
                    "-loop",
                    "0",
                ]);
            }
        }
        Edit::Audio => {
            if !info.has_audio {
                return Err(invalid("视频没有音轨"));
            }
            cmd.args(["-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "192k"]);
        }
        Edit::Reverse => {
            let bytes = info.width as f64
                * info.height as f64
                * info.fps.unwrap_or(30.)
                * info.duration_seconds
                * 3.;
            if bytes > 1_500_000_000. {
                return Err(invalid("倒放占用内存较大，请先裁短或压缩视频"));
            }
            filter.push_str(",reverse");
            if info.has_audio {
                cmd.args(["-af", "areverse"]);
            }
        }
        Edit::Compress { crf: value } => {
            if !(20..=40).contains(&value) {
                return Err(invalid("压缩参数超出范围"));
            }
            crf = value;
        }
        Edit::Hd => {
            if info.width.max(info.height) < 1920 {
                filter = "scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos".into();
            }
            filter.push_str(",unsharp=5:5:0.5");
        }
        Edit::Lut { cube } => {
            if cube.len() > 16 * 1024 * 1024
                || !cube.lines().any(|l| l.trim().starts_with("LUT_3D_SIZE "))
            {
                return Err(invalid("请选择有效的 3D .cube 文件（最大 16 MB）"));
            }
            let name = format!("{}.cube", uuid::Uuid::new_v4());
            fs::write(root.join(&name), cube)?;
            lut = Some(root.join(&name));
            cmd.current_dir(root);
            filter.push_str(&format!(",lut3d=file={name}"));
        }
    }
    if ext == "mp4" {
        cmd.args([
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            &filter,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            &crf.to_string(),
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
        ]);
    }
    let result = cmd.arg(clean_cli_path(&output)).output();
    if let Some(path) = lut {
        let _ = fs::remove_file(path);
    }
    if !result.is_ok_and(|r| r.status.success()) || !output.metadata().is_ok_and(|m| m.len() > 0) {
        let _ = fs::remove_file(&output);
        return Err(invalid("处理失败，请检查 FFmpeg、源视频和所选参数"));
    }
    Ok(output.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn canvas_edit_video(
    state: State<'_, AppState>,
    path: String,
    input: Edit,
) -> AppResult<String> {
    let root = state.current_output_dir().join("生成素材").join("视频处理");
    worker(move || edit(Path::new(&path), &root, input)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn video_edit_outputs() {
        if Command::new("ffmpeg").arg("-version").output().is_err() {
            return;
        }
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let src = root.join("test.mp4");
        assert!(Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=160x90:rate=10",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440",
                "-t",
                "1",
                "-c:v",
                "libx264",
                "-c:a",
                "aac"
            ])
            .arg(&src)
            .status()
            .unwrap()
            .success());
        assert!(edit(
            &src,
            &root,
            Edit::Crop {
                x: 50,
                y: 0,
                width: 150,
                height: 60
            }
        )
        .is_err());
        assert!(edit(
            &src,
            &root,
            Edit::Trim {
                start: 0.8,
                end: 0.4
            }
        )
        .is_err());
        let cube = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
        for action in [
            Edit::Crop {
                x: 0,
                y: 2,
                width: 90,
                height: 80,
            },
            Edit::Trim {
                start: 0.1,
                end: 0.7,
            },
            Edit::Reverse,
            Edit::Audio,
            Edit::Compress { crf: 28 },
            Edit::Gif { start: 0., end: 1. },
            Edit::Lut { cube: cube.into() },
            Edit::Hd,
        ] {
            let path = edit(&src, &root, action).unwrap();
            assert!(fs::metadata(path).unwrap().len() > 100);
        }
        fs::remove_dir_all(root).unwrap();
    }
}
