use std::{
    fs::{self, File},
    io::{BufReader, Cursor, Write},
    path::{Path, PathBuf},
};

use image::{
    DynamicImage, GenericImageView, ImageFormat, Rgba, RgbaImage, codecs::jpeg::JpegEncoder,
    imageops,
};
use lopdf::{Document, Object, Stream, dictionary};
use serde::Deserialize;
use tauri::State;
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::{
    canvas_nodes::{output_path, read_canvas_edit_image, worker},
    commands::AppState,
    error::{AppError, AppResult},
};

const MAX_EXPORT_ITEMS: usize = 100;
const MAX_STRIP_PIXELS: u64 = 64_000_000;
const MAX_GRID_PIXELS: u64 = 64_000_000;
const MAX_PDF_IMAGE_EDGE: u32 = 2400;
const PDF_PAGE_LONG_EDGE_PT: f64 = 841.89;

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Invalid(message.into())
}

fn open_source_image(path: &str, label: &str) -> AppResult<DynamicImage> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(invalid(format!("{label}路径为空")));
    }
    let file = File::open(trimmed).map_err(|err| invalid(format!("无法读取{label}：{err}")))?;
    read_canvas_edit_image(BufReader::new(file))
        .map_err(|err| invalid(format!("无法解码{label}：{err}")))
}

fn sanitize_filename_segment(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
                || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches(|ch| ch == '.' || ch == '_');
    if trimmed.is_empty() {
        return fallback.to_string();
    }
    trimmed.chars().take(48).collect()
}

fn normalized_image_extension(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "jpg",
        Some("webp") => "webp",
        Some("gif") => "gif",
        _ => "png",
    }
}

fn render_slotted_grid(
    slots: &[Option<String>],
    columns: u32,
    rows: u32,
    gap: u32,
    long_edge: u32,
) -> AppResult<RgbaImage> {
    if !(1..=6).contains(&columns) || !(1..=6).contains(&rows) {
        return Err(invalid("拼版行列须在 1 到 6 之间"));
    }
    let capacity = (columns as usize) * (rows as usize);
    if slots.is_empty() || slots.len() > capacity {
        return Err(invalid(format!("拼版槽位数量须在 1 到 {capacity} 之间")));
    }
    if !(512..=4096).contains(&long_edge) || gap > 120 {
        return Err(invalid("拼版长边须在 512–4096 像素，间距须在 0–120 像素"));
    }

    let mut base_size: Option<(u32, u32)> = None;
    let mut has_any = false;
    for (index, slot) in slots.iter().enumerate() {
        let Some(path) = slot.as_deref().map(str::trim).filter(|p| !p.is_empty()) else {
            continue;
        };
        has_any = true;
        let (w, h) = image::image_dimensions(path)
            .map_err(|err| invalid(format!("无法读取第 {} 格图片尺寸：{err}", index + 1)))?;
        if w == 0 || h == 0 {
            return Err(invalid(format!("第 {} 格图片尺寸无效", index + 1)));
        }
        base_size = Some(match base_size {
            Some((bw, bh)) => (bw.max(w), bh.max(h)),
            None => (w, h),
        });
    }
    if !has_any {
        return Err(invalid("请至少先生成一张分镜图片再合成拼版"));
    }

    let (cell_w, cell_h) = base_size.unwrap_or((1024, 1024));
    let cell_w_u = u64::from(cell_w);
    let cell_h_u = u64::from(cell_h);
    let gap_u = u64::from(gap);
    let logical_w = u64::from(columns) * cell_w_u + u64::from(columns.saturating_sub(1)) * gap_u;
    let logical_h = u64::from(rows) * cell_h_u + u64::from(rows.saturating_sub(1)) * gap_u;
    let scale = f64::from(long_edge) / logical_w.max(logical_h) as f64;
    let scaled = |value: u64| (value as f64 * scale).round() as u32;

    let canvas_w = scaled(logical_w).max(1);
    let canvas_h = scaled(logical_h).max(1);
    if u64::from(canvas_w) * u64::from(canvas_h) > MAX_GRID_PIXELS {
        return Err(invalid("拼版图过大，请减小输出尺寸"));
    }

    let mut canvas = RgbaImage::from_pixel(canvas_w, canvas_h, Rgba([248, 249, 251, 255]));
    let empty_fill = Rgba([233, 237, 242, 255]);
    let empty_border = Rgba([210, 216, 224, 255]);

    for index in 0..capacity {
        let col = (index as u32) % columns;
        let row = (index as u32) / columns;
        let left_u = u64::from(col) * (cell_w_u + gap_u);
        let top_u = u64::from(row) * (cell_h_u + gap_u);
        let x0 = scaled(left_u).min(canvas_w.saturating_sub(1));
        let y0 = scaled(top_u).min(canvas_h.saturating_sub(1));
        let box_w = (scaled(left_u + cell_w_u).saturating_sub(x0)).max(1).min(canvas_w - x0);
        let box_h = (scaled(top_u + cell_h_u).saturating_sub(y0)).max(1).min(canvas_h - y0);

        let slot_path = slots
            .get(index)
            .and_then(|s| s.as_deref())
            .map(str::trim)
            .filter(|p| !p.is_empty());

        if let Some(path) = slot_path {
            let img = open_source_image(path, &format!("第 {} 格图片", index + 1))?;
            let fitted = img.resize(box_w, box_h, imageops::FilterType::Lanczos3).into_rgba8();
            let ox = x0 + (box_w.saturating_sub(fitted.width())) / 2;
            let oy = y0 + (box_h.saturating_sub(fitted.height())) / 2;
            for py in y0..y0 + box_h {
                for px in x0..x0 + box_w {
                    canvas.put_pixel(px, py, Rgba([255, 255, 255, 255]));
                }
            }
            imageops::overlay(&mut canvas, &fitted, i64::from(ox), i64::from(oy));
        } else {
            for py in y0..y0 + box_h {
                let on_h = py == y0 || py + 1 == y0 + box_h;
                for px in x0..x0 + box_w {
                    let on_v = px == x0 || px + 1 == x0 + box_w;
                    canvas.put_pixel(px, py, if on_h || on_v { empty_border } else { empty_fill });
                }
            }
        }
    }

    Ok(canvas)
}

