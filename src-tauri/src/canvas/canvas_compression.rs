use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Cursor, Seek},
    path::Path,
    ptr, slice,
};

use image::{
    DynamicImage, ExtendedColorType, ImageDecoder, ImageEncoder, ImageFormat, ImageReader,
    RgbaImage,
    codecs::{
        jpeg::{JpegDecoder, JpegEncoder},
        png::{CompressionType, FilterType, PngDecoder, PngEncoder},
        webp::WebPDecoder,
    },
    metadata::Orientation,
};
use libwebp_sys::{
    WebPData, WebPDataClear, WebPEncodeRGBA, WebPFree, WebPGetMuxABIVersion, WebPMuxAssemble,
    WebPMuxCreateInternal, WebPMuxDelete, WebPMuxError::WEBP_MUX_OK, WebPMuxSetChunk,
};
use serde::Serialize;
use tauri::State;

use crate::{
    canvas_nodes::{output_path, worker},
    commands::AppState,
    error::{AppError, AppResult},
};

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum Format {
    Png,
    Jpeg,
    Webp,
}

impl Format {
    fn suffix(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
        }
    }
}

#[derive(Serialize)]
pub struct CompressionInfo {
    bytes: u64,
    width: u32,
    height: u32,
    format: Format,
}

#[derive(Serialize)]
pub struct CompressedImage {
    path: String,
    bytes: u64,
    format: Format,
}

struct Source {
    decoder: Box<dyn ImageDecoder>,
    orientation: Orientation,
    info: CompressionInfo,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Invalid(message.into())
}

fn read_error(error: image::ImageError) -> AppError {
    invalid(format!("无法读取压缩原图：{error}"))
}

fn encode_error(error: impl std::fmt::Display) -> AppError {
    invalid(format!("无法编码压缩图片：{error}"))
}

impl Source {
    fn open(source: &Path) -> AppResult<Self> {
        let file =
            File::open(source).map_err(|error| invalid(format!("无法打开压缩原图：{error}")))?;
        let bytes = file.metadata()?.len();
        Self::read(BufReader::new(file), bytes)
    }

    fn read(reader: impl BufRead + Seek + 'static, bytes: u64) -> AppResult<Self> {
        let reader = ImageReader::new(reader).with_guessed_format()?;
        let format = reader.format();
        let reader = reader.into_inner();
        let animated = || invalid("压缩体积仅支持静态 PNG、JPEG 和 WebP 图片");
        let (mut decoder, format): (Box<dyn ImageDecoder>, _) = match format {
            Some(ImageFormat::Png) => {
                let decoder = PngDecoder::new(reader).map_err(read_error)?;
                if decoder.is_apng().map_err(read_error)? {
                    return Err(animated());
                }
                (Box::new(decoder), Format::Png)
            }
            Some(ImageFormat::Jpeg) => (
                Box::new(JpegDecoder::new(reader).map_err(read_error)?),
                Format::Jpeg,
            ),
            Some(ImageFormat::WebP) => {
                let decoder = WebPDecoder::new(reader).map_err(read_error)?;
                if decoder.has_animation() {
                    return Err(animated());
                }
                (Box::new(decoder), Format::Webp)
            }
            _ => return Err(animated()),
        };
        let (mut width, mut height) = decoder.dimensions();
        if u64::from(width) * u64::from(height) > 64_000_000 {
            return Err(invalid("图片超过 6400 万像素，缩小后再压缩"));
        }
        let orientation = decoder.orientation().map_err(read_error)?;
        if matches!(
            orientation,
            Orientation::Rotate90
                | Orientation::Rotate270
                | Orientation::Rotate90FlipH
                | Orientation::Rotate270FlipH
        ) {
            std::mem::swap(&mut width, &mut height);
        }
        Ok(Self {
            decoder,
            orientation,
            info: CompressionInfo {
                bytes,
                width,
                height,
                format,
            },
        })
    }

    fn decode(mut self) -> AppResult<(DynamicImage, Option<Vec<u8>>)> {
        let profile = self.decoder.icc_profile().map_err(read_error)?;
        let mut image = DynamicImage::from_decoder(self.decoder).map_err(read_error)?;
        image.apply_orientation(self.orientation);
        Ok((image, profile))
    }
}

fn best_fit(
    limit: usize,
    max_quality: u8,
    mut encode: impl FnMut(u8) -> AppResult<Vec<u8>>,
) -> AppResult<Option<Vec<u8>>> {
    let high = encode(max_quality)?;
    if high.len() <= limit {
        return Ok(Some(high));
    }
    drop(high);
    let mut best = encode(1)?;
    if best.len() > limit {
        return Ok(None);
    }
    let (mut low, mut high) = (1, max_quality);
    while high - low > 1 {
        let quality = low + (high - low) / 2;
        let bytes = encode(quality)?;
        if bytes.len() <= limit {
            best = bytes;
            low = quality;
        } else {
            high = quality;
        }
    }
    Ok(Some(best))
}

