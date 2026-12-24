use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufRead, BufReader, Cursor, Seek},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    time::Duration,
};

use base64::Engine;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageFormat, ImageReader, Rgba, RgbaImage};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::State;

use crate::{
    canvas_perspective::{Quad, warp_reference},
    canvas_poisson,
    commands::AppState,
    error::{AppError, AppResult},
    image_client,
    providers,
};

pub(crate) const FILE_TYPES: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "mp4", "mov", "webm", "mkv", "mp3", "wav", "m4a", "aac",
    "ogg", "flac", "pdf", "doc", "docx", "wps", "xls", "xlsx", "et", "ppt", "pptx", "dps", "xmind",
    "txt", "csv", "tsv",
];

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn is_exportable_file(suffix: &str) -> bool {
    suffix == "svg" || FILE_TYPES.contains(&suffix)
}

type NodeState<'a> = State<'a, AppState>;

#[derive(Default, Clone)]
pub struct CanvasFusionJobs(Arc<Mutex<HashMap<uuid::Uuid, FusionReservation>>>);

#[derive(Default)]
struct FusionReservation {
    cancelled: Arc<AtomicBool>,
    claimed: bool,
}

struct FusionJob {
    jobs: CanvasFusionJobs,
    id: uuid::Uuid,
    cancelled: Arc<AtomicBool>,
}

impl CanvasFusionJobs {
    fn prepare(&self) -> AppResult<uuid::Uuid> {
        let id = uuid::Uuid::new_v4();
        let mut jobs = self.0.lock().map_err(|_| failed("无法登记融合任务"))?;
        jobs.insert(id, FusionReservation::default());
        Ok(id)
    }

    fn cancel(&self, id: uuid::Uuid) -> AppResult<bool> {
        let mut jobs = self.0.lock().map_err(|_| failed("无法取消融合任务"))?;
        if let Some(job) = jobs.remove(&id) {
            job.cancelled.store(true, Ordering::Relaxed);
            Ok(true)
        } else {
            Ok(false)
        }
    }

    fn claim(&self, id: uuid::Uuid) -> AppResult<FusionJob> {
        let mut jobs = self.0.lock().map_err(|_| failed("无法读取融合任务状态"))?;
        let entry = jobs.get_mut(&id).ok_or_else(|| failed("已取消融合"))?;
        if entry.claimed {
            return Err(failed("此融合任务正在运行"));
        }
        entry.claimed = true;
        Ok(FusionJob { jobs: self.clone(), id, cancelled: entry.cancelled.clone() })
    }
}

impl FusionJob {
    fn finish(&self) -> AppResult<()> {
        let mut jobs = self.jobs.0.lock().map_err(|_| failed("无法保存融合任务状态"))?;
        if jobs.remove(&self.id).is_none() {
            return Err(failed("已取消融合"));
        }
        Ok(())
    }
}

impl Drop for FusionJob {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.jobs.0.lock() {
            jobs.remove(&self.id);
        }
    }
}

#[tauri::command]
pub fn prepare_canvas_fusion(jobs: State<'_, CanvasFusionJobs>) -> AppResult<String> {
    jobs.prepare().map(|id| id.to_string())
}

#[tauri::command]
pub fn cancel_canvas_fusion(jobs: State<'_, CanvasFusionJobs>, job_id: String) -> AppResult<bool> {
    let id = uuid::Uuid::parse_str(&job_id).map_err(|_| failed("无效的融合任务编号"))?;
    jobs.cancel(id)
}

fn ensure_fusion_running(cancel: Option<&AtomicBool>) -> AppResult<()> {
    if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
        return Err(failed("已取消融合"));
    }
    Ok(())
}

#[derive(Clone, Copy, Default)]
struct FusionRender<'a> {
    feather: f32,
    feather_pixels: Option<f32>,
    cancel: Option<&'a AtomicBool>,
    blend_mode: FusionBlend,
}

fn failed(message: impl Into<String>) -> AppError {
    AppError::Invalid(message.into())
}

pub(crate) async fn worker<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|err| AppError::State(err.to_string()))?
}

pub(crate) fn output_path(state: &AppState, suffix: &str) -> AppResult<PathBuf> {
    let dir = state.0.data_dir.join("canvas-outputs");
    fs::create_dir_all(&dir)?;
    Ok(dir.join(format!("{}.{}", uuid::Uuid::new_v4(), suffix)))
}

#[tauri::command]
pub async fn pick_canvas_files(multiple: bool) -> Vec<String> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_title("选择画布素材")
        .add_filter("画布素材", FILE_TYPES);
    let files = if multiple {
        dialog.pick_files().await.unwrap_or_default()
    } else {
        dialog.pick_file().await.into_iter().collect()
    };
    files
        .iter()
        .map(|file| file.path().to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
pub async fn read_canvas_media(path: String) -> AppResult<tauri::ipc::Response> {
    worker(move || {
        let path = Path::new(&path);
        if !matches!(
            extension(path).as_str(),
            "mp4" | "mov" | "mkv" | "webm" | "mp3" | "wav" | "m4a" | "aac" | "ogg" | "flac"
        ) {
            return Err(failed("请选择视频或音频文件"));
        }
        if fs::metadata(path)?.len() > 128 * 1024 * 1024 {
            return Err(failed("该文件超过 128 MB，请使用系统播放器预览"));
        }
        Ok(tauri::ipc::Response::new(fs::read(path)?))
    })
    .await
}

#[tauri::command]
pub fn open_canvas_file(path: String) -> AppResult<()> {
    let path = fs::canonicalize(path)?;
    if !path.is_file() || !FILE_TYPES.contains(&extension(&path).as_str()) {
        return Err(failed("请选择可打开的画布素材"));
    }
    #[cfg(windows)]
    {
        open_with_default_app(dunce::simplified(&path).as_os_str())
            .map_err(|_| failed("无法打开文件，请检查系统是否已安装对应应用"))
    }
    #[cfg(not(windows))]
    {
        open_with_default_app(path.as_os_str())?;
        Ok(())
    }
}

pub(crate) fn open_with_default_app(target: &std::ffi::OsStr) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "shell32")]
        unsafe extern "system" {
            fn ShellExecuteW(
                hwnd: *mut c_void,
                operation: *const u16,
                file: *const u16,
                parameters: *const u16,
                directory: *const u16,
                show: i32,
            ) -> isize;
        }
        let filename: Vec<u16> = target.encode_wide().chain([0]).collect();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                std::ptr::null(),
                filename.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result <= 32 {
            return Err(std::io::Error::from_raw_os_error(result as i32));
        }
    }
    #[cfg(not(windows))]
    {
        Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
            .arg(target)
            .spawn()?;
    }
    Ok(())
}

#[tauri::command]
pub async fn read_canvas_table_file(path: String) -> AppResult<String> {
    worker(move || {
        let path = Path::new(&path);
        if !matches!(extension(path).as_str(), "csv" | "tsv" | "txt")
            || fs::metadata(path)?.len() > 1024 * 1024
        {
            return Err(failed("请选择 1 MB 以内的 UTF-8 CSV、TSV 或文本文件"));
        }
        Ok(fs::read_to_string(path)?
            .trim_start_matches('\u{feff}')
            .to_owned())
    })
    .await
}

