use std::{fs::File, io::BufReader};

use image::{DynamicImage, GenericImageView, RgbaImage, imageops};
use serde::Deserialize;
use vtracer::{ColorImage, Config, Preset};

use crate::{
    canvas_nodes::{read_canvas_edit_image, worker},
    error::{AppError, AppResult},
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ImageType {
    Logo,
    Illustration,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Detail {
    Simple,
    Balanced,
    Detailed,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ColorMode {
    Color,
    Monochrome,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VectorSettings {
    image_type: ImageType,
    detail: Detail,
    color_mode: ColorMode,
}

fn vectorize(image: DynamicImage, settings: VectorSettings) -> AppResult<String> {
    let (width, height) = image.dimensions();
    let edges = match settings.detail {
        Detail::Simple => 1024,
        Detail::Balanced => 1536,
        Detail::Detailed => 2048,
    };
    let image = if width.max(height) > edges {
        image.thumbnail(edges, edges)
    } else {
        image
    };
    let mut image = image.into_rgba8();
    let (sample_width, sample_height) = image.dimensions();
    for pixel in image.pixels_mut() {
        let [red, green, blue, alpha] = pixel.0;
        pixel.0[3] = if alpha >= 128 { 255 } else { 0 };
        if matches!(settings.color_mode, ColorMode::Monochrome) {
            let brightness = 299 * u32::from(red) + 587 * u32::from(green) + 114 * u32::from(blue);
            let value = if brightness < 128_000 { 0 } else { 255 };
            pixel.0[..3].fill(value);
        }
    }

    // A transparent border lets the tracer identify transparency even when it only occurs inside the image.
    let mut bordered = RgbaImage::new(sample_width + 2, sample_height + 2);
    imageops::replace(&mut bordered, &image, 1, 1);
    let input = ColorImage {
        width: bordered.width() as usize,
        height: bordered.height() as usize,
        pixels: bordered.into_raw(),
    };
    let mut config = Config::from_preset(match settings.image_type {
        ImageType::Logo => Preset::Poster,
        ImageType::Illustration => Preset::Photo,
    });
    (
        config.filter_speckle,
        config.color_precision,
        config.length_threshold,
    ) = match settings.detail {
        Detail::Simple => (6, 5, 5.0),
        Detail::Balanced => (3, 7, 3.5),
        Detail::Detailed => (1, 8, 2.0),
    };
    let traced = vtracer::convert(input, config)
        .map_err(|error| AppError::Invalid(format!("矢量转换失败：{error}")))?;
    if traced.paths.is_empty() {
        return Err(AppError::Invalid("没有找到可转换的图形".into()));
    }

    let svg = traced.to_string();
    let padded = format!(
        "width=\"{}\" height=\"{}\"",
        sample_width + 2,
        sample_height + 2
    );
    let original = format!(
        "width=\"{width}\" height=\"{height}\" viewBox=\"1 1 {sample_width} {sample_height}\""
    );
    Ok(svg.replacen(&padded, &original, 1))
}

#[tauri::command]
pub async fn vectorize_canvas_image(source: String, settings: VectorSettings) -> AppResult<String> {
    worker(move || {
        let file = File::open(&source)
            .map_err(|error| AppError::Invalid(format!("无法打开待转换图片：{error}")))?;
        vectorize(read_canvas_edit_image(BufReader::new(file))?, settings)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn options(color_mode: ColorMode) -> VectorSettings {
        VectorSettings {
            image_type: ImageType::Logo,
            detail: Detail::Balanced,
            color_mode,
        }
    }

    fn fixture() -> RgbaImage {
        RgbaImage::from_fn(80, 48, |x, y| {
            if (11..36).contains(&x) && (7..40).contains(&y) {
                Rgba([192, 36, 10, 255])
            } else if (42..71).contains(&x) && (7..40).contains(&y) {
                Rgba([245, 245, 245, 255])
            } else {
                Rgba([0, 0, 0, 0])
            }
        })
    }

    #[test]
    fn traces_editable_paths_and_preserves_the_original_viewport() {
        let svg = vectorize(fixture().into(), options(ColorMode::Color)).unwrap();
        assert!(svg.contains("width=\"80\" height=\"48\" viewBox=\"1 1 80 48\""));
        assert_eq!(svg.matches("<path ").count(), 2);
        assert!(!svg.contains("<image"));
    }

    #[test]
    fn monochrome_keeps_white_and_black_shapes() {
        let svg = vectorize(fixture().into(), options(ColorMode::Monochrome))
            .unwrap()
            .to_ascii_lowercase();
        assert!(svg.contains("fill=\"#000000\""));
        assert!(svg.contains("fill=\"#ffffff\""));
    }

    #[test]
    fn transparent_padding_does_not_change_opaque_edge_colors() {
        let image = RgbaImage::from_fn(160, 120, |x, y| {
            if (40..120).contains(&x) && (30..90).contains(&y) {
                Rgba([255, 255, 255, 255])
            } else {
                Rgba([0, 124, 122, 255])
            }
        });
        let color = vectorize(image.clone().into(), options(ColorMode::Color))
            .unwrap()
            .to_ascii_lowercase();
        assert!(color.contains("fill=\"#007c7a\""));
        let monochrome = vectorize(image.into(), options(ColorMode::Monochrome))
            .unwrap()
            .to_ascii_lowercase();
        assert!(monochrome.contains("fill=\"#000000\""));
        assert!(monochrome.contains("fill=\"#ffffff\""));
    }

    #[test]
    fn empty_transparent_input_has_an_actionable_error() {
        let error =
            vectorize(RgbaImage::new(80, 48).into(), options(ColorMode::Color)).unwrap_err();
        assert!(error.to_string().contains("没有找到可转换的图形"));
    }
}
