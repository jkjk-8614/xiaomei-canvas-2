use super::super::VideoProbeInfo;
use super::*;
use ort::{session::Session, value::Tensor};
use sha2::{Digest, Sha256};
use std::{io::Write, process::Stdio};

const NAME: &str = "depth-anything-v2-small.onnx";
const URL: &str = "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx";
fn valid(bytes: &[u8]) -> bool {
    bytes.len() == 99060839
        && format!("{:x}", Sha256::digest(bytes))
            == "afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c"
}
fn weights(root: &Path) -> AppResult<Vec<u8>> {
    let dir = root.join("models");
    fs::create_dir_all(&dir)?;
    let path = dir.join(NAME);
    if fs::metadata(&path).is_ok_and(|m| m.len() == 99060839) {
        let data = fs::read(&path)?;
        if valid(&data) {
            return Ok(data);
        }
    }
    let mut data = Vec::new();
    crate::network::blocking()
        .timeout(Duration::from_secs(240))
        .build()
        .and_then(|c| c.get(URL).send())
        .and_then(Response::error_for_status)
        .map_err(|_| invalid("深度模型下载失败，请检查网络或手动导入深度视频"))?
        .take(99060840)
        .read_to_end(&mut data)?;
    if !valid(&data) {
        return Err(invalid("深度模型校验未通过"));
    }
    fs::write(path, &data)?;
    Ok(data)
}
fn inference(e: impl std::fmt::Display) -> AppError {
    invalid(&format!("深度估计失败：{e}"))
}

fn estimate(
    model: &mut Session,
    frame: &[u8],
    w: usize,
    h: usize,
    bounds: &mut Option<(f32, f32)>,
    invert: bool,
) -> AppResult<Vec<u8>> {
    let mut pixels = Vec::with_capacity(frame.len());
    for (c, (mean, std)) in [(0.485, 0.229), (0.456, 0.224), (0.406, 0.225)]
        .into_iter()
        .enumerate()
    {
        pixels.extend(
            frame
                .chunks_exact(3)
                .map(|p| (p[c] as f32 / 255. - mean) / std),
        );
    }
    let t = Tensor::from_array(([1, 3, h, w], pixels)).map_err(inference)?;
    let y = model.run(ort::inputs![t]).map_err(inference)?;
    let (_, v) = y[0].try_extract_tensor::<f32>().map_err(inference)?;
    if v.len() != w * h {
        return Err(invalid("深度图尺寸异常"));
    }
    let mut lo = v.iter().copied().fold(f32::INFINITY, f32::min);
    let mut hi = v.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    if let Some((a, b)) = *bounds {
        lo = 0.7 * a + 0.3 * lo;
        hi = 0.7 * b + 0.3 * hi;
    }
    *bounds = Some((lo, hi));
    let gray: Vec<_> = v
        .iter()
        .map(|x| {
            let n = ((x - lo) * 255. / (hi - lo).max(1e-6)) as u8;
            if invert {
                255 - n
            } else {
                n
            }
        })
        .collect();

    Ok(gray)
}

#[tauri::command]
pub async fn canvas_image_depth(state: State<'_, AppState>, path: String) -> AppResult<String> {
    let root = state.0.data_dir.clone();
    let dir = state.current_output_dir().join("生成素材").join("深度图");
    worker(move || render_image(&root, &dir, &path)).await
}