#[derive(Clone, Copy, Deserialize)]
pub struct Region {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

impl Region {
    fn pixels(self, width: u32, height: u32) -> AppResult<(u32, u32, u32, u32)> {
        if ![self.x, self.y, self.width, self.height]
            .iter()
            .all(|n| n.is_finite())
        {
            return Err(failed("请选择有效的图片区域"));
        }
        let x = (self.x.clamp(0., 1.) * width as f32).round() as u32;
        let y = (self.y.clamp(0., 1.) * height as f32).round() as u32;
        let right = ((self.x + self.width).clamp(0., 1.) * width as f32).round() as u32;
        let bottom = ((self.y + self.height).clamp(0., 1.) * height as f32).round() as u32;
        if right <= x || bottom <= y {
            return Err(failed("请在图片上框选一个区域"));
        }
        Ok((x, y, right - x, bottom - y))
    }
}

#[derive(Clone, Copy, Deserialize)]
struct MaskPoint {
    x: f32,
    y: f32,
}

#[derive(Deserialize)]
pub struct MaskStroke {
    erase: bool,
    size: f32,
    points: Vec<MaskPoint>,
    region: Option<Region>,
}

#[derive(Deserialize)]
pub struct FusionPatch {
    path: String,
    region: Option<Region>,
    adjustment: Option<FusionAdjustment>,
    mask: Option<Vec<MaskStroke>>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct FusionAdjustment {
    offset_x: f32,
    offset_y: f32,
    scale: Option<f32>,
    rotation: f32,
    stretch: Option<bool>,
    changed_only: bool,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FusionOverlap {
    Reject,
    #[default]
    Ordered,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FusionBlend {
    #[default]
    Feather,
    Poisson,
}

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
pub enum ImageEdit {
    Color {
        source: String,
        reference: String,
        strength: f32,
        preserve_light: bool,
    },
    Fusion {
        source: String,
        patch: String,
        region: Region,
        feather: f32,
    },
    #[serde(rename_all = "camelCase")]
    FusionPatches {
        source: String,
        patches: Vec<FusionPatch>,
        feather_pixels: Option<f32>,
        feather: Option<f32>,
        #[serde(default)]
        overlap: FusionOverlap,
        #[serde(default)]
        blend_mode: FusionBlend,
    },
    Crop {
        source: String,
        region: Region,
    },
    #[serde(rename_all = "camelCase")]
    Rotate {
        source: String,
        quarter_turns: i8,
        flip_horizontal: bool,
        flip_vertical: bool,
    },
    Protect {
        source: String,
        strokes: Vec<MaskStroke>,
    },
    ProtectionMask {
        source: String,
        strokes: Vec<MaskStroke>,
    },
    Grid {
        sources: Vec<String>,
        #[serde(flatten)]
        layout: GridLayout,
    },
    StitchVertical {
        sources: Vec<String>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GridLayout {
    columns: u32,
    rows: Option<u32>,
    cell_width: Option<u32>,
    cell_height: Option<u32>,
    gap: Option<u32>,
    long_edge: Option<u32>,
    #[serde(default)]
    white_canvas: bool,
}

fn canvas_reader(path: &str) -> image::ImageResult<ImageReader<BufReader<fs::File>>> {
    Ok(ImageReader::open(path)?.with_guessed_format()?)
}

fn canvas_dimensions(path: &str) -> image::ImageResult<(u32, u32)> {
    canvas_reader(path)?.into_dimensions()
}

fn open_image(path: &str) -> AppResult<DynamicImage> {
    canvas_reader(path)
        .and_then(ImageReader::decode)
        .map_err(|err| failed(format!("无法读取图片 {path}：{err}")))
}

fn rotate_canvas_image(image: DynamicImage, quarter_turns: i8, flip_horizontal: bool, flip_vertical: bool) -> DynamicImage {
    let mut image = match quarter_turns.rem_euclid(4) {
        1 => image.rotate90(),
        2 => image.rotate180(),
        3 => image.rotate270(),
        _ => image,
    };
    if flip_horizontal { image = image.fliph(); }
    if flip_vertical { image = image.flipv(); }
    image
}

#[cfg(test)]
#[test]
fn rotation_and_mirror_keep_rgba_pixels_in_the_expected_order() {
    let original = RgbaImage::from_fn(3, 2, |x, y| Rgba([(x + y * 3) as u8, 50, 100, 160]));
    let result = rotate_canvas_image(original.into(), 1, true, false).into_rgba8();
    assert_eq!(result.dimensions(), (2, 3));
    assert_eq!(result.pixels().map(|pixel| pixel.0).collect::<Vec<_>>(),
        [0, 3, 1, 4, 2, 5].map(|value| [value, 50, 100, 160]));
}

pub(crate) fn read_canvas_edit_image(reader: impl BufRead + Seek) -> AppResult<DynamicImage> {
    let mut decoder = ImageReader::new(reader)
        .with_guessed_format()?
        .into_decoder()
        .map_err(|error| failed(format!("无法读取编辑图片：{error}")))?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > 64_000_000 {
        return Err(failed("图片过大，请缩小后再编辑"));
    }
    let orientation = decoder.orientation()
        .map_err(|error| failed(format!("无法读取图片方向：{error}")))?;
    let mut image = DynamicImage::from_decoder(decoder)
        .map_err(|error| failed(format!("无法读取编辑图片：{error}")))?;
    image.apply_orientation(orientation);
    Ok(image)
}

fn stamp_mask(mask: &mut image::GrayImage, x: f32, y: f32, radius: f32, alpha: u8) {
    let width = mask.width() as usize;
    let top = (y - radius).ceil().max(0.) as usize;
    let bottom = ((y + radius).floor() as usize + 1).min(mask.height() as usize);
    for row in top..bottom {
        let half = (radius * radius - (row as f32 - y).powi(2)).max(0.).sqrt();
        let left = (x - half).ceil().max(0.) as usize;
        let right = ((x + half).floor() as usize + 1).min(width);
        if left < right {
            mask.as_mut()[row * width + left..row * width + right].fill(alpha);
        }
    }
}

fn rasterize_mask(
    width: u32,
    height: u32,
    strokes: &[MaskStroke],
    diameter: std::ops::RangeInclusive<f32>,
    cancel: Option<&AtomicBool>,
) -> AppResult<image::GrayImage> {
    if strokes
        .iter()
        .map(|stroke| stroke.points.len() + usize::from(stroke.region.is_some()))
        .sum::<usize>()
        > 8192
    {
        return Err(failed("标记笔迹过多，请清空后重新标记"));
    }
    let mut mask = image::GrayImage::new(width, height);
    let mut rows_to_stamp = 0u64;
    let mut rectangle_pixels = 0u64;
    for stroke in strokes {
        ensure_fusion_running(cancel)?;
        let alpha = if stroke.erase { 0 } else { 255 };
        if let Some(region) = stroke.region {
            let (x, y, region_width, region_height) = region.pixels(width, height)?;
            rectangle_pixels += u64::from(region_width) * u64::from(region_height);
            if rectangle_pixels > 50_000_000 {
                return Err(failed("保护区域的框选过多，请减少重叠区域后重试"));
            }
            for row in y..y + region_height {
                ensure_fusion_running(cancel)?;
                let start = (row * width + x) as usize;
                mask.as_mut()[start..start + region_width as usize].fill(alpha);
            }
            continue;
        }
        if !stroke.size.is_finite()
            || !stroke
                .points
                .iter()
                .all(|point| point.x.is_finite() && point.y.is_finite())
        {
            return Err(failed("保护区域包含无效坐标"));
        }
        let radius = (stroke.size.clamp(*diameter.start(), *diameter.end()) * width.min(height) as f32 / 2.).max(1.);
        let position = |point: MaskPoint| {
            (
                point.x.clamp(0., 1.) * (width - 1) as f32,
                point.y.clamp(0., 1.) * (height - 1) as f32,
            )
        };
        if let Some(first) = stroke.points.first().copied() {
            let (x, y) = position(first);
            stamp_mask(&mut mask, x, y, radius, alpha);
        }
        for points in stroke.points.windows(2) {
            ensure_fusion_running(cancel)?;
            let (x, y) = position(points[0]);
            let (end_x, end_y) = position(points[1]);
            let (dx, dy) = (end_x - x, end_y - y);
            let steps = (dx.hypot(dy) / (radius / 3.).max(0.5)).ceil() as u32;
            rows_to_stamp += u64::from(steps) * (radius * 2. + 1.) as u64;
            if rows_to_stamp > 25_000_000 {
                return Err(failed("保护区域的笔迹过于复杂，请减少笔迹后重试"));
            }
            for step in 1..=steps {
                let t = step as f32 / steps as f32;
                stamp_mask(&mut mask, x + dx * t, y + dy * t, radius, alpha);
            }
        }
    }
    Ok(mask)
}

fn png_bytes(image: &DynamicImage) -> AppResult<Vec<u8>> {
    let mut bytes = Cursor::new(Vec::new());
    image.write_to(&mut bytes, ImageFormat::Png)
        .map_err(|error| failed(format!("无法编码编辑图片：{error}")))?;
    Ok(bytes.into_inner())
}

fn erase_upload_mask(mask: &image::GrayImage) -> RgbaImage {
    RgbaImage::from_fn(mask.width(), mask.height(), |x, y| {
        Rgba([255, 255, 255, 255 - mask.get_pixel(x, y)[0]])
    })
}

fn apply_erase_result(source: &mut RgbaImage, mask: &image::GrayImage, generated: &RgbaImage) {
    let (width, height) = source.dimensions();
    let same_size = generated.dimensions() == (width, height);
    for (x, y, value) in mask.enumerate_pixels() {
        if value[0] == 0 {
            continue;
        }
        let replacement = if same_size {
            Some(*generated.get_pixel(x, y))
        } else {
            image::imageops::sample_bilinear(
                generated,
                (x as f32 + 0.5) / width as f32,
                (y as f32 + 0.5) / height as f32,
            )
        };
        if let Some(pixel) = replacement {
            source.put_pixel(x, y, pixel);
        }
    }
}

fn protect_image(source: DynamicImage, strokes: &[MaskStroke]) -> AppResult<DynamicImage> {
    let mut image = if source.width().max(source.height()) > 1536 {
        source
            .resize(1536, 1536, image::imageops::FilterType::Triangle)
            .into_rgba8()
    } else {
        source.into_rgba8()
    };
    let (width, height) = image.dimensions();
    let mask = rasterize_mask(width, height, strokes, 0.005..=0.2, None)?;
    let mut bounds = (width, height, 0u32, 0u32);
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        if mask.get_pixel(x, y)[0] == 0 {
            *pixel = Rgba([0, 0, 0, 0]);
        } else if pixel[3] > 0 {
            bounds = (
                bounds.0.min(x),
                bounds.1.min(y),
                bounds.2.max(x + 1),
                bounds.3.max(y + 1),
            );
        }
    }
    let (left, top, right, bottom) = bounds;
    if right <= left || bottom <= top {
        return Err(failed("请用画笔标记需要保护的区域"));
    }
    Ok(DynamicImage::ImageRgba8(
        image.view(left, top, right - left, bottom - top).to_image(),
    ))
}

fn protection_mask(source: &str, strokes: &[MaskStroke]) -> AppResult<DynamicImage> {
    let (width, height) = canvas_dimensions(source)
        .map_err(|err| failed(format!("无法读取原图：{err}")))?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 64_000_000 {
        return Err(failed("图片尺寸过大，无法生成蒙版"));
    }
    let mask = rasterize_mask(width, height, strokes, 0.00001..=1.0, None)?;
    if !mask.as_raw().iter().any(|&value| value > 0) {
        return Err(failed("请先涂抹需要保护的区域"));
    }
    Ok(DynamicImage::ImageLuma8(mask))
}

#[tauri::command]
pub async fn canvas_image_size(path: String) -> AppResult<(u32, u32)> {
    worker(move || {
        canvas_dimensions(&path)
            .map_err(|error| failed(format!("无法读取图片尺寸 {path}：{error}")))
    })
    .await
}

const D65_WHITE: [f64; 3] = [0.95047, 1., 1.08883];
const LAB_DELTA: f64 = 6. / 29.;

fn srgb_linear_codes() -> [f64; 256] {
    std::array::from_fn(|code| {
        let value = code as f64 / 255.;
        if value <= 0.04045 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    })
}

fn srgb_to_lab(pixel: &Rgba<u8>, linear_codes: &[f64; 256]) -> [f64; 3] {
    let [red, green, blue] = std::array::from_fn(|i| linear_codes[usize::from(pixel[i])]);
    let xyz = [
        0.4124564 * red + 0.3575761 * green + 0.1804375 * blue,
        0.2126729 * red + 0.7151522 * green + 0.0721750 * blue,
        0.0193339 * red + 0.1191920 * green + 0.9503041 * blue,
    ];
    let [x, y, z] = std::array::from_fn(|i| {
        let v = xyz[i] / D65_WHITE[i];
        if v > LAB_DELTA.powi(3) {
            v.cbrt()
        } else {
            v / (3. * LAB_DELTA.powi(2)) + 4. / 29.
        }
    });
    [116. * y - 16., 500. * (x - y), 200. * (y - z)]
}

fn lab_to_srgb([lightness, a, b]: [f64; 3]) -> [u8; 3] {
    let y = (lightness + 16.) / 116.;
    let normalized = [y + a / 500., y, y - b / 200.];
    let [x, y, z] = std::array::from_fn(|i| {
        let v = normalized[i];
        D65_WHITE[i] * if v > LAB_DELTA {
            v.powi(3)
        } else {
            3. * LAB_DELTA.powi(2) * (v - 4. / 29.)
        }
    });
    [
        3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
        -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
        0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
    ].map(|value| {
        let code = if value <= 0.0031308 {
            12.92 * value
        } else {
            1.055 * value.powf(1. / 2.4) - 0.055
        };
        (255. * code.clamp(0., 1.)).round() as u8
    })
}

fn color_stats(image: &RgbaImage, linear_codes: &[f64; 256]) -> Option<[(f64, f64); 3]> {
    let mut sum = [0.0; 3];
    let mut squares = [0.0; 3];
    let mut weight = 0.0;
    for pixel in image.pixels() {
        let alpha = f64::from(pixel[3]) / 255.;
        if alpha == 0. {
            continue;
        }
        for (channel, value) in srgb_to_lab(pixel, linear_codes).into_iter().enumerate() {
            sum[channel] += value * alpha;
            squares[channel] += value * value * alpha;
        }
        weight += alpha;
    }
    (weight > 0.).then(|| {
        std::array::from_fn(|i| {
            let mean = sum[i] / weight;
            (mean, (squares[i] / weight - mean * mean).max(0.).sqrt())
        })
    })
}

fn transfer_color(
    source: &mut RgbaImage,
    reference: &RgbaImage,
    strength: f32,
    preserve_light: bool,
) {
    if strength == 0. {
        return;
    }
    let strength = f64::from(strength);
    let linear_codes = srgb_linear_codes();
    let (Some(from), Some(to)) = (
        color_stats(source, &linear_codes),
        color_stats(reference, &linear_codes),
    ) else {
        return;
    };
    let scales: [f64; 3] = std::array::from_fn(|i| (to[i].1 / from[i].1.max(1e-6)).min(4.));
    for pixel in source.pixels_mut() {
        if pixel[3] == 0 {
            continue;
        }
        let mut lab = srgb_to_lab(pixel, &linear_codes);
        for i in if preserve_light { 1..3 } else { 0..3 } {
            let target = (lab[i] - from[i].0) * scales[i] + to[i].0;
            lab[i] += (target - lab[i]) * strength;
        }
        pixel.0[..3].copy_from_slice(&lab_to_srgb(lab));
    }
}

fn merge_patch(
    base: &mut RgbaImage,
    patch: &RgbaImage,
    region: Region,
    feather: f32,
    feather_pixels: Option<f32>,
) -> AppResult<()> {
    let (left, top, width, height) = region.pixels(base.width(), base.height())?;
    let patch =
        image::imageops::resize(patch, width, height, image::imageops::FilterType::Lanczos3);
    let fade = feather_pixels
        .unwrap_or_else(|| feather.clamp(0., 1.) * width.min(height) as f32 / 2.)
        .clamp(0., width.min(height) as f32 / 2.);
    for (x, y, pixel) in patch.enumerate_pixels() {
        use image::Pixel;
        let mut overlay = *pixel;
        if fade > 0. {
            let distance = x.min(width - 1 - x).min(y.min(height - 1 - y)) as f32;
            overlay[3] = (overlay[3] as f32 * (distance / fade).min(1.)).round() as u8;
        }
        base.get_pixel_mut(left + x, top + y).blend(&overlay);
    }
    Ok(())
}

fn pixel_distance(a: &Rgba<u8>, b: &Rgba<u8>) -> u32 {
    (0..4).map(|channel| a[channel].abs_diff(b[channel]) as u32).sum()
}

fn locate_fusion_patch(base: &RgbaImage, patch: &RgbaImage, cancel: Option<&AtomicBool>) -> Option<Region> {
    let (width, height) = patch.dimensions();
    let max_x = base.width().checked_sub(width)?;
    let max_y = base.height().checked_sub(height)?;
    if width < 8 || height < 8 || (max_x as u64 + 1) * (max_y as u64 + 1) > 16_000_000 {
        return None;
    }
    // An edited patch may have a new center. Use opaque samples from its perimeter.
    let mut samples = Vec::with_capacity(24);
    for index in 1..=6 {
        let x = (width - 1) * index / 7;
        let y = (height - 1) * index / 7;
        samples.extend([(x, 1), (x, height - 2), (1, y), (width - 2, y)]);
    }
    let samples: Vec<_> = samples
        .into_iter()
        .map(|(x, y)| (x, y, patch.get_pixel(x, y)))
        .filter(|(_, _, color)| color[3] >= 240)
        .collect();
    let first = samples.first()?.2;
    let (anchor_x, anchor_y, anchor) = *samples
        .iter()
        .max_by_key(|(_, _, color)| pixel_distance(color, first))?;
    if samples.len() < 8 || pixel_distance(anchor, first) < 36 {
        return None;
    }
    let mut best: Option<(u32, u32, u32)> = None;
    let mut second = u32::MAX;
    let error_limit = 34 * samples.len() as u32;
    for y in 0..=max_y {
        if ensure_fusion_running(cancel).is_err() {
            return None;
        }
        for x in 0..=max_x {
            if pixel_distance(anchor, base.get_pixel(x + anchor_x, y + anchor_y)) > 40 {
                continue;
            }
            let mut error = 0;
            for &(dx, dy, color) in &samples {
                error += pixel_distance(color, base.get_pixel(x + dx, y + dy));
                if error > error_limit {
                    break;
                }
            }
            if error > error_limit {
                continue;
            }
            if let Some((bx, by, previous)) = best {
                if x.abs_diff(bx) <= 1 && y.abs_diff(by) <= 1 {
                    if error < previous {
                        best = Some((x, y, error));
                    }
                } else if error < previous {
                    second = second.min(previous);
                    best = Some((x, y, error));
                } else {
                    second = second.min(error);
                }
            } else {
                best = Some((x, y, error));
            }
        }
    }
    let (x, y, error) = best?;
    if second.saturating_sub(error) < 8 * samples.len() as u32 {
        return None;
    }
    Some(Region {
        x: x as f32 / base.width() as f32,
        y: y as f32 / base.height() as f32,
        width: width as f32 / base.width() as f32,
        height: height as f32 / base.height() as f32,
    })
}

fn merge_adjusted_patch(
    output: &mut RgbaImage,
    original: &RgbaImage,
    patch: &RgbaImage,
    region: Region,
    settings: (Option<&FusionAdjustment>, Option<&[MaskStroke]>),
    render: FusionRender<'_>,
    mut occupied: Option<&mut image::GrayImage>,
) -> AppResult<()> {
    use image::Pixel;
    ensure_fusion_running(render.cancel)?;
    let (left, top, width, height) = region.pixels(original.width(), original.height())?;
    let defaults = FusionAdjustment::default();
    let adjustment = settings.0.unwrap_or(&defaults);
    let mask = settings.1.map(|strokes| {
        let scale = (1000. / width.max(height) as f32).min(1.);
        let mask_width = (width as f32 * scale).round().max(1.) as u32;
        let mask_height = (height as f32 * scale).round().max(1.) as u32;
        rasterize_mask(mask_width, mask_height, strokes, 0.0..=120. / mask_width.min(mask_height) as f32, render.cancel)
    }).transpose()?;
    let scale = adjustment.scale.unwrap_or(1.);
    if !(0.05..=8.).contains(&scale)
        || ![adjustment.offset_x, adjustment.offset_y, adjustment.rotation]
            .iter()
            .all(|value| value.is_finite())
    {
        return Err(failed("请检查偏移、缩放和旋转参数"));
    }
    let (mut w, mut h) = (width as f32 * scale, height as f32 * scale);
    if adjustment.stretch == Some(false) {
        let ratio = (w / patch.width() as f32).min(h / patch.height() as f32);
        w = patch.width() as f32 * ratio;
        h = patch.height() as f32 * ratio;
    }
    let (w, h) = (w.round().max(1.) as u32, h.round().max(1.) as u32);
    let (half_w, half_h) = (w as f32 / 2., h as f32 / 2.);
    let cx = left as f32 + width as f32 / 2. + adjustment.offset_x;
    let cy = top as f32 + height as f32 / 2. + adjustment.offset_y;
    let (sin, cos) = adjustment.rotation.rem_euclid(360.).to_radians().sin_cos();
    let span_x = half_w * cos.abs() + half_h * sin.abs();
    let span_y = half_w * sin.abs() + half_h * cos.abs();
    let x_start = (cx - span_x).floor().clamp(0., original.width() as f32) as u32;
    let x_end = (cx + span_x).ceil().clamp(0., original.width() as f32) as u32;
    let y_start = (cy - span_y).floor().clamp(0., original.height() as f32) as u32;
    let y_end = (cy + span_y).ceil().clamp(0., original.height() as f32) as u32;
    if x_start >= x_end || y_start >= y_end {
        return Err(failed("调整后的区域超出原图，请减小偏移或缩放"));
    }
    if u64::from(w) * u64::from(h) > 36_000_000 {
        return Err(failed("调整后的区域太大，请减小缩放"));
    }
    let mut poisson = if matches!(render.blend_mode, FusionBlend::Poisson) {
        let (width, height) = (x_end - x_start, y_end - y_start);
        if u64::from(width) * u64::from(height) > 36_000_000 {
            return Err(failed("泊松融合区域太大，请缩小或拆分区域"));
        }
        Some((RgbaImage::new(width, height), image::GrayImage::new(width, height)))
    } else {
        None
    };
    let patch = image::imageops::resize(patch, w, h, image::imageops::FilterType::Lanczos3);
    let max_fade = w.min(h) as f32 / 2.;
    let fade = render.feather_pixels.unwrap_or(render.feather.clamp(0., 1.) * max_fade).clamp(0., max_fade);
    for y in y_start..y_end {
        ensure_fusion_running(render.cancel)?;
        for x in x_start..x_end {
            let (dx, dy) = (x as f32 + 0.5 - cx, y as f32 + 0.5 - cy);
            let px = dx * cos + dy * sin + half_w;
            let py = -dx * sin + dy * cos + half_h;
            if px < 0. || py < 0. || px >= w as f32 || py >= h as f32 {
                continue;
            }
            let (px, py) = (px as u32, py as u32);
            let mut overlay = *patch.get_pixel(px, py);
            if let Some((source, _)) = &mut poisson {
                source.put_pixel(x - x_start, y - y_start, overlay);
            }
            if let Some(mask) = &mask {
                if x < left || x >= left + width || y < top || y >= top + height {
                    continue;
                }
                let mask_x = (u64::from(x - left) * u64::from(mask.width()) / u64::from(width)) as u32;
                let mask_y = (u64::from(y - top) * u64::from(mask.height()) / u64::from(height)) as u32;
                if mask.get_pixel(mask_x, mask_y)[0] == 0 {
                    continue;
                }
            }
            if adjustment.changed_only && pixel_distance(&overlay, original.get_pixel(x, y)) < 30 {
                continue;
            }
            if fade > 0. {
                let edge = px.min(w - 1 - px).min(py.min(h - 1 - py));
                overlay[3] = (overlay[3] as f32 * (edge as f32 / fade).min(1.)).round() as u8;
            }
            if overlay[3] == 0 {
                continue;
            }
            if let Some(occupied) = occupied.as_deref_mut() {
                let written = occupied.get_pixel_mut(x, y);
                if written[0] != 0 {
                    return Err(failed("融合区域有重叠。请调整区域，或在融合设置中选择按列表顺序叠加"));
                }
                written[0] = 1;
            }
            if let Some((_, opacity)) = &mut poisson {
                opacity.put_pixel(x - x_start, y - y_start, image::Luma([overlay[3]]));
            } else {
                output.get_pixel_mut(x, y).blend(&overlay);
            }
        }
    }
    if let Some((source, opacity)) = poisson {
        canvas_poisson::blend(output, (x_start, y_start), &source, &opacity, || ensure_fusion_running(render.cancel))?;
    }
    Ok(())
}

fn merge_fusion_patches(
    base: RgbaImage,
    patches: Vec<FusionPatch>,
    overlap: FusionOverlap,
    render: FusionRender<'_>,
) -> AppResult<RgbaImage> {
    if patches.is_empty() || patches.len() > 20 {
        return Err(failed("请选择 1–20 个融合区域"));
    }
    // Locate against the original image, before any earlier patch changes its pixels.
    let mut merged = base.clone();
    let mut occupied = matches!(overlap, FusionOverlap::Reject)
        .then(|| image::GrayImage::new(base.width(), base.height()));
    for (index, patch) in patches.into_iter().enumerate() {
        ensure_fusion_running(render.cancel)?;
        let image = open_image(&patch.path)?.into_rgba8();
        let region = if let Some(region) = patch.region {
            region
        } else {
            let located = locate_fusion_patch(&base, &image, render.cancel);
            ensure_fusion_running(render.cancel)?;
            located.ok_or_else(|| {
                failed(format!("无法可靠定位区域 {}。请填写它在原图中的位置。", index + 1))
            })?
        };
        if patch.adjustment.is_none() && patch.mask.is_none() && occupied.is_none() && render.cancel.is_none()
            && matches!(render.blend_mode, FusionBlend::Feather) {
            merge_patch(&mut merged, &image, region, render.feather, render.feather_pixels)?;
        } else {
            merge_adjusted_patch(
                &mut merged, &base, &image, region,
                (patch.adjustment.as_ref(), patch.mask.as_deref()), render, occupied.as_mut(),
            )?;
        }
    }
    Ok(merged)
}

fn image_grid(sources: Vec<String>, layout: GridLayout) -> AppResult<RgbaImage> {
    let GridLayout {
        columns,
        rows,
        cell_width,
        cell_height,
        gap,
        long_edge,
        white_canvas,
    } = layout;
    if sources.is_empty() || sources.len() > 100 || !(1..=10).contains(&columns) {
        return Err(failed("请选择 1–100 张图片和 1–10 列"));
    }
    let count = sources.len() as u32;
    let columns =
        if rows.is_some() || cell_width.is_some() || cell_height.is_some() || gap.is_some() || long_edge.is_some() {
            columns
        } else {
            columns.min(count)
        };
    let minimum_rows = count.div_ceil(columns);
    let rows = rows.unwrap_or(minimum_rows);
    if rows < minimum_rows || rows > 100 {
        return Err(failed(format!(
            "当前图片需要至少 {minimum_rows} 行，最多可设 100 行"
        )));
    }
    let gap = gap.unwrap_or(0);
    let (cell_width, cell_height, background) = if let Some(long_edge) = long_edge {
        if !matches!(long_edge, 1024 | 2048 | 4096) || gap > 240 {
            return Err(failed("请选择 1K、2K 或 4K，间距须为 0–240 像素"));
        }
        let mut size = (1, 1);
        for path in &sources {
            let (width, height) = canvas_dimensions(path)
                .map_err(|err| failed(format!("无法读取图片 {path}：{err}")))?;
            size = (size.0.max(width), size.1.max(height));
        }
        (size.0, size.1, Rgba([0, 0, 0, 0]))
    } else {
        let cell_width = cell_width.unwrap_or(720);
        let cell_height = cell_height.unwrap_or(720);
        if !(32..=2048).contains(&cell_width) || !(32..=2048).contains(&cell_height) || gap > 256 {
            return Err(failed("单格宽高须为 32–2048 像素，间距须为 0–256 像素"));
        }
        (cell_width, cell_height, Rgba([255, 255, 255, 255]))
    };
    let cell_width = u64::from(cell_width);
    let cell_height = u64::from(cell_height);
    let gap = u64::from(gap);
    let logical_width = u64::from(columns) * (cell_width + gap) - gap;
    let logical_height = u64::from(rows) * (cell_height + gap) - gap;
    let scale = long_edge.map_or(1.0, |edge| f64::from(edge) / logical_width.max(logical_height) as f64);
    let scaled = |distance: u64| (distance as f64 * scale).round() as u32;
    let width = scaled(logical_width).max(1);
    let height = scaled(logical_height).max(1);
    if u64::from(width) * u64::from(height) > 64_000_000 {
        return Err(failed("拼接图过大，请减小单格尺寸或减少行列"));
    }
    let background = if white_canvas { Rgba([255, 255, 255, 255]) } else { background };
    let filter = if white_canvas { image::imageops::FilterType::Triangle } else { image::imageops::FilterType::Lanczos3 };
    let mut grid = RgbaImage::from_pixel(width, height, background);
    for (index, path) in sources.iter().enumerate() {
        let left = u64::from(index as u32 % columns) * (cell_width + gap);
        let top = u64::from(index as u32 / columns) * (cell_height + gap);
        let fitted_width = (scaled(left + cell_width) - scaled(left)).max(1);
        let fitted_height = (scaled(top + cell_height) - scaled(top)).max(1);
        let thumbnail = open_image(path)?
            .resize(fitted_width, fitted_height, filter)
            .into_rgba8();
        let left = scaled(left) + (fitted_width - thumbnail.width()) / 2;
        let top = scaled(top) + (fitted_height - thumbnail.height()) / 2;
        image::imageops::overlay(&mut grid, &thumbnail, left.into(), top.into());
    }
    Ok(grid)
}

fn vertical_strip_size(dimensions: &[(u32, u32)]) -> AppResult<(u32, Vec<u32>)> {
    const MAX_PIXELS: u64 = 64_000_000;
    if dimensions.is_empty() || dimensions.iter().any(|&(w, h)| w == 0 || h == 0) {
        return Err(failed("分屏图片尺寸无效"));
    }
    let scaled_height = |(w, h): (u32, u32), width: u32| {
        let divisor = u64::from(w);
        ((u64::from(h) * u64::from(width) + divisor / 2) / divisor).max(1)
    };
    let fits = |width: u32| {
        let height = dimensions.iter().fold(0u64, |total, &size| {
            total.saturating_add(scaled_height(size, width))
        });
        height <= MAX_PIXELS / u64::from(width)
    };
    if !fits(1) {
        return Err(failed("分屏图片过高，无法拼接成长图"));
    }
    // Find the widest common size that fits every screen, including rounding per row.
    let mut width = 1;
    let mut upper = dimensions.iter().map(|&(w, _)| w).max().unwrap_or(1);
    while width < upper {
        let trial = width + (upper - width).div_ceil(2);
        if fits(trial) {
            width = trial;
        } else {
            upper = trial - 1;
        }
    }
    let heights = dimensions.iter().map(|&size| scaled_height(size, width) as u32).collect();
    Ok((width, heights))
}

fn stitch_vertical_strip(sources: &[String]) -> AppResult<RgbaImage> {
    if !(2..=100).contains(&sources.len()) {
        return Err(failed("请选择 2–100 屏成图拼接"));
    }
    let dimensions: Vec<_> = sources.iter().enumerate().map(|(index, path)| {
        canvas_dimensions(path)
            .map_err(|err| failed(format!("无法读取第 {} 屏成图：{err}", index + 1)))
    }).collect::<AppResult<_>>()?;
    let (width, heights) = vertical_strip_size(&dimensions)?;
    let mut output = RgbaImage::new(width, heights.iter().sum());
    let mut y = 0;
    for (path, height) in sources.iter().zip(heights) {
        let image = open_image(path)?;
        let image = if image.dimensions() == (width, height) {
            image.into_rgba8()
        } else {
            image.resize_exact(width, height, image::imageops::FilterType::Lanczos3).into_rgba8()
        };
        image::imageops::replace(&mut output, &image, 0, i64::from(y));
        y += height;
    }
    Ok(output)
}

fn split_intervals(mut lines: Vec<f64>, length: u32, gap: u32) -> AppResult<Vec<(u32, u32)>> {
    if lines.len() > 20 || lines.iter().any(|&line| !(0.0..1.0).contains(&line) || line == 0.0) {
        return Err(failed("每个方向最多可设置 20 条图内切割线"));
    }
    lines.sort_by(f64::total_cmp);
    let mut cuts = vec![0];
    cuts.extend(lines.into_iter().map(|line| (line * f64::from(length)).round() as u32));
    cuts.push(length);
    cuts.windows(2).enumerate().map(|(index, pair)| {
        let start = pair[0].saturating_add(if index == 0 { 0 } else { gap.div_ceil(2) });
        let end = pair[1].saturating_sub(if index + 2 == cuts.len() { 0 } else { gap / 2 });
        if end <= start {
            return Err(failed("间距过大或切割线过近，请调整后重试"));
        }
        Ok((start, end - start))
    }).collect()
}

fn write_grid_slices(
    image: &DynamicImage,
    horizontal: Vec<f64>,
    vertical: Vec<f64>,
    gap: u32,
    output_dir: &Path,
) -> AppResult<Vec<String>> {
    let rows = split_intervals(horizontal, image.height(), gap)?;
    let columns = split_intervals(vertical, image.width(), gap)?;
    fs::create_dir_all(output_dir)?;
    let batch = output_dir.join(format!("grid-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&batch)?;
    let mut written = Vec::with_capacity(rows.len() * columns.len());
    for (row, (top, height)) in rows.into_iter().enumerate() {
        for (column, &(left, width)) in columns.iter().enumerate() {
            let path = batch.join(format!("{}-{}.png", row + 1, column + 1));
            if let Err(error) = image.crop_imm(left, top, width, height).save(&path) {
                let _ = fs::remove_file(&path);
                for previous in written {
                    let _ = fs::remove_file(previous);
                }
                let _ = fs::remove_dir(&batch);
                return Err(failed(format!("无法保存裁片：{error}")));
            }
            written.push(path);
        }
    }
    Ok(written.into_iter().map(|path| path.to_string_lossy().into_owned()).collect())
}

#[tauri::command]
pub async fn split_canvas_grid(
    state: NodeState<'_>,
    source: String,
    horizontal: Vec<f64>,
    vertical: Vec<f64>,
    gap: u32,
) -> AppResult<Vec<String>> {
    if gap > 240 {
        return Err(failed("间距须为 0–240 像素"));
    }
    let output_dir = state.current_output_dir();
    worker(move || {
        let image = open_image(&source)?;
        write_grid_slices(&image, horizontal, vertical, gap, &output_dir)
    }).await
}

#[tauri::command]
pub async fn prepare_canvas_perspective(
    state: NodeState<'_>,
    source: String,
    reference: String,
    region: Region,
    corners: Quad,
) -> AppResult<PerspectiveImages> {
    if source == reference {
        return Err(failed("请选择另一张图片作为正确参考图"));
    }
    let crop_path = output_path(&state, "png")?;
    let reference_path = output_path(&state, "png")?;
    worker(move || {
        let source = open_image(&source)?;
        let (x, y, width, height) = region.pixels(source.width(), source.height())?;
        if u64::from(width) * u64::from(height) > 64_000_000 {
            return Err(failed("选区过大，请缩小裁剪框后重试"));
        }
        let reference = open_image(&reference)?.into_rgba8();
        let projected = warp_reference(&reference, width, height, corners)?;
        let crop = source.crop_imm(x, y, width, height);
        save_canvas_edit(&crop, &crop_path, None)?;
        if let Err(error) = save_canvas_edit(&DynamicImage::ImageRgba8(projected), &reference_path, None) {
            let _ = fs::remove_file(&crop_path);
            return Err(error);
        }
        Ok(PerspectiveImages {
            crop: crop_path.to_string_lossy().into_owned(),
            reference: reference_path.to_string_lossy().into_owned(),
        })
    }).await
}

#[derive(Serialize)]
pub struct PerspectiveImages {
    crop: String,
    reference: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EraseRegionInput {
    source: String,
    provider_id: String,
    model: String,
    strokes: Vec<MaskStroke>,
    #[serde(default)]
    prompt: Option<String>,
}

fn canvas_edit_provider(state: &AppState, id: &str, model: &str) -> AppResult<(providers::Provider, String)> {
    let conn = state.0.db.lock().map_err(|error| AppError::State(error.to_string()))?;
    let provider = providers::get(&conn, id)?;
    if provider.transport != providers::Transport::Http || !provider.models.iter().any(|name| name == model)
        || matches!(provider.model_kinds.get(model), Some(image_client::ModelKind::Chat | image_client::ModelKind::Video))
    {
        return Err(failed("请选择支持图片编辑的 HTTP 生图模型"));
    }
    let key = providers::read_active_key(&conn, id)?
        .ok_or_else(|| failed("请先在 API 设置填写生图平台密钥"))?;
    Ok((provider, key))
}

#[tauri::command]
pub async fn erase_canvas_region(state: NodeState<'_>, input: EraseRegionInput) -> AppResult<String> {
    let state = state.inner().clone();
    worker(move || {
        let EraseRegionInput { source, provider_id, model, strokes, prompt } = input;
        let (provider, key) = canvas_edit_provider(&state, &provider_id, &model)?;
        let original = read_canvas_edit_image(BufReader::new(fs::File::open(&source)?))?;
        let (width, height) = original.dimensions();
        let mask = rasterize_mask(width, height, &strokes, 0.0..=1.0, None)?;
        if !mask.as_raw().contains(&255) {
            return Err(failed("请先涂抹要编辑的区域"));
        }
        let resized = (width.max(height) > 2048)
            .then(|| original.resize(2048, 2048, image::imageops::FilterType::Triangle));
        let request_image = resized.as_ref().unwrap_or(&original);
        let request_mask = if resized.is_some() {
            let (w, h) = request_image.dimensions();
            let resized_mask = rasterize_mask(w, h, &strokes, 0.0..=1.0, None)?;
            erase_upload_mask(&resized_mask)
        } else {
            erase_upload_mask(&mask)
        };
        let upload_mask = png_bytes(&DynamicImage::ImageRgba8(request_mask))?;
        if upload_mask.len() >= 4 * 1024 * 1024 {
            return Err(failed("遮罩数据过大，请减少笔迹后重试"));
        }
        crate::media_storage::upload_generation_inputs(&state, &[source], false)?;
        let bytes = image_client::inpaint_marked_region(
            &provider.base_url,
            &key,
            &model,
            prompt.as_deref().unwrap_or(""),
            png_bytes(request_image)?,
            upload_mask,
        ).map_err(failed)?;
        let generated = read_canvas_edit_image(Cursor::new(bytes))?.into_rgba8();
        let mut result = original.into_rgba8();
        apply_erase_result(&mut result, &mask, &generated);
        let output = output_path(&state, "png")?;
        save_canvas_edit(&DynamicImage::ImageRgba8(result), &output, None)?;
        Ok(output.to_string_lossy().into_owned())
    }).await
}

#[derive(Deserialize)]
pub struct ExpansionMargins {
    left: u32,
    right: u32,
    top: u32,
    bottom: u32,
}

#[derive(Clone, Copy)]
struct ExpansionFrame {
    width: u32,
    height: u32,
    x: u32,
    y: u32,
    source_width: u32,
    source_height: u32,
}

impl ExpansionFrame {
    fn new(source: &RgbaImage, margins: ExpansionMargins) -> AppResult<Self> {
        let width = u64::from(source.width()) + u64::from(margins.left) + u64::from(margins.right);
        let height = u64::from(source.height()) + u64::from(margins.top) + u64::from(margins.bottom);
        if width.saturating_mul(height) > 64_000_000 {
            return Err(failed("扩图范围过大，请缩小后重试"));
        }
        if width == u64::from(source.width()) && height == u64::from(source.height()) {
            return Err(failed("请先拖动边框扩大图片范围"));
        }
        Ok(Self {
            width: width as u32, height: height as u32, x: margins.left, y: margins.top,
            source_width: source.width(), source_height: source.height(),
        })
    }

    fn at_long_edge(self, long_edge: u32) -> Self {
        let scale = f64::from(long_edge) / f64::from(self.width.max(self.height));
        let project = |value: u32| (f64::from(value) * scale).round() as u32;
        let width = project(self.width).max(1);
        let height = project(self.height).max(1);
        let x = project(self.x).min(width - 1);
        let y = project(self.y).min(height - 1);
        let right = project(self.x + self.source_width).clamp(x + 1, width);
        let bottom = project(self.y + self.source_height).clamp(y + 1, height);
        Self { width, height, x, y, source_width: right - x, source_height: bottom - y }
    }

    fn scaled_source(self, source: &RgbaImage) -> std::borrow::Cow<'_, RgbaImage> {
        if source.dimensions() == (self.source_width, self.source_height) {
            std::borrow::Cow::Borrowed(source)
        } else {
            std::borrow::Cow::Owned(image::imageops::resize(
                source, self.source_width, self.source_height, image::imageops::FilterType::Lanczos3,
            ))
        }
    }

    fn reference(self, source: &RgbaImage) -> RgbaImage {
        let mut padded = RgbaImage::new(self.width, self.height);
        image::imageops::replace(&mut padded, self.scaled_source(source).as_ref(), self.x.into(), self.y.into());
        padded
    }

    // Only edges with extra canvas need a transition. Coordinates are local to the source.
    fn edge_distance(self, x: u32, y: u32) -> u32 {
        let mut distance = u32::MAX;
        if self.x > 0 { distance = distance.min(x); }
        if self.y > 0 { distance = distance.min(y); }
        if self.x + self.source_width < self.width { distance = distance.min(self.source_width - 1 - x); }
        if self.y + self.source_height < self.height { distance = distance.min(self.source_height - 1 - y); }
        distance
    }

    fn overlap(self) -> u32 {
        // Keep the same relative overlap in the request preview and the final image.
        self.source_width.min(self.source_height) / 40
    }

    fn mask(self) -> RgbaImage {
        let mut mask = RgbaImage::from_pixel(self.width, self.height, Rgba([255, 255, 255, 0]));
        let overlap = self.overlap();
        for y in 0..self.source_height {
            for x in 0..self.source_width {
                if self.edge_distance(x, y) >= overlap {
                    mask.get_pixel_mut(self.x + x, self.y + y)[3] = 255;
                }
            }
        }
        mask
    }

    fn restore_masked_source(self, canvas: &mut RgbaImage, source: &RgbaImage) {
        let source = self.scaled_source(source);
        let overlap = self.overlap();
        for (x, y, original) in source.enumerate_pixels() {
            let dest = canvas.get_pixel_mut(self.x + x, self.y + y);
            let distance = self.edge_distance(x, y);
            if distance >= overlap || dest[3] == 0 {
                *dest = *original;
            } else {
                let t = distance as f32 / overlap as f32;
                let weight = t * t * (3.0 - 2.0 * t);
                for channel in 0..4 {
                    let generated = f32::from(dest[channel]);
                    dest[channel] = (generated + (f32::from(original[channel]) - generated) * weight).round() as u8;
                }
            }
        }
    }

    fn prompt(self, description: &str, masked: bool) -> String {
        let right = self.width - self.x - self.source_width;
        let bottom = self.height - self.y - self.source_height;
        let guide = if masked { "透明遮罩包含边缘过渡区。" } else { "参考图中的外围留白是待补全区域。" };
        format!(
            "{}\n按参考图的构图扩图，输出完整的 {}×{} 画面。{}按输出像素计，左侧补 {}、右侧补 {}、上方补 {}、下方补 {}。\
             保持原图主体的位置、大小、五官、服饰和文字。沿边界接续被截断的物体和人物肢体，匹配原有的轮廓、光线与纹理。\
             填满外侧留白，画面连续，无边框、分割线、拼贴或重复主体。",
            description.trim(), self.width, self.height, guide, self.x, right, self.y, bottom,
        )
    }
}

fn expansion_api_size(frame: ExpansionFrame, model: &str, explicit_size: bool) -> Option<String> {
    let model = model.rsplit('/').next().unwrap_or(model);
    if !explicit_size || !model.starts_with("gpt-image-2")
        || frame.width.max(frame.height) > frame.width.min(frame.height) * 3
    {
        return None;
    }
    let pixels = f64::from(frame.width) * f64::from(frame.height);
    let scale = (3840.0 / f64::from(frame.width.max(frame.height)))
        .min(2160.0 / f64::from(frame.width.min(frame.height)))
        .min((8_294_400.0 / pixels).sqrt()).min(1.0);
    let snap = |value| ((f64::from(value) * scale / 16.0).floor() as u32 * 16).max(16);
    let (width, height) = (snap(frame.width), snap(frame.height));
    Some(format!("{}x{}", width.min(height * 3), height.min(width * 3)))
}

#[derive(Deserialize)]
struct ExpansionTaskParams {
    margins: ExpansionMargins,
    resolution: Option<u32>,
}

pub(crate) fn run_expansion_task(
    base_url: &str,
    key: &str,
    task: &crate::tasks::Task,
    output_dir: &Path,
) -> AppResult<Vec<String>> {
    let ExpansionTaskParams { margins, resolution } =
        serde_json::from_value(task.params["canvasExpansion"].clone())
            .map_err(|_| failed("无法读取扩图范围"))?;
    let count = task.params["n"].as_u64().unwrap_or(1);
    let quality = task.params["quality"].as_str().unwrap_or("auto");
    if resolution.is_some_and(|edge| !(1..=4096).contains(&edge)) || !(1..=8).contains(&count)
        || !matches!(quality, "auto" | "low" | "medium" | "high")
    {
        return Err(failed("请选择有效的扩图分辨率、张数和质量"));
    }
    let source = task.reference_paths.first().ok_or_else(|| failed("请为扩图指定原图"))?;
    let source = read_canvas_edit_image(BufReader::new(fs::File::open(source)?))?.into_rgba8();
    let original_frame = ExpansionFrame::new(&source, margins)?;
    let output_frame = resolution.map_or(original_frame, |edge| original_frame.at_long_edge(edge));
    let request_frame = original_frame.at_long_edge(output_frame.width.max(output_frame.height).min(2048));
    // A separate mask changes the Seedream protocol and becomes a second reference on Gemini.
    // Both return an entire composition whose subject can move relative to the original.
    let masked = !image_client::is_seedream_model(&task.model) && !image_client::is_gemini_image_model(&task.model);
    let size = if masked {
        expansion_api_size(output_frame, &task.model, resolution.is_some())
    } else {
        Some(format!("{}x{}", output_frame.width, output_frame.height))
    };
    let description = output_frame.prompt(&task.prompt, masked);
    let generated = image_client::edit_canvas_image_bytes(base_url, key, image_client::CanvasImageRequest {
        model: &task.model,
        prompt: &description,
        size: size.as_deref(),
        gemini_image_size: None,
        quality: (quality != "auto").then_some(quality),
        count: count as u8,
        source: png_bytes(&DynamicImage::ImageRgba8(request_frame.reference(&source)))?,
        mask: masked.then(|| png_bytes(&DynamicImage::ImageRgba8(request_frame.mask()))).transpose()?,
    }).map_err(failed)?;
    if generated.len() != count as usize {
        return Err(failed(format!("平台仅返回 {} 张扩图结果，请调小生成张数后重试", generated.len())));
    }
    fs::create_dir_all(output_dir)?;
    let mut paths = Vec::with_capacity(generated.len());
    for (index, bytes) in generated.into_iter().enumerate() {
        let save = || -> AppResult<PathBuf> {
            let rgba = read_canvas_edit_image(Cursor::new(bytes))?.into_rgba8();
            let mut image = if rgba.dimensions() == (output_frame.width, output_frame.height) {
                rgba
            } else {
                image::imageops::resize(&rgba, output_frame.width, output_frame.height, image::imageops::FilterType::Lanczos3)
            };
            if masked {
                output_frame.restore_masked_source(&mut image, &source);
            }
            let path = output_dir.join(format!("{}-{index}.png", task.id));
            save_canvas_edit(&DynamicImage::ImageRgba8(image), &path, None)?;
            Ok(path)
        };
        match save() {
            Ok(path) => paths.push(path),
            Err(error) => {
                for path in paths {
                    let _ = fs::remove_file(path);
                }
                return Err(error);
            }
        }
    }
    Ok(paths.into_iter().map(|path| path.to_string_lossy().into_owned()).collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SmartEditTaskParams {
    regions: Vec<Region>,
    resolution: Option<String>,
    #[serde(default)]
    strokes: Vec<MaskStroke>,
    #[serde(default)]
    transparent_layer: bool,
}

fn smart_edit_mask(width: u32, height: u32, regions: &[Region], strokes: &[MaskStroke]) -> AppResult<image::GrayImage> {
    let mut mask = if strokes.is_empty() {
        image::GrayImage::new(width, height)
    } else {
        rasterize_mask(width, height, strokes, 0.01..=0.2, None)?
    };
    if regions.is_empty() && !mask.as_raw().contains(&255) {
        return Err(failed("请先确认要修改的区域"));
    }
    for region in regions {
        let (x, y, w, h) = region.pixels(width, height)?;
        for row in mask.chunks_exact_mut(width as usize).skip(y as usize).take(h as usize) {
            row[x as usize..(x + w) as usize].fill(255);
        }
    }
    Ok(mask)
}

fn smart_edit_api_size(dimensions: (u32, u32), model: &str) -> Option<String> {
    let (width, height) = dimensions;
    let model = model.rsplit('/').next().unwrap_or(model);
    let long = width.max(height);
    let short = width.min(height);
    let pixels = u64::from(long) * u64::from(short);
    let flexible = model.starts_with("gpt-image-2") && long <= 3840 && long <= short.saturating_mul(3)
        && long % 16 == 0 && short % 16 == 0 && (655_360..=8_294_400).contains(&pixels);
    let preset = model.starts_with("gpt-image-") && matches!(dimensions, (1024, 1024) | (1024, 1536) | (1536, 1024));
    (flexible || preset).then(|| format!("{width}x{height}"))
}

fn fit_smart_edit_output(image: DynamicImage, (width, height): (u32, u32)) -> DynamicImage {
    if image.dimensions() == (width, height) { image }
    else { image.resize_exact(width, height, image::imageops::FilterType::Lanczos3) }
}

fn smart_edit_auto_dimensions((width, height): (u32, u32), generated_long_edge: u32) -> (u32, u32) {
    let scale = (f64::from(generated_long_edge) / f64::from(width.max(height)))
        .min((64_000_000. / (f64::from(width) * f64::from(height))).sqrt());
    ((f64::from(width) * scale).floor().max(1.) as u32, (f64::from(height) * scale).floor().max(1.) as u32)
}

fn compose_smart_edit(original: DynamicImage, generated: DynamicImage, mask: &image::GrayImage, transparent_layer: bool) -> DynamicImage {
    let (width, height) = mask.dimensions();
    let mut output = if transparent_layer { RgbaImage::new(width, height) }
        else { fit_smart_edit_output(original, (width, height)).into_rgba8() };
    apply_erase_result(&mut output, mask, &generated.into_rgba8());
    DynamicImage::ImageRgba8(output)
}

pub(crate) fn run_smart_edit_task(
    base_url: &str,
    key: &str,
    task: &crate::tasks::Task,
    output_dir: &Path,
) -> AppResult<Vec<String>> {
    let SmartEditTaskParams { regions, strokes, transparent_layer, resolution } = serde_json::from_value(task.params["canvasSmartEdit"].clone())
        .map_err(|_| failed("无法读取智能改图区域"))?;
    let has_mask = !regions.is_empty() || !strokes.is_empty();
    if transparent_layer && !has_mask {
        return Err(failed("请先选择要填充的区域"));
    }
    let path = task.reference_paths.first().ok_or_else(|| failed("请选择智能改图原图"))?;
    let original = read_canvas_edit_image(BufReader::new(fs::File::open(path)?))?;
    let desired = task.params["size"].as_str().filter(|value| *value != "auto").map(|value| {
        value.split_once('x').and_then(|(w, h)| Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?)))
            .filter(|(w, h)| *w > 0 && *h > 0 && u64::from(*w) * u64::from(*h) <= 64_000_000)
            .ok_or_else(|| failed("智能改图的输出尺寸无效"))
    }).transpose()?;
    let request_image = if original.width().max(original.height()) > 2048 {
        original.resize(2048, 2048, image::imageops::FilterType::Triangle)
    } else {
        original.clone()
    };
    let (width, height) = request_image.dimensions();
    let mask = has_mask
        .then(|| smart_edit_mask(width, height, &regions, &strokes))
        .transpose()?;
    let mask_png = mask.as_ref().map(|mask| png_bytes(&DynamicImage::ImageRgba8(erase_upload_mask(mask)))).transpose()?;
    let prompt = if mask.is_some() { format!("{}\n只修改透明遮罩覆盖的位置，保留完整画布。", task.prompt.trim()) }
        else { task.prompt.clone() };
    let quality = task.params["quality"].as_str().filter(|quality| *quality != "auto");
    let gemini = !transparent_layer && image_client::is_gemini_image_model(&task.model);
    let size = if gemini {
        let dimensions = desired.unwrap_or_else(|| original.dimensions());
        let long_edge = dimensions.0.max(dimensions.1).min(3840);
        let (w, h) = smart_edit_auto_dimensions(dimensions, long_edge);
        Some(format!("{w}x{h}"))
    } else if !has_mask && image_client::is_seedream_model(&task.model) {
        desired.map(|(w, h)| format!("{w}x{h}"))
    } else {
        desired.and_then(|dimensions| smart_edit_api_size(dimensions, &task.model))
    };
    let gemini_image_size = if gemini && desired.is_none() { Some("auto") }
        else { resolution.as_deref().filter(|value| matches!(*value, "1K" | "2K" | "4K")) };
    let mut generated = image_client::edit_canvas_image_bytes(base_url, key, image_client::CanvasImageRequest {
        model: &task.model, prompt: &prompt, size: size.as_deref(), gemini_image_size, quality, count: 1,
        source: png_bytes(&request_image)?,
        mask: mask_png,
    }).map_err(failed)?;
    let bytes = generated.pop().ok_or_else(|| failed("接口未返回智能改图结果"))?;
    let generated = read_canvas_edit_image(Cursor::new(bytes))?;
    let output = if let Some(mask) = mask {
        let dimensions = desired.unwrap_or_else(|| original.dimensions());
        let mask = if dimensions == (width, height) { mask }
            else { smart_edit_mask(dimensions.0, dimensions.1, &regions, &strokes)? };
        compose_smart_edit(original, generated, &mask, transparent_layer)
    } else {
        let dimensions = desired.unwrap_or_else(|| smart_edit_auto_dimensions(original.dimensions(), generated.width().max(generated.height())));
        fit_smart_edit_output(generated, dimensions)
    };
    fs::create_dir_all(output_dir)?;
    let path = output_dir.join(format!("{}-0.png", task.id));
    save_canvas_edit(&output, &path, None)?;
    Ok(vec![path.to_string_lossy().into_owned()])
}

#[tauri::command]
pub async fn edit_canvas_image(
    state: NodeState<'_>,
    jobs: State<'_, CanvasFusionJobs>,
    input: ImageEdit,
    job_id: Option<String>,
) -> AppResult<String> {
    let job = job_id.map(|id| {
        let id = uuid::Uuid::parse_str(&id).map_err(|_| failed("无效的融合任务编号"))?;
        jobs.claim(id)
    }).transpose()?;
    if job.is_some() && !matches!(&input, ImageEdit::FusionPatches { .. }) {
        return Err(failed("此任务只能用于局部图融合"));
    }
    let output = output_path(&state, "png")?;
    worker(move || {
        let cancel = job.as_ref().map(|job| job.cancelled.as_ref());
        ensure_fusion_running(cancel)?;
        let result = match input {
            ImageEdit::Color {
                source,
                reference,
                strength,
                preserve_light,
            } => {
                let mut image = open_image(&source)?.into_rgba8();
                transfer_color(
                    &mut image,
                    &open_image(&reference)?.into_rgba8(),
                    strength.clamp(0., 1.),
                    preserve_light,
                );
                DynamicImage::ImageRgba8(image)
            }
            ImageEdit::Fusion {
                source,
                patch,
                region,
                feather,
            } => {
                let mut image = open_image(&source)?.into_rgba8();
                merge_patch(
                    &mut image,
                    &open_image(&patch)?.into_rgba8(),
                    region,
                    feather,
                    None,
                )?;
                DynamicImage::ImageRgba8(image)
            }
            ImageEdit::FusionPatches {
                source,
                patches,
                feather_pixels,
                feather,
                overlap,
                blend_mode,
            } => DynamicImage::ImageRgba8(merge_fusion_patches(
                open_image(&source)?.into_rgba8(),
                patches,
                overlap,
                FusionRender { feather: feather.unwrap_or(0.15), feather_pixels, cancel, blend_mode },
            )?),
            ImageEdit::Crop { source, region } => {
                let image = open_image(&source)?;
                let (x, y, width, height) = region.pixels(image.width(), image.height())?;
                image.crop_imm(x, y, width, height)
            }
            ImageEdit::Rotate { source, quarter_turns, flip_horizontal, flip_vertical } => {
                let image = read_canvas_edit_image(BufReader::new(fs::File::open(source)?))?;
                rotate_canvas_image(image, quarter_turns, flip_horizontal, flip_vertical)
            }
            ImageEdit::Protect { source, strokes } => {
                protect_image(open_image(&source)?, &strokes)?
            }
            ImageEdit::ProtectionMask { source, strokes } => protection_mask(&source, &strokes)?,
            ImageEdit::Grid { sources, layout } => {
                DynamicImage::ImageRgba8(image_grid(sources, layout)?)
            }
            ImageEdit::StitchVertical { sources } => {
                DynamicImage::ImageRgba8(stitch_vertical_strip(&sources)?)
            }
        };
        ensure_fusion_running(cancel)?;
        save_canvas_edit(&result, &output, job.as_ref())?;
        Ok(output.to_string_lossy().into_owned())
    })
    .await
}

fn save_canvas_edit(result: &DynamicImage, output: &Path, job: Option<&FusionJob>) -> AppResult<()> {
    let saved = result.save(output).map_err(|err| failed(format!("无法保存节点图片：{err}")))
        .and_then(|_| job.map_or(Ok(()), FusionJob::finish));
    if saved.is_err() && output.exists() {
        fs::remove_file(output)?;
    }
    saved
}

#[tauri::command]
pub async fn save_canvas_files(window: tauri::Window, paths: Vec<String>) -> AppResult<usize> {
    if paths.is_empty() {
        return Ok(0);
    }
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    if paths.len() == 1 {
        let source = PathBuf::from(&paths[0]);
        let suffix = extension(&source);
        if !is_exportable_file(&suffix) || !source.is_file() {
            return Err(failed("找不到可导出的素材"));
        }
        let name = source
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("画布素材");
        let Some(destination) = dialog
            .set_file_name(name)
            .add_filter("素材", &[&suffix])
            .save_file()
            .await
        else {
            return Ok(0);
        };
        let mut path = destination.path().to_path_buf();
        if path.extension().is_none() {
            path.set_extension(suffix);
        }
        return worker(move || {
            if source.canonicalize()? != path.canonicalize().unwrap_or_else(|_| path.clone()) {
                fs::copy(source, path)?;
            }
            Ok(1)
        })
        .await;
    }
    let Some(directory) = dialog.set_title("选择批量下载目录").pick_folder().await else {
        return Ok(0);
    };
    let directory = directory.path().to_path_buf();
    worker(move || {
        let mut count = 0;
        for (index, path) in paths.iter().enumerate() {
            let source = Path::new(path);
            let Some(name) = source.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            if !is_exportable_file(&extension(source)) || !source.is_file() {
                continue;
            }
            let mut destination = directory.join(name);
            if destination.exists() {
                destination =
                    directory.join(format!("{}-{}-{name}", index + 1, uuid::Uuid::new_v4()));
            }
            let result = (|| -> std::io::Result<()> {
                let mut input = fs::File::open(source)?;
                let mut output = fs::File::create_new(&destination)?;
                if let Err(error) = std::io::copy(&mut input, &mut output) {
                    drop(output);
                    let _ = fs::remove_file(&destination);
                    return Err(error);
                }
                Ok(())
            })();
            if let Err(error) = result {
                return Err(failed(format!(
                    "已导出 {count} 个文件，无法复制 {name}：{error}"
                )));
            }
            count += 1;
        }
        if count != paths.len() {
            return Err(failed(format!(
                "已导出 {count} 个文件，{} 个素材缺失",
                paths.len() - count
            )));
        }
        Ok(count)
    })
    .await
}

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
struct TimelineAudioSettings {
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

fn run_encoder(command: &mut Command) -> AppResult<()> {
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

fn has_audio(path: &Path) -> AppResult<bool> {
    let mut command = Command::new("ffprobe");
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

fn timeline_export(input: Timeline, output: &Path, work: &Path) -> AppResult<()> {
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
        let mut encoder = Command::new("ffmpeg");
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
    let mut encoder = Command::new("ffmpeg");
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

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoMode {
    Text,
    Image,
    Reference,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInput {
    provider_id: String,
    mode: VideoMode,
    model: String,
    prompt: String,
    ratio: String,
    duration: u8,
    reference: Option<String>,
    #[serde(default)]
    references: Vec<String>,
    last_frame: Option<String>,
    #[serde(default)]
    upload_to_media_storage: bool,
    #[serde(default)]
    reference_source: crate::media_storage::VideoSource,
}

fn runway(state: &AppState, provider_id: &str) -> AppResult<(Client, String)> {
    let (provider, key) = {
        let conn = state
            .0
            .db
            .lock()
            .map_err(|err| AppError::State(err.to_string()))?;
        let provider = providers::get(&conn, provider_id)?;
        let key = providers::read_active_key(&conn, provider_id)?
            .ok_or_else(|| failed("请先在 API 设置填写 Runway 密钥"))?;
        (provider, key)
    };
    if !matches!(
        provider.base_url.trim_end_matches('/'),
        "https://api.dev.runwayml.com" | "https://api.dev.runwayml.com/v1"
    ) {
        return Err(failed(
            "请在 API 设置添加地址为 https://api.dev.runwayml.com/v1 的视频平台",
        ));
    }
    let client = crate::network::blocking()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|err| failed(err.to_string()))?;
    Ok((client, key))
}

fn request_error(err: reqwest::Error) -> AppError {
    failed(format!(
        "连接视频服务失败，请检查网络后重试：{}",
        err.without_url()
    ))
}

fn runway_json(response: reqwest::blocking::Response) -> AppResult<Value> {
    let status = response.status();
    let value: Value = response.json().map_err(request_error)?;
    if status.is_success() {
        return Ok(value);
    }
    let message = value["error"]
        .as_str()
        .or(value["message"].as_str())
        .unwrap_or("检查模型和输入后重试");
    Err(failed(format!("Runway HTTP {status}：{message}")))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum VideoReferenceKind {
    Image,
    Video,
    Audio,
}

pub(crate) struct VideoReference<'a> {
    path: &'a Path,
    kind: VideoReferenceKind,
    pub(crate) mime: &'static str,
}

pub(crate) fn video_reference(path: &Path) -> AppResult<VideoReference<'_>> {
    use VideoReferenceKind::{Audio, Image, Video};
    let (kind, mime) = match extension(path).as_str() {
        "png" => (Image, "image/png"),
        "jpg" | "jpeg" => (Image, "image/jpeg"),
        "webp" => (Image, "image/webp"),
        "mp4" => (Video, "video/mp4"),
        "mov" => (Video, "video/quicktime"),
        "webm" => (Video, "video/webm"),
        "mkv" => (Video, "video/x-matroska"),
        "mp3" => (Audio, "audio/mpeg"),
        "wav" => (Audio, "audio/wav"),
        "m4a" => (Audio, "audio/mp4"),
        "aac" => (Audio, "audio/aac"),
        "flac" => (Audio, "audio/flac"),
        _ => return Err(failed(format!("此格式不能用作视频参考：{}", path.display()))),
    };
    Ok(VideoReference { path, kind, mime })
}

struct VideoRequest<'a> {
    route: &'static str,
    body: Value,
    primary: Option<(&'static str, VideoReference<'a>)>,
    references: Vec<VideoReference<'a>>,
    last_frame: Option<VideoReference<'a>>,
}

impl VideoRequest<'_> {
    fn attach_references(
        self,
        mut resolve: impl FnMut(&VideoReference<'_>) -> AppResult<String>,
    ) -> AppResult<Value> {
        let mut body = self.body;
        if let Some((field, reference)) = &self.primary {
            let first = resolve(reference)?;
            body[*field] = if let Some(last) = &self.last_frame {
                let last = if last.path == reference.path { first.clone() } else { resolve(last)? };
                json!([{"uri":first,"position":"first"}, {"uri":last,"position":"last"}])
            } else {
                json!(first)
            };
        } else if let Some(last) = &self.last_frame {
            body["promptImage"] = json!([{"uri": resolve(last)?, "position":"last"}]);
        }
        let (mut images, mut videos, mut audio) = (Vec::new(), Vec::new(), Vec::new());
        for reference in &self.references {
            let uri = resolve(reference)?;
            match reference.kind {
                VideoReferenceKind::Image => images.push(json!({"uri":uri})),
                VideoReferenceKind::Video => videos.push(json!({"uri":uri,"type":"video"})),
                VideoReferenceKind::Audio => audio.push(json!({"uri":uri,"type":"audio"})),
            }
        }
        for (name, references) in [("references", images), ("referenceVideos", videos), ("referenceAudio", audio)] {
            if !references.is_empty() {
                body[name] = Value::Array(references);
            }
        }
        Ok(body)
    }
}

fn video_request(input: &VideoInput) -> AppResult<VideoRequest<'_>> {
    if input.prompt.trim().is_empty() || input.model.trim().is_empty() {
        return Err(failed("请输入视频提示词并选择模型"));
    }
    let model = input.model.as_str();
    let lower = model.to_ascii_lowercase();
    let flash = matches!(lower.as_str(), "seedance2_5_flash" | "seedance2_fast" | "seedance2_mini");
    let seedance2_family = matches!(lower.as_str(), "seedance2" | "seedance2_fast" | "seedance2_mini");
    let happy = matches!(lower.as_str(), "happywan" | "happywan_prime");
    let veo = matches!(lower.as_str(), "veo3.1" | "veo3.1_fast");
    let gen4_turbo = lower == "gen4_turbo";
    let multimodal = happy || flash || matches!(lower.as_str(), "seedance2" | "seedance2_5" | "seedance2_6");
    let supports_keyframes = multimodal || veo;
    let limit = if happy { 25000 } else if multimodal { 15000 } else { 1000 };
    if input.prompt.trim().encode_utf16().count() > limit {
        return Err(failed(format!("提示词超过 {limit} 个字符")));
    }
    let supported = match input.ratio.as_str() {
        "1280:720" | "720:1280" => true,
        "854:480" | "480:854" => multimodal && lower != "seedance2_6",
        "1920:1080" | "1080:1920" => (multimodal && !flash) || veo,
        "3840:2160" | "2160:3840" => multimodal && !flash && lower != "happywan",
        _ => false,
    };
    if !supported {
        return Err(failed("请选择此模型支持的视频画幅"));
    }
    if veo {
        if !matches!(input.duration, 4 | 6 | 8) {
            return Err(failed("Veo 3.1 仅支持 4、6 或 8 秒时长"));
        }
    } else if gen4_turbo {
        if !matches!(input.duration, 5 | 10) {
            return Err(failed("Gen4 Turbo 仅支持 5 或 10 秒时长"));
        }
    } else {
        let durations = if happy { 2..=45 } else if multimodal { 4..=30 } else { 2..=10 };
        if !durations.contains(&input.duration) {
            return Err(failed(format!("请选择 {}–{} 秒时长", durations.start(), durations.end())));
        }
    }
    let api_ratio: &str = if lower == "happywan_prime" && matches!(input.ratio.as_str(), "3840:2160" | "2160:3840") {
        // HappyWan Prime 4K accepts explicit 3840:2160 for text/references, and auto_4k for vertical 4K, keyframes, and video edits.
        if input.ratio == "3840:2160" && matches!(input.mode, VideoMode::Text) {
            "3840:2160"
        } else {
            "auto_4k"
        }
    } else if seedance2_family {
        match input.ratio.as_str() {
            "854:480" => "864:496",
            "480:854" => "496:864",
            other => other,
        }
    } else {
        input.ratio.as_str()
    };
    let mut body = json!({"model":input.model, "promptText":input.prompt.trim(), "ratio":api_ratio, "duration":input.duration});
    let mut references = Vec::new();
    if !input.references.is_empty() {
        if !multimodal || !matches!(input.mode, VideoMode::Text) {
            return Err(failed("当前型号或模式不支持多素材参考"));
        }
        let mut seen = HashSet::new();
        for file in &input.references {
            if seen.insert(file) {
                references.push(video_reference(Path::new(file))?);
            }
        }
        for (kind, label, limit) in [
            (VideoReferenceKind::Image, "参考图片", if happy { 50 } else if flash { 10 } else { 30 }),
            (VideoReferenceKind::Video, "参考视频", if flash { 5 } else { 10 }),
            (VideoReferenceKind::Audio, "参考音频", if flash { 5 } else { 10 }),
        ] {
            if references.iter().filter(|reference| reference.kind == kind).count() > limit {
                return Err(failed(format!("{label}最多可选 {limit} 个文件")));
            }
        }
    }
    let primary_file = input.reference.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let last_frame_file = input.last_frame.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let (route, primary) = match input.mode {
        VideoMode::Text if gen4_turbo => return Err(failed("Gen4 Turbo 仅支持图生视频，请添加首帧图片")),
        VideoMode::Text => ("text_to_video", None),
        VideoMode::Image if happy && primary_file.is_none() && last_frame_file.is_some() => ("image_to_video", None),
        VideoMode::Reference if matches!(lower.as_str(), "gen4.5" | "gen4_turbo" | "veo3.1" | "veo3.1_fast") => {
            return Err(failed(format!("{model} 不支持视频参考")))
        }
        VideoMode::Image | VideoMode::Reference => {
            let file = primary_file.ok_or_else(|| failed("请连接或选择参考素材"))?;
            let reference = video_reference(Path::new(file))?;
            let (route, field, kind) = if matches!(input.mode, VideoMode::Image) {
                ("image_to_video", "promptImage", VideoReferenceKind::Image)
            } else {
                body["mode"] = json!("reference");
                ("video_to_video", if multimodal { "promptVideo" } else { "videoUri" }, VideoReferenceKind::Video)
            };
            if reference.kind != kind {
                return Err(failed(format!("参考素材与当前生成模式不匹配：{file}")));
            }
            (route, Some((field, reference)))
        }
    };
    let last_frame = if let Some(file) = last_frame_file {
        if !supports_keyframes || !matches!(input.mode, VideoMode::Image) {
            return Err(failed("当前型号或模式不支持首尾帧"));
        }
        let last = video_reference(Path::new(file))?;
        if last.kind != VideoReferenceKind::Image {
            return Err(failed(format!("尾帧需要使用图片：{file}")));
        }
        Some(last)
    } else {
        None
    };
    Ok(VideoRequest { route, body, primary, references, last_frame })
}

fn runway_reference(client: &Client, key: &str, path: &Path, mime: &str, inline: bool) -> AppResult<String> {
    let size = fs::metadata(path)?.len();
    if inline && size <= 3_700_000 {
        let encoded = base64::engine::general_purpose::STANDARD.encode(fs::read(path)?);
        return Ok(format!("data:{mime};base64,{encoded}"));
    }
    if size > 200_000_000 {
        return Err(failed("参考素材最多 200 MB"));
    }
    let filename = format!("reference.{}", extension(path));
    let response = client
        .post("https://api.dev.runwayml.com/v1/uploads")
        .header("X-Runway-Version", "2024-11-06")
        .bearer_auth(key)
        .json(&json!({"filename":filename, "type":"ephemeral"}))
        .send()
        .map_err(request_error)?;
    let upload = runway_json(response)?;
    let url = upload["uploadUrl"]
        .as_str()
        .filter(|value| value.starts_with("https://"))
        .ok_or_else(|| failed("Runway 未返回上传地址"))?;
    let fields = upload["fields"]
        .as_object()
        .ok_or_else(|| failed("Runway 未返回上传参数"))?;
    let uri = upload["runwayUri"]
        .as_str()
        .filter(|value| value.starts_with("runway://"))
        .ok_or_else(|| failed("Runway 未返回上传编号"))?;
    let mut form = reqwest::blocking::multipart::Form::new();
    for (name, value) in fields {
        let value = value
            .as_str()
            .ok_or_else(|| failed("Runway 返回了无效的上传参数"))?;
        form = form.text(name.clone(), value.to_owned());
    }
    let file = reqwest::blocking::multipart::Part::reader_with_length(fs::File::open(path)?, size)
        .file_name(filename)
        .mime_str(mime)
        .map_err(request_error)?;
    client
        .post(url)
        .multipart(form.part("file", file))
        .send()
        .and_then(|res| res.error_for_status())
        .map_err(request_error)?;
    Ok(uri.to_owned())
}

#[tauri::command]
pub async fn start_canvas_video(state: NodeState<'_>, input: VideoInput) -> AppResult<String> {
    let state = state.inner().clone();
    worker(move || {
        let request = video_request(&input)?;
        let inline = request.primary.iter().map(|(_, reference)| reference)
            .chain(&request.references).chain(&request.last_frame)
            .try_fold(0u64, |sum, reference| {
                let file = fs::metadata(reference.path).map_err(|error| {
                    failed(format!("无法读取参考素材 {}：{error}", reference.path.display()))
                })?;
                if !file.is_file() || file.len() > 200_000_000 {
                    return Err(failed(format!("参考素材必须是 200 MB 以内的文件：{}", reference.path.display())));
                }
                Ok(sum + file.len())
            })? <= 3_700_000;
        let (client, key) = runway(&state, &input.provider_id)?;
        let route = request.route;
        let public = input.reference_source == crate::media_storage::VideoSource::PublicUrl;
        let prefix = if public {
            let conn = crate::commands::lock(&state)?;
            crate::commands::read_app_preferences(&conn, &state.current_output_dir())?.video_asset_public_base_url
        } else {
            String::new()
        };
        let uploader = if request.primary.is_some() || !request.references.is_empty() || request.last_frame.is_some() {
            crate::media_storage::video_uploader(&state, input.reference_source, input.upload_to_media_storage, &prefix)?
        } else {
            None
        };
        let body = request.attach_references(|reference| match &uploader {
            None if public => {
                let name = reference.path.file_name().and_then(|s| s.to_str()).ok_or_else(|| failed("无法读取参考图文件名"))?;
                crate::media_storage::public_image_url(&prefix, name)
            }
            Some(uploader) if uploader.supports_reference(reference.mime) => uploader.upload_file(reference.path, reference.mime, false),
            Some(_) => Err(failed("当前存储不支持此素材格式")),
            None => runway_reference(&client, &key, reference.path, reference.mime, inline),
        })?;
        let response = client
            .post(format!("https://api.dev.runwayml.com/v1/{route}"))
            .header("X-Runway-Version", "2024-11-06")
            .bearer_auth(key)
            .json(&body)
            .send()
            .map_err(request_error)?;
        runway_json(response)?["id"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| failed("Runway 未返回任务编号"))
    })
    .await
}

#[derive(serde::Serialize)]
pub struct VideoStatus {
    status: String,
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub async fn canvas_video_status(
    state: NodeState<'_>,
    provider_id: String,
    task_id: String,
) -> AppResult<VideoStatus> {
    let state = state.inner().clone();
    worker(move || {
        let task_id = uuid::Uuid::parse_str(&task_id).map_err(|_| failed("视频任务编号无效"))?;
        let (client, key) = runway(&state, &provider_id)?;
        let response = client
            .get(format!("https://api.dev.runwayml.com/v1/tasks/{task_id}"))
            .header("X-Runway-Version", "2024-11-06")
            .bearer_auth(key)
            .send()
            .map_err(request_error)?;
        let value = runway_json(response)?;
        let status = value["status"]
            .as_str()
            .ok_or_else(|| failed("Runway 未返回任务状态"))?;
        let path = if status == "SUCCEEDED" {
            let url = value["output"][0]
                .as_str()
                .filter(|url| url.starts_with("https://"))
                .ok_or_else(|| failed("Runway 未返回可下载的视频"))?;
            let download_client = crate::network::blocking()
                .timeout(Duration::from_secs(300))
                .build()
                .map_err(|err| failed(err.to_string()))?;
            let mut video = download_client
                .get(url)
                .send()
                .and_then(|res| res.error_for_status())
                .map_err(request_error)?;
            crate::video_workbench::validate_video_response(&video).map_err(failed)?;
            let path = output_path(&state, "mp4")?;
            let saved = video.copy_to(&mut fs::File::create(&path)?);
            if matches!(saved, Ok(0)) {
                let _ = fs::remove_file(&path);
                return Err(failed("下载的视频为空"));
            }
            if let Err(error) = saved {
                let _ = fs::remove_file(&path);
                return Err(request_error(error));
            }
            Some(path.to_string_lossy().into_owned())
        } else {
            None
        };
        Ok(VideoStatus {
            status: status.into(),
            path,
            error: value["failure"].as_str().map(str::to_owned),
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_reads_image_content_even_with_a_png_suffix() {
        let file = std::env::temp_dir().join(format!("canvas-{}.png", uuid::Uuid::new_v4()));
        let path = file.to_str().unwrap();
        let image = image::RgbImage::new(9, 5);
        for format in [ImageFormat::Jpeg, ImageFormat::WebP, ImageFormat::Png] {
            image.save_with_format(&file, format).unwrap();
            assert_eq!(canvas_dimensions(path).unwrap(), (9, 5));
            assert_eq!(open_image(path).unwrap().dimensions(), (9, 5));
        }
        fs::write(&file, b"invalid image").unwrap();
        assert!(canvas_dimensions(path).is_err());
        assert!(open_image(path).unwrap_err().to_string().contains(path));
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn expansion_leaves_source_coordinates_opaque_in_the_upload_mask() {
        let source = RgbaImage::from_fn(3, 2, |x, y| Rgba([x as u8, y as u8, 42, 175]));
        let frame = ExpansionFrame::new(&source, ExpansionMargins {
            left: 2, top: 1, right: 1, bottom: 2,
        }).unwrap();
        let padded = frame.reference(&source);
        let mask = frame.mask();
        assert_eq!(padded.dimensions(), (6, 5));
        assert_eq!(padded.get_pixel(4, 2), source.get_pixel(2, 1));
        assert_eq!(padded.get_pixel(1, 1)[3], 0);
        assert_eq!(mask.get_pixel(4, 2)[3], 255);
        assert_eq!(mask.get_pixel(1, 1)[3], 0);
        let mut edited = RgbaImage::from_pixel(6, 5, Rgba([10, 11, 12, 255]));
        frame.restore_masked_source(&mut edited, &source);
        assert_eq!(image::imageops::crop_imm(&edited, 2, 1, 3, 2).to_image(), source);
        assert_eq!(edited.get_pixel(0, 0).0, [10, 11, 12, 255]);
    }

    #[test]
    fn expansion_blends_only_the_sides_being_extended() {
        let original = Rgba([220, 120, 60, 255]);
        let generated = Rgba([20, 40, 80, 255]);
        let source = RgbaImage::from_pixel(200, 160, original);
        let frame = ExpansionFrame::new(&source, ExpansionMargins {
            left: 36, top: 0, right: 24, bottom: 0,
        }).unwrap();
        let mask = frame.mask();
        let mut edited = RgbaImage::from_pixel(frame.width, frame.height, generated);
        frame.restore_masked_source(&mut edited, &source);
        for y in [0, 80, 159] {
            for (edge, step) in [(36_i32, 1), (235, -1)] {
                let at = |offset: i32| (edge + step * offset) as u32;
                assert_eq!(mask.get_pixel(at(0), y)[3], 0);
                assert_eq!(mask.get_pixel(at(3), y)[3], 0);
                assert_eq!(mask.get_pixel(at(4), y)[3], 255);
                assert_eq!(*edited.get_pixel(at(-1), y), generated);
                assert_eq!(*edited.get_pixel(at(0), y), generated);
                assert_eq!(edited.get_pixel(at(2), y).0, [120, 80, 70, 255]);
                assert_eq!(*edited.get_pixel(at(4), y), original);
            }
        }
    }

    #[test]
    fn expansion_scales_margin_and_selects_a_supported_model_request_size() {
        let source = RgbaImage::new(160, 120);
        let frame = ExpansionFrame::new(&source, ExpansionMargins {
            left: 40, top: 30, right: 40, bottom: 30,
        }).unwrap().at_long_edge(4096);
        assert_eq!((frame.width, frame.height, frame.x, frame.y), (4096, 3072, 683, 512));
        assert_eq!(expansion_api_size(frame, "gpt-image-2", true).as_deref(), Some("2880x2160"));
        assert!(expansion_api_size(frame, "gpt-image-2", false).is_none());
        assert!(expansion_api_size(frame, "custom-image-model", true).is_none());
    }

    #[test]
    fn erase_upload_is_transparent_only_on_strokes() {
        let strokes = serde_json::from_value::<Vec<MaskStroke>>(json!([{
            "erase": false, "size": 0.18, "points": [{"x": 0.4, "y": 0.5}, {"x": 0.6, "y": 0.5}]
        }])).unwrap();
        let mask = rasterize_mask(80, 60, &strokes, 0.0..=1.0, None).unwrap();
        let png = png_bytes(&DynamicImage::ImageRgba8(erase_upload_mask(&mask))).unwrap();
        let encoded = read_canvas_edit_image(Cursor::new(png)).unwrap().into_rgba8();
        assert_eq!(encoded.dimensions(), (80, 60));
        assert_eq!(encoded.get_pixel(40, 30)[3], 0);
        assert_eq!(encoded.get_pixel(0, 0)[3], 255);
        assert_eq!(encoded.get_pixel(40, 40)[3], 255);
    }

    #[test]
    fn smart_edit_preserves_rgba_outside_the_union_of_regions() {
        let regions = [
            Region { x: 0.0, y: 0.0, width: 0.5, height: 0.5 },
            Region { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
        ];
        let mask = smart_edit_mask(8, 8, &regions, &[]).unwrap();
        assert_eq!(mask.pixels().filter(|pixel| pixel[0] == 255).count(), 28);
        let alpha = erase_upload_mask(&mask);
        assert_eq!(alpha.get_pixel(3, 3)[3], 0);
        assert_eq!(alpha.get_pixel(6, 2)[3], 255);
        let mut image = RgbaImage::from_pixel(8, 8, Rgba([31, 75, 123, 170]));
        let generated = RgbaImage::from_pixel(4, 2, Rgba([66, 77, 88, 255]));
        apply_erase_result(&mut image, &mask, &generated);
        assert_eq!(image.get_pixel(5, 3), generated.get_pixel(0, 0));
        assert_eq!(image.get_pixel(3, 1), generated.get_pixel(0, 0));
        assert_eq!(image.get_pixel(6, 2).0, [31, 75, 123, 170]);
        assert!(smart_edit_mask(8, 8, &[], &[]).is_err());
    }

    #[test]
    fn smart_edit_combines_brush_strokes_and_rectangles_at_both_resolutions() {
        let params: SmartEditTaskParams = serde_json::from_value(json!({
            "regions": [{ "x": 0.05, "y": 0.1, "width": 0.15, "height": 0.3 }],
            "strokes": [{ "size": 0.1, "erase": false, "points": [{ "x": 0.5, "y": 0.7 }, { "x": 0.8, "y": 0.7 }] }]
        })).unwrap();

        for (width, height) in [(100, 60), (200, 120)] {
            let mask = smart_edit_mask(width, height, &params.regions, &params.strokes).unwrap();
            let alpha = erase_upload_mask(&mask);
            let base_pixel = Rgba([10, 20, 30, 200]);
            let generated_pixel = Rgba([220, 210, 200, 255]);
            let mut output = RgbaImage::from_pixel(width, height, base_pixel);
            apply_erase_result(&mut output, &mask, &RgbaImage::from_pixel(width, height, generated_pixel));

            for (x, y) in [(width / 10, height / 5), (width * 7 / 10, height * 7 / 10)] {
                assert_eq!(alpha.get_pixel(x, y)[3], 0);
                assert_eq!(*output.get_pixel(x, y), generated_pixel);
            }
            for (x, y) in [(width / 3, height / 2), (width * 7 / 10, height * 8 / 10)] {
                assert_eq!(alpha.get_pixel(x, y)[3], 255);
                assert_eq!(*output.get_pixel(x, y), base_pixel);
            }
        }

        let legacy: SmartEditTaskParams = serde_json::from_value(json!({ "regions": [] })).unwrap();
        assert!(legacy.strokes.is_empty());
    }

    #[test]
    fn retouch_fill_outputs_only_selected_pixels_at_the_document_size() {
        let params: SmartEditTaskParams = serde_json::from_value(json!({
            "regions": [{ "x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5 }],
            "transparentLayer": true
        })).unwrap();
        assert!(params.transparent_layer);
        let original = DynamicImage::ImageRgba8(RgbaImage::from_pixel(8, 4, Rgba([130, 0, 0, 255])));
        let replacement = Rgba([0, 40, 200, 255]);
        let generated = DynamicImage::ImageRgba8(RgbaImage::from_pixel(16, 8, replacement));
        let mask = smart_edit_mask(8, 4, &params.regions, &params.strokes).unwrap();
        let layer = compose_smart_edit(original, generated, &mask, params.transparent_layer).into_rgba8();
        assert_eq!(layer.dimensions(), (8, 4));
        assert_eq!(*layer.get_pixel(2, 1), replacement);
        assert_eq!(*layer.get_pixel(1, 1), Rgba([0, 0, 0, 0]));
        assert_eq!(*layer.get_pixel(6, 3), Rgba([0, 0, 0, 0]));
    }

    #[test]
    fn smart_edit_uses_automatic_request_size_when_the_output_size_is_unsupported() {
        assert_eq!(smart_edit_api_size((3312, 2480), "gpt-image-2").as_deref(), Some("3312x2480"));
        assert_eq!(smart_edit_api_size((1024, 1536), "gpt-image-1").as_deref(), Some("1024x1536"));
        assert!(smart_edit_api_size((160, 120), "gpt-image-2").is_none());
        assert!(smart_edit_api_size((1024, 768), "gpt-image-1").is_none());
    }

    #[test]
    fn erase_preserves_unmarked_rgba_when_model_changes_size() {
        let mut image = RgbaImage::from_pixel(5, 4, Rgba([1, 3, 5, 7]));
        let original = image.clone();
        let mut mask = image::GrayImage::new(5, 4);
        mask.put_pixel(0, 0, image::Luma([255]));
        mask.put_pixel(3, 2, image::Luma([255]));
        let generated = RgbaImage::from_pixel(2, 2, Rgba([70, 71, 72, 255]));
        apply_erase_result(&mut image, &mask, &generated);
        assert_eq!(image.dimensions(), (5, 4));
        for (x, y, pixel) in image.enumerate_pixels() {
            let expected = if mask.get_pixel(x, y)[0] == 255 { generated.get_pixel(0, 0) }
                else { original.get_pixel(x, y) };
            assert_eq!(pixel, expected);
        }
    }

    #[test]
    fn color_adjustment_preserves_light_and_alpha() {
        let original = Rgba([45, 130, 80, 190]);
        let mut source = RgbaImage::from_pixel(2, 2, original);
        let reference = RgbaImage::from_pixel(2, 2, Rgba([160, 95, 90, 255]));
        source.put_pixel(1, 1, Rgba([50, 60, 70, 0]));
        transfer_color(&mut source, &reference, 0.8, true);
        let adjusted = source.get_pixel(0, 0);
        assert_ne!(adjusted, &original);
        let codes = srgb_linear_codes();
        assert!((srgb_to_lab(adjusted, &codes)[0] - srgb_to_lab(&original, &codes)[0]).abs() < 0.5);
        assert_eq!(adjusted[3], original[3]);
        assert_eq!(source.get_pixel(1, 1), &Rgba([50, 60, 70, 0]));
    }

    #[test]
    fn color_adjustment_matches_reference_statistics_and_strength() {
        let source = RgbaImage::from_fn(4, 1, |x, _| {
            if x == 3 { Rgba([255; 4]) } else { Rgba([0, 126, 127, 255]) }
        });
        let reference = RgbaImage::from_fn(80, 60, |x, y| {
            match y * 80 + x {
                0..3520 => Rgba([254, 164, 0, 255]),
                3520..4720 => Rgba([253, 253, 0, 255]),
                _ => Rgba([201, 201, 0, 255]),
            }
        });
        let mut adjusted = source.clone();
        transfer_color(&mut adjusted, &reference, 0., false);
        assert_eq!(adjusted, source);
        transfer_color(&mut adjusted, &reference, 0.8, true);
        assert_eq!(*adjusted.get_pixel(0, 0), Rgba([128, 113, 0, 255]));
        assert_eq!(*adjusted.get_pixel(3, 0), Rgba([255, 224, 105, 255]));
        let mut adjusted = source;
        transfer_color(&mut adjusted, &reference, 1., false);
        assert_eq!(*adjusted.get_pixel(0, 0), Rgba([219, 180, 0, 255]));
        assert_eq!(*adjusted.get_pixel(3, 0), Rgba([255, 205, 40, 255]));
    }

    #[test]
    fn fusion_updates_only_the_selected_region() {
        let old = Rgba([6, 40, 90, 255]);
        let new = Rgba([99, 88, 77, 255]);
        let mut image = RgbaImage::from_pixel(10, 10, old);
        let patch = RgbaImage::from_pixel(2, 2, new);
        merge_patch(
            &mut image,
            &patch,
            Region {
                x: 0.2,
                y: 0.2,
                width: 0.6,
                height: 0.6,
            },
            0.5,
            None,
        )
        .unwrap();
        assert_eq!(*image.get_pixel(5, 5), new);
        assert_eq!(*image.get_pixel(1, 5), old);
        assert_eq!(*image.get_pixel(2, 5), old);
    }

    #[test]
    fn fusion_locates_an_edited_crop_and_rejects_an_ambiguous_patch() {
        let base = RgbaImage::from_fn(100, 76, |x, y| {
            Rgba([
                (x * 19 + y * 11) as u8,
                (x * x + y * 31) as u8,
                (y * y + x * 5) as u8,
                255,
            ])
        });
        let mut crop = image::imageops::crop_imm(&base, 37, 23, 24, 22).to_image();
        crop.put_pixel(12, 11, Rgba([255, 0, 0, 255]));
        let region = locate_fusion_patch(&base, &crop, None).unwrap();
        assert_eq!(region.pixels(100, 76).unwrap(), (37, 23, 24, 22));

        let mut repeated = RgbaImage::new(100, 76);
        image::imageops::replace(&mut repeated, &crop, 4, 5);
        image::imageops::replace(&mut repeated, &crop, 59, 43);
        assert!(locate_fusion_patch(&repeated, &crop, None).is_none());
        assert!(
            locate_fusion_patch(&base, &RgbaImage::from_pixel(24, 22, Rgba([40, 50, 60, 255])), None)
                .is_none()
        );
    }

    #[test]
    fn fusion_overlays_ordered_regions_in_one_full_size_image() {
        let folder = std::env::temp_dir().join(format!("canvas-fusion-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder).unwrap();
        let red = Rgba([250, 15, 10, 255]);
        let blue = Rgba([15, 10, 250, 255]);
        let background = Rgba([225, 225, 225, 255]);
        let make_patch = |name: &str, color, x, y| {
            let path = folder.join(name);
            RgbaImage::from_pixel(6, 6, color).save(&path).unwrap();
            FusionPatch {
                path: path.to_string_lossy().into_owned(),
                region: Some(Region { x, y, width: 0.5, height: 0.5 }),
                adjustment: None,
                mask: None,
            }
        };
        let result = merge_fusion_patches(
            RgbaImage::from_pixel(12, 12, background),
            vec![make_patch("a.png", red, 0.0, 0.0), make_patch("b.png", blue, 0.25, 0.25)],
            FusionOverlap::Ordered,
            FusionRender { feather_pixels: Some(1.0), ..Default::default() },
        );
        fs::remove_dir_all(&folder).unwrap();
        let result = result.unwrap();
        assert_eq!(result.dimensions(), (12, 12));
        assert_eq!(*result.get_pixel(2, 2), red);
        assert_eq!(*result.get_pixel(4, 4), blue);
        assert_eq!(*result.get_pixel(11, 11), background);
        assert_eq!(*result.get_pixel(0, 0), background);
    }

    #[test]
    fn fusion_transforms_the_region_and_preserves_the_rest_of_the_image() {
        let base = RgbaImage::from_pixel(12, 12, Rgba([230, 230, 230, 255]));
        let red = Rgba([220, 30, 60, 255]);
        let patch = RgbaImage::from_pixel(4, 2, red);
        let region = Region {
            x: 2. / 12., y: 2. / 12., width: 4. / 12., height: 2. / 12.,
        };
        let mut output = base.clone();
        merge_adjusted_patch(
            &mut output, &base, &patch, region,
            (Some(&FusionAdjustment { offset_x: 3., offset_y: 2., rotation: 90., ..Default::default() }), None),
            FusionRender { feather_pixels: Some(0.), ..Default::default() }, None,
        ).unwrap();
        for (x, y, actual) in output.enumerate_pixels() {
            let expected = if (6..8).contains(&x) && (3..7).contains(&y) { &red } else { base.get_pixel(x, y) };
            assert_eq!(actual, expected, "pixel ({x}, {y})");
        }
    }

    #[test]
    fn fusion_checks_actual_changed_pixels_for_overlap() {
        let white = Rgba([240, 240, 240, 255]);
        let red = Rgba([220, 30, 60, 255]);
        let blue = Rgba([20, 50, 210, 255]);
        let original = RgbaImage::from_pixel(8, 8, white);
        let mut output = original.clone();
        let mut occupied = image::GrayImage::new(8, 8);
        let region = Region { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
        let adjustment = FusionAdjustment { changed_only: true, ..Default::default() };
        let mut first = RgbaImage::from_pixel(4, 4, white);
        first.put_pixel(1, 1, red);
        let mut second = RgbaImage::from_pixel(4, 4, white);
        second.put_pixel(2, 2, blue);
        for patch in [&first, &second] {
            merge_adjusted_patch(&mut output, &original, patch, region, (Some(&adjustment), None), FusionRender { feather_pixels: Some(0.), ..Default::default() }, Some(&mut occupied)).unwrap();
        }
        assert_eq!(*output.get_pixel(3, 3), red);
        assert_eq!(*output.get_pixel(4, 4), blue);
        assert_eq!(*output.get_pixel(2, 2), white);
        assert!(merge_adjusted_patch(&mut output, &original, &first, region, (Some(&adjustment), None), FusionRender { feather_pixels: Some(0.), ..Default::default() }, Some(&mut occupied)).is_err());
    }

    #[test]
    fn fusion_applies_a_saved_mask_in_original_coordinates() {
        let background = Rgba([30, 70, 90, 255]);
        let foreground = Rgba([235, 111, 28, 255]);
        let original = RgbaImage::from_pixel(100, 80, background);
        let patch = RgbaImage::from_pixel(60, 40, foreground);
        let region = Region { x: 0.2, y: 0.25, width: 0.6, height: 0.5 };
        let mask: Vec<MaskStroke> = serde_json::from_value(json!([
            {"erase":false,"size":0.8,"points":[{"x":0.23,"y":0.5},{"x":0.75,"y":0.5}]},
            {"erase":true,"size":0.25,"points":[{"x":0.5,"y":0.3},{"x":0.5,"y":0.7}]}
        ])).unwrap();
        let mut output = original.clone();
        merge_adjusted_patch(
            &mut output, &original, &patch, region,
            (Some(&FusionAdjustment { offset_x: 5., ..Default::default() }), Some(&mask)),
            FusionRender { feather_pixels: Some(0.), ..Default::default() }, None,
        ).unwrap();
        assert_eq!(*output.get_pixel(36, 31), foreground);
        assert_eq!(*output.get_pixel(65, 42), foreground);
        assert_eq!(*output.get_pixel(50, 40), background);
        assert_eq!(*output.get_pixel(36, 22), background);
        assert_eq!(*output.get_pixel(81, 42), background);
        let mut empty = original.clone();
        merge_adjusted_patch(
            &mut empty, &original, &patch, region, (None, Some(&[])), FusionRender { feather_pixels: Some(0.), ..Default::default() }, None,
        ).unwrap();
        assert_eq!(empty, original);
    }

    #[test]
    fn fusion_cancellation_covers_prepared_and_running_jobs() {
        let jobs = CanvasFusionJobs::default();
        let queued = jobs.prepare().unwrap();
        assert!(jobs.cancel(queued).unwrap());
        assert!(jobs.claim(queued).is_err());

        let running = jobs.prepare().unwrap();
        let job = jobs.claim(running).unwrap();
        assert!(jobs.claim(running).is_err());
        assert!(jobs.cancel(running).unwrap());
        assert!(ensure_fusion_running(Some(&job.cancelled)).is_err());

        let cancelled_output = std::env::temp_dir().join(format!("canvas-fusion-{running}.png"));
        let result = DynamicImage::new_rgba8(4, 4);
        assert_eq!(save_canvas_edit(&result, &cancelled_output, Some(&job)).unwrap_err().to_string(), "已取消融合");
        assert!(!cancelled_output.exists());

        let completed = jobs.prepare().unwrap();
        let job = jobs.claim(completed).unwrap();
        let output = std::env::temp_dir().join(format!("canvas-fusion-{completed}.png"));
        save_canvas_edit(&result, &output, Some(&job)).unwrap();
        assert!(!jobs.cancel(completed).unwrap());
        assert!(output.is_file());
        fs::remove_file(output).unwrap();
    }

    #[test]
    fn poisson_fusion_retains_background_texture_and_transfers_local_edges() {
        let base = RgbaImage::from_fn(112, 96, |x, _| {
            let value = if x % 8 < 4 { 76 } else { 108 };
            Rgba([value, value, value, 255])
        });
        let patch = RgbaImage::from_fn(64, 56, |x, y| {
            let value = if (20..44).contains(&x) && (18..38).contains(&y) { 216 } else { 160 };
            Rgba([value, value, value, 255])
        });
        let region = Region { x: 24. / 112., y: 18. / 96., width: 64. / 112., height: 56. / 96. };
        let mut normal = base.clone();
        let mut poisson = base.clone();
        let render = FusionRender { feather_pixels: Some(0.), ..Default::default() };
        merge_adjusted_patch(&mut normal, &base, &patch, region, (None, None), render, None).unwrap();
        merge_adjusted_patch(
            &mut poisson, &base, &patch, region, (None, None),
            FusionRender { blend_mode: FusionBlend::Poisson, ..render }, None,
        ).unwrap();
        assert_eq!(normal.get_pixel(32, 32)[0], 160);
        assert_eq!(normal.get_pixel(36, 32)[0], 160);
        assert!(poisson.get_pixel(36, 32)[0] > poisson.get_pixel(32, 32)[0] + 20);
        assert!(poisson.get_pixel(48, 44)[0] > poisson.get_pixel(32, 32)[0] + 35);
        assert!(poisson.get_pixel(32, 32)[0] < 105);
        assert_eq!(poisson.dimensions(), base.dimensions());
        for (x, y, actual) in poisson.enumerate_pixels() {
            if !(24..88).contains(&x) || !(18..74).contains(&y) {
                assert_eq!(actual, base.get_pixel(x, y));
            }
        }
    }

    #[test]
    fn poisson_fusion_keeps_mask_holes_and_supports_cancellation() {
        let base = RgbaImage::from_pixel(56, 50, Rgba([110, 105, 100, 255]));
        let patch = RgbaImage::from_fn(40, 40, |x, y| {
            Rgba([if (8..32).contains(&x) && (12..25).contains(&y) { 220 } else { 160 }, 120, 100, 255])
        });
        let region = Region { x: 8. / 56., y: 5. / 50., width: 40. / 56., height: 40. / 50. };
        let mask: Vec<MaskStroke> = serde_json::from_value(json!([
            {"erase":false,"size":0.0,"points":[],"region":{"x":0.1,"y":0.1,"width":0.8,"height":0.8}},
            {"erase":true,"size":0.0,"points":[],"region":{"x":0.45,"y":0.45,"width":0.1,"height":0.1}}
        ])).unwrap();
        let render = FusionRender { blend_mode: FusionBlend::Poisson, feather_pixels: Some(0.), ..Default::default() };
        let mut output = base.clone();
        merge_adjusted_patch(&mut output, &base, &patch, region, (None, Some(&mask)), render, None).unwrap();
        assert_eq!(output.get_pixel(28, 25), base.get_pixel(28, 25));
        assert_eq!(output.get_pixel(9, 22), base.get_pixel(9, 22));
        assert!(output.get_pixel(25, 20)[0] > 115);
        let cancelled = AtomicBool::new(true);
        let result = merge_adjusted_patch(
            &mut output, &base, &patch, region, (None, Some(&mask)),
            FusionRender { cancel: Some(&cancelled), ..render }, None,
        );
        assert_eq!(result.unwrap_err().to_string(), "已取消融合");
    }

    #[test]
    fn protection_crops_painted_pixels_and_keeps_erased_pixels_transparent() {
        let pixel = Rgba([53, 24, 12, 220]);
        let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(101, 101, pixel));
        let paint = MaskStroke {
            erase: false,
            size: 0.2,
            points: vec![MaskPoint { x: 0.25, y: 0.5 }, MaskPoint { x: 0.75, y: 0.5 }],
            region: None,
        };
        let erase = MaskStroke {
            erase: true,
            size: 0.03,
            points: vec![MaskPoint { x: 0.5, y: 0.5 }],
            region: None,
        };
        let image = protect_image(input, &[paint, erase]).unwrap().into_rgba8();
        assert_eq!(image.dimensions(), (71, 21));
        assert_eq!(*image.get_pixel(10, 10), pixel);
        assert_eq!(image.get_pixel(35, 10)[3], 0);
        assert_eq!(image.get_pixel(0, 0)[3], 0);
    }

    #[test]
    fn protection_rejects_empty_or_fully_erased_masks() {
        let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(21, 21, Rgba([3, 4, 5, 255])));
        assert!(protect_image(input.clone(), &[]).is_err());
        let point = MaskPoint { x: 0.5, y: 0.5 };
        let paint = MaskStroke {
            erase: false,
            size: 0.1,
            points: vec![point],
            region: None,
        };
        let erase = MaskStroke {
            erase: true,
            size: 0.2,
            points: vec![point],
            region: None,
        };
        assert!(protect_image(input, &[paint, erase]).is_err());
    }

    #[test]
    fn protection_combines_rectangle_brush_and_eraser_in_order() {
        let pixel = Rgba([31, 24, 12, 255]);
        let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(100, 100, pixel));
        let strokes: Vec<MaskStroke> = serde_json::from_value(json!([
            {"erase":false,"size":0.04,"points":[{"x":0.06,"y":0.46}]},
            {"erase":false,"size":0.0,"points":[],"region":{"x":0.25,"y":0.25,"width":0.5,"height":0.5}},
            {"erase":true,"size":0.1,"points":[{"x":0.5,"y":0.5}]}
        ])).unwrap();
        let image = protect_image(input, &strokes).unwrap().into_rgba8();
        assert_eq!(image.dimensions(), (71, 50));
        assert_eq!(*image.get_pixel(2, 20), pixel);
        assert_eq!(*image.get_pixel(24, 0), pixel);
        assert_eq!(image.get_pixel(45, 25)[3], 0);
        assert_eq!(image.get_pixel(0, 0)[3], 0);
    }

    #[test]
    fn grid_accepts_saved_inputs_and_rejects_too_few_cells() {
        let input: ImageEdit =
            serde_json::from_value(json!({"operation":"grid","sources":["a.png"],"columns":3}))
                .unwrap();
        let ImageEdit::Grid { layout, .. } = input else {
            panic!("expected grid operation");
        };
        assert_eq!(layout.columns, 3);
        assert_eq!(layout.rows, None);

        let input: ImageEdit = serde_json::from_value(json!({
            "operation":"grid","sources":["a.png","b.png","c.png"],
            "columns":2,"rows":1,"cellWidth":120,"cellHeight":60,"gap":8,
        }))
        .unwrap();
        let ImageEdit::Grid { sources, layout } = input else {
            panic!("expected grid operation");
        };
        assert_eq!(layout.cell_width, Some(120));
        assert_eq!(layout.cell_height, Some(60));
        assert_eq!(layout.gap, Some(8));
        let error = image_grid(sources, layout).unwrap_err();
        assert!(error.to_string().contains("至少 2 行"));
    }

    #[test]
    fn grid_scales_the_long_edge_and_keeps_unfilled_cells_transparent() {
        let dir = std::env::temp_dir().join(format!("canvas-grid-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let red = dir.join("red.png");
        let green = dir.join("green.png");
        let red_pixel = Rgba([180, 10, 20, 255]);
        let green_pixel = Rgba([5, 175, 30, 255]);
        RgbaImage::from_pixel(160, 120, red_pixel).save(&red).unwrap();
        RgbaImage::from_pixel(80, 60, green_pixel).save(&green).unwrap();
        let sources = [red.to_string_lossy().into_owned(), green.to_string_lossy().into_owned()];
        let layout = serde_json::from_value(json!({"columns":2,"rows":2,"gap":16,"longEdge":1024})).unwrap();
        let result = image_grid(sources.to_vec(), layout).unwrap();
        assert_eq!(result.dimensions(), (1024, 780));
        assert_eq!(*result.get_pixel(20, 20), red_pixel);
        assert_eq!(*result.get_pixel(880, 20), green_pixel);
        assert_eq!(result.get_pixel(511, 20)[3], 0);
        assert_eq!(result.get_pixel(20, 650)[3], 0);

        let layout = serde_json::from_value(json!({"columns":2,"rows":2,"gap":16,"longEdge":1024,"whiteCanvas":true})).unwrap();
        let result = image_grid(sources.to_vec(), layout).unwrap();
        assert_eq!(result.dimensions(), (1024, 780));
        assert_eq!(*result.get_pixel(511, 20), Rgba([255, 255, 255, 255]));
        assert_eq!(*result.get_pixel(20, 650), Rgba([255, 255, 255, 255]));

        let layout = serde_json::from_value(json!({"columns":2,"rows":2,"cellWidth":160,"cellHeight":120})).unwrap();
        let result = image_grid(sources.to_vec(), layout).unwrap();
        assert_eq!(result.dimensions(), (320, 240));
        assert_eq!(*result.get_pixel(20, 210), Rgba([255, 255, 255, 255]));
        fs::remove_file(red).unwrap();
        fs::remove_file(green).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn batch_stitch_joins_different_screen_sizes_in_order_without_padding() {
        let dir = std::env::temp_dir().join(format!("canvas-strip-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let sections = [
            ("first.png", 160, 120, Rgba([180, 10, 20, 255])),
            ("second.png", 80, 120, Rgba([5, 175, 30, 255])),
            ("last.png", 160, 32, Rgba([20, 50, 180, 128])),
        ];
        let paths: Vec<_> = sections.iter().map(|(name, width, height, color)| {
            let path = dir.join(name);
            RgbaImage::from_pixel(*width, *height, *color).save(&path).unwrap();
            path.to_string_lossy().into_owned()
        }).collect();
        let input = serde_json::from_value(json!({"operation":"stitch_vertical","sources":paths})).unwrap();
        let ImageEdit::StitchVertical { sources } = input else {
            panic!("expected vertical stitch operation");
        };
        assert!(stitch_vertical_strip(&sources[..1]).is_err());
        let stitched = stitch_vertical_strip(&sources).unwrap();
        let png = dir.join("stitched.png");
        save_canvas_edit(&stitched.into(), &png, None).unwrap();
        let result = image::open(&png).unwrap().into_rgba8();
        assert_eq!(result.dimensions(), (160, 392));
        for (start, end, color) in [(0, 120, sections[0].3), (120, 360, sections[1].3), (360, 392, sections[2].3)] {
            assert!((start..end).all(|y| (0..160).all(|x| *result.get_pixel(x, y) == color)));
        }
        fs::remove_file(png).unwrap();
        for path in sources {
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn batch_stitch_fits_all_twenty_screens_with_one_scale() {
        let (width, heights) = vertical_strip_size(&[(2304, 4096); 20]).unwrap();
        assert!(width < 2304);
        assert_eq!(heights.len(), 20);
        assert!(heights.iter().all(|&h| h == heights[0] && h > 0));
        assert!(u64::from(width) * u64::from(heights.iter().sum::<u32>()) <= 64_000_000);
    }

    #[test]
    fn split_keeps_outer_pixels_and_removes_the_gap_on_each_side_of_cut() {
        assert_eq!(split_intervals(vec![0.75, 0.25], 160, 9).unwrap(), vec![(0, 36), (45, 71), (125, 35)]);
        assert_eq!(split_intervals(Vec::new(), 80, 240).unwrap(), vec![(0, 80)]);
        assert!(split_intervals(vec![0.50, 0.51], 80, 16).is_err());
        assert!(split_intervals(vec![0.0], 80, 0).is_err());
    }

    #[test]
    fn split_saves_a_row_ordered_png_batch_under_the_output_directory() {
        let root = std::env::temp_dir().join(format!("grid-slices-{}", uuid::Uuid::new_v4()));
        let source = RgbaImage::from_fn(12, 8, |x, y| Rgba([x as u8, y as u8, 32, 128]));
        let written = write_grid_slices(&DynamicImage::ImageRgba8(source.clone()), vec![0.5], vec![0.5], 2, &root).unwrap();
        assert_eq!(written.len(), 4);
        let batch = Path::new(&written[0]).parent().unwrap();
        assert_eq!(batch.parent(), Some(root.as_path()));
        for (index, (left, top)) in [(0, 0), (7, 0), (0, 5), (7, 5)].into_iter().enumerate() {
            let path = Path::new(&written[index]);
            assert_eq!(path, batch.join(format!("{}-{}.png", index / 2 + 1, index % 2 + 1)));
            assert_eq!(image::open(path).unwrap().into_rgba8(), image::imageops::crop_imm(&source, left, top, 5, 3).to_image());
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(batch).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn protection_mask_keeps_the_source_dimensions_and_exports_black_and_white() {
        let path = std::env::temp_dir().join(format!("protection-mask-{}.png", uuid::Uuid::new_v4()));
        RgbaImage::from_pixel(160, 120, Rgba([4, 99, 132, 255])).save(&path).unwrap();
        let source = path.to_str().unwrap();
        let strokes = [MaskStroke {
            erase: false,
            size: 42.0 / 120.0,
            points: vec![MaskPoint { x: 0.5, y: 0.4 }],
            region: None,
        }];
        let mask = protection_mask(source, &strokes).unwrap().into_luma8();
        assert_eq!(mask.dimensions(), (160, 120));
        assert_eq!(mask.get_pixel(80, 48)[0], 255);
        assert_eq!(mask.get_pixel(80, 70)[0], 0);
        assert_eq!(mask.get_pixel(0, 0)[0], 0);
        assert!(protection_mask(source, &[]).is_err());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn video_request_validates_required_reference_before_network() {
        let mut input = VideoInput {
            provider_id: String::new(),
            mode: VideoMode::Text,
            model: "gen4.5".into(),
            prompt: "test".into(),
            ratio: "1280:720".into(),
            duration: 5,
            reference: None,
            references: Vec::new(),
            last_frame: None,
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        assert_eq!(video_request(&input).unwrap().route, "text_to_video");
        input.mode = VideoMode::Image;
        assert!(video_request(&input).is_err());
        input.mode = VideoMode::Text;
        input.model = "seedance2_5".into();
        input.duration = 3;
        assert!(video_request(&input).is_err());
        input.duration = 4;
        assert_eq!(video_request(&input).unwrap().body["duration"], 4);
        input.duration = 24;
        input.ratio = "2160:3840".into();
        assert_eq!(video_request(&input).unwrap().body["ratio"], "2160:3840");
        input.duration = 31;
        assert!(video_request(&input).is_err());
        input.model = "gen4.5".into();
        input.duration = 5;
        assert!(video_request(&input).is_err());
    }

    #[test]
    fn video_context_sends_images_videos_and_audio_in_order() {
        let input = VideoInput {
            provider_id: "runway".into(), mode: VideoMode::Text, model: "seedance2_5".into(),
            prompt: "产品随音乐转动".into(), ratio: "1280:720".into(), duration: 5, reference: None,
            references: ["后视图.webp", "运镜.mp4", "节奏.wav", "正面.png", "节奏.wav"]
                .into_iter().map(str::to_owned).collect(),
            last_frame: None,
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        let request = video_request(&input).unwrap();
        assert_eq!(request.route, "text_to_video");
        let body = request.attach_references(|reference| Ok(format!("{}:{}", reference.mime, reference.path.display()))).unwrap();
        assert_eq!(body["references"], json!([
            {"uri":"image/webp:后视图.webp"}, {"uri":"image/png:正面.png"}
        ]));
        assert_eq!(body["referenceVideos"], json!([{"uri":"video/mp4:运镜.mp4","type":"video"}]));
        assert_eq!(body["referenceAudio"], json!([{"uri":"audio/wav:节奏.wav","type":"audio"}]));
        let mut invalid = input;
        invalid.references = (0..11).map(|index| format!("tempo-{index}.wav")).collect();
        assert!(video_request(&invalid).is_err());
        invalid.references = vec!["会议纪要.pdf".into()];
        assert!(video_request(&invalid).is_err());
        invalid.references = vec!["节奏.wav".into()];
        invalid.model = "gen4.5".into();
        assert!(video_request(&invalid).is_err());
    }

    #[test]
    fn reference_video_uses_the_field_required_by_each_model() {
        let mut input = VideoInput {
            provider_id: "runway".into(), mode: VideoMode::Reference, model: "seedance2_5".into(),
            prompt: "Follow the movement".into(), ratio: "1280:720".into(), duration: 5,
            reference: Some("reference.mp4".into()), references: Vec::new(), last_frame: None,
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        for (model, field) in [("seedance2_5", "promptVideo"), ("gemini_omni_flash_1.2", "videoUri")] {
            input.model = model.into();
            let request = video_request(&input).unwrap();
            assert_eq!(request.route, "video_to_video");
            let body = request.attach_references(|_| Ok("runway://test".into())).unwrap();
            assert_eq!(body, json!({
                "model":model, "promptText":"Follow the movement", "ratio":"1280:720", "duration":5,
                "mode":"reference", (field):"runway://test"
            }));
        }
    }

    #[test]
    fn seedance_keyframes_are_sent_with_explicit_positions() {
        let mut input = VideoInput {
            provider_id: "runway".into(), mode: VideoMode::Image, model: "seedance2_5".into(),
            prompt: "Turn the bottle".into(), ratio: "1280:720".into(), duration: 5,
            reference: Some("first.jpg".into()), references: Vec::new(), last_frame: Some("last.png".into()),
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        let request = video_request(&input).unwrap();
        assert_eq!(request.route, "image_to_video");
        let body = request.attach_references(|reference| Ok(reference.path.display().to_string())).unwrap();
        assert_eq!(body["promptImage"], json!([
            { "uri":"first.jpg", "position":"first" }, { "uri":"last.png", "position":"last" }
        ]));
        input.reference = None;
        assert!(video_request(&input).is_err());
        input.model = "happywan".into();
        let body = video_request(&input).unwrap().attach_references(|_| Ok("end.png".into())).unwrap();
        assert_eq!(body["promptImage"], json!([{"uri":"end.png","position":"last"}]));
        // Only first frame with an empty last_frame string should not fail.
        input.reference = Some("first.jpg".into());
        input.last_frame = Some("".into());
        let first_only = video_request(&input).unwrap().attach_references(|r| Ok(r.path.display().to_string())).unwrap();
        assert_eq!(first_only["promptImage"], json!("first.jpg"));
        // HappyWan Prime 4K mapping: horizontal text uses 3840:2160; vertical/keyframes/reference use auto_4k.
        input.model = "happywan_prime".into();
        input.ratio = "2160:3840".into();
        input.mode = VideoMode::Text;
        input.reference = None;
        input.last_frame = None;
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("auto_4k"));
        input.ratio = "3840:2160".into();
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("3840:2160"));
        input.mode = VideoMode::Image;
        input.reference = Some("first.jpg".into());
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("auto_4k"));
        // Seedance 2 maps 480p ratio to 864:496 / 496:864.
        input.model = "seedance2".into();
        input.ratio = "854:480".into();
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("864:496"));
        // Veo 3.1 enforces discrete 4/6/8s and supports keyframes, rejects video reference.
        input.model = "veo3.1".into();
        input.ratio = "1920:1080".into();
        input.duration = 5;
        assert!(video_request(&input).is_err());
        input.duration = 6;
        input.last_frame = Some("last.png".into());
        let veo_body = video_request(&input).unwrap().attach_references(|r| Ok(r.path.display().to_string())).unwrap();
        assert_eq!(veo_body["promptImage"], json!([{"uri":"first.jpg","position":"first"},{"uri":"last.png","position":"last"}]));
        input.mode = VideoMode::Reference;
        input.reference = Some("clip.mp4".into());
        input.last_frame = None;
        assert!(video_request(&input).is_err());
        // Gen4 Turbo only supports image-to-video at 5s or 10s.
        input.model = "gen4_turbo".into();
        input.ratio = "1280:720".into();
        input.duration = 5;
        input.mode = VideoMode::Text;
        input.reference = None;
        assert!(video_request(&input).is_err());
        input.mode = VideoMode::Image;
        input.reference = Some("first.jpg".into());
        assert_eq!(video_request(&input).unwrap().route, "image_to_video");
        input.model = "happywan".into();
        input.last_frame = Some("last.wav".into());
        assert!(video_request(&input).is_err());
    }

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
