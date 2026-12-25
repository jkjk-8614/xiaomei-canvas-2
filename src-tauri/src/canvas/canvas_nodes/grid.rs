use super::*;

pub(super) fn image_grid(sources: Vec<String>, layout: GridLayout) -> AppResult<RgbaImage> {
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

pub(super) fn vertical_strip_size(dimensions: &[(u32, u32)]) -> AppResult<(u32, Vec<u32>)> {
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

pub(super) fn stitch_vertical_strip(sources: &[String]) -> AppResult<RgbaImage> {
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

pub(super) fn split_intervals(mut lines: Vec<f64>, length: u32, gap: u32) -> AppResult<Vec<(u32, u32)>> {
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

pub(super) fn write_grid_slices(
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
