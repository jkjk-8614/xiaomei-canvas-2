use std::fs::File;
use std::io::{BufReader, Error, ErrorKind};
use std::path::Path;

use image::{DynamicImage, ImageFormat, ImageResult, Rgba, RgbaImage};

fn invalid(error: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> image::ImageError {
    image::ImageError::Decoding(image::error::DecodingError::new(
        ImageFormat::Png.into(),
        error,
    ))
}

// Average each source rectangle in premultiplied alpha space. Only the current
// row of sums and the final preview are retained, even for very tall PNGs.
#[derive(Default, Clone, Copy)]
struct PixelSum {
    rgb: [u64; 3],
    alpha: u64,
}

impl PixelSum {
    fn add(&mut self, sample: &[u8]) {
        let (rgb, alpha) = match sample {
            &[r, g, b] => ([r, g, b], 255),
            &[r, g, b, a] => ([r, g, b], a),
            &[g] => ([g; 3], 255),
            &[g, a] => ([g; 3], a),
            _ => unreachable!(),
        };
        let alpha = u64::from(alpha);
        self.alpha += alpha;
        for (sum, v) in self.rgb.iter_mut().zip(rgb) {
            *sum += u64::from(v) * alpha;
        }
    }

    fn finish(self, count: u64) -> Rgba<u8> {
        if self.alpha == 0 {
            return Rgba([0; 4]);
        }
        let [r, g, b] = self.rgb.map(|v| ((v + self.alpha / 2) / self.alpha) as u8);
        Rgba([r, g, b, ((self.alpha + count / 2) / count) as u8])
    }
}

pub(super) fn read_scaled(path: &Path, max_edge: u32) -> ImageResult<Option<DynamicImage>> {
    let mut decoder = png::Decoder::new(BufReader::new(File::open(path)?));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    let mut reader = decoder.read_info().map_err(invalid)?;
    let info = reader.info();
    // Adam7 and animation passes are not sequential full-width rows. Keep
    // these on the standard, allocation-limited decoder.
    if info.interlaced || info.animation_control.is_some() {
        return Ok(None);
    }
    let (width, height) = (u64::from(info.width), u64::from(info.height));
    if width * height > 512 * 1024 * 1024 || width > 1024 * 1024 {
        return Err(invalid("PNG 尺寸超出分行预览范围"));
    }
    let edge = width.max(height);
    let scaled = |n: u64| ((n * u64::from(max_edge).min(edge) + edge / 2) / edge).max(1);
    let (w, h) = (scaled(width), scaled(height));
    let channels = reader.output_color_type().0.samples();
    let columns: Vec<_> = (0..=w)
        .map(|x| (x * width / w) as usize * channels)
        .collect();
    let mut sums = vec![PixelSum::default(); w as usize];
    let mut output = RgbaImage::new(w as u32, h as u32);
    for y in 0..h {
        let rows = y * height / h..(y + 1) * height / h;
        sums.fill(PixelSum::default());
        for _ in rows.clone() {
            let row = reader
                .next_row()
                .map_err(invalid)?
                .ok_or_else(|| Error::new(ErrorKind::UnexpectedEof, "PNG 缺少像素行"))?;
            for (sum, span) in sums.iter_mut().zip(columns.windows(2)) {
                for sample in row.data()[span[0]..span[1]].chunks_exact(channels) {
                    sum.add(sample);
                }
            }
        }
        for (x, span) in columns.windows(2).enumerate() {
            let count = ((span[1] - span[0]) / channels) as u64 * (rows.end - rows.start);
            output.put_pixel(x as u32, y as u32, sums[x].finish(count));
        }
    }
    reader.finish().map_err(invalid)?;
    Ok(Some(DynamicImage::ImageRgba8(output)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn averages_nonuniform_rectangles_and_ignores_rgb_of_transparent_pixels() {
        let path = std::env::temp_dir().join(format!("xm-rows-{}.png", uuid::Uuid::new_v4()));
        RgbaImage::from_fn(5, 2, |x, _| match x {
            0 => Rgba([255, 0, 0, 0]),
            1 => Rgba([0, 0, 255, 255]),
            _ => Rgba([0, 120, 0, 255]),
        })
        .save(&path)
        .unwrap();
        let scaled = read_scaled(&path, 2).unwrap().unwrap().into_rgba8();
        assert_eq!(scaled.dimensions(), (2, 1));
        assert_eq!(scaled[(0, 0)], Rgba([0, 0, 255, 128]));
        assert_eq!(scaled[(1, 0)], Rgba([0, 120, 0, 255]));
        let len = std::fs::metadata(&path).unwrap().len();
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(len / 2)
            .unwrap();
        assert!(read_scaled(&path, 2).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn narrow_grayscale_image_keeps_a_column_and_includes_last_row() {
        let path = std::env::temp_dir().join(format!("xm-rows-{}.png", uuid::Uuid::new_v4()));
        image::GrayImage::from_fn(1, 9, |_, y| image::Luma([if y == 8 { 255 } else { 0 }]))
            .save(&path)
            .unwrap();
        let scaled = read_scaled(&path, 2).unwrap().unwrap().into_rgba8();
        assert_eq!(scaled.dimensions(), (1, 2));
        assert_eq!(scaled[(0, 1)], Rgba([51, 51, 51, 255]));
        std::fs::remove_file(path).unwrap();
    }
}
