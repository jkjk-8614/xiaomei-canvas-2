use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineClip {
    path: String,
    seconds: Option<f64>,
    source_in: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    clips: Vec<TimelineClip>,
    audio: Vec<String>,
    #[serde(default)]
    audio_settings: HashMap<String, TimelineAudioSettings>,
    subtitle: String,
    width: u32,
    height: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TimelineAudioSettings {
    seconds: f64,
    source_in: f64,
    timeline_at: f64,
    volume: f64,
}

const MAX_TIMELINE_TIMESTAMP: f64 = i64::MAX as f64 / 1_000_000.0;

fn timeline_mix_filter(
    audio: &[String],
    settings: &HashMap<String, TimelineAudioSettings>,
) -> AppResult<String> {
    let mut filter = String::new();
    let mut inputs = String::from("[0:a:0]");
    for (index, file) in audio.iter().enumerate() {
        let stream = index + 1;
        let Some(track) = settings.get(file) else {
            inputs.push_str(&format!("[{stream}:a:0]"));
            continue;
        };
        if !(0.1..=120.0).contains(&track.seconds)
            || !(0.0..MAX_TIMELINE_TIMESTAMP).contains(&track.source_in)
            || !(0.0..MAX_TIMELINE_TIMESTAMP).contains(&track.timeline_at)
            || !(0.0..=2.0).contains(&track.volume)
        {
            return Err(failed("音频时长须在 0.1–120 秒之间，入点和时间线位置不能为负，音量须在 0–2 倍之间"));
        }
        filter.push_str(&format!(
            "[{stream}:a:0]atrim=start={}:duration={},asetpts=PTS-STARTPTS,volume={},aformat=sample_rates=48000:channel_layouts=stereo[track{stream}];",
            track.source_in, track.seconds, track.volume,
        ));
        if track.timeline_at > 0.0 {
            filter.push_str(&format!(
                "anullsrc=r=48000:cl=stereo:d={}[lead{stream}];[lead{stream}][track{stream}]concat=n=2:v=0:a=1[mix{stream}];",
                track.timeline_at,
            ));
            inputs.push_str(&format!("[mix{stream}]"));
        } else {
            inputs.push_str(&format!("[track{stream}]"));
        }
    }
    filter.push_str(&format!(
        "{inputs}amix=inputs={}:duration=first:normalize=0[a]",
        audio.len() + 1
    ));
    Ok(filter)
}

pub(super) fn run_encoder(command: &mut Command) -> AppResult<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let result = command.output().map_err(|err| {
        if err.kind() == std::io::ErrorKind::NotFound {
            failed("视频导出需要 FFmpeg，请将 ffmpeg 加入系统 PATH")
        } else {
            err.into()
        }
    })?;
    if result.status.success() {
        return Ok(());
    }
    let error = String::from_utf8_lossy(&result.stderr);
    Err(failed(format!("FFmpeg 导出失败：{}", error.trim())))
}

pub(super) fn has_audio(path: &Path) -> AppResult<bool> {
    let mut command = crate::video_tools::command("ffprobe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=index",
            "-of",
            "csv=p=0",
            "-i",
        ])
        .arg(path)
        .output()
        .map_err(|err| {
            if err.kind() == std::io::ErrorKind::NotFound {
                failed("视频导出需要 FFprobe，请将 ffprobe 加入系统 PATH")
            } else {
                err.into()
            }
        })?;
    if !output.status.success() {
        return Err(failed(format!("无法读取视频轨道：{}", path.display())));
    }
    Ok(!output.stdout.is_empty())
}

fn still_image(path: &Path) -> bool {
    matches!(
        extension(path).as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif"
    )
}