fn with_webp_profile(bytes: &[u8], profile: &[u8]) -> AppResult<Vec<u8>> {
    let image_data = WebPData {
        bytes: bytes.as_ptr(),
        size: bytes.len(),
    };
    let profile_data = WebPData {
        bytes: profile.as_ptr(),
        size: profile.len(),
    };
    let mut output = WebPData {
        bytes: ptr::null(),
        size: 0,
    };
    // The borrowed buffers outlive the mux. Assembly allocates its own output.
    unsafe {
        let mux = WebPMuxCreateInternal(&image_data, 0, WebPGetMuxABIVersion());
        if mux.is_null() {
            return Err(invalid("无法封装 WebP 颜色配置"));
        }
        let success = WebPMuxSetChunk(mux, c"ICCP".as_ptr(), &profile_data, 0) == WEBP_MUX_OK
            && WebPMuxAssemble(mux, &mut output) == WEBP_MUX_OK;
        WebPMuxDelete(mux);
        let result = if success && !output.bytes.is_null() {
            Ok(slice::from_raw_parts(output.bytes, output.size).to_vec())
        } else {
            Err(invalid("无法封装 WebP 颜色配置"))
        };
        WebPDataClear(&mut output);
        result
    }
}

fn encode_webp(image: &RgbaImage, quality: u8, profile: Option<&[u8]>) -> AppResult<Vec<u8>> {
    let mut bytes = ptr::null_mut();
    // The image is tightly packed RGBA and its dimensions are within libwebp's limits.
    // libwebp owns the returned allocation until WebPFree.
    unsafe {
        let length = WebPEncodeRGBA(
            image.as_raw().as_ptr(),
            image.width() as i32,
            image.height() as i32,
            (image.width() * 4) as i32,
            f32::from(quality),
            &mut bytes,
        );
        if length == 0 || bytes.is_null() {
            return Err(invalid("无法编码 WebP 图片"));
        }
        let encoded = slice::from_raw_parts(bytes, length);
        let result = match profile {
            Some(profile) => with_webp_profile(encoded, profile),
            None => Ok(encoded.to_vec()),
        };
        WebPFree(bytes.cast());
        result
    }
}

fn has_transparency(image: &DynamicImage) -> bool {
    match image {
        DynamicImage::ImageLumaA8(pixels) => pixels.pixels().any(|pixel| pixel.0[1] != u8::MAX),
        DynamicImage::ImageRgba8(pixels) => pixels.pixels().any(|pixel| pixel.0[3] != u8::MAX),
        DynamicImage::ImageLumaA16(pixels) => pixels.pixels().any(|pixel| pixel.0[1] != u16::MAX),
        DynamicImage::ImageRgba16(pixels) => pixels.pixels().any(|pixel| pixel.0[3] != u16::MAX),
        _ => image.has_alpha(),
    }
}

fn encode_within_limit(
    image: DynamicImage,
    format: Format,
    profile: Option<Vec<u8>>,
    limit: usize,
    max_quality: u8,
) -> AppResult<(Vec<u8>, Format)> {
    let (width, height) = (image.width(), image.height());
    if matches!(format, Format::Png) {
        let mut bytes = Vec::new();
        let mut encoder =
            PngEncoder::new_with_quality(&mut bytes, CompressionType::Best, FilterType::Adaptive);
        if let Some(profile) = &profile {
            encoder
                .set_icc_profile(profile.clone())
                .map_err(encode_error)?;
        }
        encoder
            .write_image(image.as_bytes(), width, height, image.color().into())
            .map_err(encode_error)?;
        if bytes.len() <= limit {
            return Ok((bytes, Format::Png));
        }
    }

    if !matches!(format, Format::Webp)
        && !has_transparency(&image)
        && width <= 65_535
        && height <= 65_535
    {
        let (pixels, color) = if image.color().channel_count() <= 2 {
            (image.to_luma8().into_raw(), ExtendedColorType::L8)
        } else {
            (image.to_rgb8().into_raw(), ExtendedColorType::Rgb8)
        };
        let jpeg = best_fit(limit, max_quality, |quality| {
            let mut bytes = Vec::new();
            let mut encoder = JpegEncoder::new_with_quality(&mut bytes, quality);
            if let Some(profile) = &profile {
                encoder
                    .set_icc_profile(profile.clone())
                    .map_err(encode_error)?;
            }
            encoder
                .encode(&pixels, width, height, color)
                .map_err(encode_error)?;
            Ok(bytes)
        })?;
        if let Some(jpeg) = jpeg {
            return Ok((jpeg, Format::Jpeg));
        }
    }

    if width <= 16_383 && height <= 16_383 {
        let rgba = image.into_rgba8();
        let profile = profile
            .as_deref()
            .filter(|profile| profile.get(16..20) == Some(b"RGB "));
        let webp = best_fit(limit, max_quality, |quality| encode_webp(&rgba, quality, profile))?;
        if let Some(webp) = webp {
            return Ok((webp, Format::Webp));
        }
    }

    Err(invalid("保持原尺寸时无法压到指定体积，请提高体积上限"))
}