fn render_image(root: &Path, dir: &Path, path: &str) -> AppResult<String> {
    let source = crate::canvas_nodes::open_image(path)?;
    let width = source.width();
    let height = source.height();
    let scale = |n: u32| ((37.0 * n as f64 / width.max(height) as f64).round() as u32).max(6) * 14;
    let (w, h) = (scale(width), scale(height));
    let frame = source
        .resize_exact(w, h, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let mut model = Session::builder()
        .map_err(inference)?
        .with_intra_threads(4)
        .map_err(inference)?
        .commit_from_memory(&weights(&root)?)
        .map_err(inference)?;
    let pixels = estimate(
        &mut model,
        frame.as_raw(),
        w as usize,
        h as usize,
        &mut None,
        false,
    )?;
    let gray = image::GrayImage::from_raw(w, h, pixels).ok_or_else(|| invalid("深度图尺寸异常"))?;
    fs::create_dir_all(&dir)?;
    let out = dir.join(format!("{}.png", uuid::Uuid::new_v4()));
    image::imageops::resize(
        &gray,
        width,
        height,
        image::imageops::FilterType::CatmullRom,
    )
    .save(&out)
    .map_err(inference)?;
    Ok(out.to_string_lossy().into_owned())
}
pub(super) fn render(
    root: &Path,
    source: &Path,
    output: &Path,
    info: &VideoProbeInfo,
    fps: u32,
    invert: bool,
    flag: &AtomicBool,
) -> AppResult<()> {
    if !(1..=12).contains(&fps) || info.width.max(info.height) > 4096 {
        return Err(invalid("深度采样支持 1–12 帧/秒，原片长边最多 4096 像素"));
    }
    let mut model = Session::builder()
        .map_err(inference)?
        .with_intra_threads(4)
        .map_err(inference)?
        .commit_from_memory(&weights(root)?)
        .map_err(inference)?;
    check(flag)?;
    let scale = |n: u32| {
        ((18. * n as f64 / info.width.max(info.height) as f64).round() as usize).max(6) * 14
    };
    let (w, h) = (scale(info.width), scale(info.height));
    let rate = info.fps.unwrap_or(25.).clamp(1., 60.);
    let mut dec = command("ffmpeg");
    dec.arg("-nostdin");
    media_input(&mut dec, source)?;
    dec.args([
        "-vf",
        &format!("fps={fps}:round=up,scale={w}:{h}"),
        "-an",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
    ])
    .stdout(Stdio::piped());
    let mut enc = command("ffmpeg")
        .args([
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-s",
            &format!("{w}x{h}"),
            "-r",
            &fps.to_string(),
            "-i",
            "pipe:0",
            "-vf",
            &format!(
                "scale={}:{}:flags=bicubic,fps={rate}",
                info.width.next_multiple_of(2),
                info.height.next_multiple_of(2)
            ),
            "-pix_fmt",
            "yuv420p",
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-t",
            &info.duration_seconds.to_string(),
        ])
        .arg(output)
        .stdin(Stdio::piped())
        .spawn()?;
    let result = (|| -> AppResult<()> {
        let mut decoder = dec.spawn()?;
        let process = (|| -> AppResult<()> {
            let mut input = decoder.stdout.take().unwrap();
            let mut output = enc.stdin.take().unwrap();
            let mut frame = vec![0; w * h * 3];
            let mut bounds = None;
            loop {
                check(flag)?;
                if input.read(&mut frame[..1])? == 0 {
                    break;
                }
                input.read_exact(&mut frame[1..])?;
                let gray = estimate(&mut model, &frame, w, h, &mut bounds, invert)?;
                output.write_all(&gray)?;
            }
            Ok(())
        })();
        if process.is_err() {
            let _ = decoder.kill();
        }
        let status = decoder.wait()?;
        process?;
        if !status.success() {
            return Err(invalid("原片解码失败"));
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = enc.kill();
    }
    let status = enc.wait()?;
    result?;
    if !status.success() {
        return Err(invalid("深度视频编码失败"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires cached depth model"]
    fn depth_image_roundtrip() -> AppResult<()> {
        let root = PathBuf::from(std::env::var("APPDATA").unwrap()).join("com.xiaomei.canvas");
        let tmp = Scratch(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        fs::create_dir(&tmp.0)?;
        let source = tmp.0.join("source.png");
        image::RgbImage::from_fn(320, 180, |x, y| image::Rgb([x as u8, y as u8, 64]))
            .save(&source)
            .unwrap();
        let result = render_image(&root, &tmp.0, source.to_str().unwrap())?;
        let map = image::open(result).unwrap().to_luma8();
        assert_eq!(map.dimensions(), (320, 180));
        assert!(map.as_raw().iter().max() > map.as_raw().iter().min());
        Ok(())
    }
    #[test]
    #[ignore = "requires FFmpeg and cached ONNX model"]
    fn render_and_mix() -> AppResult<()> {
        let tmp = Scratch(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        fs::create_dir(&tmp.0)?;
        let src = tmp.0.join("test.mp4");
        run(command("ffmpeg")
            .args([
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=160x90:r=24:d=4",
                "-f",
                "lavfi",
                "-i",
                "sine=duration=4",
                "-c:v",
                "libx264",
                "-c:a",
                "aac",
            ])
            .arg(&src))?;
        let info = probe_video(&src)?;
        let out = tmp.0.join("depth.mp4");
        render(
            &PathBuf::from(std::env::var("APPDATA").unwrap()).join("com.xiaomei.canvas"),
            &src,
            &out,
            &info,
            2,
            false,
            &AtomicBool::new(false),
        )?;
        let depth = probe_video(&out)?;
        assert!(!depth.has_audio && (depth.duration_seconds - 4.).abs() < 0.1);
        let bytes = command("ffmpeg")
            .arg("-i")
            .arg(&out)
            .args([
                "-frames:v",
                "1",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "gray",
                "pipe:1",
            ])
            .output()?
            .stdout;
        assert!(bytes.iter().max().unwrap() - bytes.iter().min().unwrap() > 100);
        let voice = tmp.0.join("speech.mp3");
        run(command("ffmpeg")
            .args(["-f", "lavfi", "-i", "sine=frequency=800:duration=2"])
            .arg(&voice))?;
        for (i, video) in [&src, &out].iter().enumerate() {
            let file = tmp.0.join(format!("{i}.mp4"));
            mux(video, &voice, &file, 4., 0.2, i == 0)?;
            let result = probe_video(&file)?;
            assert!(result.has_audio && (result.duration_seconds - 4.).abs() < 0.1);
        }
        Ok(())
    }
}
