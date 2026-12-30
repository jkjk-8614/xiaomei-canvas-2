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

pub(crate) fn is_exportable_path(path: &Path) -> bool {
    is_exportable_file(&extension(path))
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
            "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" | "mp3" | "wav" | "m4a" | "aac" | "ogg" | "flac"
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

#[cfg(windows)]
mod image_clipboard;

#[tauri::command]
pub async fn copy_canvas_image(window: tauri::Window, path: String) -> AppResult<()> {
    #[cfg(windows)]
    {
        let owner = window.hwnd().map_err(|err| failed(err.to_string()))?.0 as usize;
        worker(move || {
            let source = history_image_file(Path::new(&path))?;
            let image = open_image(&source.to_string_lossy())?;
            image_clipboard::write(owner, image.into_rgba8())
        }).await
    }
    #[cfg(not(windows))]
    {
        let _ = (window, path);
        Err(failed("当前系统不支持此复制方式"))
    }
}

fn history_image_file(path: &Path) -> AppResult<PathBuf> {
    let path = fs::canonicalize(path).map_err(|_| failed("无法读取原图，请检查文件是否已移动或删除"))?;
    if !path.is_file() || !matches!(extension(&path).as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
        return Err(failed("请选择本地图片文件"));
    }
    Ok(path)
}

#[cfg(windows)]
fn history_drag_data(path: &Path) -> windows::core::Result<windows::Win32::System::Com::IDataObject> {
    use windows::Win32::UI::Shell::{BHID_DataObject, IShellItem, SHCreateItemFromParsingName};
    let name = windows::core::HSTRING::from(dunce::simplified(path).as_os_str());
    // The shell exposes the existing file, including CF_HDROP for the canvas drop handler.
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&name, None)?;
        item.BindToHandler(None, &BHID_DataObject)
    }
}