fn encode_source(source: Source, max_bytes: u64) -> AppResult<(Vec<u8>, Format)> {
    if max_bytes == 0 || max_bytes >= source.info.bytes {
        return Err(invalid("请输入大于 0 且小于原文件的体积上限"));
    }
    let limit = usize::try_from(max_bytes).map_err(|_| invalid("体积上限超出支持范围"))?;
    let format = source.info.format;
    let (image, profile) = source.decode()?;
    encode_within_limit(image, format, profile, limit, 100)
}

pub(crate) fn compress_upload_image(
    bytes: Vec<u8>,
    limit: usize,
    max_edge: Option<u32>,
) -> AppResult<(Vec<u8>, &'static str)> {
    let length = bytes.len() as u64;
    let source = Source::read(Cursor::new(bytes), length)?;
    let original_format = source.info.format;
    let (image, profile) = source.decode()?;
    let image = match max_edge {
        Some(edge) if image.width().max(image.height()) > edge => {
            image.resize(edge, edge, image::imageops::FilterType::Triangle)
        }
        _ => image,
    };
    let format = if matches!(original_format, Format::Png) && !has_transparency(&image) {
        Format::Jpeg
    } else {
        original_format
    };
    let (bytes, format) = encode_within_limit(image, format, profile, limit, 94)?;
    Ok((bytes, format.suffix()))
}

#[tauri::command]
pub async fn inspect_canvas_compression(source: String) -> AppResult<CompressionInfo> {
    worker(move || Ok(Source::open(Path::new(&source))?.info)).await
}

#[tauri::command]
pub async fn compress_canvas_image(
    state: State<'_, AppState>,
    source: String,
    max_bytes: u64,
) -> AppResult<CompressedImage> {
    let state = state.inner().clone();
    worker(move || {
        let (bytes, format) = encode_source(Source::open(Path::new(&source))?, max_bytes)?;
        let output = output_path(&state, format.suffix())?;
        if let Err(error) = fs::write(&output, &bytes) {
            let _ = fs::remove_file(&output);
            return Err(invalid(format!("无法保存压缩图片：{error}")));
        }
        Ok(CompressedImage {
            path: output.to_string_lossy().into_owned(),
            bytes: bytes.len() as u64,
            format,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn sample(alpha: bool) -> RgbaImage {
        let mut noise = 0x729b_e68du32;
        RgbaImage::from_fn(256, 256, |x, _| {
            noise ^= noise << 13;
            noise ^= noise >> 17;
            noise ^= noise << 5;
            let [red, green, blue, _] = noise.to_be_bytes();
            Rgba([red, green, blue, if alpha && x < 128 { 96 } else { 255 }])
        })
    }

    #[test]
    fn prefers_lossless_png_when_it_fits() {
        let original = RgbaImage::from_pixel(128, 96, Rgba([40, 80, 200, 140]));
        let (bytes, format) =
            encode_within_limit(original.clone().into(), Format::Png, None, 2048, 100).unwrap();
        assert!(matches!(format, Format::Png));
        assert!(bytes.len() <= 2048);
        assert_eq!(
            image::load_from_memory(&bytes).unwrap().into_rgba8(),
            original
        );
    }

    #[test]
    fn compresses_an_opaque_png_to_jpeg_within_the_limit() {
        let limit = 35_000;
        let (bytes, format) =
            encode_within_limit(sample(false).into(), Format::Png, None, limit, 100).unwrap();
        assert!(matches!(format, Format::Jpeg));
        assert!(bytes.len() <= limit);
        let decoded = image::load_from_memory(&bytes).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (256, 256));
    }

    #[test]
    fn compresses_a_transparent_png_to_webp_with_alpha_and_profile() {
        let limit = 16_000;
        let original = sample(true);
        let mut profile = vec![0; 128];
        profile[16..20].copy_from_slice(b"RGB ");
        let (bytes, format) = encode_within_limit(
            original.clone().into(),
            Format::Png,
            Some(profile.clone()),
            limit,
            100,
        )
        .unwrap();
        assert!(matches!(format, Format::Webp));
        assert!(bytes.len() <= limit);
        let mut decoder = WebPDecoder::new(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(decoder.icc_profile().unwrap(), Some(profile));
        let output = DynamicImage::from_decoder(decoder).unwrap().into_rgba8();
        assert_eq!(output.dimensions(), original.dimensions());
        assert!(
            output
                .pixels()
                .zip(original.pixels())
                .all(|(output, input)| output.0[3] == input.0[3])
        );
    }

    #[test]
    fn rejects_a_target_below_the_encoding_overhead() {
        assert!(encode_within_limit(sample(true).into(), Format::Png, None, 1, 100).is_err());
    }
}
