use super::*;

#[derive(Deserialize)]
pub struct ExpansionMargins {
    left: u32,
    right: u32,
    top: u32,
    bottom: u32,
}

#[derive(Clone, Copy)]
pub(super) struct ExpansionFrame {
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

pub(super) fn expansion_api_size(frame: ExpansionFrame, model: &str, explicit_size: bool) -> Option<String> {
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
