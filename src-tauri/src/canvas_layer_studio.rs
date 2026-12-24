use super::*;
use image::{GrayImage, Luma, Rgba};
use std::{collections::HashSet, io::Write};

pub(super) const MASK_PROMPT:&str="只输出黑白分割蒙版。目标可见像素为纯白，其余全部纯黑，边缘可抗锯齿。严格对齐原图，文字逐笔画保留，排除遮挡物，不补画、不加标签、不输出彩色原图。";

fn load(path: impl AsRef<Path>) -> AppResult<DynamicImage> {
    read_canvas_edit_image(BufReader::new(fs::File::open(path)?))
}
fn save(dir: &Path, image: RgbaImage) -> AppResult<String> {
    let path = dir.join(format!("studio-{}.png", uuid::Uuid::new_v4()));
    fs::write(&path, png_bytes(image)?)?;
    Ok(path.to_string_lossy().into_owned())
}

pub(super) fn extract(mut source: RgbaImage, mask: RgbaImage) -> AppResult<RgbaImage> {
    let (w, h) = source.dimensions();
    if ((mask.width() as f64 * h as f64) / (mask.height() as f64 * w as f64) - 1.).abs() > 0.06 {
        return Err(invalid("蒙版比例与原图不符，请重试"));
    }
    let colorful = mask
        .pixels()
        .filter(|p| p[3] > 32 && p[0].abs_diff(p[1]).max(p[1].abs_diff(p[2])) > 32)
        .count();
    if colorful > mask.len() / 400 {
        return Err(invalid("收到彩色图片，未得到黑白蒙版"));
    }
    let mut gray = GrayImage::from_fn(mask.width(), mask.height(), |x, y| {
        let p = mask.get_pixel(x, y);
        Luma([((p[0] as u32 + p[1] as u32 + p[2] as u32) * p[3] as u32 / 765) as u8])
    });
    if gray.dimensions() != (w, h) {
        gray = imageops::resize(&gray, w, h, imageops::FilterType::Triangle)
    }
    let mut inside = 0;
    for (p, a) in source.pixels_mut().zip(gray.pixels()) {
        let alpha = match a[0] {
            0..=16 => 0,
            239..=255 => 255,
            v => v,
        };
        p[3] = ((p[3] as u16 * alpha as u16 + 127) / 255) as u8;
        if p[3] > 127 {
            inside += 1
        }
    }
    if inside == 0 || inside >= gray.len() {
        return Err(invalid("蒙版没有分离出有效目标，请重试或选择智能重构"));
    }
    Ok(source)
}

pub(super) fn restore_background(
    job: &mut LayerJob,
    dir: &Path,
    retry: Option<usize>,
) -> AppResult<()> {
    if retry.is_none() || retry == Some(0) {
        job.background_plate = job.layers[0].path.clone();
    }
    let Some(plate) = &job.background_plate else {
        return Ok(());
    };
    // Never bake missing foreground elements into the background after a partial failure.
    if job.layers.iter().skip(1).any(|l| l.path.is_none()) {
        job.layers[0].path = Some(plate.clone());
        return Ok(());
    }
    let mut background = load(plate)?.into_rgba8();
    let mut covered = vec![false; background.len() / 4];
    for path in job.layers.iter().skip(1).filter(|l| !l.hidden).filter_map(|l| l.path.as_ref()) {
        for (flag, p) in covered.iter_mut().zip(load(path)?.into_rgba8().pixels()) {
            *flag |= p[3] > 0
        }
    }
    let original = load(dir.join("source.png"))?.into_rgba8();
    for ((p, o), flag) in background.pixels_mut().zip(original.pixels()).zip(covered) {
        if !flag {
            *p = *o
        }
    }
    job.layers[0].path = Some(save(dir, background)?);
    Ok(())
}