#[tauri::command]
pub async fn compose_storyboard_grid(
    state: State<'_, AppState>,
    slots: Vec<Option<String>>,
    columns: Option<u32>,
    rows: Option<u32>,
    gap: Option<u32>,
    long_edge: Option<u32>,
) -> AppResult<String> {
    let cols = columns.unwrap_or(3);
    let r = rows.unwrap_or(3);
    let g = gap.unwrap_or(16);
    let edge = long_edge.unwrap_or(2048);
    let output = output_path(&state, "png")?;
    worker(move || {
        let grid = render_slotted_grid(&slots, cols, r, g, edge)?;
        grid.save_with_format(&output, ImageFormat::Png)
            .map_err(|err| invalid(format!("无法保存拼版预览图：{err}")))?;
        Ok(output.to_string_lossy().into_owned())
    })
    .await
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StoryboardExportFormat {
    Zip,
    LongImage,
    Pdf,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryboardExportItem {
    pub title: String,
    pub path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryboardExportInput {
    pub format: StoryboardExportFormat,
    pub title: String,
    pub items: Vec<StoryboardExportItem>,
    pub script_markdown: Option<String>,
    pub grid_preview_path: Option<String>,
}

fn vertical_strip_layout(dimensions: &[(u32, u32)]) -> AppResult<(u32, Vec<u32>)> {
    if dimensions.is_empty() || dimensions.iter().any(|&(w, h)| w == 0 || h == 0) {
        return Err(invalid("分镜图片尺寸无效"));
    }
    let scaled_h = |(w, h): (u32, u32), width: u32| {
        let divisor = u64::from(w);
        ((u64::from(h) * u64::from(width) + divisor / 2) / divisor).max(1)
    };
    let fits = |width: u32| {
        let total = dimensions
            .iter()
            .fold(0u64, |acc, &size| acc.saturating_add(scaled_h(size, width)));
        total <= MAX_STRIP_PIXELS / u64::from(width)
    };
    if !fits(1) {
        return Err(invalid("分镜图片总高度过大，无法拼接为单张长图"));
    }
    let mut low = 1u32;
    let mut high = dimensions.iter().map(|&(w, _)| w).max().unwrap_or(1);
    while low < high {
        let mid = low + (high - low).div_ceil(2);
        if fits(mid) {
            low = mid;
        } else {
            high = mid - 1;
        }
    }
    let heights = dimensions.iter().map(|&size| scaled_h(size, low) as u32).collect();
    Ok((low, heights))
}

fn build_long_image(items: &[StoryboardExportItem]) -> AppResult<RgbaImage> {
    if items.is_empty() {
        return Err(invalid("当前没有可导出的分镜成图"));
    }
    let dims: Vec<(u32, u32)> = items
        .iter()
        .enumerate()
        .map(|(idx, item)| {
            image::image_dimensions(&item.path)
                .map_err(|err| invalid(format!("无法读取第 {} 项图片尺寸：{err}", idx + 1)))
        })
        .collect::<AppResult<_>>()?;
    let (width, heights) = vertical_strip_layout(&dims)?;
    let total_height: u32 = heights.iter().sum();
    let mut output = RgbaImage::from_pixel(width, total_height, Rgba([255, 255, 255, 255]));
    let mut cursor_y = 0u32;
    for (idx, (item, target_h)) in items.iter().zip(heights).enumerate() {
        let img = open_source_image(&item.path, &format!("第 {} 项图片", idx + 1))?;
        let rgba = if img.dimensions() == (width, target_h) {
            img.into_rgba8()
        } else {
            img.resize_exact(width, target_h, imageops::FilterType::Lanczos3)
                .into_rgba8()
        };
        imageops::overlay(&mut output, &rgba, 0, i64::from(cursor_y));
        cursor_y += target_h;
    }
    Ok(output)
}

fn encode_jpeg_rgb(image: DynamicImage) -> AppResult<(Vec<u8>, u32, u32)> {
    let resized = if image.width().max(image.height()) > MAX_PDF_IMAGE_EDGE {
        image.resize(
            MAX_PDF_IMAGE_EDGE,
            MAX_PDF_IMAGE_EDGE,
            imageops::FilterType::Lanczos3,
        )
    } else {
        image
    };
    let (w, h) = resized.dimensions();
    let mut bg = RgbaImage::from_pixel(w, h, Rgba([255, 255, 255, 255]));
    imageops::overlay(&mut bg, &resized.into_rgba8(), 0, 0);
    let rgb = DynamicImage::ImageRgba8(bg).into_rgb8();
    let mut bytes = Cursor::new(Vec::new());
    JpegEncoder::new_with_quality(&mut bytes, 92)
        .encode_image(&rgb)
        .map_err(|err| invalid(format!("无法编码 PDF 图片：{err}")))?;
    Ok((bytes.into_inner(), w, h))
}

fn build_pdf_bytes(items: &[StoryboardExportItem]) -> AppResult<Vec<u8>> {
    if items.is_empty() {
        return Err(invalid("当前没有可导出的分镜成图"));
    }
    let mut pdf = Document::with_version("1.4");
    let pages_id = pdf.new_object_id();
    let mut kids = Vec::with_capacity(items.len());

    for (idx, item) in items.iter().enumerate() {
        let img = open_source_image(&item.path, &format!("第 {} 项图片", idx + 1))?;
        let (jpeg, w, h) = encode_jpeg_rgb(img)?;
        let scale = PDF_PAGE_LONG_EDGE_PT / f64::from(w.max(h).max(1));
        let page_w = (f64::from(w) * scale).max(72.0);
        let page_h = (f64::from(h) * scale).max(72.0);

        let image_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => i64::from(w),
                "Height" => i64::from(h),
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            jpeg,
        );
        let image_id = pdf.add_object(image_stream);
        let content_ops = format!("q {page_w:.2} 0 0 {page_h:.2} 0 0 cm /Im0 Do Q\n");
        let content_id = pdf.add_object(Stream::new(dictionary! {}, content_ops.into_bytes()));
        let page_id = pdf.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), Object::Real(page_w as f32), Object::Real(page_h as f32)],
            "Resources" => dictionary! {
                "XObject" => dictionary! { "Im0" => image_id },
            },
            "Contents" => content_id,
        });
        kids.push(Object::Reference(page_id));
    }

    pdf.objects.insert(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => items.len() as i64,
        }
        .into(),
    );
    let catalog_id = pdf.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    pdf.trailer.set("Root", catalog_id);

    let mut buffer = Vec::new();
    pdf.save_to(&mut buffer)
        .map_err(|err| invalid(format!("无法写入 PDF 文件：{err}")))?;
    Ok(buffer)
}

