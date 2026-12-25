use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SmartEditTaskParams {
    regions: Vec<Region>,
    resolution: Option<String>,
    #[serde(default)]
    strokes: Vec<MaskStroke>,
    #[serde(default)]
    transparent_layer: bool,
}

pub(super) fn smart_edit_mask(width: u32, height: u32, regions: &[Region], strokes: &[MaskStroke]) -> AppResult<image::GrayImage> {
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

pub(super) fn smart_edit_api_size(dimensions: (u32, u32), model: &str) -> Option<String> {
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

pub(super) fn compose_smart_edit(original: DynamicImage, generated: DynamicImage, mask: &image::GrayImage, transparent_layer: bool) -> DynamicImage {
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
