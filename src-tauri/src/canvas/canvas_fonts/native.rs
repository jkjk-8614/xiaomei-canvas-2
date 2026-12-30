use super::*;
use image::{Pixel, Rgba};
use std::{error::Error, io::BufReader};
use windows::{
    core::{w, Interface, HSTRING, PCWSTR},
    Win32::{
        Graphics::{
            Direct2D::{Common::*, *},
            DirectWrite::*,
            Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
            Imaging::*,
        },
        System::Com::*,
    },
};

type WinResult<T> = windows::core::Result<T>;

fn collection(refresh: bool) -> WinResult<(IDWriteFactory, IDWriteFontCollection)> {
    unsafe {
        let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let mut fonts = None;
        factory.GetSystemFontCollection(&mut fonts, refresh)?;
        Ok((factory, fonts.ok_or_else(windows::core::Error::empty)?))
    }
}

fn family_name(
    names: &IDWriteLocalizedStrings,
    locale: PCWSTR,
    first_if_missing: bool,
) -> WinResult<Option<String>> {
    unsafe {
        let mut index = 0;
        let mut exists = Default::default();
        names.FindLocaleName(locale, &mut index, &mut exists)?;
        if !exists.as_bool() && !first_if_missing {
            return Ok(None);
        }
        if !exists.as_bool() {
            index = 0;
        }
        let len = names.GetStringLength(index)? as usize;
        let mut buf = vec![0; len + 1];
        names.GetString(index, &mut buf)?;
        Ok(Some(String::from_utf16_lossy(&buf[..len])))
    }
}

pub fn list() -> Result<Vec<Family>, String> {
    let (_, fonts) = collection(true).map_err(|e| format!("无法读取 Windows 字体库：{e}"))?;
    let mut families = Vec::new();
    unsafe {
        for index in 0..fonts.GetFontFamilyCount() {
            let Ok(font_family) = fonts.GetFontFamily(index) else {
                continue;
            };
            let Ok(names) = font_family.GetFamilyNames() else {
                continue;
            };
            let Ok(Some(family)) = family_name(&names, w!("en-us"), true) else {
                continue;
            };
            if family.trim().is_empty() || family.starts_with('@') {
                continue;
            }
            let zh_cn = family_name(&names, w!("zh-cn"), false).ok().flatten();
            let has_zh_locale = zh_cn.is_some()
                || family_name(&names, w!("zh-tw"), false)
                    .ok()
                    .flatten()
                    .is_some()
                || family_name(&names, w!("zh-hk"), false)
                    .ok()
                    .flatten()
                    .is_some();
            let label = zh_cn.unwrap_or_else(|| family.clone());
            let face_count = font_family.GetFontCount().max(1);
            let supports_zh = infer_supports_zh(&family, &label, has_zh_locale);
            let (monospaced, panose) = font_family
                .GetFirstMatchingFont(
                    DWRITE_FONT_WEIGHT_NORMAL,
                    DWRITE_FONT_STRETCH_NORMAL,
                    DWRITE_FONT_STYLE_NORMAL,
                )
                .or_else(|_| font_family.GetFont(0))
                .ok()
                .and_then(|item| item.cast::<IDWriteFont1>().ok())
                .map(|font1| (font1.IsMonospacedFont().as_bool(), font1.GetPanose().values))
                .unwrap_or((false, [0; 10]));
            let category = classify_font(&family, &label, supports_zh, monospaced, panose);
            families.push(Family {
                family,
                label,
                supports_zh,
                category,
                face_count,
            });
        }
    }
    Ok(families)
}

fn validate(fonts: &IDWriteFontCollection, family: &str, text: &str) -> Result<(), Box<dyn Error>> {
    unsafe {
        let mut index = 0;
        let mut exists = Default::default();
        fonts.FindFamilyName(&HSTRING::from(family), &mut index, &mut exists)?;
        if !exists.as_bool() {
            return Err(format!("本机没有「{family}」，请重新选择本地字体").into());
        }
        let face = fonts.GetFontFamily(index)?.GetFirstMatchingFont(
            DWRITE_FONT_WEIGHT_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL,
            DWRITE_FONT_STYLE_NORMAL,
        )?;
        let mut missing = String::new();
        for c in text.chars().filter(|c| !c.is_whitespace()) {
            if !face.HasCharacter(c as u32)?.as_bool() && !missing.contains(c) {
                missing.push(c);
                if missing.chars().count() == 8 {
                    break;
                }
            }
        }
        if !missing.is_empty() {
            return Err(
                format!("「{family}」缺少「{missing}」等字符，请换用支持这些字的本地字体").into(),
            );
        }
    }
    Ok(())
}