#[tauri::command]
pub async fn drag_history_image(window: tauri::Window, path: String) -> AppResult<()> {
    let path = history_image_file(Path::new(&path))?;
    #[cfg(windows)]
    {
        use windows::Win32::{Foundation::HWND, System::Ole::DROPEFFECT_COPY, UI::Shell::SHDoDragDrop};
        let hwnd = window.hwnd().map_err(|_| failed("无法获取画布窗口"))?.0 as isize;
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        // Run the modal OLE loop on the window's STA, outside the WebView IPC callback.
        window.run_on_main_thread(move || {
            let result = history_drag_data(&path).and_then(|data| unsafe {
                SHDoDragDrop(Some(HWND(hwnd as _)), &data, None, DROPEFFECT_COPY)
            });
            let _ = sender.try_send(result.map(|_| ()).map_err(|e| failed(format!("无法拖出原图：{e}"))));
        }).map_err(|_| failed("无法启动图片拖放"))?;
        receiver.recv().await.ok_or_else(|| failed("图片拖放已中断"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, path);
        Err(failed("当前系统暂不支持拖出原图"))
    }
}

#[tauri::command]
pub fn open_canvas_file(path: String) -> AppResult<()> {
    let path = fs::canonicalize(path)?;
    let ext = extension(&path);
    if !path.is_file() || !(FILE_TYPES.contains(&ext.as_str()) || matches!(ext.as_str(), "avi" | "m4v")) {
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
    crate::assets::display_geometry(canvas_reader(path)?).map(|(size, _)| size)
}

pub(crate) fn open_image(path: &str) -> AppResult<DynamicImage> {
    let read_error = |err| failed(format!("无法读取图片 {path}：{err}"));
    let mut decoder = canvas_reader(path).and_then(ImageReader::into_decoder).map_err(read_error)?;
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    image::Limits::default().reserve(decoder.total_bytes()).map_err(read_error)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(read_error)?;
    image.apply_orientation(orientation);
    Ok(image)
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

#[cfg(windows)]
mod save_dialog;

#[derive(Deserialize)]
pub struct ScreenExport {
    number: usize,
    title: String,
}

impl ScreenExport {
    fn filename(&self, suffix: &str, copy: usize) -> String {
        let title: String = self.title.trim().chars().take(80).map(|c| match c {
            ':' => '：',
            '/' | '\\' | '<' | '>' | '"' | '|' | '?' | '*' => '-',
            c if c.is_control() => ' ',
            c => c,
        }).collect();
        let title = title.trim_matches([' ', '.', '-']);
        let mut stem = if title.is_empty() {
            format!("{:02}-第{}屏", self.number, self.number)
        } else {
            format!("{:02}-{title}", self.number)
        };
        if copy > 1 {
            stem.push_str(&format!(" ({copy})"));
        }
        format!("{stem}.{suffix}")
    }
}

#[test]
fn screen_export_names_keep_screen_order_and_safe_titles() {
    let mut screen = ScreenExport { number: 5, title: " 第五屏:成分/工艺图 ".into() };
    assert_eq!(screen.filename("png", 1), "05-第五屏：成分-工艺图.png");
    assert_eq!(screen.filename("jpg", 2), "05-第五屏：成分-工艺图 (2).jpg");
    screen.title = "../\\?*".into();
    assert_eq!(screen.filename("webp", 1), "05-第5屏.webp");
    screen.number = 10;
    assert_eq!(screen.filename("png", 1), "10-第10屏.png");
}

#[tauri::command]
pub async fn save_canvas_files(
    window: tauri::Window,
    paths: Vec<String>,
    screens: Option<Vec<ScreenExport>>,
) -> AppResult<usize> {
    if screens.as_ref().is_some_and(|items| items.len() != paths.len()) {
        return Err(failed("分屏标题与下载图片数量不一致"));
    }
    if paths.is_empty() {
        return Ok(0);
    }
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    if paths.len() == 1 {
        let source = PathBuf::from(&paths[0]);
        let suffix = extension(&source);
        #[cfg(windows)]
        let owner = window.clone();
        let (source, suffix, directory) = worker(move || {
            if !is_exportable_file(&suffix) || !source.is_file() {
                return Err(failed("找不到可导出的素材"));
            }
            #[cfg(windows)]
            let directory = save_dialog::initial_directory(&owner);
            #[cfg(not(windows))]
            let directory = None::<PathBuf>;
            Ok((source, suffix, directory))
        }).await?;
        let dialog = match directory {
            Some(dir) => dialog.set_directory(dir),
            None => dialog,
        };
        let name = source
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("画布素材");
        let suggested = screens.as_ref().map(|items| items[0].filename(&suffix, 1));
        let dialog = dialog.set_file_name(suggested.as_deref().unwrap_or(name)).add_filter("素材", &[&suffix]);
        #[cfg(windows)]
        let destination = {
            let _watch = window.hwnd().ok().and_then(|hwnd| save_dialog::watch(hwnd.0 as usize));
            dialog.set_title(save_dialog::TITLE).save_file().await
        };
        #[cfg(not(windows))]
        let destination = dialog.save_file().await;
        let Some(destination) = destination else {
            return Ok(0);
        };
        let mut path = destination.path().to_path_buf();
        if path.extension().is_none() {
            path.set_extension(suffix);
        }
        return worker(move || {
            if source.canonicalize()? != path.canonicalize().unwrap_or_else(|_| path.clone()) {
                fs::copy(source, &path)?;
            }
            #[cfg(windows)]
            save_dialog::remember(&path);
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
            let suffix = extension(source);
            if !is_exportable_file(&suffix) || !source.is_file() {
                continue;
            }
            let screen = screens.as_ref().map(|items| &items[index]);
            let suggested = screen.map(|item| item.filename(&suffix, 1));
            let name = suggested.as_deref().unwrap_or(name);
            let mut destination = directory.join(name);
            if let Some(item) = screen {
                let mut copy = 2;
                while destination.try_exists()? {
                    destination = directory.join(item.filename(&suffix, copy));
                    copy += 1;
                }
            } else if destination.exists() {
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

mod fusion;
use fusion::*;

mod grid;
pub use grid::*;

mod expansion;
pub use expansion::*;

mod smart_edit;
pub(crate) use smart_edit::*;

mod timeline;
pub use timeline::*;

mod video;
pub use video::*;

#[cfg(test)]
mod tests;
