use super::*;

const D65_WHITE: [f64; 3] = [0.95047, 1., 1.08883];
const LAB_DELTA: f64 = 6. / 29.;

pub(super) fn srgb_linear_codes() -> [f64; 256] {
    std::array::from_fn(|code| {
        let value = code as f64 / 255.;
        if value <= 0.04045 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    })
}

pub(super) fn srgb_to_lab(pixel: &Rgba<u8>, linear_codes: &[f64; 256]) -> [f64; 3] {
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

pub(super) fn transfer_color(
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

pub(super) fn merge_patch(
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

pub(super) fn locate_fusion_patch(base: &RgbaImage, patch: &RgbaImage, cancel: Option<&AtomicBool>) -> Option<Region> {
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

pub(super) fn merge_adjusted_patch(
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

pub(super) fn merge_fusion_patches(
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