pub fn check(family: &str, text: &str) -> Result<(), String> {
    let (_, fonts) = collection(false).map_err(|e| e.to_string())?;
    validate(&fonts, family, text).map_err(|e| e.to_string())
}

fn fit_text(
    style: &Lettering,
    width: f32,
    height: f32,
) -> Result<IDWriteTextLayout, Box<dyn Error>> {
    fit_copy(style, style.body.trim(), width, height)
}

fn fit_copy(
    style: &Lettering,
    body: &str,
    width: f32,
    height: f32,
) -> Result<IDWriteTextLayout, Box<dyn Error>> {
    let (factory, fonts) = collection(false)?;
    let mut text = style.text();
    validate(&fonts, &style.family, &text)?;
    // Blank lines act as proportional paragraph gaps in the DirectWrite layout.
    let mut gaps = Vec::new();
    if !style.title.trim().is_empty() && !style.body.trim().is_empty() {
        text = style.title.trim().to_owned();
        for line in body.lines().filter(|line| !line.trim().is_empty()) {
            text.push('\n');
            gaps.push(DWRITE_TEXT_RANGE {
                startPosition: text.encode_utf16().count() as u32,
                length: 1,
            });
            text.push('\n');
            text.push_str(line.trim());
        }
    }
    let utf16 = text.encode_utf16().collect::<Vec<_>>();
    let title_len = style.title.trim().encode_utf16().count() as u32;
    let all = DWRITE_TEXT_RANGE {
        startPosition: 0,
        length: utf16.len() as u32,
    };
    let title = DWRITE_TEXT_RANGE {
        length: title_len,
        ..all
    };
    unsafe {
        let format = factory.CreateTextFormat(
            &HSTRING::from(&style.family),
            &fonts,
            DWRITE_FONT_WEIGHT_NORMAL,
            DWRITE_FONT_STYLE_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL,
            16.,
            w!("zh-cn"),
        )?;
        let rtl = text
            .chars()
            .find(|c| c.is_alphabetic())
            .is_some_and(|c| matches!(c, '\u{590}'..='\u{8ff}'));
        if rtl {
            format.SetReadingDirection(DWRITE_READING_DIRECTION_RIGHT_TO_LEFT)?;
        }
        format.SetTextAlignment(match style.align {
            Alignment::Center => DWRITE_TEXT_ALIGNMENT_CENTER,
            Alignment::Left if !rtl => DWRITE_TEXT_ALIGNMENT_LEADING,
            Alignment::Right if rtl => DWRITE_TEXT_ALIGNMENT_LEADING,
            _ => DWRITE_TEXT_ALIGNMENT_TRAILING,
        })?;
        format.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER)?;
        let layout = factory.CreateTextLayout(&utf16, &format, width, height)?;
        // A font removed between planning and rendering must not silently switch the design.
        let fallback = factory
            .cast::<IDWriteFactory2>()?
            .CreateFontFallbackBuilder()?
            .CreateFontFallback()?;
        layout
            .cast::<IDWriteTextLayout2>()?
            .SetFontFallback(&fallback)?;
        let short_edge = (width / style.area[2]).min(height / style.area[3]);
        let cap = if title_len == 0 { 0.046 } else { 0.078 };
        let preferred_size = style
            .title_scale
            .filter(|_| title_len > 0)
            .map_or(short_edge * cap, |s| {
                width / style.area[2] * s.clamp(0.035, 0.16)
            });
        let mut size = preferred_size.min(width * 0.24).min(height * 0.75);
        let original_lines = text.lines().count() as u32;
        let preferred = size;
        // Use the selected face's widest explicit line, including proportional glyphs.
        let em_width = |value: &str| -> WinResult<f32> {
            let units: Vec<_> = value.trim().encode_utf16().collect();
            let probe = factory.CreateTextLayout(&units, &format, 32000., 32000.)?;
            probe.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            let mut metrics = DWRITE_TEXT_METRICS::default();
            probe.GetMetrics(&mut metrics)?;
            Ok(metrics.width / 16.)
        };
        let paired = !gaps.is_empty();
        let (headline, caption) = if paired {
            (em_width(&style.title)?, em_width(body)?.max(0.01))
        } else {
            (0., 1.)
        };
        let strip = style.bar_color.is_some();
        let target = style
            .body_ratio
            .unwrap_or(if strip { 0.36 } else { 0.39 })
            .clamp(0.32, 0.48);
        while size >= 7. {
            let caption_size = if paired {
                let limit = if strip { 0.90 } else { 1.04 };
                let available = (headline * size * limit).min(width * 0.97);
                (available / caption).clamp(size * 0.32, size * target)
            } else {
                size
            };
            layout.SetFontSize(caption_size, all)?;
            if title_len > 0 {
                layout.SetFontSize(size, title)?;
            }
            for (index, gap) in gaps.iter().enumerate() {
                layout.SetFontSize(
                    if index == 0 {
                        caption_size * if strip { 0.48 } else { 0.30 }
                    } else {
                        caption_size * 0.4
                    },
                    *gap,
                )?;
            }
            let mut metrics = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut metrics)?;
            let ink = layout.GetOverhangMetrics()?;
            if metrics.height <= height
                && metrics.width <= width
                && (metrics.lineCount <= original_lines
                    || size <= preferred * 0.78
                    || size * 0.96 < 7.)
                && ink.left.max(ink.right).max(ink.top).max(ink.bottom) < 1.
            {
                // Only rebalance an automatic wrap. An explicit break, numbers,
                // punctuation or a mixed-language phrase must stay intact.
                if paired
                    && metrics.lineCount > original_lines
                    && body.chars().all(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
                {
                    let mut lines =
                        vec![DWRITE_LINE_METRICS::default(); metrics.lineCount as usize];
                    let mut count = 0;
                    layout.GetLineMetrics(Some(&mut lines), &mut count)?;
                    let n = body.chars().count();
                    let last = lines.last().unwrap().length as usize;
                    let rows = lines
                        .iter()
                        .rev()
                        .take_while(|l| l.newlineLength == 0)
                        .count();
                    if rows >= 2 && n >= rows * 3 && last * 2 < n / rows {
                        let mut balanced = String::new();
                        for (i, c) in body.chars().enumerate() {
                            if i > 0 && i * rows / n != (i - 1) * rows / n {
                                balanced.push('\n');
                            }
                            balanced.push(c);
                        }
                        if let Ok(reflow) = fit_copy(style, &balanced, width, height) {
                            let mut updated = DWRITE_TEXT_METRICS::default();
                            reflow.GetMetrics(&mut updated)?;
                            if updated.lineCount <= metrics.lineCount + rows as u32 - 1 {
                                return Ok(reflow);
                            }
                        }
                    }
                }
                return Ok(layout);
            }
            size *= 0.96;
        }
    }
    Err("文案放不下，请缩短文案或换个排版位置".into())
}