fn build_zip_bytes(input: &StoryboardExportInput) -> AppResult<Vec<u8>> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    for (idx, item) in input.items.iter().enumerate() {
        let source = Path::new(&item.path);
        let bytes = fs::read(source)
            .map_err(|err| invalid(format!("无法读取第 {} 项图片：{err}", idx + 1)))?;
        let ext = normalized_image_extension(source);
        let safe_title = sanitize_filename_segment(&item.title, &format!("第{:02}项", idx + 1));
        let entry_name = format!("{:02}_{safe_title}.{ext}", idx + 1);
        writer
            .start_file(entry_name, stored)
            .map_err(|err| invalid(format!("无法将图片写入 ZIP：{err}")))?;
        writer.write_all(&bytes)?;
    }

    if let Some(grid_path) = input
        .grid_preview_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        if let Ok(bytes) = fs::read(grid_path) {
            let ext = normalized_image_extension(Path::new(grid_path));
            writer
                .start_file(format!("00_3x3拼版预览.{ext}"), stored)
                .map_err(|err| invalid(format!("无法写入拼版预览到 ZIP：{err}")))?;
            writer.write_all(&bytes)?;
        }
    }

    if let Some(script) = input
        .script_markdown
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        writer
            .start_file("分镜脚本.md", deflated)
            .map_err(|err| invalid(format!("无法写入分镜脚本到 ZIP：{err}")))?;
        writer.write_all(script.as_bytes())?;
    }

    let cursor = writer
        .finish()
        .map_err(|err| invalid(format!("无法封装 ZIP 文件：{err}")))?;
    Ok(cursor.into_inner())
}