pub(super) fn compare(state: &AppState, job: &LayerJob, original: &str) -> Option<String> {
    let composite = job.composite_path.clone()?;
    let reply=chat(state,job.settings.analysis.as_ref()?,"比较图1原图与图2合成结果，检查商品轮廓、位置、文字笔画、漏图、重影及重复元素。仅输出 JSON 对象，usable 为检查是否通过的布尔值，issue 为具体问题字符串。".into(),vec![original.into(),composite]);
    match reply.map(|r| json_object::<QualityCheck>(&r)) {
        Ok(Some(q)) if q.usable => None,
        Ok(Some(q)) => Some(q.issue.unwrap_or_else(|| "请核对合成图".into())),
        _ => Some("未能完成合成对比，请手动核对".into()),
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorAdjustments {
    #[serde(default)]
    pub brightness: f32,
    #[serde(default)]
    pub contrast: f32,
    #[serde(default)]
    pub saturation: f32,
    #[serde(default)]
    pub hue: f32,
    #[serde(default)]
    pub temperature: f32,
}

impl ColorAdjustments {
    pub fn is_neutral(&self) -> bool {
        self.brightness.abs() < 0.01
            && self.contrast.abs() < 0.01
            && self.saturation.abs() < 0.01
            && self.hue.abs() < 0.01
            && self.temperature.abs() < 0.01
    }
    fn validate(&self) -> AppResult<()> {
        if !(-100.0..=100.0).contains(&self.brightness)
            || !(-100.0..=100.0).contains(&self.contrast)
            || !(-100.0..=100.0).contains(&self.saturation)
            || !(-180.0..=180.0).contains(&self.hue)
            || !(-100.0..=100.0).contains(&self.temperature)
        {
            return Err(invalid("调色参数超出范围"));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextLayerData {
    pub content: String,
    #[serde(default = "default_text_font_size")]
    pub font_size: f32,
    #[serde(default = "default_text_color")]
    pub color: String,
    #[serde(default = "default_text_weight")]
    pub font_weight: u16,
    #[serde(default)]
    pub font_family: String,
    #[serde(default = "default_text_align")]
    pub align: String,
    #[serde(default = "default_text_line_height")]
    pub line_height: f32,
    #[serde(default)]
    pub letter_spacing: f32,
    #[serde(default = "default_text_box")]
    pub box_rect: [f32; 4],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_color: Option<String>,
    #[serde(default)]
    pub stroke_width: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_image_path: Option<String>,
}

fn default_text_font_size() -> f32 {
    48.0
}
fn default_text_color() -> String {
    "#ffffff".into()
}
fn default_text_weight() -> u16 {
    700
}
fn default_text_align() -> String {
    "left".into()
}
fn default_text_line_height() -> f32 {
    1.2
}
fn default_text_box() -> [f32; 4] {
    [0.1, 0.1, 0.8, 0.2]
}

fn apply_color_adjustments(image: &mut RgbaImage, adj: &ColorAdjustments) {
    if adj.is_neutral() {
        return;
    }
    let b = (100.0 + adj.brightness) / 100.0;
    let c = (100.0 + adj.contrast) / 100.0;
    let s = (100.0 + adj.saturation) / 100.0;
    let rad = adj.hue.to_radians();
    let cos_h = rad.cos();
    let sin_h = rad.sin();
    let m00 = 0.213 + cos_h * 0.787 - sin_h * 0.213;
    let m01 = 0.715 - cos_h * 0.715 - sin_h * 0.715;
    let m02 = 0.072 - cos_h * 0.072 + sin_h * 0.928;
    let m10 = 0.213 - cos_h * 0.213 + sin_h * 0.143;
    let m11 = 0.715 + cos_h * 0.285 + sin_h * 0.140;
    let m12 = 0.072 - cos_h * 0.072 - sin_h * 0.283;
    let m20 = 0.213 - cos_h * 0.213 - sin_h * 0.787;
    let m21 = 0.715 - cos_h * 0.715 + sin_h * 0.715;
    let m22 = 0.072 + cos_h * 0.928 + sin_h * 0.072;
    let temp = adj.temperature / 100.0;

    for pixel in image.pixels_mut() {
        if pixel[3] == 0 {
            continue;
        }
        let mut r = f32::from(pixel[0]) / 255.0;
        let mut g = f32::from(pixel[1]) / 255.0;
        let mut bl = f32::from(pixel[2]) / 255.0;

        if adj.brightness.abs() >= 0.01 {
            r *= b;
            g *= b;
            bl *= b;
        }
        if adj.contrast.abs() >= 0.01 {
            r = (r - 0.5) * c + 0.5;
            g = (g - 0.5) * c + 0.5;
            bl = (bl - 0.5) * c + 0.5;
        }
        if adj.saturation.abs() >= 0.01 {
            let luma = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
            r = luma + (r - luma) * s;
            g = luma + (g - luma) * s;
            bl = luma + (bl - luma) * s;
        }
        if adj.hue.abs() >= 0.01 {
            let nr = m00 * r + m01 * g + m02 * bl;
            let ng = m10 * r + m11 * g + m12 * bl;
            let nb = m20 * r + m21 * g + m22 * bl;
            r = nr;
            g = ng;
            bl = nb;
        }
        if adj.temperature.abs() >= 0.01 {
            r += temp * 0.14;
            g += temp * 0.03;
            bl -= temp * 0.14;
        }

        pixel[0] = (r.clamp(0.0, 1.0) * 255.0).round() as u8;
        pixel[1] = (g.clamp(0.0, 1.0) * 255.0).round() as u8;
        pixel[2] = (bl.clamp(0.0, 1.0) * 255.0).round() as u8;
    }
}

fn trim_transparent_bounds(image: &RgbaImage) -> RgbaImage {
    let (w, h) = image.dimensions();
    let mut left = w;
    let mut top = h;
    let mut right = 0u32;
    let mut bottom = 0u32;
    for (x, y, p) in image.enumerate_pixels() {
        if p[3] > 6 {
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
    }
    if right <= left || bottom <= top || (left == 0 && top == 0 && right == w && bottom == h) {
        return image.clone();
    }
    let pad = 4u32;
    let x0 = left.saturating_sub(pad);
    let y0 = top.saturating_sub(pad);
    let x1 = (right + pad).min(w);
    let y1 = (bottom + pad).min(h);
    imageops::crop_imm(image, x0, y0, x1 - x0, y1 - y0).to_image()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plane {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    group_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    order: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    restore_at: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    adjustments: Option<ColorAdjustments>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text_data: Option<TextLayerData>,
    uid: String,
    name: String,
    versions: Vec<String>,
    version: usize,
    x: f32,
    y: f32,
    scale: f32,
    rotation: f32,
    opacity: f32,
    feather: f32,
    hidden: bool,
    locked: bool,
    #[serde(default)]
    sources: Vec<Plane>,
}
impl Plane {
    fn path(&self) -> &str {
        &self.versions[self.version]
    }
    fn has_color_adjustments(&self) -> bool {
        self.adjustments.is_some_and(|adj| !adj.is_neutral())
    }
    fn validate(&self, dir: &Path) -> AppResult<()> {
        if self.version >= self.versions.len()
            || self.name.trim().is_empty()
            || self.name.chars().count() > 80
            || !(0.01..=10.).contains(&self.scale)
            || !(0.0..=1.).contains(&self.opacity)
            || !(0.0..=40.).contains(&self.feather)
            || self.uid.is_empty()
            || self.uid.len() > 64
            || !self.uid.bytes().all(|c| c.is_ascii_digit()) && validate_id(&self.uid).is_err()
        {
            return Err(invalid("无效的图层参数"));
        }
        if let Some(adj) = &self.adjustments {
            adj.validate()?;
        }
        for path in &self.versions {
            let p = Path::new(path);
            if p.parent() != Some(dir)
                || p.extension().is_none_or(|e| e != "png")
                || !p.is_file()
                || p.canonicalize()?.parent() != Some(dir.canonicalize()?.as_path())
            {
                return Err(invalid("图层素材缺失或不属于此任务"));
            }
        }
        for layer in &self.sources {
            layer.validate(dir)?
        }
        Ok(())
    }
    fn raster(&self, [w, h]: [u32; 2]) -> AppResult<RgbaImage> {
        let mut src = load(self.path())?.into_rgba8();
        if self.scale == 1.
            && self.rotation == 0.
            && self.x == 0.
            && self.y == 0.
            && self.opacity == 1.
            && self.feather == 0.
            && src.dimensions() == (w, h)
        {
            if let Some(adj) = &self.adjustments {
                apply_color_adjustments(&mut src, adj);
            }
            return Ok(src);
        }
        let (sin, cos) = self.rotation.to_radians().sin_cos();
        let (sw, sh) = (src.width() as f32, src.height() as f32);
        let mut result = RgbaImage::from_fn(w, h, |x, y| {
            let dx = (x as f32 + 0.5 - w as f32 / 2. - self.x) / self.scale;
            let dy = (y as f32 + 0.5 - h as f32 / 2. - self.y) / self.scale;
            let u = ((dx * cos + dy * sin) / w as f32 + 0.5) * sw - 0.5;
            let v = ((dy * cos - dx * sin) / h as f32 + 0.5) * sh - 0.5;
            if u < -0.5 || v < -0.5 || u >= sw - 0.5 || v >= sh - 0.5 {
                return Rgba([0; 4]);
            }
            let p =
                imageops::interpolate_bilinear(&src, u.clamp(0., sw - 1.), v.clamp(0., sh - 1.))
                    .unwrap_or(Rgba([0; 4]));

            p
        });
        if let Some(adj) = &self.adjustments {
            apply_color_adjustments(&mut result, adj);
        }
        if self.feather > 0. {
            let alpha = GrayImage::from_fn(w, h, |x, y| Luma([result.get_pixel(x, y)[3]]));
            let blurred = imageops::blur(&alpha, self.feather);
            for (p, a) in result.pixels_mut().zip(blurred.pixels()) {
                p[3] = ((p[3] as u16 * a[0] as u16 + 127) / 255) as u8
            }
        }
        if self.opacity < 1. {
            for p in result.pixels_mut() {
                p[3] = (p[3] as f32 * self.opacity).round() as u8;
            }
        }
        Ok(result)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioRequest {
    scale: Option<u32>,
    library: Option<bool>,
    action: String,
    revision: u64,
    planes: Vec<Plane>,
    input: Option<String>,
    model: Option<ModelChoice>,
}

fn generate(
    state: &AppState,
    model: &ModelChoice,
    image: &str,
    prompt: &str,
) -> AppResult<RgbaImage> {
    let (url, key) = {
        let conn = lock(state)?;
        let provider = providers::get(&conn, &model.provider_id)?;
        if provider.transport != Transport::Http || model.model.trim().is_empty() {
            return Err(invalid("请选择图片编辑模型"));
        }
        (
            provider.base_url,
            providers::read_active_key(&conn, &provider.id)?
                .ok_or_else(|| invalid("请配置生图平台密钥"))?,
        )
    };
    crate::media_storage::upload_generation_inputs(state, &[image], false)?;
    let bytes = image_client::edit_canvas_image_bytes(
        &url,
        &key,
        CanvasImageRequest {
            model: &model.model,
            prompt,
            size: None,
            gemini_image_size: None,
            quality: None,
            count: 1,
            source: fs::read(image)?,
            mask: None,
        },
    )
    .map_err(invalid)?
    .pop()
    .ok_or_else(|| invalid("模型未返回图片"))?;
    Ok(read_canvas_edit_image(Cursor::new(bytes))?.into_rgba8())
}

fn ai(state: &AppState, req: &StudioRequest, size: [u32; 2], dir: &Path) -> AppResult<Vec<String>> {
    let layer = &req.planes[0];
    let model = req
        .model
        .as_ref()
        .ok_or_else(|| invalid("请选择图片编辑模型"))?;
    let input = req.input.as_deref().unwrap_or("").trim();
    let mut source = load(layer.path())?.into_rgba8();
    if req.action == "split" {
        let mask = generate(
            state,
            model,
            layer.path(),
            &format!(
                "{MASK_PROMPT} 目标：{}",
                if input.is_empty() {
                    "最主要的一个独立元素"
                } else {
                    input
                }
            ),
        )?;
        let mut top = extract(source.clone(), mask)?;
        for (p, q) in source.pixels_mut().zip(top.pixels_mut()) {
            if q[3] > p[3] / 2 {
                *q = *p;
                p[3] = 0
            } else {
                q[3] = 0
            }
        }
        if !source.pixels().any(|p| p[3] > 0) || !top.pixels().any(|p| p[3] > 0) {
            return Err(invalid("未分离出两个有效部分，请明确描述拆分目标"));
        }
        return Ok(vec![save(dir, source)?, save(dir, top)?]);
    }
    let enhance = req.action == "enhance";
    if !enhance && input.is_empty() {
        return Err(invalid("请输入改图要求"));
    }
    let prompt = if enhance {
        "提升清晰度和纹理细节，保留文字和原始颜色。"
    } else {
        input
    };
    let target = if enhance { double_size(size)? } else { size };
    let output = generate(
        state,
        model,
        layer.path(),
        &format!("只编辑当前图层，保持画幅、位置及透明背景。{prompt}"),
    )?;
    let mut result = fit(DynamicImage::ImageRgba8(output), target);
    if enhance || result.pixels().all(|p| p[3] == 255) {
        let alpha = fit(DynamicImage::ImageRgba8(source), target);
        for (p, a) in result.pixels_mut().zip(alpha.pixels()) {
            p[3] = a[3]
        }
    }
    if !result.pixels().any(|p| p[3] > 0) {
        return Err(invalid("编辑结果为空"));
    }
    Ok(vec![save(dir, result)?])
}
fn fill_visible_bounds(
    target: &Plane,
    input: DynamicImage,
    [w, h]: [u32; 2],
) -> AppResult<RgbaImage> {
    let source = load(target.path())?.into_rgba8();
    let mut rect = [source.width(), source.height(), 0, 0];
    for (x, y, p) in source.enumerate_pixels() {
        if p[3] > 9 {
            rect[0] = rect[0].min(x);
            rect[1] = rect[1].min(y);
            rect[2] = rect[2].max(x + 1);
            rect[3] = rect[3].max(y + 1);
        }
    }
    if rect[2] == 0 {
        return Err(invalid("空白图层没有可替换区域"));
    }
    let [left, top, right, bottom] = rect;
    let x = left * w / source.width();
    let y = top * h / source.height();
    let crop = input
        .resize_to_fill(
            (right * w / source.width() - x).max(1),
            (bottom * h / source.height() - y).max(1),
            imageops::FilterType::Lanczos3,
        )
        .into_rgba8();
    let mut output = RgbaImage::new(w, h);
    imageops::overlay(&mut output, &crop, i64::from(x), i64::from(y));
    Ok(output)
}

fn export_flat(
    path: &Path,
    planes: &[Plane],
    size: [u32; 2],
    factor: u32,
    jpeg: bool,
) -> AppResult<()> {
    if !(1..=4).contains(&factor)
        || u64::from(size[0]) * u64::from(size[1]) * u64::from(factor).pow(2) > 64_000_000
    {
        return Err(invalid("导出超过 6400 万像素，请降低倍率"));
    }
    let [w, h] = size.map(|d| d * factor);
    let mut merged = RgbaImage::from_pixel(w, h, Rgba([if jpeg { 255 } else { 0 }; 4]));
    for source in planes.iter().filter(|l| !l.hidden && l.opacity > 0.) {
        let mut p = source.clone();
        p.x *= factor as f32;
        p.y *= factor as f32;
        p.feather *= factor as f32;
        imageops::overlay(&mut merged, &p.raster([w, h])?, 0, 0);
    }
    if jpeg {
        let mut data = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut data, 92)
            .encode_image(&DynamicImage::ImageRgba8(merged).into_rgb8())
            .map_err(|e| invalid(e.to_string()))?;
        fs::write(path, data)?;
    } else {
        fs::write(path, png_bytes(merged)?)?
    }
    Ok(())
}

fn double_size([w, h]: [u32; 2]) -> AppResult<[u32; 2]> {
    if u64::from(w) * u64::from(h) > 16_000_000 {
        return Err(invalid("放大后超过 6400 万像素上限"));
    }
    Ok([w * 2, h * 2])
}

fn render(dir: &Path, size: [u32; 2], planes: &[Plane]) -> AppResult<Vec<LayerOutput>> {
    planes
        .iter()
        .enumerate()
        .map(|(index, p)| {
            let path = if p.scale == 1.
                && p.rotation == 0.
                && p.opacity == 1.
                && p.x == 0.
                && p.y == 0.
                && p.feather == 0.
                && !p.has_color_adjustments()
                && image::image_dimensions(p.path()).ok() == Some((size[0], size[1]))
            {
                p.path().to_owned()
            } else {
                save(dir, p.raster(size)?)?
            };
            Ok(LayerOutput {
                uid: Some(p.uid.clone()),
                name: p.name.clone(),
                description: p.name.clone(),
                background: index == 0,
                path: Some(path),
                hidden: p.hidden,
                attempts: 0,
                warning: None,
            })
        })
        .collect()
}
fn flatten(size: [u32; 2], layers: &[LayerOutput]) -> AppResult<RgbaImage> {
    compose(
        size,
        layers
            .iter()
            .filter(|l| !l.hidden)
            .filter_map(|l| l.path.as_ref()),
    )
}

// Render transient transforms in an isolated folder. Only published renders are retained.
fn with_render<T>(
    dir: &Path,
    size: [u32; 2],
    planes: &[Plane],
    use_layers: impl FnOnce(Vec<LayerOutput>) -> AppResult<T>,
) -> AppResult<T> {
    let temp = dir.join(format!("render-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&temp)?;
    let result = render(&temp, size, planes).and_then(use_layers);
    if let Ok(files) = fs::read_dir(&temp) {
        for item in files.flatten() {
            if item.file_name().to_string_lossy().starts_with("studio-") {
                let _ = fs::remove_file(item.path());
            }
        }
    }
    let _ = fs::remove_dir(temp);
    result
}

fn export(
    path: &Path,
    action: &str,
    original: Option<PathBuf>,
    size: [u32; 2],
    layers: Vec<LayerOutput>,
) -> AppResult<()> {
    match action {
        "png" => fs::write(path, png_bytes(flatten(size, &layers)?)?)?,
        "single" => {
            fs::copy(layers[0].path.as_ref().unwrap(), path)?;
        }
        "zip" => {
            let mut archive = zip::ZipWriter::new(fs::File::create(path)?);
            for (i, l) in layers.iter().enumerate() {
                let name = l
                    .name
                    .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
                archive
                    .start_file(
                        format!("{:02}-{name}.png", i + 1),
                        zip::write::SimpleFileOptions::default()
                            .compression_method(zip::CompressionMethod::Stored),
                    )
                    .map_err(|e| invalid(e.to_string()))?;
                archive.write_all(&fs::read(l.path.as_ref().unwrap())?)?;
            }
            archive.finish().map_err(|e| invalid(e.to_string()))?;
        }
        "psd" | "photoshop" => {
            let selection = PsdSelection {
                size,
                original,
                layers: layers
                    .into_iter()
                    .map(|l| (l.name, l.path.unwrap(), l.hidden))
                    .collect(),
            };
            save_layer_psd(selection, path)?;
            if action == "photoshop" {
                launch_photoshop(path)?
            }
        }
        _ => return Err(invalid("未知导出类型")),
    }
    Ok(())
}

#[tauri::command]
pub async fn canvas_layer_example(
    state: State<'_, AppState>,
    canvas_id: String,
    source_node_id: String,
    settings: LayerJobSettings,
    images: Vec<String>,
) -> AppResult<(String, String)> {
    let state = state.inner().clone();
    worker(move || {
        validate_id(&source_node_id)?;
        let names = ["山谷", "缆车", "海报小字", "Dolomiti"];
        if images.len() != names.len() {
            return Err(invalid("示例图层缺失"));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let dir = directory(&state, &id);
        let mut layers = Vec::new();
        fs::create_dir_all(&dir)?;
        for (i, encoded) in images.iter().enumerate() {
            let (_, data) = crate::commands::decode_canvas_clipboard_image(encoded)?;
            let image = read_canvas_edit_image(Cursor::new(data))?.into_rgba8();
            if image.dimensions() != (900, 1120) {
                return Err(invalid("示例画幅不正确"));
            }
            layers.push(LayerOutput {
                uid: Some(i.to_string()),
                hidden: false,
                name: names[i].into(),
                description: names[i].into(),
                background: i == 0,
                path: Some(save(&dir, image)?),
                warning: None,
                attempts: 0,
            });
        }
        let size = [900, 1120];
        let original = dir.join("source.png");
        fs::write(&original, png_bytes(flatten(size, &layers)?)?)?;
        let path = original.to_string_lossy().into_owned();
        let job = LayerJob {
            id: id.clone(),
            settings,
            status: JobStatus::Complete,
            started_at: None,
            updated_at: now(),
            size: Some(size),
            composite_path: Some(path.clone()),
            error: None,
            retry_layer: None,
            layers,
            draft: None,
            revision: 0,
            background_plate: None,
        };
        lock(&state)?.execute(
            "INSERT INTO canvas_layer_jobs VALUES (?1,?2,?3,?4,0,?5,?6)",
            params![
                id,
                canvas_id,
                source_node_id,
                path,
                job.updated_at,
                encode(&job)?
            ],
        )?;
        Ok((path, id))
    })
    .await
}

#[tauri::command]
pub async fn canvas_layer_studio(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
    request: StudioRequest,
) -> AppResult<Vec<String>> {
    validate_id(&job_id)?;
    let state = state.inner().clone();
    let dir = directory(&state, &job_id);
    let library = request.library.unwrap_or(false);
    let dest = match request.action.as_str() {
        "single" | "jpg" | "png" if library => Some(dir.join(format!(
            "asset-{}.{}",
            uuid::Uuid::new_v4(),
            if request.action == "jpg" {
                "jpg"
            } else {
                "png"
            }
        ))),
        "photoshop" => Some(dir.join(format!("分层-{}.psd", uuid::Uuid::new_v4()))),
        "jpg" | "png" | "single" | "zip" | "psd" => {
            let ext = if request.action == "single" {
                "png"
            } else {
                &request.action
            };
            let Some(file) = rfd::AsyncFileDialog::new()
                .set_file_name(format!("图片分层.{ext}"))
                .add_filter(ext, &[ext])
                .save_file()
                .await
            else {
                return Ok(vec![]);
            };
            let mut out = file.path().to_path_buf();
            if out.extension().is_none() {
                out.set_extension(ext);
            }
            Some(out)
        }
        _ => None,
    };
    worker(move || {
        let current = |conn: &Connection| -> AppResult<LayerJob> {
            let job = read_job(conn, &source, &job_id)?.ok_or_else(|| invalid("找不到分层记录"))?;
            if job.status.active() || job.revision != request.revision {
                return Err(invalid("记录已变化，请重新打开编辑器"));
            }
            Ok(job)
        };
        let mut job = current(&*lock(&state)?)?;
        let size = job.size.ok_or_else(|| invalid("分层画布尺寸缺失"))?;
        let action = request.action.as_str();
        if action == "rasterize_text" {
            let encoded = request
                .input
                .as_deref()
                .ok_or_else(|| invalid("缺少文字图层图像数据"))?;
            let (_, data) = crate::commands::decode_canvas_clipboard_image(encoded)?;
            let image = read_canvas_edit_image(Cursor::new(data))?;
            return Ok(vec![save(&dir, fit(image, size))?]);
        }
        let planes = &request.planes;
        if planes.is_empty() || planes.len() > 64 {
            return Err(invalid("工作台支持 1–64 个图层"));
        }
        let mut ids = HashSet::new();
        for p in planes {
            if !ids.insert(&p.uid) {
                return Err(invalid("重复的图层编号"));
            }
            p.validate(&dir)?;
        }
        if let Some(path) = dest {
            if path.parent() == Some(dir.as_path()) && path.exists() {
                return Err(invalid("请将导出图片保存到任务目录以外"));
            }
            if matches!(action, "png" | "jpg") {
                export_flat(
                    &path,
                    planes,
                    size,
                    request.scale.unwrap_or(1),
                    action == "jpg",
                )?;
            } else if action == "single"
                && image::image_dimensions(planes[0].path()).ok()
                    == Some((size[0] * 2, size[1] * 2))
            {
                let mut layer = planes[0].clone();
                layer.x *= 2.;
                layer.y *= 2.;
                layer.feather *= 2.;
                with_render(&dir, double_size(size)?, &[layer], |layers| {
                    export(&path, action, (!job.settings.material_id).then(|| dir.join("source.png")), size, layers)
                })?;
            } else {
                with_render(&dir, size, planes, |layers| {
                    export(&path, action, (!job.settings.material_id).then(|| dir.join("source.png")), size, layers)
                })?;
            }
            if library {
                let result = crate::assets::save_canvas_image(
                    &*lock(&state)?,
                    &state.0.data_dir.join("canvas-favorites"),
                    &path,
                    "图片分层".into(),
                    None,
                );
                let _ = fs::remove_file(&path);
                result?;
            }
            return Ok(vec!["ok".into()]);
        }
        match action {
            "replace" | "import" => {
                let input = request
                    .input
                    .as_ref()
                    .ok_or_else(|| invalid("未选择图片"))?;
                let image = load(input)?;
                let result = if action == "replace" {
                    fill_visible_bounds(&planes[0], image, size)?
                } else {
                    fit(image, size)
                };
                Ok(vec![save(&dir, result)?])
            }
            "upscale" => {
                let [w, h] = double_size(size)?;
                let src = load(planes[0].path())?;
                if src.width() >= w {
                    return Err(invalid("当前版本已达到两倍尺寸"));
                }
                Ok(vec![save(
                    &dir,
                    src.resize_exact(w, h, imageops::FilterType::Lanczos3)
                        .into_rgba8(),
                )?])
            }
            "extract" => {
                let model = request
                    .model
                    .as_ref()
                    .ok_or_else(|| invalid("请选择图片编辑模型"))?;
                let target = request.input.as_deref().unwrap_or("").trim();
                if target.is_empty() {
                    return Err(invalid("请描述需要从原图提取的对象"));
                }
                let original = dir.join("source.png");
                let mask = generate(
                    &state,
                    model,
                    &original.to_string_lossy(),
                    &format!("{MASK_PROMPT} 目标：{target}"),
                )?;
                Ok(vec![save(
                    &dir,
                    extract(load(original)?.into_rgba8(), mask)?,
                )?])
            }
            "edit" | "enhance" | "split" => ai(&state, &request, size, &dir),
            "merge" => Ok(vec![save(
                &dir,
                with_render(&dir, size, planes, |layers| flatten(size, &layers))?,
            )?]),
            "extract_canvas" => planes
                .iter()
                .map(|p| {
                    let rendered = p.raster(size)?;
                    let trimmed = trim_transparent_bounds(&rendered);
                    save(&dir, trimmed)
                })
                .collect(),
            "draft" | "publish" => {
                if action == "publish" {
                    let mut published = render(&dir, size, planes)?;
                    // Keep unresolved entries available when a partial result is edited.
                    published.extend(job.layers.into_iter().filter(|layer| {
                        layer.path.is_none()
                            && layer.uid.as_ref().is_none_or(|uid| !ids.contains(uid))
                    }));
                    job.layers = published;
                    job.composite_path = Some(save(&dir, flatten(size, &job.layers)?)?);
                    job.status = if job.layers.iter().any(|l| l.path.is_none()) {
                        JobStatus::Partial
                    } else {
                        JobStatus::Complete
                    };
                    job.error = None;
                }
                let conn = lock(&state)?;
                current(&conn)?;
                job.revision += 1;
                job.draft = Some(request.planes);
                update(&conn, &mut job)?;
                Ok(vec![job.revision.to_string()])
            }
            _ => Err(invalid("未知图层操作")),
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_colors_and_transparency_survive_mask() {
        let source = RgbaImage::from_pixel(3, 1, Rgba([23, 45, 78, 210]));
        let mask = RgbaImage::from_fn(3, 1, |x, _| Rgba([if x == 0 { 255 } else { 0 }; 4]));
        let out = extract(source.clone(), mask).unwrap();
        assert_eq!(out[(0, 0)], source[(0, 0)]);
        assert_eq!(out[(1, 0)][3], 0);
        for p in [[0, 0, 0, 255], [255; 4], [230, 10, 30, 255]] {
            assert!(extract(source.clone(), RgbaImage::from_pixel(3, 1, Rgba(p))).is_err())
        }
    }
    #[test]
    fn transforms_visibility_and_zip_use_the_same_scene() {
        let dir =
            std::env::temp_dir().join(format!("xiaomei-studio-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let path = save(&dir, RgbaImage::from_pixel(6, 4, Rgba([99, 110, 21, 255]))).unwrap();
        let mut p = Plane {
            group: None,
            group_name: None,
            order: None,
            restore_at: None,
            kind: None,
            adjustments: None,
            text_data: None,
            uid: "0".into(),
            name: "物件/前景".into(),
            versions: vec![path.clone()],
            version: 0,
            hidden: false,
            locked: false,
            x: 1.,
            y: 0.,
            rotation: 0.,
            scale: 1.,
            feather: 0.,
            opacity: 0.5,
            sources: vec![],
        };
        p.validate(&dir).unwrap();
        let size = [6, 4];
        let out = p.raster(size).unwrap();
        assert_eq!(out[(0, 1)][3], 0);
        assert_eq!(out[(1, 1)], Rgba([99, 110, 21, 128]));
        let jpeg = dir.join("test.jpg");
        let png = dir.join("test.png");
        export_flat(&png, &[p.clone()], size, 3, false).unwrap();
        assert_eq!(image::image_dimensions(&png).unwrap(), (18, 12));
        assert_eq!(load(&png).unwrap().into_rgba8()[(0, 0)][3], 0);
        p.hidden = true;
        export_flat(&jpeg, &[p.clone()], size, 2, true).unwrap();
        assert_eq!(image::image_dimensions(&jpeg).unwrap(), (12, 8));
        assert_eq!(load(&jpeg).unwrap().into_rgb8()[(0, 0)][0], 255);
        assert!(export_flat(&png, &[p.clone()], [4096, 4096], 4, false).is_err());
        fs::remove_file(jpeg).unwrap();
        fs::remove_file(png).unwrap();
        let dest = dir.join("test.zip");
        with_render(&dir, size, &[p.clone()], |layers| {
            assert!(flatten(size, &layers)?.pixels().all(|p| p[3] == 0));
            export(&dest, "zip", None, size, layers)
        })
        .unwrap();
        let bytes = fs::read(&dest).unwrap();
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(
            archive.by_index(0).unwrap().name().unwrap(),
            "01-物件_前景.png"
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        p.version = 1;
        assert!(p.validate(&dir).is_err());
        fs::remove_file(dest).unwrap();
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn background_uses_generated_content_only_under_the_foreground() {
        let dir = std::env::temp_dir().join(format!("xiaomei-bg-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let original = dir.join("source.png");
        let source = RgbaImage::from_pixel(4, 4, Rgba([70, 130, 10, 255]));
        source.save(&original).unwrap();
        let plate = save(&dir, RgbaImage::from_pixel(4, 4, Rgba([255; 4]))).unwrap();
        let front = save(
            &dir,
            RgbaImage::from_fn(
                4,
                4,
                |x, y| if x == y { source[(x, y)] } else { Rgba([0; 4]) },
            ),
        )
        .unwrap();
        let mut job:LayerJob=serde_json::from_value(serde_json::json!({
            "id":"test","updatedAt":0,"status":"complete","size":[4,4],
            "settings":{"analysis":{"providerId":"v","model":"v"},"image":{"providerId":"i","model":"i"},"preserve":true,"resolution":"auto","concurrency":1,"maxRetries":0},
            "layers":[{"name":"底图","description":"底图","background":true,"attempts":1,"path":plate},
            {"name":"主体","description":"主体","background":false,"attempts":1,"path":front}]
        })).unwrap();
        assert!(!job.settings.include_material_id);
        job.settings.include_material_id = true;
        let mut pass = job.layers[0].clone();
        pass.hidden = true;
        pass.background = false;
        pass.name = "材质 ID".into();
        job.layers.push(pass);
        let mut job = decode(&encode(&job).unwrap()).unwrap();
        assert!(job.settings.include_material_id && job.layers[2].hidden);
        restore_background(&mut job, &dir, None).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE canvas_layer_jobs(id TEXT PRIMARY KEY,active INTEGER,snapshot TEXT,updated_at INTEGER);INSERT INTO canvas_layer_jobs VALUES ('test',1,'{}',0);").unwrap();
        let mut pending = job.clone();
        job.revision = 1;
        job.status = JobStatus::Interrupted;
        update(&conn, &mut job).unwrap();
        assert!(update(&conn, &mut pending).is_err());
        let result = job.layers[0].path.clone().unwrap();
        let bg = load(&result).unwrap().into_rgba8();
        assert_eq!(bg[(1, 1)], Rgba([255; 4]));
        assert_eq!(bg[(2, 1)], source[(2, 1)]);
        assert_eq!(flatten([4, 4], &job.layers).unwrap(), source);
        for file in [original, plate.into(), front.into(), result.into()] {
            fs::remove_file(file).unwrap()
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn color_adjustments_and_trim_preserve_transparency() {
        let mut img = RgbaImage::new(10, 10);
        img.put_pixel(4, 5, Rgba([100, 120, 140, 255]));
        let adj = ColorAdjustments {
            brightness: 20.0,
            contrast: 10.0,
            saturation: -50.0,
            hue: 0.0,
            temperature: 25.0,
        };
        assert!(!adj.is_neutral());
        apply_color_adjustments(&mut img, &adj);
        assert_eq!(img.get_pixel(0, 0)[3], 0);
        let edited = img.get_pixel(4, 5);
        assert_eq!(edited[3], 255);
        assert!(edited[0] > 100);
        let trimmed = trim_transparent_bounds(&img);
        assert!(trimmed.width() <= 10 && trimmed.height() <= 10);
        assert!(trimmed.pixels().any(|p| p[3] == 255));
    }

    #[test]
    fn old_settings_keep_original_generation_behavior() {
        let settings:LayerJobSettings=serde_json::from_str(r#"{"analysis":{"providerId":"v","model":"v"},"image":{"providerId":"i","model":"i"},"layerCount":null,"resolution":"2K","concurrency":3,"maxRetries":1}"#).unwrap();
        assert!(!settings.preserve);
    }
}
