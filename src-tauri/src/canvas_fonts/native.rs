use super::*;
use image::{Pixel, Rgba};
use std::{error::Error, io::BufReader};
use windows::{
    Win32::{
        Graphics::{
            Direct2D::{Common::*, *},
            DirectWrite::*,
            Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
            Imaging::*,
        },
        System::Com::*,
    },
    core::{HSTRING, Interface, PCWSTR, w},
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
    let (factory, fonts) = collection(false)?;
    let text = style.text();
    validate(&fonts, &style.family, &text)?;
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
        let mut size = (width * 0.14).min(height * 0.65);
        while size >= 7. {
            layout.SetFontSize(if title_len > 0 { size * 0.54 } else { size }, all)?;
            if title_len > 0 {
                layout.SetFontSize(size, title)?;
            }
            let mut metrics = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut metrics)?;
            let ink = layout.GetOverhangMetrics()?;
            if metrics.height <= height
                && metrics.width <= width
                && ink.left.max(ink.right).max(ink.top).max(ink.bottom) < 1.
            {
                return Ok(layout);
            }
            size *= 0.92;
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

pub fn draw(path: &Path, dest: &Path, style: &Lettering) -> Result<(), Box<dyn Error>> {
    let source = BufReader::new(fs::File::open(path)?);
    let mut img = crate::canvas_nodes::read_canvas_edit_image(source)?.into_rgba8();
    let [x, y, w, h] = style.area;
    let left = (x * img.width() as f32) as u32;
    let top = (y * img.height() as f32) as u32;
    let width = ((w * img.width() as f32) as u32).min(img.width() - left);
    let height = ((h * img.height() as f32) as u32).min(img.height() - top);
    let layout = fit_text(style, width as f32, height as f32)?;
    let pixels = mask(&layout, width, height)?;
    let covered = || {
        pixels
            .chunks_exact(4)
            .enumerate()
            .filter(|(_, p)| p[3] > 0)
            .map(|(i, p)| (left + i as u32 % width, top + i as u32 / width, p[3]))
    };
    let mut luminance = 0u64;
    let mut count = 0;
    for (x, y, _) in covered() {
        luminance += img.get_pixel(x, y).to_luma()[0] as u64;
        count += 1;
    }
    if count == 0 {
        return Err("文字没有可见笔画，请更换字体".into());
    }
    let color = if luminance / count < 135 { 255 } else { 24 };
    for (x, y, a) in covered() {
        img.get_pixel_mut(x, y)
            .blend(&Rgba([color, color, color, a]));
    }
    img.save(dest)?;
    Ok(())
}