pub(super) fn timeline_export(input: Timeline, output: &Path, work: &Path) -> AppResult<()> {
    let Timeline {
        clips,
        audio,
        audio_settings,
        subtitle,
        width,
        height,
    } = input;
    if clips.is_empty()
        || clips.len() > 100
        || audio.len() > 16
        || [width, height]
            .iter()
            .any(|n| !(64..=4096).contains(n) || n % 2 != 0)
    {
        return Err(failed(
            "请加入 1–100 段画面。宽和高须为 64–4096 像素之间的偶数，音轨最多 16 条",
        ));
    }
    let mix_filter = (!audio.is_empty())
        .then(|| timeline_mix_filter(&audio, &audio_settings))
        .transpose()?;
    let geometry = format!(
        "scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30"
    );
    let mut manifest = String::new();
    let mut has_clip_audio = false;
    for (index, clip) in clips.iter().enumerate() {
        let path = std::path::absolute(&clip.path)?;
        let mut encoder = crate::video_tools::command("ffmpeg");
        encoder
            .current_dir(work)
            .args(["-nostdin", "-loglevel", "error", "-y"]);
        let still = still_image(&path);
        if !still && !matches!(extension(&path).as_str(), "mp4" | "mov" | "mkv" | "webm") {
            return Err(failed("画面轨道只支持图片或视频文件"));
        }
        if !path.is_file() {
            return Err(failed(format!("找不到画面素材：{}", path.display())));
        }
        encoder.args(["-protocol_whitelist", "file,pipe"]);
        if still {
            encoder.args(["-loop", "1"]);
        } else if let Some(source_in) = clip.source_in {
            if !(0.0..MAX_TIMELINE_TIMESTAMP).contains(&source_in) {
                return Err(failed("视频入点不能为负"));
            }
            if source_in > 0.0 {
                encoder.args(["-ss", &source_in.to_string()]);
            }
        }
        encoder.arg("-i").arg(&path);
        let seconds = clip.seconds.or(still.then_some(3.));
        if let Some(seconds) = seconds {
            if !(0.1..=600.).contains(&seconds) {
                return Err(failed("每段画面的时长须在 0.1–600 秒之间"));
            }
        }
        let original_audio = !still && has_audio(&path)?;
        has_clip_audio |= original_audio;
        if !original_audio {
            encoder.args([
                "-f",
                "lavfi",
                "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000",
            ]);
        }
        if let Some(seconds) = seconds {
            encoder.args(["-t", &seconds.to_string()]);
        }
        let audio_source = if original_audio { "0:a:0" } else { "1:a:0" };
        let file = format!("segment-{index}.mp4");
        encoder.args([
            "-map",
            "0:v:0",
            "-map",
            audio_source,
            "-vf",
            &geometry,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-af",
            "apad",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-shortest",
            &file,
        ]);
        run_encoder(&mut encoder)?;
        manifest.push_str(&format!("file '{file}'\n"));
    }
    fs::write(work.join("clips.txt"), manifest)?;
    let mut encoder = crate::video_tools::command("ffmpeg");
    encoder.current_dir(work).args([
        "-nostdin",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "1",
        "-i",
        "clips.txt",
    ]);
    for path in &audio {
        let path = std::path::absolute(path)?;
        if !matches!(
            extension(&path).as_str(),
            "mp3" | "wav" | "m4a" | "aac" | "ogg" | "flac"
        ) || !path.is_file()
        {
            return Err(failed(format!("音轨素材不可用：{}", path.display())));
        }
        encoder
            .args(["-protocol_whitelist", "file,pipe", "-i"])
            .arg(path);
    }
    let subtitle = subtitle.trim();
    if subtitle.is_empty() {
        encoder.args(["-map", "0:v", "-c:v", "copy"]);
    } else {
        fs::write(work.join("caption.txt"), subtitle)?;
        let mut font = String::new();
        #[cfg(windows)]
        {
            let fonts = std::env::var_os("WINDIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
                .join("Fonts");
            let chinese_font = ["msyh.ttc", "simhei.ttf", "simsun.ttc"]
                .into_iter()
                .map(|name| fonts.join(name))
                .find(|path| path.is_file())
                .ok_or_else(|| failed("找不到用于导出字幕的系统中文字体"))?;
            fs::copy(chinese_font, work.join("caption-font.ttf"))?;
            font.push_str("fontfile=caption-font.ttf:");
        }
        let filter = format!(
            "drawtext={font}textfile=caption.txt:expansion=none:fontsize=h/28:fontcolor=white:borderw=2:x=(w-tw)/2:y=h-th-h/15"
        );
        encoder.args([
            "-map", "0:v", "-vf", &filter, "-c:v", "libx264", "-pix_fmt", "yuv420p",
        ]);
    }
    if let Some(mix_filter) = mix_filter {
        encoder.args([
            "-filter_complex",
            &mix_filter,
            "-map",
            "[a]",
            "-c:a",
            "aac",
            "-shortest",
        ]);
    } else if has_clip_audio {
        encoder.args(["-map", "0:a:0", "-c:a", "copy"]);
    }
    encoder.args(["-movflags", "+faststart"]).arg(output);
    run_encoder(&mut encoder)
}

#[tauri::command]
pub async fn export_canvas_timeline(state: NodeState<'_>, input: Timeline) -> AppResult<String> {
    let output = output_path(&state, "mp4")?;
    worker(move || {
        let work = output.with_extension("parts");
        let parent = output.parent().expect("canvas output has a parent");
        fs::create_dir(&work)?;
        let result = timeline_export(input, &output, &work);
        if let (Ok(work), Ok(parent)) = (work.canonicalize(), parent.canonicalize()) {
            if work.parent() == Some(parent.as_path()) {
                let _ = fs::remove_dir_all(work);
            }
        }
        if result.is_err() {
            let _ = fs::remove_file(&output);
        }
        result?;
        Ok(output.to_string_lossy().into_owned())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires ffmpeg and ffprobe on PATH"]
    fn timeline_exports_images_video_audio_and_caption() {
        let directory =
            std::env::temp_dir().join(format!("canvas-timeline-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let still = directory.join("商品.png");
        RgbaImage::from_pixel(100, 70, Rgba([180, 70, 90, 255]))
            .save(&still)
            .unwrap();
        let audio = directory.join("配音.wav");
        let mut encoder = Command::new("ffmpeg");
        run_encoder(
            encoder
                .args([
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:duration=0.5",
                ])
                .arg(&audio),
        )
        .unwrap();
        let clip = directory.join("视频.mp4");
        let mut encoder = Command::new("ffmpeg");
        run_encoder(
            encoder
                .args([
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=blue:s=120x80:d=0.5",
                    "-i",
                ])
                .arg(&audio)
                .args(["-shortest", "-c:v", "libx264", "-c:a", "aac"])
                .arg(&clip),
        )
        .unwrap();
        let output = directory.join("时间线.mp4");
        timeline_export(
            Timeline {
                clips: vec![
                    TimelineClip {
                        path: still.to_string_lossy().into_owned(),
                        seconds: Some(0.5),
                        source_in: None,
                    },
                    TimelineClip {
                        path: clip.to_string_lossy().into_owned(),
                        seconds: None,
                        source_in: None,
                    },
                ],
                audio: vec![audio.to_string_lossy().into_owned()],
                audio_settings: HashMap::new(),
                subtitle: "商品示例".into(),
                width: 128,
                height: 128,
            },
            &output,
            &directory,
        )
        .unwrap();
        assert!(output.metadata().unwrap().len() > 1000);
        assert!(has_audio(&output).unwrap());
        for entry in fs::read_dir(&directory).unwrap() {
            fs::remove_file(entry.unwrap().path()).unwrap();
        }
        fs::remove_dir(directory).unwrap();
    }

    #[test]
    #[ignore = "requires ffmpeg and ffprobe on PATH"]
    fn timeline_applies_video_in_point_and_audio_trim_placement_and_volume() {
        let directory =
            std::env::temp_dir().join(format!("canvas-timeline-edits-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let still = directory.join("静帧.png");
        RgbaImage::from_pixel(64, 64, Rgba([255, 0, 0, 255]))
            .save(&still)
            .unwrap();
        let video = directory.join("视频.mp4");
        run_encoder(
            Command::new("ffmpeg")
                .args([
                    "-nostdin",
                    "-loglevel", "error",
                    "-f", "lavfi",
                    "-i", "color=blue:s=64x64:d=1",
                    "-vf", "drawbox=w=iw:h=ih:color=lime:t=fill:enable='gte(t,0.5)'",
                    "-c:v", "libx264",
                ])
                .arg(&video),
        )
        .unwrap();
        let audio = directory.join("配音.wav");
        run_encoder(
            Command::new("ffmpeg")
                .args(["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                    r"aevalsrc=if(lt(t\,0.35)\,0\,0.7*sin(2*PI*440*t)):s=48000:d=1"])
                .arg(&audio),
        )
        .unwrap();
        let audio_path = audio.to_string_lossy().into_owned();
        let background = directory.join("伴奏.wav");
        fs::copy(&audio, &background).unwrap();
        let background_path = background.to_string_lossy().into_owned();
        let output = directory.join("已剪辑.mp4");
        timeline_export(
            Timeline {
                clips: vec![
                    TimelineClip {
                        path: still.to_string_lossy().into_owned(),
                        seconds: Some(0.75),
                        source_in: None,
                    },
                    TimelineClip {
                        path: video.to_string_lossy().into_owned(),
                        seconds: Some(0.25),
                        source_in: Some(0.65),
                    },
                ],
                audio: vec![audio_path.clone(), background_path.clone()],
                audio_settings: HashMap::from([
                    (audio_path, TimelineAudioSettings {
                        seconds: 0.2, source_in: 0.4, timeline_at: 0.25, volume: 0.25,
                    }),
                    (background_path, TimelineAudioSettings {
                        seconds: 0.1, source_in: 0.4, timeline_at: 0.55, volume: 0.5,
                    }),
                ]),
                subtitle: String::new(),
                width: 64,
                height: 64,
            },
            &output,
            &directory,
        )
        .unwrap();
        let audio = Command::new("ffmpeg")
            .args(["-nostdin", "-loglevel", "error", "-i"])
            .arg(&output)
            .args(["-f", "f32le", "-ar", "48000", "-ac", "1", "pipe:1"])
            .output()
            .unwrap();
        assert!(audio.status.success());
        let samples: Vec<_> = audio.stdout
            .chunks_exact(4)
            .map(|bytes| f32::from_le_bytes(bytes.try_into().unwrap()))
            .collect();
        let rms = |start: usize, end: usize| {
            let section = &samples[start..end];
            (section.iter().map(|sample| sample * sample).sum::<f32>() / section.len() as f32).sqrt()
        };
        assert!((46_000..50_000).contains(&samples.len()));
        assert!(rms(4_800, 8_000) < 0.003);
        assert!((0.07..0.19).contains(&rms(14_400, 18_720)));
        assert!(rms(22_800, 25_000) < 0.003);
        assert!((0.15..0.34).contains(&rms(27_840, 30_240)));
        assert!(rms(33_000, 35_000) < 0.003);

        let frame = Command::new("ffmpeg")
            .args(["-nostdin", "-loglevel", "error", "-ss", "0.9", "-i"])
            .arg(&output)
            .args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"])
            .output()
            .unwrap();
        assert!(frame.status.success());
        assert!(frame.stdout[1] > 200 && frame.stdout[2] < 40);
        for entry in fs::read_dir(&directory).unwrap() {
            fs::remove_file(entry.unwrap().path()).unwrap();
        }
        fs::remove_dir(directory).unwrap();
    }
}