struct ComGuard;
impl Drop for ComGuard {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

// Rasterize only the reserved region, with grayscale coverage instead of LCD subpixel colors.
fn mask(layout: &IDWriteTextLayout, w: u32, h: u32) -> WinResult<Vec<u8>> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let _com = ComGuard;
        let wic: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let bitmap =
            wic.CreateBitmap(w, h, &GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad)?;
        let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
        let target = d2d.CreateWicBitmapRenderTarget(
            &bitmap,
            &D2D1_RENDER_TARGET_PROPERTIES {
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                dpiX: 96.,
                dpiY: 96.,
                ..Default::default()
            },
        )?;
        let brush = target.CreateSolidColorBrush(
            &D2D1_COLOR_F {
                r: 1.,
                g: 1.,
                b: 1.,
                a: 1.,
            },
            None,
        )?;
        target.BeginDraw();
        target.Clear(None);
        target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
        target.DrawTextLayout(
            Default::default(),
            layout,
            &brush,
            D2D1_DRAW_TEXT_OPTIONS_NONE,
        );
        target.EndDraw(None, None)?;
        let mut pixels = vec![0; w as usize * h as usize * 4];
        bitmap.CopyPixels(std::ptr::null(), w * 4, &mut pixels)?;
        Ok(pixels)
    }
}