fn write_export_to_path(input: &StoryboardExportInput, destination: &Path) -> AppResult<PathBuf> {
    if input.items.is_empty() {
        return Err(invalid("请先至少生成一张分镜图片再导出"));
    }
    if input.items.len() > MAX_EXPORT_ITEMS {
        return Err(invalid(format!("单次最多导出 {MAX_EXPORT_ITEMS} 张分镜图")));
    }
    match input.format {
        StoryboardExportFormat::Zip => {
            let bytes = build_zip_bytes(input)?;
            fs::write(destination, bytes)?;
        }
        StoryboardExportFormat::LongImage => {
            let strip = build_long_image(&input.items)?;
            strip
                .save_with_format(destination, ImageFormat::Png)
                .map_err(|err| invalid(format!("无法保存长图：{err}")))?;
        }
        StoryboardExportFormat::Pdf => {
            let bytes = build_pdf_bytes(&input.items)?;
            fs::write(destination, bytes)?;
        }
    }
    Ok(destination.to_path_buf())
}

#[tauri::command]
pub async fn export_storyboard(input: StoryboardExportInput) -> AppResult<Option<String>> {
    if input.items.is_empty() {
        return Err(invalid("请先至少生成一张分镜图片再导出"));
    }
    if input.items.len() > MAX_EXPORT_ITEMS {
        return Err(invalid(format!("单次最多导出 {MAX_EXPORT_ITEMS} 张分镜图")));
    }
    let stem = sanitize_filename_segment(&input.title, "智能分镜");
    let (ext, filter_name) = match input.format {
        StoryboardExportFormat::Zip => ("zip", "ZIP 压缩包"),
        StoryboardExportFormat::LongImage => ("png", "PNG 长图"),
        StoryboardExportFormat::Pdf => ("pdf", "PDF 文档"),
    };
    let Some(picked) = rfd::AsyncFileDialog::new()
        .set_title("导出智能分镜")
        .set_file_name(format!("{stem}.{ext}"))
        .add_filter(filter_name, &[ext])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let mut destination = picked.path().to_path_buf();
    if destination.extension().is_none() {
        destination.set_extension(ext);
    }
    worker(move || {
        let saved = write_export_to_path(&input, &destination)?;
        Ok(Some(saved.to_string_lossy().into_owned()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use zip::ZipArchive;

    fn make_temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("xm-sb-test-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn save_solid_png(path: &Path, w: u32, h: u32, color: [u8; 4]) -> String {
        let img = RgbaImage::from_pixel(w, h, Rgba(color));
        img.save_with_format(path, ImageFormat::Png).unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn slotted_grid_preserves_empty_positions() {
        let dir = make_temp_dir("grid");
        let red = save_solid_png(&dir.join("r.png"), 200, 200, [220, 20, 20, 255]);
        let blue = save_solid_png(&dir.join("b.png"), 200, 200, [20, 40, 220, 255]);
        let mut slots: Vec<Option<String>> = vec![None; 9];
        slots[0] = Some(red);
        slots[2] = Some(blue);

        let canvas = render_slotted_grid(&slots, 3, 3, 10, 620).unwrap();
        assert_eq!(canvas.dimensions(), (620, 620));
        // 第 1 格为红色
        let p0 = canvas.get_pixel(100, 100).0;
        assert!(p0[0] > 200 && p0[2] < 40);
        // 第 2 格保留为空白占位，不会被第 3 格挤占
        let p1 = canvas.get_pixel(310, 100).0;
        assert_eq!(p1, [233, 237, 242, 255]);
        // 第 3 格为蓝色
        let p2 = canvas.get_pixel(520, 100).0;
        assert!(p2[2] > 200 && p2[0] < 40);

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn export_zip_orders_files_and_includes_script_and_grid() {
        let dir = make_temp_dir("zip");
        let img1 = save_solid_png(&dir.join("a.png"), 120, 80, [10, 20, 30, 255]);
        let img2 = save_solid_png(&dir.join("b.png"), 120, 80, [40, 50, 60, 255]);
        let grid = save_solid_png(&dir.join("g.png"), 180, 180, [90, 90, 90, 255]);
        let input = StoryboardExportInput {
            format: StoryboardExportFormat::Zip,
            title: "测试../分镜".into(),
            items: vec![
                StoryboardExportItem { title: "开场:镜1".into(), path: img1 },
                StoryboardExportItem { title: "结尾/镜2".into(), path: img2 },
            ],
            script_markdown: Some("# 分镜脚本\n第 1 镜".into()),
            grid_preview_path: Some(grid),
        };
        let bytes = build_zip_bytes(&input).unwrap();
        let mut archive = ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(archive.len(), 4);
        let names: Vec<String> = (0..archive.len())
            .map(|i| archive.by_index(i).unwrap().name().unwrap().into_owned())
            .collect();
        assert_eq!(names[0], "01_开场_镜1.png");
        assert_eq!(names[1], "02_结尾_镜2.png");
        assert_eq!(names[2], "00_3x3拼版预览.png");
        assert_eq!(names[3], "分镜脚本.md");
        let mut script = String::new();
        archive.by_name("分镜脚本.md").unwrap().read_to_string(&mut script).unwrap();
        assert!(script.contains("第 1 镜"));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn export_long_image_and_pdf_preserve_order_and_page_count() {
        let dir = make_temp_dir("pdf");
        let img1 = save_solid_png(&dir.join("1.png"), 200, 100, [255, 0, 0, 255]);
        let img2 = save_solid_png(&dir.join("2.png"), 100, 100, [0, 255, 0, 255]);
        let items = vec![
            StoryboardExportItem { title: "镜1".into(), path: img1 },
            StoryboardExportItem { title: "镜2".into(), path: img2 },
        ];

        let strip = build_long_image(&items).unwrap();
        // 统一到最大宽度 200，高度应为 100 + 200 = 300
        assert_eq!(strip.dimensions(), (200, 300));
        assert_eq!(strip.get_pixel(50, 50).0, [255, 0, 0, 255]);
        assert_eq!(strip.get_pixel(50, 200).0, [0, 255, 0, 255]);

        let pdf_bytes = build_pdf_bytes(&items).unwrap();
        let loaded = Document::load_mem(&pdf_bytes).unwrap();
        assert_eq!(loaded.get_pages().len(), 2);

        let _ = fs::remove_dir_all(dir);
    }
}
