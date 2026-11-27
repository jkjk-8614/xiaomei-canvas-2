use std::{fs, io::Read, path::Path, sync::Mutex, time::Duration};

use image::{GrayImage, RgbaImage, imageops};
use ort::{session::Session, value::Tensor};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::{
    canvas_nodes::worker,
    commands::AppState,
    error::{AppError, AppResult},
};

const MODEL_SIZE: usize = 4_574_861;
const MODEL_DIGEST: &str = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8";
const MODEL_URL: &str = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx";
const SIZE: u32 = 320;
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

fn valid_model(bytes: &[u8]) -> bool {
    bytes.len() == MODEL_SIZE && format!("{:x}", Sha256::digest(bytes)) == MODEL_DIGEST
}

fn load_model(cache: &Path) -> AppResult<Vec<u8>> {
    fs::create_dir_all(cache)?;
    let path = cache.join("u2netp.onnx");
    if fs::metadata(&path).is_ok_and(|info| info.len() == MODEL_SIZE as u64) {
        if let Ok(bytes) = fs::read(&path) {
            if valid_model(&bytes) {
                return Ok(bytes);
            }
        }
    }
    let response = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(90))
        .user_agent("xiaomei-canvas")
        .build()
        .and_then(|client| client.get(MODEL_URL).send())
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|err| AppError::State(format!("本地抠图模型下载失败：{err}")))?;
    let mut bytes = Vec::with_capacity(MODEL_SIZE);
    response
        .take(MODEL_SIZE as u64 + 1)
        .read_to_end(&mut bytes)?;
    if !valid_model(&bytes) {
        return Err(AppError::State("抠图模型文件校验失败，请重试。".into()));
    }
    let partial = cache.join(format!("{}.part", uuid::Uuid::new_v4()));
    fs::write(&partial, &bytes)?;
    let saved = fs::rename(&partial, &path);
    if saved.is_err() {
        let _ = fs::remove_file(&partial);
    }
    saved?;
    Ok(bytes)
}

fn inference_error(error: ort::Error) -> AppError {
    AppError::State(format!("本地抠图失败：{error}"))
}

fn with_model<T>(data_dir: &Path, run: impl FnOnce(&mut Session) -> AppResult<T>) -> AppResult<T> {
    let mut model = SESSION
        .lock()
        .map_err(|err| AppError::State(err.to_string()))?;
    if model.is_none() {
        let weights = load_model(&data_dir.join("models"))?;
        let threads = std::thread::available_parallelism().map_or(2, |count| count.get().min(4));
        *model = Some(
            Session::builder()
                .map_err(inference_error)?
                .with_intra_threads(threads)
                .map_err(|err| AppError::State(format!("无法设置抠图线程：{err}")))?
                .commit_from_memory(&weights)
                .map_err(inference_error)?,
        );
    }
    let session = model
        .as_mut()
        .ok_or_else(|| AppError::State("本地抠图模型尚未加载。".into()))?;
    run(session)
}

fn cutout(model: &mut Session, mut source: RgbaImage) -> AppResult<RgbaImage> {
    let scaled = imageops::resize(&source, SIZE, SIZE, imageops::FilterType::Triangle);
    let mut pixels = Vec::with_capacity(3 * SIZE as usize * SIZE as usize);
    for (channel, (mean, deviation)) in [(0.485, 0.229), (0.456, 0.224), (0.406, 0.225)]
        .into_iter()
        .enumerate()
    {
        pixels.extend(
            scaled
                .pixels()
                .map(|pixel| (pixel[channel] as f32 / 255.0 - mean) / deviation),
        );
    }
    let tensor = Tensor::from_array(([1, 3, SIZE as usize, SIZE as usize], pixels))
        .map_err(inference_error)?;
    let outputs = model.run(ort::inputs![tensor]).map_err(inference_error)?;
    let (shape, mask) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(inference_error)?;
    if shape.as_ref() != [1, 1, SIZE as i64, SIZE as i64] {
        return Err(AppError::State("抠图模型返回了无法读取的遮罩。".into()));
    }
    let alpha = mask
        .iter()
        .map(|value| (value.clamp(0.0, 1.0) * 255.0).round() as u8)
        .collect();
    let mask = GrayImage::from_raw(SIZE, SIZE, alpha)
        .ok_or_else(|| AppError::State("抠图遮罩尺寸无效。".into()))?;
    let mask = imageops::resize(
        &mask,
        source.width(),
        source.height(),
        imageops::FilterType::Triangle,
    );
    for (pixel, opacity) in source.pixels_mut().zip(mask.pixels()) {
        pixel[3] = ((u16::from(pixel[3]) * u16::from(opacity[0]) + 127) / 255) as u8;
    }
    Ok(source)
}

#[tauri::command]
pub async fn prepare_canvas_background(state: State<'_, AppState>) -> AppResult<()> {
    let data_dir = state.0.data_dir.clone();
    worker(move || with_model(&data_dir, |_| Ok(()))).await
}

pub(crate) fn remove_background(data_dir: &Path, source: RgbaImage) -> AppResult<RgbaImage> {
    with_model(data_dir, |model| cutout(model, source))
}

#[tauri::command]
pub async fn remove_canvas_background(
    state: State<'_, AppState>,
    source: String,
) -> AppResult<String> {
    let data_dir = state.0.data_dir.clone();
    worker(move || {
        let source = image::open(&source)
            .map_err(|err| AppError::State(format!("无法读取待抠图的图片：{err}")))?
            .into_rgba8();
        let image = remove_background(&data_dir, source)?;
        let directory = data_dir.join("canvas-outputs");
        fs::create_dir_all(&directory)?;
        let path = directory.join(format!("cutout-{}.png", uuid::Uuid::new_v4()));
        image
            .save(&path)
            .map_err(|err| AppError::State(format!("无法保存抠图结果：{err}")))?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    #[ignore = "requires the verified U²-NetP model at XIAOMEI_CUTOUT_TEST_MODEL"]
    fn local_cutout_keeps_dimensions_and_retains_the_subject() {
        let path = std::env::var_os("XIAOMEI_CUTOUT_TEST_MODEL").unwrap();
        let weights = fs::read(path).unwrap();
        assert!(valid_model(&weights));
        let mut model = Session::builder()
            .unwrap()
            .with_intra_threads(2)
            .unwrap()
            .commit_from_memory(&weights)
            .unwrap();
        let fixture = RgbaImage::from_fn(160, 120, |x, y| {
            if (40..120).contains(&x) && (30..90).contains(&y) {
                Rgba([255, 255, 255, 220])
            } else {
                Rgba([0, 125, 131, 255])
            }
        });
        let result = cutout(&mut model, fixture).unwrap();
        assert_eq!(result.dimensions(), (160, 120));
        assert!(result.get_pixel(0, 0)[3] < 12);
        assert!((205..=220).contains(&result.get_pixel(80, 60)[3]));
    }
}