// A thin frame edge can occupy very few pixels in an otherwise quiet band.
// Scan from the outside of the image for a continuous colour transition,
// allowing for perspective and soft edges. Keep the whole text block outside it.
fn clear_band(img: &image::RgbaImage, [left, top, width, height]: [u32; 4]) -> Option<(u32, u32)> {
    let h = img.height();
    let bottom = top + height;
    if width < 32 || h < 100 {
        return None;
    }
    let reverse = if bottom <= h / 2 {
        false
    } else if top >= h / 2 {
        true
    } else {
        return None;
    };
    let (start, end) = if reverse {
        (h - bottom, h - top)
    } else {
        (top, bottom)
    };
    let margin = h / 30;
    let gap = h / 35;
    let radius = (h / 150).max(1);
    let step = (width / 128).max(1);
    let cols = width / step;
    let mut last = vec![0; cols as usize];
    let row = |y| if reverse { h - 1 - y } else { y };
    for y in (margin + radius..(end + gap).min(h - radius)).step_by(radius as usize) {
        let mut run = 0;
        let mut edge = y;
        for (i, previous) in last.iter_mut().enumerate() {
            let x = left + i as u32 * step;
            let a = img.get_pixel(x, row(y - radius));
            let b = img.get_pixel(x, row(y + radius));
            let delta: u32 = (0..3).map(|c| a[c].abs_diff(b[c]) as u32).sum();
            if delta >= 96 {
                *previous = y;
            }
            if *previous == 0 || y - *previous > 3 * radius {
                run = 0;
                edge = y;
                continue;
            }
            edge = edge.min(*previous);
            run += 1;
            if run < (cols / 9).max(6) {
                continue;
            }
            let safe_end = edge.saturating_sub(gap + radius);
            if safe_end >= end {
                return None;
            }
            let safe_start = start
                .min(safe_end.saturating_sub(height))
                .max(margin.min(start));
            let available = safe_end.saturating_sub(safe_start);
            if available < 24 || available < height / 4 {
                continue;
            }
            return Some((if reverse { h - safe_end } else { safe_start }, available));
        }
    }
    None
}

// Fine tune within the chosen band without separating the caption.
fn quieter_band(img: &image::RgbaImage, bounds: [u32; 4], top: u32, height: u32) -> i32 {
    let [x0, y0, x1, y1] = bounds;
    if x1 <= x0 || y1 <= y0 {
        return 0;
    }
    let margin = (height / 30).max(1);
    let up = (y0 - top).saturating_sub(margin).min(height / 5) as i32;
    let down = (top + height - 1 - y1)
        .saturating_sub(margin)
        .min(height / 5) as i32;
    let dx = ((x1 - x0) / 64).max(1);
    let dy = ((y1 - y0) / 32).max(1);
    let score = |offset: i32| {
        let mut sum = 0u64;
        let mut samples = 0u64;
        let luma = |x, y| img.get_pixel(x, y).to_luma()[0];
        for y in (y0..=y1 - dy).step_by(dy as usize) {
            let y = y.saturating_add_signed(offset);
            for x in (x0..=x1 - dx).step_by(dx as usize) {
                let center = luma(x, y);
                sum += center.abs_diff(luma(x + dx, y)) as u64
                    + center.abs_diff(luma(x, y + dy)) as u64;
                samples += 1;
            }
        }
        sum as f32 / samples as f32
    };
    let initial = score(0);
    if initial < 6. {
        return 0;
    }
    let mut best = (initial * 0.75, 0);
    for step in 1..=6 {
        for offset in [-up * step / 6, down * step / 6] {
            let cost = score(offset) + 12. * offset.unsigned_abs() as f32 / height as f32;
            if cost < best.0 {
                best = (cost, offset);
            }
        }
    }
    best.1
}

pub fn draw(path: &Path, dest: &Path, style: &Lettering) -> Result<(), Box<dyn Error>> {
    let source = BufReader::new(fs::File::open(path)?);
    let mut img = crate::canvas_nodes::read_canvas_edit_image(source)?.into_rgba8();
    let [x, y, w, h] = style.area;
    let left = (x * img.width() as f32) as u32;
    let top = (y * img.height() as f32) as u32;
    let width = ((w * img.width() as f32) as u32).min(img.width() - left);
    let height = ((h * img.height() as f32) as u32).min(img.height() - top);
    let (top, height, layout) =
        match clear_band(&img, [left, top, width, height]).and_then(|(y, h)| {
            fit_text(style, width as f32, h as f32)
                .ok()
                .map(|layout| (y, h, layout))
        }) {
            Some(adjusted) => adjusted,
            None => (top, height, fit_text(style, width as f32, height as f32)?),
        };
    let pixels = mask(&layout, width, height)?;
    let ink_pixels = || {
        pixels
            .chunks_exact(4)
            .enumerate()
            .filter(|(_, p)| p[3] > 0)
            .map(|(i, p)| (left + i as u32 % width, top + i as u32 / width, p[3]))
    };
    let bounds = ink_pixels().fold(
        [left + width, top + height, left, top],
        |[l, t, r, b], (x, y, _)| [l.min(x), t.min(y), r.max(x), b.max(y)],
    );
    let shift = quieter_band(&img, bounds, top, height);
    let covered = || ink_pixels().map(|(x, y, a)| (x, y.saturating_add_signed(shift), a));
    let mut luminance = 0u64;
    let mut count = 0;
    for (x, y, _) in covered() {
        luminance += img.get_pixel(x, y).to_luma()[0] as u64;
        count += 1;
    }
    if count == 0 {
        return Err("文字没有可见笔画，请更换字体".into());
    }
    let fallback = if luminance / count < 135 {
        [255; 3]
    } else {
        [24; 3]
    };
    let title = style.title_color.unwrap_or(fallback);
    let mut body = style.body_color.unwrap_or(title);
    // DirectWrite reports the first body line after the proportional spacer in UTF-16 units.
    let mut body_height = 0.;
    let split = if style.title.trim().is_empty() {
        top
    } else if style.body.trim().is_empty() {
        top + height
    } else {
        let mut hit = DWRITE_HIT_TEST_METRICS::default();
        let (mut px, mut py) = (0., 0.);
        unsafe {
            layout.HitTestTextPosition(
                style.title.trim().encode_utf16().count() as u32 + 2,
                false,
                &mut px,
                &mut py,
                &mut hit,
            )?;
        }
        body_height = hit.height;
        (top + (py as u32).min(height)).saturating_add_signed(shift)
    };
    if let Some(bar) = style.bar_color {
        let mut bounds = (left + width, top + height, left, top);
        for (x, y, _) in covered().filter(|&(_, y, _)| y >= split) {
            bounds = (
                bounds.0.min(x),
                bounds.1.min(y),
                bounds.2.max(x),
                bounds.3.max(y),
            );
        }
        let (x0, y0, x1, y1) = bounds;
        if x0 <= x1 && y0 <= y1 {
            let pad = ((body_height * 0.45) as u32).max(2);
            let title_end = covered()
                .filter(|&(_, y, _)| y < split)
                .map(|(_, y, _)| y + 1)
                .max()
                .unwrap_or(top);
            let vertical = (pad / 2)
                .min(y0.saturating_sub(title_end) / 2)
                .min(top + height - 1 - y1);
            for y in y0 - vertical..=y1 + vertical {
                for x in x0.saturating_sub(pad).max(left)..=(x1 + pad).min(left + width - 1) {
                    img.put_pixel(x, y, Rgba([bar[0], bar[1], bar[2], 255]));
                }
            }
            let luma =
                |[r, g, b]: [u8; 3]| (299 * r as i32 + 587 * g as i32 + 114 * b as i32) / 1000;
            if (luma(body) - luma(bar)).abs() < 90 {
                body = if luma(bar) < 135 { [255; 3] } else { [24; 3] };
            }
        }
    }
    for (x, y, a) in covered() {
        let [r, g, b] = if y < split { title } else { body };
        img.get_pixel_mut(x, y).blend(&Rgba([r, g, b, a]));
    }
    img.save(dest)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_edge_outside_text_box_still_gets_clearance() {
        let mut img = image::RgbaImage::from_pixel(800, 800, Rgba([240, 230, 220, 255]));
        assert_eq!(clear_band(&img, [140, 80, 520, 120]), None);
        for x in 180..620 {
            for y in 205..218 {
                img.put_pixel(x, y, Rgba([106, 66, 38, 255]));
                img.put_pixel(x, 799 - y, Rgba([106, 66, 38, 255]));
            }
        }
        let (top, height) = clear_band(&img, [140, 80, 520, 120]).unwrap();
        assert!(top < 80 && top + height <= 183);
        let (bottom, _) = clear_band(&img, [140, 600, 520, 120]).unwrap();
        assert!(bottom >= 617);
        assert_eq!(clear_band(&img, [0, 40, 120, 160]), None);
    }

    #[test]
    fn title_and_strip_clear_sloping_frame_on_rendered_image() {
        let dir = std::env::temp_dir().join(format!("xm-edge-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("scene.png");
        let dest = dir.join("rendered.png");
        let mut img = image::RgbaImage::from_pixel(900, 900, Rgba([245, 231, 217, 255]));
        for x in 210..700 {
            for y in 195 + (x - 210) / 10..750 {
                img.put_pixel(x, y, Rgba([115, 62, 33, 255]));
            }
        }
        img.save(&src).unwrap();
        for (title, y) in [("Frame", 0.10), ("Frame", 0.16), ("Our\nFamily", 0.13)] {
            let style: Lettering = serde_json::from_value(serde_json::json!({
                "family":"Arial","title":title,"body":"Memories","barColor":[100,60,30],
                "align":"center","titleScale":0.08,"area":[0.18,y,0.64,0.20]
            }))
            .unwrap();
            draw(&src, &dest, &style).unwrap();
            let output = image::open(&dest).unwrap().into_rgba8();
            let mut changed = 0;
            for (x, y, p) in output.enumerate_pixels() {
                if img.get_pixel(x, y) != p {
                    assert!(y < 175, "ink at y={y}");
                    changed += 1;
                }
            }
            assert!(changed > 1000);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_flat_background_and_moves_off_busy_lower_edge() {
        let mut img = image::RgbaImage::from_pixel(200, 200, Rgba([240, 230, 220, 255]));
        let bounds = [20, 65, 180, 135];
        assert_eq!(quieter_band(&img, bounds, 20, 160), 0);
        for y in 114..200 {
            for x in 0..200 {
                let value = if x % 4 < 2 { 220 } else { 30 };
                img.put_pixel(x, y, Rgba([value, value, value, 255]));
            }
        }
        let shift = quieter_band(&img, bounds, 20, 160);
        assert!(65 + shift >= 20 && 135 + shift < 114);
    }

    #[test]
    fn balances_wrapped_chinese_caption_without_losing_characters() {
        if check("Microsoft YaHei", "标题留住全家团聚的温暖时光").is_err() {
            return;
        }
        let style: Lettering = serde_json::from_value(serde_json::json!({
            "family":"Microsoft YaHei","title":"标题","body":"留住全家团聚的温暖时光珍藏相伴的日子",
            "align":"center","titleScale":0.12,"area":[0.1,0.1,0.30,0.6]
        }))
        .unwrap();
        let layout = fit_text(&style, 300., 600.).unwrap();
        let mut lines = [DWRITE_LINE_METRICS::default(); 12];
        let mut count = 0;
        unsafe {
            layout.GetLineMetrics(Some(&mut lines), &mut count).unwrap();
        }
        let lengths: Vec<_> = lines[..count as usize]
            .iter()
            .map(|l| l.length - l.newlineLength)
            .filter(|n| *n > 0)
            .collect();
        assert_eq!(
            lengths.iter().sum::<u32>(),
            style.text().chars().filter(|c| *c != '\n').count() as u32
        );
        assert_eq!(lengths, [2, 9, 9]);
    }
}
